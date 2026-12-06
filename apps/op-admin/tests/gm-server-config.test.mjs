import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(appRoot, 'package.json'));
const esbuild = require('esbuild');
const { createApp, createError, defineEventHandler, toWebHandler } = require('h3');
const fixture = { denialStatus: 0, calls: [], rows: [], writeError: null, affectedRows: 1, invalidated: [] };
globalThis.__gmServerModelFixture = fixture;

async function loadModule(filename) {
  const mocks = {
    './gm': `import {createError} from "h3";
      export async function requireGMPermission() {
        const {denialStatus} = globalThis.__gmServerModelFixture;
        if (denialStatus) throw createError({statusCode: denialStatus});
      }`,
    '../db': `export const pool = {async getConnection() {
      const f = globalThis.__gmServerModelFixture;
      return {beginTransaction: async () => f.transaction.push('begin'),
        execute: async (query,values) => {
          f.calls.push({query,values});
          if (query.startsWith('SELECT')) return [f.rows];
          if (f.writeError) throw f.writeError;
          return [{affectedRows: f.affectedRows}];
        },
        commit:async()=>f.transaction.push('commit'), rollback:async()=>f.transaction.push('rollback'),
        release:()=>f.transaction.push('release')};
    }};
    export async function sql(params) {
      const fixture = globalThis.__gmServerModelFixture;
      fixture.calls.push(params);
      if (params.query.startsWith('SELECT')) return fixture.rows;
      if (fixture.writeError) throw fixture.writeError;
      return {insertId: 1, affectedRows: fixture.affectedRows};
    }`,
    '../utils/redis-cluster': `export function getRedisCluster() {
      return {del: async key => globalThis.__gmServerModelFixture.invalidated.push(key)};
    }`,
    '../model/gmOperationLogs': `export async function queryGmOperationLogs() {
      globalThis.__gmServerModelFixture.calls.push({query: 'queryGmOperationLogs'});
      return {rows: [], total: 0, page: 1, pageSize: 20};
    }`,
    '../utils/opServerConfigPublish': `export async function publishWorldDirectoryEntry(id, name, databases) {
      const f = globalThis.__gmServerModelFixture;
      f.published.push({id, name, databases});
      if (f.publishError) throw f.publishError;
    }`,
  };
  const bundle = await esbuild.build({
    entryPoints: [path.join(appRoot, 'server', filename)],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['h3'],
    plugins: [{ name: 'local-directory-models', setup(build) {
      build.onResolve({ filter: /^(\.\/gm|\.\.\/db|\.\.\/utils\/redis-cluster|\.\.\/model\/gmOperationLogs|\.\.\/utils\/opServerConfigPublish)$/ }, args => ({
        path: args.path, namespace: 'local-directory-fixture',
      }));
      build.onLoad({ filter: /.*/, namespace: 'local-directory-fixture' }, args => ({
        contents: mocks[args.path], loader: 'js', resolveDir: appRoot,
      }));
    } }],
  });
  const output = path.join(appRoot, 'tests', '.local-' + path.basename(filename) + '.cjs');
  const module = new Module(output);
  module.paths = Module._nodeModulePaths(appRoot);
  module._compile(bundle.outputFiles[0].text, output);
  return module.exports;
}

const config = await loadModule('controller/serverConfig.ts');
const logs = await loadModule('controller/gmLogs.ts');
const serverModel = await loadModule('model/gameServers.ts');
const app = createApp();
app.use(defineEventHandler(event => {
  const route = new URL(event.node.req.url, 'http://localhost').pathname.slice(1);
  if (route === 'logs') return logs.listLogs(event);
  if (['list', 'create', 'update', 'rename', 'publish'].includes(route)) return config[route](event);
  throw createError({ statusCode: 404 });
}));
const handler = toWebHandler(app);
const get = route => handler(new Request('http://localhost' + route));
const post = (route, body) => handler(new Request('http://localhost' + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));

test.after(() => { delete globalThis.__gmServerModelFixture; });
test.beforeEach(() => {
  Object.assign(fixture, { denialStatus: 0, calls: [], rows: [], writeError: null, affectedRows: 1, invalidated: [], transaction: [], published: [], publishError: null });
});

test('directory and operation logs require GM authorization before any data access', async () => {
  for (const status of [401, 403]) {
    fixture.denialStatus = status;
    for (const route of ['/list', '/logs']) assert.equal((await get(route)).status, status);
    for (const route of ['/create', '/update', '/rename', '/publish']) assert.equal((await post(route, {})).status, status);
  }
  assert.deepEqual(fixture.calls, []);
});

test('directory lists logical IDs, names, and database pool keys, including legacy rows without serverlist_config', async () => {
  fixture.rows = [
    { server_id: 7, name: '测试区服', serverlist_config: JSON.stringify({ game_db: 'gameDb1', fighting_db: 'fightingDb1', wssurl: 'wss://ignored.test/webSocketGate' }) },
    { server_id: 111, name: '内测服', serverlist_config: null },
  ];
  assert.deepEqual(await (await get('/list')).json(), {
    success: true,
    data: [
      { server_id: 7, name: '测试区服', game_db: 'gameDb1', fighting_db: 'fightingDb1' },
      { server_id: 111, name: '内测服', game_db: '', fighting_db: '' },
    ],
  });
  assert.match(fixture.calls[0].query, /^SELECT server_id, name, serverlist_config FROM GameServers WHERE server_id IS NOT NULL/i);
});

test('publishing locks the saved name and database keys until Inter confirms, without sending routing fields', async () => {
  fixture.rows = [{
    server_id: 112,
    name: '二区',
    serverlist_config: JSON.stringify({ game_db: 'gameDb', fighting_db: 'fightingDb', wsurl: 'old.invalid' }),
  }];
  const input = { server_id: 112, expectedName: '二区', expectedGameDb: 'gameDb', expectedFightingDb: 'fightingDb' };
  const response = await post('/publish', input);
  assert.deepEqual(await response.json(), {
    success: true, server_id: 112, name: '二区', game_db: 'gameDb', fighting_db: 'fightingDb',
  });
  assert.deepEqual(fixture.published, [{ id: 112, name: '二区', databases: { game_db: 'gameDb', fighting_db: 'fightingDb' } }]);
  assert.deepEqual(fixture.transaction, ['begin', 'commit', 'release']);
  assert.deepEqual(fixture.calls, [{
    query: 'SELECT server_id, name, serverlist_config FROM GameServers WHERE server_id = ? FOR UPDATE',
    values: [112],
  }]);

  // Legacy row with no DB config stored in MySQL omits databases so OP can still rename existing worlds.
  fixture.calls = [];
  fixture.published = [];
  fixture.transaction = [];
  fixture.rows = [{ server_id: 111, name: '内测服', serverlist_config: null }];
  const legacyInput = { server_id: 111, expectedName: '内测服', expectedGameDb: '', expectedFightingDb: '' };
  assert.deepEqual(await (await post('/publish', legacyInput)).json(), {
    success: true, server_id: 111, name: '内测服', game_db: '', fighting_db: '',
  });
  assert.deepEqual(fixture.published, [{ id: 111, name: '内测服', databases: undefined }]);

  fixture.transaction = [];
  fixture.publishError = createError({ statusCode: 502, message: '结果待确认' });
  assert.equal((await post('/publish', legacyInput)).status, 502);
  assert.deepEqual(fixture.transaction, ['begin', 'rollback', 'release']);
});

test('publishing rejects stale, missing, half-configured, and request-supplied world configuration', async () => {
  const input = { server_id: 1, expectedName: '一区', expectedGameDb: 'gameDb', expectedFightingDb: 'fightingDb' };
  for (const extra of [{ name: '覆盖' }, { game_db: 'gameDb1' }, { wsurl: 'old.invalid' }, { code: 'secret' }, { url: 'https://example.test' }]) {
    assert.equal((await post('/publish', { ...input, ...extra })).status, 400);
  }
  assert.equal((await post('/publish', { server_id: 1, expectedName: '一区' })).status, 400);
  assert.deepEqual(fixture.calls, []);

  assert.equal((await post('/publish', input)).status, 404);
  fixture.rows = [{ server_id: 1, name: '新名称', serverlist_config: { game_db: 'gameDb', fighting_db: 'fightingDb' } }];
  assert.equal((await post('/publish', input)).status, 409);
  fixture.rows = [{ server_id: 1, name: '一区', serverlist_config: { game_db: 'gameDb2', fighting_db: 'fightingDb' } }];
  assert.equal((await post('/publish', input)).status, 409);
  fixture.rows = [{ server_id: 1, name: '一区', serverlist_config: { game_db: 'gameDb' } }];
  assert.equal((await post('/publish', { server_id: 1, expectedName: '一区', expectedGameDb: 'gameDb', expectedFightingDb: '' })).status, 400);
  assert.deepEqual(fixture.published, []);
});

test('creation writes a directory entry with game_db and fighting_db and operational integrations disabled', async () => {
  assert.equal((await post('/create', {
    server_id: 112, name: ' 测试区服 ', game_db: ' gameDb1 ', fighting_db: ' fightingDb1 ',
  })).status, 200);
  const inserts = fixture.calls.filter(call => call.query.startsWith('INSERT'));
  assert.equal(inserts.length, 1);
  const { query, values } = inserts[0];
  const columns = /INSERT INTO GameServers \(([^)]+)\)/i.exec(query)[1].split(/,\s*/);
  assert.deepEqual(Object.fromEntries(columns.map((column, index) => [column, values[index]])), {
    server_id: 112, name: '测试区服', webhost: '', dbip: '', bname: '', dbuser: '', dbpass: '',
    serverlist_config: '{"game_db":"gameDb1","fighting_db":"fightingDb1"}',
    is_active: 0, allow_cdk_redeem: 0, count_online: 0,
  });
  assert.ok(fixture.invalidated.includes('gameserver:world_112'));
  fixture.writeError = Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
  assert.equal((await post('/create', { server_id: 112, name: '其他名称', game_db: 'gameDb1', fighting_db: 'fightingDb1' })).status, 409);
});

test('updating compares saved state atomically, preserves unrelated serverlist_config fields, and invalidates cache', async () => {
  fixture.rows = [{
    server_id: 112,
    name: '旧名称',
    serverlist_config: JSON.stringify({ enabled: true, opensAt: '2026-10-23T00:00', game_db: 'gameDb1', fighting_db: 'fightingDb1' }),
  }];
  const request = {
    server_id: 112,
    name: ' 新名称 ',
    game_db: ' gameDb2 ',
    fighting_db: ' fightingDb2 ',
    expectedName: '旧名称',
    expectedGameDb: 'gameDb1',
    expectedFightingDb: 'fightingDb1',
  };
  assert.equal((await post('/update', request)).status, 200);
  const writes = fixture.calls.filter(call => call.query.startsWith('UPDATE'));
  assert.equal(writes.length, 1);
  assert.match(writes[0].query, /^UPDATE GameServers SET name = \?, serverlist_config = \?, updated_at = NOW\(\) WHERE server_id = \?$/i);
  assert.equal(writes[0].values[0], '新名称');
  assert.deepEqual(JSON.parse(writes[0].values[1]), {
    enabled: true, opensAt: '2026-10-23T00:00', game_db: 'gameDb2', fighting_db: 'fightingDb2',
  });
  assert.equal(writes[0].values[2], 112);
  assert.ok(fixture.invalidated.includes('gameserver:world_112'));

  // Conflict when another admin changed name or DB.
  fixture.calls = [];
  fixture.rows = [{ server_id: 112, name: '他人修改后名称', serverlist_config: { game_db: 'gameDb1', fighting_db: 'fightingDb1' } }];
  assert.equal((await post('/update', request)).status, 409);

  // Idempotent when target state already matches.
  fixture.rows = [{ server_id: 112, name: '新名称', serverlist_config: { game_db: 'gameDb2', fighting_db: 'fightingDb2' } }];
  assert.equal((await post('/update', request)).status, 200);

  // Missing row.
  fixture.rows = [];
  assert.equal((await post('/update', request)).status, 404);

  // Legacy row without DB can still be renamed without forcing DBs, without touching serverlist_config.
  fixture.calls = [];
  fixture.rows = [{ server_id: 111, name: '内测服', serverlist_config: null }];
  assert.equal((await post('/update', {
    server_id: 111, name: '内测服2', game_db: '', fighting_db: '',
    expectedName: '内测服', expectedGameDb: '', expectedFightingDb: '',
  })).status, 200);
  const legacyWrite = fixture.calls.find(call => call.query.startsWith('UPDATE'));
  assert.match(legacyWrite.query, /^UPDATE GameServers SET name = \?, updated_at = NOW\(\) WHERE server_id = \?$/i);
  assert.deepEqual(legacyWrite.values, ['内测服2', 111]);
});

test('renaming atomically compares the original name and writes only the new name', async () => {
  const request = { server_id: 7, name: ' 新名称 ', expectedName: '旧名称' };
  assert.equal((await post('/rename', request)).status, 200);
  const writes = fixture.calls.filter(call => call.query.startsWith('UPDATE'));
  assert.equal(writes.length, 1);
  assert.match(writes[0].query, /^UPDATE GameServers SET name = \? WHERE server_id = \? AND BINARY name = BINARY \?$/i);
  assert.deepEqual(writes[0].values, ['新名称', 7, '旧名称']);
  assert.ok(fixture.invalidated.includes('gameserver:world_7'));

  fixture.affectedRows = 0;
  fixture.rows = [{ name: '他人修改后名称' }];
  assert.equal((await post('/rename', request)).status, 409);
  fixture.rows = [{ name: '新名称' }];
  assert.equal((await post('/rename', request)).status, 200);
  fixture.rows = [];
  assert.equal((await post('/rename', request)).status, 404);
});

test('invalid names, IDs, database keys, and legacy routing or operational fields fail before persistence', async () => {
  const validCreate = { server_id: 7, name: '新区服', game_db: 'gameDb', fighting_db: 'fightingDb' };
  const validUpdate = {
    ...validCreate,
    expectedName: '原名称',
    expectedGameDb: 'gameDb',
    expectedFightingDb: 'fightingDb',
  };
  const validRename = { server_id: 7, name: '新区服', expectedName: '原名称' };
  for (const [route, base] of [['/create', validCreate], ['/update', validUpdate], ['/rename', validRename]]) {
    for (const server_id of [null, '', 0, -1, 1.5, 2147483648, '1e3']) {
      assert.equal((await post(route, { ...base, server_id })).status, 400);
    }
    for (const name of [null, 3, '   ', '区'.repeat(101)]) {
      assert.equal((await post(route, { ...base, name })).status, 400);
    }
    for (const extra of [{ wsurl: '' }, { host: '192.0.2.3', port: 8602 }, { webhost: '' },
      { serverlist_config: {} }, { dbpass: '' }, { is_active: 0 }, { _id: 8 }]) {
      assert.equal((await post(route, { ...base, ...extra })).status, 400);
    }
  }
  for (const badDb of [undefined, null, 123, '', '   ', 'game db', 'game/db', '__proto__', 'constructor', 'a'.repeat(65)]) {
    assert.equal((await post('/create', { ...validCreate, game_db: badDb })).status, 400);
    assert.equal((await post('/create', { ...validCreate, fighting_db: badDb })).status, 400);
  }
  // Cannot clear DBs on update when already configured, nor submit only one DB key.
  assert.equal((await post('/update', { ...validUpdate, game_db: '', fighting_db: '' })).status, 400);
  assert.equal((await post('/update', { ...validUpdate, game_db: 'gameDb1', fighting_db: '' })).status, 400);
  assert.equal((await post('/update', { ...validUpdate, game_db: '', fighting_db: 'fightingDb1' })).status, 400);
  assert.equal((await post('/update', { ...validUpdate, game_db: '__proto__' })).status, 400);
  for (const expectedName of [undefined, '', 1]) {
    assert.equal((await post('/rename', { ...validRename, expectedName })).status, 400);
    assert.equal((await post('/update', { ...validUpdate, expectedName })).status, 400);
  }
  assert.deepEqual(fixture.calls, []);
});

test('world directory POST routes accept api-sign transport fields while still rejecting unknown fields', async () => {
  const sig = { ts: 1796547041, nonce: '1796547041254_jt75bsbs', sign: '00e5b735b775ffd5e5020b0828177be9', __signed: '1' };
  assert.equal((await post('/create', { server_id: 1, name: '内测2服', game_db: 'gameDb', fighting_db: 'fightingDb', ...sig })).status, 200);
  assert.equal((await post('/create', { server_id: 1, name: '内测2服', game_db: 'gameDb', fighting_db: 'fightingDb', ...sig, extra: 1 })).status, 400);
  fixture.rows = [{ server_id: 1, name: '内测2服', serverlist_config: JSON.stringify({ game_db: 'gameDb', fighting_db: 'fightingDb' }) }];
  assert.equal((await post('/update', {
    server_id: 1, name: '内测2服改', game_db: 'gameDb', fighting_db: 'fightingDb',
    expectedName: '内测2服', expectedGameDb: 'gameDb', expectedFightingDb: 'fightingDb', ...sig,
  })).status, 200);
  assert.equal((await post('/rename', { server_id: 1, name: '内测1服', expectedName: '内测2服', ...sig })).status, 200);
  fixture.rows = [{ server_id: 1, name: '内测1服', serverlist_config: JSON.stringify({ game_db: 'gameDb', fighting_db: 'fightingDb' }) }];
  assert.equal((await post('/publish', {
    server_id: 1, expectedName: '内测1服', expectedGameDb: 'gameDb', expectedFightingDb: 'fightingDb', ...sig,
  })).status, 200);
});

const publicConfig = {
  enabled: true, host: 'game.example.test', port: 8602, status: 1, visible: 1,
  maintain: 0, opensAt: '2020-01-01T00:00', osType: 3, channelGroup: 'op3',
};

test('server model hydrates JSON strings and objects while preserving legacy NULL values', async () => {
  fixture.rows = [
    { id: 1, serverlist_config: JSON.stringify(publicConfig) },
    { id: 2, serverlist_config: publicConfig },
    { id: 3, serverlist_config: null },
    { id: 4, serverlist_config: 'malformed' },
  ];
  const rows = await serverModel.listAll();
  assert.deepEqual(rows.map(row => row.serverlist_config), [publicConfig, publicConfig, null, 'malformed']);
  assert.match(fixture.calls[0].query, /serverlist_config/);
});

test('server model writes client config as JSON once, including string input, and can clear it with SQL NULL', async () => {
  const row = { server_id: 111, name: '测试区服', webhost: '', dbip: '', bname: '', dbuser: '', dbpass: '' };
  await serverModel.createServer({ ...row, serverlist_config: JSON.stringify(publicConfig) });
  const insert = fixture.calls.find(call => call.query.startsWith('INSERT'));
  assert.deepEqual(JSON.parse(insert.values[7]), publicConfig);
  await serverModel.updateServer(1, { serverlist_config: publicConfig });
  const update = fixture.calls.find(call => call.query.startsWith('UPDATE'));
  assert.deepEqual(JSON.parse(update.values[0]), publicConfig);
  fixture.calls = [];
  await serverModel.updateServer(1, { serverlist_config: null });
  assert.equal(fixture.calls.find(call => call.query.startsWith('UPDATE')).values[0], null);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const { createJiti } = require('jiti');

const root = path.resolve(__dirname, '..');
const load = createJiti(__filename);
const { IdipClient } = load('../server/controller/gmport.ts');
const quiet = { log() {}, warn() {}, error() {} };

function loadGmHandler(name, fixtures) {
  const source = fs.readFileSync(path.join(root, 'server/controller/gm.ts'), 'utf8');
  const tree = ts.createSourceFile('gm.ts', source, ts.ScriptTarget.Latest, true);
  const decl = tree.statements.flatMap(s =>
    ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []
  ).find(d => d.name.getText(tree) === name);
  assert.ok(decl, name);
  const helper = tree.statements.flatMap(s =>
    ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []
  ).find(d => d.name.getText(tree) === 'createIdipClientForServer');
  assert.ok(helper, 'createIdipClientForServer');
  const code = `const ${helper.getText(tree)}; const ${decl.getText(tree)}; globalThis.target = ${name};`;
  const context = {
    console: quiet,
    process,
    setTimeout,
    clearTimeout,
    AbortController,
    IdipClient,
    createError: info => Object.assign(new Error(info.statusMessage || info.message), info),
    ...fixtures,
  };
  vm.runInNewContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  return context.target;
}

test('deletePlayer calls IDIP 4463 with RoleId/OpenId/PlatId and logs full metadata', async t => {
  const requests = [];
  const logs = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, method: options.method, redirect: options.redirect, body: JSON.parse(options.body) });
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({ head: { Cmdid: 4464 }, body: { Result: 0, RetMsg: '' } }),
    };
  });

  for (const [platform, expectedPlatId] of [['android', 1], ['ios', 2], ['win32', undefined]]) {
    requests.length = 0;
    logs.length = 0;
    const deletePlayer = loadGmHandler('deletePlayer', {
      readBody: async () => ({ server: 'game_10024', playerId: '7qg-4qjt3q-1' }),
      requireGMPermission: async () => ({ id: 488, name: 'admin' }),
      getGameServerByIdentifier: async () => ({
        bname: 'game_10024',
        webhost: 'http://192.168.10.67:8080/',
        is_active: 1,
      }),
      gameDbSql: async () => ([{
        id: '7qg-4qjt3q-1',
        name: '十四',
        openid: '1306214',
        puid: `1306214#${platform}`,
        platform,
        serverId: '10024',
        isActive: 1,
      }]),
      getPlayerName: async () => '十四',
      insertGmOperationLog: async entry => { logs.push(entry); },
    });

    const res = await deletePlayer({});
    assert.equal(res.success, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'http://192.168.10.67:8080/script/idip/4463');
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].redirect, 'error');
    assert.equal(requests[0].body.head.Cmdid, 4463);
    assert.equal(requests[0].body.body.RoleId, '7qg-4qjt3q-1');
    assert.equal(requests[0].body.body.OpenId, '1306214');
    assert.equal(requests[0].body.body.Partition, '10024');
    assert.ok(requests[0].body.body.Serial);
    if (expectedPlatId === undefined) {
      assert.equal(Object.hasOwn(requests[0].body.body, 'PlatId'), false);
    } else {
      assert.equal(requests[0].body.body.PlatId, expectedPlatId);
    }
    assert.equal(logs.length, 1);
    assert.equal(logs[0].op_type, 'delete_player');
    assert.equal(logs[0].success, 1);
    assert.equal(logs[0].open_id, '1306214');
    assert.equal(logs[0].role_id, '7qg-4qjt3q-1');
    assert.equal(logs[0].platform, platform);
  }
});

test('deletePlayer rejects already-deleted roles and reports IDIP errors accurately', async t => {
  let called = 0;
  const logs = [];
  t.mock.method(globalThis, 'fetch', async () => {
    called++;
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({ head: { Cmdid: 4464 }, body: { Result: -1001, RetMsg: 'role not found' } }),
    };
  });

  const deletedRoleFn = loadGmHandler('deletePlayer', {
    readBody: async () => ({ server: 'game_10024', playerId: '7qg-4qjt3q-1' }),
    requireGMPermission: async () => ({ id: 488, name: 'admin' }),
    getGameServerByIdentifier: async () => ({ bname: 'game_10024', webhost: 'http://192.168.10.67:8080', is_active: 1 }),
    gameDbSql: async () => ([{
      id: '7qg-4qjt3q-1', name: '十四', openid: '1306214', puid: '1306214#android',
      platform: 'android', serverId: '10024', isActive: 0,
    }]),
    getPlayerName: async () => '十四',
    insertGmOperationLog: async entry => { logs.push(entry); },
  });
  const alreadyDeleted = await deletedRoleFn({});
  assert.equal(alreadyDeleted.success, false);
  assert.match(alreadyDeleted.message, /已被删除/);
  assert.equal(called, 0);
  assert.equal(logs[0].success, 0);
  assert.match(logs[0].error_message, /已被删除/);

  logs.length = 0;
  const idipFailFn = loadGmHandler('deletePlayer', {
    readBody: async () => ({ server: 'game_10024', playerId: '7qg-4qjt3q-1' }),
    requireGMPermission: async () => ({ id: 488, name: 'admin' }),
    getGameServerByIdentifier: async () => ({ bname: 'game_10024', webhost: 'http://192.168.10.67:8080', is_active: 1 }),
    gameDbSql: async () => ([{
      id: '7qg-4qjt3q-1', name: '十四', openid: '1306214', puid: '1306214#android',
      platform: 'android', serverId: '10024', isActive: 1,
    }]),
    getPlayerName: async () => '十四',
    insertGmOperationLog: async entry => { logs.push(entry); },
  });
  const failed = await idipFailFn({});
  assert.equal(failed.success, false);
  assert.match(failed.message, /IDIP 4463 失败/);
  assert.equal(called, 1);
  assert.equal(logs[0].success, 0);
  assert.match(logs[0].error_message, /role not found/);
});

test('getPlayers filters out soft-deleted (isActive = 0) roles', async () => {
  let capturedQuery = '';
  const getPlayers = loadGmHandler('getPlayers', {
    getQuery: () => ({ server: 'game_10024' }),
    checkGameDatabase: async () => true,
    gameDbSql: async ({ query }) => { capturedQuery = query; return []; },
  });
  const res = await getPlayers({});
  assert.equal(res.success, true);
  assert.match(capturedQuery, /WHERE\s+invalid\s*=\s*0\s+AND\s+isActive\s*=\s*1/i);
});

import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const filename = fileURLToPath(new URL('./.op-server-publish-test.cjs', import.meta.url));
const { outputFiles } = await require('esbuild').build({
  entryPoints: [fileURLToPath(new URL('../server/utils/opServerConfigPublish.ts', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node', external: ['h3'],
});
const bundle = new Module(filename);
bundle.paths = Module._nodeModulePaths(fileURLToPath(new URL('..', import.meta.url)));
bundle._compile(outputFiles[0].text, filename);
const { publishOpServerConfig, publishWorldDirectoryEntry } = bundle.exports;

const url = 'https://op.example.test/v2/game_world/publish?env=1';
const token = 'ab'.repeat(32);
const interPath = '/v2/Inter/World/publish';
const interBase = 'http://192.168.123.1:8111';
const interSecret = 'inter fixture + &';
const interSettings = {
  OP_WORLD_PUBLISH_URL: interBase + interPath,
  GM_INTER_BASE_URL: interBase,
  GM_INTER_SECRET: interSecret,
};
const world = {
  _id: 111,
  w: 1,
  n: 'OP38 Linux 隔离测试111',
  v: 1,
  ostype: 3,
  fMaintain: 0,
  start: [2026, 10, 23, 0, 35],
  game_db: 'gameDb',
  fighting_db: 'fightingDb',
  wsurl: 'wss://op.example.test/webSocketGate',
};

function configure(context, overrides = {}) {
  const settings = {
    OP_WORLD_PUBLISH_URL: url,
    OP_WORLD_PUBLISH_TOKEN: token,
    ...overrides,
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

function directoryCredential(context, value = '12'.repeat(32)) {
  return context.mock.method(require('node:fs/promises'), 'readFile', async (path, encoding) => {
    assert.equal(path, '/etc/op-world-directory/token');
    assert.equal(encoding, 'utf8');
    return value;
  });
}

test('directory publication uses only the dedicated route, credential, ID, saved name, and database keys', async context => {
  configure(context, interSettings);
  const credential = '12'.repeat(32);
  directoryCredential(context, credential + '\n');
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 200, result: { reloaded: true, world: { _id: 112, n: '二区', game_db: 'gameDb1', fighting_db: 'fightingDb1' } },
  }));
  await publishWorldDirectoryEntry(112, '二区', { game_db: 'gameDb1', fighting_db: 'fightingDb1' });
  assert.equal(fetchMock.mock.callCount(), 1);
  const [target, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(target.href, interBase + '/v2/Inter/World/publish_directory');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.deepEqual(request.headers, { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.deepEqual(Object.fromEntries(request.body), {
    code: credential,
    world: '{"_id":112,"n":"二区","game_db":"gameDb1","fighting_db":"fightingDb1"}',
  });

  // Legacy rename-only call omits databases and still verifies _id and n.
  fetchMock.mock.mockImplementationOnce(async () => Response.json({
    code: 200, result: { reloaded: true, world: { _id: 1, n: '一区' } },
  }));
  await publishWorldDirectoryEntry(1, '一区');
  assert.deepEqual(Object.fromEntries(fetchMock.mock.calls[1].arguments[1].body), {
    code: credential,
    world: '{"_id":1,"n":"一区"}',
  });
});

test('a scoped denial, database errors, a concurrent change and an unconfirmed write are distinguishable', async context => {
  configure(context, interSettings);
  directoryCredential(context);
  const responses = [
    [403, Response.json({code:200, result:{reloaded:false,error:'directory_forbidden'}})],
    [403, Response.json({code:403, msg:'do-not-echo'})],
    [403, new Response(null, {status:401})],
    [400, Response.json({code:200, result:{reloaded:false,error:'directory_db_required'}})],
    [400, Response.json({code:200, result:{reloaded:false,error:'directory_db_invalid'}})],
    [409, Response.json({code:200, result:{reloaded:false,error:'directory_db_immutable'}})],
    [409, Response.json({code:200, result:{reloaded:false,error:'directory_conflict'}})],
    [409, Response.json({code:409})],
    [502, Response.json({code:202, msg:'do-not-echo'})],
    [502, Response.json({code:200, result:{reloaded:false,world:{_id:1,n:'一区',game_db:'gameDb',fighting_db:'fightingDb'}}})],
    [502, Response.json({code:200, result:{reloaded:true,world:{_id:2,n:'一区',game_db:'gameDb',fighting_db:'fightingDb'}}})],
    [502, Response.json({code:200, result:{reloaded:true,world:{_id:1,n:'旧名',game_db:'gameDb',fighting_db:'fightingDb'}}})],
    [502, Response.json({code:200, result:{reloaded:true,world:{_id:1,n:'一区',game_db:'gameDb2',fighting_db:'fightingDb'}}})],
    [502, Response.json({code:200, result:{reloaded:true,world:{_id:1,n:'一区',game_db:'gameDb'}}})],
    [502, new Response('not JSON')],
  ];
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw Error('do-not-echo'); });
  for (const [status, response] of responses) {
    fetchMock.mock.mockImplementationOnce(async () => response);
    await assert.rejects(
      publishWorldDirectoryEntry(1, '一区', { game_db: 'gameDb', fighting_db: 'fightingDb' }),
      error => error.statusCode === status && !error.message.includes('do-not-echo'),
    );
  }
  await assert.rejects(publishWorldDirectoryEntry(1, '一区', { game_db: 'gameDb', fighting_db: 'fightingDb' }), {statusCode:502});
  assert.equal(fetchMock.mock.callCount(), responses.length + 1);
});

test('directory credentials are not sent when URL, token, or database keys are invalid and never fall back to old keys', async context => {
  for (const base of ['http://198.51.100.1', 'http://inter.example.test', 'http://0xc0a87b01', 'https://user@op.example.test',
    'https://op.example.test/a/..', 'https://op.example.test/?', 'https://op.example.test/#', 'ftp://op.example.test']) {
    await context.test(base, async fixture => {
      configure(fixture, {...interSettings, GM_INTER_BASE_URL:base});
      const read = directoryCredential(fixture);
      const send = fixture.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected'); });
      await assert.rejects(publishWorldDirectoryEntry(1, '一区'), {statusCode:503});
      assert.equal(read.mock.callCount(), 0);
      assert.equal(send.mock.callCount(), 0);
    });
  }
  configure(context, interSettings);
  const readInvalidDb = directoryCredential(context);
  const sendInvalidDb = context.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected'); });
  for (const bad of [{ game_db: '', fighting_db: 'fightingDb' }, { game_db: 'gameDb', fighting_db: '__proto__' }]) {
    await assert.rejects(publishWorldDirectoryEntry(1, '一区', bad), { statusCode: 400 });
  }
  assert.equal(readInvalidDb.mock.callCount(), 0);
  assert.equal(sendInvalidDb.mock.callCount(), 0);

  directoryCredential(context, '');
  await assert.rejects(publishWorldDirectoryEntry(1, '一区'), {statusCode:503});
  assert.equal(sendInvalidDb.mock.callCount(), 0);
});

test('publishes the native document and requires an acknowledgement of its applied fields', async context => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 200, result: { reloaded: true, world },
  }));

  await publishOpServerConfig(world);
  assert.equal(fetchMock.mock.callCount(), 1);
  const [target, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(target.href, url);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.Cookie, undefined);
  assert.equal(request.headers.Authorization, `Bearer ${token}`);
  assert.deepEqual(JSON.parse(request.body), world);
  assert.equal(request.redirect, 'error');
});

test('does not report success if OP drops minutes or has not reloaded', async context => {
  configure(context);
  const responses = [
    { reloaded: true, world: { ...world, start: [2026, 10, 23, 0] } },
    { reloaded: false, world },
  ];
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 200, result: responses.shift() }));

  for (const _ of [0, 1]) {
    await assert.rejects(publishOpServerConfig(world), error => error.statusCode === 502 && /待确认/.test(error.message));
  }
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('clearing wsurl requires an acknowledgement with the field removed', async context => {
  configure(context);
  const { wsurl, ...withoutWsurl } = world;
  const responses = [withoutWsurl, { ...withoutWsurl, wsurl }];
  context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 200, result: { reloaded: true, world: responses.shift() } }));
  await publishOpServerConfig({ ...world, wsurl: '' });
  await assert.rejects(publishOpServerConfig({ ...world, wsurl: '' }), /待确认/);
});

test('does not send a publish request for another world', async context => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  await assert.rejects(publishOpServerConfig({ ...world, _id: 112 }), error => (
    error.statusCode === 403 && /仅授权区服 111/.test(error.message)
  ));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('publish rejection or connection loss never retries the write or reveals upstream details', async context => {
  configure(context);
  const publishResponses = [
    () => Response.json({ code: 203, error: 'upstream details' }, { status: 403 }),
    () => { throw new Error('upstream details'); },
  ];
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => publishResponses.shift()());
  for (const message of [/拒绝发布请求（HTTP 403）/, /待确认/]) {
    await assert.rejects(publishOpServerConfig(world), error => (
      error.statusCode === 502 && message.test(error.message) && !/upstream details/.test(error.message)
    ));
  }
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('reports missing server configuration before making a request', async context => {
  configure(context, { OP_WORLD_PUBLISH_TOKEN: undefined });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  await assert.rejects(publishOpServerConfig(world), { statusCode: 503 });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('does not send the publish credential to a non-loopback HTTP URL', async context => {
  configure(context, { OP_WORLD_PUBLISH_URL: url.replace('https:', 'http:') });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  await assert.rejects(publishOpServerConfig(world), { statusCode: 503 });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('does not send the publish credential to a different route', async context => {
  configure(context, { OP_WORLD_PUBLISH_URL: url.replace('env=1', 'env=2') });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  await assert.rejects(publishOpServerConfig(world), { statusCode: 503 });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('publishes the native document as a form to the same-origin private Inter address', async context => {
  configure(context, interSettings);
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 200, result: { reloaded: true, world },
  }));

  await publishOpServerConfig(world);
  await assert.rejects(publishOpServerConfig({ ...world, _id: 112 }), { statusCode: 403 });
  assert.equal(fetchMock.mock.callCount(), 1);
  const [target, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(target.href, interSettings.OP_WORLD_PUBLISH_URL);
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.deepEqual(request.headers, { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.ok(request.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(request.body), { code: interSecret, world: JSON.stringify(world) });
});

test('does not send the Inter secret when the route, origin, or credential is invalid', async context => {
  const cases = [
    ['different origin', { GM_INTER_BASE_URL: 'http://192.168.123.1:8112' }],
    ['missing base', { GM_INTER_BASE_URL: undefined }],
    ['missing secret', { GM_INTER_SECRET: undefined }],
    ['query', { OP_WORLD_PUBLISH_URL: interBase + interPath + '?env=1' }],
    ['empty fragment', { OP_WORLD_PUBLISH_URL: interBase + interPath + '#' }],
    ['public HTTP', { GM_INTER_BASE_URL: 'http://198.51.100.1:8111', OP_WORLD_PUBLISH_URL: 'http://198.51.100.1:8111' + interPath }],
    ['DNS HTTP', { GM_INTER_BASE_URL: 'http://inter.example.test', OP_WORLD_PUBLISH_URL: 'http://inter.example.test' + interPath }],
    ['encoded IPv4 HTTP', { OP_WORLD_PUBLISH_URL: 'http://0xc0a87b01:8111' + interPath }],
  ];
  for (const [label, overrides] of cases) {
    await context.test(label, async fixture => {
      configure(fixture, { ...interSettings, ...overrides });
      const fetchMock = fixture.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
      await assert.rejects(publishOpServerConfig(world), { statusCode: 503 });
      assert.equal(fetchMock.mock.callCount(), 0);
    });
  }
});

test('Inter failure or mismatched acknowledgement does not retry on either channel', async context => {
  configure(context, interSettings);
  const responses = [
    Response.json({ code: 202, msg: 'upstream details' }, { status: 202 }),
    Response.json({ code: 200, result: { reloaded: true, world: { ...world, fighting_db: 'otherDb' } } }),
  ];
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (const _ of [0, 1]) {
    await assert.rejects(publishOpServerConfig(world), error => (
      error.statusCode === 502 && /待确认/.test(error.message) && !/upstream details/.test(error.message)
    ));
  }
  assert.deepEqual(fetchMock.mock.calls.map(call => call.arguments[0].href), [
    interSettings.OP_WORLD_PUBLISH_URL, interSettings.OP_WORLD_PUBLISH_URL,
  ]);
});

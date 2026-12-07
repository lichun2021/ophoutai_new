import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const h3 = require('h3');

const ctrlSource = ts.transpileModule(
  await readFile(new URL('../server/controller/playerMessages.ts', import.meta.url), 'utf8'),
  {
    fileName: 'playerMessages.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    reportDiagnostics: true,
  },
);
assert.deepEqual(ctrlSource.diagnostics, []);

function createAdminEvent(method, url, { adminId = null, body = null, params = {} } = {}) {
  const payload = body !== null ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = url;
  req.headers = {
    'content-type': 'application/json',
    ...(payload ? { 'content-length': String(Buffer.byteLength(payload)) } : {}),
    ...(adminId !== null ? { authorization: String(adminId) } : {}),
  };
  req.socket = {};
  const evt = h3.createEvent(req, { statusCode: 200, setHeader() {}, getHeader() {} });
  evt.context.params = params;
  if (adminId !== null) evt.context.adminId = adminId;
  return evt;
}

function loadController(overrides = {}) {
  const module = { exports: {} };
  const deps = {
    h3,
    '../db': { sql: overrides.sql || (async () => []) },
    '../model/admin': {
      getAdminWithPermissions: overrides.getAdminWithPermissions || (async () => null),
    },
  };
  runInNewContext(
    ctrlSource.outputText,
    {
      module,
      exports: module.exports,
      console,
      URL,
      URLSearchParams,
      require(dep) {
        if (Object.hasOwn(deps, dep)) return deps[dep];
        throw new Error(`Unexpected require: ${dep}`);
      },
    },
    { filename: 'op-admin/playerMessages.ts' },
  );
  return module.exports;
}

test('all player-messages and landing-config endpoints reject unauthenticated (401) and non-super-admin (403)', async () => {
  const ctrl = loadController({
    getAdminWithPermissions: async (id) => ({ id, name: 'agent_1', level: 1 }),
  });

  await assert.rejects(
    () => ctrl.listPlayerMessages(createAdminEvent('GET', '/api/admin/player-messages')),
    (err) => err.statusCode === 401,
  );
  await assert.rejects(
    () => ctrl.listPlayerMessages(createAdminEvent('GET', '/api/admin/player-messages', { adminId: 2 })),
    (err) => err.statusCode === 403,
  );
  await assert.rejects(
    () => ctrl.updatePlayerMessage(createAdminEvent('PUT', '/api/admin/player-messages/1', { adminId: 2, params: { id: '1' }, body: { status: 1 } })),
    (err) => err.statusCode === 403,
  );
  await assert.rejects(
    () => ctrl.getAdminLandingConfig(createAdminEvent('GET', '/api/admin/landing-config', { adminId: 2 })),
    (err) => err.statusCode === 403,
  );
  await assert.rejects(
    () => ctrl.saveAdminLandingConfig(createAdminEvent('POST', '/api/admin/landing-config', { adminId: 2, body: { banners: [{ image: '/images/a.jpg' }] } })),
    (err) => err.statusCode === 403,
  );
});

test('super admin can list filtered player messages and update status/remark', async () => {
  const executed = [];
  const ctrl = loadController({
    getAdminWithPermissions: async (id) => ({ id, name: 'root_admin', level: 0 }),
    sql: async ({ query, values }) => {
      executed.push({ query, values });
      if (query.includes('COUNT(*) AS total FROM player_messages')) {
        return [{ total: 1 }];
      }
      if (query.includes('SUM(CASE WHEN status = 0')) {
        return [{ total: 5, pending: 2, processing: 1, resolved: 1, ignored: 1 }];
      }
      if (query.includes('SELECT id, ticket_no')) {
        return [{ id: 12, ticket_no: 'FB20261207AABBCC', category: 'download', status: 0 }];
      }
      if (query.includes('SELECT id FROM player_messages WHERE id = ?')) {
        return values[0] === 12 ? [{ id: 12 }] : [];
      }
      return { affectedRows: 1 };
    },
  });

  const listRes = await ctrl.listPlayerMessages(
    createAdminEvent('GET', '/api/admin/player-messages?status=0&category=download&channel_code=admin&keyword=AABB', { adminId: 1 }),
  );
  assert.equal(listRes.code, 200);
  assert.equal(listRes.data.total, 1);
  assert.equal(listRes.data.summary.pending, 2);
  assert.equal(listRes.data.list[0].ticket_no, 'FB20261207AABBCC');

  const updRes = await ctrl.updatePlayerMessage(
    createAdminEvent('PUT', '/api/admin/player-messages/12', {
      adminId: 1,
      params: { id: '12' },
      body: { status: 2, admin_remark: '已加微信发送最新安装包' },
    }),
  );
  assert.equal(updRes.code, 200);
  assert.equal(updRes.data.status, 2);
  assert.equal(updRes.data.handled_by, 'root_admin');

  await assert.rejects(
    () => ctrl.updatePlayerMessage(
      createAdminEvent('PUT', '/api/admin/player-messages/999', {
        adminId: 1,
        params: { id: '999' },
        body: { status: 1 },
      }),
    ),
    (err) => err.statusCode === 404,
  );
});

test('saveAdminLandingConfig rejects unsafe image URLs and persists valid config to SystemParams', async () => {
  const saved = new Map();
  const ctrl = loadController({
    getAdminWithPermissions: async (id) => ({ id, name: 'root_admin', level: 0 }),
    sql: async ({ query, values }) => {
      if (query.includes('SELECT id FROM SystemParams')) {
        return saved.has(values[0]) ? [{ id: 1 }] : [];
      }
      if (query.includes('INSERT INTO SystemParams')) {
        saved.set(values[0], values[1]);
        return { affectedRows: 1 };
      }
      if (query.includes('UPDATE SystemParams')) {
        saved.set(values[1], values[0]);
        return { affectedRows: 1 };
      }
      return [];
    },
  });

  await assert.rejects(
    () => ctrl.saveAdminLandingConfig(
      createAdminEvent('POST', '/api/admin/landing-config', {
        adminId: 1,
        body: {
          banners: [{ image: 'javascript:alert(1)', title: 'bad' }],
        },
      }),
    ),
    (err) => err.statusCode === 400,
  );

  const okRes = await ctrl.saveAdminLandingConfig(
    createAdminEvent('POST', '/api/admin/landing-config', {
      adminId: 1,
      body: {
        banners: [
          { image: '/images/hero-banner-1.jpg', title: '图1', subtitle: '副1' },
          { image: 'https://cdn.example.com/banner2.jpg', title: '图2', subtitle: '副2' },
        ],
        landing_subtitle: '启航新世界',
        landing_tags: '伙伴养成,航海冒险',
        landing_intro: '游戏简介',
        landing_notice: '最新公告',
        landing_highlights: '福利1\n福利2',
        kefu_line: 'https://kefu.example.com',
      },
    }),
  );

  assert.equal(okRes.code, 200);
  assert.equal(okRes.data.banners.length, 2);
  assert.equal(saved.get('landing_subtitle'), '启航新世界');
  assert.equal(saved.get('kefu_line'), 'https://kefu.example.com');
});

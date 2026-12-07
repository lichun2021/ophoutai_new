import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const h3 = require('h3');

const landingSource = ts.transpileModule(
  await readFile(new URL('../server/controller/landing.ts', import.meta.url), 'utf8'),
  {
    fileName: 'landing.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    reportDiagnostics: true,
  },
);
assert.deepEqual(landingSource.diagnostics, []);

const authGuardSource = ts.transpileModule(
  await readFile(new URL('../server/middleware/auth-guard.ts', import.meta.url), 'utf8'),
  {
    fileName: 'auth-guard.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    reportDiagnostics: true,
  },
);
assert.deepEqual(authGuardSource.diagnostics, []);

function createJsonEvent(method, url, body = null, headers = {}) {
  const payload = body !== null ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = url;
  req.headers = {
    'content-type': 'application/json',
    ...(payload ? { 'content-length': String(Buffer.byteLength(payload)) } : {}),
    'user-agent': 'UnitTestAgent/1.0',
    ...headers,
  };
  req.socket = { remoteAddress: '203.0.113.10' };
  return h3.createEvent(req, { statusCode: 200, setHeader() {}, getHeader() {} });
}

function loadLandingController(overrides = {}) {
  const module = { exports: {} };
  const deps = {
    'node:crypto': crypto,
    h3,
    '../db': { sql: overrides.sql || (async () => []) },
    '../utils/captcha': { verifyCaptcha: overrides.verifyCaptcha || (async () => true) },
    '../utils/requestIp': { getRequestClientIp: overrides.getRequestClientIp || (() => '203.0.113.10') },
    '@quantum/shared/server/utils/jwt': {
      requireAuth: overrides.requireAuth || (async () => { throw new Error('no cookie'); }),
    },
    '../utils/redis-cluster': {
      getRedisCluster: () => overrides.redis || { incr: async () => 1, expire: async () => 1 },
    },
  };

  runInNewContext(
    landingSource.outputText,
    {
      module,
      exports: module.exports,
      console,
      Buffer,
      URL,
      URLSearchParams,
      require(dep) {
        if (Object.hasOwn(deps, dep)) return deps[dep];
        throw new Error(`Unexpected require: ${dep}`);
      },
    },
    { filename: 'user-center/landing.ts' },
  );
  return module.exports;
}

function loadAuthGuard() {
  const module = { exports: {} };
  runInNewContext(
    authGuardSource.outputText,
    {
      module,
      exports: module.exports,
      console,
      URL,
      defineEventHandler: h3.defineEventHandler,
      getRequestURL: h3.getRequestURL,
      getCookie: h3.getCookie,
      setResponseStatus: h3.setResponseStatus,
      sendRedirect: h3.sendRedirect,
      createError: h3.createError,
      getHeader: h3.getHeader,
      require(dep) {
        if (dep === 'h3') return h3;
        if (dep === '@quantum/shared/server/utils/directAdminAccess') {
          return { shouldDenyDirectAdminAccess: () => false };
        }
        if (dep === '../utils/auth') {
          return { verifyAdminSession: async () => ({ ok: false }) };
        }
        if (dep === '../model/admin') {
          return { isAdminActive: async () => false };
        }
        return {};
      },
    },
    { filename: 'user-center/auth-guard.ts' },
  );
  return module.exports.default;
}

test('getLandingConfig reads Games download URLs, validates channel without leaking admin info, and sanitizes banner URLs', async () => {
  const sqlCalls = [];
  const ctrl = loadLandingController({
    sql: async ({ query, values }) => {
      sqlCalls.push({ query, values });
      if (query.includes('FROM Games')) {
        return [{
          id: 1,
          game_name: '启航',
          game_code: 'op',
          icon_url: 'https://cdn.example.com/icon.png',
          supported_devices: 'All',
          ios_download_url: 'https://dl.example.com/ios',
          android_download_url: 'https://dl.example.com/android.apk',
          description: '航海冒险游戏',
        }];
      }
      if (query.includes('FROM Admins')) {
        return [{ id: 1, channel_code: 'admin', is_active: 1, name: 'secret_super_admin' }];
      }
      if (query.includes('FROM SystemParams')) {
        return [
          {
            key: 'landing_banners',
            content: JSON.stringify([
              { image: 'javascript:alert(1)', title: '恶意协议应回退', subtitle: '副标题1' },
              { image: 'https://cdn.example.com/b2.jpg', title: '图2', subtitle: '副标题2' },
            ]),
          },
          { key: 'ptb_exchange_rate', content: '10' },
          { key: 'kefu_line', content: 'https://kefu.example.com' },
        ];
      }
      return [];
    },
  });

  const evt = createJsonEvent('GET', '/api/user/landing-config?c=admin&g=op');
  const res = await ctrl.getLandingConfig(evt);

  assert.equal(res.code, 200);
  assert.equal(res.data.game.game_name, '启航');
  assert.equal(res.data.game.android_download_url, 'https://dl.example.com/android.apk');
  assert.equal(res.data.game.ios_download_url, 'https://dl.example.com/ios');
  assert.equal(res.data.channel.valid, true);
  assert.equal(res.data.channel.code, 'admin');
  assert.equal(Object.hasOwn(res.data.channel, 'name'), false);
  // 恶意 javascript: 协议必须被拦截回退为默认图
  assert.equal(res.data.landing.banners[0].image, '/images/hero-banner-1.jpg');
  assert.equal(res.data.landing.banners[1].image, 'https://cdn.example.com/b2.jpg');
  assert.equal(res.data.contact.kefu_line, 'https://kefu.example.com');
  assert.equal(res.data.benefits.ptb_exchange_rate, 10);
});

test('submitPlayerFeedback rejects invalid captcha and invalid contact fields', async () => {
  const badCaptchaCtrl = loadLandingController({
    verifyCaptcha: async () => false,
  });
  await assert.rejects(
    () => badCaptchaCtrl.submitPlayerFeedback(
      createJsonEvent('POST', '/api/user/feedback', {
        category: 'download',
        contact_type: 'wechat',
        contact_value: 'wx_player01',
        content: '需要最新安卓安装包链接',
        captcha_token: 'tok',
        captcha_input: '0000',
      }),
    ),
    (err) => err.statusCode === 400 && err.message.includes('验证码'),
  );

  const okCaptchaCtrl = loadLandingController({
    verifyCaptcha: async () => true,
  });
  await assert.rejects(
    () => okCaptchaCtrl.submitPlayerFeedback(
      createJsonEvent('POST', '/api/user/feedback', {
        category: 'download',
        contact_type: 'invalid_type',
        contact_value: 'wx_player01',
        content: '需要最新安卓安装包链接',
        captcha_token: 'tok',
        captcha_input: 'ABCD',
      }),
    ),
    (err) => err.statusCode === 400,
  );
});

test('submitPlayerFeedback binds logged-in user_id, generates ticket_no, and enforces Redis rate limit', async () => {
  const inserted = [];
  let counter = 0;
  const ctrl = loadLandingController({
    verifyCaptcha: async () => true,
    requireAuth: async () => ({ userId: 10002, username: 'player_vip', channelCode: 'ch888' }),
    redis: {
      incr: async () => ++counter,
      expire: async () => 1,
    },
    sql: async ({ query, values }) => {
      if (query.includes('INSERT INTO player_messages')) {
        inserted.push(values);
      }
      return { affectedRows: 1 };
    },
  });

  const res = await ctrl.submitPlayerFeedback(
    createJsonEvent('POST', '/api/user/feedback', {
      category: 'payment',
      contact_type: 'wechat',
      contact_value: 'wx_vip_10002',
      content: '咨询月卡和终身卡可以同时购买吗？',
      captcha_token: 'tok',
      captcha_input: 'ABCD',
    }),
  );

  assert.equal(res.code, 200);
  assert.match(res.data.ticket_no, /^FB\d{8}[0-9A-F]{6}$/);
  assert.equal(inserted.length, 1);
  // [ticketNo, category, contactType, contactValue, accountHint, content, channelCode, gameCode, userId, ...]
  assert.equal(inserted[0][1], 'payment');
  assert.equal(inserted[0][4], 'player_vip');
  assert.equal(inserted[0][6], 'ch888');
  assert.equal(inserted[0][8], 10002);

  // 模拟同一 IP 超过 5 次触发 429 频控
  counter = 5;
  await assert.rejects(
    () => ctrl.submitPlayerFeedback(
      createJsonEvent('POST', '/api/user/feedback', {
        category: 'download',
        contact_type: 'qq',
        contact_value: '123456789',
        content: '再次请求测试频控拦截',
        captcha_token: 'tok',
        captcha_input: 'ABCD',
      }),
    ),
    (err) => err.statusCode === 429,
  );
});

test('user-center auth-guard allows /api/user/landing-config and /api/user/feedback without login cookie', async () => {
  const guard = loadAuthGuard();
  const res1 = await guard(createJsonEvent('GET', '/api/user/landing-config?c=admin&g=op'));
  const res2 = await guard(createJsonEvent('POST', '/api/user/feedback', {}));
  assert.equal(res1, undefined);
  assert.equal(res2, undefined);
});

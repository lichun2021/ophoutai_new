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

const paymentSource = ts.transpileModule(
  await readFile(new URL('../server/controller/payment.ts', import.meta.url), 'utf8'),
  {
    fileName: 'payment.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    reportDiagnostics: true,
  },
);
assert.deepEqual(paymentSource.diagnostics, []);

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

function loadUserCenterPaymentController(mockFetch, deps = {}) {
  const module = { exports: {} };
  const stub = {};
  runInNewContext(paymentSource.outputText, {
    module,
    exports: module.exports,
    console,
    Buffer,
    URL,
    URLSearchParams,
    AbortSignal,
    fetch: mockFetch,
    process: { env: { OP_ADMIN_BASE_URL: 'http://127.0.0.1:3003' } },
    defineEventHandler: h3.defineEventHandler,
    readBody: h3.readBody,
    createError: h3.createError,
    require(dep) {
      if (dep === 'h3') return h3;
      if (dep === 'crypto') return crypto;
      if (Object.hasOwn(deps, dep)) return deps[dep];
      return stub;
    },
  }, { filename: 'user-center/payment.ts' });
  return module.exports;
}

test('user-center handleCashierPaymentNotify proxies GET query string directly to op-admin', async () => {
  const calls = [];
  const ctrl = loadUserCenterPaymentController(async (url, init) => {
    calls.push({ url, init });
    return {
      status: 200,
      async text() {
        return 'SUCCESS';
      },
    };
  });

  const evt = h3.createEvent(
    {
      method: 'GET',
      url: '/api/payment/cashier-notify?trade_no=T123&trade_status=TRADE_SUCCESS&money=10.00&sign=abc',
      headers: { 'x-forwarded-for': '1.2.3.4', 'user-agent': 'BaboPay/1.0' },
      socket: {},
    },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );

  const res = await ctrl.handleCashierPaymentNotify(evt);
  assert.equal(res, 'SUCCESS');
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    'http://127.0.0.1:3003/api/payment/cashier-notify?trade_no=T123&trade_status=TRADE_SUCCESS&money=10.00&sign=abc',
  );
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers['x-forwarded-for'], '1.2.3.4');
});

test('user-center handleThirdPartyNotify proxies POST raw body and content-type to op-admin', async () => {
  const calls = [];
  const ctrl = loadUserCenterPaymentController(async (url, init) => {
    calls.push({ url, init });
    return {
      status: 200,
      async text() {
        return 'SUCCESS';
      },
    };
  });

  const rawPayload = 'trade_no=T456&out_trade_no=O456&trade_status=TRADE_SUCCESS&money=6.00&sign=xyz';
  const req = Readable.from([Buffer.from(rawPayload)]);
  Object.assign(req, {
    method: 'POST',
    url: '/api/payment/third-party-notify',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(Buffer.byteLength(rawPayload)),
    },
    socket: {},
  });
  const evt = h3.createEvent(req, { statusCode: 200, setHeader() {}, getHeader() {} });

  const res = await ctrl.handleThirdPartyNotify(evt);
  assert.equal(res, 'SUCCESS');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:3003/api/payment/third-party-notify');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, rawPayload);
  assert.equal(calls[0].init.headers['content-type'], 'application/x-www-form-urlencoded');
});

test('getPaymentByTransId works without login and exposes only sanitized receipt fields', async () => {
  const ctrl = loadUserCenterPaymentController(globalThis.fetch, {
    '../model/payment': {
      async detailByTransId(txId) {
        if (txId !== 'zfb_manual_5_1796557507377_0tda67') return null;
        return {
          id: 46,
          user_id: 2,
          wuid: 'secret_wuid',
          role_id: 'role_9',
          ip: '43.199.31.40',
          server_url: 'cashier://manual-platform-coin',
          ptb_before: '95170.00',
          ptb_change: '10.00',
          ptb_after: '95180.00',
          msg: 'MANUAL_CHANNEL_PLATFORM_COIN',
          transaction_id: 'zfb_manual_5_1796557507377_0tda67',
          mch_order_id: '20261206194508004813',
          product_name: '平台币充值',
          amount: '1.00',
          payment_way: '支付宝',
          payment_status: 3,
          created_at: '2026-12-06T11:45:07.000Z',
          callback_at: '2026-12-06T11:45:57.000Z',
        };
      },
    },
    '@quantum/shared/server/utils/jwt': {
      async requireAuth() {
        throw new Error('should not require auth for public receipt lookup');
      },
    },
  });

  const evt = h3.createEvent(
    { method: 'GET', url: '/api/payment/trans/zfb_manual_5_1796557507377_0tda67', headers: {}, socket: {} },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );
  evt.context.params = { transaction_id: 'zfb_manual_5_1796557507377_0tda67' };

  const res = await ctrl.getPaymentByTransId(evt);
  assert.equal(res.code, 200);
  assert.deepEqual({ ...res.data }, {
    transaction_id: 'zfb_manual_5_1796557507377_0tda67',
    mch_order_id: '20261206194508004813',
    product_name: '平台币充值',
    amount: '1.00',
    payment_way: '支付宝',
    payment_status: 3,
    created_at: '2026-12-06T11:45:07.000Z',
    updated_at: '2026-12-06T11:45:57.000Z',
  });
  assert.equal('user_id' in res.data, false);
  assert.equal('ip' in res.data, false);
  assert.equal('ptb_after' in res.data, false);

  const badEvt = h3.createEvent(
    { method: 'GET', url: '/api/payment/trans/bad..id', headers: {}, socket: {} },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );
  badEvt.context.params = { transaction_id: 'bad..id' };
  const badRes = await ctrl.getPaymentByTransId(badEvt);
  assert.equal(badRes.code, 400);
});

test('user-center auth-guard allows public /api/payment/trans/:id without login cookie', async () => {
  const module = { exports: {} };
  runInNewContext(authGuardSource.outputText, {
    module,
    exports: module.exports,
    console,
    URL,
    require(dep) {
      if (dep === 'h3') return h3;
      if (dep === '@quantum/shared/server/utils/directAdminAccess') {
        return { shouldDenyDirectAdminAccess: () => false };
      }
      if (dep === '../utils/auth') {
        return { verifyAdminSession: () => ({ ok: false }) };
      }
      throw new Error(`Unexpected dep: ${dep}`);
    },
  }, { filename: 'auth-guard.ts' });

  const guard = module.exports.default;
  const evt = h3.createEvent(
    {
      method: 'GET',
      url: '/api/payment/trans/zfb_manual_5_1796557507377_0tda67',
      headers: { host: 'shop.xcppdq.cn' },
      socket: { remoteAddress: '127.0.0.1' },
    },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );

  await assert.doesNotReject(() => guard(evt));
});

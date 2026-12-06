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

function loadUserCenterPaymentController(mockFetch) {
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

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

const sources = Object.fromEntries(await Promise.all(Object.entries({
  paymentChannel: '../server/controller/paymentChannel.ts',
  payment: '../server/controller/payment.ts',
  gateways: '../server/utils/paymentGateways.ts',
  systemConfig: '../server/utils/systemConfig.ts',
}).map(async ([name, relPath]) => {
  const { outputText, diagnostics } = ts.transpileModule(
    await readFile(new URL(relPath, import.meta.url), 'utf8'),
    {
      fileName: relPath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      reportDiagnostics: true,
    },
  );
  assert.deepEqual(diagnostics, []);
  return [name, outputText];
})));

function createChannelFixture(initialParams = {}) {
  const rows = Object.entries(initialParams).map(([key, content], idx) => ({
    id: idx + 1,
    key,
    content,
  }));

  async function sql({ query, values = [] }) {
    if (/SELECT content FROM SystemParams WHERE `key` = \?/i.test(query)) {
      const found = rows.find((r) => r.key === values[0]);
      return found ? [{ content: found.content }] : [];
    }
    if (/SELECT id FROM SystemParams WHERE `key` = \? LIMIT 1/i.test(query)) {
      const found = rows.find((r) => r.key === values[0]);
      return found ? [{ id: found.id }] : [];
    }
    if (/UPDATE SystemParams SET content = \? WHERE `key` = \?/i.test(query)) {
      const [content, key] = values;
      let affectedRows = 0;
      for (const row of rows) {
        if (row.key === key) {
          row.content = content;
          affectedRows += 1;
        }
      }
      return { affectedRows };
    }
    if (/INSERT INTO SystemParams \(`key`, content\) VALUES \(\?, \?\)/i.test(query)) {
      const [key, content] = values;
      rows.push({ id: rows.length + 1, key, content });
      return { insertId: rows.length, affectedRows: 1 };
    }
    throw new Error(`Unexpected SQL: ${query}`);
  }

  function load(name, dependencies) {
    const module = { exports: {} };
    runInNewContext(sources[name], {
      module,
      exports: module.exports,
      console,
      Buffer,
      URL,
      URLSearchParams,
      AbortSignal,
      process: { env: {} },
      require(dep) {
        if (dep === 'h3') return h3;
        if (dep === 'crypto') return crypto;
        assert(Object.hasOwn(dependencies, dep), `Unexpected dependency: ${dep}`);
        return dependencies[dep];
      },
    }, { filename: `${name}.ts` });
    return module.exports;
  }

  const systemConfig = load('systemConfig', { '../db': { sql } });
  const gateways = load('gateways', { '../db': { sql }, './systemConfig': systemConfig });
  const controller = load('paymentChannel', {
    '../db': { sql },
    '../utils/systemConfig': systemConfig,
    '../model/payment': {},
    '../utils/paymentGateways': gateways,
  });

  return { rows, controller, systemConfig, gateways };
}

function makePostEvent(body) {
  const payload = JSON.stringify(body);
  const req = Readable.from([Buffer.from(payload)]);
  Object.assign(req, {
    method: 'POST',
    url: '/api/admin/payment-channels/switch',
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) },
    socket: {},
  });
  return h3.createEvent(req, { statusCode: 200, setHeader() {}, getHeader() {} });
}

test('switchPaymentChannel inserts payment row when SystemParams has no payment key', async () => {
  const { rows, controller } = createChannelFixture({});

  const before = await controller.getAllPaymentChannels(makePostEvent({}));
  assert.equal(before.data.currentChannel, '1');

  const switched = await controller.switchPaymentChannel(makePostEvent({ channel_id: 5 }));
  assert.equal(switched.code, 200);
  assert.equal(switched.data.channel_id, '5');
  assert.deepEqual(rows.filter((r) => r.key === 'payment'), [{ id: 1, key: 'payment', content: '5' }]);

  const after = await controller.getAllPaymentChannels(makePostEvent({}));
  assert.equal(after.data.currentChannel, '5');
  assert.equal(after.data.channels.find((c) => c.id === '5')?.isDefault, true);
  assert.equal(after.data.channels.find((c) => c.id === '1')?.isDefault, false);
});

test('switchPaymentChannel updates existing payment row without duplicating', async () => {
  const { rows, controller } = createChannelFixture({ payment: '1' });

  await controller.switchPaymentChannel(makePostEvent({ channel_id: '5' }));
  assert.equal(rows.filter((r) => r.key === 'payment').length, 1);
  assert.equal(rows.find((r) => r.key === 'payment')?.content, '5');

  const after = await controller.getAllPaymentChannels(makePostEvent({}));
  assert.equal(after.data.currentChannel, '5');
});

test('switchPaymentChannel rejects invalid or unknown channel_id', async () => {
  const { controller } = createChannelFixture({});
  await assert.rejects(
    () => controller.switchPaymentChannel(makePostEvent({ channel_id: '' })),
    (err) => err?.statusCode === 400,
  );
  await assert.rejects(
    () => controller.switchPaymentChannel(makePostEvent({ channel_id: '999' })),
    (err) => err?.statusCode === 404,
  );
});

test('handleCashierPaymentNotify matches order via out_trade_no/param when gateway trade_no differs', async () => {
  const localOrder = {
    id: 101,
    user_id: 2,
    wuid: 'user_1794442910035',
    transaction_id: 'wx_server_tx_12345',
    mch_order_id: 'wx_client_order_999',
    payment_way: '微信',
    payment_id: 5,
    product_name: '平台币充值',
    amount: '50.00',
    payment_status: 1,
  };
  let statusUpdated = null;
  let coinsAdded = null;
  let ptbSnapshot = null;

  async function sql({ query, values = [] }) {
    if (/SELECT \* FROM PaymentRecords WHERE transaction_id IN/i.test(query)) {
      const half = values.length / 2;
      const keys = values.slice(0, half);
      if (keys.includes(localOrder.transaction_id) || keys.includes(localOrder.mch_order_id)) {
        return [localOrder];
      }
      return [];
    }
    if (/SELECT content FROM SystemParams WHERE `key` = \?/i.test(query)) {
      if (values[0] === 'ptb_exchange_rate') return [{ content: '10' }];
      if (values[0] === 'payment_routing_enabled') return [{ content: 'false' }];
      return [];
    }
    if (/SELECT id, platform_coins FROM Users WHERE id = \?/i.test(query)) {
      return [{ id: 2, platform_coins: '100' }];
    }
    if (/INSERT INTO logs/i.test(query)) {
      return { insertId: 1 };
    }
    throw new Error(`Unexpected SQL: ${query}`);
  }

  function load(name, dependencies) {
    const module = { exports: {} };
    runInNewContext(sources[name], {
      module,
      exports: module.exports,
      console,
      Buffer,
      URL,
      URLSearchParams,
      AbortSignal,
      process: { env: {} },
      readBody: h3.readBody,
      getQuery: h3.getQuery,
      getHeader: h3.getHeader,
      setResponseStatus: h3.setResponseStatus,
      defineEventHandler: h3.defineEventHandler,
      require(dep) {
        if (dep === 'h3') return h3;
        if (dep === 'crypto') return crypto;
        assert(Object.hasOwn(dependencies, dep), `Unexpected dependency: ${dep}`);
        return dependencies[dep];
      },
    }, { filename: `${name}.ts` });
    return module.exports;
  }

  const systemConfig = load('systemConfig', { '../db': { sql } });
  const gateways = load('gateways', { '../db': { sql }, './systemConfig': systemConfig });
  const paymentCtrl = load('payment', {
    '../db': { sql },
    '../model/payment': {
      async updateOrderStatus(txId, status, notifyAt, callbackAt, tradeNo) {
        statusUpdated = { txId, status, notifyAt, callbackAt, tradeNo };
      },
      async updateByTransactionId(txId, patch) {
        ptbSnapshot = { txId, patch };
      },
    },
    '../model/externalGiftPackage': {},
    '../model/paymentSettings': {},
    '../model/admin': {},
    '../model/user': {
      async updatePlatformCoinsUnified(userId, amount) {
        coinsAdded = { userId, amount };
        return { success: true, newBalance: 100 + amount };
      },
    },
    '../utils/redis-cluster': {},
    '../utils/systemConfig': systemConfig,
    '../model/gameServers': {},
    '../model/gameCharacters': {},
    '@quantum/shared/server/utils/userAutoLogin': {},
    '@quantum/shared/server/utils/opSdkPtb': {},
    '../utils/opPaymentInter': {},
    '../model/opSdkPtbPayment': {},
    '../utils/paymentGateways': gateways,
  });

  const md5Key = gateways.gatewayParamSets['5'].credentials.md5Key;
  const callbackParams = {
    pid: gateways.gatewayParamSets['5'].credentials.pid,
    trade_no: 'GATEWAY_TRADE_778899',
    out_trade_no: localOrder.mch_order_id,
    type: 'wxpay',
    name: '平台币充值',
    money: '50.00',
    trade_status: 'TRADE_SUCCESS',
    param: localOrder.transaction_id,
    sign_type: 'md5',
  };
  const signBase = Object.keys(callbackParams)
    .filter((k) => k !== 'sign' && k !== 'sign_type' && callbackParams[k] !== '')
    .sort()
    .map((k) => `${k}=${callbackParams[k]}`)
    .join('&');
  callbackParams.sign = crypto.createHash('md5').update(signBase + md5Key).digest('hex');

  const query = new URLSearchParams(callbackParams).toString();
  const evt = h3.createEvent(
    { method: 'GET', url: `/api/payment/cashier-notify?${query}`, headers: {}, socket: {} },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );

  const res = await paymentCtrl.handleCashierPaymentNotify(evt);
  assert.equal(res, 'SUCCESS');
  assert.equal(statusUpdated?.txId, localOrder.transaction_id);
  assert.equal(statusUpdated?.status, 3);
  assert.equal(statusUpdated?.tradeNo, 'GATEWAY_TRADE_778899');
  assert.deepEqual(coinsAdded, { userId: 2, amount: 500 });
  assert.equal(ptbSnapshot?.txId, localOrder.transaction_id);
  assert.deepEqual({ ...ptbSnapshot?.patch }, { ptb_before: 100, ptb_change: 500, ptb_after: 600 });
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const h3 = require('h3');

function loadUserClientController(relativePath, overrides = {}) {
  return readFile(new URL(relativePath, import.meta.url), 'utf8').then((raw) => {
    const transpiled = ts.transpileModule(raw, {
      fileName: relativePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      reportDiagnostics: true,
    });
    assert.deepEqual(transpiled.diagnostics, []);

    const module = { exports: {} };
    const sqlQueries = [];
    const giftCalls = [];

    const deps = {
      h3,
      '../db': {
        sql: async ({ query, values }) => {
          sqlQueries.push({ query, values });
          if (query.includes('COUNT(*) as total') || query.includes('COUNT(*) as count') || query.includes('COUNT(*) as completed')) {
            return [{ total: 0, count: 0, completed: 0 }];
          }
          if (query.includes('SUM(amount)')) {
            return [{ total: 0, total_spent: 0 }];
          }
          return [];
        },
      },
      '../model/user': {
        findById: async (id) => ({ id, username: 'wao_player', thirdparty_uid: 'tp_100' }),
        getPlatformCoins: async () => 100,
      },
      '../model/platformCoinRecharge': {},
      '../model/externalGiftPackage': {
        getPlayerGiftPackageRecords: async (...args) => {
          giftCalls.push({ fn: 'records', args });
          return [];
        },
        getPlayerGiftPackageRecordsCount: async (...args) => {
          giftCalls.push({ fn: 'count', args });
          return 0;
        },
      },
      '../model/payment': {},
      '../model/admin': {},
      '../utils/systemConfig': {},
      '../utils/paymentGateways': {},
      ...overrides,
    };

    runInNewContext(
      transpiled.outputText,
      {
        module,
        exports: module.exports,
        console,
        URL,
        URLSearchParams,
        defineEventHandler: h3.defineEventHandler,
        getQuery: h3.getQuery,
        readBody: h3.readBody,
        getHeader: h3.getHeader,
        createError: h3.createError,
        require(dep) {
          if (Object.hasOwn(deps, dep)) return deps[dep];
          throw new Error(`Unexpected require: ${dep}`);
        },
      },
      { filename: relativePath },
    );

    return { ctrl: module.exports, sqlQueries, giftCalls };
  });
}

function makeEvent(url, sessionUserId, params = {}) {
  const evt = h3.createEvent(
    { method: 'GET', url, headers: {}, socket: {} },
    { statusCode: 200, setHeader() {}, getHeader() {} },
  );
  evt.context.userId = sessionUserId;
  evt.context.params = params;
  return evt;
}

for (const [label, filePath] of [
  ['user-center', '../server/controller/userClient.ts'],
  ['op-admin', '../../op-admin/server/controller/userClient.ts'],
]) {
  test(`${label} userClient enforces 3-day window across recharge, spend, home stats, profile stats, and gift records`, async () => {
    const { ctrl, sqlQueries, giftCalls } = await loadUserClientController(filePath);

    // 1. 充值记录
    const r1 = await ctrl.getUserRechargeHistory(makeEvent('/api/client/recharge-history?user_id=42&page=1&pageSize=20', 42));
    assert.equal(r1.code, 200);

    // 2. 平台币消费/购买记录
    const r2 = await ctrl.getUserPlatformCoinSpendHistory(makeEvent('/api/client/spend-history?user_id=42&page=1&pageSize=20', 42));
    assert.equal(r2.code, 200);

    // 3. 首页统计与最近订单
    const r3 = await ctrl.getUserHomeStats(makeEvent('/api/client/user/home-stats?user_id=42', 42));
    assert.equal(r3.code, 200);

    // 4. 个人资料统计
    const r4 = await ctrl.getUserStats(makeEvent('/api/client/user/stats/42', 42, { id: '42' }));
    assert.equal(r4.code, 200);

    // 全部 paymentrecords 查询必须带有最近 3 天限制
    assert.ok(sqlQueries.length >= 11, `Expected at least 11 paymentrecords queries, got ${sqlQueries.length}`);
    for (const q of sqlQueries) {
      assert.match(q.query, /DATE_SUB\(NOW\(\),\s*INTERVAL 3 DAY\)/, `Missing 3-day filter in SQL: ${q.query}`);
    }

    // 5. 礼包记录禁止通过早于 3 天前的 startDate 绕过
    const r5 = await ctrl.getPlayerGiftPackageRecords(
      makeEvent('/api/client/player-gift-packages?user_id=42&startDate=2020-01-01', 42),
    );
    assert.equal(r5.code, 200);
    assert.equal(giftCalls.length, 2);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 3);
    const expectedMin = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    assert.equal(giftCalls[0].args[3], expectedMin);
    assert.equal(giftCalls[1].args[1], expectedMin);

    // 6. IDOR 越权校验依然生效
    const forbidden = await ctrl.getUserRechargeHistory(makeEvent('/api/client/recharge-history?user_id=99', 42));
    assert.equal(forbidden.code, 403);
  });
}

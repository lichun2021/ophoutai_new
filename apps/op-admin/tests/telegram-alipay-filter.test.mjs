import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildExcludeAlipaySuccessSql,
  isAlipayPaymentWay,
  shouldIncludeTelegramRechargeOrder
} from '../server/telegram/rechargeFilter.ts';

const servicePath = path.resolve(import.meta.dirname, '../server/telegram/service.ts');

test('isAlipayPaymentWay detects Chinese, English, and zfb codes while preserving other methods', () => {
  assert.equal(isAlipayPaymentWay('支付宝'), true);
  assert.equal(isAlipayPaymentWay('支付宝H5'), true);
  assert.equal(isAlipayPaymentWay('zfb'), true);
  assert.equal(isAlipayPaymentWay('ZFB_WAP'), true);
  assert.equal(isAlipayPaymentWay('alipay'), true);
  assert.equal(isAlipayPaymentWay('AlipayApp'), true);

  assert.equal(isAlipayPaymentWay('微信'), false);
  assert.equal(isAlipayPaymentWay('wx'), false);
  assert.equal(isAlipayPaymentWay('月卡权益'), false);
  assert.equal(isAlipayPaymentWay('平台币'), false);
  assert.equal(isAlipayPaymentWay(''), false);
  assert.equal(isAlipayPaymentWay(null), false);
  assert.equal(isAlipayPaymentWay(undefined), false);
});

test('shouldIncludeTelegramRechargeOrder excludes only successful Alipay orders', () => {
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '支付宝', payment_status: 3 }), false);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: 'zfb', payment_status: 3 }), false);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: 'Alipay', payment_status: 3 }), false);

  // Unpaid/pending Alipay orders remain included
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '支付宝', payment_status: 0 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '支付宝', payment_status: 1 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '支付宝', payment_status: 5 }), true);

  // WeChat and other non-Alipay orders remain included even when successful
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '微信', payment_status: 3 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: 'wx', payment_status: 3 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '月卡权益', payment_status: 3 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: null, payment_status: 3 }), true);
  assert.equal(shouldIncludeTelegramRechargeOrder({ payment_way: '支付宝', payment_status: null }), true);
});

test('buildExcludeAlipaySuccessSql generates NULL-safe predicates with and without table alias', () => {
  const plain = buildExcludeAlipaySuccessSql();
  assert.match(plain, /payment_status IS NULL OR payment_status <> 3/);
  assert.match(plain, /payment_way IS NULL/);
  assert.match(plain, /payment_way NOT LIKE '%支付宝%'/);
  assert.match(plain, /LOWER\(payment_way\) NOT LIKE '%alipay%'/);
  assert.match(plain, /LOWER\(payment_way\) NOT LIKE 'zfb%'/);
  assert.doesNotMatch(plain, /pr\./);

  const aliased = buildExcludeAlipaySuccessSql('pr');
  assert.match(aliased, /pr\.payment_status IS NULL OR pr\.payment_status <> 3/);
  assert.match(aliased, /pr\.payment_way IS NULL/);
  assert.match(aliased, /pr\.payment_way NOT LIKE '%支付宝%'/);
  assert.match(aliased, /LOWER\(pr\.payment_way\) NOT LIKE '%alipay%'/);
  assert.match(aliased, /LOWER\(pr\.payment_way\) NOT LIKE 'zfb%'/);

  assert.throws(() => buildExcludeAlipaySuccessSql('pr; DROP TABLE users'), /Invalid SQL table alias/);
});

test('Telegram service applies Alipay-success exclusion to all /stats and /recharge cash SQL queries without faking data', () => {
  const source = fs.readFileSync(servicePath, 'utf8');

  assert.match(source, /import\s*\{\s*buildExcludeAlipaySuccessSql\s*\}\s*from\s*'\.\/rechargeFilter'/);

  const queryBlocks = [
    { name: 'rechargeQuery', alias: false },
    { name: 'newPayQuery', alias: false },
    { name: 'highValueQuery', alias: false },
    { name: 'todaySuccessQuery', alias: true },
    { name: 'todayCashTotalQuery', alias: true },
    { name: 'paymentWayQuery', alias: false },
    { name: 'channelQuery', alias: true }
  ];

  for (const { name, alias } of queryBlocks) {
    const match = source.match(new RegExp(`const ${name} = \`([\\s\\S]*?)\`;`));
    assert.ok(match, `Expected SQL query ${name} to exist in service.ts`);
    const expectedToken = alias ? '${EXCLUDE_ALIPAY_SUCCESS_PR_SQL}' : '${EXCLUDE_ALIPAY_SUCCESS_SQL}';
    assert.ok(
      match[1].includes(expectedToken),
      `Expected ${name} to include ${expectedToken}`
    );
  }

  // Platform coin total query and user login/online/retention queries stay real and untouched
  const ptbMatch = source.match(/const todayPtbTotalQuery = `([\s\S]*?)`;/);
  assert.ok(ptbMatch, 'Expected todayPtbTotalQuery to exist');
  assert.equal(ptbMatch[1].includes('EXCLUDE_ALIPAY_SUCCESS'), false);
  assert.match(source, /FROM userloginlogs/);
  assert.match(source, /FROM users u/);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  WEEKLY_LIMITED_CATEGORY,
  WEEKLY_PERIOD_TABLE_DDL,
  buildWeeklyLimitExceededReason,
  decorateGiftPackageWithWeeklyLimit,
  getBeijingWeeklyPeriodInfo,
  getUserWeeklyPurchaseCount,
  getUserWeeklyPurchaseMap,
  isWeeklyLimitedCategory,
  releaseWeeklyPurchaseQuota,
  reserveWeeklyPurchaseQuota
} from '../../../packages/shared/server/utils/weeklyGiftLimit.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

function createInMemoryPeriodSql() {
  // key: `${userId}:${packageId}:${periodKey}` -> purchased_count
  const table = new Map();
  let tableCreated = false;

  const sqlFn = async ({ query, values = [] }) => {
    const q = query.replace(/\s+/g, ' ').trim();
    if (/^SHOW TABLES LIKE 'GiftPackagePeriodPurchases'/i.test(q)) {
      return tableCreated ? [{ tbl: 'GiftPackagePeriodPurchases' }] : [];
    }
    if (/^CREATE TABLE IF NOT EXISTS GiftPackagePeriodPurchases/i.test(q)) {
      tableCreated = true;
      return { warningStatus: 0 };
    }
    if (/^INSERT IGNORE INTO GiftPackagePeriodPurchases/i.test(q)) {
      const [userId, packageId, periodKey] = values;
      const key = `${userId}:${packageId}:${periodKey}`;
      if (!table.has(key)) {
        table.set(key, 0);
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    }
    if (/^UPDATE GiftPackagePeriodPurchases SET purchased_count = purchased_count \+ \? WHERE user_id = \? AND package_id = \? AND period_key = \? AND purchased_count \+ \? <= \?/i.test(q)) {
      const [qty, userId, packageId, periodKey, qtyCheck, limit] = values;
      const key = `${userId}:${packageId}:${periodKey}`;
      const current = table.get(key) ?? 0;
      if (current + qtyCheck <= limit) {
        table.set(key, current + qty);
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    }
    if (/^UPDATE GiftPackagePeriodPurchases SET purchased_count = GREATEST\(0, purchased_count - \?\)/i.test(q)) {
      const [qty, userId, packageId, periodKey] = values;
      const key = `${userId}:${packageId}:${periodKey}`;
      if (table.has(key)) {
        table.set(key, Math.max(0, table.get(key) - qty));
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    }
    if (/^SELECT purchased_count FROM GiftPackagePeriodPurchases/i.test(q)) {
      const [userId, packageId, periodKey] = values;
      const key = `${userId}:${packageId}:${periodKey}`;
      return table.has(key) ? [{ purchased_count: table.get(key) }] : [];
    }
    if (/^SELECT package_id, purchased_count FROM GiftPackagePeriodPurchases/i.test(q)) {
      const [userId, periodKey, ...pkgIds] = values;
      const rows = [];
      for (const pid of pkgIds) {
        const key = `${userId}:${pid}:${periodKey}`;
        if (table.has(key)) {
          rows.push({ package_id: pid, purchased_count: table.get(key) });
        }
      }
      return rows;
    }
    throw new Error(`Unhandled SQL in mock: ${q}`);
  };

  return { sqlFn, table };
}

test('Beijing weekly period resets strictly at Monday 00:00:00 UTC+8 and handles year boundaries', () => {
  // 2027-01-01 (周五) 北京时间 18:30 -> 属于 2026-W53，下次刷新 2027-01-04 00:00:00
  const fri = getBeijingWeeklyPeriodInfo(new Date('2027-01-01T18:30:00+08:00'));
  assert.equal(fri.periodKey, '2026-W53');
  assert.equal(fri.periodStartAt, '2026-12-28 00:00:00');
  assert.equal(fri.nextRefreshAt, '2027-01-04 00:00:00');
  assert.equal(fri.nextRefreshAtIso, '2027-01-04T00:00:00+08:00');

  // 周日最后一秒 23:59:59+08:00 仍在上一周
  const sunEnd = getBeijingWeeklyPeriodInfo(new Date('2027-01-03T23:59:59+08:00'));
  assert.equal(sunEnd.periodKey, '2026-W53');
  assert.equal(sunEnd.nextRefreshAt, '2027-01-04 00:00:00');

  // 周一 00:00:00+08:00 立即切换到 2027-W01（不等满 7 天）
  const monStart = getBeijingWeeklyPeriodInfo(new Date('2027-01-04T00:00:00+08:00'));
  assert.equal(monStart.periodKey, '2027-W01');
  assert.equal(monStart.periodStartAt, '2027-01-04 00:00:00');
  assert.equal(monStart.nextRefreshAt, '2027-01-11 00:00:00');
  assert.equal(monStart.nextRefreshTimestamp, Date.parse('2027-01-11T00:00:00+08:00'));

  // 下一周继续递增
  const nextMon = getBeijingWeeklyPeriodInfo(new Date('2027-01-11T00:00:00+08:00'));
  assert.equal(nextMon.periodKey, '2027-W02');
  assert.equal(nextMon.nextRefreshAt, '2027-01-18 00:00:00');
});

test('weekly quota enforces unique (user_id, package_id, period_key), prevents overselling, rolls back on failure, and auto-refreshes next week without deleting history', async () => {
  assert.ok(WEEKLY_PERIOD_TABLE_DDL.includes('UNIQUE KEY uniq_user_package_period (user_id, package_id, period_key)'));

  const { sqlFn, table } = createInMemoryPeriodSql();
  const userId = 1001;
  const pkgId = 88;
  const week1 = '2027-W01';
  const week2 = '2027-W02';

  // 并发 5 次下单抢上限为 2 的周限购礼包
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      reserveWeeklyPurchaseQuota(sqlFn, {
        userId,
        packageId: pkgId,
        periodKey: week1,
        maxPerUser: 2,
        quantity: 1
      })
    )
  );
  const succeeded = results.filter(r => r.reserved);
  const rejected = results.filter(r => !r.reserved);
  assert.equal(succeeded.length, 2);
  assert.equal(rejected.length, 3);
  assert.equal(await getUserWeeklyPurchaseCount(sqlFn, userId, pkgId, week1), 2);

  // 模拟退款/扣币失败释放 1 份，立即恢复可买 1 份
  await releaseWeeklyPurchaseQuota(sqlFn, { userId, packageId: pkgId, periodKey: week1, quantity: 1 });
  assert.equal(await getUserWeeklyPurchaseCount(sqlFn, userId, pkgId, week1), 1);

  const retry = await reserveWeeklyPurchaseQuota(sqlFn, {
    userId,
    packageId: pkgId,
    periodKey: week1,
    maxPerUser: 2,
    quantity: 1
  });
  assert.equal(retry.reserved, true);
  assert.equal(retry.purchasedCount, 2);
  assert.equal(retry.remaining, 0);

  // 进入新周期 2027-W02：旧记录仍在，但不影响新周期，查询结果为 0（自动刷新）
  assert.equal(await getUserWeeklyPurchaseCount(sqlFn, userId, pkgId, week2), 0);
  assert.equal(table.get(`${userId}:${pkgId}:${week1}`), 2);

  const week2Buy = await reserveWeeklyPurchaseQuota(sqlFn, {
    userId,
    packageId: pkgId,
    periodKey: week2,
    maxPerUser: 2,
    quantity: 1
  });
  assert.equal(week2Buy.reserved, true);
  assert.equal(week2Buy.purchasedCount, 1);
  assert.equal(week2Buy.remaining, 1);

  const batchMap = await getUserWeeklyPurchaseMap(sqlFn, userId, [pkgId, 999], week2);
  assert.equal(batchMap.get(pkgId), 1);
  assert.equal(batchMap.get(999), undefined);
});

test('decorateGiftPackageWithWeeklyLimit returns refresh time and remaining quota without altering normal packages', () => {
  const periodInfo = getBeijingWeeklyPeriodInfo(new Date('2027-01-05T12:00:00+08:00'));
  const weeklyPkg = decorateGiftPackageWithWeeklyLimit(
    { id: 10, package_name: '每周限定礼包', category: WEEKLY_LIMITED_CATEGORY, max_per_user: 3 },
    1,
    periodInfo
  );
  assert.equal(isWeeklyLimitedCategory(weeklyPkg.category), true);
  assert.equal(weeklyPkg.limit_type, 'weekly');
  assert.equal(weeklyPkg.period_key, '2027-W01');
  assert.equal(weeklyPkg.weekly_limit, 3);
  assert.equal(weeklyPkg.purchased_in_period, 1);
  assert.equal(weeklyPkg.remaining_in_period, 2);
  assert.equal(weeklyPkg.next_refresh_at, '2027-01-11 00:00:00');
  assert.ok(buildWeeklyLimitExceededReason(2, periodInfo).includes('2027-01-11 00:00'));

  const normalPkg = decorateGiftPackageWithWeeklyLimit(
    { id: 11, package_name: '通用礼包', category: 'general', max_per_user: 5 },
    0,
    periodInfo
  );
  assert.equal(normalPkg.limit_type, undefined);
});

test('mall UI and platform-coin purchase flow support weekly_limited like regular packages with normal rebate counting', () => {
  const mallVue = fs.readFileSync(path.join(repoRoot, 'apps/user-center/pages/user/mall.vue'), 'utf8');
  const userClientTs = fs.readFileSync(path.join(repoRoot, 'apps/user-center/server/controller/userClient.ts'), 'utf8');
  const opUserClientTs = fs.readFileSync(path.join(repoRoot, 'apps/op-admin/server/controller/userClient.ts'), 'utf8');
  const opPaymentTs = fs.readFileSync(path.join(repoRoot, 'apps/op-admin/server/controller/payment.ts'), 'utf8');

  assert.ok(mallVue.includes("key: 'weekly_limited'"));
  assert.ok(mallVue.includes('时间礼包'));
  assert.ok(mallVue.includes('remaining_in_period'));
  assert.ok(mallVue.includes('next_refresh_at'));
  assert.equal(mallVue.includes('仅限现金购买'), false);
  assert.equal(mallVue.includes('不计入累充返利'), false);

  assert.ok(userClientTs.includes('enrichGiftPackagesWithWeeklyInfo'));
  assert.ok(userClientTs.includes('reserveWeeklyLimitQuota'));
  assert.ok(userClientTs.includes('releaseWeeklyLimitQuota'));
  assert.equal(userClientTs.includes('时间礼包仅支持现金'), false);
  assert.equal(opUserClientTs.includes('时间礼包仅支持现金'), false);
  assert.equal(opPaymentTs.includes('时间礼包仅支持微信或支付宝现金购买'), false);
});

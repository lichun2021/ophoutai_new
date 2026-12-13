import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  TODAY_RECHARGE_REWARD_CATEGORY,
  buildWelfareTiers,
  formatTierKey,
  getBeijingDateString,
  getBeijingDayRange,
  normalizeTierAmount,
  validateWelfareClaimEligibility
} from '../server/utils/rechargeWelfare.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('Beijing date and day range helpers handle UTC crossover and month-end cleanly', () => {
  // 2026-12-31 17:30:00 UTC => 2027-01-01 01:30:00 Beijing
  const dateStr = getBeijingDateString(new Date('2026-12-31T17:30:00.000Z'));
  assert.equal(dateStr, '2027-01-01');
  assert.deepEqual(getBeijingDayRange('2026-12-31'), {
    start: '2026-12-31 00:00:00',
    end: '2027-01-01 00:00:00'
  });
  assert.equal(normalizeTierAmount('500'), 500);
  assert.equal(formatTierKey(500), '500.00');
});

test('buildWelfareTiers groups packages by 1:1 price_real_money tier and supports multi-choice per tier', () => {
  const packages = [
    {
      id: 1,
      package_code: 'R100',
      package_name: '100档礼包',
      category: TODAY_RECHARGE_REWARD_CATEGORY,
      is_active: 1,
      price_real_money: '100.00',
      price_platform_coins: '0.00',
      gift_items: JSON.stringify([{ i: 1001, a: 10 }]),
      sort_order: 10
    },
    {
      id: 2,
      package_code: 'R500_A',
      package_name: '500档自选A',
      category: TODAY_RECHARGE_REWARD_CATEGORY,
      is_active: 1,
      price_real_money: '500.00',
      price_platform_coins: '0.00',
      gift_items: JSON.stringify([{ i: 1002, a: 5 }]),
      sort_order: 20
    },
    {
      id: 3,
      package_code: 'R500_B',
      package_name: '500档自选B',
      category: TODAY_RECHARGE_REWARD_CATEGORY,
      is_active: 1,
      price_real_money: '500.00',
      price_platform_coins: '0.00',
      gift_items: JSON.stringify([{ i: 1003, a: 8 }]),
      sort_order: 10
    },
    {
      id: 4,
      package_code: 'R1000',
      package_name: '1000档礼包',
      category: TODAY_RECHARGE_REWARD_CATEGORY,
      is_active: 1,
      price_real_money: '1000.00',
      price_platform_coins: '0.00',
      gift_items: JSON.stringify([{ i: 1004, a: 1 }]),
      sort_order: 5
    },
    {
      id: 5,
      package_code: 'IGNORED_GENERAL',
      package_name: '普通礼包应忽略',
      category: 'general',
      is_active: 1,
      price_real_money: '10.00',
      gift_items: JSON.stringify([{ i: 1001, a: 1 }])
    }
  ];

  // 账号今日现金消费 500 元，已领 500 档的 A 礼包并发送到指定角色
  const claims = [
    {
      tier_amount: '500.00',
      package_id: 2,
      package_name: '500档自选A',
      server_id: 10001,
      role_uuid: 'role-a',
      role_name: '测试角色A',
      delivery_status: 'success',
      created_at: '2026-12-13 18:00:00'
    }
  ];

  const { tiers, summary } = buildWelfareTiers(packages, 500, claims, id => `道具${id}`);

  assert.equal(tiers.length, 3);
  assert.deepEqual(tiers.map(t => t.tierAmount), [100, 500, 1000]);

  // 100档仍可领取
  assert.equal(tiers[0].status, 'claimable');
  assert.equal(tiers[0].unlocked, true);
  assert.equal(tiers[0].isMultiChoice, false);
  assert.equal(tiers[0].packages[0].gift_items[0].name, '道具1001');

  // 500档同档位多选一，已领A则整档标记 claimed 并记录收货角色，B不重复标记为已领
  assert.equal(tiers[1].status, 'claimed');
  assert.equal(tiers[1].isMultiChoice, true);
  assert.equal(tiers[1].claimedPackageId, 2);
  assert.equal(tiers[1].claimedRoleName, '测试角色A');
  assert.equal(tiers[1].claimedServerId, 10001);
  assert.equal(tiers[1].packages[0].is_claimed_package, true);
  assert.equal(tiers[1].packages[1].is_claimed_package, false);

  // 1000档未达标，还差 500
  assert.equal(tiers[2].status, 'locked');
  assert.equal(tiers[2].remainingAmount, 500);
  assert.equal(tiers[2].progressPercent, 50);

  assert.deepEqual(summary, {
    totalTiers: 3,
    unlockedTiers: 2,
    claimableTiers: 1,
    claimedTiers: 1
  });
});

test('validateWelfareClaimEligibility strictly checks category, 1:1 threshold, and same-tier claim lock', () => {
  const pkg = {
    id: 2,
    package_code: 'R500_A',
    package_name: '500档自选A',
    category: TODAY_RECHARGE_REWARD_CATEGORY,
    is_active: 1,
    price_real_money: '500.00',
    gift_items: [{ i: 1001, a: 2 }]
  };

  assert.equal(
    validateWelfareClaimEligibility({ pkg, todaySpend: 499.99, existingTierClaim: null }).ok,
    false
  );
  assert.equal(
    validateWelfareClaimEligibility({ pkg, todaySpend: 500, existingTierClaim: null }).ok,
    true
  );
  assert.equal(
    validateWelfareClaimEligibility({
      pkg,
      todaySpend: 999,
      existingTierClaim: { tier_amount: '500.00', package_id: 3, delivery_status: 'success' }
    }).ok,
    false
  );
  assert.equal(
    validateWelfareClaimEligibility({
      pkg: { ...pkg, category: 'general' },
      todaySpend: 999,
      existingTierClaim: null
    }).ok,
    false
  );
});

test('recharge welfare routes, mall exclusions, cash spend query, and per-account DB unique lock are wired cleanly', () => {
  const apiRouter = fs.readFileSync(path.join(repoRoot, 'apps/user-center/server/api/[...].ts'), 'utf8');
  const welfareModel = fs.readFileSync(path.join(repoRoot, 'apps/user-center/server/model/rechargeWelfare.ts'), 'utf8');
  const giftModel = fs.readFileSync(path.join(repoRoot, 'apps/user-center/server/model/externalGiftPackage.ts'), 'utf8');
  const userLayout = fs.readFileSync(path.join(repoRoot, 'apps/user-center/layouts/user.vue'), 'utf8');
  const welfareVue = fs.readFileSync(path.join(repoRoot, 'apps/user-center/pages/user/recharge-welfare.vue'), 'utf8');

  assert.ok(apiRouter.includes('/client/recharge-welfare/status'));
  assert.ok(apiRouter.includes('/client/recharge-welfare/claim'));
  assert.ok(welfareModel.includes('UNIQUE KEY uniq_user_date_tier (user_id, claim_date, tier_amount)'));
  assert.ok(welfareModel.includes('getUserTodayCashSpend'));
  assert.ok(welfareModel.includes("pr.payment_way NOT LIKE '%平台币%'"));
  assert.ok(giftModel.includes("'today_recharge_reward'"));
  assert.ok(userLayout.includes('/user/recharge-welfare'));
  assert.ok(userLayout.includes('充值福利'));
  assert.ok(welfareVue.includes('今日充值奖励'));
  assert.ok(welfareVue.includes('分区'));
  assert.ok(welfareVue.includes('角色'));
});

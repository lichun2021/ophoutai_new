import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function extractFunctionBlock(source, fnName) {
  const start = source.indexOf(`export const ${fnName}`);
  assert.notEqual(start, -1, `Expected to find ${fnName}`);
  const nextExport = source.indexOf('\nexport const ', start + 1);
  return nextExport === -1 ? source.slice(start) : source.slice(start, nextExport);
}

for (const relPath of [
  'apps/user-center/server/controller/userClient.ts',
  'apps/op-admin/server/controller/userClient.ts'
]) {
  test(`${relPath} restricts record lists to 3 days while preserving full lifetime totals`, () => {
    const src = readRepoFile(relPath);
    assert.ok(src.includes('const PLAYER_HISTORY_DAYS = 3;'));
    assert.ok(src.includes('DATE_SUB(NOW(), INTERVAL ${PLAYER_HISTORY_DAYS} DAY)'));

    // 充值记录列表限制近 3 天，但返回完整累计 totalRecharge / totalCount
    const rechargeBlock = extractFunctionBlock(src, 'getUserRechargeHistory');
    assert.ok(rechargeBlock.includes('PLAYER_HISTORY_PR_CONDITION'));
    assert.equal((rechargeBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 1);
    assert.ok(rechargeBlock.includes('totalRecharge'));
    assert.ok(rechargeBlock.includes('totalCount'));

    // 消费记录列表限制近 3 天，但累计消费与购买次数统计完整历史
    const spendBlock = extractFunctionBlock(src, 'getUserPlatformCoinSpendHistory');
    assert.ok(spendBlock.includes('PLAYER_HISTORY_PR_CONDITION'));
    assert.equal((spendBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 0);

    // 首页统计保留完整累计总额和购买次数，仅最近订单列表限制近 3 天
    const homeBlock = extractFunctionBlock(src, 'getUserHomeStats');
    assert.equal((homeBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 1);

    // 个人资料统计保留完整累计总额和购买次数
    const statsBlock = extractFunctionBlock(src, 'getUserStats');
    assert.equal((statsBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 0);

    // 玩家礼包记录列表限制近 3 天
    const giftBlock = extractFunctionBlock(src, 'getPlayerGiftPackageRecords');
    assert.ok(giftBlock.includes('clampPlayerStartDate(startDate)'));
  });
}

test('user-center recharge.vue and orders.vue remove time-range selection while showing full totals', () => {
  const rechargeVue = readRepoFile('apps/user-center/pages/user/recharge.vue');
  const ordersVue = readRepoFile('apps/user-center/pages/user/orders.vue');
  const homeVue = readRepoFile('apps/user-center/pages/user/home.vue');

  for (const [name, src] of [
    ['recharge.vue', rechargeVue],
    ['orders.vue', ordersVue]
  ]) {
    assert.ok(!src.includes('timeFilter'), `${name} must not expose timeFilter`);
    assert.ok(!src.includes('timeOptions'), `${name} must not expose timeOptions`);
    assert.ok(!src.includes('最近7天'), `${name} must not offer 7-day option`);
    assert.ok(!src.includes('最近30天'), `${name} must not offer 30-day option`);
    assert.ok(src.includes('仅展示最近 3 天记录'), `${name} should display 3-day notice`);
  }

  assert.ok(rechargeVue.includes('累计充值'));
  assert.ok(rechargeVue.includes('res.data.totalRecharge'));
  assert.ok(ordersVue.includes('累计消费(平台币)'));
  assert.ok(homeVue.includes('累计充值'));
});

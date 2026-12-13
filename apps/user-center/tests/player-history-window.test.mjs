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
  test(`${relPath} enforces 3-day window across all WAO player history & stats without exposing lifetime totals`, () => {
    const src = readRepoFile(relPath);
    assert.ok(src.includes('const PLAYER_HISTORY_DAYS = 3;'));
    assert.ok(src.includes('DATE_SUB(NOW(), INTERVAL ${PLAYER_HISTORY_DAYS} DAY)'));

    const rechargeBlock = extractFunctionBlock(src, 'getUserRechargeHistory');
    assert.ok(rechargeBlock.includes('PLAYER_HISTORY_PR_CONDITION'));
    assert.equal((rechargeBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 1);
    assert.ok(!rechargeBlock.includes('totalRecharge'), 'WAO recharge-history must not expose lifetime totalRecharge');
    assert.ok(!rechargeBlock.includes('totalCount'), 'WAO recharge-history must not expose lifetime totalCount');

    const spendBlock = extractFunctionBlock(src, 'getUserPlatformCoinSpendHistory');
    assert.ok(spendBlock.includes('PLAYER_HISTORY_PR_CONDITION'));
    assert.equal((spendBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 2);

    const homeBlock = extractFunctionBlock(src, 'getUserHomeStats');
    assert.equal((homeBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 3);

    const statsBlock = extractFunctionBlock(src, 'getUserStats');
    assert.equal((statsBlock.match(/PLAYER_HISTORY_CONDITION/g) || []).length, 2);

    const giftBlock = extractFunctionBlock(src, 'getPlayerGiftPackageRecords');
    assert.ok(giftBlock.includes('clampPlayerStartDate(startDate)'));
  });
}

test('WAO recharge.vue removes lifetime recharge total & count cards and time-range selector', () => {
  const rechargeVue = readRepoFile('apps/user-center/pages/user/recharge.vue');
  const ordersVue = readRepoFile('apps/user-center/pages/user/orders.vue');

  assert.ok(!rechargeVue.includes('累计充值'), 'WAO recharge.vue must not show 累计充值');
  assert.ok(!rechargeVue.includes('充值次数'), 'WAO recharge.vue must not show 充值次数');
  assert.ok(!rechargeVue.includes('stats-row'), 'WAO recharge.vue must remove stats-row cards');

  for (const [name, src] of [
    ['recharge.vue', rechargeVue],
    ['orders.vue', ordersVue]
  ]) {
    assert.ok(!src.includes('timeFilter'), `${name} must not expose timeFilter`);
    assert.ok(!src.includes('timeOptions'), `${name} must not expose timeOptions`);
    assert.ok(src.includes('仅展示最近 3 天记录'), `${name} should display 3-day notice`);
  }
});

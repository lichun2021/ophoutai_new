import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildTemplateWorkbookData,
  parseGiftItemsCell,
  parseGiftPackageRows,
  resolveCategoryValue
} from '../utils/giftPackageSpreadsheet.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('resolveCategoryValue supports Chinese labels and codes including today_recharge_reward', () => {
  assert.equal(resolveCategoryValue('今天充值奖励'), 'today_recharge_reward');
  assert.equal(resolveCategoryValue('今日充值奖励'), 'today_recharge_reward');
  assert.equal(resolveCategoryValue('today_recharge_reward'), 'today_recharge_reward');
  assert.equal(resolveCategoryValue('通用礼包'), 'general');
  assert.equal(resolveCategoryValue('每日必买'), 'daily_recharge');
  assert.equal(resolveCategoryValue('时间礼包'), 'weekly_limited');
  assert.equal(resolveCategoryValue('周限购'), 'weekly_limited');
  assert.equal(resolveCategoryValue('weekly_limited'), 'weekly_limited');
  assert.equal(resolveCategoryValue('未知分类'), null);
});

test('parseGiftItemsCell parses delimiter, JSON, and split-column formats with validation', () => {
  const fromDelim = parseGiftItemsCell('10001*10; 10002:5, 10003×2');
  assert.deepEqual(fromDelim.errors, []);
  assert.deepEqual(fromDelim.items, [
    { i: 10001, a: 10 },
    { i: 10002, a: 5 },
    { i: 10003, a: 2 }
  ]);

  const fromJson = parseGiftItemsCell('[{"i":10001,"a":3}]');
  assert.deepEqual(fromJson.errors, []);
  assert.deepEqual(fromJson.items, [{ i: 10001, a: 3 }]);

  const fromCols = parseGiftItemsCell('', {
    '物品1id': '10001',
    '物品1数量': '4',
    '物品2id': '10002',
    '物品2数量': '8'
  });
  assert.deepEqual(fromCols.errors, []);
  assert.deepEqual(fromCols.items, [
    { i: 10001, a: 4 },
    { i: 10002, a: 8 }
  ]);

  const elevenItems = Array.from({ length: 11 }, (_, idx) => `${10001 + idx}*1`).join(';');
  const overLimit = parseGiftItemsCell(elevenItems);
  assert.ok(overLimit.errors.some(e => e.includes('最多只能包含10个物品')));

  const badToken = parseGiftItemsCell('abc*10');
  assert.ok(badToken.errors.length > 0);
});

test('parseGiftPackageRows validates today_recharge_reward, standard packages, duplicates, and item IDs', () => {
  const validItemIds = new Set(['10001', '10002']);
  const existingCodes = new Set(['existing_code']);

  const result = parseGiftPackageRows(
    [
      {
        '礼包代码*': 'REWARD_500_A',
        '礼包名称*': '今日500档A',
        '分类*': '今天充值奖励',
        '平台币价格': 0,
        '现金价格(档位门槛)': 500,
        '礼包物品*': '10001*10;10002*2',
        '是否启用': '是'
      },
      {
        '礼包代码*': 'REWARD_BAD_ZERO',
        '礼包名称*': '门槛为0的福利包',
        '分类*': '今天充值奖励',
        '平台币价格': 0,
        '现金价格(档位门槛)': 0,
        '礼包物品*': '10001*1'
      },
      {
        '礼包代码*': 'GEN_01',
        '礼包名称*': '普通礼包',
        '分类*': '通用礼包',
        '平台币价格': 100,
        '现金价格(档位门槛)': 10,
        '礼包物品*': '99999*1'
      },
      {
        '礼包代码*': 'REWARD_500_A',
        '礼包名称*': '重复代码',
        '分类*': '今天充值奖励',
        '平台币价格': 0,
        '现金价格(档位门槛)': 500,
        '礼包物品*': '10001*1'
      },
      {
        '礼包代码*': 'EXISTING_CODE',
        '礼包名称*': '库中已存在',
        '分类*': '限期礼包',
        '平台币价格': 88,
        '现金价格(档位门槛)': 8,
        '每周生效日': '周三',
        '礼包物品*': '10001*1'
      }
    ],
    { validItemIds, existingCodes }
  );

  assert.equal(result.rows.length, 5);
  assert.equal(result.validCount, 1);
  assert.equal(result.errorCount, 4);

  assert.deepEqual(result.rows[0].errors, []);
  assert.equal(result.rows[0].data.category, 'today_recharge_reward');
  assert.equal(result.rows[0].data.price_platform_coins, 0);
  assert.equal(result.rows[0].data.price_real_money, 500);

  assert.ok(result.rows[1].errors.some(e => e.includes('档位门槛')));
  assert.ok(result.rows[2].errors.some(e => e.includes('99999')));
  assert.ok(result.rows[3].errors.some(e => e.includes('重复')));
  assert.equal(result.rows[4].data.available_weekdays, '3');
  assert.ok(result.rows[4].errors.some(e => e.includes('系统中已存在')));
});

test('template workbook rows parse cleanly when item IDs exist', () => {
  const { templateSheetRows, guideSheetRows } = buildTemplateWorkbookData([10001, 10002]);
  assert.ok(templateSheetRows.length >= 3);
  assert.ok(guideSheetRows.length >= 5);

  const [headers, ...dataRows] = templateSheetRows;
  const objects = dataRows.map(r => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
  const parsed = parseGiftPackageRows(objects, { validItemIds: new Set(['10001', '10002']) });
  assert.equal(parsed.errorCount, 0);
  assert.equal(parsed.validCount, 2);
});

test('op-admin gift pages expose today_recharge_reward category and batch import endpoint', () => {
  const giftPackagesVue = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/pages/admin/operation/gift-packages.vue'),
    'utf8'
  );
  const giftRecordsVue = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/pages/admin/operation/gift-package-records.vue'),
    'utf8'
  );
  const giftSalesVue = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/pages/admin/operation/gift-package-sales.vue'),
    'utf8'
  );

  for (const [name, src] of [
    ['gift-packages.vue', giftPackagesVue],
    ['gift-package-records.vue', giftRecordsVue],
    ['gift-package-sales.vue', giftSalesVue]
  ]) {
    assert.ok(src.includes('today_recharge_reward'), `${name} should contain today_recharge_reward`);
    assert.ok(src.includes('今天充值奖励'), `${name} should contain 今天充值奖励 label`);
    assert.ok(src.includes('weekly_limited'), `${name} should contain weekly_limited`);
    assert.ok(src.includes('时间礼包'), `${name} should contain 时间礼包 label`);
  }

  assert.ok(giftPackagesVue.includes('/api/admin/gift-packages/batch'));
  assert.ok(giftPackagesVue.includes('downloadImportTemplate'));
});

test('weekly_limited spreadsheet rows require positive platform coin price and positive max_per_user', () => {
  const validItemIds = new Set(['10001']);
  const parsed = parseGiftPackageRows(
    [
      {
        '礼包代码*': 'WEEKLY_OK',
        '礼包名称*': '每周特惠时间礼包',
        '分类*': '时间礼包',
        '平台币价格': 300,
        '现金价格(档位门槛)': 30,
        '每用户限购': 2,
        '礼包物品*': '10001*5'
      },
      {
        '礼包代码*': 'WEEKLY_ZERO_LIMIT',
        '礼包名称*': '未填每周限购的时间礼包',
        '分类*': '时间礼包',
        '平台币价格': 300,
        '现金价格(档位门槛)': 30,
        '每用户限购': 0,
        '礼包物品*': '10001*5'
      },
      {
        '礼包代码*': 'WEEKLY_ZERO_PTB',
        '礼包名称*': '未填平台币价的时间礼包',
        '分类*': '时间礼包',
        '平台币价格': 0,
        '现金价格(档位门槛)': 30,
        '每用户限购': 1,
        '礼包物品*': '10001*5'
      }
    ],
    { validItemIds }
  );

  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.validCount, 1);
  assert.equal(parsed.errorCount, 2);
  assert.equal(parsed.rows[0].data.category, 'weekly_limited');
  assert.equal(parsed.rows[0].data.price_platform_coins, 300);
  assert.equal(parsed.rows[0].data.max_per_user, 2);
  assert.ok(parsed.rows[1].errors.some(e => e.includes('每周限购')));
  assert.ok(parsed.rows[2].errors.some(e => e.includes('平台币价格')));
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  MAX_BATCH_REWARD_ROWS,
  buildBatchRewardResultWorkbookData,
  buildBatchRewardTemplateWorkbookData,
  parseBatchRewardRows,
  parseRewardItemsCell
} from '../utils/batchRewardSpreadsheet.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('parseRewardItemsCell supports WAO underscore IDs, multi-item lists, JSON, split columns, and duplicate/max guards', () => {
  const validItemIds = new Set(['67174458', '67174411', '68550658_4', '67240183_1']);

  const waoParsed = parseRewardItemsCell(
    '67174458*300000; 67174411×1000000, 68550658_4*1\n67240183_1:1500',
    { allowUnderscore: true, maxItems: 10, validItemIds }
  );
  assert.deepEqual(waoParsed.errors, []);
  assert.deepEqual(waoParsed.items, [
    { i: 67174458, a: 300000 },
    { i: 67174411, a: 1000000 },
    { i: '68550658_4', a: 1 },
    { i: '67240183_1', a: 1500 }
  ]);

  // Duplicate item ID in one row must be rejected to prevent double-send
  const dup = parseRewardItemsCell('67174458*10;67174458*20', {
    allowUnderscore: true,
    maxItems: 10,
    validItemIds
  });
  assert.ok(dup.errors.some(e => e.includes('重复道具ID')));

  // Non-WAO rejects underscore item IDs and enforces OP 6-item limit
  const opUnderscore = parseRewardItemsCell('68550658_4*1', {
    allowUnderscore: false,
    maxItems: 6
  });
  assert.ok(opUnderscore.errors.length > 0);

  const opTooMany = parseRewardItemsCell('1*1;2*1;3*1;4*1;5*1;6*1;7*1', {
    allowUnderscore: false,
    maxItems: 6
  });
  assert.ok(opTooMany.errors.some(e => e.includes('最多包含6种道具')));

  // Split column compatibility
  const split = parseRewardItemsCell('', {
    allowUnderscore: true,
    maxItems: 10,
    validItemIds,
    normalizedRow: {
      '道具1id': '68550658_4',
      '道具1数量': '2',
      '道具2id': '67240183_1',
      '道具2数量': '50'
    }
  });
  assert.deepEqual(split.errors, []);
  assert.deepEqual(split.items, [
    { i: '68550658_4', a: 2 },
    { i: '67240183_1', a: 50 }
  ]);
});

test('parseBatchRewardRows handles multi-player, cross-server, fallback defaults, scientific notation guard, and OP WUID check', () => {
  const servers = [
    { identifier: '10001', name: '一区', bname: 'game_1', server_id: 10001 },
    { identifier: '10002', name: '二区', bname: 'game_2', server_id: 10002 }
  ];
  const validItemIds = new Set(['67174458', '68550658_4']);

  const parsed = parseBatchRewardRows(
    [
      {
        '区服*': '一区',
        '角色UUID(或小号ID)*': 'uuid-player-1',
        '发放道具*': '67174458*100;68550658_4*1',
        '邮件标题': '专属奖励',
        '邮件内容': '请查收'
      },
      {
        '区服*': '',
        '角色UUID(或小号ID)*': 'uuid-player-2',
        '发放道具*': '67174458*50',
        '邮件标题': '',
        '邮件内容': '',
        '平台': 'ios'
      },
      {
        '区服*': '二区',
        '角色UUID(或小号ID)*': '1.46815E+15',
        '发放道具*': '67174458*10'
      },
      {
        '区服*': '不存在的区',
        '角色UUID(或小号ID)*': 'uuid-player-3',
        '发放道具*': '99999*1'
      }
    ],
    {
      mode: 'wao',
      servers,
      defaultServerIdentifier: '10002',
      defaultTitle: '默认标题',
      defaultContent: '默认内容',
      validItemIds
    }
  );

  assert.equal(parsed.rows.length, 4);
  assert.equal(parsed.validCount, 2);
  assert.equal(parsed.errorCount, 2);

  assert.equal(parsed.rows[0].data.serverIdentifier, '10001');
  assert.equal(parsed.rows[0].data.items.length, 2);
  assert.equal(parsed.rows[0].data.items[1].i, '68550658_4');

  // Empty server/title/content fallback cleanly
  assert.equal(parsed.rows[1].data.serverIdentifier, '10002');
  assert.equal(parsed.rows[1].data.title, '默认标题');
  assert.equal(parsed.rows[1].data.content, '默认内容');
  assert.equal(parsed.rows[1].data.platform, 'ios');

  // Scientific notation guard
  assert.ok(parsed.rows[2].errors.some(e => e.includes('科学计数法')));

  // Unknown server and unknown item ID
  assert.ok(parsed.rows[3].errors.some(e => e.includes('未匹配到有效区服')));
  assert.ok(parsed.rows[3].errors.some(e => e.includes('99999')));

  // Row truncation guard
  const overLimitRows = Array.from({ length: MAX_BATCH_REWARD_ROWS + 2 }, (_, idx) => ({
    '区服*': '一区',
    '角色UUID(或小号ID)*': `uuid-${idx}`,
    '发放道具*': '67174458*1'
  }));
  const truncated = parseBatchRewardRows(overLimitRows, {
    mode: 'wao',
    servers,
    defaultTitle: 'T',
    defaultContent: 'C',
    validItemIds
  });
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.totalRawRows, MAX_BATCH_REWARD_ROWS + 2);
});

test('template workbook and failed-row export round-trip cleanly for WAO', () => {
  const { templateSheetRows, guideSheetRows } = buildBatchRewardTemplateWorkbookData({
    mode: 'wao',
    sampleServer: '10001',
    sampleItemIds: ['67174458', '68550658_4']
  });
  assert.ok(templateSheetRows.length >= 3);
  assert.ok(guideSheetRows.length >= 6);
  assert.equal(templateSheetRows[1][2], '67174458*10;68550658_4*1');

  const failedExport = buildBatchRewardResultWorkbookData(
    'wao',
    [
      {
        rowNumber: 2,
        serverName: '一区',
        serverIdentifier: '10001',
        targetInput: 'uuid-ok',
        resolvedPlayerName: '玩家A',
        items: [{ i: 67174458, a: 10 }],
        itemsDisplay: 'W币(67174458)×10',
        title: '奖励',
        content: '内容',
        platform: 'android',
        sendStatus: 'success',
        sendMessage: '发放成功'
      },
      {
        rowNumber: 3,
        serverName: '一区',
        serverIdentifier: '10001',
        targetInput: 'uuid-fail',
        resolvedPlayerName: '玩家B',
        items: [{ i: '68550658_4', a: 1 }],
        itemsDisplay: '特效(68550658_4)×1',
        title: '奖励',
        content: '内容',
        platform: 'ios',
        sendStatus: 'failed',
        sendMessage: '游戏服超时'
      }
    ],
    true
  );
  assert.equal(failedExport.length, 2);
  assert.equal(failedExport[1][1], 'uuid-fail');
  assert.equal(failedExport[1][2], '68550658_4*1');
  assert.equal(failedExport[1][7], '游戏服超时');
});

test('WAO GM endpoints and gm-management page wire batch reward import cleanly', () => {
  const apiSource = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/api/[...].ts'),
    'utf8'
  );
  const gmCtrlSource = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/controller/gm.ts'),
    'utf8'
  );
  const gmPageSource = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/pages/admin/operation/gm-management.vue'),
    'utf8'
  );

  assert.ok(apiSource.includes("router.post('/gm/batch-reward/validate', adminWrap(GMCtrl.validateBatchRewards"));
  assert.ok(apiSource.includes("router.post('/gm/batch-reward/send', adminWrap(GMCtrl.sendBatchRewards"));
  assert.ok(gmCtrlSource.includes('export const validateBatchRewards'));
  assert.ok(gmCtrlSource.includes('export const sendBatchRewards'));
  assert.ok(gmPageSource.includes('BatchRewardImportModal'));
  assert.ok(gmPageSource.includes('表格批量发奖励'));
});

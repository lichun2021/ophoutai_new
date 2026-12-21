import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildBatchRewardResultWorkbookData,
  buildBatchRewardTemplateWorkbookData,
  isValidOpWuid,
  parseBatchRewardRows
} from '../utils/batchRewardSpreadsheet.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('op mode validates 64-bit WUIDs, enforces 6-item limit, rejects duplicates and scientific notation', () => {
  assert.equal(isValidOpWuid('14681531436'), true);
  assert.equal(isValidOpWuid('9223372036854775807'), true);
  assert.equal(isValidOpWuid('9223372036854775808'), false);
  assert.equal(isValidOpWuid('0123'), false);
  assert.equal(isValidOpWuid('abc'), false);

  const servers = [
    { identifier: '1', name: '内测1服', bname: 'game_1', server_id: 1 },
    { identifier: '2', name: '内测2服', bname: 'game_2', server_id: 2 }
  ];

  const parsed = parseBatchRewardRows(
    [
      {
        '区服*': '内测1服',
        '角色WUID*': '14681531436',
        '发放道具*': '1001*5;1002*10',
        '邮件标题': '活动奖励',
        '邮件内容': '恭喜获奖'
      },
      {
        '区服*': '',
        '角色WUID*': '14681531437',
        '发放道具*': '1*1;2*1;3*1;4*1;5*1;6*1;7*1'
      },
      {
        '区服*': '2',
        '角色WUID*': '1.46815E+10',
        '发放道具*': '1001*1'
      },
      {
        '区服*': '2',
        '角色WUID*': '14681531438',
        '发放道具*': '1001*1;1001*2'
      }
    ],
    {
      mode: 'op',
      servers,
      defaultServerIdentifier: '1',
      defaultTitle: '默认标题',
      defaultContent: '默认正文'
    }
  );

  assert.equal(parsed.rows.length, 4);
  assert.equal(parsed.validCount, 1);
  assert.equal(parsed.errorCount, 3);

  assert.equal(parsed.rows[0].data.serverIdentifier, '1');
  assert.deepEqual(parsed.rows[0].data.items, [
    { i: 1001, a: 5 },
    { i: 1002, a: 10 }
  ]);
  assert.ok(parsed.rows[1].errors.some(e => e.includes('最多包含6种道具')));
  assert.ok(parsed.rows[2].errors.some(e => e.includes('科学计数法')));
  assert.ok(parsed.rows[3].errors.some(e => e.includes('重复道具ID')));
});

test('op template and unknown-status export preserve WUID and warning details', () => {
  const { templateSheetRows, guideSheetRows } = buildBatchRewardTemplateWorkbookData({
    mode: 'op',
    sampleServer: '1',
    sampleItemIds: [20001, 20002]
  });
  assert.equal(templateSheetRows[0][1], '角色WUID*');
  assert.equal(templateSheetRows[1][2], '20001*10;20002*1');
  assert.ok(guideSheetRows.some(r => String(r[2]).includes('最多 6 种道具')));

  const failedRows = buildBatchRewardResultWorkbookData(
    'op',
    [
      {
        rowNumber: 2,
        serverName: '内测1服',
        serverIdentifier: '1',
        targetInput: '14681531436',
        resolvedPlayerName: '船长',
        items: [{ i: 20001, a: 3 }],
        itemsDisplay: '道具A(20001)×3',
        title: '奖励',
        content: '内容',
        sendStatus: 'unknown',
        sendMessage: '发送结果未确认，请先核对游戏内邮件'
      }
    ],
    true
  );
  assert.equal(failedRows.length, 2);
  assert.equal(failedRows[1][1], '14681531436');
  assert.equal(failedRows[1][2], '20001*3');
});

test('op GM endpoints use gmItemConfig, Inter protocol, and wire batch reward import cleanly', () => {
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
  assert.ok(gmCtrlSource.includes('getGmItem('));
  assert.equal(gmCtrlSource.includes('getItemConfig'), false);
  assert.ok(gmPageSource.includes('BatchRewardImportModal'));
  assert.ok(gmPageSource.includes('表格批量发奖励'));

  // op branch must strictly disallow underscore item IDs in code and parsing
  const spreadsheetSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/utils/batchRewardSpreadsheet.ts'),
    'utf8'
  );
  assert.equal(spreadsheetSrc.includes('UNDERSCORE_ITEM_ID_RE'), false);
  assert.equal(spreadsheetSrc.includes('allowUnderscore'), false);
  const underscoreAttempt = parseBatchRewardRows(
    [
      {
        '区服*': '1',
        '角色WUID*': '14681531436',
        '发放道具*': '68550658_4*1'
      }
    ],
    {
      mode: 'op',
      servers: [{ identifier: '1', name: '内测1服', bname: 'game_1', server_id: 1 }],
      defaultTitle: '默认标题',
      defaultContent: '默认正文'
    }
  );
  assert.equal(underscoreAttempt.errorCount, 1);
  assert.equal(underscoreAttempt.validCount, 0);
});

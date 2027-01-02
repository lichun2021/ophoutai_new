import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildBatchRewardResultWorkbookData,
  buildBatchRewardTemplateWorkbookData,
  parseBatchRewardRows,
  parseRewardItemsCell,
  resolveServerFromOptionList
} from '../utils/batchRewardSpreadsheet.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('main mode parses multi-player cross-server rewards with numeric item IDs and guards duplicates', () => {
  const servers = [
    { identifier: 'game_1', name: '一区', bname: 'game_1', server_id: 1 },
    { identifier: 'game_25', name: '二十五区', bname: 'game_25', server_id: 25 }
  ];
  const validItemIds = new Set(['10001', '10002', '10003']);

  const parsed = parseBatchRewardRows(
    [
      {
        '区服*': '一区',
        '玩家ID(或OpenID)*': '10088123',
        '发放道具*': '10001*50;10002*10',
        '邮件标题': '补偿邮件',
        '邮件内容': '请查收补偿'
      },
      {
        '区服*': '25',
        '玩家ID(或OpenID)*': 'openid_abc',
        '发放道具*': '10003*5'
      },
      {
        '区服*': '',
        '玩家ID(或OpenID)*': '10088124',
        '发放道具*': '10001*1;10001*2'
      }
    ],
    {
      mode: 'main',
      servers,
      defaultServerIdentifier: 'game_1',
      defaultTitle: '默认奖励标题',
      defaultContent: '默认奖励内容',
      validItemIds
    }
  );

  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.validCount, 2);
  assert.equal(parsed.errorCount, 1);

  assert.equal(parsed.rows[0].data.serverIdentifier, 'game_1');
  assert.deepEqual(parsed.rows[0].data.items, [
    { i: 10001, a: 50 },
    { i: 10002, a: 10 }
  ]);
  assert.equal(parsed.rows[1].data.serverIdentifier, 'game_25');
  assert.equal(parsed.rows[1].data.title, '默认奖励标题');
  assert.ok(parsed.rows[2].errors.some(e => e.includes('重复道具ID')));

  // Main strictly rejects underscore item IDs
  const underscore = parseRewardItemsCell('68550658_4*1', {
    maxItems: 10,
    validItemIds
  });
  assert.ok(underscore.errors.length > 0);
  const spreadsheetSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/utils/batchRewardSpreadsheet.ts'),
    'utf8'
  );
  assert.equal(spreadsheetSrc.includes('UNDERSCORE_ITEM_ID_RE'), false);
  assert.equal(spreadsheetSrc.includes('allowUnderscore'), false);
});

test('main mode template and failed-row export preserve template columns', () => {
  const { templateSheetRows, guideSheetRows } = buildBatchRewardTemplateWorkbookData({
    mode: 'main',
    sampleServer: 'game_1',
    sampleItemIds: [10001, 10002]
  });
  assert.equal(templateSheetRows[0][1], '玩家ID(或OpenID)*');
  assert.equal(templateSheetRows[1][2], '10001*10;10002*1');
  assert.ok(guideSheetRows.length >= 6);

  const failedRows = buildBatchRewardResultWorkbookData(
    'main',
    [
      {
        rowNumber: 2,
        serverName: '一区',
        serverIdentifier: 'game_1',
        targetInput: 'p1',
        resolvedPlayerName: '角色1',
        items: [{ i: 10001, a: 5 }],
        itemsDisplay: '钻石(10001)×5',
        title: '奖励',
        content: '内容',
        sendStatus: 'failed',
        sendMessage: 'IDIP连接超时'
      }
    ],
    true
  );
  assert.equal(failedRows.length, 2);
  assert.equal(failedRows[1][0], 'game_1');
  assert.equal(failedRows[1][1], 'p1');
  assert.equal(failedRows[1][2], '10001*5');
});

test('main GM endpoints and gm-management page wire batch reward import cleanly', () => {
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

test('merged servers sharing the same bname resolve cleanly while truly ambiguous names still fail', () => {
  const mergedServers = [
    { identifier: 'game_10001', name: 'S2', bname: 'game_10001', server_id: 10002, count_online: 0 },
    { identifier: 'game_10001', name: 'S1', bname: 'game_10001', server_id: 10001, count_online: 1 },
    { identifier: 'game_10001', name: 'S3', bname: 'game_10001', server_id: 10003, count_online: 0 },
    { identifier: 'game_10015', name: 'S15', bname: 'game_10015', server_id: 10015, count_online: 1 },
    { identifier: 'game_10015', name: 'S16', bname: 'game_10015', server_id: 10016, count_online: 0 }
  ];

  // 1. 填 bname（如 game_10001）应自动收敛至主服 S1，不报多区服冲突
  const byBname = resolveServerFromOptionList('game_10001', mergedServers);
  assert.equal(byBname.error, undefined);
  assert.equal(byBname.server?.identifier, 'game_10001');
  assert.equal(byBname.server?.name, 'S1');

  // 2. 填合服子区 server_id（10002）或名称（S2）匹配成功，且二次按 identifier(game_10001) 校验也通过
  const bySubId = resolveServerFromOptionList('10002', mergedServers);
  assert.equal(bySubId.error, undefined);
  assert.equal(bySubId.server?.identifier, 'game_10001');
  assert.equal(bySubId.server?.name, 'S2');

  const backendRecheck = resolveServerFromOptionList(bySubId.server.identifier, mergedServers);
  assert.equal(backendRecheck.error, undefined);
  assert.equal(backendRecheck.server?.identifier, 'game_10001');
  assert.equal(backendRecheck.server?.name, 'S1');

  // 3. 填纯数字且没有对应 server_id、仅命中多个共享 game_10001 时也可收敛
  const noSidServers = [
    { identifier: 'game_10001', name: 'S2', bname: 'game_10001', server_id: null, count_online: 0 },
    { identifier: 'game_10001', name: 'S1', bname: 'game_10001', server_id: null, count_online: 1 }
  ];
  const byDigits = resolveServerFromOptionList('10001', noSidServers);
  assert.equal(byDigits.error, undefined);
  assert.equal(byDigits.server?.name, 'S1');

  // 4. 留空走默认区服（合服 bname）也能收敛到主服
  const byDefault = resolveServerFromOptionList('', mergedServers, 'game_10001');
  assert.equal(byDefault.error, undefined);
  assert.equal(byDefault.server?.name, 'S1');

  // 5. 真正不同数据库的同名区服仍然报歧义错误
  const ambiguousServers = [
    { identifier: 'game_1', name: '测试服', bname: 'game_1', server_id: 1 },
    { identifier: 'game_2', name: '测试服', bname: 'game_2', server_id: 2 }
  ];
  const ambiguous = resolveServerFromOptionList('测试服', ambiguousServers);
  assert.equal(ambiguous.server, null);
  assert.ok(ambiguous.error?.includes('匹配到多个区服'));
});

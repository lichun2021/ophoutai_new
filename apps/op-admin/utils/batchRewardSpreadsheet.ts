export type BatchRewardGameMode = 'wao' | 'main' | 'op';
export type BatchRewardItemId = number | string;

export interface BatchRewardItem {
  i: BatchRewardItemId;
  a: number;
}

export interface BatchRewardServerOption {
  identifier: string;
  name: string;
  bname?: string | null;
  server_id?: number | string | null;
}

export interface NormalizedBatchRewardRow {
  rowNumber: number;
  serverRaw: string;
  serverIdentifier: string;
  serverName: string;
  targetInput: string;
  items: BatchRewardItem[];
  title: string;
  content: string;
  platform: 'android' | 'ios';
}

export interface ParsedBatchRewardRow {
  rowNumber: number;
  data: NormalizedBatchRewardRow;
  errors: string[];
  resolvedPlayerName?: string;
  resolvedTargetId?: string;
  resolvedOpenId?: string;
  resolvedServerName?: string;
  validated?: boolean;
}

export interface ParseBatchRewardResult {
  rows: ParsedBatchRewardRow[];
  validCount: number;
  errorCount: number;
  truncated?: boolean;
  totalRawRows: number;
}

export const MAX_BATCH_REWARD_ROWS = 200;
export const BATCH_REWARD_SEND_CHUNK_SIZE = 20;

const PURE_DIGITS_RE = /^\d+$/;
const UNDERSCORE_ITEM_ID_RE = /^\d+_\d+$/;
const SCIENTIFIC_NOTATION_RE = /^\d+(?:\.\d+)?[eE][+-]?\d+$/;
const MAX_WUID = 9223372036854775807n;

const HEADER_FIELD_ALIASES: Record<string, string> = {
  '区服': 'server',
  '服务器': 'server',
  '游戏区服': 'server',
  '区服id': 'server',
  '服务器id': 'server',
  '区服名称': 'server',
  'server': 'server',
  'server_id': 'server',
  'serverid': 'server',
  'world_id': 'server',
  'worldid': 'server',
  'bname': 'server',

  '角色uuid': 'target',
  'uuid': 'target',
  '角色uuid(或小号id)': 'target',
  '角色uuid（或小号id）': 'target',
  '小号id': 'target',
  'subuser_id': 'target',
  '玩家id': 'target',
  '玩家id(或openid)': 'target',
  '玩家id（或openid）': 'target',
  'openid': 'target',
  '角色id': 'target',
  '角色wuid': 'target',
  '玩家wuid': 'target',
  'wuid': 'target',
  'player_id': 'target',
  'playerid': 'target',
  'role_id': 'target',
  'roleid': 'target',
  '收件人': 'target',
  '目标玩家': 'target',
  'target': 'target',

  '发放道具': 'items',
  '奖励道具': 'items',
  '道具列表': 'items',
  '物品列表': 'items',
  '道具': 'items',
  '物品': 'items',
  '礼包物品': 'items',
  '附件物品': 'items',
  'items': 'items',
  'rewards': 'items',

  '邮件标题': 'title',
  '标题': 'title',
  'title': 'title',
  'mail_title': 'title',

  '邮件内容': 'content',
  '邮件正文': 'content',
  '正文': 'content',
  '内容': 'content',
  'content': 'content',
  'mail_content': 'content',

  '平台': 'platform',
  'platform': 'platform'
};

export function normalizeBatchRewardItemId(
  raw: unknown,
  allowUnderscore: boolean
): BatchRewardItemId | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (PURE_DIGITS_RE.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isSafeInteger(num) && num > 0 ? num : null;
    }
    if (allowUnderscore && UNDERSCORE_ITEM_ID_RE.test(trimmed)) {
      const [gid] = trimmed.split('_');
      return Number(gid) > 0 ? trimmed : null;
    }
  }
  return null;
}

export function normalizeHeaderKey(header: string): string {
  return String(header || '')
    .trim()
    .replace(/[*＊\s]+/g, '')
    .toLowerCase();
}

function normalizeRowKeys(rawRow: Record<string, any>): Record<string, any> {
  const mapped: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    const cleanKey = normalizeHeaderKey(k);
    const fieldName = HEADER_FIELD_ALIASES[cleanKey];
    if (fieldName) {
      if (mapped[fieldName] === undefined || String(mapped[fieldName] ?? '').trim() === '') {
        mapped[fieldName] = v;
      }
    } else {
      mapped[cleanKey] = v;
    }
  }
  return mapped;
}

export function parsePlatformCell(
  input: unknown,
  defaultPlatform: 'android' | 'ios' = 'android'
): { value: 'android' | 'ios'; error?: string } {
  const raw = String(input ?? '').trim();
  if (!raw) return { value: defaultPlatform };
  const lower = raw.toLowerCase();
  if (['android', '安卓', '1', 'and'].includes(lower)) return { value: 'android' };
  if (['ios', '苹果', '2', 'iphone'].includes(lower)) return { value: 'ios' };
  return { value: defaultPlatform, error: `平台“${raw}”无效，请填写 android 或 ios` };
}

export function isValidOpWuid(value: string): boolean {
  if (!/^[1-9]\d{0,18}$/.test(value)) return false;
  try {
    const parsed = BigInt(value);
    return parsed > 0n && parsed <= MAX_WUID;
  } catch {
    return false;
  }
}

export function resolveServerFromOptionList(
  rawServer: string,
  servers: BatchRewardServerOption[],
  defaultServerIdentifier?: string
): { server: BatchRewardServerOption | null; error?: string } {
  const trimmed = String(rawServer || '').trim();
  const list = servers || [];

  if (!trimmed) {
    if (defaultServerIdentifier) {
      const fallback = list.find(
        s =>
          String(s.identifier) === String(defaultServerIdentifier) ||
          (s.bname && String(s.bname) === String(defaultServerIdentifier)) ||
          (s.server_id !== undefined && s.server_id !== null && String(s.server_id) === String(defaultServerIdentifier))
      );
      if (fallback) return { server: fallback };
    }
    return { server: null, error: '缺少区服（可在表格填写区服名/区服ID，或在页面先选定默认区服）' };
  }

  const lower = trimmed.toLowerCase();
  const exactMatches = list.filter(s => {
    const candidates = [
      s.identifier,
      s.name,
      s.bname || '',
      s.server_id !== undefined && s.server_id !== null ? String(s.server_id) : ''
    ]
      .map(v => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    return candidates.includes(lower);
  });

  if (exactMatches.length === 1) {
    return { server: exactMatches[0] };
  }
  if (exactMatches.length > 1) {
    return { server: null, error: `区服“${trimmed}”匹配到多个区服，请填写准确的区服ID` };
  }

  // 兼容 game_N 与纯数字 N 互查
  const digitsMatch = lower.match(/^(?:game_)?(\d+)$/);
  if (digitsMatch) {
    const numStr = digitsMatch[1];
    const altMatches = list.filter(s => {
      const bnameDigits = String(s.bname || '').toLowerCase().match(/^game_(\d+)$/)?.[1];
      const sid = s.server_id !== undefined && s.server_id !== null ? String(s.server_id) : '';
      return bnameDigits === numStr || sid === numStr || String(s.identifier) === numStr;
    });
    if (altMatches.length === 1) {
      return { server: altMatches[0] };
    }
  }

  return { server: null, error: `区服“${trimmed}”未匹配到有效区服` };
}

export function parseRewardItemsCell(
  rawValue: any,
  options: {
    allowUnderscore: boolean;
    maxItems: number;
    validItemIds?: Set<string>;
    normalizedRow?: Record<string, any>;
  }
): { items: BatchRewardItem[]; errors: string[] } {
  const { allowUnderscore, maxItems, validItemIds, normalizedRow } = options;
  const errors: string[] = [];
  const items: BatchRewardItem[] = [];

  const pushEntry = (rawId: unknown, rawQty: unknown, label: string) => {
    const id = normalizeBatchRewardItemId(rawId, allowUnderscore);
    const qty = Number(String(rawQty ?? '').trim());
    if (id === null) {
      errors.push(
        allowUnderscore
          ? `${label}物品ID无效（支持纯数字或数字_数字格式）`
          : `${label}物品ID无效（必须为正整数）`
      );
      return;
    }
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      errors.push(`${label}物品数量必须为正整数`);
      return;
    }
    items.push({ i: id, a: qty });
  };

  if (Array.isArray(rawValue)) {
    rawValue.forEach((entry, idx) => {
      pushEntry(
        entry?.i ?? entry?.id ?? entry?.ItemId ?? entry?.itemId,
        entry?.a ?? entry?.num ?? entry?.ItemNum ?? entry?.itemCount,
        `第${idx + 1}项`
      );
    });
  } else {
    const rawStr = String(rawValue ?? '').trim();
    if (rawStr) {
      if (rawStr.startsWith('[')) {
        try {
          const parsed = JSON.parse(rawStr);
          if (!Array.isArray(parsed)) {
            errors.push('发放道具JSON必须为数组');
          } else {
            parsed.forEach((entry, idx) => {
              pushEntry(
                entry?.i ?? entry?.id ?? entry?.ItemId ?? entry?.itemId,
                entry?.a ?? entry?.num ?? entry?.ItemNum ?? entry?.itemCount,
                `第${idx + 1}项`
              );
            });
          }
        } catch {
          errors.push('发放道具JSON格式解析失败');
        }
      } else {
        const tokens = rawStr
          .split(/[;；,，\r\n]+/)
          .map(t => t.trim())
          .filter(Boolean);
        const tokenRe = allowUnderscore
          ? /^(\d+(?:_\d+)?)\s*[*×xX:：]\s*(\d+)$/
          : /^(\d+)\s*[*×xX:：]\s*(\d+)$/;
        tokens.forEach((token, idx) => {
          const match = token.match(tokenRe);
          if (!match) {
            errors.push(`第${idx + 1}项道具“${token}”格式错误，请使用“道具ID*数量”`);
            return;
          }
          pushEntry(match[1], match[2], `第${idx + 1}项“${token}”`);
        });
      }
    } else if (normalizedRow) {
      for (let idx = 1; idx <= maxItems; idx++) {
        const rawId =
          normalizedRow[`道具${idx}id`] ??
          normalizedRow[`道具id${idx}`] ??
          normalizedRow[`物品${idx}id`] ??
          normalizedRow[`物品id${idx}`];
        const rawQty =
          normalizedRow[`道具${idx}数量`] ??
          normalizedRow[`物品${idx}数量`] ??
          normalizedRow[`数量${idx}`];
        const hasId = rawId !== undefined && rawId !== null && String(rawId).trim() !== '';
        const hasQty = rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== '';
        if (!hasId && !hasQty) continue;
        pushEntry(rawId, rawQty, `道具${idx}`);
      }
    }
  }

  if (items.length === 0 && errors.length === 0) {
    errors.push('发放道具不能为空');
  }
  if (items.length > maxItems) {
    errors.push(`单封邮件最多包含${maxItems}种道具（当前${items.length}种，超出请拆分为多行）`);
  }

  const seenItemIds = new Set<string>();
  for (const item of items) {
    const key = String(item.i);
    if (seenItemIds.has(key)) {
      errors.push(`同一行存在重复道具ID(${key})，请合并数量后再上传`);
    } else {
      seenItemIds.add(key);
    }
    if (validItemIds && validItemIds.size > 0 && !validItemIds.has(key)) {
      errors.push(`道具ID(${key})在物品库中不存在`);
    }
  }

  return { items, errors };
}

export function parseBatchRewardRows(
  rawRows: Record<string, any>[],
  options: {
    mode: BatchRewardGameMode;
    servers: BatchRewardServerOption[];
    defaultServerIdentifier?: string;
    defaultTitle?: string;
    defaultContent?: string;
    defaultPlatform?: 'android' | 'ios';
    validItemIds?: Set<string>;
    maxRows?: number;
  }
): ParseBatchRewardResult {
  const {
    mode,
    servers,
    defaultServerIdentifier,
    defaultTitle = '',
    defaultContent = '',
    defaultPlatform = 'android',
    validItemIds,
    maxRows = MAX_BATCH_REWARD_ROWS
  } = options;

  const allowUnderscore = mode === 'wao';
  const maxItems = mode === 'op' ? 6 : 10;
  const rows: ParsedBatchRewardRow[] = [];
  let totalDataRows = 0;

  rawRows.forEach((rawRow, idx) => {
    const rowNumber = idx + 2;
    const nonEmptyValues = Object.values(rawRow || {}).filter(
      v => v !== undefined && v !== null && String(v).trim() !== ''
    );
    if (nonEmptyValues.length === 0) return;

    const normalized = normalizeRowKeys(rawRow);
    const serverRaw = String(normalized.server ?? '').trim();
    const targetRaw = String(normalized.target ?? '').trim();
    if (
      serverRaw.startsWith('#') ||
      serverRaw.startsWith('说明') ||
      targetRaw.startsWith('#') ||
      targetRaw.startsWith('说明')
    ) {
      return;
    }

    totalDataRows++;
    if (rows.length >= maxRows) return;

    const rowErrors: string[] = [];

    // 1. 区服解析
    const resolvedSrv = resolveServerFromOptionList(serverRaw, servers, defaultServerIdentifier);
    if (resolvedSrv.error) {
      rowErrors.push(resolvedSrv.error);
    }

    // 2. 玩家标识校验
    if (!targetRaw) {
      const fieldHint = mode === 'op' ? '角色WUID' : mode === 'wao' ? '角色UUID(或小号ID)' : '玩家ID(或OpenID)';
      rowErrors.push(`缺少${fieldHint}`);
    } else if (SCIENTIFIC_NOTATION_RE.test(targetRaw)) {
      rowErrors.push(`玩家标识“${targetRaw}”被表格转成了科学计数法，请将该列设为文本格式后重新保存`);
    } else if (mode === 'op' && !isValidOpWuid(targetRaw)) {
      rowErrors.push(`角色WUID“${targetRaw}”格式无效（须为正整数字符串）`);
    } else if (targetRaw.length > 128) {
      rowErrors.push('玩家标识长度不能超过128字符');
    }

    // 3. 道具解析
    const parsedItems = parseRewardItemsCell(normalized.items, {
      allowUnderscore,
      maxItems,
      validItemIds,
      normalizedRow: normalized
    });
    rowErrors.push(...parsedItems.errors);

    // 4. 邮件标题与正文
    const title = String(normalized.title ?? '').trim() || String(defaultTitle || '').trim();
    const content = String(normalized.content ?? '').trim() || String(defaultContent || '').trim();
    if (!title) {
      rowErrors.push('缺少邮件标题（可在表格填写或在弹窗设置默认标题）');
    } else if (title.length > 200) {
      rowErrors.push('邮件标题不能超过200字');
    }
    if (!content) {
      rowErrors.push('缺少邮件内容（可在表格填写或在弹窗设置默认内容）');
    } else if (content.length > 5000) {
      rowErrors.push('邮件内容不能超过5000字');
    }

    // 5. 平台
    const plat = parsePlatformCell(normalized.platform, defaultPlatform);
    if (plat.error && mode !== 'op') {
      rowErrors.push(plat.error);
    }

    rows.push({
      rowNumber,
      data: {
        rowNumber,
        serverRaw,
        serverIdentifier: resolvedSrv.server?.identifier || '',
        serverName: resolvedSrv.server?.name || serverRaw || '-',
        targetInput: targetRaw,
        items: parsedItems.items,
        title,
        content,
        platform: plat.value
      },
      errors: [...new Set(rowErrors)]
    });
  });

  const errorCount = rows.filter(r => r.errors.length > 0).length;
  return {
    rows,
    validCount: rows.length - errorCount,
    errorCount,
    truncated: totalDataRows > maxRows,
    totalRawRows: totalDataRows
  };
}

export function buildBatchRewardTemplateWorkbookData(options: {
  mode: BatchRewardGameMode;
  sampleServer?: string;
  sampleItemIds?: Array<number | string>;
}) {
  const { mode, sampleServer, sampleItemIds } = options;
  const allowUnderscore = mode === 'wao';
  const maxItems = mode === 'op' ? 6 : 10;

  const firstId = normalizeBatchRewardItemId(sampleItemIds?.[0], allowUnderscore) ?? (mode === 'wao' ? 67174458 : 10001);
  const secondId =
    normalizeBatchRewardItemId(sampleItemIds?.[1], allowUnderscore) ??
    (mode === 'wao' ? '68550658_4' : firstId);
  const sampleItems1 = String(firstId) === String(secondId) ? `${firstId}*10` : `${firstId}*10;${secondId}*1`;
  const sampleItems2 = `${firstId}*5`;
  const srvExample = sampleServer || (mode === 'main' ? 'game_1' : '1');

  if (mode === 'op') {
    const headers = ['区服*', '角色WUID*', '发放道具*', '邮件标题', '邮件内容'];
    const templateSheetRows = [
      headers,
      [srvExample, '14681531436', sampleItems1, '活动奖励发放', '亲爱的玩家，这是您的活动奖励，请查收！'],
      [srvExample, '14681531437', sampleItems2, '', '']
    ];
    const guideSheetRows = [
      ['字段', '是否必填', '填写说明'],
      ['区服*', '必填（留空取当前区服）', '填写区服ID（server_id）或区服名称；若表格留空则默认使用页面当前选中的区服，支持同表跨服发放'],
      ['角色WUID*', '必填', '填写角色完整 WUID（请保持单元格为文本格式，防止长数字被 Excel 转为科学计数法）'],
      ['发放道具*', '必填', `格式为 道具ID*数量，多种道具用英文分号 ; 分隔，例如 ${sampleItems1}。单封邮件最多 ${maxItems} 种道具，同一行不可重复道具ID；超过 ${maxItems} 种可给同一 WUID 拆成多行发送`],
      ['邮件标题', '选填', '留空时自动使用弹窗中的“默认邮件标题”，最多200字'],
      ['邮件内容', '选填', '留空时自动使用弹窗中的“默认邮件内容”，最多5000字'],
      ['上传限制', '说明', `单次上传最多 ${MAX_BATCH_REWARD_ROWS} 行；上传后将自动校验每个区服与角色是否存在，确认无误后逐条顺序发放并记录操作日志`]
    ];
    return { templateSheetRows, guideSheetRows, textColumnIndexes: [0, 1] };
  }

  if (mode === 'wao') {
    const headers = ['区服*', '角色UUID(或小号ID)*', '发放道具*', '邮件标题', '邮件内容', '平台'];
    const templateSheetRows = [
      headers,
      [srvExample, '替换为角色UUID或小号ID', sampleItems1, '活动奖励发放', '亲爱的玩家，这是您的活动奖励，请查收！', 'android'],
      [srvExample, '替换为第二个角色UUID', sampleItems2, '', '', '']
    ];
    const guideSheetRows = [
      ['字段', '是否必填', '填写说明'],
      ['区服*', '必填（留空取当前区服）', '填写区服ID（server_id）、bname 或区服名称；若表格留空则默认使用页面当前选中的区服，支持同表跨服发放'],
      ['角色UUID(或小号ID)*', '必填', '优先填角色完整 UUID；也支持填小号ID（该区服下唯一角色时自动匹配）'],
      ['发放道具*', '必填', `格式为 道具ID*数量，支持纯数字与带下划线ID（如 ${sampleItems1}），多种道具用英文分号 ; 分隔（每行1~${maxItems}种，不可重复，ID须存在于物品配置）`],
      ['邮件标题', '选填', '留空时自动使用弹窗中的“默认邮件标题”'],
      ['邮件内容', '选填', '留空时自动使用弹窗中的“默认邮件内容”'],
      ['平台', '选填', '填 android 或 ios，留空默认使用弹窗选择的平台（默认 android）'],
      ['上传限制', '说明', `单次上传最多 ${MAX_BATCH_REWARD_ROWS} 行；上传后自动核验角色存在性，全部校验通过后逐条发放并写入GM操作日志`]
    ];
    return { templateSheetRows, guideSheetRows, textColumnIndexes: [0, 1] };
  }

  // main
  const headers = ['区服*', '玩家ID(或OpenID)*', '发放道具*', '邮件标题', '邮件内容'];
  const templateSheetRows = [
    headers,
    [srvExample, '替换为玩家ID或OpenID', sampleItems1, '活动奖励发放', '亲爱的玩家，这是您的活动奖励，请查收！'],
    [srvExample, '替换为第二个玩家ID', sampleItems2, '', '']
  ];
  const guideSheetRows = [
    ['字段', '是否必填', '填写说明'],
    ['区服*', '必填（留空取当前区服）', '填写区服名、bname（如 game_1）或 server_id；若表格留空则默认使用页面当前选中的区服，支持同表跨服发放'],
    ['玩家ID(或OpenID)*', '必填', '填写游戏内玩家ID（player.id）或 OpenID，系统将自动反查角色名称与平台信息（请保持单元格为文本格式）'],
    ['发放道具*', '必填', `格式为 道具ID*数量，多种道具用英文分号 ; 分隔，例如 ${sampleItems1}（每行1~${maxItems}种，不可重复，ID须存在于物品配置）`],
    ['邮件标题', '选填', '留空时自动使用弹窗中的“默认邮件标题”'],
    ['邮件内容', '选填', '留空时自动使用弹窗中的“默认邮件内容”'],
    ['上传限制', '说明', `单次上传最多 ${MAX_BATCH_REWARD_ROWS} 行；上传后自动核验玩家信息，全部校验通过后逐条发放并写入GM操作日志`]
  ];
  return { templateSheetRows, guideSheetRows, textColumnIndexes: [0, 1] };
}

export function formatItemsToCellText(items: BatchRewardItem[]): string {
  return (items || []).map(it => `${it.i}*${it.a}`).join(';');
}

export function buildBatchRewardResultWorkbookData(
  mode: BatchRewardGameMode,
  rows: Array<{
    rowNumber: number;
    serverName: string;
    serverIdentifier: string;
    targetInput: string;
    resolvedPlayerName?: string;
    items: BatchRewardItem[];
    itemsDisplay: string;
    title: string;
    content: string;
    platform?: string;
    sendStatus?: 'pending' | 'sending' | 'success' | 'failed' | 'unknown';
    sendMessage?: string;
  }>,
  onlyFailed = false
) {
  const filtered = onlyFailed
    ? rows.filter(r => r.sendStatus === 'failed' || r.sendStatus === 'unknown')
    : rows;

  const targetColHeader =
    mode === 'op' ? '角色WUID*' : mode === 'wao' ? '角色UUID(或小号ID)*' : '玩家ID(或OpenID)*';

  if (onlyFailed) {
    // 导出失败行保留模板列，修正后可直接重新上传补发
    const headers =
      mode === 'wao'
        ? ['区服*', targetColHeader, '发放道具*', '邮件标题', '邮件内容', '平台', '原行号', '失败/未确认原因']
        : ['区服*', targetColHeader, '发放道具*', '邮件标题', '邮件内容', '原行号', '失败/未确认原因'];
    const dataRows = filtered.map(r =>
      mode === 'wao'
        ? [
            r.serverIdentifier || r.serverName,
            r.targetInput,
            formatItemsToCellText(r.items),
            r.title,
            r.content,
            r.platform || 'android',
            r.rowNumber,
            r.sendMessage || '发放失败'
          ]
        : [
            r.serverIdentifier || r.serverName,
            r.targetInput,
            formatItemsToCellText(r.items),
            r.title,
            r.content,
            r.rowNumber,
            r.sendMessage || '发放失败'
          ]
    );
    return [headers, ...dataRows];
  }

  const headers = ['原行号', '区服', '角色名称', '玩家标识', '发放道具', '邮件标题', '发放状态', '结果说明'];
  const statusMap: Record<string, string> = {
    pending: '待发送',
    sending: '发送中',
    success: '成功',
    failed: '失败',
    unknown: '未确认(请核对邮件)'
  };
  const dataRows = filtered.map(r => [
    r.rowNumber,
    r.serverName,
    r.resolvedPlayerName || '-',
    r.targetInput,
    r.itemsDisplay || formatItemsToCellText(r.items),
    r.title,
    statusMap[r.sendStatus || 'pending'] || '未知',
    r.sendMessage || ''
  ]);
  return [headers, ...dataRows];
}

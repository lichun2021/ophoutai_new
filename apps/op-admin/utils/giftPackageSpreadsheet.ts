export type GiftItemId = number | string;

export interface GiftItemEntry {
  i: GiftItemId;
  a: number;
}

const PURE_DIGITS_RE = /^\d+$/;
const UNDERSCORE_ITEM_ID_RE = /^\d+_\d+$/;

/**
 * 规范化物品 ID：
 * - 纯正整数返回 number（如 67174458）
 * - 带下划线的 gid_level 格式保留 string（如 "68550658_4"、"67240183_1"）
 * - 其余格式返回 null
 */
export function normalizeGiftItemId(raw: unknown): GiftItemId | null {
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
    if (UNDERSCORE_ITEM_ID_RE.test(trimmed)) {
      const [gid] = trimmed.split('_');
      return Number(gid) > 0 ? trimmed : null;
    }
  }
  return null;
}

export function isValidGiftItemId(raw: unknown): raw is GiftItemId {
  return normalizeGiftItemId(raw) !== null;
}

export interface NormalizedGiftPackageInput {
  package_code: string;
  package_name: string;
  description: string;
  price_platform_coins: number;
  price_real_money: number;
  gift_items: GiftItemEntry[];
  category: string;
  icon_url: string;
  is_active: boolean;
  is_limited: boolean;
  total_quantity: number;
  max_per_user: number;
  start_time: string | null;
  end_time: string | null;
  available_weekdays: string | null;
  sort_order: number;
  game_code: string;
}

export interface ParsedGiftPackageRow {
  rowNumber: number;
  rawCode: string;
  data: NormalizedGiftPackageInput;
  errors: string[];
}

export interface ParseGiftPackageResult {
  rows: ParsedGiftPackageRow[];
  validCount: number;
  errorCount: number;
}

export const GIFT_PACKAGE_CATEGORIES = [
  { label: '通用礼包', value: 'general' },
  { label: '空中花园', value: 'hero_super_weapon' },
  { label: '每日必买', value: 'daily_recharge' },
  { label: '每日消费', value: 'daily' },
  { label: '累计消费', value: 'cumulative' },
  { label: '限时礼包', value: 'limited' },
  { label: '限期礼包', value: 'scheduled' },
  { label: '今天充值奖励', value: 'today_recharge_reward' }
] as const;

export const VALID_GIFT_CATEGORIES = new Set<string>(
  GIFT_PACKAGE_CATEGORIES.map(c => c.value)
);

const CATEGORY_ALIAS_MAP: Record<string, string> = {
  general: 'general',
  '通用': 'general',
  '通用礼包': 'general',
  hero_super_weapon: 'hero_super_weapon',
  '英雄超武': 'hero_super_weapon',
  '空中花园': 'hero_super_weapon',
  daily_recharge: 'daily_recharge',
  '每日必买': 'daily_recharge',
  daily: 'daily',
  '每日消费': 'daily',
  cumulative: 'cumulative',
  '累计消费': 'cumulative',
  limited: 'limited',
  '限时': 'limited',
  '限时礼包': 'limited',
  scheduled: 'scheduled',
  '限期': 'scheduled',
  '限期礼包': 'scheduled',
  today_recharge_reward: 'today_recharge_reward',
  '今天充值奖励': 'today_recharge_reward',
  '今日充值奖励': 'today_recharge_reward',
  '充值福利': 'today_recharge_reward'
};

const WEEKDAY_ALIAS_MAP: Record<string, string> = {
  '1': '1', '周一': '1', '星期一': '1',
  '2': '2', '周二': '2', '星期二': '2',
  '3': '3', '周三': '3', '星期三': '3',
  '4': '4', '周四': '4', '星期四': '4',
  '5': '5', '周五': '5', '星期五': '5',
  '6': '6', '周六': '6', '星期六': '6',
  '7': '7', '周日': '7', '周天': '7', '星期日': '7', '星期天': '7'
};

export const TEMPLATE_HEADERS = [
  '礼包代码*',
  '礼包名称*',
  '分类*',
  '平台币价格',
  '现金价格(档位门槛)',
  '礼包物品*',
  '描述',
  '排序权重',
  '是否启用',
  '是否限量',
  '总数量',
  '每用户限购',
  '限时开始时间',
  '限时结束时间',
  '每周生效日',
  '图片URL'
] as const;

const HEADER_FIELD_ALIASES: Record<string, string> = {
  '礼包代码': 'package_code',
  'package_code': 'package_code',
  '代码': 'package_code',
  '礼包名称': 'package_name',
  'package_name': 'package_name',
  '名称': 'package_name',
  '分类': 'category',
  '礼包分类': 'category',
  'category': 'category',
  '平台币价格': 'price_platform_coins',
  'price_platform_coins': 'price_platform_coins',
  '现金价格(档位门槛)': 'price_real_money',
  '现金价格（档位门槛）': 'price_real_money',
  '现金价格': 'price_real_money',
  '档位门槛': 'price_real_money',
  'price_real_money': 'price_real_money',
  '礼包物品': 'gift_items',
  '礼包内容': 'gift_items',
  '物品列表': 'gift_items',
  'gift_items': 'gift_items',
  '描述': 'description',
  '礼包描述': 'description',
  'description': 'description',
  '排序权重': 'sort_order',
  'sort_order': 'sort_order',
  '是否启用': 'is_active',
  '状态': 'is_active',
  'is_active': 'is_active',
  '是否限量': 'is_limited',
  'is_limited': 'is_limited',
  '总数量': 'total_quantity',
  '限量总数': 'total_quantity',
  'total_quantity': 'total_quantity',
  '每用户限购': 'max_per_user',
  '限购': 'max_per_user',
  'max_per_user': 'max_per_user',
  '限时开始时间': 'start_time',
  '开始时间': 'start_time',
  'start_time': 'start_time',
  '限时结束时间': 'end_time',
  '结束时间': 'end_time',
  'end_time': 'end_time',
  '每周生效日': 'available_weekdays',
  '可用日期': 'available_weekdays',
  'available_weekdays': 'available_weekdays',
  '图片url': 'icon_url',
  '礼包图片': 'icon_url',
  'icon_url': 'icon_url',
  '游戏代码': 'game_code',
  'game_code': 'game_code'
};

function normalizeHeaderKey(header: string): string {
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
      mapped[fieldName] = v;
    } else {
      mapped[cleanKey] = v;
    }
  }
  return mapped;
}

export function resolveCategoryValue(input: any): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const direct = CATEGORY_ALIAS_MAP[raw] || CATEGORY_ALIAS_MAP[raw.toLowerCase()];
  return direct || null;
}

export function parseBooleanCell(input: any, defaultValue: boolean): boolean {
  if (input === undefined || input === null || String(input).trim() === '') {
    return defaultValue;
  }
  if (typeof input === 'boolean') return input;
  if (typeof input === 'number') return input !== 0;
  const normalized = String(input).trim().toLowerCase();
  if (['是', '启用', '开启', 'true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['否', '禁用', '关闭', 'false', '0', 'no', 'n'].includes(normalized)) return false;
  return defaultValue;
}

export function parseNumberCell(input: any, defaultValue = 0): number {
  if (input === undefined || input === null || String(input).trim() === '') {
    return defaultValue;
  }
  const num = Number(String(input).trim());
  return Number.isFinite(num) ? num : NaN;
}

export function parseDateTimeCell(input: any, endOfDay = false): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input === 'number' && Number.isFinite(input) && input > 20000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((input - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      const h = String(d.getUTCHours()).padStart(2, '0');
      const min = String(d.getUTCMinutes()).padStart(2, '0');
      const s = String(d.getUTCSeconds()).padStart(2, '0');
      return `${y}-${m}-${day} ${h}:${min}:${s}`;
    }
  }
  const str = String(input).trim();
  if (!str) return null;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(str)) {
    const [y, m, d] = str.split(/[-/]/);
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')} ${endOfDay ? '23:59:59' : '00:00:00'}`;
  }
  const dtMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (dtMatch) {
    const [, y, m, d, h, min, s = '00'] = dtMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')} ${h.padStart(2, '0')}:${min.padStart(2, '0')}:${s.padStart(2, '0')}`;
  }
  return str;
}

export function parseWeekdayCell(input: any): { value: string | null; error?: string } {
  if (input === undefined || input === null || String(input).trim() === '') {
    return { value: null };
  }
  const raw = String(input).trim();
  const mapped = WEEKDAY_ALIAS_MAP[raw];
  if (mapped) return { value: mapped };
  return { value: null, error: `每周生效日无效（${raw}），请填写 1-7 或 周一至周日` };
}

export function parseGiftItemsCell(
  rawValue: any,
  normalizedRow?: Record<string, any>
): { items: GiftItemEntry[]; errors: string[] } {
  const errors: string[] = [];
  const items: GiftItemEntry[] = [];

  if (Array.isArray(rawValue)) {
    rawValue.forEach((entry, idx) => {
      const id = normalizeGiftItemId(entry?.i ?? entry?.id ?? entry?.ItemId);
      const qty = Number(entry?.a ?? entry?.num ?? entry?.ItemNum);
      if (id === null || !Number.isInteger(qty) || qty <= 0) {
        errors.push(`第${idx + 1}个物品格式无效`);
      } else {
        items.push({ i: id, a: qty });
      }
    });
  } else {
    const rawStr = String(rawValue ?? '').trim();
    if (rawStr) {
      if (rawStr.startsWith('[')) {
        try {
          const parsed = JSON.parse(rawStr);
          if (!Array.isArray(parsed)) {
            errors.push('礼包物品JSON必须为数组');
          } else {
            parsed.forEach((entry, idx) => {
              const id = normalizeGiftItemId(entry?.i ?? entry?.id ?? entry?.ItemId);
              const qty = Number(entry?.a ?? entry?.num ?? entry?.ItemNum);
              if (id === null || !Number.isInteger(qty) || qty <= 0) {
                errors.push(`第${idx + 1}个物品格式无效`);
              } else {
                items.push({ i: id, a: qty });
              }
            });
          }
        } catch {
          errors.push('礼包物品JSON格式解析失败');
        }
      } else {
        const tokens = rawStr
          .split(/[;；,，\r\n]+/)
          .map(t => t.trim())
          .filter(Boolean);
        tokens.forEach((token, idx) => {
          const match = token.match(/^(\d+(?:_\d+)?)\s*[*×xX:：]\s*(\d+)$/);
          if (!match) {
            errors.push(`第${idx + 1}项物品“${token}”格式错误，请使用“物品ID*数量”`);
            return;
          }
          const id = normalizeGiftItemId(match[1]);
          const qty = Number(match[2]);
          if (id === null || !Number.isInteger(qty) || qty <= 0) {
            errors.push(`第${idx + 1}项物品“${token}”的ID无效或数量非正整数`);
            return;
          }
          items.push({ i: id, a: qty });
        });
      }
    } else if (normalizedRow) {
      // 兼容分列填写：物品1id + 物品1数量 ... 物品10id + 物品10数量
      for (let idx = 1; idx <= 10; idx++) {
        const rawId = normalizedRow[`物品${idx}id`] ?? normalizedRow[`物品id${idx}`];
        const rawQty = normalizedRow[`物品${idx}数量`] ?? normalizedRow[`数量${idx}`];
        const hasId = rawId !== undefined && rawId !== null && String(rawId).trim() !== '';
        const hasQty = rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== '';
        if (!hasId && !hasQty) continue;
        const id = normalizeGiftItemId(typeof rawId === 'number' ? rawId : String(rawId ?? '').trim());
        const qty = Number(String(rawQty ?? '').trim());
        if (id === null || !Number.isInteger(qty) || qty <= 0) {
          errors.push(`物品${idx}的ID或数量无效`);
        } else {
          items.push({ i: id, a: qty });
        }
      }
    }
  }

  if (items.length === 0 && errors.length === 0) {
    errors.push('礼包物品不能为空');
  }
  if (items.length > 10) {
    errors.push(`礼包最多只能包含10个物品（当前${items.length}个）`);
  }

  return { items, errors };
}

export function validateSingleGiftPackageInput(
  pkg: NormalizedGiftPackageInput,
  options?: { validItemIds?: Set<string> }
): string[] {
  const errors: string[] = [];

  if (!pkg.package_code) {
    errors.push('缺少礼包代码');
  } else if (pkg.package_code.length > 100) {
    errors.push('礼包代码长度不能超过100字符');
  }

  if (!pkg.package_name) {
    errors.push('缺少礼包名称');
  } else if (pkg.package_name.length > 200) {
    errors.push('礼包名称长度不能超过200字符');
  }

  if (!pkg.category || !VALID_GIFT_CATEGORIES.has(pkg.category)) {
    errors.push(`分类无效（${pkg.category || '空'}）`);
  }

  if (!Number.isFinite(pkg.price_platform_coins) || pkg.price_platform_coins < 0) {
    errors.push('平台币价格必须为非负数字');
  }
  if (!Number.isFinite(pkg.price_real_money) || pkg.price_real_money < 0) {
    errors.push('现金价格(档位门槛)必须为非负数字');
  }

  if (pkg.category === 'today_recharge_reward') {
    if (!Number.isFinite(pkg.price_real_money) || pkg.price_real_money <= 0) {
      errors.push('今天充值奖励的现金价格(档位门槛)必须大于0');
    }
  } else if (pkg.category && VALID_GIFT_CATEGORIES.has(pkg.category)) {
    if (!Number.isFinite(pkg.price_platform_coins) || pkg.price_platform_coins <= 0) {
      errors.push('平台币价格必须大于0');
    }
  }

  if (!Number.isFinite(pkg.sort_order)) {
    errors.push('排序权重必须为数字');
  }
  if (!Number.isFinite(pkg.total_quantity) || pkg.total_quantity < 0) {
    errors.push('总数量必须为非负整数');
  }
  if (!Number.isFinite(pkg.max_per_user) || pkg.max_per_user < 0) {
    errors.push('每用户限购必须为非负整数');
  }

  if (pkg.category === 'limited') {
    if (pkg.start_time && pkg.end_time && pkg.start_time > pkg.end_time) {
      errors.push('限时开始时间不能晚于结束时间');
    }
  }

  if (!Array.isArray(pkg.gift_items) || pkg.gift_items.length === 0) {
    errors.push('礼包至少需要包含1个物品');
  } else {
    if (pkg.gift_items.length > 10) {
      errors.push('礼包最多只能包含10个物品');
    }
    pkg.gift_items.forEach((item, idx) => {
      const normalizedId = normalizeGiftItemId(item.i);
      if (normalizedId === null) {
        errors.push(`第${idx + 1}个物品ID无效`);
      } else if (options?.validItemIds && options.validItemIds.size > 0 && !options.validItemIds.has(String(normalizedId))) {
        errors.push(`物品ID(${normalizedId})在物品配置中不存在`);
      }
      if (!Number.isInteger(item.a) || item.a <= 0) {
        errors.push(`第${idx + 1}个物品数量必须为正整数`);
      }
    });
  }

  return errors;
}

export function parseGiftPackageRows(
  rawRows: Record<string, any>[],
  options?: {
    validItemIds?: Set<string>;
    existingCodes?: Set<string>;
    defaultGameCode?: string;
  }
): ParseGiftPackageResult {
  const defaultGameCode = options?.defaultGameCode || 'hzwqh';
  const rows: ParsedGiftPackageRow[] = [];
  const seenCodes = new Map<string, number>();

  rawRows.forEach((rawRow, idx) => {
    const rowNumber = idx + 2; // Excel第1行为表头
    const nonEmptyValues = Object.values(rawRow || {}).filter(
      v => v !== undefined && v !== null && String(v).trim() !== ''
    );
    if (nonEmptyValues.length === 0) return;

    const normalized = normalizeRowKeys(rawRow);
    const packageCode = String(normalized.package_code ?? '').trim();
    if (packageCode.startsWith('#') || packageCode.startsWith('说明')) {
      return;
    }

    const rowErrors: string[] = [];
    const packageName = String(normalized.package_name ?? '').trim();
    const rawCategory = normalized.category;
    const category = resolveCategoryValue(rawCategory);
    if (!category) {
      rowErrors.push(`分类无法识别（${String(rawCategory ?? '').trim() || '空'}）`);
    }

    const pricePlatformCoins = parseNumberCell(normalized.price_platform_coins, 0);
    const priceRealMoney = parseNumberCell(normalized.price_real_money, 0);
    const sortOrder = parseNumberCell(normalized.sort_order, 0);
    const totalQuantity = parseNumberCell(normalized.total_quantity, 0);
    const maxPerUser = parseNumberCell(normalized.max_per_user, 0);

    const isActive = parseBooleanCell(normalized.is_active, true);
    const isLimited = parseBooleanCell(normalized.is_limited, false);

    const parsedItems = parseGiftItemsCell(normalized.gift_items, normalized);
    rowErrors.push(...parsedItems.errors);

    let startTime: string | null = null;
    let endTime: string | null = null;
    if (category === 'limited') {
      startTime = parseDateTimeCell(normalized.start_time, false);
      endTime = parseDateTimeCell(normalized.end_time, true);
    }

    let availableWeekdays: string | null = null;
    if (category === 'scheduled') {
      const wd = parseWeekdayCell(normalized.available_weekdays);
      if (wd.error) rowErrors.push(wd.error);
      availableWeekdays = wd.value;
    }

    const data: NormalizedGiftPackageInput = {
      package_code: packageCode,
      package_name: packageName,
      description: String(normalized.description ?? '').trim(),
      price_platform_coins: pricePlatformCoins,
      price_real_money: priceRealMoney,
      gift_items: parsedItems.items,
      category: category || String(rawCategory ?? '').trim(),
      icon_url: String(normalized.icon_url ?? '').trim(),
      is_active: isActive,
      is_limited: isLimited,
      total_quantity: totalQuantity,
      max_per_user: maxPerUser,
      start_time: startTime,
      end_time: endTime,
      available_weekdays: availableWeekdays,
      sort_order: sortOrder,
      game_code: String(normalized.game_code ?? '').trim() || defaultGameCode
    };

    const validationErrors = validateSingleGiftPackageInput(data, {
      validItemIds: options?.validItemIds
    });
    for (const err of validationErrors) {
      if (!rowErrors.includes(err)) rowErrors.push(err);
    }

    if (packageCode) {
      const codeKey = packageCode.toLowerCase();
      if (seenCodes.has(codeKey)) {
        rowErrors.push(`礼包代码“${packageCode}”与第${seenCodes.get(codeKey)}行重复`);
      } else {
        seenCodes.set(codeKey, rowNumber);
      }
      if (options?.existingCodes?.has(codeKey)) {
        rowErrors.push(`礼包代码“${packageCode}”在系统中已存在`);
      }
    }

    rows.push({
      rowNumber,
      rawCode: packageCode,
      data,
      errors: rowErrors
    });
  });

  const errorCount = rows.filter(r => r.errors.length > 0).length;
  return {
    rows,
    validCount: rows.length - errorCount,
    errorCount
  };
}

export function buildTemplateWorkbookData(sampleItemIds?: Array<number | string>) {
  const firstId = normalizeGiftItemId(sampleItemIds?.[0]) ?? 10001;
  const secondId = normalizeGiftItemId(sampleItemIds?.[1]) ?? firstId;
  const sampleItems = String(firstId) === String(secondId) ? `${firstId}*10` : `${firstId}*10;${secondId}*5`;

  const templateSheetRows = [
    [...TEMPLATE_HEADERS],
    [
      'TODAY_REWARD_500_A',
      '今日充值500档自选礼包A',
      '今天充值奖励',
      0,
      500,
      sampleItems,
      '今日现金消费满500元可领取（每档每日每账号限领1次，自选角色发放）',
      100,
      '是',
      '否',
      0,
      0,
      '',
      '',
      '',
      ''
    ],
    [
      'GENERAL_SAMPLE_01',
      '示例通用礼包',
      '通用礼包',
      100,
      10,
      `${firstId}*5`,
      '上传前请删除或修改示例行',
      0,
      '是',
      '否',
      0,
      1,
      '',
      '',
      '',
      ''
    ]
  ];

  const guideSheetRows = [
    ['字段', '是否必填', '填写说明'],
    ['礼包代码*', '必填', '唯一标识，不可与已有礼包或表内其他行重复'],
    ['礼包名称*', '必填', '展示给玩家的礼包标题'],
    [
      '分类*',
      '必填',
      '支持填中文名或代码：通用礼包(general)、空中花园(hero_super_weapon)、每日必买(daily_recharge)、每日消费(daily)、累计消费(cumulative)、限时礼包(limited)、限期礼包(scheduled)、今天充值奖励(today_recharge_reward)'
    ],
    ['平台币价格', '非福利类必填', '普通商城礼包必填且>0；分类为“今天充值奖励”时可填0'],
    ['现金价格(档位门槛)', '今天充值奖励必填', '分类为“今天充值奖励”时表示档位门槛（单位：元，按账号今日实际现金消费总额达标领取），例如填500表示今日现金满500元可领'],
    ['礼包物品*', '必填', '格式为 物品ID*数量（支持纯数字或带下划线ID，如 67174458*10;68550658_4*1），多个物品用英文分号 ; 分隔（每个礼包1~10个物品，ID须存在于“物品配置”）'],
    ['描述', '选填', '礼包简介'],
    ['排序权重', '选填', '数字越大越靠前，默认0'],
    ['是否启用', '选填', '填 是/否（或 1/0），默认 是'],
    ['是否限量', '选填', '填 是/否（或 1/0），默认 否'],
    ['总数量', '选填', '限量总库存，默认0'],
    ['每用户限购', '选填', '0表示不限购'],
    ['限时开始时间 / 结束时间', '选填', '仅限时礼包有效，格式 YYYY-MM-DD HH:mm:ss 或 YYYY-MM-DD'],
    ['每周生效日', '选填', '仅限期礼包有效，填 1~7 或 周一~周日'],
    ['图片URL', '选填', '可留空，后续可在编辑页面选择图片']
  ];

  return {
    templateSheetRows,
    guideSheetRows
  };
}

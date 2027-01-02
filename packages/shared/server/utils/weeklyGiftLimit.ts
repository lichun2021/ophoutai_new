export const WEEKLY_LIMITED_CATEGORY = 'weekly_limited';
export const WEEKLY_LIMITED_LABEL = '时间礼包';
export const WEEKLY_REFRESH_RULE_TEXT = '每周一 00:00（北京时间）刷新';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export type SqlExecutor = (opts: { query: string; values?: any[] }) => Promise<any>;

export interface WeeklyPeriodInfo {
  periodKey: string;            // ISO 周周期编号（北京时间），例如 2027-W01
  periodStartAt: string;        // 本周一 00:00:00（北京时间）
  nextRefreshAt: string;        // 下周一 00:00:00（北京时间）
  nextRefreshAtIso: string;     // ISO 8601 带 +08:00 偏移
  nextRefreshTimestamp: number; // 下次刷新 UTC 毫秒时间戳
}

export interface ReserveWeeklyQuotaResult {
  reserved: boolean;
  periodKey: string;
  maxPerUser: number;
  purchasedCount: number;
  remaining: number | null;
}

export function isWeeklyLimitedCategory(category?: string | null): boolean {
  return String(category || '').trim() === WEEKLY_LIMITED_CATEGORY;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatBjDate(bjMs: number): string {
  const d = new Date(bjMs);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function formatBjDateTime(bjMs: number): string {
  const d = new Date(bjMs);
  return `${formatBjDate(bjMs)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/**
 * 计算北京时间（UTC+8）当前所在的自然周信息。
 * 固定每周一凌晨 00:00:00（北京时间）切分周期，按 ISO 8601 周规则生成 YYYY-Www 编号。
 */
export function getBeijingWeeklyPeriodInfo(now: Date = new Date()): WeeklyPeriodInfo {
  const bjMs = now.getTime() + BEIJING_OFFSET_MS;
  const bj = new Date(bjMs);
  const dow = bj.getUTCDay(); // 0=周日, 1=周一, ..., 6=周六
  const daysSinceMonday = dow === 0 ? 6 : dow - 1;

  const mondayBjMs = Date.UTC(
    bj.getUTCFullYear(),
    bj.getUTCMonth(),
    bj.getUTCDate() - daysSinceMonday,
    0,
    0,
    0
  );
  const nextMondayBjMs = mondayBjMs + WEEK_MS;

  // ISO-8601 周号：以该周周四所在年份为周所属年份，1月4日必定在第1周
  const thursday = new Date(mondayBjMs + 3 * DAY_MS);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4, 0, 0, 0));
  const jan4Dow = jan4.getUTCDay();
  const jan4DaysSinceMonday = jan4Dow === 0 ? 6 : jan4Dow - 1;
  const week1MondayBjMs = Date.UTC(isoYear, 0, 4 - jan4DaysSinceMonday, 0, 0, 0);
  const weekNumber = Math.floor((mondayBjMs - week1MondayBjMs) / WEEK_MS) + 1;

  const periodKey = `${isoYear}-W${pad2(weekNumber)}`;
  const nextRefreshDate = formatBjDate(nextMondayBjMs);

  return {
    periodKey,
    periodStartAt: formatBjDateTime(mondayBjMs),
    nextRefreshAt: formatBjDateTime(nextMondayBjMs),
    nextRefreshAtIso: `${nextRefreshDate}T00:00:00+08:00`,
    nextRefreshTimestamp: nextMondayBjMs - BEIJING_OFFSET_MS,
  };
}

export function buildWeeklyLimitExceededReason(maxPerUser: number, periodInfo: WeeklyPeriodInfo): string {
  return `本周最多购买${maxPerUser}份，下次刷新时间：${periodInfo.nextRefreshAt.slice(0, 16)}（北京时间）`;
}

const tableReadyCache = new WeakMap<SqlExecutor, Promise<void>>();

export const WEEKLY_PERIOD_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS GiftPackagePeriodPurchases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL COMMENT '玩家主账号ID(Users.id)',
  package_id INT NOT NULL COMMENT '礼包ID(ExternalGiftPackages.id)',
  period_key VARCHAR(16) NOT NULL COMMENT '周期编号(北京时间ISO周,如2027-W01)',
  purchased_count INT NOT NULL DEFAULT 0 COMMENT '本周期已购数量',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_user_package_period (user_id, package_id, period_key),
  KEY idx_user_period (user_id, period_key),
  KEY idx_package_period (package_id, period_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='礼包周限购周期计数表(玩家ID+礼包ID+周期编号唯一约束)'
`.trim();

/**
 * 惰性确保周期计数表已创建（利用唯一约束 uniq_user_package_period 防止并发超卖）
 */
export async function ensureWeeklyPeriodTable(sqlFn: SqlExecutor): Promise<void> {
  let promise = tableReadyCache.get(sqlFn);
  if (!promise) {
    promise = (async () => {
      const tables = await sqlFn({ query: "SHOW TABLES LIKE 'GiftPackagePeriodPurchases'" });
      if (Array.isArray(tables) && tables.length > 0) return;
      await sqlFn({ query: WEEKLY_PERIOD_TABLE_DDL });
    })().catch((err) => {
      tableReadyCache.delete(sqlFn);
      throw err;
    });
    tableReadyCache.set(sqlFn, promise);
  }
  await promise;
}

/**
 * 查询单个玩家在当前周期对单个礼包的已购数量（查不到记录即 0，跨周期自动刷新）
 */
export async function getUserWeeklyPurchaseCount(
  sqlFn: SqlExecutor,
  userId: number,
  packageId: number,
  periodKey: string
): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(packageId) || packageId <= 0) {
    return 0;
  }
  await ensureWeeklyPeriodTable(sqlFn);
  const rows = (await sqlFn({
    query: `SELECT purchased_count
            FROM GiftPackagePeriodPurchases
            WHERE user_id = ? AND package_id = ? AND period_key = ?
            LIMIT 1`,
    values: [userId, packageId, periodKey],
  })) as Array<{ purchased_count: number | string }>;
  const count = Number(rows?.[0]?.purchased_count || 0);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/**
 * 批量查询某玩家在当前周期对多个礼包的已购数量（用于商城列表一次性展示，避免 N+1）
 */
export async function getUserWeeklyPurchaseMap(
  sqlFn: SqlExecutor,
  userId: number,
  packageIds: number[],
  periodKey: string
): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const validIds = Array.from(new Set(packageIds.filter(id => Number.isSafeInteger(id) && id > 0)));
  if (!Number.isSafeInteger(userId) || userId <= 0 || validIds.length === 0) {
    return map;
  }
  await ensureWeeklyPeriodTable(sqlFn);
  const placeholders = validIds.map(() => '?').join(',');
  const rows = (await sqlFn({
    query: `SELECT package_id, purchased_count
            FROM GiftPackagePeriodPurchases
            WHERE user_id = ? AND period_key = ? AND package_id IN (${placeholders})`,
    values: [userId, periodKey, ...validIds],
  })) as Array<{ package_id: number | string; purchased_count: number | string }>;

  for (const row of rows || []) {
    const pid = Number(row.package_id);
    const cnt = Number(row.purchased_count || 0);
    if (Number.isSafeInteger(pid) && pid > 0) {
      map.set(pid, Number.isFinite(cnt) && cnt > 0 ? Math.floor(cnt) : 0);
    }
  }
  return map;
}

/**
 * 原子预占周限购名额：
 * 1. 通过 UNIQUE KEY (user_id, package_id, period_key) 保证唯一行；
 * 2. 通过带上限条件的原子 UPDATE 触发 InnoDB 行锁串行化，杜绝连点/并发超卖。
 */
export async function reserveWeeklyPurchaseQuota(
  sqlFn: SqlExecutor,
  params: {
    userId: number;
    packageId: number;
    periodKey: string;
    maxPerUser: number;
    quantity?: number;
  }
): Promise<ReserveWeeklyQuotaResult> {
  const { userId, packageId, periodKey } = params;
  const maxPerUser = Math.max(0, Math.floor(Number(params.maxPerUser || 0)));
  const quantity = Math.max(1, Math.floor(Number(params.quantity || 1)));

  await ensureWeeklyPeriodTable(sqlFn);

  await sqlFn({
    query: `INSERT IGNORE INTO GiftPackagePeriodPurchases (user_id, package_id, period_key, purchased_count)
            VALUES (?, ?, ?, 0)`,
    values: [userId, packageId, periodKey],
  });

  if (maxPerUser <= 0) {
    await sqlFn({
      query: `UPDATE GiftPackagePeriodPurchases
              SET purchased_count = purchased_count + ?
              WHERE user_id = ? AND package_id = ? AND period_key = ?`,
      values: [quantity, userId, packageId, periodKey],
    });
    const purchasedCount = await getUserWeeklyPurchaseCount(sqlFn, userId, packageId, periodKey);
    return {
      reserved: true,
      periodKey,
      maxPerUser: 0,
      purchasedCount,
      remaining: null,
    };
  }

  const updateRes = await sqlFn({
    query: `UPDATE GiftPackagePeriodPurchases
            SET purchased_count = purchased_count + ?
            WHERE user_id = ?
              AND package_id = ?
              AND period_key = ?
              AND purchased_count + ? <= ?`,
    values: [quantity, userId, packageId, periodKey, quantity, maxPerUser],
  });

  const affectedRows = Number(updateRes?.affectedRows ?? 0);
  const purchasedCount = await getUserWeeklyPurchaseCount(sqlFn, userId, packageId, periodKey);
  const remaining = Math.max(0, maxPerUser - purchasedCount);

  return {
    reserved: affectedRows === 1,
    periodKey,
    maxPerUser,
    purchasedCount,
    remaining,
  };
}

/**
 * 释放已预占的周限购名额（仅在扣币失败或明确非超时发放失败且退款时调用）
 */
export async function releaseWeeklyPurchaseQuota(
  sqlFn: SqlExecutor,
  params: {
    userId: number;
    packageId: number;
    periodKey: string;
    quantity?: number;
  }
): Promise<void> {
  const { userId, packageId, periodKey } = params;
  const quantity = Math.max(1, Math.floor(Number(params.quantity || 1)));
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(packageId) || packageId <= 0) {
    return;
  }
  await ensureWeeklyPeriodTable(sqlFn);
  await sqlFn({
    query: `UPDATE GiftPackagePeriodPurchases
            SET purchased_count = GREATEST(0, purchased_count - ?)
            WHERE user_id = ? AND package_id = ? AND period_key = ?`,
    values: [quantity, userId, packageId, periodKey],
  });
}

/**
 * 为返回给前端的礼包对象附加周限购周期信息（刷新时间、当前周期已购与剩余可买数量）
 */
export function decorateGiftPackageWithWeeklyLimit<T extends Record<string, any>>(
  pkg: T,
  purchasedCount: number,
  periodInfo: WeeklyPeriodInfo
): T & Record<string, any> {
  if (!isWeeklyLimitedCategory(pkg?.category)) {
    return pkg;
  }
  const weeklyLimit = Math.max(0, Math.floor(Number(pkg?.max_per_user || 0)));
  const safePurchased = Math.max(0, Math.floor(Number(purchasedCount || 0)));
  const remaining = weeklyLimit > 0 ? Math.max(0, weeklyLimit - safePurchased) : null;

  return {
    ...pkg,
    limit_type: 'weekly',
    period_key: periodInfo.periodKey,
    weekly_limit: weeklyLimit,
    purchased_in_period: safePurchased,
    remaining_in_period: remaining,
    next_refresh_at: periodInfo.nextRefreshAt,
    next_refresh_at_iso: periodInfo.nextRefreshAtIso,
    next_refresh_timestamp: periodInfo.nextRefreshTimestamp,
    refresh_rule: WEEKLY_REFRESH_RULE_TEXT,
  };
}

export type WelfareGiftItemId = number | string;

export interface WelfareGiftItem {
  i: WelfareGiftItemId;
  a: number;
  name?: string;
}

export interface WelfarePackageRecord {
  id: number;
  package_code: string;
  package_name: string;
  description?: string;
  icon_url?: string;
  category?: string;
  is_active?: boolean | number;
  price_real_money?: number | string;
  price_platform_coins?: number | string;
  gift_items?: any;
  sort_order?: number;
  start_time?: string | null;
  end_time?: string | null;
}

export interface WelfareClaimRecord {
  id?: number;
  tier_amount: number | string;
  package_id: number;
  package_code?: string;
  package_name?: string;
  server_id?: number;
  role_uuid?: string;
  role_name?: string;
  delivery_status: 'pending' | 'sent' | 'success' | 'failed';
  created_at?: string;
}

export interface WelfareTierPackageView {
  id: number;
  package_code: string;
  package_name: string;
  description: string;
  icon_url: string;
  tier_amount: number;
  sort_order: number;
  gift_items: WelfareGiftItem[];
  is_claimed_package: boolean;
}

export interface WelfareTierGroup {
  tierKey: string;
  tierAmount: number;
  unlocked: boolean;
  remainingAmount: number;
  progressPercent: number;
  isMultiChoice: boolean;
  status: 'locked' | 'claimable' | 'delivering' | 'claimed';
  claimedPackageId: number | null;
  claimedPackageName: string | null;
  claimedRoleName: string | null;
  claimedServerId: number | null;
  claimedAt: string | null;
  packages: WelfareTierPackageView[];
}

export interface BuildWelfareTiersResult {
  tiers: WelfareTierGroup[];
  summary: {
    totalTiers: number;
    unlockedTiers: number;
    claimableTiers: number;
    claimedTiers: number;
  };
}

export const TODAY_RECHARGE_REWARD_CATEGORY = 'today_recharge_reward';

export function getBeijingDateString(now: Date = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getBeijingDayRange(dateStr: string): { start: string; end: string } {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`无效的日期格式: ${dateStr}`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const ny = next.getUTCFullYear();
  const nm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(next.getUTCDate()).padStart(2, '0');
  return {
    start: `${dateStr} 00:00:00`,
    end: `${ny}-${nm}-${nd} 00:00:00`
  };
}

export function normalizeTierAmount(raw: any): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

export function formatTierKey(tierAmount: number): string {
  return normalizeTierAmount(tierAmount).toFixed(2);
}

export function parsePackageGiftItems(
  raw: any,
  resolveItemName?: (itemId: WelfareGiftItemId) => string
): WelfareGiftItem[] {
  let arr: any[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  return arr
    .map(entry => {
      const rawId = entry?.i ?? entry?.id ?? entry?.ItemId ?? entry?.itemId;
      let i: WelfareGiftItemId | null = null;
      if (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0) {
        i = rawId;
      } else if (typeof rawId === 'string') {
        const trimmed = rawId.trim();
        if (/^\d+$/.test(trimmed) && Number(trimmed) > 0) {
          i = Number(trimmed);
        } else if (/^\d+_\d+$/.test(trimmed) && Number(trimmed.split('_')[0]) > 0) {
          i = trimmed;
        }
      }
      const a = Number(entry?.a ?? entry?.num ?? entry?.ItemNum ?? entry?.quantity);
      if (i === null || !Number.isFinite(a) || a <= 0) return null;
      const item: WelfareGiftItem = { i, a };
      if (resolveItemName) {
        item.name = resolveItemName(i);
      }
      return item;
    })
    .filter((x): x is WelfareGiftItem => x !== null);
}

export function buildWelfareTiers(
  packages: WelfarePackageRecord[],
  todaySpendRaw: number,
  claims: WelfareClaimRecord[],
  resolveItemName?: (itemId: WelfareGiftItemId) => string
): BuildWelfareTiersResult {
  const todaySpend = Math.max(0, Math.round((Number(todaySpendRaw) || 0) * 100) / 100);

  const claimByTierKey = new Map<string, WelfareClaimRecord>();
  for (const claim of claims || []) {
    if (!claim || claim.delivery_status === 'failed') continue;
    const key = formatTierKey(normalizeTierAmount(claim.tier_amount));
    if (key !== '0.00' && !claimByTierKey.has(key)) {
      claimByTierKey.set(key, claim);
    }
  }

  const tierMap = new Map<string, { tierAmount: number; packages: WelfarePackageRecord[] }>();
  for (const pkg of packages || []) {
    if (!pkg || pkg.category !== TODAY_RECHARGE_REWARD_CATEGORY) continue;
    if (pkg.is_active === false || pkg.is_active === 0) continue;
    const tierAmount = normalizeTierAmount(pkg.price_real_money);
    if (tierAmount <= 0) continue;
    const tierKey = formatTierKey(tierAmount);
    if (!tierMap.has(tierKey)) {
      tierMap.set(tierKey, { tierAmount, packages: [] });
    }
    tierMap.get(tierKey)!.packages.push(pkg);
  }

  const sortedEntries = [...tierMap.entries()].sort((a, b) => a[1].tierAmount - b[1].tierAmount);

  const tiers: WelfareTierGroup[] = sortedEntries.map(([tierKey, group]) => {
    const tierAmount = group.tierAmount;
    const unlocked = todaySpend >= tierAmount;
    const remainingAmount = unlocked
      ? 0
      : Math.round((tierAmount - todaySpend) * 100) / 100;
    const progressPercent = tierAmount > 0
      ? Math.min(100, Math.round((todaySpend / tierAmount) * 100))
      : 0;

    const claim = claimByTierKey.get(tierKey) || null;
    let status: WelfareTierGroup['status'];
    if (claim) {
      status = claim.delivery_status === 'success' ? 'claimed' : 'delivering';
    } else if (unlocked) {
      status = 'claimable';
    } else {
      status = 'locked';
    }

    const sortedPackages = [...group.packages].sort((a, b) => {
      const sortDiff = Number(b.sort_order || 0) - Number(a.sort_order || 0);
      if (sortDiff !== 0) return sortDiff;
      return Number(a.id || 0) - Number(b.id || 0);
    });

    const packageViews: WelfareTierPackageView[] = sortedPackages.map(pkg => ({
      id: Number(pkg.id),
      package_code: String(pkg.package_code || ''),
      package_name: String(pkg.package_name || ''),
      description: String(pkg.description || ''),
      icon_url: String(pkg.icon_url || ''),
      tier_amount: tierAmount,
      sort_order: Number(pkg.sort_order || 0),
      gift_items: parsePackageGiftItems(pkg.gift_items, resolveItemName),
      is_claimed_package: Boolean(claim && Number(claim.package_id) === Number(pkg.id))
    }));

    return {
      tierKey,
      tierAmount,
      unlocked,
      remainingAmount,
      progressPercent,
      isMultiChoice: packageViews.length > 1,
      status,
      claimedPackageId: claim ? Number(claim.package_id) : null,
      claimedPackageName: claim?.package_name ? String(claim.package_name) : null,
      claimedRoleName: claim?.role_name ? String(claim.role_name) : null,
      claimedServerId: claim?.server_id ? Number(claim.server_id) : null,
      claimedAt: claim?.created_at ? String(claim.created_at) : null,
      packages: packageViews
    };
  });

  return {
    tiers,
    summary: {
      totalTiers: tiers.length,
      unlockedTiers: tiers.filter(t => t.unlocked).length,
      claimableTiers: tiers.filter(t => t.status === 'claimable').length,
      claimedTiers: tiers.filter(t => t.status === 'claimed' || t.status === 'delivering').length
    }
  };
}

export function validateWelfareClaimEligibility(params: {
  pkg: WelfarePackageRecord | null;
  todaySpend: number;
  existingTierClaim: WelfareClaimRecord | null;
  now?: Date;
}): { ok: boolean; reason: string; tierAmount: number } {
  const { pkg, todaySpend, existingTierClaim, now = new Date() } = params;

  if (!pkg) {
    return { ok: false, reason: '礼包不存在', tierAmount: 0 };
  }
  if (pkg.category !== TODAY_RECHARGE_REWARD_CATEGORY) {
    return { ok: false, reason: '该礼包不属于今天充值奖励', tierAmount: 0 };
  }
  if (pkg.is_active === false || pkg.is_active === 0) {
    return { ok: false, reason: '该福利礼包已下架', tierAmount: 0 };
  }
  if (pkg.start_time && new Date(pkg.start_time) > now) {
    return { ok: false, reason: '该福利礼包尚未开始领取', tierAmount: 0 };
  }
  if (pkg.end_time && new Date(pkg.end_time) < now) {
    return { ok: false, reason: '该福利礼包已结束领取', tierAmount: 0 };
  }

  const tierAmount = normalizeTierAmount(pkg.price_real_money);
  if (tierAmount <= 0) {
    return { ok: false, reason: '该礼包未正确配置档位门槛', tierAmount: 0 };
  }

  const spend = Math.max(0, Math.round((Number(todaySpend) || 0) * 100) / 100);
  if (spend < tierAmount) {
    const diff = Math.round((tierAmount - spend) * 100) / 100;
    return {
      ok: false,
      reason: `今日现金消费未达标（当前 ¥${spend}，需满 ¥${tierAmount}，还差 ¥${diff}）`,
      tierAmount
    };
  }

  if (existingTierClaim && existingTierClaim.delivery_status !== 'failed') {
    if (existingTierClaim.delivery_status === 'success') {
      return {
        ok: false,
        reason: `您今日已领取过 ¥${tierAmount} 档位礼包（每档每日限领 1 次）`,
        tierAmount
      };
    }
    return {
      ok: false,
      reason: `¥${tierAmount} 档位礼包正在发放确认中，请稍候查收`,
      tierAmount
    };
  }

  const items = parsePackageGiftItems(pkg.gift_items);
  if (items.length === 0) {
    return { ok: false, reason: '该礼包未配置有效物品，请联系管理员', tierAmount };
  }

  return { ok: true, reason: '', tierAmount };
}

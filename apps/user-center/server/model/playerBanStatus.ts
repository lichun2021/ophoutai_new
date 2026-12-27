import { sql } from '../db';
import {
  formatRoleBanSummary,
  normalizeBanServerKey,
  type RoleBanSummary,
} from '@quantum/shared/banFormat';

export interface PlayerBanStatusRow {
  id: number;
  server: string;
  player_id: string;
  open_id: string;
  platform: string;
  ban_until: number;
  reason: string;
  banned_by: number | null;
  banned_at: string;
}

/** 批量查询多个角色当前有效的 GM 封号状态 */
export async function getActiveBanRowsByPlayerIds(
  playerIds: Array<string | number>,
  nowMs: number = Date.now()
): Promise<PlayerBanStatusRow[]> {
  const uniqueIds = Array.from(new Set(playerIds.map(id => String(id ?? '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  const placeholders = uniqueIds.map(() => '?').join(',');
  try {
    const rows = await sql({
      query: `SELECT id, server, player_id, open_id, platform, ban_until, reason, banned_by, banned_at
              FROM player_ban_status
              WHERE player_id IN (${placeholders})
                AND (ban_until = 0 OR ban_until > ?)
              ORDER BY banned_at DESC`,
      values: [...uniqueIds, nowMs],
    }) as PlayerBanStatusRow[];
    return rows || [];
  } catch (err) {
    console.error('[playerBanStatus] 查询角色封号状态失败:', err);
    return [];
  }
}

/** 按 server + player_id 匹配指定角色的封号摘要（兼容无 server 或不同前缀写法） */
export function resolveCharacterBanFromRows(
  rows: PlayerBanStatusRow[],
  playerId: string | number | null | undefined,
  serverId?: string | number | null,
  nowMs: number = Date.now()
): (RoleBanSummary & { banned_at?: string }) | null {
  const pid = String(playerId ?? '').trim();
  if (!pid || !rows.length) return null;
  const serverKey = normalizeBanServerKey(serverId);

  const matched =
    (serverKey ? rows.find(r => String(r.player_id) === pid && normalizeBanServerKey(r.server) === serverKey) : null) ||
    rows.find(r => String(r.player_id) === pid);

  if (!matched) return null;
  const summary = formatRoleBanSummary(matched.reason, matched.ban_until, nowMs);
  if (!summary.is_banned) return null;
  return { ...summary, banned_at: matched.banned_at };
}

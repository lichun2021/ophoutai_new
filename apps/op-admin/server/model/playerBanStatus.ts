import { sql } from '../db';
import {
  formatRoleBanSummary,
  normalizeBanReason,
  normalizeBanServerKey,
  type RoleBanSummary,
} from '@quantum/shared/banFormat';

/**
 * 玩家角色封号状态表 model（参照 player_mute_status）
 * 封号状态存平台库 quantum_db.player_ban_status，不依赖游戏服库直连。
 */

export interface PlayerBanStatusEntry {
  server: string;
  player_id: string;
  open_id: string;
  platform?: string;
  ban_until: number; // 封号到期时间戳(毫秒)，0=永久
  reason?: string;
  banned_by?: number | null;
}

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

/** 写入/更新角色封号状态（同 server+player_id 唯一，ON DUPLICATE 更新） */
export async function upsertBanStatus(entry: PlayerBanStatusEntry) {
  const serverKey = normalizeBanServerKey(entry.server) || String(entry.server || '').trim();
  const reason = normalizeBanReason(entry.reason);
  await sql({
    query: `INSERT INTO player_ban_status
      (server, player_id, open_id, platform, ban_until, reason, banned_by, banned_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
      ON DUPLICATE KEY UPDATE
        open_id = VALUES(open_id),
        platform = VALUES(platform),
        ban_until = VALUES(ban_until),
        reason = VALUES(reason),
        banned_by = VALUES(banned_by),
        banned_at = NOW()`,
    values: [
      serverKey,
      String(entry.player_id),
      String(entry.open_id),
      entry.platform ?? '',
      Number(entry.ban_until) || 0,
      reason,
      entry.banned_by ?? null,
    ],
  });
}

/** 解封：删除该角色对应的封号状态记录（兼容 10005 / game_10005 两种写法） */
export async function removeBanStatus(server: string, player_id: string) {
  const raw = String(server || '').trim();
  const normalized = normalizeBanServerKey(raw);
  const candidates = Array.from(new Set([raw, normalized, normalized ? `game_${normalized}` : ''].filter(Boolean)));
  if (candidates.length === 0) {
    await sql({
      query: `DELETE FROM player_ban_status WHERE player_id = ?`,
      values: [String(player_id)],
    });
    return;
  }
  const placeholders = candidates.map(() => '?').join(',');
  await sql({
    query: `DELETE FROM player_ban_status WHERE player_id = ? AND server IN (${placeholders})`,
    values: [String(player_id), ...candidates],
  });
}

/** 批量查询多个角色当前有效的封号记录 */
export async function getActiveBanRowsByPlayerIds(
  playerIds: Array<string | number>,
  nowMs: number = Date.now()
): Promise<PlayerBanStatusRow[]> {
  const uniqueIds = Array.from(new Set(playerIds.map(id => String(id ?? '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = await sql({
    query: `SELECT id, server, player_id, open_id, platform, ban_until, reason, banned_by, banned_at
            FROM player_ban_status
            WHERE player_id IN (${placeholders})
              AND (ban_until = 0 OR ban_until > ?)
            ORDER BY banned_at DESC`,
    values: [...uniqueIds, nowMs],
  }) as PlayerBanStatusRow[];
  return rows || [];
}

/** 根据批量查询结果匹配指定角色的封号摘要（优先精确匹配 server+player_id，兜底按 player_id 匹配） */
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

import { sql } from '../db';
import { isApprovedGameServer, requireApprovedGameServer, GameServerTargetError } from '../utils/gameServerTargets';

export interface GameServerConfig {
  id?: number;
  server_id?: number | null; // 业务用服务器ID，例如 10001（可为空）
  name: string;        // 业务/展示名称，例如 S1、一区
  webhost: string;     // 例如 http://1.2.3.4:8888 或 https://domain:port
  dbip: string;        // MySQL 主机
  bname: string;       // 数据库名，例如 game_1
  dbuser: string;      // MySQL 用户
  dbpass: string;      // MySQL 密码
  is_active?: number;  // 1=启用 0=停用
  allow_cdk_redeem?: number;  // 1=允许CDK领取 0=不允许
  count_online?: number; // 1=计入在线统计 0=忽略（合服共用接口时可关闭）
  created_at?: string;
  updated_at?: string;
}

export async function listActive(): Promise<GameServerConfig[]> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE is_active = 1 ORDER BY id ASC'
  }) as any[];
  return (rows as GameServerConfig[]).filter(isApprovedGameServer);
}

// 获取允许CDK领取的活跃服务器
export async function listCdkRedeemable(): Promise<GameServerConfig[]> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, created_at, updated_at FROM GameServers WHERE is_active = 1 AND allow_cdk_redeem = 1 ORDER BY id ASC'
  }) as any[];
  return (rows as GameServerConfig[]).filter(isApprovedGameServer);
}

export async function getByBName(bname: string): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE bname = ? LIMIT 1',
    values: [bname]
  }) as any[];
  return rows.length ? requireApprovedGameServer(rows[0] as GameServerConfig) : null;
}

export async function getByName(name: string): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE name = ? LIMIT 1',
    values: [name]
  }) as any[];
  return rows.length ? requireApprovedGameServer(rows[0] as GameServerConfig) : null;
}

export async function getByServerId(serverId: number): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE server_id = ? LIMIT 1',
    values: [serverId]
  }) as any[];
  return rows.length ? requireApprovedGameServer(rows[0] as GameServerConfig) : null;
}

// 兼容使用 server_id 或 bname 进行查找
export async function getByIdentifier(identifier: string | number): Promise<GameServerConfig | null> {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber)) {
    const byServerId = await getByServerId(asNumber);
    if (byServerId) return byServerId;
  }
  return await getByBName(raw);
}

// 便利函数：从 bname 提取 worldId（例如 game_12 -> 12）
export function extractWorldIdFromBName(bname: string): number | null {
  const match = bname.match(/game_(\d+)/);
  return match ? Number(match[1]) : null;
}

export async function getByWorldId(worldId: number): Promise<GameServerConfig | null> {
  // Resolve the current routing row on each delivery so old Redis credentials or destinations cannot override changes.
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, created_at, updated_at FROM GameServers WHERE server_id = ? OR bname = ? OR name = ? ORDER BY (server_id = ?) DESC, id LIMIT 1',
    values: [worldId, `game_${worldId}`, `game_${worldId}`, worldId]
  }) as GameServerConfig[];
  if (!rows.length) return null;
  if (rows[0].is_active !== 1) throw new GameServerTargetError('区服已停用');
  return requireApprovedGameServer(rows[0]);
}

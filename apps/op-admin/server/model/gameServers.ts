import type { RowDataPacket } from 'mysql2/promise';
import { pool, sql } from '../db';
import { getRedisCluster } from '../utils/redis-cluster';
import type { ServerlistConfig } from '../utils/serverlist';

export interface GameServerConfig {
  id?: number;
  server_id?: number | null; // 业务用服务器ID，例如 10001（可为空）
  name: string;        // 业务/展示名称，例如 S1、一区
  webhost: string;     // 例如 http://1.2.3.4:8888 或 https://domain:port
  dbip: string;        // MySQL 主机
  bname: string;       // 数据库名，例如 game_1
  dbuser: string;      // MySQL 用户
  dbpass: string;      // MySQL 密码
  serverlist_config?: Partial<ServerlistConfig> | string | null; // OP 区服配置，与运营接口地址独立
  is_active?: number;  // 1=启用 0=停用
  allow_cdk_redeem?: number;  // 1=允许CDK领取 0=不允许
  count_online?: number; // 1=计入在线统计 0=忽略（合服共用接口时可关闭）
  created_at?: string;
  updated_at?: string;
}

function hydrateServer(row: any): GameServerConfig {
  let value = row.serverlist_config;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { /* 保留旧值供管理端修复 */ }
  }
  return { ...row, serverlist_config: value ?? null } as GameServerConfig;
}

function serializeServerlistConfig(value: GameServerConfig['serverlist_config']): string | null {
  if (value == null) return null;
  return JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value);
}

export interface WorldDirectoryEntry {
  server_id: number;
  name: string;
  game_db: string;
  fighting_db: string;
}

function parseServerlistConfigObject(value: unknown): Record<string, unknown> | null {
  let source = value;
  if (typeof source === 'string') {
    if (!source.trim()) return null;
    try {
      source = JSON.parse(source);
    } catch {
      return null;
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  return source as Record<string, unknown>;
}

function readStoredDbKey(config: Record<string, unknown> | null, key: 'game_db' | 'fighting_db'): string {
  const raw = config?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function toWorldDirectoryEntry(row: { server_id: number; name: string; serverlist_config?: unknown }): WorldDirectoryEntry {
  const config = parseServerlistConfigObject(row.serverlist_config);
  return {
    server_id: row.server_id,
    name: row.name,
    game_db: readStoredDbKey(config, 'game_db'),
    fighting_db: readStoredDbKey(config, 'fighting_db'),
  };
}

export async function listWorldDirectory(): Promise<WorldDirectoryEntry[]> {
  const rows = await sql({
    query: 'SELECT server_id, name, serverlist_config FROM GameServers WHERE server_id IS NOT NULL ORDER BY server_id ASC'
  }) as { server_id: number; name: string; serverlist_config?: unknown }[];
  return rows.map(toWorldDirectoryEntry);
}

// Keep a concurrent edit or another publish from overtaking this saved config while Inter acknowledges it.
export async function withWorldDirectoryEntry<T>(serverId: number, publish: (row?: WorldDirectoryEntry) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<(RowDataPacket & { server_id: number; name: string; serverlist_config?: unknown })[]>(
      'SELECT server_id, name, serverlist_config FROM GameServers WHERE server_id = ? FOR UPDATE', [serverId],
    );
    const result = await publish(rows[0] ? toWorldDirectoryEntry(rows[0]) : undefined);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function createWorldEntry(serverId: number, name: string, gameDb: string, fightingDb: string): Promise<void> {
  await createServer({
    server_id: serverId, name,
    webhost: '', dbip: '', bname: '', dbuser: '', dbpass: '',
    serverlist_config: { game_db: gameDb, fighting_db: fightingDb },
    is_active: 0, allow_cdk_redeem: 0, count_online: 0
  });
  await clearCacheByWorldId(serverId);
}

export async function updateWorldEntry(
  serverId: number,
  expected: { name: string; game_db: string; fighting_db: string },
  next: { name: string; game_db: string; fighting_db: string },
): Promise<'updated' | 'missing' | 'conflict' | 'db_required'> {
  const connection = await pool.getConnection();
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<(RowDataPacket & { server_id: number; name: string; serverlist_config?: unknown })[]>(
      'SELECT server_id, name, serverlist_config FROM GameServers WHERE server_id = ? FOR UPDATE', [serverId],
    );
    const row = rows[0];
    if (!row) {
      await connection.rollback();
      return 'missing';
    }
    const current = toWorldDirectoryEntry(row);
    const matchesExpected = current.name === expected.name &&
      current.game_db === expected.game_db &&
      current.fighting_db === expected.fighting_db;
    const alreadyTarget = current.name === next.name &&
      current.game_db === next.game_db &&
      current.fighting_db === next.fighting_db;
    if (!matchesExpected) {
      await connection.rollback();
      return alreadyTarget ? 'updated' : 'conflict';
    }
    if ((!next.game_db || !next.fighting_db) && (current.game_db || current.fighting_db)) {
      await connection.rollback();
      return 'db_required';
    }
    if (!alreadyTarget) {
      if (next.game_db && next.fighting_db) {
        const existingConfig = parseServerlistConfigObject(row.serverlist_config);
        const mergedConfig = { ...(existingConfig || {}), game_db: next.game_db, fighting_db: next.fighting_db };
        await connection.execute(
          'UPDATE GameServers SET name = ?, serverlist_config = ?, updated_at = NOW() WHERE server_id = ?',
          [next.name, JSON.stringify(mergedConfig), serverId],
        );
      } else {
        await connection.execute(
          'UPDATE GameServers SET name = ?, updated_at = NOW() WHERE server_id = ?',
          [next.name, serverId],
        );
      }
    }
    await connection.commit();
    committed = true;
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await clearCacheByWorldId(serverId);
  return 'updated';
}

export async function renameWorldEntry(serverId: number, expectedName: string, name: string): Promise<'renamed' | 'missing' | 'conflict'> {
  const result = await sql({
    query: 'UPDATE GameServers SET name = ? WHERE server_id = ? AND BINARY name = BINARY ?',
    values: [name, serverId, expectedName]
  }) as { affectedRows: number };
  if (!result.affectedRows) {
    const rows = await sql({
      query: 'SELECT name FROM GameServers WHERE server_id = ? LIMIT 1',
      values: [serverId]
    }) as { name: string }[];
    if (!rows.length) return 'missing';
    if (rows[0].name !== name) return 'conflict';
  }
  await clearCacheByWorldId(serverId);
  return 'renamed';
}

export async function listAll(): Promise<GameServerConfig[]> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers ORDER BY id ASC'
  }) as any[];
  return rows.map(hydrateServer);
}

export async function listActive(): Promise<GameServerConfig[]> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE is_active = 1 ORDER BY id ASC'
  }) as any[];
  return rows.map(hydrateServer);
}

// 获取允许CDK领取的活跃服务器
export async function listCdkRedeemable(): Promise<GameServerConfig[]> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, created_at, updated_at FROM GameServers WHERE is_active = 1 AND allow_cdk_redeem = 1 ORDER BY id ASC'
  }) as any[];
  return rows.map(hydrateServer);
}

export async function getById(id: number): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE id = ? LIMIT 1',
    values: [id]
  }) as any[];
  return rows.length ? hydrateServer(rows[0]) : null;
}

export async function getByBName(bname: string): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE bname = ? LIMIT 1',
    values: [bname]
  }) as any[];
  return rows.length ? hydrateServer(rows[0]) : null;
}

export async function getByName(name: string): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE name = ? LIMIT 1',
    values: [name]
  }) as any[];
  return rows.length ? hydrateServer(rows[0]) : null;
}

export async function getByServerId(serverId: number): Promise<GameServerConfig | null> {
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE server_id = ? LIMIT 1',
    values: [serverId]
  }) as any[];
  return rows.length ? hydrateServer(rows[0]) : null;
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
  const cacheKey = `gameserver:world_${worldId}`;
  
  try {
    // 1. 先尝试从 Redis 获取
    const redis = getRedisCluster();
    const cachedData = await redis.get(cacheKey);
    
    if (cachedData) {
      console.log(`[getByWorldId] Redis 缓存命中: world_id=${worldId}`);
      return hydrateServer(JSON.parse(cachedData));
    }
    
    console.log(`[getByWorldId] Redis 缓存未命中，查询数据库: world_id=${worldId}`);
  } catch (redisError) {
    console.warn(`[getByWorldId] Redis 查询失败，降级到数据库查询:`, redisError);
  }
  
  // 2. Redis 没有，从数据库查询
  const rows = await sql({
    query: 'SELECT id, server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online, created_at, updated_at FROM GameServers WHERE server_id = ? OR bname = ? OR name = ? LIMIT 1',
    values: [worldId, `game_${worldId}`, `game_${worldId}`]
  }) as any[];
  
  if (rows.length > 0) {
    const serverConfig = hydrateServer(rows[0]);
    
    // 3. 存入 Redis 缓存，设置 1 小时过期
    try {
      const redis = getRedisCluster();
      await redis.set(cacheKey, JSON.stringify(serverConfig), 'EX', 3600); // 3600秒 = 1小时
      console.log(`[getByWorldId] 已缓存到 Redis: world_id=${worldId}, key=${cacheKey}`);
    } catch (redisError) {
      console.warn(`[getByWorldId] Redis 缓存写入失败:`, redisError);
      // 写入失败不影响返回结果
    }
    
    return serverConfig;
  }
  
  console.log(`[getByWorldId] 数据库中未找到服务器配置: world_id=${worldId}`);
  return null;
}

export async function createServer(cfg: Omit<GameServerConfig, 'id' | 'created_at' | 'updated_at'>): Promise<any> {
  return await sql({
    query: 'INSERT INTO GameServers (server_id, name, webhost, dbip, bname, dbuser, dbpass, serverlist_config, is_active, allow_cdk_redeem, count_online) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    values: [cfg.server_id ?? null, cfg.name, cfg.webhost, cfg.dbip, cfg.bname, cfg.dbuser, cfg.dbpass, serializeServerlistConfig(cfg.serverlist_config), cfg.is_active ?? 1, cfg.allow_cdk_redeem ?? 1, cfg.count_online ?? 1]
  });
}

export async function updateServer(id: number, cfg: Partial<Omit<GameServerConfig, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
  const fields: string[] = [];
  const values: any[] = [];
  if (cfg.server_id !== undefined) { fields.push('server_id = ?'); values.push(cfg.server_id); }
  if (cfg.name !== undefined) { fields.push('name = ?'); values.push(cfg.name); }
  if (cfg.webhost !== undefined) { fields.push('webhost = ?'); values.push(cfg.webhost); }
  if (cfg.dbip !== undefined) { fields.push('dbip = ?'); values.push(cfg.dbip); }
  if (cfg.bname !== undefined) { fields.push('bname = ?'); values.push(cfg.bname); }
  if (cfg.dbuser !== undefined) { fields.push('dbuser = ?'); values.push(cfg.dbuser); }
  if (cfg.dbpass !== undefined) { fields.push('dbpass = ?'); values.push(cfg.dbpass); }
  if (cfg.serverlist_config !== undefined) { fields.push('serverlist_config = ?'); values.push(serializeServerlistConfig(cfg.serverlist_config)); }
  if (cfg.is_active !== undefined) { fields.push('is_active = ?'); values.push(cfg.is_active); }
  if (cfg.allow_cdk_redeem !== undefined) { fields.push('allow_cdk_redeem = ?'); values.push(cfg.allow_cdk_redeem); }
  if (cfg.count_online !== undefined) { fields.push('count_online = ?'); values.push(cfg.count_online); }
  if (!fields.length) return;
  values.push(id);
  await sql({ query: `UPDATE GameServers SET ${fields.join(', ')}, updated_at = NOW() WHERE id = ?`, values });
  
  // 清除 Redis 缓存
  await clearServerCache(id);
}

export async function removeServer(id: number): Promise<void> {
  await sql({ query: 'DELETE FROM GameServers WHERE id = ?', values: [id] });
  
  // 清除 Redis 缓存
  await clearServerCache(id);
}

// 清除服务器 Redis 缓存
async function clearServerCache(serverId: number): Promise<void> {
  try {
    // 先查询服务器的 bname，提取 world_id
    const server = await getById(serverId);
    if (server) {
      const worldId = server.server_id ?? (server.bname ? extractWorldIdFromBName(server.bname) : null);
      if (worldId) {
        const redis = getRedisCluster();
        const cacheKey = `gameserver:world_${worldId}`;
        await redis.del(cacheKey);
        console.log(`[clearServerCache] 已清除缓存: ${cacheKey}`);
      }
    }
  } catch (error) {
    console.warn('[clearServerCache] 清除缓存失败:', error);
    // 失败不影响主流程
  }
}

// 手动清除指定 world_id 的缓存（供外部调用）
export async function clearCacheByWorldId(worldId: number): Promise<void> {
  try {
    const redis = getRedisCluster();
    const cacheKey = `gameserver:world_${worldId}`;
    await redis.del(cacheKey);
    console.log(`[clearCacheByWorldId] 已清除缓存: ${cacheKey}`);
  } catch (error) {
    console.warn('[clearCacheByWorldId] 清除缓存失败:', error);
  }
}



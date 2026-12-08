import { createError, getQuery, readBody, type H3Event } from 'h3';
import { pool } from '../db';
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { GameServerConfig } from '../model/gameServers';
import { insertGmOperationLog } from '../model/gmOperationLogs';
import { isApprovedGameServer } from '../utils/gameServerTargets';
import { getRedisCluster } from '../utils/redis-cluster';

const visibleFields = 'id, server_id, name, webhost, dbip, bname, is_active, allow_cdk_redeem, count_online';
type ServerRow = GameServerConfig & RowDataPacket;
type Operation = 'create' | 'update' | 'remove';

async function requireServerAdmin(event: H3Event, conn: PoolConnection) {
  const id = event.context.adminId;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  const [rows] = await conn.execute<RowDataPacket[]>(
    'SELECT id, name FROM Admins WHERE id = ? AND is_active = 1 AND level = 0 FOR SHARE', [id]
  );
  if (!rows.length) throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
  return rows[0];
}

// Never expose login credentials, even when reading old rows with userinfo in the URL.
function visibleServer(row: GameServerConfig) {
  let webhost = '';
  try { webhost = new URL(row.webhost).origin; } catch {}
  return {
    id: row.id, server_id: row.server_id, name: row.name, webhost,
    dbip: row.dbip, bname: row.bname, is_active: row.is_active,
    allow_cdk_redeem: row.allow_cdk_redeem, count_online: row.count_online
  };
}

export async function list(event: H3Event) {
  const conn = await pool.getConnection();
  try {
    await requireServerAdmin(event, conn);
    const [rows] = await conn.query<ServerRow[]>(`SELECT ${visibleFields} FROM GameServers ORDER BY id`);
    return { success: true, data: rows.map(visibleServer) };
  } finally { conn.release(); }
}

function invalid(message: string): never {
  throw createError({ statusCode: 400, message });
}

function readConfig(body: Record<string, unknown>, old?: GameServerConfig): GameServerConfig {
  function field(key: 'name' | 'webhost' | 'dbip' | 'bname' | 'dbuser' | 'dbpass', max: number) {
    const value = body[key] === undefined || (old && body[key] === '' && (key === 'dbpass' || key === 'dbuser'))
      ? old?.[key] : body[key];
    if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(`${key} 字段无效`);
    return key === 'dbpass' ? value : value.trim();
  }
  function flag(key: 'is_active' | 'allow_cdk_redeem' | 'count_online') {
    const value = body[key] === undefined ? (old?.[key] ?? 1) : body[key];
    if (![0, 1, '0', '1'].includes(value as number | string)) invalid(`${key} 开关无效`);
    return Number(value);
  }
  const rawId = body.server_id === undefined ? old?.server_id : body.server_id;
  const serverId = rawId === undefined || rawId === null || rawId === '' ? null : Number(rawId);
  if (serverId !== null && (!/^\d+$/.test(String(rawId)) || !Number.isInteger(serverId) || serverId < 1 || serverId > 2147483647)) {
    invalid('server_id 无效');
  }
  const config: GameServerConfig = {
    server_id: serverId, name: field('name', 100), webhost: field('webhost', 255),
    dbip: field('dbip', 128), bname: field('bname', 100), dbuser: field('dbuser', 100), dbpass: field('dbpass', 255),
    is_active: flag('is_active'), allow_cdk_redeem: flag('allow_cdk_redeem'), count_online: flag('count_online')
  };
  // A legacy target can still be disabled or deleted for remediation.
  const disablingOldTarget = old && config.is_active === 0 &&
    config.webhost === old.webhost && config.dbip === old.dbip && config.bname === old.bname;
  if (!isApprovedGameServer(config) && !disablingOldTarget) invalid('区服不在获准的游戏服务目标内');
  if (old && config.dbip !== old.dbip && (!body.dbuser || !body.dbpass)) invalid('更换数据库主机时须填写新的数据库凭据');
  if (old && config.dbuser !== old.dbuser && !body.dbpass) invalid('更换数据库用户名时须填写密码');
  return config;
}

async function change(event: H3Event, operation: Operation) {
  let id = operation === 'create' ? 0 : Number(getQuery(event).id);
  if (operation !== 'create' && (!Number.isSafeInteger(id) || id <= 0)) invalid('无效区服 ID');
  const body = operation === 'remove' ? {} : await readBody(event);
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('无效区服配置');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const admin = await requireServerAdmin(event, conn);
    let before: ServerRow | undefined;
    if (operation !== 'create') {
      const [rows] = await conn.execute<ServerRow[]>(
        `SELECT ${visibleFields}, dbuser, dbpass FROM GameServers WHERE id = ? FOR UPDATE`, [id]
      );
      before = rows[0];
      if (!before) throw createError({ statusCode: 404, message: '区服不存在' });
    }

    let copySource: ServerRow | undefined;
    if (operation === 'create' && body.copy_from_id !== undefined) {
      const sourceId = Number(body.copy_from_id);
      if (!Number.isSafeInteger(sourceId) || sourceId <= 0) invalid('无效的复制来源');
      const [rows] = await conn.execute<ServerRow[]>(
        `SELECT ${visibleFields}, dbuser, dbpass FROM GameServers WHERE id = ? FOR SHARE`, [sourceId]
      );
      if (!rows[0] || !isApprovedGameServer(rows[0])) invalid('区服复制来源无效');
      copySource = rows[0];
    }
    let after: GameServerConfig | undefined;
    if (operation === 'remove') {
      await conn.execute('DELETE FROM GameServers WHERE id = ?', [id]);
    } else {
      after = readConfig(body, before ?? copySource);
      const values = [after.server_id, after.name, after.webhost, after.dbip, after.bname, after.dbuser,
        after.dbpass, after.is_active, after.allow_cdk_redeem, after.count_online];
      if (operation === 'create') {
        const [r] = await conn.execute<ResultSetHeader>(
          'INSERT INTO GameServers (server_id, name, webhost, dbip, bname, dbuser, dbpass, is_active, allow_cdk_redeem, count_online) VALUES (?,?,?,?,?,?,?,?,?,?)', values);
        id = r.insertId;
      } else {
        await conn.execute('UPDATE GameServers SET server_id=?, name=?, webhost=?, dbip=?, bname=?, dbuser=?, dbpass=?, is_active=?, allow_cdk_redeem=?, count_online=? WHERE id=?', [...values, id]);
      }
      after.id = id;
    }
    await insertGmOperationLog({
      op_type: `server_${operation}`, server: String(after?.server_id ?? before?.server_id ?? id),
      admin_id: admin.id, admin_name: admin.name, success: 1,
      request_params: { config_id: id, client_ip: event.context.adminClientIp, before: before ? visibleServer(before) : null },
      response_result: { after: after ? visibleServer(after) : null,
        credentials_changed: !!after && (!before || before.dbuser !== after.dbuser || before.dbpass !== after.dbpass) }
    }, conn);
    await conn.commit();
    // Older consumers cache these lookup aliases. Evict both sides after COMMIT, including deletions.
    const keys = new Set<string>();
    for (const row of [before, after]) {
      if (!row) continue;
      if (row.server_id) keys.add(`gameserver:world_${row.server_id}`);
      for (const alias of [row.bname, row.name]) {
        const world = /^game_(\d+)$/.exec(alias);
        if (world) keys.add(`gameserver:world_${Number(world[1])}`);
      }
    }
    if (keys.size && process.env.REDIS_HOST && process.env.REDIS_PORT) {
      try { await getRedisCluster().del(...keys); }
      catch { console.warn('区服已更新，旧路由缓存清除失败'); }
    }
    return { success: true };
  } catch (e: any) {
    await conn.rollback();
    if (e?.statusCode) throw e;
    // Database driver errors may include the SQL parameters. Never return them to the client or logs.
    throw createError({ statusCode: 500, message: '区服配置变更失败' });
  } finally { conn.release(); }
}

export const create = (event: H3Event) => change(event, 'create');
export const update = (event: H3Event) => change(event, 'update');
export const remove = (event: H3Event) => change(event, 'remove');

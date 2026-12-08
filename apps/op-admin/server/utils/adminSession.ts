import { createHash, randomBytes } from 'node:crypto';
import { createError, getCookie, type H3Event } from 'h3';
import { pool } from '../db';
import { getRedisCluster } from './redis-cluster';

const lifetime = 4 * 60 * 60;
const sessionKey = (id: number) => `op-admin:sessions:${id}`;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

// Multiple sessions may coexist. Disabling an account removes the whole set.
export async function issueAdminSession(adminId: number): Promise<string> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id FROM Admins WHERE id = ? AND is_active = 1 FOR UPDATE', [adminId]);
    if (!Array.isArray(rows) || rows.length !== 1) throw createError({ statusCode: 403, statusMessage: 'Account unavailable' });
    const token = randomBytes(32).toString('hex');
    const key = sessionKey(adminId);
    const now = Math.floor(Date.now() / 1000);
    const result = await getRedisCluster().multi()
      .zremrangebyscore(key, '-inf', now)
      .zadd(key, now + lifetime, digest(token))
      .expire(key, lifetime)
      .exec();
    if (!result || result.some(([err]) => err)) throw new Error('Failed to store operator session');
    await connection.commit();
    return `${adminId}.${token}`;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

export async function revokeAdminSessions(adminId: number) {
  await getRedisCluster().del(sessionKey(adminId));
}

const checked = new WeakMap<H3Event, number>();

export async function requireActiveAdminSession(event: H3Event): Promise<number> {
  const cached = checked.get(event);
  if (cached !== undefined) return cached;
  const match = /^([1-9]\d{0,9})\.([a-f0-9]{64})$/.exec(getCookie(event, 'admin_sid') || '');
  if (!match) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  const adminId = Number(match[1]);
  const expiry = await getRedisCluster().zscore(sessionKey(adminId), digest(match[2]));
  if (expiry === null || !Number.isFinite(Number(expiry)) || Number(expiry) <= Math.floor(Date.now() / 1000)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }
  const [rows] = await pool.execute('SELECT id FROM Admins WHERE id = ? AND is_active = 1', [adminId]);
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw createError({ statusCode: 403, statusMessage: 'Account unavailable' });
  }
  checked.set(event, adminId);
  return adminId;
}

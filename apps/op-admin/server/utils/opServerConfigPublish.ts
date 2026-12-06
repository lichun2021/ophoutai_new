import { createError } from 'h3';
import { readFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import type { OpWorldConfig } from './serverlist';

const INTER_PUBLISH_PATH = '/v2/Inter/World/publish';

function isPrivateIpv4(hostname: string): boolean {
  if (!isIPv4(hostname)) return false;
  const [first, second] = hostname.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

const DIRECTORY_DB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DIRECTORY_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface WorldDirectoryDbConfig {
  game_db: string;
  fighting_db: string;
}

function isValidDirectoryDbKey(value: unknown): value is string {
  return typeof value === 'string' && DIRECTORY_DB_KEY_PATTERN.test(value) && !DIRECTORY_FORBIDDEN_KEYS.has(value);
}

export async function publishWorldDirectoryEntry(
  serverId: number,
  name: string,
  databases?: WorldDirectoryDbConfig,
): Promise<void> {
  if (databases !== undefined && (!isValidDirectoryDbKey(databases.game_db) || !isValidDirectoryDbKey(databases.fighting_db))) {
    throw createError({ statusCode: 400, message: '游戏数据库和战斗数据库配置名须为 1 至 64 位字母、数字、下划线或短横线' });
  }
  let url: URL;
  let token: string;
  try {
    const configured = process.env.GM_INTER_BASE_URL?.trim() || '';
    const authority = /^https?:\/\/([^/@?#\\\s]+)\/?$/i.exec(configured)?.[1];
    const base = new URL(configured);
    const privateHttp = base.protocol === 'http:' && authority?.split(':')[0] === base.hostname && isPrivateIpv4(base.hostname);
    if (!authority || (base.protocol !== 'https:' && !privateHttp) || base.href !== base.origin + '/') throw new Error();
    url = new URL('/v2/Inter/World/publish_directory', base);
    token = (await readFile('/etc/op-world-directory/token', 'utf8')).trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error();
  } catch {
    throw createError({ statusCode: 503, message: '请核对游戏 Inter 基础地址及区服名单专用发布凭据' });
  }

  const worldPayload = databases
    ? { _id: serverId, n: name, game_db: databases.game_db, fighting_db: databases.fighting_db }
    : { _id: serverId, n: name };

  const notConfirmed = () => createError({ statusCode: 502, message: 'OP 尚未确认区服名单生效，请核对玩家选服列表后重试' });
  let code: number | undefined;
  let status: number;
  let result;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: token, world: JSON.stringify(worldPayload) }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    status = response.status;
    if (response.ok) ({ code, result } = await response.json());
  } catch {
    throw notConfirmed();
  }
  const rejection = code === 200 && result?.reloaded === false ? result.error : undefined;
  if (status === 401 || status === 403 || code === 403 || rejection === 'directory_forbidden') {
    throw createError({ statusCode: 403, message: 'OP 拒绝名单发布，请核对专用凭据和此区服的发布权限' });
  }
  if (rejection === 'directory_db_required') {
    throw createError({ statusCode: 400, message: 'OP 新建区服须先配置游戏数据库（game_db）和战斗数据库（fighting_db），请先编辑补全后再发布' });
  }
  if (rejection === 'directory_db_invalid') {
    throw createError({ statusCode: 400, message: '游戏服未配置指定的游戏数据库或战斗数据库连接池，请核对游戏服 config.js 后重试' });
  }
  if (rejection === 'directory_db_immutable') {
    throw createError({ statusCode: 409, message: '该区服已在 OP 存在，不支持修改游戏或战斗数据库（仅允许改名），请还原数据库配置后重试' });
  }
  if (status === 409 || code === 409 || rejection === 'directory_conflict') {
    throw createError({ statusCode: 409, message: 'OP 区服名单已被其他操作修改，请刷新核对后再发布' });
  }
  const dbConfirmed = !databases || (
    result?.world?.game_db === databases.game_db &&
    result?.world?.fighting_db === databases.fighting_db
  );
  if (code !== 200 || result?.reloaded !== true || result.world?._id !== serverId || result.world?.n !== name || !dbConfirmed) {
    throw notConfirmed();
  }
}

export async function publishOpServerConfig(world: OpWorldConfig): Promise<void> {
  if (world._id !== 111) {
    throw createError({ statusCode: 403, message: '当前 OP 发布通道仅授权区服 111' });
  }
  let url: URL;
  let headers: Record<string, string>;
  let body: string | URLSearchParams;
  let inter = false;
  try {
    const configuredUrl = process.env.OP_WORLD_PUBLISH_URL?.trim() || '';
    url = new URL(configuredUrl);
    inter = url.pathname === INTER_PUBLISH_PATH;
    if (inter) {
      const base = new URL(process.env.GM_INTER_BASE_URL || '');
      const secret = process.env.GM_INTER_SECRET;
      const literalHost = /^http:\/\/([0-9.]+)(?=[:/])/i.exec(configuredUrl)?.[1];
      const privateHttp = url.protocol === 'http:' && literalHost === url.hostname && isPrivateIpv4(url.hostname);
      if ((url.protocol !== 'https:' && !privateHttp) || url.origin !== base.origin ||
        url.href !== `${url.origin}${INTER_PUBLISH_PATH}` || base.href !== `${base.origin}/` || !secret?.trim()) {
        throw new Error();
      }
      headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
      body = new URLSearchParams({ code: secret, world: JSON.stringify(world) });
    } else {
      const token = process.env.OP_WORLD_PUBLISH_TOKEN?.trim();
      const localHttp = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
      if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.hash ||
        url.pathname !== '/v2/game_world/publish' || url.search !== '?env=1' || !token || !/^[a-f0-9]{64}$/.test(token)) {
        throw new Error();
      }
      headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      body = JSON.stringify(world);
    }
  } catch {
    throw createError({
      statusCode: 503,
      message: inter
        ? '请配置与游戏 Inter 基础地址同源的区服发布接口及 Inter 密钥，HTTP 须使用私网 IPv4'
        : '请配置 OP 区服发布的 HTTPS 接口或本机转发地址，以及专用发布令牌',
    });
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw publishUnconfirmed();
  }

  if (response.status >= 400 && response.status < 500) {
    throw createError({
      statusCode: 502,
      message: `OP 拒绝发布请求（HTTP ${response.status}），请检查接口权限和区服配置`,
    });
  }

  try {
    if (!response.ok) throw new Error();
    const payload = await response.json();
    if (payload?.code !== 200 || payload.result?.reloaded !== true) throw new Error();
    const applied = payload.result.world;
    if (!applied || !Object.entries(world).every(([field, expected]) => {
      const actual = applied[field];
      if (field === 'wsurl' && expected === '') return actual === undefined;
      if (!Array.isArray(expected)) return actual === expected;
      return Array.isArray(actual) && actual.length === expected.length
        && expected.every((part, index) => actual[index] === part);
    })) throw new Error();
  } catch {
    throw publishUnconfirmed();
  }
}

function publishUnconfirmed() {
  return createError({
    statusCode: 502,
    message: 'OP 发布结果待确认，请先核对 OP 区服配置和节点刷新状态',
  });
}

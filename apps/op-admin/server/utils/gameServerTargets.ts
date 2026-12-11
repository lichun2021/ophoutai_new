import { isIPv4 } from 'node:net';

const approvedOrigins = new Set([
  'http://192.168.10.67:8080', 'http://192.168.10.67:8081',
  'http://192.168.10.68:8080', 'http://192.168.10.68:8081',
  'http://192.168.10.213:8080', 'http://192.168.10.213:8081',
  'http://192.168.10.104:8080', 'http://192.168.10.104:8081',
  'http://192.168.10.218:8080',
]);

// Additional approved endpoints belong to deployment configuration, outside GameServers.
for (const raw of (process.env.GAME_SERVER_ALLOWED_ORIGINS || '').split(',')) {
  const origin = raw.trim();
  if (!origin) continue;
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || !isIPv4(url.hostname) || url.origin !== origin) {
    throw new Error('GAME_SERVER_ALLOWED_ORIGINS 只接受带协议的精确 IPv4 源地址');
  }
  approvedOrigins.add(origin);
}

type Target = { webhost: string; dbip: string; bname: string };
export class GameServerTargetError extends Error {}

export function isApprovedGameServer(server: Target): boolean {
  if (typeof server.webhost !== 'string' || !/^game_\d+$/.test(server.bname)) return false;
  const origin = server.webhost.replace(/\/$/, '');
  return approvedOrigins.has(origin) && new URL(origin).hostname === server.dbip;
}

export function requireApprovedGameServer<T extends Target>(server: T): T {
  if (!isApprovedGameServer(server)) throw new GameServerTargetError('区服未使用获准的服务地址、数据库主机或游戏库名');
  return server;
}

import { createError, type H3Event } from 'h3';

const allowedAdminIps = new Set(['43.199.31.40', '18.142.239.126']);
const adminReverseProxy = '202.95.6.109';

export function requireAdminClientIp(event: H3Event): string {
  const peer = event.node.req.socket?.remoteAddress?.replace(/^::ffff:/i, '');
  // Only our reverse proxy overwrites this field with the verified client address.
  const source = peer === adminReverseProxy ? event.node.req.headers['x-real-ip'] : peer;
  if (typeof source !== 'string' || !allowedAdminIps.has(source)) {
    throw createError({ statusCode: 403, statusMessage: 'IP not allowed' });
  }
  return source;
}

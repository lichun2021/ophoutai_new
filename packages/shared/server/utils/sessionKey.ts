// All workers use the same cutover second. The previous key only serves
// sessions issued before that point, for at most their original four hours.
export function sessionKey(name: 'JWT_SECRET' | 'ADMIN_SESSION_SECRET', issuedAt: number): string {
  const now = Math.floor(Date.now() / 1000);
  const cutover = Number(process.env.SESSION_KEY_SWITCH_AT || 0);
  if (!Number.isSafeInteger(cutover) || cutover < 0 || !Number.isSafeInteger(issuedAt) ||
      issuedAt <= 0 || issuedAt > now) {
    throw new Error('会话时间无效');
  }
  const previous = issuedAt < cutover;
  if (previous && now >= issuedAt + 4 * 60 * 60) throw new Error('旧会话已过期');
  const secret = process.env[previous ? 'PREVIOUS_' + name : name];
  if (!secret) throw new Error('未配置会话密钥');
  return secret;
}

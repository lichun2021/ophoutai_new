export function shouldDenyDirectAdminAccess(
  socket: { localPort?: number; localAddress?: string } | undefined,
  pathname: string,
): boolean {
  const port = socket?.localPort;
  if (port !== 3001 && port !== 3002 && port !== 3003) return false;

  // The HTTPS gateway connects to the application on loopback.
  const address = socket?.localAddress ?? '';
  if (address === '::1' || /^(?:::ffff:)?127\./i.test(address) || /^::ffff:7f[\da-f]{2}:[\da-f]{1,4}$/i.test(address)) {
    return false;
  }

  let path: string;
  try {
    const decoded = decodeURIComponent(pathname).replace(/[/\\]+/g, '/');
    path = new URL('http://localhost' + decoded).pathname;
  } catch {
    return true;
  }
  if (path === '/') return port !== 3001;
  return /^\/(?:admin|api\/(?:admin|gm)|pages\/admin|data|home|game-list|channel-list|promoter-info)(?:\/|$)/i.test(path);
}

export interface ClientEnvInfo {
  isIos: boolean;
  isAndroid: boolean;
  isWeChatOrQQ: boolean;
}

/**
 * 校验并标准化客户端下载/安装链接：
 * - 允许标准 http(s):// 链接
 * - 允许标准 iOS OTA 直装协议 itms-services://?action=download-manifest&url=https://...
 * - 拦截 javascript: / data: 等不安全协议
 */
export function sanitizeDownloadUrl(raw: unknown): string {
  const val = String(raw ?? '').trim();
  if (!val || val.length > 500) return '';

  if (/^itms-services:\/\//i.test(val)) {
    const qIdx = val.indexOf('?');
    if (qIdx === -1) return '';
    const params = new URLSearchParams(val.slice(qIdx + 1));
    const action = (params.get('action') || '').trim().toLowerCase();
    const manifestUrl = (params.get('url') || '').trim();
    if (action !== 'download-manifest' || !manifestUrl) return '';
    try {
      const parsed = new URL(manifestUrl);
      if (parsed.protocol !== 'https:') return '';
      return `itms-services://?action=download-manifest&url=${parsed.toString()}`;
    } catch {
      return '';
    }
  }

  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return val;
    }
  } catch {
    return '';
  }

  return '';
}

export function isIosManifestUrl(url: string): boolean {
  return /^itms-services:\/\//i.test(String(url || '').trim());
}

/**
 * 判断链接是否属于直接安装或直接触发文件下载（无需新开网页标签）
 */
export function isDirectDownloadUrl(url: string): boolean {
  const val = String(url || '').trim();
  if (!val) return false;
  if (isIosManifestUrl(val)) return true;
  try {
    const parsed = new URL(val);
    const p = parsed.pathname.toLowerCase();
    if (/\.(apk|ipa|plist|exe|dmg|zip)$/i.test(p)) return true;
    if (/\/d\/[^/]+\.php$/i.test(p)) return true;
  } catch {
    return false;
  }
  return false;
}

export function detectClientEnv(
  userAgent: string,
  maxTouchPoints = 0,
  isCoarsePointer = false,
): ClientEnvInfo {
  const ua = String(userAgent || '');
  const lower = ua.toLowerCase();
  const isExplicitIos = /iPhone|iPad|iPod/i.test(ua);
  // 仅在“Macintosh + Safari（非桌面 Chrome/Edge/Firefox）+ 多点触控 + 触屏主指针”时才识别为 iPadOS 桌面模式
  const isIpadDesktopMode =
    !isExplicitIos &&
    /Macintosh/i.test(ua) &&
    /Safari\//i.test(ua) &&
    !/Chrome|Chromium|Edg|Firefox|OPR/i.test(ua) &&
    maxTouchPoints > 1 &&
    isCoarsePointer;
  const isIos = isExplicitIos || isIpadDesktopMode;
  const isAndroid = !isIos && /Android/i.test(ua);
  const isWeChat = lower.includes('micromessenger');
  const isMobileQQ =
    (/(iphone|ipad|ipod|ios|android)/i.test(ua) && /\bqq\/\d/i.test(ua)) ||
    (isAndroid && lower.includes('mqqbrowser') && /\sqq/i.test(lower.split('mqqbrowser')[1] || ''));

  return {
    isIos,
    isAndroid,
    isWeChatOrQQ: isWeChat || isMobileQQ,
  };
}

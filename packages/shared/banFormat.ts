/**
 * WAO 封号原因与剩余时长格式化工具（平台账号封禁 + 游戏角色 GM 封禁共用）
 */

export const PERMANENT_BAN_DURATION_SECONDS = 315360000; // 10年，与 GM 封号永久选项保持一致
export const MAX_BAN_REASON_LENGTH = 500;

export const ACCOUNT_BAN_DURATION_OPTIONS = [
    { label: '1小时', value: 3600 },
    { label: '12小时', value: 43200 },
    { label: '1天', value: 86400 },
    { label: '3天', value: 259200 },
    { label: '7天', value: 604800 },
    { label: '30天', value: 2592000 },
    { label: '永久', value: 0 },
] as const;

export interface BanTimingResult {
    isPermanent: boolean;
    isExpired: boolean;
    banUntilMs: number;
    remainingMs: number | null;
    remainingText: string;
    banUntilText: string;
}

export interface RoleBanSummary {
    is_banned: boolean;
    is_permanent: boolean;
    reason: string;
    ban_until: number;
    remaining_text: string;
    ban_until_text: string;
    message: string;
}

export function normalizeBanServerKey(server?: string | number | null): string {
    return String(server ?? '').trim().replace(/^game_/i, '');
}

export function normalizeBanReason(reason?: string | null): string {
    const text = String(reason ?? '').trim();
    if (!text) return '';
    return text.length > MAX_BAN_REASON_LENGTH ? text.slice(0, MAX_BAN_REASON_LENGTH) : text;
}

/**
 * 根据封禁秒数计算到期毫秒时间戳；0 表示永久封禁。
 * 兼容空值 / 0 / >= 10年(315360000s) 均视为永久。
 */
export function computeBanUntilMs(durationSeconds?: number | string | null, nowMs: number = Date.now()): number {
    if (durationSeconds === null || durationSeconds === undefined || durationSeconds === '') {
        return 0;
    }
    const sec = Number(durationSeconds);
    if (!Number.isFinite(sec) || sec <= 0 || sec >= PERMANENT_BAN_DURATION_SECONDS) {
        return 0;
    }
    return Math.round(nowMs + sec * 1000);
}

export function formatBanTimestamp(timestampMs: number): string {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '永久封禁';
    try {
        return new Intl.DateTimeFormat('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: 'Asia/Shanghai',
        }).format(new Date(timestampMs));
    } catch {
        return new Date(timestampMs).toISOString().replace('T', ' ').slice(0, 19);
    }
}

export function formatRemainingDurationMs(diffMs: number): string {
    if (!Number.isFinite(diffMs) || diffMs <= 0) return '已到期';
    const totalMinutes = Math.floor(diffMs / 60000);
    if (totalMinutes < 1) return '不足1分钟';
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) {
        if (hours > 0) return `${days}天${hours}小时`;
        if (minutes > 0) return `${days}天${minutes}分钟`;
        return `${days}天`;
    }
    if (hours > 0) {
        return minutes > 0 ? `${hours}小时${minutes}分钟` : `${hours}小时`;
    }
    return `${minutes}分钟`;
}

export function evaluateBanTiming(
    banUntilMs?: number | string | null,
    nowMs: number = Date.now()
): BanTimingResult {
    if (banUntilMs === null || banUntilMs === undefined || banUntilMs === '') {
        return {
            isPermanent: true,
            isExpired: false,
            banUntilMs: 0,
            remainingMs: null,
            remainingText: '永久封禁',
            banUntilText: '永久封禁',
        };
    }
    const parsed = Number(banUntilMs);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return {
            isPermanent: true,
            isExpired: false,
            banUntilMs: 0,
            remainingMs: null,
            remainingText: '永久封禁',
            banUntilText: '永久封禁',
        };
    }
    if (parsed <= nowMs) {
        return {
            isPermanent: false,
            isExpired: true,
            banUntilMs: parsed,
            remainingMs: 0,
            remainingText: '已到期',
            banUntilText: formatBanTimestamp(parsed),
        };
    }
    const diffMs = parsed - nowMs;
    return {
        isPermanent: false,
        isExpired: false,
        banUntilMs: parsed,
        remainingMs: diffMs,
        remainingText: formatRemainingDurationMs(diffMs),
        banUntilText: formatBanTimestamp(parsed),
    };
}

/**
 * 面向玩家的平台账号封禁提示文案（适用于 SDK 登录弹窗与网页登录提示）
 */
export function formatAccountBanMessage(
    reason?: string | null,
    banUntilMs?: number | string | null,
    nowMs: number = Date.now()
): string {
    const cleanReason = normalizeBanReason(reason);
    const timing = evaluateBanTiming(banUntilMs, nowMs);

    if (timing.isPermanent) {
        return cleanReason
            ? `您的账号已被永久封禁，封禁原因：${cleanReason}`
            : '您的账号已被永久封禁，如有疑问请联系客服';
    }
    if (timing.isExpired) {
        return '您的账号封禁已到期，请重新尝试登录';
    }
    return cleanReason
        ? `您的账号已被封禁，封禁原因：${cleanReason}，剩余时间：${timing.remainingText}`
        : `您的账号已被封禁，剩余时间：${timing.remainingText}`;
}

/**
 * 面向玩家的游戏角色 GM 封禁摘要（用于用户中心首页、个人资料、角色选择器等展示）
 */
export function formatRoleBanSummary(
    reason?: string | null,
    banUntilMs?: number | string | null,
    nowMs: number = Date.now()
): RoleBanSummary {
    const cleanReason = normalizeBanReason(reason);
    const timing = evaluateBanTiming(banUntilMs, nowMs);
    if (timing.isExpired) {
        return {
            is_banned: false,
            is_permanent: false,
            reason: cleanReason,
            ban_until: timing.banUntilMs,
            remaining_text: '已到期',
            ban_until_text: timing.banUntilText,
            message: '',
        };
    }
    const reasonPart = cleanReason ? `（原因：${cleanReason}）` : '';
    const message = timing.isPermanent
        ? `该角色已被永久封禁${reasonPart}`
        : `该角色已被封禁，剩余时间：${timing.remainingText}${reasonPart}`;

    return {
        is_banned: true,
        is_permanent: timing.isPermanent,
        reason: cleanReason,
        ban_until: timing.banUntilMs,
        remaining_text: timing.remainingText,
        ban_until_text: timing.banUntilText,
        message,
    };
}

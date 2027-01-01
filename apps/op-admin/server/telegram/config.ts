// Telegram Bot 配置
export interface TelegramBotConfig {
    botToken: string;
    enabled: boolean;
    apiRoot?: string; // 主 API 域名
    fallbackApiRoot?: string; // 备用加速域名
}

export const DEFAULT_TELEGRAM_API_ROOT = 'https://api.telegram.org';
export const DEFAULT_TELEGRAM_FALLBACK_API_ROOT = 'https://black-tooth-5408.3848885926.workers.dev';

// 基础配置（静态）
export const telegramConfig: TelegramBotConfig = {
    // Bot Token - 已配置
    botToken: process.env.TELEGRAM_BOT_TOKEN || '8927598263:AAG8-y_2H_Ij3uJnJEe611R6Huc095Tbi_E',
    
    // 是否启用机器人
    enabled: process.env.TELEGRAM_BOT_ENABLED !== 'false', // 默认启用
    
    // 主 API 域名：优先直连官方（实测比 Worker 更快更稳），失败时自动回退到备用加速域名
    apiRoot: (process.env.TELEGRAM_API_ROOT || DEFAULT_TELEGRAM_API_ROOT).trim().replace(/\/+$/, ''),
    fallbackApiRoot: (process.env.TELEGRAM_API_FALLBACK_ROOT || DEFAULT_TELEGRAM_FALLBACK_API_ROOT).trim().replace(/\/+$/, '')
};

/** 返回去重后的 Telegram API 域名候选列表（主域名优先，备用域名兜底） */
export function getTelegramApiRoots(cfg: Pick<TelegramBotConfig, 'apiRoot' | 'fallbackApiRoot'> = telegramConfig): string[] {
    const roots = [cfg.apiRoot, cfg.fallbackApiRoot, DEFAULT_TELEGRAM_API_ROOT]
        .map(v => String(v || '').trim().replace(/\/+$/, ''))
        .filter(Boolean);
    return Array.from(new Set(roots));
}

/**
 * 动态读取 Telegram 权限配置（支持热更新）
 * 从 server/config/telegram.json 读取
 */
interface TelegramAccessConfig {
    allowedUserIds: number[];
    allowedGroupIds: number[];
    adminBindings: Record<string, number>;
}

export async function getTelegramAccessConfig(): Promise<TelegramAccessConfig> {
    try {
        const fs = await import('fs');
        const path = await import('path');
        
        // 尝试多个可能的路径
        const possiblePaths = [
            // 开发环境路径
            path.join(process.cwd(), 'server/config/telegram.json'),
            // 生产环境路径
            path.join(process.cwd(), '../server/config/telegram.json'),
            path.join(process.cwd(), 'nuxt3/server/config/telegram.json'),
            '/data/nuxt3/server/config/telegram.json',
            '/data/config/telegram.json',
            path.join(process.cwd(), 'config/telegram.json')
        ];
        
        let configPath = '';
        for (const tryPath of possiblePaths) {
            if (tryPath && fs.existsSync(tryPath)) {
                configPath = tryPath;
                break;
            }
        }
        
        if (configPath) {
            const configContent = fs.readFileSync(configPath, 'utf-8');
            const config = JSON.parse(configContent);
            
            const bindings = config.adminBindings && typeof config.adminBindings === 'object'
                ? Object.entries(config.adminBindings)
                : [];
            return {
                allowedUserIds: Array.isArray(config.allowedUserIds) ? config.allowedUserIds : [],
                allowedGroupIds: Array.isArray(config.allowedGroupIds) ? config.allowedGroupIds : [],
                adminBindings: Object.fromEntries(bindings.filter(
                    (entry): entry is [string, number] => /^\d+$/.test(entry[0])
                        && typeof entry[1] === 'number' && Number.isSafeInteger(entry[1]) && entry[1] > 0
                ))
            };
        } else {
            console.warn('[Telegram] 未找到 telegram.json 配置文件，权限控制已禁用');
            return { allowedUserIds: [], allowedGroupIds: [], adminBindings: {} };
        }
    } catch (error) {
        console.error('[Telegram] 读取权限配置失败:', error);
        return { allowedUserIds: [], allowedGroupIds: [], adminBindings: {} };
    }
}


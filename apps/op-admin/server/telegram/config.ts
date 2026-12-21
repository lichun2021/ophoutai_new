// Telegram Bot 配置
export interface TelegramBotConfig {
    botToken: string;
    enabled: boolean;
    apiRoot?: string; // API 域名
}

const configuredBotToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();

// 基础配置（仅从环境变量读取 Token，禁止硬编码避免与其他环境冲突）
export const telegramConfig: TelegramBotConfig = {
    botToken: configuredBotToken,
    enabled: process.env.TELEGRAM_BOT_ENABLED !== 'false' && Boolean(configuredBotToken),
    apiRoot: (process.env.TELEGRAM_API_ROOT || 'https://black-tooth-5408.3848885926.workers.dev').trim()
};

/**
 * 动态读取 Telegram 权限配置（支持热更新）
 * 从 server/config/telegram.json 或 /data/config/telegram.json 读取
 */
export interface TelegramAccessConfig {
    allowedUserIds: number[];
    allowedGroupIds: number[];
    adminBindings: Record<string, number>;
}

export async function getTelegramAccessConfig(): Promise<TelegramAccessConfig> {
    try {
        const fs = await import('fs');
        const path = await import('path');

        const possiblePaths = [
            process.env.TELEGRAM_CONFIG_PATH || '',
            path.join(process.cwd(), 'server/config/telegram.json'),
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

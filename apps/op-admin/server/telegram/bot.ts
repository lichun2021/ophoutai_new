import { Bot, Context, InlineKeyboard } from 'grammy';
import { telegramConfig, getTelegramAccessConfig, getTelegramApiRoots } from './config';
import * as TelegramService from './service';
import { registerOperations } from './operations';

// 创建 Bot 实例与生命周期状态
let bot: Bot | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let stopping = false;

const STARTUP_GET_ME_TIMEOUT_MS = 15000;
const STALE_MESSAGE_MAX_AGE_SECONDS = 120;
const RETRY_BACKOFF_MS = [5000, 15000, 30000];

// 过滤超期积压消息（仅检查普通 message 的发送时间，不影响旧菜单消息上的按钮回调）
const dropStaleMessages = async (ctx: Context, next: () => Promise<void>) => {
    const msgDate = ctx.message?.date;
    if (typeof msgDate === 'number') {
        const ageSec = Math.floor(Date.now() / 1000) - msgDate;
        if (ageSec > STALE_MESSAGE_MAX_AGE_SECONDS) {
            return;
        }
    }
    await next();
};

// 权限验证中间件（动态读取配置，支持热更新）
const checkAccess = async (ctx: Context, next: () => Promise<void>) => {
    // /myid 命令不受权限限制，任何人都可以查看
    const messageText = ctx.message?.text || '';
    if (messageText.startsWith('/myid')) {
        await next();
        return;
    }
    
    const userId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    
    // 动态读取权限配置
    const accessConfig = await getTelegramAccessConfig();
    
    // 如果没有配置任何限制，则所有人都可以使用
    const hasUserLimit = accessConfig.allowedUserIds && accessConfig.allowedUserIds.length > 0;
    const hasGroupLimit = accessConfig.allowedGroupIds && accessConfig.allowedGroupIds.length > 0;
    
    if (!hasUserLimit && !hasGroupLimit) {
        // 没有任何限制，直接放行
        await next();
        return;
    }
    
    // 检查用户权限
    const userAllowed = !hasUserLimit || (userId && accessConfig.allowedUserIds.includes(userId));
    
    // 检查群组权限（仅当在群组中时）
    const isInGroup = chatId && chatId < 0;
    const groupAllowed = !hasGroupLimit || (isInGroup && accessConfig.allowedGroupIds.includes(chatId));
    
    // OR 逻辑：满足用户权限 OR 群组权限任一即可
    if (userAllowed || groupAllowed) {
        await next();
        return;
    }
    
    // 都不满足，拒绝访问
    await ctx.reply('你没有权限使用此机器人\n\n发送 /myid 查看你的ID，联系管理员添加权限。');
};

// ==================== 工具函数 ====================

// 格式化数字（添加千位分隔符）
const formatNumber = (num: number | string | null | undefined): string => {
    const n = Number(num) || 0;
    return n.toLocaleString('zh-CN');
};

// 格式化金额
const formatAmount = (amount: number | string | null | undefined): string => {
    const amt = Number(amount) || 0;
    return `¥${amt.toFixed(2)}`;
};

const mainMenuKeyboard = () => new InlineKeyboard()
    .text('今日统计', 'action_stats')
    .text('充值数据', 'action_recharge').row()
    .text('在线人数', 'action_online')
    .text('查询订单', 'action_order_prompt').row()
    .text('渠道结算', 'ops:settlement')
    .text('查玩家 / 发平台币', 'ops:grant');

async function showMenu(ctx: Context) {
    await ctx.reply('请选择功能：', { reply_markup: mainMenuKeyboard() });
}

// ==================== 初始化机器人 ====================

export const initBot = (apiRootOverride?: string) => {
    if (!telegramConfig.enabled) {
        console.log('Telegram Bot 已禁用');
        return null;
    }

    const effectiveApiRoot = (apiRootOverride || telegramConfig.apiRoot || 'https://api.telegram.org').replace(/\/+$/, '');
    const botOptions: any = {
        client: {
            apiRoot: effectiveApiRoot,
            timeoutSeconds: 60
        }
    };

    if (effectiveApiRoot !== 'https://api.telegram.org') {
        console.log('使用加速域名:', effectiveApiRoot);
    }

    bot = new Bot(telegramConfig.botToken, botOptions);
    
    // 先跳过重启前积压超过 2 分钟的旧文本消息，再做权限校验
    bot.use(dropStaleMessages);
    bot.use(checkAccess);
    const clearConversation = registerOperations(bot, showMenu);
    
    // ==================== 命令处理器 ====================
    
    // /start - 欢迎消息
    bot.command('start', async (ctx) => {
        clearConversation(ctx);
        const welcomeMessage = `欢迎使用运营管理机器人！

可用命令：
/help - 显示帮助信息
/stats - 查看今日数据统计
/recharge - 查看今日充值数据
/online - 查看在线人数
/order - 查询订单状态
/settlement - 查看渠道结算
/grant - 查询玩家并发放平台币
/menu - 显示快捷菜单
/myid - 查看当前ID（用于配置白名单）

提示：你也可以使用快捷菜单按钮来快速访问功能。`;
        
        await ctx.reply(welcomeMessage, { reply_markup: mainMenuKeyboard() });
    });
    
    // /help - 帮助信息
    bot.command('help', async (ctx) => {
        const helpMessage = `命令说明：

/start - 显示欢迎消息
/help - 显示此帮助信息
/menu - 显示快捷菜单
/stats - 今日综合数据统计
/recharge - 今日充值详细数据
/online - 查看在线人数
/order <订单号> - 查询订单状态
/settlement - 渠道结算汇总和全部明细
/grant - 按账号查询玩家 ID，确认后发放平台币
/cancel - 取消本次输入并返回主菜单
/myid - 查看当前用户ID和群组ID

使用示例：
/order zfb_1234567890
/order wx_9876543210

配置白名单：
使用 /myid 命令获取ID，然后编辑 server/config/telegram.json 文件添加授权。`;
        
        await ctx.reply(helpMessage);
    });
    
    // /menu - 显示快捷菜单
    bot.command('menu', async (ctx) => {
        clearConversation(ctx);
        await showMenu(ctx);
    });
    
    // /stats - 今日综合统计
    const showStats = async (ctx: Context) => {
        try {
            await ctx.reply('正在查询数据，请稍候...');
            
            // 调用服务层获取数据
            const stats = await TelegramService.getTodayStats();
            
            const rechargeData = stats.recharge;
            const loginData = stats.login;
            const onlineData = stats.online;
            
            const successRate = rechargeData.total_orders > 0 
                ? ((rechargeData.success_orders / rechargeData.total_orders) * 100).toFixed(1)
                : '0.0';
            
            const message = `【今日数据统计】${stats.dateStr}

【充值数据】
充值金额：${formatAmount(rechargeData.success_amount || 0)}
成功订单：${formatNumber(rechargeData.success_orders || 0)} 笔
总订单数：${formatNumber(rechargeData.total_orders || 0)} 笔
成功率：${successRate}%
充值用户：${formatNumber(rechargeData.unique_users || 0)} 人

【用户数据】
今日登录：${formatNumber(loginData.total_logins || 0)} 次
登录用户：${formatNumber(loginData.unique_users || 0)} 人
当前在线：${formatNumber(onlineData.online_users || 0)} 人

更新时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`;
            
            await ctx.reply(message);
            
        } catch (error) {
            console.error('查询统计数据失败:', error);
            await ctx.reply('查询失败，请稍后重试');
        }
    };
    bot.command('stats', showStats);

    // /recharge - 今日充值数据
    const showRecharge = async (ctx: Context) => {
        const startAt = Date.now();
        try {
            await ctx.reply('正在查询充值数据，请稍候...');
            
            // 调用服务层获取数据
            const details = await TelegramService.getTodayRechargeDetails();
            
            // 成功率（仅基于现金订单）
            const successRate = details.todayCashTotalCount > 0 
                ? ((details.todaySuccessCount / details.todayCashTotalCount) * 100).toFixed(1)
                : '0.0';
            
            let message = `【今日充值数据】${details.dateStr}\n\n`;
            
            // 总体统计（与后台卡片一致）
            message += `【总体统计】\n`;
            message += `成功金额：${formatAmount(Number(details.todaySuccessAmount))}\n`;
            message += `成功订单：${formatNumber(details.todaySuccessCount)} 笔\n`;
            message += `现金订单：${formatNumber(details.todayCashTotalCount)} 笔\n`;
            message += `平台币订单：${formatNumber(details.todayPtbTotalCount)} 笔\n`;
            message += `成功率：${successRate}%\n\n`;
            
            // 按支付方式
            if (details.byPaymentWay.length > 0) {
                message += '【按支付方式】\n';
                for (const row of details.byPaymentWay) {
                    const paymentWayName = row.payment_way === 'zfb' ? '支付宝' 
                        : row.payment_way === 'wx' ? '微信' 
                        : row.payment_way === 'kf' ? '客服'
                        : row.payment_way || '未知';
                    
                    message += `${paymentWayName}：${formatAmount(row.success_amount || 0)} (${row.success_count || 0}笔)\n`;
                }
                message += '\n';
            }
            
            // 按渠道 TOP5
            if (details.byChannel.length > 0) {
                message += '【TOP5 渠道】\n';
                for (const row of details.byChannel) {
                    message += `${row.channel_code || '未知'}：${formatAmount(row.success_amount || 0)} (${row.success_count || 0}笔)\n`;
                }
                message += '\n';
            }
            
            message += `更新时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`;
            
            await ctx.reply(message);
            console.log(`[Telegram] /recharge 完成，耗时 ${Date.now() - startAt}ms`);
            
        } catch (error) {
            console.error('查询充值数据失败:', error);
            await ctx.reply('查询失败，请稍后重试');
        }
    };
    bot.command('recharge', showRecharge);

    // /online - 在线人数
    const showOnline = async (ctx: Context) => {
        try {
            await ctx.reply('正在查询游戏服在线数据...');
            
            // 调用服务层获取数据
            const stats = await TelegramService.getOnlineStats();
            
            if (stats.error) {
                await ctx.reply(`警告: ${stats.error}`);
                return;
            }
            
            let message = `【游戏服在线统计】\n\n`;
            message += `总在线人数：${formatNumber(stats.totalOnline)} 人\n`;
            message += `总注册人数：${formatNumber(stats.totalRegister)} 人\n\n`;
            
            // 显示每个服务器的在线数据
            if (stats.servers && stats.servers.length > 0) {
                message += `【各服务器详情】\n`;
                stats.servers.forEach((server: any) => {
                    if (server.error) {
                        message += `${server.name}: 查询失败\n`;
                    } else {
                        message += `${server.name}: ${formatNumber(server.online)} 人`;
                        if (server.onlineAndroid || server.onlineIOS) {
                            message += ` (安卓: ${server.onlineAndroid}, iOS: ${server.onlineIOS})`;
                        }
                        message += `\n`;
                    }
                });
            }
            
            message += `\n更新时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`;
            
            await ctx.reply(message);
            
        } catch (error) {
            console.error('查询在线人数失败:', error);
            await ctx.reply('查询失败，请稍后重试');
        }
    };
    bot.command('online', showOnline);

    // /order - 查询订单
    bot.command('order', async (ctx) => {
        const orderId = ctx.match?.toString().trim();
        
        if (!orderId) {
            await ctx.reply('请提供订单号，例如：/order zfb_1234567890');
            return;
        }
        
        try {
            await ctx.reply('正在查询订单...');
            
            // 调用服务层获取数据（使用 PaymentModel）
            const order = await TelegramService.getOrderDetail(orderId);
            
            if (!order) {
                await ctx.reply(`未找到订单：${orderId}`);
                return;
            }
            
            const statusMap: { [key: number]: string } = {
                0: '未支付',
                1: '处理中',
                2: '已完成',
                3: '已取消',
                4: '失败',
                5: '退款中',
                6: '已退款'
            };
            
            const paymentWayMap: { [key: string]: string } = {
                'zfb': '支付宝',
                'wx': '微信',
                'ptb': '平台币',
                'kf': '客服'
            };
            
            const message = `【订单详情】

订单号：${order.transaction_id}
${order.mch_order_id ? `三方单号：${order.mch_order_id}\n` : ''}
用户ID：${order.wuid || order.user_id}
金额：${formatAmount(order.amount || 0)}
支付方式：${paymentWayMap[order.payment_way || ''] || order.payment_way}
商品：${order.product_name}
渠道：${order.channel_code}

状态：${statusMap[order.payment_status || 0] || '未知'}
${order.msg ? `备注：${order.msg}\n` : ''}
创建时间：${order.created_at}
${order.notify_at ? `通知时间：${order.notify_at}\n` : ''}
${order.callback_at ? `回调时间：${order.callback_at}\n` : ''}`;
            
            await ctx.reply(message);
            
        } catch (error) {
            console.error('查询订单失败:', error);
            await ctx.reply('查询失败，请稍后重试');
        }
    });
    
    // /myid - 查看当前用户ID和群组ID（用于配置白名单）
    bot.command('myid', async (ctx) => {
        const userId = ctx.from?.id;
        const chatId = ctx.chat?.id;
        const chatType = ctx.chat?.type; // 'private', 'group', 'supergroup', 'channel'
        
        // 读取当前的权限配置
        const accessConfig = await getTelegramAccessConfig();
        
        let message = '【当前会话信息】\n\n';
        
        // 用户信息
        if (userId) {
            const isUserAllowed = accessConfig.allowedUserIds.length === 0 || 
                                  accessConfig.allowedUserIds.includes(userId);
            message += `用户ID: ${userId}\n`;
            message += `用户状态: ${isUserAllowed ? '已授权 ✓' : '未授权 ✗'}\n\n`;
        }
        
        // 群组信息
        if (chatId) {
            if (chatType === 'private') {
                message += `会话类型: 私聊\n`;
            } else {
                const isGroupAllowed = accessConfig.allowedGroupIds.length === 0 || 
                                       accessConfig.allowedGroupIds.includes(chatId);
                message += `会话类型: ${chatType === 'group' ? '群组' : chatType === 'supergroup' ? '超级群组' : '频道'}\n`;
                message += `群组ID: ${chatId}\n`;
                message += `群组状态: ${isGroupAllowed ? '已授权 ✓' : '未授权 ✗'}\n\n`;
            }
        }
        

        
        await ctx.reply(message);
    });
    
    // ==================== 回调查询处理器 ====================
    
    // 处理快捷菜单按钮回调
    bot.on('callback_query:data', async (ctx) => {
        const data = ctx.callbackQuery.data;
        
        // 尝试回答回调查询，忽略过期错误
        try {
            await ctx.answerCallbackQuery();
        } catch (error: any) {
            // 忽略 "query is too old" 错误
            if (!error.message?.includes('too old') && !error.message?.includes('query ID is invalid')) {
                console.error('answerCallbackQuery 失败:', error.message);
            }
        }
        
        switch (data) {
            case 'action_stats':
                await showStats(ctx);
                break;
            case 'action_recharge':
                await showRecharge(ctx);
                break;
            case 'action_online':
                await showOnline(ctx);
                break;
                
            case 'action_order_prompt':
                await ctx.reply('请输入订单号，格式：/order <订单号>');
                break;
        }
    });
    
    // ==================== 错误处理 ====================
    
    bot.catch((err) => {
        const ctx = err.ctx;
        const e = err.error;
        
        // 忽略一些常见的、不重要的错误
        const errorMessage = e instanceof Error ? e.message : String(e);
        if (errorMessage.includes('too old') || errorMessage.includes('query ID is invalid')) {
            return; // 静默忽略过期的回调查询
        }
        
        console.error(`Bot 错误 [update ${ctx.update.update_id}]:`, errorMessage);
    });
    
    return bot;
};

const scheduleRestart = (attempt: number) => {
    if (stopping || !telegramConfig.enabled) return;
    if (retryTimer) clearTimeout(retryTimer);
    const delayMs = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
    console.warn(`[Telegram Bot] ${Math.round(delayMs / 1000)}秒后重试启动 (第 ${attempt + 1} 次)...`);
    retryTimer = setTimeout(() => {
        retryTimer = null;
        startBot(attempt + 1).catch(err => {
            console.error('[Telegram Bot] 重试启动异常:', err);
        });
    }, delayMs);
    retryTimer.unref?.();
};

// 启动机器人（按主域名 -> 备用加速域名顺序连接，带超时与自动重连）
export const startBot = async (attempt = 0) => {
    if (!telegramConfig.enabled) {
        console.log('Telegram Bot 已禁用（在配置中设置 enabled: true 启用）');
        return;
    }

    stopping = false;
    if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }

    // 如果已有运行中的实例，先停止
    if (bot) {
        console.log('检测到已有 Bot 实例，先停止...');
        await stopBot();
        stopping = false;
        // 等待一下确保旧实例完全停止
        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    const apiRoots = getTelegramApiRoots();
    let connectedBot: Bot | null = null;
    let connectedRoot = '';

    for (const apiRoot of apiRoots) {
        const candidate = initBot(apiRoot);
        if (!candidate) return;

        const t0 = Date.now();
        try {
            console.log(`Telegram Bot 正在启动 (${apiRoot})...`);
            const me = await candidate.api.getMe(AbortSignal.timeout(STARTUP_GET_ME_TIMEOUT_MS));
            console.log(`Bot 已连接: @${me.username} (${apiRoot}, ${Date.now() - t0}ms)`);
            connectedBot = candidate;
            connectedRoot = apiRoot;
            break;
        } catch (err: any) {
            console.error(`[Telegram Bot] 连接 ${apiRoot} 失败 (${Date.now() - t0}ms):`, err?.message || err);
            bot = null;
        }
    }

    if (!connectedBot) {
        console.error('Bot 启动失败: 所有 API 域名均不可用');
        scheduleRestart(attempt);
        return;
    }

    // 设置命令列表（非关键步骤，超时或失败不阻塞长轮询启动）
    try {
        await connectedBot.api.setMyCommands([
            { command: 'start', description: '开始使用' },
            { command: 'help', description: '帮助信息' },
            { command: 'menu', description: '快捷菜单' },
            { command: 'stats', description: '今日统计' },
            { command: 'recharge', description: '充值数据' },
            { command: 'online', description: '在线人数' },
            { command: 'order', description: '查询订单' },
            { command: 'settlement', description: '渠道结算数据' },
            { command: 'grant', description: '查询玩家并发放平台币' },
            { command: 'cancel', description: '取消并返回主菜单' },
            { command: 'myid', description: '查看当前ID（配置白名单）' }
        ], undefined, AbortSignal.timeout(10000));
    } catch (cmdErr: any) {
        console.warn(`[Telegram Bot] setMyCommands 跳过 (${connectedRoot}):`, cmdErr?.message || cmdErr);
    }

    // 启动长轮询：不丢弃重启期间收到的消息（由 dropStaleMessages 过滤超过2分钟的旧消息）
    connectedBot.start({
        drop_pending_updates: false,
        onStart: () => {
            console.log(`Telegram Bot 运行中，等待消息... (${connectedRoot})`);
        }
    }).catch((pollErr: any) => {
        if (stopping) return;
        console.error(`[Telegram Bot] 长轮询异常中止 (${connectedRoot}):`, pollErr?.message || pollErr);
        if (bot === connectedBot) bot = null;
        scheduleRestart(attempt);
    });
};

// 停止机器人
export const stopBot = async () => {
    stopping = true;
    if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
    if (!bot) return;
    const current = bot;
    bot = null;
    console.log('正在停止 Telegram Bot...');
    await current.stop();
};

export { bot };


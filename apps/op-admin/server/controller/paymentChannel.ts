import { H3Event, readBody, createError } from 'h3';
import { getSystemParam, getSystemConfig } from '../utils/systemConfig';
import { sql } from '../db';
import * as PaymentModel from '../model/payment';
import { executePaymentByChannelId, gatewayParamSets } from '../utils/paymentGateways';

// 获取所有支付渠道配置
export const getAllPaymentChannels = async (evt: H3Event) => {
    try {
        // 从 paymentGateways.ts 导入配置
        const { gatewayParamSets } = await import('../utils/paymentGateways');
        
        // 获取当前默认使用的渠道
        const currentChannel = await getSystemParam('payment', '1');
        
        // 转换为数组格式，方便前端使用
        const channels = Object.entries(gatewayParamSets).map(([id, config]) => ({
            id,
            name: (config as any).name ||  `渠道${id}`, // 优先显示备注/名称
            provider: config.providerKey,
            supportQuery: config.supportQuery || false,
            isOpen: config.isOpen !== false,  // 默认为启用
            isDefault: id === currentChannel,
            credentials: {
                baseUrl: config.credentials.baseUrl,
                pid: config.credentials.pid,
                // 不返回敏感信息（密钥）
                hasMd5Key: !!config.credentials.md5Key,
                hasRsaKey: !!config.credentials.rsaPrivateKey,
                merchantId: config.credentials.merchantId || null,
                mchId: config.credentials.mchId || null,
                defaultMethod: config.credentials.defaultMethod || null
            }
        }));
        
        return {
            code: 200,
            data: {
                channels,
                currentChannel,
                totalChannels: channels.length
            },
            message: '获取成功'
        };
    } catch (error: any) {
        console.error('获取支付渠道失败:', error);
        throw error;
    }
};

// 切换默认支付渠道
export const switchPaymentChannel = async (evt: H3Event) => {
    try {
        const body = await readBody(evt);
        const channelId = String(body?.channel_id ?? '').trim();

        if (!channelId) {
            throw createError({
                statusCode: 400,
                message: '缺少渠道ID'
            });
        }

        // 验证渠道是否存在及是否启用
        const targetChannel = gatewayParamSets[channelId];
        if (!targetChannel) {
            throw createError({
                statusCode: 404,
                message: '渠道不存在'
            });
        }
        if (targetChannel.isOpen === false) {
            throw createError({
                statusCode: 400,
                message: '渠道已关闭，无法切换'
            });
        }

        // 更新系统参数：若 SystemParams 尚未存在 payment 行则自动插入，避免静默更新 0 行导致回退默认渠道 1
        const existing = await sql({
            query: 'SELECT id FROM SystemParams WHERE `key` = ? LIMIT 1',
            values: ['payment']
        }) as any[];
        if (existing.length > 0) {
            await sql({
                query: 'UPDATE SystemParams SET content = ? WHERE `key` = ?',
                values: [channelId, 'payment']
            });
        } else {
            await sql({
                query: 'INSERT INTO SystemParams (`key`, content) VALUES (?, ?)',
                values: ['payment', channelId]
            });
        }

        return {
            code: 200,
            data: { channel_id: channelId },
            message: `已切换到渠道 ${channelId}`
        };
    } catch (error: any) {
        console.error('切换支付渠道失败:', error);
        throw error;
    }
};

// 获取支付渠道统计信息
export const getPaymentChannelStats = async (evt: H3Event) => {
    try {
        // 统计各渠道的订单数量和金额（最近30天）
        const stats: any = await sql({
            query: `
                SELECT 
                    payment_way,
                    COUNT(*) as order_count,
                    SUM(CASE WHEN payment_status = 3 THEN 1 ELSE 0 END) as success_count,
                    SUM(CASE WHEN payment_status = 3 THEN amount ELSE 0 END) as success_amount,
                    SUM(amount) as total_amount
                FROM Payment
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                GROUP BY payment_way
            `
        });
        
        return {
            code: 200,
            data: stats,
            message: '获取成功'
        };
    } catch (error: any) {
        console.error('获取统计信息失败:', error);
        throw error;
    }
};

function normalizeClientIp(rawIp: string | string[] | undefined): string {
    const raw = Array.isArray(rawIp) ? rawIp[0] : rawIp;
    const ip = String(raw || '').split(',')[0].trim();
    if (!ip) return '127.0.0.1';
    if (ip.startsWith('::ffff:')) return ip.slice(7);
    if (ip === '::1') return '127.0.0.1';
    return ip;
}

function getClientIp(evt: H3Event): string {
    const headers = evt.node.req.headers;
    const xff = headers['x-forwarded-for'];
    if ((typeof xff === 'string' && xff.trim().length > 0) || (Array.isArray(xff) && xff.length > 0)) {
        return normalizeClientIp(xff);
    }
    const xReal = headers['x-real-ip'];
    if ((typeof xReal === 'string' && xReal.trim().length > 0) || (Array.isArray(xReal) && xReal.length > 0)) {
        return normalizeClientIp(xReal);
    }
    return normalizeClientIp(evt.node.req.socket?.remoteAddress || '127.0.0.1');
}

function formatUpstreamErrorMessage(error: any, channelId?: string): string {
    const baseMsg = String(error?.data?.message || error?.message || '创建订单失败').trim();
    const causeMsg = String(error?.cause?.message || error?.cause?.code || '').trim();
    const prefix = channelId && !baseMsg.includes(`渠道${channelId}`) && (error?.statusCode === undefined || error?.statusCode >= 500)
        ? `渠道${channelId}请求失败: `
        : '';
    if (causeMsg && !baseMsg.includes(causeMsg)) {
        return `${prefix}${baseMsg} (${causeMsg})`;
    }
    return `${prefix}${baseMsg || '创建订单失败'}`;
}

function truncateOrderErrorMsg(msg: string, maxLen = 250): string {
    const text = String(msg || '').trim();
    return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function buildCashierNotifyUrl(notifyBaseRaw: string): string {
    const trimmed = String(notifyBaseRaw || '').trim().replace(/\/+$/, '');
    if (trimmed.endsWith('/api/payment/cashier-notify')) {
        return trimmed;
    }
    return `${trimmed}/api/payment/cashier-notify`;
}

const PAYMENT_WAY_LABEL: Record<string, string> = {
    alipay: '支付宝',
    wxpay: '微信',
    bank: '银联'
};

export const createPlatformCoinOrder = async (evt: H3Event) => {
    let transactionId: string | null = null;
    let resolvedChannelId: string | undefined;
    try {
        const body = await readBody(evt);
        const channelIdRaw = body?.channel_id ?? body?.channelId;
        const userIdRaw = body?.user_id ?? body?.userId;
        const amountRaw = body?.amount;
        const payTypeRaw = (body?.pay_type ?? body?.payType ?? 'alipay').toString().toLowerCase();

        if (!channelIdRaw) {
            throw createError({ statusCode: 400, message: '缺少渠道ID' });
        }
        if (userIdRaw === undefined || userIdRaw === null || userIdRaw === '') {
            throw createError({ statusCode: 400, message: '缺少用户ID' });
        }
        if (amountRaw === undefined || amountRaw === null || amountRaw === '') {
            throw createError({ statusCode: 400, message: '缺少充值金额' });
        }

        const channelId = String(channelIdRaw).trim();
        resolvedChannelId = channelId;
        const amountNum = Number(amountRaw);
        const userId = Number(userIdRaw);

        if (!Number.isInteger(userId) || userId <= 0) {
            throw createError({ statusCode: 400, message: '用户ID必须为正整数' });
        }
        if (!Number.isFinite(amountNum) || amountNum <= 0) {
            throw createError({ statusCode: 400, message: '充值金额必须大于0' });
        }

        const channelConfig = gatewayParamSets[channelId];
        if (!channelConfig) {
            throw createError({ statusCode: 404, message: '渠道不存在' });
        }
        if (channelConfig.isOpen === false) {
            throw createError({ statusCode: 400, message: `渠道${channelId}已关闭，无法创建订单` });
        }

        const channelName = (channelConfig as any).name || `渠道${channelId}`;
        const payType = ['alipay', 'wxpay', 'bank'].includes(payTypeRaw) ? payTypeRaw : 'alipay';
        const paymentWay = PAYMENT_WAY_LABEL[payType] || payType;

        const userRows = await sql({
            query: 'SELECT id, username, channel_code, game_code FROM Users WHERE id = ? LIMIT 1',
            values: [userId]
        }) as Array<{ id: number; username: string; channel_code?: string; game_code?: string }>;

        if (userRows.length === 0) {
            throw createError({ statusCode: 404, message: '用户不存在' });
        }

        const user = userRows[0];
        const amountFixed = Number(amountNum.toFixed(2));
        const randomSuffix = Math.random().toString(36).slice(2, 8);
        const prefix = payType === 'wxpay' ? 'wx' : payType === 'bank' ? 'yl' : 'zfb';
        transactionId = `${prefix}_manual_${channelId}_${Date.now()}_${randomSuffix}`;
        const mchOrderId = transactionId;
        const clientIp = getClientIp(evt);

        await PaymentModel.insert({
            user_id: user.id,
            sub_user_id: null,
            role_id: '',
            transaction_id: transactionId,
            wuid: '',
            payment_way: paymentWay,
            payment_id: parseInt(channelId, 10) || 0,
            world_id: 1,
            product_name: '平台币充值',
            product_des: `管理员通过渠道${channelId}(${channelName})手动创建的平台币充值`,
            ip: clientIp,
            amount: amountFixed,
            mch_order_id: mchOrderId,
            msg: 'MANUAL_CHANNEL_PLATFORM_COIN',
            server_url: 'cashier://manual-platform-coin',
            device: 'admin',
            channel_code: user.channel_code || '',
            game_code: user.game_code || '',
            payment_status: 0
        });

        const systemConfig = await getSystemConfig();
        const notifyBase = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
        // 平台币手动充值必须回调收银台回调地址，才能触发平台币到账逻辑
        const notifyUrl = buildCashierNotifyUrl(notifyBase);
        const returnBase = (systemConfig.pay_suc_url || `${notifyBase}/user/payment-success`).trim();
        const returnUrl = `${returnBase}${returnBase.includes('?') ? '&' : '?'}transaction_id=${transactionId}`;

        console.log('[Manual Platform Coin] 开始创建订单:', {
            channelId,
            channelName,
            provider: channelConfig.providerKey,
            userId: user.id,
            amount: amountFixed.toFixed(2),
            payType,
            transactionId,
            notifyUrl,
            clientIp
        });

        const thirdPartyResult = await executePaymentByChannelId(channelId, {
            type: payType,
            out_trade_no: mchOrderId,
            name: '平台币充值',
            money: amountFixed.toFixed(2),
            notify_url: notifyUrl,
            return_url: returnUrl,
            clientip: clientIp,
            device: 'pc',
            param: transactionId
        });

        if (thirdPartyResult.code === 1) {
            await PaymentModel.updateOrderStatus(transactionId, 1);
            if (thirdPartyResult.trade_no) {
                await PaymentModel.updateByTransactionId(transactionId, { mch_order_id: thirdPartyResult.trade_no });
            }

            const qrBase = systemConfig.qrcode_url || `${process.env.BASE_URL || 'http://localhost:3000'}/user/qrcode`;
            const qrPage = thirdPartyResult.qrcode
                ? `${qrBase}?transaction_id=${transactionId}&qrcode=${encodeURIComponent(thirdPartyResult.qrcode)}`
                : null;

            return {
                code: 200,
                message: '订单创建成功',
                data: {
                    channel_id: channelId,
                    channel_name: channelName,
                    transaction_id: transactionId,
                    mch_order_id: thirdPartyResult.trade_no || mchOrderId,
                    pay_url: thirdPartyResult.payurl || thirdPartyResult.urlscheme || null,
                    qrcode: thirdPartyResult.qrcode || null,
                    qr_page: qrPage,
                    html: thirdPartyResult.html || null
                }
            };
        }

        console.error('[Manual Platform Coin] 第三方返回失败:', thirdPartyResult);
        const gatewayErrorMsg = thirdPartyResult.msg || JSON.stringify(thirdPartyResult);
        await PaymentModel.updateOrderStatus(transactionId, 2);
        await PaymentModel.updateOrderErrorMsg(transactionId, truncateOrderErrorMsg(gatewayErrorMsg));
        throw createError({ statusCode: 502, message: thirdPartyResult.msg || '第三方返回失败', data: thirdPartyResult });
    } catch (error: any) {
        const errorMessage = formatUpstreamErrorMessage(error, resolvedChannelId);
        if (transactionId) {
            try {
                await PaymentModel.updateOrderStatus(transactionId, 2);
                await PaymentModel.updateOrderErrorMsg(transactionId, truncateOrderErrorMsg(errorMessage));
            } catch (updateError) {
                console.error('更新手动订单状态失败:', updateError);
            }
        }
        console.error('创建平台币手动订单失败:', error);
        throw createError({
            statusCode: error?.statusCode || 500,
            message: errorMessage
        });
    }
};


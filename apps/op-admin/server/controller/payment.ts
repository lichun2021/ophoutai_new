import { checkPaymentFields, identifier } from '@quantum/shared/server/utils/inputTypes';
import { GameServerTargetError } from '../utils/gameServerTargets';
import { activatePaidCard } from '@quantum/shared/server/utils/cardEntitlements';
import { getCardProduct } from '@quantum/shared/server/utils/cardProduct';
import * as PaymentModel from '../model/payment';
import * as ExternalGiftPackageModel from '../model/externalGiftPackage';
import { H3Event, setResponseStatus, getQuery } from 'h3';
import * as crypto from 'crypto';
import { Payment } from '../model/payment';
import { PaymentSetting } from '../model/paymentSettings';
import * as paymentsetting from '../model/paymentSettings';
import * as AdminModel from '../model/admin';
import * as UserModel from '../model/user';
import { pool, sql } from '../db';
import { updateTransactionHasPay, getRedisCluster } from '../utils/redis-cluster';
import { getSystemConfig, getThirdPartyPaymentConfig, getSystemParam } from '../utils/systemConfig';
import { getByWorldId } from '../model/gameServers';
import * as GameCharactersModel from '../model/gameCharacters';
import { gatewayMinorUnitsToYuan, giftPaymentMatches, getGiftPaymentAmountMinor, toPaymentMinorUnits } from '@quantum/shared/server/utils/giftPaymentAmount';
import { findPaymentNotificationOrder } from '@quantum/shared/server/utils/giftPaymentProxy';
import { isWeeklyLimitedCategory } from '@quantum/shared/server/utils/weeklyGiftLimit';

function normalizePaymentNotification(rawBody: Record<string, any>) {
    const body = { ...rawBody };
    if (body.state !== undefined && body.outTradeNo !== undefined) {
        body.trade_status = Number(body.state) === 1 ? 'TRADE_SUCCESS' : 'TRADE_FAILED';
        body.trade_no = body.extParam || body.outTradeNo;
        body.out_trade_no = body.tradeNo;
        body.money = gatewayMinorUnitsToYuan(body.amount);
    }
    return body;
}

function validateGiftNotificationIdentifiers(order: Payment, rawBody: Record<string, any>) {
    const merchantIds = ['extParam', 'outTradeNo', 'out_trade_no']
        .map(key => rawBody[key]).filter(value => value !== undefined && value !== null && value !== '').map(String);
    const tradeIds = ['tradeNo', 'trade_no']
        .map(key => rawBody[key]).filter(value => value !== undefined && value !== null && value !== '').map(String);
    const storedTradeNo = String(order.mch_order_id || '');
    const knownTradeNo = storedTradeNo && storedTradeNo !== order.transaction_id;
    if (merchantIds.some(id => id !== order.transaction_id)
        || (knownTradeNo && tradeIds.some(id => id !== storedTradeNo))
        || tradeIds.some(id => id !== tradeIds[0])
        || (!merchantIds.length && !(knownTradeNo && tradeIds.length))) {
        throw new Error('支付通知订单号与礼包订单不一致，需人工核对');
    }
}

function parseGiftPaymentMetadata(serverUrl: string, fallbackServerId: unknown = 1) {
    const meta = JSON.parse(decodeURIComponent(serverUrl.slice('gift://'.length)));
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
        throw new Error('礼包订单参数无效');
    }
    const rawPackageId = meta.pid ?? meta.package_id ?? meta.packageId;
    const packageId = Number(rawPackageId);
    const rawCharacterUuid = meta.cid ?? meta.character_uuid ?? meta.characterUuid;
    const rawServerId = meta.sid ?? meta.server_id ?? meta.serverId ?? fallbackServerId;
    const serverId = Number(rawServerId);
    const quantityKey = ['quantity', 'qty', 'q'].find(key => Object.prototype.hasOwnProperty.call(meta, key));
    const rawQuantity = quantityKey ? meta[quantityKey] : 1;
    const quantity = Number(rawQuantity);
    if (!['string', 'number'].includes(typeof rawPackageId) || !Number.isSafeInteger(packageId) || packageId <= 0
        || !['string', 'number'].includes(typeof rawCharacterUuid) || !String(rawCharacterUuid).trim()
        || !['string', 'number'].includes(typeof rawServerId) || !Number.isSafeInteger(serverId) || serverId <= 0
        || !['string', 'number'].includes(typeof rawQuantity) || !Number.isSafeInteger(quantity) || quantity !== 1
        || (typeof rawQuantity === 'string' && !/^\d+$/.test(rawQuantity))) {
        throw new Error('礼包订单参数或购买数量无效');
    }
    return { packageId, characterUuid: String(rawCharacterUuid), quantity: 1, serverId: String(serverId) };
}

async function validateCashGiftPayment(order: Payment, paidAmount: unknown) {
    const metadata = parseGiftPaymentMetadata(String(order.server_url || ''), order.world_id || 1);
    const giftPackage = await ExternalGiftPackageModel.getGiftPackageById(metadata.packageId);
    if (!giftPackage || !giftPaymentMatches(giftPackage.price_real_money, metadata.quantity, order.amount, paidAmount)) {
        throw new Error('礼包实付金额、订单金额与当前配置价格不一致');
    }
    return { ...metadata, giftPackage };
}

function giftOrderQueryResponse(order: Payment) {
    const paid = order.payment_status === 3;
    const delivered = paid && order.msg === '礼包发放成功' && !!order.notify_at;
    const processing = paid && order.msg === 'GIFT_PROCESSING';
    return {
        code: paid ? 200 : 409,
        msg: delivered ? '订单已支付，礼包已发放' : processing ? '订单已支付，礼包处理中' : '礼包订单需人工核对',
        data: {
            status: paid ? 1 : 0,
            transaction_id: order.transaction_id,
            local_status: order.payment_status,
            processed: delivered,
            delivery_status: delivered ? 'delivered' : processing ? 'processing' : 'review',
        },
    };
}


async function activateVerifiedCard(order: Payment, paidAmount: unknown) {
    const result = await activatePaidCard(pool, { transactionId: String(order.transaction_id || ''), paidAmount });
    if (!result.replayed) {
        try {
            if (await getSystemParam('payment_routing_enabled', 'false') === 'true') {
                const { getOrderRuleMapping, incrementRedisUsedQuota } = await import('../model/paymentRouting');
                const ruleId = await getOrderRuleMapping(String(order.transaction_id || ''));
                if (ruleId) await incrementRedisUsedQuota(ruleId, getCardProduct(order.product_name)!.price);
            }
        } catch (error) {
            console.error('卡支付路由额度累加失败:', error);
        }
    }
    return result;
}

function validateCardNotificationIdentifiers(order: Payment, rawBody: Record<string, any>) {
    const ids = (keys: string[]) => keys.map(key => rawBody[key])
        .filter(value => value !== undefined && value !== null && value !== '').map(String);
    const merchantIds = ids(['outTradeNo', 'out_trade_no']);
    const tradeIds = ids(['tradeNo', 'trade_no']);
    const attachments = ids(['extParam', 'param']);
    const storedTradeNo = String(order.mch_order_id || '');
    const tradeMatches = storedTradeNo !== order.transaction_id && tradeIds.includes(storedTradeNo);
    if (merchantIds.some(id => id !== merchantIds[0]) || tradeIds.some(id => id !== tradeIds[0])
        || attachments.some(id => id !== order.transaction_id)
        || (storedTradeNo !== order.transaction_id && tradeIds.some(id => id !== storedTradeNo))
        || (!merchantIds.includes(String(order.transaction_id)) && !tradeMatches)
        || (merchantIds.some(id => id !== order.transaction_id) && !tradeMatches)) {
        throw new Error('支付通知卡订单号不匹配，需人工核对');
    }
}


function cardPaymentResponse(order: Payment, review: boolean) {
    return {
        code: review ? 409 : 200,
        msg: review ? '订单已支付，重复权益需人工对账' : '订单已支付，卡权益已处理',
        data: { status: 1, transaction_id: order.transaction_id, processed: !review, needs_review: review },
    };
}

async function queryVerifiedCardPayment(order: Payment) {
    if (order.payment_status === 3 && String(order.msg || '').startsWith('CARD_')) {
        return cardPaymentResponse(order, String(order.msg).startsWith('CARD_REVIEW_'));
    }
    if (!order.payment_id) throw new Error('卡订单缺少实际支付渠道，需人工对账');
    const { getProviderByChannelId } = await import('../utils/paymentGateways');
    const { provider, credentials } = getProviderByChannelId(String(order.payment_id));
    if (!provider.query) return { code: 409, msg: '支付渠道不支持核实卡订单实付，需人工对账' };
    const result = await provider.query({ out_trade_no: order.transaction_id, trade_no: order.mch_order_id }, credentials);
    if (result.code !== 0 || result.status !== 1) {
        return { code: result.code || 200, msg: result.msg || '尚未确认支付', data: { status: result.status || 0, processed: false } };
    }
    const storedTradeNo = String(order.mch_order_id || '');
    const transactionMatches = result.out_trade_no === order.transaction_id;
    const storedTradeMatches = storedTradeNo !== order.transaction_id && result.trade_no === storedTradeNo;
    if ((!transactionMatches && !storedTradeMatches)
        || (transactionMatches && storedTradeNo !== order.transaction_id && result.trade_no && result.trade_no !== storedTradeNo)) {
        throw new Error('支付渠道返回的卡订单号不匹配，需人工对账');
    }
    const activation = await activateVerifiedCard(order, result.money);
    return cardPaymentResponse(order, activation.review);
}

/**
 * 处理IP地址，将IPv6格式转换为IPv4格式
 * @param ip 原始IP地址
 * @returns 处理后的IPv4地址
 */
function normalizeIPAddress(ip: string): string {
    if (!ip) return '127.0.0.1';

    // 处理IPv6格式的IPv4地址 (::ffff:xxx.xxx.xxx.xxx)
    if (ip.startsWith('::ffff:')) {
        return ip.substring(7);
    }

    // 处理IPv6本地地址
    if (ip === '::1') {
        return '127.0.0.1';
    }

    // 如果是有效的IPv4地址，直接返回
    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (ipv4Regex.test(ip)) {
        return ip;
    }

    // 其他情况返回默认地址
    return '127.0.0.1';
}


function getCurrentFormattedTime(): string {
    const date = new Date();

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0'); // 月份是从0开始的，所以要加1
    const day = String(date.getDate()).padStart(2, '0');

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');

    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 规整 transaction_id：当传入为 null/undefined/'null'/'undefined' 时，回退到备用ID
function sanitizeTransactionId(input: any, fallback: string = ''): string {
    const v = String(input ?? '').trim();
    if (v && v !== 'null' && v !== 'undefined') return v;
    const f = String(fallback ?? '').trim();
    if (f && f !== 'null' && f !== 'undefined') return f;
    return '';
}

// 规范化拼接通知地址：
// - 若系统参数为绝对URL(http/https)，直接使用
// - 否则将其作为相对路径与 baseUrl 规范化拼接（确保单斜杠）
function resolvePaymentNotifyUrl(paramValue: string | undefined, baseUrl: string): string {
    const fallbackPath = '/api/payment/third-party-notify';
    const raw = String(paramValue || '').trim() || fallbackPath;
    if (/^https?:\/\//i.test(raw)) return raw;
    const base = baseUrl.replace(/\/+$/, '');
    const path = raw.startsWith('/') ? raw : `/${raw}`;
    return `${base}${path}`;
}


export const count = async (evt: H3Event) => {
    // 逻辑处理

    const headers = evt.req.headers;

    const page = headers['x-page-number'];
    // 获取特定的请求头，例如 Authorization
    const authorizationHeader = headers['authorization'];

    const token = authorizationHeader ? parseInt(authorizationHeader) : 1;

    const start_data = headers['start_date'];

    const end_data = headers['end_date'];

    const uid = headers['userid'];

    const transaction_id = headers['transaction_id'];

    const channel_id = headers['channel_id'] ? parseInt(Array.isArray(headers['channel_id']) ? headers['channel_id'].join('') : headers['channel_id']) : 0;

    // 权限检查 - 使用持久化的权限数据
    let permissionsJson = null;
    try {
        const adminWithPermissions = await AdminModel.getAdminWithPermissions(token);

        if (!adminWithPermissions) {
            throw createError({
                status: 403,
                message: '管理员不存在',
            });
        }

        // 直接使用持久化的权限数据
        permissionsJson = {
            channel_codes: adminWithPermissions.allowed_channel_codes || []
        };

    } catch (error) {
        console.error('支付统计权限检查失败:', error);
        throw createError({
            status: 403,
            message: '权限验证失败',
        });
    }

    try {
        const result = await PaymentModel.count(permissionsJson, transaction_id, start_data, end_data, uid);
        return result;
    } catch {
        throw createError({
            status: 500,
            message: 'Something went wrong',
        });
    }
};


export const page = async (evt: H3Event) => {
    // 逻辑处理

    const headers = evt.req.headers;

    const page = headers['x-page-number'];
    // 获取特定的请求头，例如 Authorization
    const authorizationHeader = headers['authorization'];

    const token = authorizationHeader ? parseInt(authorizationHeader) : 1;

    const start_data = headers['start_date'];

    const uid = headers['userid'];

    const mch_order_id = headers['mch_order_id'];

    const end_data = headers['end_date'];

    const transaction_id = headers['transaction_id'];

    const payment_status = headers['payment_status'];


    // 权限检查 - 使用持久化的权限数据
    let permissionsJson = null;
    try {
        const adminWithPermissions = await AdminModel.getAdminWithPermissions(token);

        if (!adminWithPermissions) {
            throw createError({
                status: 403,
                message: '管理员不存在',
            });
        }

        // 直接使用持久化的权限数据
        permissionsJson = {
            channel_codes: adminWithPermissions.allowed_channel_codes || []
        };

    } catch (error) {
        console.error('支付权限检查失败:', error);
        throw createError({
            status: 403,
            message: '权限验证失败',
        });
    }

    try {

        const data = await PaymentModel.readPage(page, permissionsJson, transaction_id, start_data, end_data, uid, mch_order_id, payment_status);
        const total = await PaymentModel.count(permissionsJson, transaction_id, start_data, end_data, uid, mch_order_id, payment_status);
        const successAmount = await PaymentModel.allAmount(permissionsJson, transaction_id, start_data, end_data, uid, mch_order_id, 3, payment_status);
        const allAmount = await PaymentModel.allAmount(permissionsJson, transaction_id, start_data, end_data, uid, mch_order_id, undefined, payment_status);

        return {
            data: data,
            total: total,
            allAmount: allAmount,
            successAmount: successAmount,
        };
    } catch {
        throw createError({
            status: 500,
            message: 'Something went wrong',
        });
    }
};


export const insert = async (evt: H3Event) => {
    try {
        const body = await readBody(evt);

        return {
            status: result === null ? "fail" : "success",
        };
    } catch (e: any) {
        throw createError({
            status: 500,
            message: e.message,
        });
    }
}

export const checkOrder = defineEventHandler(async (event) => {
    try {
        const tranId = event.context.params?.tranId ?? '';
        var _status = await PaymentModel.getOrderStatus(tranId);
        if (_status == 3) {
            const currentTime = getCurrentFormattedTime();
            await PaymentModel.updateOrderStatus(tranId, 3, null, currentTime);
        }
        return _status;
    } catch (e: any) {
        return -1;
    }
});



//获取充值链接
export const paymentNewReps = async (evt: H3Event) => {

    try {
        const body = await readBody(evt);
        if (String(body.server_url || '').startsWith('gift://')) {
            throw createError({ statusCode: 400, message: '礼包订单请使用礼包支付入口' });
        }

        // 检查是否有 transactionId 并且记录是否存在
        if (body.transactionId) {
            const existingRecord = await PaymentModel.detailByTransId(body.transactionId);

            if (existingRecord) {
                if (String(existingRecord.server_url || '').startsWith('gift://')) {
                    throw createError({ statusCode: 400, message: '礼包订单不可通过充值链接接口修改' });
                }

                // 获取用户的渠道信息用于更新
                let updateUserChannelCode = '';
                let updateUserGameCode = '';

                if (existingRecord.user_id) {
                    const userResult = await sql({
                        query: 'SELECT channel_code, game_code FROM Users WHERE id = ?',
                        values: [existingRecord.user_id],
                    }) as any[];

                    if (userResult.length > 0) {
                        updateUserChannelCode = userResult[0].channel_code || '';
                        updateUserGameCode = userResult[0].game_code || '';
                    }
                }

                const updatepayrecord: Partial<Payment> = {
                    role_id: body.wuid,
                    wuid: body.uid,
                    //   payment_way: updatePaymentWay, // 更新支付方式
                    //   payment_id: body.iid,
                    product_name: body.descname,
                    ip: body.ip,
                    server_url: body.server_url,
                    channel_code: updateUserChannelCode, // 设置渠道代码
                    game_code: updateUserGameCode,       // 设置游戏代码
                    payment_status: 1,
                };

                await PaymentModel.updateByTransactionId(body.transactionId, updatepayrecord);

                return {
                    code: 200,
                    message: 'update success'
                };
            }
        }

        // 记录不存在或没有 transactionId，执行插入
        const newTransactionId = body.transactionId || `tx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        // 通过 body.uid 查找 SubUsers 表获取真正的 user_id 和 sub_user_id
        let realUserId = null;
        let realSubUserId = null;
        let userChannelCode = '';
        let userGameCode = '';

        if (body.uid) {
            const subUserResult = await sql({
                query: 'SELECT id, parent_user_id FROM SubUsers WHERE wuid = ?',
                values: [body.uid],
            }) as any[];

            if (subUserResult.length > 0) {
                realUserId = subUserResult[0].parent_user_id; // Users 表的 ID
                realSubUserId = subUserResult[0].id;          // SubUsers 表的 ID

                // 获取用户的 channel_code 和 game_code
                if (realUserId) {
                    const userResult = await sql({
                        query: 'SELECT channel_code, game_code FROM Users WHERE id = ?',
                        values: [realUserId],
                    }) as any[];

                    if (userResult.length > 0) {
                        userChannelCode = userResult[0].channel_code || '';
                        userGameCode = userResult[0].game_code || '';
                    } else {
                    }
                }
            } else {
            }
        }

        // 根据 payment_id 或其他参数确定支付方式
        let paymentWay = '未知';
        const paymentId = body.iid || 0;

        // 根据支付ID或其他信息判断支付方式
        if (paymentId === 1) {
            paymentWay = '平台币';
        } else if (paymentId === 2) {
            paymentWay = '支付宝';
        } else if (paymentId === 3) {
            paymentWay = '微信';
        } else if (body.payment_method) {
            const methodMap: Record<string, string> = {
                'ptb': '平台币',
                'zfb': '支付宝',
                'wx': '微信',
                'kf': '客服'
            };
            paymentWay = methodMap[body.payment_method] || body.payment_method;
        } else {
            console.warn('[支付方式判断] 无法确定支付方式:', {
                paymentId,
                hasPaymentMethod: !!body.payment_method,
                paymentMethodValue: body.payment_method
            });
        }


        // 预先获取渠道ID
        const { channelId: sdkChannelId } = await selectProviderBySystemParam(body.price || 0, body.payment_method, newTransactionId);

        const insertRecord: Omit<Payment, 'id' | 'created_at'> = {
            user_id: realUserId,
            sub_user_id: realSubUserId,
            role_id: body.wuid || '',
            transaction_id: newTransactionId,
            wuid: body.uid || '',
            payment_way: paymentWay, // 使用正确的支付方式
            payment_id: parseInt(sdkChannelId) || body.iid || 0,  // 保存渠道ID到payment_id
            world_id: body.worldId || 1,
            product_name: body.descname || '',
            product_des: '',
            ip: body.ip || '',
            amount: body.price || 0,
            mch_order_id: newTransactionId,//不能为空 数据库会报错
            msg: '',
            server_url: body.server_url || '',
            device: '',
            channel_code: userChannelCode, // 使用从用户表获取的渠道代码
            game_code: userGameCode,       // 使用从用户表获取的游戏代码
            payment_status: 0
        };

        await PaymentModel.insert(insertRecord);

        return {
            code: 200,
            message: 'insert success',
            transaction_id: newTransactionId
        }

    } catch (e: any) {
        throw createError({
            status: 500,
            message: e.message,
        });
    }
}


/**
 * 通知游戏服到账方法
 * @param transactionId 交易ID
 * @param wuid 外部用户ID
 * @param serverUrl 服务器URL（可从中提取端口号）或端口号
 * @param gameServerUrl 游戏服地址（可选，默认使用主服务器）
 * @returns 通知结果
 */
async function notifyGameServer(
    transactionId: string,
    wuid: string | number,
    serverUrl: string | number,
    gameServerUrl?: string,
    worldId?: number
) {
    try {
        // 提取端口：优先从 serverUrl，若未提供且可从 webhost 获取则使用 webhost 端口
        let port = '';
        let preferredBaseUrl = '';
        if (typeof serverUrl === 'string' && (serverUrl.startsWith('http://') || serverUrl.startsWith('https://'))) {
            try {
                const urlObj = new URL(serverUrl);
                port = urlObj.port || '';
            } catch (error) {
                console.error('URL 解析失败:', serverUrl, error);
            }
        } else if (serverUrl) {
            port = String(serverUrl || '');
        }

        const requestData = {
            transactionId: transactionId,
            uid: wuid,
            port: port
        };

        // 计算目标地址：优先使用 GameServers.webhost，其次显式传入 gameServerUrl，再次系统默认
        const systemConfig = await getSystemConfig();
        if (worldId && Number(worldId) > 0) {
            try {
                const serverCfg = await getByWorldId(Number(worldId));
                if (serverCfg && serverCfg.webhost) {
                    const base = serverCfg.webhost.replace(/\/$/, '');
                    preferredBaseUrl = `${base}/update_pay_status`;
                    // 若端口为空且 webhost 带端口，则从 webhost 提取
                    try {
                        const u = new URL(serverCfg.webhost);
                        if (!port) port = u.port || '';
                    } catch { }
                }
            } catch (e) {
                if (e instanceof GameServerTargetError) throw e;
                console.warn('按 worldId 查询 GameServers 失败，退回默认:', e);
            }
        }
        const targetGameServerUrl = preferredBaseUrl || gameServerUrl || systemConfig.notify_game_url || 'http://160.202.240.19:8888/update_pay_status';

        const response = await fetch(targetGameServerUrl, {
            redirect: preferredBaseUrl ? 'error' : 'follow',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestData),
            signal: AbortSignal.timeout(30000)
        });

        if (response.ok) {
            return {
                success: true,
                message: '游戏服通知成功'
            };
        } else {
            console.error('游戏服通知失败:', response.status, response.statusText);
            return {
                success: false,
                message: `游戏服返回错误: ${response.status}`
            };
        }

    } catch (fetchError: any) {
        console.error('游戏服通知异常:', fetchError);

        if (fetchError.name === 'AbortError') {
            return {
                success: false,
                message: '游戏服响应超时'
            };
        } else {
            return {
                success: false,
                message: `游戏服连接失败: ${fetchError.message}`
            };
        }
    }
}

/**
 * 生成用户登录链接（带用户名和密码参数）
 * @param userId 用户ID
 * @returns 登录链接
 */
export async function generateUserLoginUrl(userId: number, redirectPath: string = '/user/home'): Promise<string | null> {
    try {
        // 查询用户及第三方身份，用于确定免密链接有效期
        const userResult = await sql({
            query: 'SELECT id, thirdparty_uid FROM Users WHERE id = ?',
            values: [userId],
        }) as any[];

        if (userResult.length === 0) {
            console.error('用户不存在:', userId);
            return null;
        }

        // 按数据库中的 Steam 身份判断，不采用客户端传入的渠道参数
        const isSteamUser = /^steam_\d+$/.test(String(userResult[0].thirdparty_uid || ''));
        const tokenTtlSeconds = isSteamUser ? 6 * 60 * 60 : 60;

        // token 自动登录：
        //   Steam token 带服务端身份标记，6 小时内可重复使用；其他用户 60 秒内仅可使用一次
        //   有效期从生成时计算，重复登录不续期，NX 保证不冲突
        const token = crypto.randomBytes(32).toString('hex');
        try {
            const redis = getRedisCluster();
            const ok = await redis.set(`autologin:${token}`, isSteamUser ? `steam:${userId}` : String(userId), 'EX', tokenTtlSeconds, 'NX');
            if (!ok) {
                console.error('autologin token 写 Redis 失败：NX 冲突', { userId });
                return null;
            }
        } catch (redisErr) {
            console.error('autologin token 写 Redis 异常:', redisErr);
            return null;
        }

        // 获取系统配置中的登录URL
        const systemConfig = await getSystemConfig();
        const baseLoginUrl = systemConfig.user_login_url;

        const loginParams = new URLSearchParams({ t: token, auto_login: 'true', redirect: redirectPath } as any);
        return `${baseLoginUrl}?${loginParams.toString()}`;
    } catch (error) {
        console.error('生成用户登录链接失败:', error);
        return null;
    }
}

/**
 * 平台币扣款方法
 * @param userId 用户ID
 * @param amount 扣款金额
 * @param transactionId 交易ID
 * @param orderData 订单数据
 * @param wuid 外部用户ID
 * @returns 扣款结果
 */
async function deductPlatformCoinsForPayment(
    userId: number,
    amount: number,
    transactionId: string,
    orderData: any,
    wuid: string
) {
    const currentTime = getCurrentFormattedTime();

    try {
        // 🔒 第一步：读取用户余额（不加锁，快速检查）
        const userResult = await sql({
            query: 'SELECT platform_coins FROM Users WHERE id = ?',
            values: [userId],
        }) as any[];

        if (userResult.length === 0) {
            return {
                success: false,
                code: -2,
                msg: "用户不存在"
            };
        }

        const currentBalance = parseFloat(userResult[0].platform_coins) || 0;

        // 💰 第二步：检查余额是否足够
        if (currentBalance < amount) {
            // 余额不足，标记订单并引导充值
            try {
                await PaymentModel.updateByTransactionId(transactionId, { msg: 'INSUFFICIENT_PTB' });
            } catch { }

            // 引导用户充值
            let redirectPath = '/user/cashier';
            try {
                let worldIdForRedirect: string = '';
                try {
                    const w = Number(orderData?.world_id);
                    if (Number.isFinite(w) && w > 0) worldIdForRedirect = String(w);
                } catch { }
                if (!worldIdForRedirect && transactionId) {
                    try {
                        const ord = await PaymentModel.detailByTransId(transactionId);
                        if (ord && ord.world_id) worldIdForRedirect = String(ord.world_id);
                    } catch { }
                }
                const qs = new URLSearchParams({
                    sub_user_id: String(orderData?.sub_user_id ?? ''),
                    wuid: String(wuid || ''),
                    world_id: worldIdForRedirect || ''
                }).toString();
                redirectPath = `/user/cashier?${qs}`;
            } catch { }
            const autoLoginUrl = await generateUserLoginUrl(userId, redirectPath);

            return {
                success: false,
                code: -6,
                msg: "余额不足",
                data: autoLoginUrl || ''
            };
        }

        // 🔐 第三步：严格安全检查 - 当前余额必须与上一笔“平台币消费”的 after 一致
        // 若没有找到上一次的平台币消费记录，则默认允许购买
        let securityCheckPassed = false;
        try {
            const lastOrder = await sql({
                query: `SELECT ptb_after, transaction_id, created_at, ptb_change 
                        FROM PaymentRecords 
                        WHERE user_id = ? 
                        AND payment_status = 3 
                        AND ptb_after IS NOT NULL
                        ORDER BY created_at DESC 
                        LIMIT 1`,
                values: [userId]
            }) as any[];

            if (lastOrder.length > 0) {
                const lastPtbAfter = parseFloat(lastOrder[0].ptb_after) || 0;

                // 检查条件：当前余额必须等于上一笔的 ptb_after，或者上一笔是 0
                const isBalanceValid = (
                    Math.abs(currentBalance - lastPtbAfter) < 0.01 || // 当前余额 = 上一笔的 after
                    lastPtbAfter === 0  // 或者上一笔是 0（允许）
                );

                if (!isBalanceValid) {
                    // 🔍 进一步检查：如果余额不一致，但数据库里已经没有任何“平台币消费”记录了，
                    // 说明可能是手动清理了消费记录，这种情况下允许通过。
                    const hasAnyPtbConsumption = await sql({
                        query: `SELECT id FROM PaymentRecords 
                                WHERE user_id = ? 
                                AND payment_status = 3 
                                AND payment_way LIKE '%平台币%'
                                LIMIT 1`,
                        values: [userId]
                    }) as any[];

                    if (hasAnyPtbConsumption.length === 0) {
                        console.warn('🔍 [平台币校验跳过] 余额不一致但未找到任何消费记录，允许交易', {
                            userId,
                            currentBalance,
                            lastPtbAfter
                        });
                    } else {
                        // ⚠️ 余额异常且存在消费记录！拒绝交易
                        securityCheckPassed = true;

                        console.error('🚨 [平台币异常拒绝] 余额数据异常，交易被拒绝！', {
                            userId,
                            transactionId,
                            currentBalance,
                            lastPtbAfter,
                            diff: currentBalance - lastPtbAfter,
                            lastTransaction: lastOrder[0].transaction_id,
                            lastTransactionTime: lastOrder[0].created_at
                        });

                        // 标记订单为异常
                        try {
                            await PaymentModel.updateByTransactionId(transactionId, {
                                msg: `BALANCE_ANOMALY:当前余额${currentBalance},上次结余${lastPtbAfter}`
                            });
                        } catch { }

                        return {
                            success: false,
                            code: -11,
                            msg: "账户异常，请联系管理员处理(1)",
                            data: null
                        };
                    }
                }
            }
            // 如果没有历史平台币消费记录，直接通过

        } catch (checkError) {
            return {
                success: false,
                code: -12,
                msg: "账户异常，请联系管理员处理(2)",
                data: null
            };
        }


        if (securityCheckPassed) {
            return {
                success: false,
                code: -11,
                msg: "账户异常，请联系管理员处理(3)",
                data: null
            };
        }

        // ✅ 通过所有检查，执行扣款和到账（不使用事务，失败时手动退款）
        try {
            // 1. 扣除用户平台币（使用统一方法）
            const updateResult = await UserModel.updatePlatformCoinsUnified(userId, -amount, 1);
            if (!updateResult.success) {
                console.error('[平台币支付] 扣款失败:', updateResult.message);
                await PaymentModel.updateByTransactionId(transactionId, {
                    payment_status: 2,
                    msg: updateResult.message || '扣款失败'
                } as any);
                return { success: false, message: updateResult.message || '扣款失败' };
            }

            const newBalance = updateResult.newBalance!;
            const oldBalance = updateResult.oldBalance!;

            // 2. 更新订单记录（先标记为处理中）
            // 注意：ptb_before 在创建订单时已经设置，这里只更新 ptb_change 和 ptb_after
            await PaymentModel.updateByTransactionId(transactionId, {
                payment_status: 1, // 处理中
                amount: amount,
                ptb_change: -amount,
                ptb_after: newBalance
            } as any);


            let giftHandled = false;
            let apiDeliveryHandled = false;
            const orderDetail = await PaymentModel.detailByTransId(transactionId);
            const isGiftOrder = orderDetail && String(orderDetail.server_url || '').startsWith('gift://');
            // 处理礼包订单
            if (orderDetail && isGiftOrder) {
                giftHandled = await processGiftOrder(orderDetail as Payment, `ptb_deduct_${transactionId}`, { kind: 'platform-coins' });
                if (giftHandled) {
                    // 礼包发放成功，更新订单为成功状态
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 3
                    } as any);
                } else {
                    // 礼包发放失败，退款
                    console.error('[平台币支付] 礼包到账失败，退还平台币:', transactionId);
                    const { getPaymentRefundEnabled } = await import('../model/systemParams');
                    const refundEnabled = await getPaymentRefundEnabled();
                    if (refundEnabled) {
                        const refundResult = await UserModel.updatePlatformCoinsUnified(userId, amount, 6);
                        await PaymentModel.updateByTransactionId(transactionId, {
                            payment_status: 2,
                            ptb_change: 0,
                            ptb_after: refundResult.newBalance || oldBalance,
                            msg: 'GIFT_DELIVERY_FAILED:礼包发放失败，已退款'
                        });
                        return {
                            success: false,
                            code: -12,
                            msg: "礼包发放失败，已退还平台币",
                            data: null
                        };
                    }
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 1,
                        msg: 'GIFT_DELIVERY_FAILED_NO_REFUND:礼包发放失败（退款关闭）'
                    } as any);
                    return {
                        success: false,
                        code: -12,
                        msg: "礼包发放失败（退款关闭）",
                        data: null
                    };
                }
            } else if (orderDetail && !isGiftOrder) {
                // ========== API到账功能：游戏内购计费点到账 ==========

                try {
                    const { getApiDeliveryEnabled, getApiDeliveryTestRoleId } = await import('../model/systemParams');
                    const { getRechargeConfig } = await import('../utils/rechargeConfig');

                    const apiDeliveryEnabled = await getApiDeliveryEnabled();
                    const testRoleId = await getApiDeliveryTestRoleId();
                    const playerRoleId = orderDetail.role_id || wuid;
                    const isTestRole = testRoleId && playerRoleId && String(playerRoleId).trim() === String(testRoleId).trim();
                    const shouldProcessApiDelivery = (apiDeliveryEnabled || isTestRole) && orderDetail.product_name && orderDetail.world_id;


                    if (shouldProcessApiDelivery) {
                        const config = orderDetail.product_des ? getRechargeConfig(orderDetail.product_des) : null;


                        if (config) {
                            // 确定使用的 goodsId：iOS 使用 id，非 iOS 使用 andid
                            let finalGoodsId = config.andid;
                            try {
                                
                                const character = await GameCharactersModel.findByUuid(playerRoleId, Number(orderDetail.world_id));
                                if (character && character.ext) {
                                    let extObj: any = {};
                                    try {
                                        extObj = typeof character.ext === 'string' ? JSON.parse(character.ext) : character.ext;
                                    } catch (e) {
                                        extObj = { value: character.ext };
                                    }
                                    
                                    if (extObj && extObj.value === 'ios') {
                                        finalGoodsId = config.id;
                                    } else {
                                        finalGoodsId = config.andid || config.id;
                                    }
                                } else {
                                    finalGoodsId = config.andid || config.id;
                                }
                            } catch (charError) {
                                console.error('API到账--平台判定异常:', charError);
                                finalGoodsId = config.andid || config.id;
                            }

                            // 查询服务器 webhost
                            const serverCfg = await getByWorldId(Number(orderDetail.world_id));
                            if (serverCfg && serverCfg.webhost) {
                                const webhost = serverCfg.webhost.replace(/\/$/, '');
                                const playerId = String(wuid);
                                const rechargeUrl = `${webhost}/script/gmRecharge?playerId=${playerId}&rechargeType=${config.rechargeType}&goodsId=${finalGoodsId}&billno=${orderDetail.mch_order_id}`;

                                const response = await fetch(rechargeUrl, {
                                    redirect: 'error',
                                    method: 'GET',
                                    signal: AbortSignal.timeout(10000)
                                });

                                const responseText = await response.text();
                                const currentTime = getCurrentFormattedTime();
                                if (response.ok) {
                                    try {
                                        const result = JSON.parse(responseText);

                                        // 兼容多种成功响应格式：
                                        // 1. { code: 0 } - 游戏充值接口
                                        // 2. { msg: 'success' } - 通用接口
                                        // 3. { result: 'buy gift success!' } - 礼包接口
                                        const isSuccess = result.code === 0 ||
                                            result.msg === 'success' ||
                                            (result.result && String(result.result).toLowerCase().includes('success'));

                                        if (isSuccess) {
                                            apiDeliveryHandled = true;
                                            // 记录成功日志到订单

                                            await PaymentModel.updateByTransactionId(transactionId, {
                                                payment_status: 3,
                                                notify_at: currentTime,
                                                msg: `API到账成功:${JSON.stringify(result).substring(0, 500)}`
                                            });
                                        } else {
                                            console.error('API到账--Failed:', result);
                                            // 记录失败日志到订单
                                            await PaymentModel.updateByTransactionId(transactionId, {

                                                msg: `API到账失败:${JSON.stringify(result).substring(0, 500)}`
                                            });
                                        }
                                    } catch (parseError) {
                                        // 兼容纯文本 "success" 响应
                                        if (responseText.trim().toLowerCase() === 'success') {
                                            apiDeliveryHandled = true;
                                            // 记录成功日志到订单
                                            await PaymentModel.updateByTransactionId(transactionId, {
                                                payment_status: 3,
                                                notify_at: currentTime,
                                                msg: 'API到账成功:纯文本success响应'
                                            });
                                        } else {
                                            const errorMsg = `API到账响应解析失败:${responseText.substring(0, 200)}`;
                                            console.error('API到账--响应解析失败:', {
                                                transactionId,
                                                playerId,
                                                responseText: responseText.substring(0, 200),
                                                parseError: parseError instanceof Error ? parseError.message : 'Unknown error'
                                            });
                                            // 记录错误日志到订单
                                            await PaymentModel.updateByTransactionId(transactionId, {
                                                msg: errorMsg
                                            });
                                        }
                                    }
                                } else {
                                    // HTTP 请求失败
                                    const errorMsg = `API到账HTTP错误:${response.status} ${response.statusText}`;
                                    console.error('API到账--HTTP错误:', { status: response.status, statusText: response.statusText });
                                    await PaymentModel.updateByTransactionId(transactionId, {
                                        msg: errorMsg
                                    });
                                }
                            } else {
                                const errorMsg = `API到账未找到服务器配置:world_id=${orderDetail.world_id}`;
                                console.warn('API到账--未找到服务器配置:', orderDetail.world_id);
                                // 记录错误日志到订单
                                await PaymentModel.updateByTransactionId(transactionId, {
                                    msg: errorMsg
                                });
                            }
                        } else {
                            // 找不到商品配置
                            const errorMsg = `API到账找不到商品配置:${orderDetail.product_name}`;
                            console.warn('API到账--找不到商品配置:', orderDetail.product_name);
                            await PaymentModel.updateByTransactionId(transactionId, {
                                msg: errorMsg
                            });
                        }
                    } else {
                        // 不需要API到账，直接标记为成功
                        await PaymentModel.updateByTransactionId(transactionId, {
                            payment_status: 3
                        } as any);
                        apiDeliveryHandled = true; // 标记为已处理（无需处理）
                    }
                } catch (apiError: any) {
                    const errorMsg = `API到账异常:${apiError.message}`;
                    console.error('API到账--异常:', apiError.message);
                    // 记录异常日志到订单
                    await PaymentModel.updateByTransactionId(transactionId, {
                        msg: errorMsg
                    });
                }

                // 根据API到账结果决定成功或退款
                if (apiDeliveryHandled) {
                    // API到账成功
                } else {
                    // API到账失败，退款
                    console.error('[平台币支付] API到账失败，退还平台币:', transactionId);
                    const { getPaymentRefundEnabled } = await import('../model/systemParams');
                    const refundEnabled = await getPaymentRefundEnabled();
                    if (refundEnabled) {
                        const refundResult = await UserModel.updatePlatformCoinsUnified(userId, amount, 6);
                        await PaymentModel.updateByTransactionId(transactionId, {
                            payment_status: 2, // 失败
                            ptb_change: 0,
                            ptb_after: refundResult.newBalance || oldBalance,
                            msg: 'API_DELIVERY_FAILED:API到账失败，已退款'
                        });
                        return {
                            success: false,
                            code: -13,
                            msg: "到账失败，已退还平台币",
                            data: null
                        };
                    }
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 1,
                        msg: 'API_DELIVERY_FAILED_NO_REFUND:API到账失败（退款关闭）'
                    } as any);
                    return {
                        success: false,
                        code: -13,
                        msg: "到账失败（退款关闭）",
                        data: null
                    };
                }
            }

            // 返回成功结果
            return {
                success: true,
                code: 1,
                msg: "支付成功",
                data: {
                    transactionId,
                    newBalance,
                    amount
                }
            };

        } catch (transactionError: any) {
            // 处理异常，退款
            console.error('[平台币支付] 处理异常，退还平台币:', transactionError);
            try {
                const { getPaymentRefundEnabled } = await import('../model/systemParams');
                const refundEnabled = await getPaymentRefundEnabled();
                if (refundEnabled) {
                    const refundResult = await UserModel.updatePlatformCoinsUnified(userId, amount, 7);
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 2,
                        ptb_change: 0,
                        ptb_after: refundResult.newBalance || (await UserModel.getPlatformCoins(userId)),
                        msg: `EXCEPTION:处理异常，已退款 - ${transactionError.message}`
                    });
                } else {
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 1,
                        msg: `EXCEPTION_NO_REFUND:处理异常（退款关闭） - ${transactionError.message}`
                    } as any);
                }
            } catch (refundError) {
                console.error('[平台币支付] 退款失败:', refundError);
            }
            return {
                success: false,
                code: -14,
                msg: "支付处理异常，已退还平台币",
                data: null
            };
        }

    } catch (dbError: any) {
        // 外层异常捕获（余额检查阶段的错误）
        console.error('[平台币支付] 数据库操作失败:', dbError);
        return {
            success: false,
            code: -9,
            msg: "支付处理失败"
        };
    }
}




function generateSign(params: Record<string, string>, key: string): string {
    // 1. 过滤掉空值参数，并按照参数名ASCII码从小到大排序
    const sortedParams = Object.keys(params)
        .filter(k => params[k] !== '') // 过滤掉空值参数
        .sort() // 按ASCII码排序
        .map(k => `${k}=${params[k]}`) // 转换为URL键值对格式
        .join('&'); // 使用 & 连接

    // 2. 拼接 key
    const stringSignTemp = sortedParams + "&key=" + key;

    // 3. 进行 MD5 运算，并将结果转换为大写
    const signValue = crypto.createHash('md5')
        .update(stringSignTemp)
        .digest('hex')
        .toUpperCase();

    return signValue;
}

function netSign(params: Record<string, string>, key: string): string {
    // 1. 过滤掉空值参数，并按照参数名ASCII码从小到大排序
    const sortedParams = Object.keys(params)
        .filter(k => params[k] !== '') // 过滤掉空值参数
        .sort() // 按ASCII码排序
        .map(k => `${k}=${params[k]}`) // 转换为URL键值对格式
        .join('&'); // 使用 & 连接

    // 2. 拼接 key
    const stringSignTemp = sortedParams + key;

    const signValue = crypto.createHash('md5')
        .update(stringSignTemp)
        .digest('hex')

    return signValue;
}

// === UZEPAY V2 (RSA) 支持 ===
function buildSignString(params: Record<string, any>): string {
    const filtered = Object.keys(params)
        .filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== '' && params[k] !== null && params[k] !== undefined)
        .sort()
        .map(k => `${k}=${params[k]}`)
        .join('&');
    return filtered;
}

function toPem(key: string, type: 'PUBLIC' | 'PRIVATE'): string {
    const trimmed = (key || '').trim();
    if (!trimmed) return '';
    const hasHeader = trimmed.includes('BEGIN') && trimmed.includes('END');
    if (hasHeader) return trimmed;
    // 将单行Base64包装为PEM，按64列换行
    const wrap64 = (s: string) => s.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || '';
    if (type === 'PUBLIC') {
        return `-----BEGIN PUBLIC KEY-----\n${wrap64(trimmed)}\n-----END PUBLIC KEY-----`;
    }
    return `-----BEGIN PRIVATE KEY-----\n${wrap64(trimmed)}\n-----END PRIVATE KEY-----`;
}

function rsaSignSHA256(privateKey: string, content: string): string {
    const pem = toPem(privateKey, 'PRIVATE');
    if (!pem) throw new Error('缺少商户RSA私钥');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(content, 'utf8');
    signer.end();
    return signer.sign(pem, 'base64');
}

function rsaVerifySHA256(publicKey: string, content: string, signatureBase64: string): boolean {
    const pem = toPem(publicKey, 'PUBLIC');
    if (!pem) return false;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(content, 'utf8');
    verifier.end();
    try {
        return verifier.verify(pem, signatureBase64, 'base64');
    } catch (e) {
        return false;
    }
}

export const getPaymentByTransId = defineEventHandler(async (event) => {
    // 逻辑处理
    const transaction_id = event.context.params?.transaction_id ?? '';
    try {
        const result = await PaymentModel.detailByTransId(transaction_id);

        return {
            code: result === null ? 404 : 200,
            data: result,
        };
    } catch (e: any) {
        throw createError({
            status: 500,
            message: e.message,
        });
    }
});

/**
 * SDK游戏订单查询接口
 * @route GET/POST /sdkapi/game/order
 * @query {oid: string} - 商户订单ID (mch_order_id) [GET方式]
 * @body {oid: string} - 商户订单ID (mch_order_id) [POST方式]
 * @returns {Object} SDK格式的订单信息
 */
export const getGameOrder = defineEventHandler(async (event) => {
    // 同时支持GET查询参数和POST请求体参数
    const query = getQuery(event);
    let oid = query.oid as string || '';

    // 如果GET参数中没有oid，尝试从POST请求体中获取
    if (!oid && event.node.req.method === 'POST') {
        try {
            const body = await readBody(event);
            oid = body.oid || '';
        } catch (error) {
            console.error('读取POST请求体失败:', error);
        }
    }

    try {
        if (!oid) {
            return {
                code: -1,
                msg: "缺少订单号参数",
                amount: "0"
            };
        }

        const result = await PaymentModel.detailByMchOrderId(oid);

        if (!result) {
            return {
                code: 0,
                msg: "订单不存在:" + oid,
                amount: "0"
            };
        }

        // 根据订单状态返回相应的信息
        let code = 0;
        let msg = "订单未知状态";

        switch (result.payment_status) {
            case 0:
                code = 0;
                msg = "订单未完成";
                break;
            case 1:
                code = 0;
                msg = "订单处理中";
                break;
            case 2:
                code = 0;
                msg = "订单失败";
                break;
            case 3:
            case 4:
                code = 1;
                msg = "订单成功";
                break;
            default:
                code = 0;
                msg = "订单状态异常";
                break;
        }

        return {
            code,
            msg,
            amount: (result.amount || 0).toString()
        };

    } catch (e: any) {
        console.error('SDK游戏订单查询失败:', e);
        return {
            code: -1,
            msg: "系统错误",
            amount: "0"
        };
    }
});

export const getPaymentByUserID = defineEventHandler(async (event) => {
    // 逻辑处理
    var user_id = event.context.params?.user_id ?? 0;

    try {
        const result = await PaymentModel.detailByUserId(user_id);

        return {
            code: result === null ? 404 : 200,
            data: result,
        };
    } catch (e: any) {
        throw createError({
            status: 500,
            message: e.message,
        });
    }
});


// 手动到账功能已注释 - 不能随意使用
/* export const confirmPayment = async(evt:H3Event) => {
    try {
        const body = await readBody(evt);
        const transaction_id = identifier(body?.transaction_id);
        
        
        if (!transaction_id) {
            return {
                success: false,
                message: '缺少交易ID'
            };
        }
        
        // 检查订单当前状态
        const currentStatus = await PaymentModel.getOrderStatus(transaction_id);
        
        if (currentStatus === 3) {
            return {
                success: false,
                message: '订单已成功！'
            };
        }
        
        // 获取订单详情
        const orderDetail = await PaymentModel.detailByTransId(transaction_id);
        
        if (!orderDetail) {
            return {
                success: false,
                message: '订单不存在'
            };
        }
        
        const currentTime = getCurrentFormattedTime();
        
        // 判断订单类型
        const productName = String(orderDetail.product_name || '').toLowerCase();
        const serverUrl = String(orderDetail.server_url || '');
        
        // 1. 平台币充值订单
        const isPlatformCoinRecharge = productName.includes('平台币') || productName.includes('充值') || productName.includes('ptb') || serverUrl.includes('cashier');
        
        // 2. 礼包购买订单（通过 server_url 以 gift:// 开头判断）
        const isGiftOrder = serverUrl.startsWith('gift://');
        
        if (isPlatformCoinRecharge && !isGiftOrder) {
            // 平台币充值订单：直接给用户加平台币
            
            try {
                // 计算应该到账的平台币数量（按SystemParams系数，默认1:10）
                const rateStr = await getSystemParam('ptb_exchange_rate', '10');
                const rate = Math.max(1, parseFloat(rateStr) || 10);
                const orderAmount = parseFloat(String(orderDetail.amount || 0));
                const platformCoinsToAdd = orderAmount * rate;
                
                
                // 获取用户当前平台币余额
                const user = await sql({
                    query: 'SELECT id, platform_coins FROM Users WHERE id = ?',
                    values: [orderDetail.user_id],
                }) as any[];
                
                if (user.length === 0) {
                    console.error('用户不存在:', orderDetail.user_id);
                    return {
                        success: false,
                        message: '用户不存在'
                    };
                }
                
                const currentPlatformCoins = parseFloat(user[0].platform_coins) || 0;
                
                
                // 更新用户平台币余额（使用统一方法）
                const updateResult = await UserModel.updatePlatformCoinsUnified(orderDetail.user_id, platformCoinsToAdd, 2);
                if (!updateResult.success) {
                    console.error('平台币余额更新失败:', updateResult.message);
                    return {
                        success: false,
                        message: updateResult.message || '平台币余额更新失败'
                    };
                }
                
                const newPlatformCoins = updateResult.newBalance!;
                
                // 更新订单状态为支付成功(3)，并记录平台币变化
                await sql({
                    query: `UPDATE PaymentRecords 
                            SET payment_status = 3, 
                                notify_at = ?,
                                ptb_before = ?,
                                ptb_change = ?,
                                ptb_after = ?
                            WHERE transaction_id = ?`,
                    values: [currentTime, currentPlatformCoins, platformCoinsToAdd, newPlatformCoins, transaction_id],
                });
                
                
                return {
                    success: true,
                    message: '支付确认成功，平台币已到账',
                    data: {
                        transaction_id,
                        payment_status: 3,
                        platform_coins_added: platformCoinsToAdd,
                        new_balance: newPlatformCoins
                    }
                };
            } catch (ptbError: any) {
                console.error('平台币到账处理失败:', ptbError);
                return {
                    success: false,
                    message: `平台币到账失败: ${ptbError.message}`
                };
            }
        } else if (isGiftOrder) {
            // 礼包购买订单：走礼包发放逻辑（IDIP）
            
            try {
                // 解析 server_url 中的元数据
                const encoded = serverUrl.slice('gift://'.length);
                const decoded = decodeURIComponent(encoded);
                const meta = JSON.parse(decoded || '{}');
                
                // 支持简化字段名（pid/cid/sid）和完整字段名
                const packageId = Number(meta.pid || meta.package_id || meta.packageId);
                const characterUuid = String(meta.cid || meta.character_uuid || meta.characterUuid || '');
                // 🔒 安全限制：强制购买数量为1，防止刷单
                const quantity = 1;
                const serverId = String(meta.sid || meta.server_id || meta.serverId || orderDetail.world_id || 1);
                
                
                if (!packageId || !characterUuid) {
                    console.error('礼包订单参数缺失:', meta);
                    return {
                        success: false,
                        message: '礼包订单参数缺失'
                    };
                }
                
                // 获取礼包信息
                const giftPackage = await ExternalGiftPackageModel.getGiftPackageById(packageId);
                if (!giftPackage) {
                    console.error('礼包不存在, package_id=', packageId);
                    return {
                        success: false,
                        message: '礼包不存在'
                    };
                }
                
                // 检查用户是否可以购买该礼包（时间礼包按主账号周周期限购，其余按角色UUID限购）
                const checkResult = await ExternalGiftPackageModel.checkUserCanPurchase(characterUuid, packageId, quantity, { userId: orderDetail.user_id || 0 });
                if (!checkResult.canPurchase) {
                    console.error('礼包限购检查失败:', checkResult.reason);
                    return {
                        success: false,
                        message: checkResult.reason
                    };
                }

                const isWeeklyLimited = isWeeklyLimitedCategory(giftPackage.category);
                let reservedPeriodKey: string | null = null;
                if (isWeeklyLimited && orderDetail.user_id) {
                    const quotaRes = await ExternalGiftPackageModel.reserveWeeklyLimitQuota({
                        userId: Number(orderDetail.user_id),
                        packageId,
                        maxPerUser: Number(giftPackage.max_per_user || 0),
                        quantity,
                    });
                    if (!quotaRes.reserved) {
                        return {
                            success: false,
                            message: quotaRes.reason || '本周限购已达上限'
                        };
                    }
                    reservedPeriodKey = quotaRes.periodKey;
                }
                
                // 创建礼包购买记录
                const purchaseRecord = {
                    user_id: orderDetail.user_id || 0,
                    thirdparty_uid: characterUuid,
                    mch_order_id: orderDetail.mch_order_id || undefined,
                    package_id: packageId,
                    package_code: giftPackage.package_code,
                    package_name: giftPackage.package_name,
                    quantity,
                    unit_price: Number(giftPackage.price_real_money || 0),
                    total_amount: Number(giftPackage.price_real_money || 0) * quantity,
                    balance_before: 0,
                    balance_after: 0,
                    gift_items: giftPackage.gift_items,
                    status: 'paid' as const,
                    remark: isWeeklyLimited
                        ? `手动到账[周限购:${reservedPeriodKey || ''}](交易:${transaction_id}) - 服务器${serverId}`
                        : `手动到账(交易:${transaction_id}) - 服务器${serverId}`,
                    game_delivery_status: 'waiting' as const
                };
                
                const insertResult = await ExternalGiftPackageModel.createPurchaseRecord(purchaseRecord);
                const purchaseRecordId = (insertResult as any)?.insertId;
                
                // 更新支付记录的 role_id 为角色 UUID
                await PaymentModel.updateByTransactionId(transaction_id, {
                    role_id: characterUuid
                });
                
                // 如果是限量礼包，更新已售数量
                if (giftPackage.is_limited) {
                    await ExternalGiftPackageModel.updatePackageSoldQuantity(packageId, quantity);
                }
                
                // 发放礼包到游戏内（使用 IDIP）
                if (purchaseRecordId) {
                    const deliveryResult = await ExternalGiftPackageModel.deliverPackageToGameViaIDIP(
                        purchaseRecordId,
                        serverId,
                        characterUuid
                    );
                    
                    if (deliveryResult.success) {
                        
                        // 更新订单状态为支付成功(3)
                        await PaymentModel.updateOrderStatus(transaction_id, 3, currentTime, currentTime);
                        
                        return {
                            success: true,
                            message: '支付确认成功，礼包已发放',
                            data: {
                                transaction_id,
                                payment_status: 3,
                                purchase_record_id: purchaseRecordId
                            }
                        };
                    } else {
                        if (reservedPeriodKey && orderDetail.user_id && !(deliveryResult as any).timeout) {
                            await ExternalGiftPackageModel.releaseWeeklyLimitQuota({
                                userId: Number(orderDetail.user_id),
                                packageId,
                                periodKey: reservedPeriodKey,
                                quantity,
                            }).catch(() => {});
                        }
                        console.error('礼包发放失败:', deliveryResult.message);
                        return {
                            success: false,
                            message: `礼包发放失败: ${deliveryResult.message}`
                        };
                    }
                } else {
                    if (reservedPeriodKey && orderDetail.user_id) {
                        await ExternalGiftPackageModel.releaseWeeklyLimitQuota({
                            userId: Number(orderDetail.user_id),
                            packageId,
                            periodKey: reservedPeriodKey,
                            quantity,
                        }).catch(() => {});
                    }
                    return {
                        success: false,
                        message: '创建礼包购买记录失败'
                    };
                }
            } catch (giftError: any) {
                console.error('礼包订单处理失败:', giftError);
                return {
                    success: false,
                    message: `礼包订单处理失败: ${giftError.message}`
                };
            }
        } else {
            // 游戏充值订单：通知游戏服
            // 检查游戏服通知必要参数
            const hasNotifyParams = orderDetail.wuid && orderDetail.server_url;
            
            if (!hasNotifyParams) {
                // 缺少通知参数，无法通知游戏服，确认失败
                
                return {
                    success: false,
                    message: '订单缺少游戏服通知必要参数，无法确认'
                };
            }
            
            try {
                // 调用游戏服通知，直接传入 server_url，函数内部会自动提取端口
                const notifyResult = await notifyGameServer(
                    String(orderDetail.transaction_id || ''),
                    String(orderDetail.wuid || ''),
                    String(orderDetail.server_url || ''),
                    undefined,
                    Number(orderDetail.world_id || 0)
                );
                
                
                if (notifyResult.success) {
                    // 游戏服通知成功，更新订单状态为支付成功(3)
                    await PaymentModel.updateOrderStatus(transaction_id, 3, currentTime, currentTime);
                    
                    return {
                        success: true,
                        message: '支付确认成功',
                        data: {
                            transaction_id,
                            payment_status: 3
                        }
                    };
                } else {
                    // 游戏服通知失败，不设置订单为成功状态
                    console.error('游戏服通知失败，订单确认失败:', notifyResult.message);
                    
                    // 记录错误信息但不更新状态
                    await PaymentModel.updateOrderErrorMsg(transaction_id, `游戏服通知失败: ${notifyResult.message}`);
                    
                    return {
                        success: false,
                        message: `游戏服通知失败: ${notifyResult.message}`
                    };
                }
            } catch (notifyError: any) {
                // 通知异常，不设置订单为成功状态
                console.error('调用游戏服通知异常，订单确认失败:', notifyError);
                
                // 记录错误信息但不更新状态
                await PaymentModel.updateOrderErrorMsg(transaction_id, `游戏服通知异常: ${notifyError.message}`);
                
                return {
                    success: false,
                    message: `游戏服通知异常: ${notifyError.message}`
                };
            }
        }
    } catch (e: any) {
        console.error('确认支付异常:', e);
        throw createError({
            status: e.status || 500,
            message: e.message || '确认支付失败',
        });
    }
}; */

/**
 * SDK支付请求接口 
 * SDK接口: GET/POST /sdkapi/Pay/doPay
 */
export const doPayment = async (evt: H3Event) => {
    try {
        // 兼容 GET/POST：GET 不读取 body，避免 405；POST 尝试读取
        let body: any = {};
        const method = evt.node.req.method?.toUpperCase() || 'GET';
        if (method !== 'GET') {
            try {
                body = await readBody(evt);
            } catch {
                body = {};
            }
        }

        // 获取请求参数 - 同时支持GET query 和 POST body
        const query = getQuery(evt) || {};
        const safeBody = (body && typeof body === 'object') ? body : {};
        const params = { ...query, ...safeBody }; // 以 query 为主，再覆盖 body
        checkPaymentFields(params);

        // Unipay/pay 参数映射 - 按照Java客户端参数格式
        let paymentMethod = typeof params.z === 'string' ? params.z.toLowerCase() : ''; // 支付方式 (zfb, wx, ptb, kf等) → payment_way (转中文)
        const subject = params.b;                 // 原价
        const username = params.f;                // 用户名 → 用于查询user_id
        const wuid = params.x;                    // wuid (外部用户ID)
        const serverId = params.h;                // 服务器ID → world_id
        const gameId = params.j;                  // 游戏ID
        const osType = params.os;                 // 操作系统 (an=Android)
        const subUserId = params.tr;              // 子用户ID → sub_user_id
        const orderId = params.xx;                // 订单号 → mch_order_id
        const deviceImei = params.c;              // 设备IMEI → device
        const appId = params.d;                   // 应用ID → game_code
        const agentId = params.e;                 // 代理ID → channel_code
        let productName = params.k;             // 商品名称 → product_name
        const productDesc = params.l;               // 商品描述 → product_des

        const attachInfo = params.y;              // 附加信息 → transaction_id（若无则退回到 xx）
        const price = params.p;                   // 价格 → amount 真实价格
        let resolvedPrice = price;                // 真实用于入库/下单的金额，礼包订单会被覆盖
        const serverUrl = params.server_url ? String(params.server_url) : '';      // 游戏服务器URL → server_url
        const isGiftOrder = serverUrl.startsWith('gift://');
        const cardProduct = isGiftOrder ? null : getCardProduct(productName);
        if (cardProduct) {
            if (params.cashier_payment !== 'true' || !['wx', 'zfb'].includes(paymentMethod)) {
                return { code: -1, msg: '请在权益中心购买此卡', data: null };
            }
            resolvedPrice = cardProduct.price.toFixed(2);
        }

        const dailyLimitedProducts = new Set([
            'com.tencent.tmgp.hjol.gift_100',
            'com.tencent.tmgp.hjol.gift_300',
            'com.tencent.tmgp.hjol.gift_600',
            'com.tencent.tmgp.hjol.gift_1200',
            'com.tencent.tmgp.hjol.happyshopping_3000',
            'com.tencent.tmgp.hjol.preferential_box_4500',
            'com.tencent.tmgp.hjol.box_600',
            'com.tencent.tmgp.hjol.box_1200',
            'com.tencent.tmgp.hjol.box_1800',
            'com.tencent.tmgp.hjol.box_3000',
            'com.tencent.tmgp.hjol.box_6800',
            'com.tencent.tmgp.hjol.chest_100',
        ]);

        // 如果不是礼包订单，优先从 rechargeConfig.json 获取商品名称
        if (!isGiftOrder && productName) {
            try {
                const { getRechargeProductName } = await import('../utils/rechargeConfig');
                const configName = getRechargeProductName(productName);
                if (configName && configName !== productName) {
                    productName = configName;
                }
            } catch (e) {
                // 忽略错误，使用原始描述
            }
        }
        const isCashierPayment = params.cashier_payment === 'true'; // 是否为收银台支付

        if (!paymentMethod && isGiftOrder) {
            // 礼包订单未显式传支付方式时，默认按平台币支付处理
            paymentMethod = 'ptb';
        }

        let giftOrderContext: {
            packageId: number;
            characterUuid: string;
            quantity: number;
            serverId: string;
            unitPlatformCoins: number;
            unitRealMoney: number;
            totalPlatformCoins: number;
            totalRealMoney: number;
        } | null = null;

        // y 为空或为字符串 'null' 时，用 xx 作为 transaction_id
        // const safeAttach = sanitizeTransactionId(attachInfo, orderId);

        // 参数解析完成

        // 仅用于第三方下单：根据 UA 判断 device（pc/mobile），不影响入库字段
        const uaRaw = evt.node.req.headers['user-agent'] as any;
        const isMobileUA = /android|iphone|ipad|ipod|mobile/i.test(String(uaRaw || '').toLowerCase());
        const deviceForGateway = isMobileUA ? 'mobile' : 'pc';

        // 参数验证
        if (!username || !gameId || !paymentMethod || !productName) {
            setResponseStatus(evt, 200);
            return {
                code: -1,
                msg: "缺少必要参数：用户名、游戏ID、支付方式、商品名称",
                data: null
            };
        }

        // 特殊处理：对于客服支付(kf)，金额可以为空或null
        // 礼包订单金额可由礼包配置计算，因此这里仅对非礼包订单做基础校验
        if (!isGiftOrder && paymentMethod !== 'kf' && (!resolvedPrice || isNaN(parseFloat(resolvedPrice)))) {
            setResponseStatus(evt, 200);
            return {
                code: -1,
                msg: "缺少有效的金额参数",
                data: null
            };
        }

        // 🔒 金额范围验证 - 防止绕过最低/最高金额限制
        if (!isGiftOrder && paymentMethod !== 'kf' && paymentMethod !== 'ptb') {
            try {
                const { GetOpenPaySetting } = await import('../model/paymentSettings');
                const paymentSettings = await GetOpenPaySetting();

                // 查找当前支付方式的配置
                const currentSetting = paymentSettings.find(
                    setting => setting.payment_method === paymentMethod
                );

                if (currentSetting) {
                    const amount = parseFloat(resolvedPrice);
                    const minPrice = currentSetting.MinPrice || 0;
                    const maxPrice = currentSetting.MaxPrice || 999999;

                    if (amount < minPrice || amount > maxPrice) {
                        console.warn('[支付拦截] 金额超出范围:', {
                            paymentMethod,
                            amount,
                            minPrice,
                            maxPrice,
                            username
                        });

                        setResponseStatus(evt, 200);
                        return {
                            code: -12,
                            msg: `支付金额必须在 ¥${minPrice} - ¥${maxPrice} 之间`,
                            data: null
                        };
                    }
                }
            } catch (e) {
                // 验证失败记录日志，但不影响流程（避免误伤）
                console.error('[支付金额验证] 检查失败:', e);
                return {
                    code: -12,
                    msg: `金额查询失败,请再次尝试`,
                    data: null
                };

            }
        }

        // Redis 防重复下单(5秒):仅对非平台币(ptb)生效;优先按 wuid,其次按 subUserId,最后按用户名

        try {
            const redis = getRedisCluster();
            let lockKey = '';

            // 优先级: wuid > subUserId > username
            if (wuid) {
                lockKey = `sdkpay:lock:wuid:${wuid}`;
            } else {
                const rawSubUserId = (subUserId || '').toString().trim();
                const rawUsername = (username || '').toString().trim();
                lockKey = rawSubUserId ? `sdkpay:lock:sub:${rawSubUserId}` : `sdkpay:lock:user:${rawUsername}`;
            }

            if (lockKey) {
                // @ts-ignore ioredis 支持 NX + EX 语义
                const lockOk = await redis.set(lockKey, '1', 'EX', 5, 'NX');
                if (lockOk !== 'OK') {
                    setResponseStatus(evt, 200);
                    return {
                        code: -10,
                        msg: '下单过于频繁,请5秒后再试',
                        data: null
                    };
                }
            }
        } catch (e) {
            // ⚠️ Redis 异常时也要阻止下单,避免绕过限流
            console.error('Redis 限流异常:', e);
            setResponseStatus(evt, 200);
            return {
                code: -13,
                msg: '服务异常,请稍后再试',
                data: null
            };
        }


        // 验证用户是否存在 - 支持主用户名或子用户名查询，同时获取channel_code和game_code
        const user = await sql({
            query: 'SELECT id, platform_coins, game_code, channel_code FROM Users WHERE username = ? OR thirdparty_uid = ?',
            values: [username, username],
        }) as any[];

        if (user.length === 0) {
            setResponseStatus(evt, 200);
            return {
                code: -2,
                msg: "用户不存在",
                data: null
            };
        }

        const userData = user[0];
        const userId = userData.id;
        const userPlatformCoins = parseFloat(userData.platform_coins) || 0;
        const userGameCode = userData.game_code || '';
        const userChannelCode = userData.channel_code || '';

        if (cardProduct) {
            const active = await sql({
                query: `SELECT id FROM MonthlyCards WHERE user_id = ? AND card_type = ? AND is_active = 1
                        AND (expire_date IS NULL OR expire_date >= DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR))
                        LIMIT 1`,
                values: [userId, cardProduct.cardType]
            }) as { id: number }[];
            if (active.length) return { code: -11, msg: '该卡已开通，请勿重复付款', data: null };
        }

        // ⏳ 每日限购：指定礼包每日仅可购买一次
        if (dailyLimitedProducts.has(productDesc)) {
            const limitRows = await sql({
                query: `SELECT COUNT(*) AS cnt
                        FROM PaymentRecords
                        WHERE wuid = ?
                          AND product_des = ?
                          AND payment_status = 3
                          AND DATE(created_at) = CURDATE()`,
                values: [wuid || username, productDesc]
            }) as Array<{ cnt: number }>;

            const purchaseCount = limitRows?.[0]?.cnt || 0;
            if (purchaseCount > 0) {
                setResponseStatus(evt, 200);
                return {
                    code: -15,
                    msg: '该礼包每日限购一次，请明日再试',
                    data: null
                };
            }
        }

        // 直接使用传入的游戏ID，不需要验证Games表

        // 验证并转换子用户ID
        let validatedSubUserId: number | null = null;
        if (subUserId) {
            const subUserIdNum = parseInt(subUserId);
            if (!isNaN(subUserIdNum)) {
                // 验证这个子用户ID是否存在并且属于当前主用户
                const subUser = await sql({
                    query: 'SELECT id FROM SubUsers WHERE id = ? AND parent_user_id = ?',
                    values: [subUserIdNum, userId],
                }) as any[];

                if (subUser.length > 0) {
                    validatedSubUserId = subUserIdNum;
                } else {
                    setResponseStatus(evt, 200);
                    return {
                        code: -3,
                        msg: "子用户不存在或不属于当前主用户",
                        data: null
                    };
                }
            }
        }

        // ========== 礼包订单：提前检查限购 ==========
        if (isGiftOrder) {
            try {
                const { packageId, characterUuid, quantity, serverId: serverIdFromMeta } = parseGiftPaymentMetadata(serverUrl, serverId || 1);
                if ((serverId && Number(serverId) !== Number(serverIdFromMeta))
                    || (params.role_id && String(params.role_id) !== characterUuid)) {
                    throw new Error('礼包角色或收货区服不一致');
                }

                const giftPackage = await ExternalGiftPackageModel.getGiftPackageById(packageId);
                if (!giftPackage) {
                    console.error(`[doPayment] 礼包不存在: package_id=${packageId}`);
                    setResponseStatus(evt, 200);
                    return {
                        code: -11,
                        msg: '礼包不存在',
                        data: null
                    };
                }

                // 检查礼包限购（时间礼包按主账号周周期限购，其余按角色UUID限购）
                const checkResult = await ExternalGiftPackageModel.checkUserCanPurchase(characterUuid, packageId, quantity, { userId });
                if (!checkResult.canPurchase) {
                    console.error(`[doPayment] 礼包限购检查失败: ${checkResult.reason}`);
                    setResponseStatus(evt, 200);
                    return {
                        code: -11,
                        msg: checkResult.reason,
                        data: null
                    };
                }

                const unitPlatformCoins = Number(giftPackage.price_platform_coins || 0);
                const unitRealMoney = Number(giftPackage.price_real_money || 0);
                const totalPlatformCoins = unitPlatformCoins * quantity;
                const totalRealMoney = unitRealMoney * quantity;
                const cashAmountMinor = getGiftPaymentAmountMinor(giftPackage.price_real_money, quantity);
                if (paymentMethod !== 'ptb' && cashAmountMinor === null) {
                    setResponseStatus(evt, 200);
                    return { code: -11, msg: '礼包现金价格配置无效', data: null };
                }

                giftOrderContext = {
                    packageId,
                    characterUuid,
                    quantity,
                    serverId: serverIdFromMeta,
                    unitPlatformCoins,
                    unitRealMoney,
                    totalPlatformCoins,
                    totalRealMoney
                };

                // 根据支付方式选择金额来源：平台币或现金
                if (!paymentMethod) {
                    paymentMethod = 'ptb';
                }

                if (paymentMethod === 'ptb') {
                    resolvedPrice = totalPlatformCoins.toString();
                } else {
                    resolvedPrice = (cashAmountMinor! / 100).toFixed(2);
                }
            } catch (error: any) {
                console.error('[doPayment] 礼包订单解析失败:', error);
                setResponseStatus(evt, 200);
                return { code: -11, msg: '礼包订单参数或价格配置无效', data: null };
            }
        }

        // 支付方式中文映射
        const paymentWayMap: Record<string, string> = {
            'kf': '客服',
            'ptb': '平台币',
            'zfb': '支付宝',
            'wx': '微信',
            'yl': '银联'
        };
        const paymentWayName = paymentWayMap[paymentMethod] || paymentMethod;

        // 统一金额有效性检查：礼包订单使用 resolvedPrice（来自礼包配置）
        const amountNumGlobal = parseFloat(String(resolvedPrice));
        if (paymentMethod !== 'kf' && (!resolvedPrice || isNaN(amountNumGlobal) || amountNumGlobal <= 0)) {
            setResponseStatus(evt, 200);
            return {
                code: -1,
                msg: "支付金额必须大于0",
                data: null
            };
        }

        // ── 订单类型判定 ──────────────────────────────────────────────────
        // 1. 礼包订单：server_url 以 gift:// 开头（已有 isGiftOrder）
        // 2. 平台币充值：商品名含「平台币/充值/ptb」或 server_url 含「cashier」
        // 3. 月卡/终身卡：专用收银台发起，cashier_payment=true 且商品名含「月卡/终身卡」
        // 4. 普通商品充值：走 rechargeConfig 价格校验
        const normalizedProductNameForType = String(productName || '').toLowerCase();
        const isPlatformCoinRecharge = normalizedProductNameForType.includes('平台币')
            || normalizedProductNameForType.includes('充值')
            || normalizedProductNameForType.includes('ptb')
            || serverUrl.includes('cashier');
        // 月卡 / 终身卡订单：前端传 cashier_payment=true，且商品名明确匹配
        const isCardOrder = cardProduct !== null;

        // 读取商品配置并强校验价格：礼包 / 平台币充值 / 月卡终身卡 均跳过 rechargeConfig 校验
        if (!isGiftOrder && !isPlatformCoinRecharge && !isCardOrder) {
            try {
                const productKey = productDesc || productName || '';
                const { getRechargeConfig } = await import('../utils/rechargeConfig');
                const cfg = productKey ? getRechargeConfig(productKey) : null;
                const cfgPrice = cfg && typeof (cfg as any).price === 'number' ? Number((cfg as any).price) : NaN;

                // 配置缺失或价格无效，直接拒绝
                if (!cfg || isNaN(cfgPrice) || cfgPrice <= 0) {
                    setResponseStatus(evt, 200);
                    return {
                        code: -10,
                        msg: '商品价格配置缺失或无效',
                        data: null
                    };
                }

                // 所有支付方式（含平台币）都要求金额与配置价一致
                if (Math.abs(amountNumGlobal - cfgPrice) > 0.001) {
                    setResponseStatus(evt, 200);
                    return {
                        code: -10,
                        msg: '支付金额与商品配置不一致',
                        data: null
                    };
                }
            } catch (e) {
                console.warn('[doPayment] 金额与配置校验异常:', e);
            }
        }

        // 处理不同支付方式
        if (paymentMethod === 'kf') {
            // 客服支付 - 检查订单是否存在，存在则更新，不存在则插入
            // const transactionId = safeAttach || `kf_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            // if (safeAttach) {
            //     const existingRecord = await PaymentModel.detailByTransId(safeAttach);

            //     if (existingRecord) {
            //         // 记录存在，执行更新
            //         // 📸 获取用户当前平台币余额
            //         let currentPtbBalance = 0;
            //         try {
            //             const userBalance = await sql({
            //                 query: 'SELECT platform_coins FROM Users WHERE id = ?',
            //                 values: [userId]
            //             }) as any[];
            //             if (userBalance.length > 0) {
            //                 currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
            //             }
            //         } catch (err) {
            //             console.warn('获取用户平台币余额失败:', err);
            //         }

            //         const updateData: Partial<Payment> = {
            //             user_id: userId,
            //             sub_user_id: validatedSubUserId,
            //             payment_way: paymentWayName,
            //             product_name: productName,
            //             product_des: productDesc || '',
            //             amount: price ? parseFloat(price) : 0,
            //             mch_order_id: orderId || '',
            //             channel_code: userChannelCode,
            //             game_code: userGameCode,
            //             payment_status: 1,
            //             // 非平台币支付也记录平台币快照
            //             ptb_before: currentPtbBalance,
            //             ptb_change: 0,
            //             ptb_after: currentPtbBalance
            //         } as any;

            //         await PaymentModel.updateByTransactionId(safeAttach, updateData);
            //         console.log("客服支付记录已更新:", safeAttach);

            //         // 获取系统配置中的客服订单URL
            //         const systemConfig = await getSystemConfig();
            //         const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
            //         const kefuOrderUrl = systemConfig.kefu_order_url || `${baseUrl}/user/customer-service-payment`;

            //         setResponseStatus(evt, 200);
            //         return {
            //             code: 1,
            //             msg: "订单已更新并提交客服处理",
            //             data: `${kefuOrderUrl}?transaction_id=${safeAttach}`
            //         };
            //     }
            // }

            // // 记录不存在，执行插入
            // // 📸 获取用户当前平台币余额（用于快照记录）
            // let currentPtbBalance = 0;
            // try {
            //     const userBalance = await sql({
            //         query: 'SELECT platform_coins FROM Users WHERE id = ?',
            //         values: [userId]
            //     }) as any[];
            //     if (userBalance.length > 0) {
            //         currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
            //     }
            // } catch (err) {
            //     console.warn('获取用户平台币余额失败:', err);
            // }

            // const paymentData: Payment = {
            //     user_id: userId,
            //     sub_user_id: validatedSubUserId,
            //     role_id: '',
            //     transaction_id: transactionId,
            //     wuid: wuid || username,
            //     payment_way: paymentWayName,
            //     payment_id: 0,
            //     world_id: serverId ? parseInt(serverId) : 1,
            //     product_name: productName,
            //     product_des: productDesc || '',
            //     ip: '',
            //     amount: price ? parseFloat(price) : 0,
            //     mch_order_id: orderId || '',
            //     msg: '',
            //     server_url: serverUrl || '',
            //     device: deviceImei || '',
            //     channel_code: userChannelCode,
            //     game_code: userGameCode,
            //     payment_status: 1,
            //     // 客服支付也记录平台币快照（无变化）
            //     ptb_before: currentPtbBalance,
            //     ptb_change: 0,
            //     ptb_after: currentPtbBalance
            // } as any;

            // await PaymentModel.insert(paymentData);
            // console.log("客服支付记录已插入:", transactionId);

            // // 获取系统配置中的客服订单URL
            // const systemConfig = await getSystemConfig();
            // const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
            // const kefuOrderUrl = systemConfig.kefu_order_url || `${baseUrl}/user/customer-service-payment`;

            // setResponseStatus(evt, 200);
            // return {
            //     code: 1,
            //     msg: "订单已提交客服处理",
            //     data: `${kefuOrderUrl}?transaction_id=${transactionId}`
            // };

        } else if (paymentMethod === 'ptb') {
            // 平台币支付 - 检查订单是否存在，存在则更新并扣款，不存在则插入并扣款
            const amountNum = parseFloat(String(resolvedPrice));
            const transactionId = `ptb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            const resolvedWorldIdSource = giftOrderContext?.serverId ?? serverId;
            const parsedWorldId = resolvedWorldIdSource ? parseInt(String(resolvedWorldIdSource), 10) : 1;
            const safeWorldId = Number.isNaN(parsedWorldId) ? 1 : parsedWorldId;
            const resolvedRoleId = giftOrderContext?.characterUuid || (wuid ? String(wuid) : '');

            // 如果有 attachInfo，先检查订单是否存在
            // if (safeAttach) {
            //     const existingRecord = await PaymentModel.detailByTransId(safeAttach);

            //     if (existingRecord) {
            //         // 记录存在，先更新订单信息，然后执行扣款
            //         const updateData: Partial<Payment> = {
            //             user_id: userId,
            //             sub_user_id: validatedSubUserId,
            //             role_id: resolvedRoleId || existingRecord.role_id, // 优先使用新的 role_id
            //             wuid: wuid || existingRecord.wuid || username, // 更新 wuid
            //             payment_way: paymentWayName,
            //             world_id: safeWorldId, // 更新 world_id，使用请求中的服务器ID
            //             product_name: productName,
            //             product_des: productDesc || '',
            //             amount: amountNum,
            //             mch_order_id: orderId || '',
            //             channel_code: userChannelCode,
            //             game_code: userGameCode,
            //             payment_status: 1 // 先设置为处理中
            //         };

            //         await PaymentModel.updateByTransactionId(safeAttach, updateData);
            //         console.log("平台币支付记录已更新:", safeAttach);

            //         // 执行平台币扣款
            //         const deductResult = await deductPlatformCoinsForPayment(
            //             userId, 
            //             amountNum, 
            //             safeAttach, 
            //             updateData,
            //             wuid || username
            //         );

            //         setResponseStatus(evt, 200);
            //         if (deductResult.success) {
            //             // 获取系统配置中的支付成功URL
            //             const systemConfig = await getSystemConfig();
            //             const baseUrl = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000');
            //             const notifyBase = baseUrl.replace(/\/+$/, '');
            //             const paySucUrl = systemConfig.pay_suc_url || `${baseUrl}/user/payment-success`;

            //             return {
            //                 code: deductResult.code,
            //                 msg: deductResult.msg,
            //                 data: `${paySucUrl}?transaction_id=${safeAttach}`
            //             };
            //         } else {
            //             return {
            //                 code: deductResult.code,
            //                 msg: deductResult.msg,
            //                 data: deductResult.data  // 如果余额不足，这里会包含登录链接
            //             };
            //         }
            //     }
            //     // 如果 safeAttach 存在但订单不存在，使用 safeAttach 作为 transactionId 创建新订单
            //     // 注意：这里不加 else，继续往下执行创建订单的逻辑
            // }

            // 创建新订单（包括 safeAttach 不存在，或者 safeAttach 存在但订单不存在的情况）
            {
                // 先查询用户当前余额
                const userBalanceResult = await sql({
                    query: 'SELECT platform_coins FROM Users WHERE id = ?',
                    values: [userId]
                }) as any[];
                const currentPtbBalance = userBalanceResult.length > 0 ? parseFloat(userBalanceResult[0].platform_coins) || 0 : 0;

                const paymentData: Payment = {
                    user_id: userId,
                    sub_user_id: validatedSubUserId,
                    role_id: resolvedRoleId || '',
                    transaction_id: transactionId,
                    wuid: wuid || username,
                    payment_way: paymentWayName,
                    payment_id: 0,
                    world_id: safeWorldId,
                    product_name: productName,
                    product_des: productDesc || '',
                    ip: '',
                    amount: amountNum,
                    mch_order_id: orderId || '',
                    msg: '',
                    server_url: serverUrl || '',
                    device: deviceImei || '',
                    channel_code: userChannelCode,
                    game_code: userGameCode,
                    payment_status: 0, // 待支付
                    ptb_before: currentPtbBalance  // 只设置扣款前余额
                    // ptb_change 和 ptb_after 在扣款时才设置
                } as any;
                await PaymentModel.insert(paymentData);

                const deductResult = await deductPlatformCoinsForPayment(
                    userId,
                    amountNum,
                    transactionId,
                    paymentData,
                    wuid || username
                );

                setResponseStatus(evt, 200);
                if (deductResult.success) {
                    const systemConfig = await getSystemConfig();
                    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
                    const paySucUrl = systemConfig.pay_suc_url || `${baseUrl}/user/payment-success`;
                    const successParams = new URLSearchParams({
                        amount: amountNum.toString(),
                        product_name: productName,
                        payment_method: 'ptb',
                        transaction_id: transactionId,
                        payment_time: new Date().toISOString()
                    });
                    const successUrl = `${paySucUrl}?${successParams.toString()}`;
                    return { code: deductResult.code, msg: deductResult.msg, data: successUrl };
                } else {
                    return { code: deductResult.code, msg: deductResult.msg, data: deductResult.data };
                }
            }
        } else if (paymentMethod === 'zfb') {
            // 支付宝支付
            const amountNum = parseFloat(String(resolvedPrice));
            // ★ 优先复用客户端预生成的 ID（y/xx 字段），保证 transaction_id = outTradeNo = extParam 三处一致
            //   若客户端未传或格式异常，服务端兜底生成
            const transactionId = sanitizeTransactionId(attachInfo || orderId, `zfb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`);

            // // 如果有 attachInfo，先检查订单是否存在
            // if (safeAttach) {
            //     const existingRecord = await PaymentModel.detailByTransId(safeAttach);

            //     if (existingRecord) {
            //         // 记录存在，执行更新
            //         // 📸 获取用户当前平台币余额
            //         let currentPtbBalance = 0;
            //         try {
            //             const userBalance = await sql({
            //                 query: 'SELECT platform_coins FROM Users WHERE id = ?',
            //                 values: [userId]
            //             }) as any[];
            //             if (userBalance.length > 0) {
            //                 currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
            //             }
            //         } catch (err) {
            //             console.warn('获取用户平台币余额失败:', err);
            //         }

            //         const updateData: Partial<Payment> = {
            //             user_id: userId,
            //             sub_user_id: validatedSubUserId,
            //             payment_way: paymentWayName,
            //             product_name: productName,
            //             product_des: productDesc || '',
            //             amount: amountNum,
            //             mch_order_id: orderId || '',
            //             channel_code: userChannelCode,
            //             game_code: userGameCode,
            //             payment_status: 1,
            //             // 非平台币支付也记录平台币快照
            //             ptb_before: currentPtbBalance,
            //             ptb_change: 0,
            //             ptb_after: currentPtbBalance
            //         } as any;

            //         await PaymentModel.updateByTransactionId(safeAttach, updateData);
            //         console.log("支付宝支付记录已更新:", safeAttach);

            //         // 记录已存在且已更新，直接调用支付接口
            //         try {
            //             // 获取系统配置
            //             const systemConfig = await getSystemConfig();
            //             const baseUrl = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000');
            //             const notifyBase = baseUrl.replace(/\/+$/, '');

            //             // 调用支付宝支付接口
            //             const thirdPartyResult = await callThirdPartyPayment({
            //                 type: 'alipay',
            //                 out_trade_no: existingRecord.mch_order_id || orderId || `zfb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            //                 name: productName,
            //                 money: amountNum.toString(),
            //                 notify_url: `${notifyBase}/api/payment/${isCashierPayment ? 'cashier-notify' : 'third-party-notify'}`,
            //                 return_url: `${systemConfig.pay_suc_url}?transaction_id=${safeAttach}`,
            //                 clientip: normalizeIPAddress(
            //                     evt.node.req.headers['x-forwarded-for'] as string || 
            //                     evt.node.req.headers['x-real-ip'] as string || 
            //                     evt.node.req.socket.remoteAddress || '127.0.0.1'
            //                 ),
            //                 device: deviceForGateway,
            //                 param: safeAttach
            //             }, { paymentMethod, agentId, appId, gameId });

            //             if (thirdPartyResult.code === 1) {
            //                 // 支付接口调用成功，更新订单状态为处理中
            //                 await PaymentModel.updateOrderStatus(safeAttach, 1);
            //                 // 用第三方返回的 trade_no 覆盖本地 mch_order_id
            //                 if (thirdPartyResult.trade_no) {
            //                     await PaymentModel.updateByTransactionId(safeAttach, { mch_order_id: thirdPartyResult.trade_no });
            //                 }

            //                 // 处理返回的数据
            //                 let returnData = null;
            //                 if (thirdPartyResult.qrcode) {
            //                     // 如果有二维码，返回二维码页面URL
            //                     const systemConfig = await getSystemConfig();
            //                     const qrBase = systemConfig.qrcode_url || `${process.env.BASE_URL || 'http://localhost:3000'}/user/qrcode`;
            //                     returnData = `${qrBase}?transaction_id=${safeAttach}&qrcode=${encodeURIComponent(thirdPartyResult.qrcode)}`;
            //                 } else {
            //                     // 其他情况返回原始数据
            //                     returnData = thirdPartyResult.payurl || thirdPartyResult.urlscheme || null;
            //                 }

            //                 setResponseStatus(evt, 200);
            //                 return {
            //                     code: 1,
            //                     msg: "支付宝支付订单更新成功",
            //                     data: returnData
            //                 };
            //             } else {
            //                 // 支付接口调用失败，更新订单状态为失败
            //                 await PaymentModel.updateOrderStatus(safeAttach, 2);

            //                 setResponseStatus(evt, 200);
            //                 return {
            //                     code: -6,
            //                     msg: thirdPartyResult.msg || "支付宝支付接口调用失败",
            //                     data: null,
            //                     thirdParty: !!thirdPartyResult.thirdParty
            //                 };
            //             }

            //         } catch (error: any) {
            //             // 接口调用异常，更新订单状态为失败
            //             await PaymentModel.updateOrderStatus(safeAttach, 2);

            //             console.error('支付宝支付接口调用异常:', error);
            //             setResponseStatus(evt, 200);
            //             return {
            //                 code: -7,
            //                 msg: error.message || "支付宝支付接口调用失败",
            //                 data: null,
            //                 thirdParty: !!(error && error.thirdParty)
            //             };
            //         }
            //     }
            // }

            // 记录不存在，执行插入
            // 生成商户订单号
            const mchOrderId = isGiftOrder || cardProduct ? transactionId : orderId || `zfb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            // 预先获取渠道ID
            const { channelId: zfbChannelId } = await selectProviderBySystemParam(amountNum, 'zfb', transactionId);

            // 📸 获取用户当前平台币余额（用于快照记录）
            let currentPtbBalance = 0;
            try {
                const userBalance = await sql({
                    query: 'SELECT platform_coins FROM Users WHERE id = ?',
                    values: [userId]
                }) as any[];
                if (userBalance.length > 0) {
                    currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
                }
            } catch (err) {
                console.warn('获取用户平台币余额失败:', err);
            }

            // 创建支付记录
            const paymentData: Payment = {
                user_id: userId,
                sub_user_id: validatedSubUserId,
                role_id: '',
                transaction_id: transactionId,
                wuid: wuid || username,
                payment_way: paymentWayName,
                payment_id: parseInt(zfbChannelId) || 0,  // 保存渠道ID到payment_id
                world_id: serverId ? parseInt(serverId) : 1,
                product_name: productName,
                product_des: productDesc || '',
                ip: '',
                amount: amountNum,
                mch_order_id: mchOrderId,
                msg: '',
                server_url: serverUrl || '',
                device: deviceImei || '',
                channel_code: userChannelCode,
                game_code: userGameCode,
                payment_status: 0,
                // 非平台币支付也记录平台币快照（无变化）
                ptb_before: currentPtbBalance,
                ptb_change: 0,
                ptb_after: currentPtbBalance
            } as any;

            await PaymentModel.insert(paymentData);

            // 调用支付宝支付接口
            try {
                // 获取系统配置
                const systemConfig = await getSystemConfig();
                const baseUrl = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000');

                // 调用支付宝支付接口
                const thirdPartyResult = await callThirdPartyPayment({
                    type: 'alipay',
                    out_trade_no: mchOrderId,
                    name: productName,
                    money: amountNum.toString(),
                    notify_url: `${(baseUrl).replace(/\/+$/, '')}/api/payment/${isCashierPayment ? 'cashier-notify' : 'third-party-notify'}`,
                    return_url: `${systemConfig.pay_suc_url}?transaction_id=${transactionId}`,
                    clientip: normalizeIPAddress(
                        evt.node.req.headers['x-forwarded-for'] as string ||
                        evt.node.req.headers['x-real-ip'] as string ||
                        evt.node.req.socket.remoteAddress || '127.0.0.1'
                    ),
                    device: deviceForGateway,
                    param: transactionId
                }, { paymentMethod, agentId, appId, gameId }, isGiftOrder || cardProduct ? zfbChannelId : undefined);

                if (thirdPartyResult.code === 1) {
                    // 支付接口调用成功，更新订单状态为处理中
                    await PaymentModel.updateOrderStatus(transactionId, 1);
                    // 用第三方返回的 trade_no 覆盖本地 mch_order_id
                    if (thirdPartyResult.trade_no) {
                        await PaymentModel.updateByTransactionId(transactionId, { mch_order_id: thirdPartyResult.trade_no });
                    }

                    // 处理返回的数据
                    let returnData = null;
                    if (thirdPartyResult.qrcode) {
                        // 如果有二维码，返回二维码页面URL
                        const systemConfig = await getSystemConfig();
                        const qrBase = systemConfig.qrcode_url || `${process.env.BASE_URL || 'http://localhost:3000'}/user/qrcode`;
                        returnData = `${qrBase}?transaction_id=${transactionId}&qrcode=${encodeURIComponent(thirdPartyResult.qrcode)}`;
                    } else {
                        // 其他情况返回原始数据
                        returnData = thirdPartyResult.payurl || thirdPartyResult.urlscheme || null;
                    }

                    setResponseStatus(evt, 200);
                    return {
                        code: 1,
                        msg: "支付宝支付订单创建成功",
                        data: returnData
                    };
                } else {
                    // 支付接口调用失败，更新订单状态为失败
                    await PaymentModel.updateOrderStatus(transactionId, 2);

                    setResponseStatus(evt, 200);
                    return {
                        code: -6,
                        msg: thirdPartyResult.msg || "支付宝支付接口调用失败",
                        data: null
                    };
                }

            } catch (error: any) {
                // 接口调用异常，更新订单状态为失败
                await PaymentModel.updateOrderStatus(transactionId, 2);

                console.error('支付宝支付接口调用异常:', error);
                setResponseStatus(evt, 200);
                return {
                    code: -7,
                    msg: error.message || "支付宝支付接口调用失败",
                    data: null
                };
            }

        } else if (paymentMethod === 'wx') {
            // 微信支付
            const amountNum = parseFloat(String(resolvedPrice));
            const transactionId = `wx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            // 如果有 attachInfo，先检查订单是否存在
            // if (safeAttach) {
            //     const existingRecord = await PaymentModel.detailByTransId(safeAttach);

            //     if (existingRecord) {
            //         // 记录存在，执行更新
            //         // 📸 获取用户当前平台币余额
            //         let currentPtbBalance = 0;
            //         try {
            //             const userBalance = await sql({
            //                 query: 'SELECT platform_coins FROM Users WHERE id = ?',
            //                 values: [userId]
            //             }) as any[];
            //             if (userBalance.length > 0) {
            //                 currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
            //             }
            //         } catch (err) {
            //             console.warn('获取用户平台币余额失败:', err);
            //         }

            //         const updateData: Partial<Payment> = {
            //             user_id: userId,
            //             sub_user_id: validatedSubUserId,
            //             payment_way: paymentWayName,
            //             product_name: productName,
            //             product_des: productDesc || '',
            //             amount: amountNum,
            //             mch_order_id: orderId || '',
            //             channel_code: userChannelCode,
            //             game_code: userGameCode,
            //             payment_status: 1,
            //             // 非平台币支付也记录平台币快照
            //             ptb_before: currentPtbBalance,
            //             ptb_change: 0,
            //             ptb_after: currentPtbBalance
            //         } as any;

            //         await PaymentModel.updateByTransactionId(safeAttach, updateData);
            //         console.log("微信支付记录已更新:", safeAttach);

            //         // 记录已存在且已更新，直接调用支付接口
            //         try {
            //             // 获取系统配置
            //             const systemConfig = await getSystemConfig();
            //             const baseUrl = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000');
            //             const notifyBase = baseUrl.replace(/\/+$/, '');
            //             // 调用微信支付接口
            //             const thirdPartyResult = await callThirdPartyPayment({
            //                 type: 'wxpay',
            //                 out_trade_no: existingRecord.mch_order_id || orderId || `wx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            //                 name: productName,
            //                 money: amountNum.toString(),
            //                 notify_url: `${notifyBase}/api/payment/${isCashierPayment ? 'cashier-notify' : 'third-party-notify'}`,
            //                 return_url: `${systemConfig.pay_suc_url}?transaction_id=${safeAttach}`,
            //                 clientip: normalizeIPAddress(
            //                     evt.node.req.headers['x-forwarded-for'] as string || 
            //                     evt.node.req.headers['x-real-ip'] as string || 
            //                     evt.node.req.socket.remoteAddress || '127.0.0.1'
            //                 ),
            //                 device: deviceForGateway,
            //                 param: safeAttach
            //             }, { paymentMethod, agentId, appId, gameId });

            //             if (thirdPartyResult.code === 1) {
            //                 // 支付接口调用成功，更新订单状态为处理中
            //                 await PaymentModel.updateOrderStatus(safeAttach, 1);
            //                 // 用第三方返回的 trade_no 覆盖本地 mch_order_id
            //                 if (thirdPartyResult.trade_no) {
            //                     await PaymentModel.updateByTransactionId(safeAttach, { mch_order_id: thirdPartyResult.trade_no });
            //                 }

            //                 // 处理返回的数据
            //                 let returnData = null;
            //                 if (thirdPartyResult.qrcode) {
            //                     // 如果有二维码，返回二维码页面URL
            //                     const systemConfig = await getSystemConfig();
            //                     const qrBase = systemConfig.qrcode_url || `${process.env.BASE_URL || 'http://localhost:3000'}/user/qrcode`;
            //                     returnData = `${qrBase}?transaction_id=${safeAttach}&qrcode=${encodeURIComponent(thirdPartyResult.qrcode)}`;
            //                 } else {
            //                     // 其他情况返回原始数据
            //                     returnData = thirdPartyResult.payurl || thirdPartyResult.urlscheme || null;
            //                 }

            //                 setResponseStatus(evt, 200);
            //                 return {
            //                     code: 1,
            //                     msg: "微信支付订单更新成功",
            //                     data: returnData
            //                 };
            //             } else {
            //                 // 支付接口调用失败，更新订单状态为失败
            //                 await PaymentModel.updateOrderStatus(safeAttach, 2);

            //                 setResponseStatus(evt, 200);
            //                 return {
            //                     code: -6,
            //                     msg: thirdPartyResult.msg || "微信支付接口调用失败",
            //                     data: null,
            //                     thirdParty: !!thirdPartyResult.thirdParty
            //                 };
            //             }

            //         } catch (error: any) {
            //             // 接口调用异常，更新订单状态为失败
            //             await PaymentModel.updateOrderStatus(safeAttach, 2);

            //             console.error('微信支付接口调用异常:', error);
            //             setResponseStatus(evt, 200);
            //             return {
            //                 code: -7,
            //                 msg: error.message || "微信支付接口调用失败",
            //                 data: null,
            //                 thirdParty: !!(error && error.thirdParty)
            //             };
            //         }
            //     }
            // }

            // 记录不存在，执行插入
            // 生成商户订单号
            const mchOrderId = isGiftOrder || cardProduct ? transactionId : orderId || `wx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            // 预先获取渠道ID
            const { channelId: wxChannelId } = await selectProviderBySystemParam(amountNum, 'wx', transactionId);

            // 📸 获取用户当前平台币余额（用于快照记录）
            let currentPtbBalance = 0;
            try {
                const userBalance = await sql({
                    query: 'SELECT platform_coins FROM Users WHERE id = ?',
                    values: [userId]
                }) as any[];
                if (userBalance.length > 0) {
                    currentPtbBalance = parseFloat(userBalance[0].platform_coins) || 0;
                }
            } catch (err) {
                console.warn('获取用户平台币余额失败:', err);
            }

            // 创建支付记录
            const paymentData: Payment = {
                user_id: userId,
                sub_user_id: validatedSubUserId,
                role_id: '',
                transaction_id: transactionId,
                wuid: wuid || username,
                payment_way: paymentWayName,
                payment_id: parseInt(wxChannelId) || 0,  // 保存渠道ID到payment_id
                world_id: serverId ? parseInt(serverId) : 1,
                product_name: productName,
                product_des: productDesc || '',
                ip: '',
                amount: amountNum,
                mch_order_id: mchOrderId,
                msg: '',
                server_url: serverUrl || '',
                device: deviceImei || '',
                channel_code: userChannelCode,
                game_code: userGameCode,
                payment_status: 0,
                // 微信支付也记录平台币快照（无变化）
                ptb_before: currentPtbBalance,
                ptb_change: 0,
                ptb_after: currentPtbBalance
            } as any;

            await PaymentModel.insert(paymentData);

            // 调用微信支付接口
            try {
                // 获取系统配置
                const systemConfig = await getSystemConfig();
                const baseUrl = (systemConfig.notify_url || process.env.BASE_URL || 'http://localhost:3000');
                const notifyBase = baseUrl.replace(/\/+$/, '');

                // 调用微信支付接口
                const thirdPartyResult = await callThirdPartyPayment({
                    type: 'wxpay',
                    out_trade_no: mchOrderId,
                    name: productName,
                    money: amountNum.toString(),
                    notify_url: `${notifyBase}/api/payment/${isCashierPayment ? 'cashier-notify' : 'third-party-notify'}`,
                    return_url: `${systemConfig.pay_suc_url}?transaction_id=${transactionId}`,
                    clientip: normalizeIPAddress(
                        evt.node.req.headers['x-forwarded-for'] as string ||
                        evt.node.req.headers['x-real-ip'] as string ||
                        evt.node.req.socket.remoteAddress || '127.0.0.1'
                    ),
                    device: deviceForGateway,
                    param: transactionId
                }, { paymentMethod, agentId, appId, gameId }, isGiftOrder || cardProduct ? wxChannelId : undefined);

                if (thirdPartyResult.code === 1) {
                    // 支付接口调用成功，更新订单状态为处理中
                    await PaymentModel.updateOrderStatus(transactionId, 1);
                    // 用第三方返回的 trade_no 覆盖本地 mch_order_id
                    if (thirdPartyResult.trade_no) {
                        await PaymentModel.updateByTransactionId(transactionId, { mch_order_id: thirdPartyResult.trade_no });
                    }

                    // 处理返回的数据
                    let returnData = null;
                    if (thirdPartyResult.qrcode) {
                        // 如果有二维码，返回二维码页面URL
                        const systemConfig = await getSystemConfig();
                        const qrBase = systemConfig.qrcode_url || `${process.env.BASE_URL || 'http://localhost:3000'}/user/qrcode`;
                        returnData = `${qrBase}?transaction_id=${transactionId}&qrcode=${encodeURIComponent(thirdPartyResult.qrcode)}`;
                    } else {
                        // 其他情况返回原始数据
                        returnData = thirdPartyResult.payurl || thirdPartyResult.urlscheme || null;
                    }

                    setResponseStatus(evt, 200);
                    return {
                        code: 1,
                        msg: "微信支付订单创建成功",
                        data: returnData
                    };
                } else {
                    // 支付接口调用失败，更新订单状态为失败
                    await PaymentModel.updateOrderStatus(transactionId, 2);

                    setResponseStatus(evt, 200);
                    return {
                        code: -6,
                        msg: thirdPartyResult.msg || "微信支付接口调用失败",
                        data: null
                    };
                }

            } catch (error: any) {
                // 接口调用异常，更新订单状态为失败
                await PaymentModel.updateOrderStatus(transactionId, 2);

                console.error('微信支付接口调用异常:', error);
                setResponseStatus(evt, 200);
                return {
                    code: -7,
                    msg: error.message || "微信支付接口调用失败",
                    data: null
                };
            }
        } else {
            // 不支持的支付方式
            console.error('不支持的支付方式:', paymentMethod);
            setResponseStatus(evt, 200);
            return {
                code: -8,
                msg: `不支持的支付方式: ${paymentMethod}`,
                data: null
            };
        }

    } catch (e: any) {
        console.error("支付请求异常:", e);
        setResponseStatus(evt, 200);
        return {
            code: -999,
            msg: e.message || "支付请求失败",
            data: null
        };
    }
};

// 第三方支付接口配置将从系统参数中动态获取

/**
 * 生成MD5签名
 */
function generateMD5Sign(params: Record<string, any>, key: string): string {
    // 过滤空值和sign字段
    const filteredParams = Object.keys(params)
        .filter(k => params[k] !== '' && params[k] !== null && params[k] !== undefined && k !== 'sign' && k !== 'sign_type')
        .sort()
        .reduce((obj, k) => {
            obj[k] = params[k];
            return obj;
        }, {} as Record<string, any>);

    // 构建签名字符串
    const signString = Object.keys(filteredParams)
        .map(k => `${k}=${filteredParams[k]}`)
        .join('&') + key;

    // 避免打印完整签名串

    return crypto.createHash('md5').update(signString).digest('hex');
}

/**
 * 修复支付方式字段 - 从回调参数推断正确的支付方式
 */
async function fixPaymentWay(localOrder: any, callbackBody: any, requestId: string) {
    if (!localOrder.payment_way || localOrder.payment_way === '未知') {
        let inferredPaymentWay = null;

        // 从回调类型推断支付方式
        if (callbackBody.type === 'alipay') {
            inferredPaymentWay = '支付宝';
        } else if (callbackBody.type === 'wxpay') {
            inferredPaymentWay = '微信';
        } else if (callbackBody.type === 'bank') {
            inferredPaymentWay = '银联';
        }

        // 从订单号前缀推断支付方式
        if (!inferredPaymentWay && localOrder.transaction_id) {
            if (localOrder.transaction_id.startsWith('zfb_')) {
                inferredPaymentWay = '支付宝';
            } else if (localOrder.transaction_id.startsWith('wx_')) {
                inferredPaymentWay = '微信';
            } else if (localOrder.transaction_id.startsWith('ptb_')) {
                inferredPaymentWay = '平台币';
            } else if (localOrder.transaction_id.startsWith('kf_')) {
                inferredPaymentWay = '客服';
            }
        }

        // 从商户订单号前缀推断支付方式
        if (!inferredPaymentWay && localOrder.mch_order_id) {
            if (localOrder.mch_order_id.startsWith('zfb_')) {
                inferredPaymentWay = '支付宝';
            } else if (localOrder.mch_order_id.startsWith('wx_')) {
                inferredPaymentWay = '微信';
            } else if (localOrder.mch_order_id.startsWith('ptb_')) {
                inferredPaymentWay = '平台币';
            } else if (localOrder.mch_order_id.startsWith('kf_')) {
                inferredPaymentWay = '客服';
            }
        }

        if (inferredPaymentWay) {
            await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                payment_way: inferredPaymentWay
            });
        } else {
        }
    }
}

/**
 * 调用第三方支付接口
 */
import { executePaymentByChannelId, executePaymentBySystemParam, selectProviderBySystemParam, type RoutingContext, type ThirdPartyRequest } from '../utils/paymentGateways';

async function callThirdPartyPayment(paymentData: ThirdPartyRequest, _ctx: RoutingContext, channelId?: string) {
    if (channelId) return executePaymentByChannelId(channelId, paymentData);
    // 根据系统参数 payment 选择网关参数集与方法
    return await executePaymentBySystemParam(paymentData);
}

async function processGiftOrder(
    localOrder: Payment,
    requestId: string,
    paymentEvidence: { kind: 'platform-coins' } | { kind: 'cash'; amount: unknown },
    tradeNo?: string,
): Promise<boolean> {
    const serverUrlRaw = String(localOrder.server_url || '');
    if (!serverUrlRaw.startsWith('gift://')) {
        return false;
    }

    const isPlatformCoinPayment = paymentEvidence.kind === 'platform-coins';
    const cashGift = paymentEvidence.kind === 'cash' ? await validateCashGiftPayment(localOrder, paymentEvidence.amount) : null;

    if (isPlatformCoinPayment && (localOrder.msg || '').startsWith('GIFT_')) {
        return true;
    }

    let reservedPeriodKey: string | null = null;
    let reservedPackageId = 0;

    try {
        const { packageId, characterUuid, quantity, serverId } = cashGift
            || parseGiftPaymentMetadata(serverUrlRaw, localOrder.world_id || 1);
        const giftPackage = cashGift?.giftPackage || await ExternalGiftPackageModel.getGiftPackageById(packageId);
        if (!giftPackage) {
            console.error(`[${requestId}] 礼包不存在, package_id=${packageId}`);
            await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                msg: 'GIFT_ERROR:礼包不存在'
            });
            return true;
        }

        if (!isPlatformCoinPayment) {
            const claim = await sql({
                query: `UPDATE PaymentRecords SET payment_status = 3, msg = 'GIFT_PROCESSING', callback_at = ?
                        WHERE transaction_id = ? AND payment_status <> 3
                          AND (msg IS NULL OR (msg NOT LIKE 'GIFT_%' AND msg <> '礼包发放成功'))`,
                values: [getCurrentFormattedTime(), localOrder.transaction_id],
            }) as { affectedRows: number };
            if (claim.affectedRows !== 1) return true;

            try {
                if (await getSystemParam('payment_routing_enabled', 'false') === 'true') {
                    const { getOrderRuleMapping, incrementRedisUsedQuota } = await import('../model/paymentRouting');
                    const ruleId = await getOrderRuleMapping(localOrder.transaction_id || '');
                    if (ruleId) await incrementRedisUsedQuota(ruleId, toPaymentMinorUnits(localOrder.amount)! / 100);
                }
            } catch (error) {
                console.error(`[${requestId}] 支付路由额度累加失败:`, error);
            }
        }

        // thirdparty_uid 使用角色 UUID（role_id）
        if (!characterUuid) {
            console.error(`[${requestId}] 角色UUID缺失，交易ID: ${localOrder.transaction_id}`);
            await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                msg: 'GIFT_ERROR:角色UUID缺失'
            });
            return true;
        }

        // 🔒 安全校验：收货角色必须属于付款账号
        const ownerCheck = await sql({
            query: `SELECT gc.uuid FROM GameCharacters gc
                    INNER JOIN SubUsers su ON gc.subuser_id = su.id
                    WHERE su.parent_user_id = ? AND gc.uuid = ? AND gc.server_id = ?
                    LIMIT 1`,
            values: [localOrder.user_id, characterUuid, Number(serverId)],
        }) as any[];
        if (ownerCheck.length === 0) {
            console.error(`[${requestId}] 角色归属校验失败: user=${localOrder.user_id}, role=${characterUuid}, server=${serverId}`);
            await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                msg: 'GIFT_ERROR:收货角色不属于当前账号或不存在'
            });
            if (!isPlatformCoinPayment) throw new Error('收货角色不属于当前账号或不存在');
            return true;
        }

        // 检查用户是否可以购买该礼包（时间礼包按主账号周周期限购，其余按角色UUID限购）
        const checkResult = await ExternalGiftPackageModel.checkUserCanPurchase(characterUuid, packageId, quantity, { userId: localOrder.user_id || 0 });
        if (!checkResult.canPurchase) {
            console.error(`[${requestId}] 礼包限购检查失败:`, checkResult.reason);
            await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                msg: `GIFT_ERROR:${checkResult.reason}`
            });
            if (!isPlatformCoinPayment) throw new Error(checkResult.reason || '礼包不可购买');
            return true;
        }

        const isWeeklyLimited = isWeeklyLimitedCategory(giftPackage.category);
        if (isWeeklyLimited && localOrder.user_id) {
            const quotaRes = await ExternalGiftPackageModel.reserveWeeklyLimitQuota({
                userId: Number(localOrder.user_id),
                packageId,
                maxPerUser: Number(giftPackage.max_per_user || 0),
                quantity,
            });
            if (!quotaRes.reserved) {
                const reason = quotaRes.reason || '本周限购已达上限';
                console.error(`[${requestId}] 周限购并发抢占失败:`, reason);
                await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                    msg: `GIFT_ERROR:${reason}`
                });
                if (!isPlatformCoinPayment) throw new Error(reason);
                return true;
            }
            reservedPeriodKey = quotaRes.periodKey;
            reservedPackageId = packageId;
        }

        const unitPlatformCoins = Number(giftPackage.price_platform_coins || 0);
        const unitRealMoney = Number(giftPackage.price_real_money || 0);
        const unitPrice = isPlatformCoinPayment ? unitPlatformCoins : unitRealMoney;
        const totalAmount = unitPrice * quantity;
        const balanceBefore = isPlatformCoinPayment ? Number(localOrder.ptb_before || 0) : 0;
        const balanceAfter = isPlatformCoinPayment ? Number(localOrder.ptb_after || 0) : 0;
        const weeklyTag = isWeeklyLimited ? `[周限购:${reservedPeriodKey || ''}]` : '';
        const purchaseRemark = isPlatformCoinPayment
            ? `平台币支付成功${weeklyTag} - 服务器${serverId}`
            : `支付成功${weeklyTag} - 服务器${serverId}`;

        const purchaseRecord = {
            user_id: localOrder.user_id || 0,
            thirdparty_uid: characterUuid, // 使用角色UUID作为thirdparty_uid
            mch_order_id: tradeNo || localOrder.mch_order_id || undefined, // 使用第三方支付平台返回的 trade_no
            package_id: packageId,
            package_code: giftPackage.package_code,
            package_name: giftPackage.package_name,
            quantity,
            unit_price: unitPrice,
            total_amount: totalAmount,
            balance_before: balanceBefore,
            balance_after: balanceAfter,
            gift_items: giftPackage.gift_items,
            status: 'paid' as const,
            remark: purchaseRemark,
            game_delivery_status: 'waiting' as const
        };

        const insertResult = await ExternalGiftPackageModel.createPurchaseRecord(purchaseRecord);
        const purchaseRecordId = (insertResult as any)?.insertId;

        // 更新支付记录的 role_id 为角色 UUID
        await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
            role_id: characterUuid
        });

        if (giftPackage.is_limited) {
            await ExternalGiftPackageModel.updatePackageSoldQuantity(packageId, quantity);
        }

        if (purchaseRecordId) {
            const deliveryResult = await ExternalGiftPackageModel.deliverPackageToGameViaIDIP(
                purchaseRecordId,
                serverId,
                characterUuid
            );

            if (deliveryResult.success) {
                reservedPeriodKey = null;
                const currentTime = getCurrentFormattedTime();;
                await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                    notify_at: currentTime,
                    msg: '礼包发放成功'
                });
            } else {
                if (reservedPeriodKey && localOrder.user_id && !(deliveryResult as any).timeout) {
                    const releasePeriod = reservedPeriodKey;
                    reservedPeriodKey = null;
                    await ExternalGiftPackageModel.releaseWeeklyLimitQuota({
                        userId: Number(localOrder.user_id),
                        packageId,
                        periodKey: releasePeriod,
                        quantity,
                    }).catch(() => {});
                }
                console.error(`[${requestId}] 礼包发放失败:`, deliveryResult.message);
                await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                    msg: `GIFT_DELIVERY_FAILED:${deliveryResult.message || ''}`
                });
                if (!isPlatformCoinPayment) throw new Error(deliveryResult.message || '礼包发放失败');
            }
        }
    } catch (error: any) {
        if (reservedPeriodKey && reservedPackageId && localOrder.user_id) {
            const releasePeriod = reservedPeriodKey;
            reservedPeriodKey = null;
            await ExternalGiftPackageModel.releaseWeeklyLimitQuota({
                userId: Number(localOrder.user_id),
                packageId: reservedPackageId,
                periodKey: releasePeriod,
                quantity: 1,
            }).catch(() => {});
        }
        console.error(`[${requestId}] 礼包订单处理异常:`, error);
        await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
            msg: `GIFT_ERROR:${error?.message || error}`
        });
        if (!isPlatformCoinPayment) throw error;
    }

    return true;
}

/**
 * 第三方支付通知处理
 */
export const handleThirdPartyNotify = async (evt: H3Event) => {
    const startTime = Date.now();
    const requestId = `notify_${startTime}_${Math.random().toString(36).substr(2, 9)}`;

    try {

        // 获取请求参数 - 支持GET和POST方式
        const query = getQuery(evt);
        const requestMethod = evt.node.req.method?.toUpperCase();

        let body: any = {};

        // 根据请求方法选择参数来源，避免在GET请求上调用readBody产生错误日志
        if (requestMethod === 'POST') {
            try {
                body = await readBody(evt);
            } catch (e) {
                body = query;
            }
        } else {
            // GET请求直接使用query参数
            body = query;
        }

        const rawBody = { ...body };
        const successResponse = rawBody.state !== undefined && rawBody.outTradeNo !== undefined ? 'SUCCESS' : 'success';
        body = normalizePaymentNotification(rawBody);
        // 检查订单状态（先检查，避免查询不必要的订单）
        if (body.trade_status !== 'TRADE_SUCCESS') {
            setResponseStatus(evt, 200);
            return successResponse; // 即使不是成功状态也返回success避免重复通知
        }


        // 查找本地订单 - 使用 trade_no 匹配 mch_order_id

        const localOrder = await findPaymentNotificationOrder<Payment>(rawBody, sql);

        if (!localOrder) {
            console.error(`[${requestId}] 订单不存在, trade_no:`, body.trade_no);
            setResponseStatus(evt, 200);
            return 'fail';
        }


        // 验签：根据订单 the payment_id（渠道ID）选择对应的网关
        const dbChannelId = localOrder.payment_id;
        if (getCardProduct(localOrder.product_name) && !dbChannelId) throw new Error('卡订单缺少实际支付渠道');
        const channelId = String(dbChannelId || '1');
        const isCashGiftOrder = String(localOrder.server_url || '').startsWith('gift://');
        if (!isCashGiftOrder && !getCardProduct(localOrder.product_name) && String(localOrder.mch_order_id) !== String(body.trade_no)) {
            setResponseStatus(evt, 200);
            return 'fail';
        }
        if (isCashGiftOrder && !dbChannelId) throw new Error('礼包订单缺少实际支付渠道');

        const { getProviderByChannelId } = await import('../utils/paymentGateways');
        let provider, credentials;
        try {
            const result = getProviderByChannelId(channelId);
            provider = result.provider;
            credentials = result.credentials;
        } catch (error) {
            console.error(`[${requestId}] 获取支付渠道配置失败:`, error);
            if (isCashGiftOrder) throw error;
            if (getCardProduct(localOrder.product_name)) throw error;
            // 降级到系统默认配置
            const { selectProviderBySystemParam } = await import('../utils/paymentGateways');
            const result = await selectProviderBySystemParam();
            provider = result.provider;
            credentials = result.credentials;
        }

        const verified = provider.verify?.(rawBody, credentials) === true;
        if (!verified) {
            console.error(`[${requestId}] 签名验证失败! 渠道ID: ${channelId}`);
            setResponseStatus(evt, 200);
            return 'fail';
        }
        if (!String(localOrder.server_url || '').startsWith('gift://') && getCardProduct(localOrder.product_name)) {
            if (typeof provider.verify !== 'function' || verified !== true) return 'fail';
            validateCardNotificationIdentifiers(localOrder, rawBody);
            const paidAmount = body.state !== undefined ? gatewayMinorUnitsToYuan(body.amount) : body.money;
            await activateVerifiedCard(localOrder, paidAmount);
            setResponseStatus(evt, 200);
            return (body.state !== undefined ? 'SUCCESS' : 'success');
        }

        if (isCashGiftOrder) validateGiftNotificationIdentifiers(localOrder, rawBody);


        // 验证金额
        const notifyAmountMinor = toPaymentMinorUnits(body.money);
        const orderAmountMinor = toPaymentMinorUnits(localOrder.amount);

        if (notifyAmountMinor === null || orderAmountMinor === null || notifyAmountMinor !== orderAmountMinor) {
            console.error(`[${requestId}] 支付金额无效或不匹配`);
            setResponseStatus(evt, 200);
            return 'fail';
        }
        const notifyAmount = notifyAmountMinor / 100;
        if (isCashGiftOrder) await validateCashGiftPayment(localOrder, body.money);

        if (localOrder.payment_status === 3) {
            setResponseStatus(evt, 200);
            return successResponse;
        }
        if (isCashGiftOrder) {
            await fixPaymentWay(localOrder, body, requestId);
            const gatewayTradeNo = String(rawBody.tradeNo || rawBody.trade_no || localOrder.mch_order_id || '');
            await processGiftOrder(localOrder, requestId, { kind: 'cash', amount: body.money }, gatewayTradeNo);
            setResponseStatus(evt, 200);
            return successResponse;
        }

        // 更新订单状态

        // 修复支付方式字段
        await fixPaymentWay(localOrder, body, requestId);

        const currentTime = getCurrentFormattedTime();

        await PaymentModel.updateOrderStatus(localOrder.transaction_id || '', 3, currentTime, currentTime, body.trade_no);

        // --- 支付路由 Redis 额度累加 ---
        try {
            
            const isRoutingEnabled = await getSystemParam('payment_routing_enabled', 'false');
            if (isRoutingEnabled === 'true') {
                const { getOrderRuleMapping, incrementRedisUsedQuota } = await import('../model/paymentRouting');
                const ruleId = await getOrderRuleMapping(localOrder.transaction_id || '');
                if (ruleId) {
                    await incrementRedisUsedQuota(ruleId, notifyAmount);
                }
            }
        } catch (redisErr) {
            console.error(`[${requestId}] 支付路由 Redis 额度累加失败:`, redisErr);
        }
        // --- End ---

        if (!getCardProduct(localOrder.product_name)) {
            // 延迟通知游戏服（非礼包、非月卡订单）
            setTimeout(async () => {
                try {
                    await notifyGameServer(
                        String(localOrder.transaction_id || ''),
                        String(localOrder.wuid || ''),
                        String(localOrder.server_url || ''),
                        undefined,
                        Number(localOrder.world_id || 0)
                    );
                } catch (error) {
                    console.error(`[${requestId}] 延迟通知游戏服失败:`, error);
                }
            }, 120000); // 120秒延迟
        }

        const endTime = Date.now();
        const processingTime = endTime - startTime;
        setResponseStatus(evt, 200);
        return successResponse;

    } catch (error: any) {
        const endTime = Date.now();
        const processingTime = endTime - startTime;
        console.error(`[${requestId}] 处理第三方支付通知失败:`, error);
        console.error(`[${requestId}] 错误堆栈:`, error.stack);
        console.error(`[${requestId}] 处理时间: ${processingTime}ms`);
        setResponseStatus(evt, 200);
        return 'fail';
    }
};

/**
 * 收银台支付回调通知处理 - 专门处理平台币充值
 * 与普通支付回调不同，这里需要特殊的平台币到账逻辑
 */
export const handleCashierPaymentNotify = async (evt: H3Event) => {
    const startTime = Date.now();
    const requestId = `cashier_notify_${startTime}_${Math.random().toString(36).substr(2, 9)}`;

    try {

        // 获取请求参数 - 支持GET和POST方式
        const query = getQuery(evt);
        const requestMethod = evt.node.req.method?.toUpperCase();

        let body: any = {};

        // 根据请求方法选择参数来源，避免在GET请求上调用readBody产生错误日志
        if (requestMethod === 'POST') {
            try {
                body = await readBody(evt);
            } catch (e) {
                body = query;
            }
        } else {
            // GET请求直接使用query参数
            body = query;
        }


        // ★ 保存原始 body（归一化前），验签必须用原始字段，否则额外字段会污染签名计算
        const rawBody = { ...body };

        body = normalizePaymentNotification(rawBody);

        // 检查订单状态（先检查，避免查询不必要的订单）
        if (body.trade_status !== 'TRADE_SUCCESS') {
            setResponseStatus(evt, 200);
            return 'SUCCESS'; // 即使不是成功状态也返回success避免重复通知
        }


        // 查找本地订单 - 兼容众合支付(outTradeNo=transaction_id)和其他渠道(trade_no=mch_order_id)

        const localOrder = await findPaymentNotificationOrder<Payment>(rawBody, sql);

        if (!localOrder) {
            console.error(`[${requestId}] 订单不存在, trade_no:`, body.trade_no);
            setResponseStatus(evt, 200);
            return 'fail';
        }


        // 验签：礼包必须使用订单记录的实际支付渠道。
        const dbChannelId = localOrder.payment_id;
        if (getCardProduct(localOrder.product_name) && !dbChannelId) throw new Error('卡订单缺少实际支付渠道');
        const channelId = String(dbChannelId || '1');
        const isCashGiftOrder = String(localOrder.server_url || '').startsWith('gift://');
        if (!isCashGiftOrder && !getCardProduct(localOrder.product_name) && String(localOrder.mch_order_id) !== String(body.trade_no)
            && String(localOrder.transaction_id) !== String(body.trade_no)) {
            setResponseStatus(evt, 200);
            return 'fail';
        }
        if (isCashGiftOrder && !dbChannelId) throw new Error('礼包订单缺少实际支付渠道');

        const { getProviderByChannelId } = await import('../utils/paymentGateways');
        let provider, credentials;
        try {
            const result = getProviderByChannelId(channelId);
            provider = result.provider;
            credentials = result.credentials;
        } catch (error) {
            console.error(`[${requestId}] 获取支付渠道配置失败:`, error);
            if (isCashGiftOrder || getCardProduct(localOrder.product_name)) throw error;
            const result = await selectProviderBySystemParam();
            provider = result.provider;
            credentials = result.credentials;
        }

        const verified = provider.verify?.(rawBody, credentials) === true;
        if (!verified) {
            console.error(`[${requestId}] 签名验证失败! 渠道ID: ${channelId}`);
            setResponseStatus(evt, 200);
            return 'fail';
        }
        if (!String(localOrder.server_url || '').startsWith('gift://') && getCardProduct(localOrder.product_name)) {
            if (typeof provider.verify !== 'function' || verified !== true) return 'fail';
            validateCardNotificationIdentifiers(localOrder, rawBody);
            const paidAmount = body.state !== undefined ? gatewayMinorUnitsToYuan(body.amount) : body.money;
            await activateVerifiedCard(localOrder, paidAmount);
            setResponseStatus(evt, 200);
            return 'SUCCESS';
        }

        if (isCashGiftOrder) validateGiftNotificationIdentifiers(localOrder, rawBody);


        // 验证金额
        const notifyAmountMinor = toPaymentMinorUnits(body.money);
        const orderAmountMinor = toPaymentMinorUnits(localOrder.amount);

        if (notifyAmountMinor === null || orderAmountMinor === null || notifyAmountMinor !== orderAmountMinor) {
            console.error(`[${requestId}] 支付金额无效或不匹配`);
            setResponseStatus(evt, 200);
            return 'fail';
        }
        const notifyAmount = notifyAmountMinor / 100;
        const orderAmount = orderAmountMinor / 100;
        if (isCashGiftOrder) await validateCashGiftPayment(localOrder, body.money);

        if (localOrder.payment_status === 3) {
            setResponseStatus(evt, 200);
            return 'SUCCESS';
        }
        if (isCashGiftOrder) {
            await fixPaymentWay(localOrder, body, requestId);
            const gatewayTradeNo = String(rawBody.tradeNo || rawBody.trade_no || localOrder.mch_order_id || '');
            await processGiftOrder(localOrder, requestId, { kind: 'cash', amount: body.money }, gatewayTradeNo);
            setResponseStatus(evt, 200);
            return 'SUCCESS';
        }


        // 更新订单状态

        // 修复支付方式字段
        await fixPaymentWay(localOrder, body, requestId);

        const currentTime = getCurrentFormattedTime();

        await PaymentModel.updateOrderStatus(localOrder.transaction_id || '', 3, currentTime, currentTime, body.trade_no);

        // --- 支付路由 Redis 额度累加 ---
        try {
            const { getSystemParam } = await import('../utils/systemConfig');
            const isRoutingEnabled = await getSystemParam('payment_routing_enabled', 'false');
            if (isRoutingEnabled === 'true') {
                const { getOrderRuleMapping, incrementRedisUsedQuota } = await import('../model/paymentRouting');
                const ruleId = await getOrderRuleMapping(localOrder.transaction_id || '');
                if (ruleId) {
                    await incrementRedisUsedQuota(ruleId, orderAmount);
                }
            }
        } catch (redisErr) {
            console.error(`[${requestId}] 支付路由 Redis 额度累加失败:`, redisErr);
        }
        // --- End ---

        // ========== 收银台支付：区分月卡激活 vs 普通平台币充值 ==========

        if (!getCardProduct(localOrder.product_name)) {
            // ── 普通平台币充值 ────────────────────────────────────────────────
            try {
                // 计算应该到账的平台币数量（按SystemParams系数，默认1:10）
                const rateStr = await getSystemParam('ptb_exchange_rate', '10');
                const rate = Math.max(1, parseFloat(rateStr) || 10);
                const platformCoinsToAdd = orderAmount * rate;

                // 获取用户当前平台币余额
                const user = await sql({
                    query: 'SELECT id, platform_coins FROM Users WHERE id = ?',
                    values: [localOrder.user_id],
                }) as any[];

                if (!localOrder.user_id || user.length === 0) {
                    console.error(`[${requestId}] 用户不存在:`, localOrder.user_id);
                    setResponseStatus(evt, 200);
                    return 'fail';
                }

                const currentPlatformCoins = parseFloat(user[0].platform_coins) || 0;

                // 更新用户平台币余额（使用统一方法）
                const updateResult = await UserModel.updatePlatformCoinsUnified(localOrder.user_id, platformCoinsToAdd, 3);
                if (!updateResult.success) {
                    console.error(`[${requestId}] 平台币余额更新失败:`, updateResult.message);
                    setResponseStatus(evt, 200);
                    return 'fail';
                }

                const newPlatformCoins = updateResult.newBalance!;

                // 同步记录到 PaymentRecords（平台币充值的余额变化）
                try {
                    await PaymentModel.updateByTransactionId(localOrder.transaction_id || '', {
                        ptb_before: currentPlatformCoins,
                        ptb_change: platformCoinsToAdd,
                        ptb_after: newPlatformCoins
                    } as any);
                } catch (e: any) {
                    console.warn(`[${requestId}] PaymentRecords 平台币变化记录失败(不影响到账):`, e?.message || e);
                }

                // 记录平台币充值日志
                await sql({
                    query: 'INSERT INTO logs (log_type, log_content) VALUES (?, ?)',
                    values: [
                        'platform_coin_recharge',
                        `用户ID: ${localOrder.user_id}, 用户名: ${localOrder.wuid}, 充值金额: ${orderAmount}元, 到账平台币: ${platformCoinsToAdd}, 交易ID: ${localOrder.transaction_id}`
                    ],
                });

            } catch (platformCoinError: any) {
                console.error(`[${requestId}] 平台币到账处理失败:`, platformCoinError);
                await sql({
                    query: 'INSERT INTO logs (log_type, log_content) VALUES (?, ?)',
                    values: [
                        'platform_coin_recharge_error',
                        `用户ID: ${localOrder.user_id}, 交易ID: ${localOrder.transaction_id}, 错误: ${platformCoinError.message}`
                    ],
                });
            }
        }


        const endTime = Date.now();
        const processingTime = endTime - startTime;
        setResponseStatus(evt, 200);
        return 'SUCCESS';

    } catch (error: any) {
        const endTime = Date.now();
        const processingTime = endTime - startTime;
        console.error(`[${requestId}] 处理收银台支付通知失败:`, error);
        console.error(`[${requestId}] 错误堆栈:`, error.stack);
        console.error(`[${requestId}] 处理时间: ${processingTime}ms`);
        setResponseStatus(evt, 200);
        return 'fail';
    }
};

// ========== 管理端辅助接口占位实现，避免路由引用为 undefined ==========
/**
 * 批量修复支付方式字段（占位实现）
 * @route POST /api/admin/payment/fix-payment-way
 */
export const fixPaymentWayBatch = async (evt: H3Event) => {
    try {
        const body = await readBody(evt).catch(() => ({}));
        // 这里可根据需要实现实际修复逻辑；当前先返回占位响应
        return {
            success: true,
            message: '已接收指令（占位接口），当前未执行批量修复。'
        };
    } catch (e: any) {
        return {
            success: false,
            message: e.message || 'fixPaymentWayBatch 失败'
        };
    }
};

/**
 * 分析支付方式数据分布（占位实现）
 * @route GET /api/admin/payment/analyze-payment-way
 */
export const analyzePaymentWay = async (evt: H3Event) => {
    try {
        const query = getQuery(evt);
        // 返回简单统计占位数据，避免路由报错
        return {
            success: true,
            data: {
                total: 0,
                byMethod: {}
            },
            message: '占位数据，未开启真实分析逻辑'
        };
    } catch (e: any) {
        return {
            success: false,
            message: e.message || 'analyzePaymentWay 失败'
        };
    }
};

/**
 * 询单接口 - 用于查询第三方支付订单状态
 * @route POST /api/user/payment/query
 */
export const queryPaymentOrder = async (evt: H3Event) => {
    try {
        const body = await readBody(evt);
        const transaction_id = identifier(body?.transaction_id);


        if (!transaction_id) {
            return {
                code: 400,
                msg: '缺少订单号'
            };
        }

        // 查询本地订单
        const orderDetail = await PaymentModel.detailByTransId(transaction_id);
        if (!orderDetail) {
            return {
                code: 404,
                msg: '订单不存在:' + transaction_id
            };
        }
        const isGiftOrder = String(orderDetail.server_url || '').startsWith('gift://');


        if (!String(orderDetail.server_url || '').startsWith('gift://') && getCardProduct(orderDetail.product_name)) {
            return await queryVerifiedCardPayment(orderDetail);
        }

        // 如果订单已经支付成功，直接返回成功状态
        if (orderDetail.payment_status === 3) {
            if (isGiftOrder) return giftOrderQueryResponse(orderDetail);
            return {
                code: 200,
                msg: '订单已支付',
                data: {
                    status: 1,  // 已支付
                    transaction_id,
                    local_status: orderDetail.payment_status
                }
            };
        }

        // 动态导入询单工具函数
        const { executeQueryBySystemParam, isSupportQueryBySystemParam } = await import('../utils/paymentGateways');

        const queryRequest = {
            out_trade_no: isGiftOrder ? orderDetail.transaction_id : orderDetail.mch_order_id,
            trade_no: orderDetail.mch_order_id
        };
        let queryResult: import('../utils/paymentGateways').QueryOrderResponse;
        if (isGiftOrder) {
            if (!orderDetail.payment_id) throw new Error('礼包订单缺少实际支付渠道');
            const { getProviderByChannelId } = await import('../utils/paymentGateways');
            const { provider, credentials } = getProviderByChannelId(String(orderDetail.payment_id));
            if (!provider.query) return { code: 400, msg: '订单支付渠道不支持询单，无法确认实付金额' };
            queryResult = await provider.query(queryRequest, credentials);
        } else {
            if (!await isSupportQueryBySystemParam()) {
                return { code: 400, msg: '当前支付渠道不支持询单功能' };
            }
            queryResult = await executeQueryBySystemParam(queryRequest);
        }


        if (queryResult.code === 0) {
            // 询单成功
            const thirdPartyStatus = queryResult.status || 0;

            // 如果第三方返回已支付(status=1)，但本地状态不是3，需要处理到账逻辑
            if (thirdPartyStatus === 1 && orderDetail.payment_status !== 3) {

                // 调用到账逻辑
                await processSuccessfulPayment(orderDetail, queryResult);
                if (isGiftOrder) {
                    const updatedOrder = await PaymentModel.detailByTransId(transaction_id);
                    if (!updatedOrder) throw new Error('无法确认礼包处理结果');
                    return giftOrderQueryResponse(updatedOrder);
                }

                return {
                    code: 200,
                    msg: '订单已支付并完成到账',
                    data: {
                        status: thirdPartyStatus,
                        transaction_id,
                        processed: true
                    }
                };
            }

            return {
                code: 200,
                msg: '询单成功',
                data: {
                    status: thirdPartyStatus,
                    transaction_id,
                    trade_no: queryResult.trade_no,
                    out_trade_no: queryResult.out_trade_no,
                    money: queryResult.money
                }
            };
        }

        return {
            code: queryResult.code,
            msg: queryResult.msg || '询单失败'
        };

    } catch (error: any) {
        console.error('[PaymentQuery] 询单异常:', error);
        return {
            code: 500,
            msg: error.message || '询单请求失败'
        };
    }
};

/**
 * 处理支付成功后的到账逻辑（从注释的confirmPayment提取）
 */
async function processSuccessfulPayment(orderDetail: any, queryResult: any) {
    try {
        const currentTime = getCurrentFormattedTime();
        const productName = String(orderDetail.product_name || '').toLowerCase();
        const serverUrl = String(orderDetail.server_url || '');

        // 1. 平台币充值订单
        const isPlatformCoinRecharge = productName.includes('平台币') || productName.includes('充值') || productName.includes('ptb') || serverUrl.includes('cashier');

        // 2. 礼包购买订单（通过 server_url 以 gift:// 开头判断）
        const isGiftOrder = serverUrl.startsWith('gift://');

        if (isGiftOrder) {
            const storedTradeNo = String(orderDetail.mch_order_id || '');
            const reportedTradeNo = String(queryResult.trade_no || '');
            if (queryResult.code !== 0 || queryResult.status !== 1
                || queryResult.out_trade_no !== orderDetail.transaction_id
                || !storedTradeNo || !reportedTradeNo
                || (storedTradeNo !== orderDetail.transaction_id && reportedTradeNo !== storedTradeNo)) {
                throw new Error('支付渠道未返回匹配订单的成功支付凭据');
            }
        }

        if (isPlatformCoinRecharge && !isGiftOrder) {

            // 计算应该到账的平台币数量
            const rateStr = await getSystemParam('ptb_exchange_rate', '10');
            const rate = Math.max(1, parseFloat(rateStr) || 10);
            const orderAmount = parseFloat(String(orderDetail.amount || 0));
            const platformCoinsToAdd = orderAmount * rate;


            // 获取用户当前平台币余额
            const user = await sql({
                query: 'SELECT id, platform_coins FROM Users WHERE id = ?',
                values: [orderDetail.user_id],
            }) as any[];

            if (user.length === 0) {
                console.error('[PaymentQuery] 用户不存在:', orderDetail.user_id);
                throw new Error('用户不存在');
            }

            const currentPlatformCoins = parseFloat(user[0].platform_coins) || 0;


            // 更新用户平台币余额（使用统一方法）
            const updateResult = await UserModel.updatePlatformCoinsUnified(orderDetail.user_id, platformCoinsToAdd, 4);
            if (!updateResult.success) {
                console.error('[PaymentQuery] 平台币余额更新失败:', updateResult.message);
                throw new Error(updateResult.message || '平台币余额更新失败');
            }

            const newPlatformCoins = updateResult.newBalance!;

            // 更新订单状态为成功
            await PaymentModel.updateByTransactionId(orderDetail.transaction_id, {
                payment_status: 3,
                ptb_before: currentPlatformCoins,
                ptb_change: platformCoinsToAdd,
                ptb_after: newPlatformCoins
            });


        } else if (isGiftOrder) {
            await processGiftOrder(
                orderDetail,
                `query_${orderDetail.transaction_id}`,
                { kind: 'cash', amount: queryResult.money },
                queryResult.trade_no,
            );
        }


    } catch (error: any) {
        console.error('[PaymentQuery] ❌ 到账逻辑处理失败');
        console.error('[PaymentQuery] 错误类型:', error.constructor.name);
        console.error('[PaymentQuery] 错误消息:', error.message);
        console.error('[PaymentQuery] 错误堆栈:', error.stack);
        if (error.sql) {
            console.error('[PaymentQuery] SQL错误:', error.sql);
            console.error('[PaymentQuery] SQL参数:', error.sqlParameters);
        }
        throw error;
    }
}



// 已移除重复的 getSystemParam 函数，统一使用 systemConfig.ts 中的
// import { getSystemParam } from '../utils/systemConfig' (应该在文件顶部导入)

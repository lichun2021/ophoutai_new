import * as UserModel from '../model/user';
import * as PlatformCoinRechargeModel from '../model/platformCoinRecharge';
import * as ExternalGiftPackageModel from '../model/externalGiftPackage';
import * as PaymentModel from '../model/payment';
import * as AdminModel from '../model/admin';
import { H3Event } from 'h3';
import { sql } from '../db';
import { getSystemConfig } from '../utils/systemConfig';
import { executePaymentBySystemParam } from '../utils/paymentGateways';

// 玩家端仅展示/统计最近 3 天内的充值与消费记录
const PLAYER_HISTORY_DAYS = 3;
const PLAYER_HISTORY_CONDITION = `created_at >= DATE_SUB(NOW(), INTERVAL ${PLAYER_HISTORY_DAYS} DAY)`;
const PLAYER_HISTORY_PR_CONDITION = `pr.created_at >= DATE_SUB(NOW(), INTERVAL ${PLAYER_HISTORY_DAYS} DAY)`;

function formatLocalDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function clampPlayerStartDate(startDate?: string): string {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - PLAYER_HISTORY_DAYS);
    const minStartDate = formatLocalDate(cutoff);
    return startDate && startDate > minStartDate ? startDate : minStartDate;
}

// 会话身份校验：客户端接口不能信任请求体/查询参数里的 user_id，必须与登录会话（auth-guard 写入的
// event.context.userId）一致，否则任何登录用户都能伪造他人 user_id 操作他人账号（IDOR）。
// requestedUserId 缺省时直接返回会话身份。
function requireSessionUserId(event: H3Event, requestedUserId?: number | null): { ok: true, userId: number } | { ok: false, response: { code: number, message: string } } {
    const sessionUserId = (event.context as any)?.userId;
    if (!sessionUserId || isNaN(Number(sessionUserId))) {
        return { ok: false, response: { code: 401, message: '未授权，请先登录' } };
    }
    if (requestedUserId !== undefined && requestedUserId !== null && !isNaN(Number(requestedUserId)) && Number(requestedUserId) !== Number(sessionUserId)) {
        return { ok: false, response: { code: 403, message: '禁止操作他人账号' } };
    }
    return { ok: true, userId: Number(sessionUserId) };
}

// 权限验证辅助函数
function normalizeClientIp(ip: string): string {
    if (!ip) return '127.0.0.1';
    const raw = ip.split(',')[0]?.trim() || '';
    if (raw.startsWith('::ffff:')) return raw.slice(7);
    if (raw === '::1') return '127.0.0.1';
    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
    return ipv4Regex.test(raw) ? raw : '127.0.0.1';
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


function getClientIp(event: H3Event): string {
    const forwarded = event.node.req.headers['x-forwarded-for'];
    const headerIp = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const socketIp = event.node.req.socket?.remoteAddress || '';
    return normalizeClientIp(headerIp || socketIp);
}

// 权限验证辅助函数
const checkPermission = async (event: H3Event, userChannelCode: string): Promise<{ hasPermission: boolean; adminInfo?: any }> => {
    try {
        const authorizationHeader = getHeader(event, 'authorization');
        const token = authorizationHeader ? parseInt(authorizationHeader) : null;

        if (!token) {
            return { hasPermission: false };
        }

        // 获取管理员信息和权限
        const adminWithPermissions = await AdminModel.getAdminWithPermissions(token);
        if (!adminWithPermissions) {
            return { hasPermission: false };
        }

        // 超级管理员(level 0)可以访问所有数据
        if (adminWithPermissions.level === 0) {
            return { hasPermission: true, adminInfo: adminWithPermissions };
        }

        // 其他级别需要检查权限范围
        const allowedChannelCodes = adminWithPermissions.allowed_channel_codes || [];

        // 如果没有设置权限或用户的channel_code在允许范围内
        if (allowedChannelCodes.length === 0 || allowedChannelCodes.includes(userChannelCode)) {
            return { hasPermission: true, adminInfo: adminWithPermissions };
        }

        return { hasPermission: false };
    } catch (error) {
        console.error('权限验证失败:', error);
        return { hasPermission: false };
    }
};

// ========== 用户个人信息相关API ==========

// 获取用户个人信息
export const getUserProfile = defineEventHandler(async (event) => {
    try {
        const id = parseInt(event.context.params?.id ?? '');

        if (!id || isNaN(id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 获取用户基本信息
        const user = await UserModel.findById(id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 权限验证：检查管理员是否有权限访问该用户数据
        const permissionCheck = await checkPermission(event, user.channel_code || '');
        if (!permissionCheck.hasPermission) {
            return {
                code: 403,
                message: '没有权限访问该用户信息'
            };
        }

        // 获取平台币余额
        const platformCoins = await UserModel.getPlatformCoins(id);

        // 获取充值统计
        const totalRechargeAmount = await PlatformCoinRechargeModel.getTotalRechargeAmountByUserId(id);
        const rechargeStats = await PlatformCoinRechargeModel.getRechargeStatsByTypeByUserId(id);

        // 获取购买统计
        const totalPurchases = await ExternalGiftPackageModel.getUserPurchaseRecordsCountByUserId(id);

        return {
            code: 200,
            data: {
                id: user.id,
                username: user.username,
                thirdparty_uid: user.thirdparty_uid,
                channel_code: user.channel_code,
                platform_coins: platformCoins,
                total_recharge_amount: totalRechargeAmount,
                recharge_stats: rechargeStats,
                total_purchases: totalPurchases,
                created_at: user.created_at
            },
            message: '获取用户信息成功'
        };
    } catch (error) {
        console.error('获取用户信息出错:', error);
        throw createError({
            status: 500,
            message: '获取用户信息时发生错误'
        });
    }
});

// 获取可用的礼包列表
export const getAvailableGiftPackages = defineEventHandler(async (event) => {
    try {
        // 基本身份验证
        const authorizationHeader = getHeader(event, 'authorization');
        const token = authorizationHeader ? parseInt(authorizationHeader) : null;

        if (!token) {
            return {
                code: 401,
                message: '需要登录'
            };
        }

        // 验证管理员是否存在
        const adminWithPermissions = await AdminModel.getAdminWithPermissions(token);
        if (!adminWithPermissions) {
            return {
                code: 403,
                message: '管理员不存在'
            };
        }

        const query = getQuery(event);
        const category = query.category as string;

        let packages;
        if (category && category !== 'all') {
            if (category === 'today_recharge_reward') {
                packages = [];
            } else {
                packages = await ExternalGiftPackageModel.getGiftPackagesByCategory(category);
            }
        } else {
            packages = await ExternalGiftPackageModel.getAllActiveGiftPackages();
        }

        return {
            code: 200,
            data: packages,
            message: '获取礼包列表成功'
        };
    } catch (error) {
        console.error('获取礼包列表出错:', error);
        throw createError({
            status: 500,
            message: '获取礼包列表时发生错误'
        });
    }
});


// ========== 公开的用户端API（无需管理员权限） ==========

// 获取公开的礼包列表（用户端使用）
export const getPublicGiftPackages = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const category = query.category as string;

        let packages;
        if (category && category !== 'all') {
            if (category === 'today_recharge_reward') {
                packages = [];
            } else {
                packages = await ExternalGiftPackageModel.getGiftPackagesByCategory(category);
            }
        } else {
            packages = await ExternalGiftPackageModel.getAllActiveGiftPackages();
        }

        return {
            code: 200,
            data: packages,
            message: '获取礼包列表成功'
        };
    } catch (error) {
        console.error('获取公开礼包列表出错:', error);
        throw createError({
            status: 500,
            message: '获取礼包列表时发生错误'
        });
    }
});

// 获取礼包分类列表
export const getGiftPackageCategories = defineEventHandler(async (event) => {
    try {
        const result = await sql({
            query: `SELECT DISTINCT category FROM externalgiftpackages 
                    WHERE is_active = 1 
                    AND category IS NOT NULL 
                    AND category != '' 
                    AND category != 'today_recharge_reward'
                    AND (start_time IS NULL OR start_time <= NOW()) 
                    AND (end_time IS NULL OR end_time >= NOW())
                    ORDER BY category`,
        }) as any[];

        const categories = result.map((row: any) => row.category);

        return {
            code: 200,
            data: categories,
            message: '获取分类列表成功'
        };
    } catch (error) {
        console.error('获取分类列表出错:', error);
        throw createError({
            status: 500,
            message: '获取分类列表时发生错误'
        });
    }
});

// 用户购买礼包（用户端使用，基于用户ID）
export const userPurchaseGiftPackage = defineEventHandler(async (event) => {
    try {
        const body = await readBody(event);
        const { user_id, package_id, character_uuid } = body;
        console.log(body);

        // 🔒 安全限制：强制购买数量为1，防止刷单
        const quantity = 1;

        if (!user_id || !package_id) {
            return {
                code: 400,
                message: '缺少必要参数'
            };
        }

        // 🔒 身份绑定：user_id 必须与当前登录会话一致，禁止拿他人 user_id 强制消费（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 验证角色参数
        if (!character_uuid) {
            return {
                code: 400,
                message: '请选择要发放的角色'
            };
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 验证角色是否属于该用户（通过子账号关联）
        const character = await sql({
            query: `SELECT gc.* FROM gamecharacters gc 
                   INNER JOIN subusers su ON gc.subuser_id = su.id 
                   WHERE su.parent_user_id = ? AND gc.uuid = ?`,
            values: [user_id, character_uuid],
        }) as any[];

        if (character.length === 0) {
            return {
                code: 400,
                message: '角色不存在或不属于该用户'
            };
        }

        const selectedCharacter = character[0];

        console.log(`========== 用户购买礼包开始 ==========`);
        console.log(`用户ID: ${user_id}, 角色UUID: ${selectedCharacter.uuid}, 角色名: ${selectedCharacter.character_name}`);
        console.log(`礼包ID: ${package_id}, 数量: ${quantity}`);
        console.log(`========================================`);

        // 检查用户是否可以购买该礼包（使用角色UUID进行限购检查）
        const checkResult = await ExternalGiftPackageModel.checkUserCanPurchase(selectedCharacter.uuid, package_id, quantity);
        if (!checkResult.canPurchase) {
            console.log(`❌ 限购检查失败: ${checkResult.reason}`);
            return {
                code: 400,
                message: checkResult.reason
            };
        }
        console.log(`✅ 限购检查通过，继续购买流程`);


        // 获取礼包信息
        const giftPackage = await ExternalGiftPackageModel.getGiftPackageById(package_id);
        if (!giftPackage) {
            return {
                code: 404,
                message: '礼包不存在'
            };
        }

        // 计算总价
        const totalAmount = giftPackage.price_platform_coins * quantity;

        // 检查用户平台币余额
        const currentBalance = await UserModel.getPlatformCoins(user_id);
        if (currentBalance < totalAmount) {
            return {
                code: 400,
                message: '平台币余额不足'
            };
        }

        // 扣除平台币并创建购买记录（使用统一方法，标志位1表示游戏内购扣款，这里用于礼包购买）
        const deductResult = await UserModel.updatePlatformCoinsUnified(user_id, -totalAmount, 1);
        if (!deductResult.success) {
            return {
                code: 400,
                message: deductResult.message || '扣除平台币失败'
            };
        }

        // 生成订单号（用于 PaymentRecords 和礼包购买记录）
        const mchOrderId = `${Date.now()}`;

        // 同时创建PaymentRecords记录（平台币消费记录）
        // 使用选择的角色信息填充 wuid 和 sub_user_id
        const transactionId = `PC${Date.now()}${user.id}`;
        const paymentData = {
            user_id: user.id!,
            sub_user_id: selectedCharacter.subuser_id, // 使用角色的 subuser_id
            role_id: selectedCharacter.uuid, // 角色UUID作为role_id
            transaction_id: transactionId,
            wuid: selectedCharacter.uuid, // 使用角色的 uuid 作为 wuid
            payment_way: '平台币',
            payment_id: 0,
            world_id: selectedCharacter.server_id || 1,
            product_name: giftPackage.package_name,
            product_des: '礼包购买',
            ip: '',
            amount: totalAmount,
            mch_order_id: mchOrderId, // 使用相同的订单号
            msg: '',
            server_url: '',
            device: '',
            channel_code: user.channel_code || '',
            game_code: user.game_code || 'hzwqh',
            payment_status: 2, // 先标记为处理中
            ptb_before: currentBalance,
            ptb_change: -totalAmount,
            ptb_after: deductResult.newBalance
        };

        // 使用 PaymentModel.insert 方法插入完整的支付记录
        const PaymentModel = await import('../model/payment');
        await PaymentModel.insert(paymentData);

        // 更新礼包销售数量
        if (giftPackage.is_limited) {
            await ExternalGiftPackageModel.updatePackageSoldQuantity(package_id, quantity);
        }



        // 创建购买记录
        const purchaseRecord = {
            user_id: user.id!,
            thirdparty_uid: selectedCharacter.uuid, // 使用角色UUID作为thirdparty_uid
            mch_order_id: mchOrderId, // 使用生成的订单号
            package_id: package_id,
            package_code: giftPackage.package_code,
            package_name: giftPackage.package_name,
            quantity: quantity,
            unit_price: giftPackage.price_platform_coins,
            total_amount: totalAmount,
            balance_before: currentBalance,
            balance_after: deductResult.newBalance!,
            gift_items: giftPackage.gift_items,
            status: 'paid' as const,
            remark: `平台币购买 - 服务器${selectedCharacter.server_id || 1}`
        };

        console.log(`[userPurchaseGiftPackage] 创建购买记录, 用户ID: ${user_id}, 礼包ID: ${package_id}, 角色: ${selectedCharacter.uuid}`);
        const createResult = await ExternalGiftPackageModel.createPurchaseRecord(purchaseRecord);

        // 获取购买记录ID用于发放
        const purchaseRecordId = (createResult as any).insertId;
        console.log(`[userPurchaseGiftPackage] 购买记录创建成功, 记录ID: ${purchaseRecordId}`);

        // 自动发放礼包到游戏内（调用 op-admin 内部接口，不走 IDIP）
        console.log(`[userPurchaseGiftPackage] 开始自动发放礼包到游戏内...`);
        try {
            const opAdminUrl = process.env.OP_ADMIN_INTERNAL_URL || 'http://127.0.0.1:3003';
            const sharedKey = process.env.API_SIGN_KEY || 'q12eiedu24fi3rf434g34g';
            const deliverUrl = `${opAdminUrl}/api/internal/gift-package/deliver`;
            const deliverBody = {
                purchaseRecordId,
                serverId: selectedCharacter.server_id?.toString() || '1',
                roleId: selectedCharacter.uuid,
            };
            console.log(`[userPurchaseGiftPackage] 调用 op-admin: POST ${deliverUrl}`, JSON.stringify(deliverBody));
            const resp = await fetch(deliverUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-internal-secret': sharedKey,
                },
                body: JSON.stringify(deliverBody),
                signal: AbortSignal.timeout(15000),
            });
            const respText = await resp.text();
            console.log(`[userPurchaseGiftPackage] op-admin 响应 HTTP ${resp.status}: ${respText}`);

            let deliveryResult: any;
            try {
                deliveryResult = JSON.parse(respText);
            } catch {
                deliveryResult = { success: false, message: `HTTP ${resp.status}: ${respText || 'empty response'}` };
            }


            if (deliveryResult.success) {
                console.log(`[userPurchaseGiftPackage] ✅ 礼包自动发放成功! 购买记录ID: ${purchaseRecordId}`);

                // 更新支付记录为成功，并记录到账时间
                const currentTime = getCurrentFormattedTime();
                await PaymentModel.updateByTransactionId(transactionId, {
                    payment_status: 3,
                    notify_at: currentTime,
                    msg: '礼包发放成功'
                });

                return {
                    code: 200,
                    data: {
                        new_balance: deductResult.newBalance,
                        purchase_amount: totalAmount
                    },
                    message: '礼包购买成功'
                };
            } else if ((deliveryResult as any).timeout) {
                console.warn(`[userPurchaseGiftPackage] ⏳ 礼包发放超时，等待确认. 购买记录ID: ${purchaseRecordId}`);

                // 超时不退款，保持支付处理中
                await PaymentModel.updateByTransactionId(transactionId, {
                    payment_status: 1,
                    msg: `DELIVERY_TIMEOUT:${deliveryResult.message || '发放超时，等待确认'}`
                });

                // 更新礼包购买记录为发送中
                await ExternalGiftPackageModel.updatePurchaseRecordStatus(
                    purchaseRecordId,
                    'paid',
                    'sent',
                    '发放超时，等待确认'
                );

                return {
                    code: 202,
                    message: '礼包发放处理中，请稍后查询'
                };
            } else {
                console.error(`[userPurchaseGiftPackage] ❌ 礼包自动发放失败! 购买记录ID: ${purchaseRecordId}, 错误: ${deliveryResult.message}`);

                const { getPaymentRefundEnabled } = await import('../model/systemParams');
                const refundEnabled = await getPaymentRefundEnabled();

                if (refundEnabled) {
                    // 退还平台币（使用统一方法）
                    const refundResult = await UserModel.updatePlatformCoinsUnified(user_id, totalAmount, 6);
                    if (!refundResult.success) {
                        console.error(`[userPurchaseGiftPackage] ⚠️ 退款失败:`, refundResult.message);
                    }
                    const refundBalance = refundResult.newBalance || deductResult.newBalance!;
                    console.log(`[userPurchaseGiftPackage] 💰 已退还平台币: ${totalAmount}, 新余额: ${refundBalance}`);

                    // 更新支付记录为失败
                    await PaymentModel.updateByTransactionId(transactionId, {
                        payment_status: 2,
                        msg: `${deliveryResult.message || '未知错误'}`,
                        ptb_after: refundBalance,
                        ptb_change: 0
                    });

                    // 更新礼包购买记录
                    await ExternalGiftPackageModel.updatePurchaseRecordStatus(
                        purchaseRecordId,
                        'failed',
                        'failed',
                        `已退款: ${deliveryResult.message || '未知错误'}`
                    );

                    return {
                        code: 500,
                        message: `礼包发放失败: ${deliveryResult.message || '未知错误'}，平台币已退还`
                    };
                }

                // 退款开关关闭：保持处理中，等待后续确认
                await PaymentModel.updateByTransactionId(transactionId, {
                    payment_status: 1,
                    msg: `GIFT_DELIVERY_FAILED_NO_REFUND:${deliveryResult.message || '未知错误'}`
                });
                await ExternalGiftPackageModel.updatePurchaseRecordStatus(
                    purchaseRecordId,
                    'paid',
                    'failed',
                    '发放失败（退款关闭，待确认）'
                );

                return {
                    code: 202,
                    message: '礼包发放失败，退款已关闭，请联系管理员处理'
                };
            }
        } catch (deliveryError) {
            console.error(`[userPurchaseGiftPackage] ❌ 自动发放礼包异常:`, deliveryError);

            const { getPaymentRefundEnabled } = await import('../model/systemParams');
            const refundEnabled = await getPaymentRefundEnabled();

            const errorMsg = deliveryError instanceof Error ? deliveryError.message : '系统错误';

            if (refundEnabled) {
                // 退还平台币（使用统一方法）
                const refundResult = await UserModel.updatePlatformCoinsUnified(user_id, totalAmount, 7);
                if (!refundResult.success) {
                    console.error(`[userPurchaseGiftPackage] ⚠️ 退款失败:`, refundResult.message);
                }
                const refundBalance = refundResult.newBalance || deductResult.newBalance!;
                console.log(`[userPurchaseGiftPackage] 💰 已退还平台币: ${totalAmount}, 新余额: ${refundBalance}`);

                // 更新支付记录为失败
                await PaymentModel.updateByTransactionId(transactionId, {
                    payment_status: 2,
                    msg: `${errorMsg}`,
                    ptb_after: refundBalance,
                    ptb_change: 0
                });

                // 更新礼包购买记录
                await ExternalGiftPackageModel.updatePurchaseRecordStatus(
                    purchaseRecordId,
                    'failed',
                    'failed',
                    `已退款: ${errorMsg}`
                );

                return {
                    code: 500,
                    message: `礼包发放异常: ${errorMsg}，平台币已退还`
                };
            }

            await PaymentModel.updateByTransactionId(transactionId, {
                payment_status: 1,
                msg: `GIFT_DELIVERY_EXCEPTION_NO_REFUND:${errorMsg}`
            });
            await ExternalGiftPackageModel.updatePurchaseRecordStatus(
                purchaseRecordId,
                'paid',
                'failed',
                '发放异常（退款关闭，待确认）'
            );
            return {
                code: 202,
                message: '礼包发放异常，退款已关闭，请联系管理员处理'
            };
        }
    } catch (error) {
        console.error('用户购买礼包出错:', error);
        throw createError({
            status: 500,
            message: '购买礼包时发生错误'
        });
    }
});


// 获取用户购买记录（用户端使用）
export const getUserPurchaseHistory = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);
        const page = parseInt(query.page as string) || 1;
        const pageSize = parseInt(query.pageSize as string) || 10;

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人购买记录（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 获取购买记录（仅最近 3 天）
        const records = await ExternalGiftPackageModel.getUserPurchaseRecords(user.thirdparty_uid!, page, pageSize, PLAYER_HISTORY_DAYS);
        const total = await ExternalGiftPackageModel.getUserPurchaseRecordsCount(user.thirdparty_uid!, PLAYER_HISTORY_DAYS);

        return {
            code: 200,
            data: {
                records,
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.ceil(total / pageSize)
                }
            },
            message: '获取购买记录成功'
        };
    } catch (error) {
        console.error('获取用户购买记录出错:', error);
        throw createError({
            status: 500,
            message: '获取购买记录时发生错误'
        });
    }
});

// 获取用户充值记录（从PaymentRecords表）
export const getUserRechargeHistory = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);
        const page = parseInt(query.page as string) || 1;
        const pageSize = parseInt(query.pageSize as string) || 10;

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人充值记录（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        const offset = (page - 1) * pageSize;

        // 从PaymentRecords表获取真实充值记录（排除平台币消费，关联 GameCharacters 表获取角色名字）
        // 只展示最近 3 天的记录
        const records = await sql({
            query: `SELECT pr.*, gc.character_name as role_name
                   FROM paymentrecords pr
                   LEFT JOIN gamecharacters gc ON pr.role_id = gc.uuid
                   WHERE pr.user_id = ? AND pr.payment_status = 3
                   AND (pr.payment_way NOT LIKE '%平台币%' OR pr.payment_way IS NULL OR pr.payment_way = '')
                   AND ${PLAYER_HISTORY_PR_CONDITION}
                   ORDER BY pr.created_at DESC 
                   LIMIT ?, ?`,
            values: [user_id, offset, pageSize],
        });

        // 获取总数（只统计最近 3 天，用于列表分页；WAO 不向玩家暴露3天前的历史累计充值和笔数）
        const countResult = await sql({
            query: `SELECT COUNT(*) as total FROM paymentrecords 
                   WHERE user_id = ? AND payment_status = 3
                   AND (payment_way NOT LIKE '%平台币%' OR payment_way IS NULL OR payment_way = '')
                   AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const total = countResult[0]?.total || 0;

        return {
            code: 200,
            data: {
                records,
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.ceil(total / pageSize)
                }
            },
            message: '获取充值记录成功'
        };
    } catch (error) {
        console.error('获取用户充值记录出错:', error);
        throw createError({
            status: 500,
            message: '获取充值记录时发生错误'
        });
    }
});

// 获取用户平台币消费记录（从PaymentRecords表）
export const getUserPlatformCoinSpendHistory = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);
        const page = parseInt(query.page as string) || 1;
        const pageSize = parseInt(query.pageSize as string) || 10;

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人消费记录（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        const offset = (page - 1) * pageSize;

        const statusFilter = (query.status as string || 'all').toLowerCase();
        const baseWhereClauses = [
            'pr.user_id = ?',
            "pr.payment_way = '平台币'",
            'pr.role_id IS NOT NULL',
            "TRIM(pr.role_id) <> ''",
            PLAYER_HISTORY_PR_CONDITION
        ];
        const whereValues: any[] = [user_id];

        if (statusFilter === 'success') {
            baseWhereClauses.push('pr.payment_status = 3');
        } else if (statusFilter === 'failed') {
            baseWhereClauses.push('(pr.payment_status IS NULL OR pr.payment_status <> 3)');
        }

        const whereClauseSql = baseWhereClauses.join(' AND ');

        const records = await sql({
            query: `SELECT pr.*, gc.character_name as role_name
                   FROM paymentrecords pr
                   LEFT JOIN gamecharacters gc ON pr.role_id = gc.uuid
                   WHERE ${whereClauseSql}
                   ORDER BY pr.created_at DESC 
                   LIMIT ?, ?`,
            values: [...whereValues, offset, pageSize],
        });

        // 获取总数（按当前状态过滤，只统计最近 3 天）
        const countResult = await sql({
            query: `SELECT COUNT(*) as total 
                   FROM paymentrecords pr
                   WHERE ${whereClauseSql}`,
            values: whereValues,
        }) as any[];

        // 获取已完成订单数量（WAO 仅统计最近 3 天）
        const completedCountResult = await sql({
            query: `SELECT COUNT(*) as completed 
                   FROM paymentrecords 
                   WHERE user_id = ?
                     AND payment_way = '平台币'
                     AND payment_status = 3
                     AND role_id IS NOT NULL
                     AND TRIM(role_id) <> ''
                     AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const totalSpentResult = await sql({
            query: `SELECT COALESCE(SUM(amount), 0) AS total_spent
                   FROM paymentrecords
                   WHERE user_id = ?
                     AND payment_way = '平台币'
                     AND payment_status = 3
                     AND role_id IS NOT NULL
                     AND TRIM(role_id) <> ''
                     AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const totalSpent = Number(totalSpentResult[0]?.total_spent || 0);
        const completedCount = Number(completedCountResult[0]?.completed || 0);

        const total = countResult[0]?.total || 0;

        return {
            code: 200,
            data: {
                records,
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.ceil(total / pageSize)
                },
                totalSpent,
                completedCount
            },
            message: '获取消费记录成功'
        };
    } catch (error) {
        console.error('获取用户消费记录出错:', error);
        throw createError({
            status: 500,
            message: '获取消费记录时发生错误'
        });
    }
});

// 获取用户首页统计数据（从PaymentRecords表）
export const getUserHomeStats = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人首页统计（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 获取近 3 天充值金额（WAO 不向玩家暴露3天前历史累计）
        const totalRechargeResult = await sql({
            query: `SELECT SUM(amount) as total FROM paymentrecords 
                   WHERE user_id = ? AND payment_status = 3
                   AND (payment_way NOT LIKE '%平台币%' OR payment_way IS NULL OR payment_way = '')
                   AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const totalRecharge = totalRechargeResult[0]?.total || 0;

        // 获取近 3 天购买次数（payment_way是"平台币"且已完成的记录）
        const purchaseCountResult = await sql({
            query: `SELECT COUNT(*) as count FROM paymentrecords 
                   WHERE user_id = ? AND payment_way = '平台币' AND payment_status = 3
                   AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const purchaseCount = purchaseCountResult[0]?.count || 0;

        // 获取近 3 天内最近3次购买记录（payment_way是"平台币"的记录）
        const recentOrdersResult = await sql({
            query: `SELECT * FROM paymentrecords 
                   WHERE user_id = ? AND payment_way = '平台币'
                   AND ${PLAYER_HISTORY_CONDITION}
                   ORDER BY created_at DESC 
                   LIMIT 3`,
            values: [user_id],
        });

        // 查询该用户当前处于 GM 封禁中的游戏角色（供首页置顶提醒）
        let bannedCharacters: any[] = [];
        try {
            const GameCharactersModel = await import('../model/gameCharacters');
            const PlayerBanStatusModel = await import('../model/playerBanStatus');
            const characters = await GameCharactersModel.findByUserId(user_id);
            if (characters.length > 0) {
                const nowMs = Date.now();
                const banRows = await PlayerBanStatusModel.getActiveBanRowsByPlayerIds(
                    characters.map(c => c.uuid).filter(Boolean),
                    nowMs
                );
                if (banRows.length > 0) {
                    const GameServersModel = await import('../model/gameServers');
                    const bannedPairs = characters
                        .map(char => ({
                            char,
                            ban: PlayerBanStatusModel.resolveCharacterBanFromRows(banRows, char.uuid, char.server_id, nowMs)
                        }))
                        .filter(item => !!item.ban);

                    const uniqueServerIds = [...new Set(bannedPairs.map(p => p.char.server_id).filter(Boolean))];
                    const serverNameMap: Record<number, string> = {};
                    await Promise.all(uniqueServerIds.map(async (sid) => {
                        const n = Number(sid);
                        const gs = (await GameServersModel.getByServerId(n)) || (await GameServersModel.getById(n));
                        if (gs) serverNameMap[n] = gs.name;
                    }));

                    bannedCharacters = bannedPairs.map(({ char, ban }) => ({
                        id: char.id,
                        uuid: char.uuid,
                        character_name: char.character_name,
                        character_level: char.character_level,
                        server_id: char.server_id,
                        server_name: serverNameMap[Number(char.server_id)] || char.server_name,
                        ...ban!
                    }));
                }
            }
        } catch (banQueryErr) {
            console.error('获取用户首页角色封禁状态失败:', banQueryErr);
        }

        return {
            code: 200,
            data: {
                totalRecharge,
                purchaseCount,
                recentOrders: recentOrdersResult,
                bannedCharacters
            },
            message: '获取用户统计数据成功'
        };
    } catch (error) {
        console.error('获取用户统计数据出错:', error);
        throw createError({
            status: 500,
            message: '获取统计数据时发生错误'
        });
    }
});

// 获取用户个人资料统计数据（专为个人资料页面设计）
export const getUserStats = defineEventHandler(async (event) => {
    try {
        const user_id = parseInt(event.context.params?.id ?? '');

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人个人资料统计（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 获取近 3 天充值金额（WAO 不向玩家暴露3天前历史累计）
        const totalRechargeResult = await sql({
            query: `SELECT SUM(amount) as total FROM paymentrecords 
                   WHERE user_id = ? AND payment_status = 3
                   AND (payment_way NOT LIKE '%平台币%' OR payment_way IS NULL OR payment_way = '')
                   AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const totalRecharge = totalRechargeResult[0]?.total || 0;

        // 获取近 3 天购买次数（使用平台币的消费次数）
        const purchaseCountResult = await sql({
            query: `SELECT COUNT(*) as count FROM paymentrecords 
                   WHERE user_id = ? AND payment_way = '平台币' AND payment_status = 3
                   AND ${PLAYER_HISTORY_CONDITION}`,
            values: [user_id],
        }) as any[];

        const purchaseCount = purchaseCountResult[0]?.count || 0;

        return {
            code: 200,
            data: {
                total_recharge: totalRecharge,
                total_purchases: purchaseCount
            },
            message: '获取用户统计数据成功'
        };
    } catch (error) {
        console.error('获取用户统计数据出错:', error);
        throw createError({
            status: 500,
            message: '获取统计数据时发生错误'
        });
    }
});

// 获取当前用户的平台币余额
export const getUserBalance = defineEventHandler(async (event) => {
    try {
        // 🔒 Authorization 头由客户端自行传入，不可作为身份依据，必须以登录会话为准
        const sessionCheck = requireSessionUserId(event);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }
        const userId = sessionCheck.userId;

        // 验证用户是否存在
        const user = await UserModel.findById(userId);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 实时从数据库获取余额
        const platformCoins = await UserModel.getPlatformCoins(userId);

        return {
            code: 200,
            data: {
                platform_coins: platformCoins
            },
            message: '获取余额成功'
        };
    } catch (error) {
        console.error('[余额查询] 异常:', error);
        return {
            code: 500,
            message: '获取余额失败'
        };
    }
});

// 获取用户角色信息（不分子账号，直接返回所有角色）
export const getUserCharacters = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人角色列表（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 检查用户是否存在
        const user = await UserModel.findById(user_id);
        if (!user) {
            return {
                code: 404,
                message: '用户不存在'
            };
        }

        // 获取用户的所有角色（不分子账号）
        const GameCharactersModel = await import('../model/gameCharacters');
        const characters = await GameCharactersModel.findByUserId(user_id);

        // 批量查 gameservers 真实名称（同时尝试 server_id 列和 id 列，兼容两种存储情况）
        const GameServersModel = await import('../model/gameServers');
        const PlayerBanStatusModel = await import('../model/playerBanStatus');
        const uniqueServerIds = [...new Set(characters.map(c => c.server_id).filter(Boolean))];
        const serverNameMap: Record<number, string> = {};
        const nowMs = Date.now();
        const [banRows] = await Promise.all([
            PlayerBanStatusModel.getActiveBanRowsByPlayerIds(
                characters.map(c => c.uuid).filter(Boolean),
                nowMs
            ),
            ...uniqueServerIds.map(async (sid) => {
                const n = Number(sid);
                const gs = (await GameServersModel.getByServerId(n)) || (await GameServersModel.getById(n));
                if (gs) serverNameMap[n] = gs.name;
            })
        ]);

        return {
            code: 200,
            data: {
                user_id: user_id,
                characters: characters.map(char => ({
                    id: char.id,
                    uuid: char.uuid,
                    subuser_id: char.subuser_id,
                    character_name: char.character_name,
                    character_level: char.character_level,
                    // 优先用 gameservers.name，兜底用 GameCharacters 里的旧值
                    server_name: serverNameMap[Number(char.server_id)] || char.server_name,
                    server_id: char.server_id,
                    game_id: char.game_id,
                    last_login_at: char.last_login_at,
                    ban_status: PlayerBanStatusModel.resolveCharacterBanFromRows(banRows, char.uuid, char.server_id, nowMs)
                }))
            },
            message: '获取用户角色信息成功'
        };
    } catch (error) {
        console.error('获取用户角色信息出错:', error);
        throw createError({
            status: 500,
            message: '获取用户角色信息时发生错误'
        });
    }
});

// 根据用户ID查询礼包购买记录（支持日期和类型过滤）
export const getPlayerGiftPackageRecords = defineEventHandler(async (event) => {
    try {
        const query = getQuery(event);
        const user_id = parseInt(query.user_id as string);
        const page = parseInt(query.page as string) || 1;
        const pageSize = parseInt(query.pageSize as string) || 10;
        const startDate = query.startDate as string;
        const endDate = query.endDate as string;
        const packageType = query.packageType as string || 'all'; // all, purchased, daily, cumulative

        if (!user_id || isNaN(user_id)) {
            return {
                code: 400,
                message: '缺少用户ID参数'
            };
        }

        // 🔒 身份绑定：禁止查询他人礼包记录（IDOR）
        const sessionCheck = requireSessionUserId(event, user_id);
        if (!sessionCheck.ok) {
            return sessionCheck.response;
        }

        // 获取礼包购买记录（用户端强制限制最近 3 天，忽略前端传入的 startDate 早于3天前的情况）
        const effectiveStartDate = clampPlayerStartDate(startDate);

        const records = await ExternalGiftPackageModel.getPlayerGiftPackageRecords(
            user_id,
            page,
            pageSize,
            effectiveStartDate,
            endDate,
            packageType
        );

        // 获取总数
        const total = await ExternalGiftPackageModel.getPlayerGiftPackageRecordsCount(
            user_id,
            effectiveStartDate,
            endDate,
            packageType
        );

        return {
            code: 200,
            data: {
                records,
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.ceil(total / pageSize)
                },
                filters: {
                    user_id,
                    startDate,
                    endDate,
                    packageType
                }
            },
            message: '获取礼包记录成功'
        };
    } catch (error) {
        console.error('获取玩家礼包记录出错:', error);
        throw createError({
            status: 500,
            message: '获取礼包记录时发生错误'
        });
    }
});
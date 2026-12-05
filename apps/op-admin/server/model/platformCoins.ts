import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool, sql } from '../db';

// 代理间平台币转账
export type AdminPlatformCoinTransaction = {
    id: number;
    from_channel_code: string;
    to_channel_code: string;
    from_admin_name: string;
    to_admin_name: string;
    amount: number;
    from_balance_before: number;
    from_balance_after: number;
    to_balance_before: number;
    to_balance_after: number;
    remark?: string;
    operator_channel_code?: string;
    created_at?: string;
};

// 代理给玩家平台币转账
export type AdminToPlayerPlatformCoinTransaction = {
    id: number;
    admin_channel_code: string;
    admin_name: string;
    user_id: number;
    user_channel_code?: string;
    game_code?: string;
    game_name?: string;
    amount: number;
    admin_balance_before: number;
    admin_balance_after: number;
    player_balance_before: number;
    player_balance_after: number;
    remark?: string;
    operator_channel_code?: string;
    created_at?: string;
};

export class PlayerCoinTransferError extends Error {
    constructor(message: string, readonly statusCode = 400) { super(message); }
}

// PaymentRecords.amount 是 DECIMAL(10, 2)，代理余额、代理间流水是 DECIMAL(15, 2)。
export const MAX_PLATFORM_COIN_GRANT = 99_999_999.99;
const MAX_BALANCE_CENTS = 999_999_999_999_999;

type FundingActor = { adminId: number; claimedChannel?: unknown; claimedOperator?: unknown };

function signedAmount(input: unknown, max: number) {
    const text = typeof input === 'string' ? input.trim() : String(input);
    const amount = Number(text);
    if ((typeof input !== 'number' && typeof input !== 'string') || !/^-?\d+(?:\.\d{1,2})?$/.test(text)
        || !Number.isFinite(amount) || amount === 0 || Math.abs(amount) > max) {
        throw new PlayerCoinTransferError('请输入非零金额，最多两位小数且不能超出限额');
    }
    return amount;
}

async function lockFundingActor(connection: PoolConnection, actor: FundingActor) {
    if (!Number.isSafeInteger(actor.adminId) || actor.adminId < 1) {
        throw new PlayerCoinTransferError('需要有效的管理员会话', 401);
    }
    const [rows] = await connection.query<RowDataPacket[]>(
        'SELECT id, name, level, is_active, channel_code, available_platform_coins FROM Admins WHERE id = ? FOR UPDATE',
        [actor.adminId],
    );
    const admin = rows[0];
    if (!admin || admin.level !== 0 || Number(admin.is_active) !== 1 || !admin.channel_code) {
        throw new PlayerCoinTransferError('只有已启用的超级管理员可以操作平台币', 403);
    }
    if ((actor.claimedChannel !== undefined && actor.claimedChannel !== admin.channel_code)
        || (actor.claimedOperator !== undefined && actor.claimedOperator !== admin.channel_code)) {
        throw new PlayerCoinTransferError('操作人和出账渠道须属于当前会话', 403);
    }
    return admin;
}

function balanceAfter(balance: number, change: number) {
    const cents = Math.round(balance * 100) + Math.round(change * 100);
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_BALANCE_CENTS) {
        throw new PlayerCoinTransferError('余额不足或超出可用范围');
    }
    return cents / 100;
}

// 正数从操作者转出，负数从同一目标回收。两个余额和流水必须一同提交。
export const transferBetweenAdmins = async (actor: FundingActor, targetChannel: string, input: unknown, remark = '') => {
    const amount = signedAmount(input, MAX_BALANCE_CENTS / 100);
    if (typeof remark !== 'string' || remark.length > 500) throw new PlayerCoinTransferError('转账备注无效');
    if (typeof targetChannel !== 'string' || !targetChannel.trim()) throw new PlayerCoinTransferError('缺少目标渠道');
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const from = await lockFundingActor(connection, actor);
        const [rows] = await connection.query<RowDataPacket[]>(
            'SELECT id, name, level, channel_code, is_active, available_platform_coins FROM Admins WHERE channel_code = ? FOR UPDATE',
            [targetChannel],
        );
        const to = rows[0];
        if (rows.length !== 1 || !to || to.id === from.id || Number(to.is_active) !== 1 || to.level < 1 || to.level > 4) {
            throw new PlayerCoinTransferError('目标渠道须唯一对应一名启用的代理');
        }
        const fromBefore = Number(from.available_platform_coins ?? 0);
        const toBefore = Number(to.available_platform_coins ?? 0);
        const fromAfter = balanceAfter(fromBefore, -amount);
        const toAfter = balanceAfter(toBefore, amount);
        await connection.execute('UPDATE Admins SET available_platform_coins = ? WHERE id = ?', [fromAfter, from.id]);
        await connection.execute('UPDATE Admins SET available_platform_coins = ? WHERE id = ?', [toAfter, to.id]);
        await connection.execute(
            `INSERT INTO AdminPlatformCoinTransactions
               (from_channel_code, to_channel_code, from_admin_name, to_admin_name, amount,
                from_balance_before, from_balance_after, to_balance_before, to_balance_after, remark, operator_channel_code)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [from.channel_code, to.channel_code, from.name, to.name, amount, fromBefore, fromAfter, toBefore, toAfter, remark, from.channel_code],
        );
        await connection.commit();
        return { success: true, message: '转账成功' };
    } catch (error) {
        await connection.rollback().catch(() => connection.destroy());
        throw error;
    } finally {
        connection.release();
    }
};

type PlayerGrant = {
    adminId: number;
    userId: number;
    account: string;
    thirdpartyUid: string;
    amount: number;
    requestId: string;
};

type FundingAccount = FundingActor | PlayerGrant;

const transferPlayerBalance = async (
    fundingAccount: FundingAccount,
    userId: number,
    amount: number,
    remark: string,
) => {
    if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isFinite(amount) || amount === 0) {
        throw new PlayerCoinTransferError('用户ID或金额无效');
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const isGrant = 'requestId' in fundingAccount;
        const admin = await lockFundingActor(connection, fundingAccount);
        const adminChannelCode: string = admin.channel_code;
        const operatorChannelCode = adminChannelCode;
        const transactionId = isGrant
            ? `bonus_tg_${admin.id}_${fundingAccount.requestId.toLowerCase()}`
            : `bonus_${Date.now()}_${userId}_${Math.random().toString(36).slice(2, 11)}`;

        // 相同管理员的确认请求由管理员余额行锁串行处理，流水唯一键跨进程保留结果。
        if (isGrant) {
            const [receipts] = await connection.query<RowDataPacket[]>(
                `SELECT user_id, ptb_change, payment_status, product_name, mch_order_id
                 FROM PaymentRecords WHERE transaction_id = ?`,
                [transactionId],
            );
            const receipt = receipts[0];
            if (receipt) {
                if (Number(receipt.user_id) !== userId || Number(receipt.ptb_change) !== amount
                    || receipt.payment_status !== 3 || receipt.product_name !== '管理员发放'
                    || receipt.mch_order_id !== transactionId) {
                    throw new PlayerCoinTransferError('发放确认已用于其他请求，请重新查询玩家');
                }
                await connection.commit();
                return { success: true as const, message: '已发放', replayed: true };
            }
        }

        const [users] = await connection.query<RowDataPacket[]>(
            `SELECT id, username, status, platform_coins, channel_code, game_code, thirdparty_uid
             FROM Users WHERE id = ? FOR UPDATE`,
            [userId],
        );
        const user = users[0];
        if (!user) throw new PlayerCoinTransferError('玩家不存在');
        if (isGrant) {
            if ((user.username || user.thirdparty_uid) !== fundingAccount.account
                || user.thirdparty_uid !== fundingAccount.thirdpartyUid) {
                throw new PlayerCoinTransferError('玩家账号信息已变更，请重新查询');
            }
            if ((user.status ?? 0) !== 0) throw new PlayerCoinTransferError('该玩家账号已禁用');
        }

        const adminBalance = Number(admin.available_platform_coins) || 0;
        const playerBalance = Number(user.platform_coins) || 0;
        if (amount > 0 && adminBalance < amount) throw new PlayerCoinTransferError('代理余额不足');
        if (amount < 0 && playerBalance < -amount) throw new PlayerCoinTransferError('玩家余额不足');

        const newAdminBalance = balanceAfter(adminBalance, -amount);
        const newPlayerBalance = balanceAfter(playerBalance, amount);
        await connection.execute('UPDATE Admins SET available_platform_coins = ? WHERE id = ?', [newAdminBalance, admin.id]);
        await connection.execute('UPDATE Users SET platform_coins = ? WHERE id = ?', [newPlayerBalance, userId]);

        await connection.query(
            `INSERT INTO AdminToPlayerPlatformCoinTransactions
                   (admin_channel_code, admin_name, user_thirdparty_uid, user_channel_code, game_code,
                    amount, admin_balance_before, admin_balance_after, player_balance_before, player_balance_after, 
                    remark, operator_channel_code) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                adminChannelCode, admin.name, user.thirdparty_uid || '', user.channel_code || '', user.game_code || '',
                amount, adminBalance, newAdminBalance, playerBalance, newPlayerBalance,
                remark, operatorChannelCode
            ],
        );

        // 管理员发放和扣除沿用主账号的余额流水格式。
        const operationType = amount > 0 ? '管理员发放' : '管理员扣除';
        await connection.query(
            `INSERT INTO PaymentRecords
                   (user_id, sub_user_id, transaction_id, wuid, payment_way, payment_id,
                    world_id, product_name, product_des, ip, amount, mch_order_id, msg,
                    server_url, device, channel_code, game_code, payment_status,
                    ptb_before, ptb_change, ptb_after)
                   VALUES (?, NULL, ?, '0', '平台币', 0, 1, ?, ?, '', ?, ?, ?, '', '', ?, ?, 3, ?, ?, ?)`,
            [
                userId, transactionId, operationType, remark || `${operationType}平台币`, Math.abs(amount),
                transactionId, `操作人:${operatorChannelCode || adminChannelCode}`, user.channel_code || '',
                user.game_code || '', playerBalance, amount, newPlayerBalance,
            ],
        );

        await connection.commit();
        const message = amount > 0 ? '发放成功' : '扣除成功';
        return { success: true as const, message, replayed: false };
    } catch (error) {
        await connection.rollback().catch(() => connection.destroy());
        throw error;
    } finally {
        connection.release();
    }
};

// 后台继续支持正数发放和负数扣除。
export const transferToPlayer = async (actor: FundingActor, userId: number, input: unknown, remark = '') => {
    const amount = signedAmount(input, MAX_PLATFORM_COIN_GRANT);
    if (typeof remark !== 'string' || remark.length > 500) throw new PlayerCoinTransferError('转账备注无效');
    const { success, message } = await transferPlayerBalance(actor, userId, amount, remark);
    return { success, message };
};

export const grantToPlayerFromAdmin = async (grant: PlayerGrant) => {
    if (!Number.isSafeInteger(grant.adminId) || grant.adminId <= 0) {
        throw new PlayerCoinTransferError('后台管理员无效');
    }
    if (!Number.isFinite(grant.amount) || grant.amount <= 0 || grant.amount > MAX_PLATFORM_COIN_GRANT
        || Number(grant.amount.toFixed(2)) !== grant.amount) {
        throw new PlayerCoinTransferError('请输入有效的正数金额，最多两位小数');
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grant.requestId)) {
        throw new PlayerCoinTransferError('发放确认无效，请重新查询玩家');
    }
    return transferPlayerBalance(grant, grant.userId, grant.amount, 'Telegram 机器人发放');
};

// 获取代理间转账记录
export const getAdminTransactions = async (channelCode: string, page: number = 1, pageSize: number = 20) => {
    const offset = (page - 1) * pageSize;
    
    const transactions = await sql({
        query: `SELECT * FROM AdminPlatformCoinTransactions 
               WHERE from_channel_code = ? OR to_channel_code = ?
               ORDER BY created_at DESC 
               LIMIT ? OFFSET ?`,
        values: [channelCode, channelCode, pageSize, offset]
    });

    const countResult = await sql({
        query: `SELECT COUNT(*) as total FROM AdminPlatformCoinTransactions 
               WHERE from_channel_code = ? OR to_channel_code = ?`,
        values: [channelCode, channelCode]
    }) as any[];

    return {
        data: transactions,
        total: countResult[0].total,
        page,
        pageSize
    };
};

// 获取代理给玩家转账记录
export const getAdminToPlayerTransactions = async (
    channelCode: string,
    page: number = 1,
    pageSize: number = 20,
    filters: { userId?: number; startDate?: string; endDate?: string } = {}
) => {
    const offset = (page - 1) * pageSize;

    const whereClauses: string[] = ['apt.admin_channel_code = ?'];
    const whereValues: any[] = [channelCode];

    if (filters.userId) {
        whereClauses.push('u.id = ?');
        whereValues.push(filters.userId);
    }
    if (filters.startDate) {
        whereClauses.push('DATE(apt.created_at) >= ?');
        whereValues.push(filters.startDate);
    }
    if (filters.endDate) {
        whereClauses.push('DATE(apt.created_at) <= ?');
        whereValues.push(filters.endDate);
    }

    const whereStr = whereClauses.join(' AND ');

    const transactions = await sql({
        query: `SELECT 
                   apt.*,
                   g.game_name,
                   u.id as user_id
                FROM AdminToPlayerPlatformCoinTransactions apt
                LEFT JOIN Games g ON apt.game_code = g.game_code
                LEFT JOIN Users u ON apt.user_thirdparty_uid = u.thirdparty_uid
                WHERE ${whereStr}
                ORDER BY apt.created_at DESC 
                LIMIT ? OFFSET ?`,
        values: [...whereValues, pageSize, offset]
    });

    const countResult = await sql({
        query: `SELECT COUNT(*) as total
                FROM AdminToPlayerPlatformCoinTransactions apt
                LEFT JOIN Users u ON apt.user_thirdparty_uid = u.thirdparty_uid
                WHERE ${whereStr}`,
        values: whereValues
    }) as any[];

    return {
        data: transactions,
        total: countResult[0].total,
        page,
        pageSize
    };
};

// 获取代理余额
export const getAdminBalance = async (channelCode: string) => {
    const result = await sql({
        query: 'SELECT platform_coins, available_platform_coins FROM Admins WHERE channel_code = ?',
        values: [channelCode]
    }) as any[];

    if (!result.length) {
        throw new Error('代理不存在');
    }

    return {
        platform_coins: parseFloat(result[0].platform_coins) || 0,
        available_platform_coins: parseFloat(result[0].available_platform_coins) || 0
    };
};

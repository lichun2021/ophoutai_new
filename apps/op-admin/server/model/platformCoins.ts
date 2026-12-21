import type { RowDataPacket } from 'mysql2/promise';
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

// 代理间转账
export const transferBetweenAdmins = async (
    fromChannelCode: string,
    toChannelCode: string,
    amount: number,
    remark: string = '',
    operatorChannelCode: string = ''
) => {
    try {
        await sql({ query: 'START TRANSACTION' });

        // 获取发送方信息
        const fromAdmin = await sql({
            query: 'SELECT name, available_platform_coins FROM Admins WHERE channel_code = ?',
            values: [fromChannelCode]
        }) as any[];

        if (!fromAdmin.length) {
            throw new Error('发送方代理不存在');
        }

        // 获取接收方信息
        const toAdmin = await sql({
            query: 'SELECT name, available_platform_coins FROM Admins WHERE channel_code = ?',
            values: [toChannelCode]
        }) as any[];

        if (!toAdmin.length) {
            throw new Error('接收方代理不存在');
        }

        const fromBalance = parseFloat(fromAdmin[0].available_platform_coins) || 0;
        const toBalance = parseFloat(toAdmin[0].available_platform_coins) || 0;

        if (fromBalance < amount) {
            throw new Error('余额不足');
        }

        const newFromBalance = fromBalance - amount;
        const newToBalance = toBalance + amount;

        // 更新发送方余额
        await sql({
            query: 'UPDATE Admins SET available_platform_coins = ? WHERE channel_code = ?',
            values: [newFromBalance, fromChannelCode]
        });

        // 更新接收方余额
        await sql({
            query: 'UPDATE Admins SET available_platform_coins = ? WHERE channel_code = ?',
            values: [newToBalance, toChannelCode]
        });

        // 记录流水
        await sql({
            query: `INSERT INTO AdminPlatformCoinTransactions 
                   (from_channel_code, to_channel_code, from_admin_name, to_admin_name, 
                    amount, from_balance_before, from_balance_after, to_balance_before, to_balance_after, 
                    remark, operator_channel_code) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            values: [
                fromChannelCode, toChannelCode, fromAdmin[0].name, toAdmin[0].name,
                amount, fromBalance, newFromBalance, toBalance, newToBalance,
                remark, operatorChannelCode
            ]
        });

        await sql({ query: 'COMMIT' });
        return { success: true, message: '转账成功' };
    } catch (error: any) {
        await sql({ query: 'ROLLBACK' });
        throw error;
    }
};

// 代理给玩家转账
export const transferToPlayer = async (
    adminChannelCode: string,
    userId: string,
    amount: number,
    remark: string = '',
    operatorChannelCode: string = ''
) => {
    try {
        await sql({ query: 'START TRANSACTION' });

        // 获取代理信息
        const admin = await sql({
            query: 'SELECT name, available_platform_coins FROM Admins WHERE channel_code = ?',
            values: [adminChannelCode]
        }) as any[];

        if (!admin.length) {
            throw new Error('代理不存在');
        }

        // 获取玩家信息 - 使用user_id查找
        const user = await sql({
            query: 'SELECT id, platform_coins, channel_code, game_code, thirdparty_uid FROM Users WHERE id = ?',
            values: [parseInt(userId.toString())]
        }) as any[];

        if (!user.length) {
            throw new Error('玩家不存在');
        }

        const adminBalance = parseFloat(admin[0].available_platform_coins) || 0;
        const playerBalance = parseFloat(user[0].platform_coins) || 0;

        // 支持负数：正数=发放，负数=扣除
        if (amount > 0) {
            // 发放平台币：检查代理余额
            if (adminBalance < amount) {
                throw new Error('代理余额不足');
            }
        } else if (amount < 0) {
            // 扣除平台币：检查玩家余额
            if (playerBalance < Math.abs(amount)) {
                throw new Error('玩家余额不足');
            }
        }

        const newAdminBalance = adminBalance - amount;

        // 更新代理余额
        await sql({
            query: 'UPDATE Admins SET available_platform_coins = ? WHERE channel_code = ?',
            values: [newAdminBalance, adminChannelCode]
        });

        // 更新玩家余额（使用统一方法）
        const { updatePlatformCoinsUnified } = await import('./user');
        const updateResult = await updatePlatformCoinsUnified(parseInt(userId.toString()), amount, 5);
        if (!updateResult.success) {
            throw new Error(updateResult.message || '更新玩家余额失败');
        }
        const newPlayerBalance = updateResult.newBalance!;

        // 记录流水 - 使用user_thirdparty_uid字段
        await sql({
            query: `INSERT INTO AdminToPlayerPlatformCoinTransactions 
                   (admin_channel_code, admin_name, user_thirdparty_uid, user_channel_code, game_code,
                    amount, admin_balance_before, admin_balance_after, player_balance_before, player_balance_after, 
                    remark, operator_channel_code) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            values: [
                adminChannelCode, admin[0].name, user[0].thirdparty_uid || '', user[0].channel_code || '', user[0].game_code || '',
                amount, adminBalance, newAdminBalance, playerBalance, newPlayerBalance,
                remark, operatorChannelCode
            ]
        });

        // 📝 在 PaymentRecords 中创建充值/扣除记录（保持余额链完整性）
        const transactionId = `bonus_${Date.now()}_${userId}_${Math.random().toString(36).substr(2, 9)}`;
        const operationType = amount > 0 ? '管理员发放' : '管理员扣除';
        
        await sql({
            query: `INSERT INTO PaymentRecords 
                   (user_id, sub_user_id, transaction_id, wuid, payment_way, payment_id,
                    world_id, product_name, product_des, ip, amount, mch_order_id, msg,
                    server_url, device, channel_code, game_code, payment_status,
                    ptb_before, ptb_change, ptb_after)
                   VALUES (?, ?, ?,  ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            values: [
                parseInt(userId.toString()),  // user_id
                null,                         // sub_user_id
                transactionId,                // transaction_id
                0,                          // wuid （管理员发放设置为'0'）
                "平台币",                      // payment_way
                0,                            // payment_id
                1,                            // world_id
                operationType,                // product_name
                remark || `${operationType}平台币`, // product_des
                '',                           // ip
                Math.abs(amount),             // amount (绝对值)
                transactionId,                // mch_order_id
                `操作人:${operatorChannelCode || adminChannelCode}`, // msg
                '',                           // server_url
                '',                           // device
                user[0].channel_code || '',   // channel_code
                user[0].game_code || '',      // game_code
                3,                            // payment_status (成功)
                playerBalance,                // ptb_before
                amount,                       // ptb_change (可能是正数或负数)
                newPlayerBalance              // ptb_after
            ]
        });

        await sql({ query: 'COMMIT' });
        const message = amount > 0 ? '发放成功' : '扣除成功';
        return { success: true, message };
    } catch (error: any) {
        await sql({ query: 'ROLLBACK' });
        throw error;
    }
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

// 超级管理员分配平台币（现在也受余额限制）
export const allocatePlatformCoins = async (
    fromChannelCode: string, // 改为从指定渠道分配
    toChannelCode: string,
    amount: number,
    remark: string = '',
    operatorChannelCode: string = ''
) => {
    try {
        await sql({ query: 'START TRANSACTION' });

        // 获取发送方信息（超级管理员）
        const fromAdmin = await sql({
            query: 'SELECT name, available_platform_coins FROM Admins WHERE channel_code = ?',
            values: [fromChannelCode]
        }) as any[];

        if (!fromAdmin.length) {
            throw new Error('分配方代理不存在');
        }

        // 获取接收方信息
        const toAdmin = await sql({
            query: 'SELECT name, available_platform_coins FROM Admins WHERE channel_code = ?',
            values: [toChannelCode]
        }) as any[];

        if (!toAdmin.length) {
            throw new Error('接收方代理不存在');
        }

        const fromBalance = parseFloat(fromAdmin[0].available_platform_coins) || 0;
        const toBalance = parseFloat(toAdmin[0].available_platform_coins) || 0;

        // 检查发送方余额
        if (fromBalance < amount) {
            throw new Error('分配方余额不足');
        }

        const newFromBalance = fromBalance - amount;
        const newToBalance = toBalance + amount;

        // 更新发送方余额
        await sql({
            query: 'UPDATE Admins SET available_platform_coins = ? WHERE channel_code = ?',
            values: [newFromBalance, fromChannelCode]
        });

        // 更新接收方余额
        await sql({
            query: 'UPDATE Admins SET available_platform_coins = ? WHERE channel_code = ?',
            values: [newToBalance, toChannelCode]
        });

        // 记录流水
        await sql({
            query: `INSERT INTO AdminPlatformCoinTransactions 
                   (from_channel_code, to_channel_code, from_admin_name, to_admin_name, 
                    amount, from_balance_before, from_balance_after, to_balance_before, to_balance_after, 
                    remark, operator_channel_code) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            values: [
                fromChannelCode, toChannelCode, fromAdmin[0].name, toAdmin[0].name,
                amount, fromBalance, newFromBalance, toBalance, newToBalance,
                remark, operatorChannelCode
            ]
        });

        await sql({ query: 'COMMIT' });
        return { success: true, message: '分配成功' };
    } catch (error: any) {
        await sql({ query: 'ROLLBACK' });
        throw error;
    }
};

export class PlayerCoinTransferError extends Error {
    constructor(message: string, readonly statusCode = 400) { super(message); }
}

// PaymentRecords.amount 是 DECIMAL(10, 2)，代理余额、代理间流水是 DECIMAL(15, 2)。
export const MAX_PLATFORM_COIN_GRANT = 99_999_999.99;
const MAX_BALANCE_CENTS = 999_999_999_999_999;

function balanceAfterGrant(balance: number, change: number) {
    const cents = Math.round(balance * 100) + Math.round(change * 100);
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_BALANCE_CENTS) {
        throw new PlayerCoinTransferError('余额不足或超出可用范围');
    }
    return cents / 100;
}

export type PlayerGrant = {
    adminId: number;
    userId: number;
    account: string;
    thirdpartyUid: string;
    amount: number;
    requestId: string;
};

// Telegram 机器人超管向玩家发放平台币（带管理员行锁与 transaction_id 幂等保护）
export const grantToPlayerFromAdmin = async (grant: PlayerGrant) => {
    if (!Number.isSafeInteger(grant.adminId) || grant.adminId <= 0) {
        throw new PlayerCoinTransferError('后台管理员无效');
    }
    if (!Number.isSafeInteger(grant.userId) || grant.userId <= 0) {
        throw new PlayerCoinTransferError('用户ID无效');
    }
    if (!Number.isFinite(grant.amount) || grant.amount <= 0 || grant.amount > MAX_PLATFORM_COIN_GRANT
        || Number(grant.amount.toFixed(2)) !== grant.amount) {
        throw new PlayerCoinTransferError('请输入有效的正数金额，最多两位小数');
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grant.requestId)) {
        throw new PlayerCoinTransferError('发放确认无效，请重新查询玩家');
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [adminRows] = await connection.query<RowDataPacket[]>(
            'SELECT id, name, level, is_active, channel_code, available_platform_coins FROM Admins WHERE id = ? FOR UPDATE',
            [grant.adminId],
        );
        const admin = adminRows[0];
        if (!admin || admin.level !== 0 || Number(admin.is_active) !== 1 || !admin.channel_code) {
            throw new PlayerCoinTransferError('只有已启用的超级管理员可以操作平台币', 403);
        }

        const adminChannelCode: string = admin.channel_code;
        const transactionId = `bonus_tg_${admin.id}_${grant.requestId.toLowerCase()}`;

        // 相同管理员的确认请求由管理员余额行锁串行处理，流水唯一键跨进程保留结果。
        const [receipts] = await connection.query<RowDataPacket[]>(
            `SELECT user_id, ptb_change, payment_status, product_name, mch_order_id
             FROM PaymentRecords WHERE transaction_id = ?`,
            [transactionId],
        );
        const receipt = receipts[0];
        if (receipt) {
            if (Number(receipt.user_id) !== grant.userId || Number(receipt.ptb_change) !== grant.amount
                || receipt.payment_status !== 3 || receipt.product_name !== '管理员发放'
                || receipt.mch_order_id !== transactionId) {
                throw new PlayerCoinTransferError('发放确认已用于其他请求，请重新查询玩家');
            }
            await connection.commit();
            return { success: true as const, message: '已发放', replayed: true };
        }

        const [users] = await connection.query<RowDataPacket[]>(
            `SELECT id, username, status, platform_coins, channel_code, game_code, thirdparty_uid
             FROM Users WHERE id = ? FOR UPDATE`,
            [grant.userId],
        );
        const user = users[0];
        if (!user) throw new PlayerCoinTransferError('玩家不存在');
        if ((user.username || user.thirdparty_uid) !== grant.account
            || user.thirdparty_uid !== grant.thirdpartyUid) {
            throw new PlayerCoinTransferError('玩家账号信息已变更，请重新查询');
        }
        if ((user.status ?? 0) !== 0) throw new PlayerCoinTransferError('该玩家账号已禁用');

        const adminBalance = Number(admin.available_platform_coins) || 0;
        const playerBalance = Number(user.platform_coins) || 0;
        if (adminBalance < grant.amount) throw new PlayerCoinTransferError('代理余额不足');

        const newAdminBalance = balanceAfterGrant(adminBalance, -grant.amount);
        const newPlayerBalance = balanceAfterGrant(playerBalance, grant.amount);
        await connection.execute('UPDATE Admins SET available_platform_coins = ? WHERE id = ?', [newAdminBalance, admin.id]);
        await connection.execute('UPDATE Users SET platform_coins = ? WHERE id = ?', [newPlayerBalance, grant.userId]);

        const remark = 'Telegram 机器人发放';
        await connection.query(
            `INSERT INTO AdminToPlayerPlatformCoinTransactions
                   (admin_channel_code, admin_name, user_thirdparty_uid, user_channel_code, game_code,
                    amount, admin_balance_before, admin_balance_after, player_balance_before, player_balance_after,
                    remark, operator_channel_code)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                adminChannelCode, admin.name, user.thirdparty_uid || '', user.channel_code || '', user.game_code || '',
                grant.amount, adminBalance, newAdminBalance, playerBalance, newPlayerBalance,
                remark, adminChannelCode
            ],
        );

        await connection.query(
            `INSERT INTO PaymentRecords
                   (user_id, sub_user_id, transaction_id, wuid, payment_way, payment_id,
                    world_id, product_name, product_des, ip, amount, mch_order_id, msg,
                    server_url, device, channel_code, game_code, payment_status,
                    ptb_before, ptb_change, ptb_after)
                   VALUES (?, NULL, ?, '0', '平台币', 0, 1, '管理员发放', ?, '', ?, ?, ?, '', '', ?, ?, 3, ?, ?, ?)`,
            [
                grant.userId, transactionId, remark, grant.amount,
                transactionId, `操作人:${adminChannelCode}`, user.channel_code || '',
                user.game_code || '', playerBalance, grant.amount, newPlayerBalance,
            ],
        );

        await connection.commit();
        return { success: true as const, message: '发放成功', replayed: false };
    } catch (error) {
        await connection.rollback().catch(() => connection.destroy());
        throw error;
    } finally {
        connection.release();
    }
};
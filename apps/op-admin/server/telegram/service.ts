// Telegram Bot 数据服务层
import { sql } from '../db';
import * as PaymentModel from '../model/payment';
import * as GameServersModel from '../model/gameServers';

// 获取今天的日期范围（中国时区）
const getTodayRange = () => {
    const now = new Date();
    const offset = 8 * 60; // 中国时区 UTC+8
    const chinaTime = new Date(now.getTime() + offset * 60 * 1000);
    
    const year = chinaTime.getUTCFullYear();
    const month = String(chinaTime.getUTCMonth() + 1).padStart(2, '0');
    const day = String(chinaTime.getUTCDate()).padStart(2, '0');
    
    const todayStart = `${year}-${month}-${day} 00:00:00`;
    const todayEnd = `${year}-${month}-${day} 23:59:59`;
    
    return { todayStart, todayEnd, dateStr: `${year}-${month}-${day}` };
};

import { getChinaDayRange } from '../utils/timezone';
export { getChinaDayRange };

/**
 * 获取今日综合统计数据
 */
export const getTodayStats = async () => {
    const { dateStr: today, dayStart, nextDayStart } = getChinaDayRange();
    
    // 查询今日充值数据（半开区间命中 idx_created_at 索引；payment_status = 3 表示成功，排除平台币支付）
    const rechargeQuery = `
        SELECT 
            COUNT(*) as total_orders,
            COUNT(DISTINCT user_id) as unique_users,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN amount ELSE 0 END), 0) as success_amount,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN 1 ELSE 0 END), 0) as success_orders
        FROM PaymentRecords
        WHERE created_at >= ? AND created_at < ?
        AND (payment_way NOT LIKE '%平台币%' OR payment_way IS NULL OR payment_way = '')
    `;
    
    const rechargeResult: any = await sql({
        query: rechargeQuery,
        values: [dayStart, nextDayStart]
    });
    
    // 查询今日登录数据
    const { todayStart, todayEnd } = getTodayRange();
    const loginQuery = `
        SELECT 
            COUNT(*) as total_logins,
            COUNT(DISTINCT username) as unique_users
        FROM UserLoginLogs
        WHERE login_time >= ? AND login_time <= ?
    `;
    
    const loginResult: any = await sql({
        query: loginQuery,
        values: [todayStart, todayEnd]
    });
    
    // 查询在线人数（最近15分钟有登录记录的）
    const onlineQuery = `
        SELECT COUNT(DISTINCT username) as online_users
        FROM UserLoginLogs
        WHERE login_time >= DATE_SUB(NOW(), INTERVAL 15 MINUTE)
    `;
    
    const onlineResult: any = await sql({
        query: onlineQuery,
        values: []
    });
    
    return {
        dateStr: today,
        recharge: rechargeResult[0],
        login: loginResult[0],
        online: onlineResult[0]
    };
};

/**
 * 获取今日充值详细数据（按支付方式和渠道）
 * 使用 [dayStart, nextDayStart) 范围查询命中 idx_created_at 索引，避免 DATE(created_at) 全索引扫描
 */
export const getTodayRechargeDetails = async () => {
    const { dateStr: today, dayStart, nextDayStart } = getChinaDayRange();
    const cashCondition = "(payment_way NOT LIKE '%平台币%' OR payment_way IS NULL OR payment_way = '')";
    
    // 1. 今日总体统计（单次范围扫描完成成功金额/成功笔数/现金总笔数/平台币总笔数）
    const summaryQuery = `
        SELECT 
            COALESCE(SUM(CASE WHEN ${cashCondition} AND payment_status = 3 THEN 1 ELSE 0 END), 0) as success_count,
            COALESCE(SUM(CASE WHEN ${cashCondition} AND payment_status = 3 THEN amount ELSE 0 END), 0) as success_amount,
            COALESCE(SUM(CASE WHEN ${cashCondition} THEN 1 ELSE 0 END), 0) as cash_total_count,
            COALESCE(SUM(CASE WHEN payment_way LIKE '%平台币%' THEN 1 ELSE 0 END), 0) as ptb_total_count
        FROM PaymentRecords
        WHERE created_at >= ? AND created_at < ?
    `;
    
    // 2. 按支付方式统计
    const paymentWayQuery = `
        SELECT 
            payment_way,
            COUNT(*) as order_count,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN amount ELSE 0 END), 0) as success_amount,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN 1 ELSE 0 END), 0) as success_count
        FROM PaymentRecords
        WHERE created_at >= ? AND created_at < ?
        AND ${cashCondition}
        GROUP BY payment_way
        ORDER BY success_amount DESC
    `;
    
    // 3. 按渠道统计 TOP5
    const channelQuery = `
        SELECT 
            channel_code,
            COUNT(*) as order_count,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN amount ELSE 0 END), 0) as success_amount,
            COALESCE(SUM(CASE WHEN payment_status = 3 THEN 1 ELSE 0 END), 0) as success_count
        FROM PaymentRecords
        WHERE created_at >= ? AND created_at < ?
        AND ${cashCondition}
        GROUP BY channel_code
        ORDER BY success_amount DESC
        LIMIT 5
    `;
    
    const [summaryResult, paymentWayResult, channelResult]: any = await Promise.all([
        sql({ query: summaryQuery, values: [dayStart, nextDayStart] }),
        sql({ query: paymentWayQuery, values: [dayStart, nextDayStart] }),
        sql({ query: channelQuery, values: [dayStart, nextDayStart] })
    ]);

    const summary = summaryResult[0] || {};
    
    return {
        dateStr: today,
        // 总体统计（与后台卡片一致）
        todaySuccessCount: Number(summary.success_count || 0),
        todaySuccessAmount: parseFloat(summary.success_amount || 0).toFixed(2),
        todayCashTotalCount: Number(summary.cash_total_count || 0),   // 现金订单总数
        todayPtbTotalCount: Number(summary.ptb_total_count || 0),     // 平台币订单总数
        // 详细分组
        byPaymentWay: paymentWayResult,
        byChannel: channelResult
    };
};

/**
 * 获取在线用户统计（从游戏服查询）
 */
export const getOnlineStats = async () => {
    try {
        // 获取所有启用的游戏服，count_online=0 的服不统计
        const servers = (await GameServersModel.listActive()).filter(s => (s as any).count_online !== 0);
        
        if (servers.length === 0) {
            return {
                totalOnline: 0,
                totalRegister: 0,
                servers: [],
                error: '没有启用的游戏服'
            };
        }

        const now = new Date();
        const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
        const sendTime = `${pad(now.getSeconds())}`;

        // 并行查询所有游戏服的在线数据
        const results = await Promise.allSettled(
            servers.map(async (server) => {
                const worldId = ((server as any).server_id ?? GameServersModel.extractWorldIdFromBName(server.bname || '')) || server.id || 1;
                const areaId = Number(worldId);
                const partition = 10000 + Number(worldId);
                const url = `${(server.webhost || '').replace(/\/$/, '')}/script/idip/4295`;

                try {
                    console.log(`[Bot在线查询] ${server.name} - 请求在线数据`);
                    
                    const res = await fetch(url, {
                        redirect: 'error',
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            head: {
                                Cmdid: 10282085,
                                Seqid: 1,
                                ServiceName: 'idip',
                                SendTime: sendTime,
                                PlatId: 1, // 不区分平台，返回总在线数
                                AreaId: areaId,
                                Partition: partition
                            },
                            body: {}
                        }),
                        signal: AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined
                    });

                    const json = await res.json().catch(() => ({}));
                    const body: any = (json && json.body) || {};

                    const registerNum = Number(body.RegisterNum || 0);
                    const onlineNum = Number(body.OnlineNum || 0);
                    const onlineIOS = Number(body.IosOnlineNum || 0);
                    const onlineAndroid = Number(body.AndroidOnlineNum || 0);

                    console.log(`[Bot在线查询] ${server.name} - 在线: ${onlineNum}, 注册: ${registerNum}`);

                    return {
                        id: server.id,
                        name: server.name,
                        register: registerNum,
                        online: onlineNum,
                        onlineAndroid: onlineAndroid,
                        onlineIOS: onlineIOS
                    };
                } catch (err: any) {
                    console.error(`[Bot在线查询] ${server.name} - 失败:`, err.message);
                    return {
                        id: server.id,
                        name: server.name,
                        register: 0,
                        online: 0,
                        onlineAndroid: 0,
                        onlineIOS: 0,
                        error: err.message
                    };
                }
            })
        );

        // 统计总在线数和注册数
        let totalOnline = 0;
        let totalRegister = 0;
        const serverStats: any[] = [];

        results.forEach((result) => {
            if (result.status === 'fulfilled' && result.value) {
                const data = result.value;
                totalOnline += data.online;
                totalRegister += data.register;
                serverStats.push(data);
            }
        });

        return {
            totalOnline,
            totalRegister,
            servers: serverStats
        };
    } catch (error) {
        console.error('[Bot在线查询] 失败:', error);
        return {
            totalOnline: 0,
            totalRegister: 0,
            servers: [],
            error: String(error)
        };
    }
};

/**
 * 查询订单详情
 * 方式1：直接调用 Model（当前使用）
 */
export const getOrderDetail = async (orderId: string) => {
    // 使用 PaymentModel 的方法查询
    let order = await PaymentModel.detailByTransId(orderId);
    
    // 如果按交易ID没找到，尝试按第三方订单号查找
    if (!order) {
        order = await PaymentModel.detailByMchOrderId(orderId);
    }
    
    return order;
};


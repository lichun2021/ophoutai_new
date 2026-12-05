import { createError, readBody, type H3Event } from 'h3';
import type { PoolConnection } from 'mysql2/promise';
import { toPaymentMinorUnits } from '@quantum/shared/server/utils/giftPaymentAmount';
import { pool } from '../db';
import * as Settlements from '../model/settlements';

type Action<T> = (db: PoolConnection, actor: Settlements.SettlementActor, body: Record<string, unknown>) => Promise<T>;

async function withActor<T>(evt: H3Event, write: boolean, action: Action<T>) {
    const actorId = evt.context.adminId;
    if (!Number.isSafeInteger(actorId) || actorId <= 0) throw createError({ statusCode: 401, message: '需要有效管理员会话' });
    const body = await readBody(evt) || {};
    if (body.admin_id !== undefined && String(body.admin_id) !== String(actorId)) {
        throw createError({ statusCode: 403, message: '只能以本账号办理结算' });
    }
    const db = await pool.getConnection();
    try {
        if (write) await db.beginTransaction();
        const actor = await Settlements.getSettlementActor(db, actorId, write);
        if (!actor || actor.is_active !== 1 || !Number.isInteger(actor.level) || actor.level < 0 || actor.level > 4) {
            throw createError({ statusCode: 403, message: '账号无效或已停用' });
        }
        const result = await action(db, actor, body);
        if (write) await db.commit();
        return result;
    } catch (error) {
        if (write) await db.rollback();
        throw error;
    } finally {
        db.release();
    }
}

function mayApply(actor: Settlements.SettlementActor) {
    return [1, 2].includes(actor.level) && !!actor.channel_code && actor.divide_rate > 0 && actor.divide_rate <= 100;
}

export const calculateWithdrawableAmount = (evt: H3Event) => withActor(evt, false, async (db, actor) => {
    if (!mayApply(actor)) throw createError({ statusCode: 403, message: '此账号不可申请结算' });
    return { success: true, data: await Settlements.getSettlementBalance(db, actor) };
});

function address(value: unknown) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) {
        throw createError({ statusCode: 400, message: '收款地址无效' });
    }
    return value.trim();
}

export const submitSettlementRequest = (evt: H3Event) => withActor(evt, true, async (db, actor, body) => {
    if (!mayApply(actor)) {
        throw createError({ statusCode: 403, message: '此账号不可申请结算' });
    }
    const cents = toPaymentMinorUnits(body.settlement_amount);
    if (!cents) throw createError({ statusCode: 400, message: '结算金额必须为正数，最多两位小数' });
    const uAddress = address(body.u_address);
    const method = body.settlement_method ?? 'U';
    if (method !== 'U' && method !== 'Bank' && method !== 'Alipay' && method !== 'WeChat') {
        throw createError({ statusCode: 400, message: '结算方式无效' });
    }
    // Locking the applicant in withActor serializes concurrent applications across service instances.
    const balance = await Settlements.getSettlementBalance(db, actor);
    if (cents > Math.round(balance.withdrawable_amount * 100)) {
        throw createError({ statusCode: 409, message: '申请金额超过当前可提现金额' });
    }
    const data = await Settlements.insert({
        admin_id: actor.id, admin_name: actor.name, admin_level: actor.level, channel_code: actor.channel_code!,
        total_amount: balance.available_amount, divide_rate: actor.divide_rate,
        settlement_amount: cents / 100, status: 0, u_address: uAddress, settlement_method: method,
        remark: typeof body.remark === 'string' ? body.remark : '',
    }, db);
    const warning = !actor.u_address ? '账户未绑定U地址' : actor.u_address !== uAddress ? '提交的U地址与账户绑定地址不一致' : '';
    return { success: true, message: '结算申请提交成功', data, warning };
});

export const getAdminUAddress = (evt: H3Event) => withActor(evt, false, async (_db, actor) => ({
    success: true, data: { u_address: actor.u_address || '', has_u_address: !!actor.u_address },
}));

export const updateAdminUAddress = (evt: H3Event) => withActor(evt, true, async (db, actor, body) => {
    const uAddress = address(body.u_address);
    if (uAddress.length < 10) throw createError({ statusCode: 400, message: 'U地址格式不正确' });
    await db.execute('UPDATE Admins SET u_address=? WHERE id=?', [uAddress, actor.id]);
    return { success: true, message: 'U地址更新成功' };
});

function list(evt: H3Event, onlyChildren: boolean) {
    return withActor(evt, false, async (db, actor, body) => {
        const page = Number(body.page ?? 1), pageSize = Number(body.page_size ?? 20);
        const status = body.status === '' || body.status == null ? undefined : Number(body.status);
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200 ||
            !Number.isSafeInteger((page - 1) * pageSize) || (status !== undefined && ![0, 1, 2].includes(status))) {
            throw createError({ statusCode: 400, message: '分页或结算状态无效' });
        }
        const channel = typeof body.selected_agent === 'string' ? body.selected_agent : undefined;
        const data = await Settlements.listSettlements(db, actor, onlyChildren, page, pageSize, channel, status);
        return { success: true, data };
    });
}

export const getSettlementRecords = (evt: H3Event) => list(evt, false);
export const getChildSettlementRequests = (evt: H3Event) => list(evt, true);

export const reviewSettlementRequest = (evt: H3Event) => withActor(evt, true, async (db, actor, body) => {
    const id = Number(body.settlement_id);
    const status = body.status;
    if (!Number.isSafeInteger(id) || id <= 0 || (status !== 1 && status !== 2)) {
        throw createError({ statusCode: 400, message: '结算申请或审批状态无效' });
    }
    await Settlements.reviewPendingSettlement(db, actor, id, status, typeof body.remark === 'string' ? body.remark : '');
    return { success: true, message: `结算申请${status === 1 ? '通过' : '拒绝'}成功` };
});

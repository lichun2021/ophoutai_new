import { createError } from 'h3';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { sql } from '../db';
import { toPaymentMinorUnits } from '@quantum/shared/server/utils/giftPaymentAmount';

export type Settlement = {
    id?: number;
    admin_id: number;
    admin_name: string;
    admin_level: number;
    total_amount?: number;
    divide_rate?: number;
    settlement_amount?: number;
    status?: number;
    settlement_date?: string;
    created_at?: string;
    updated_at?: string;
    remark?: string;
    u_address?: string;
    settlement_method?: 'U' | 'Alipay' | 'WeChat' | 'Bank';
    channel_code?: string;
};

export const findByAdminId = async (admin_id: number) => {
    const result = await sql({
        query: 'SELECT * FROM Settlements WHERE admin_id = ? ORDER BY created_at DESC',
        values: [admin_id],
    }) as any;
    return result as Settlement[];
};

export const findById = async (id: number) => {
    const result = await sql({
        query: 'SELECT * FROM Settlements WHERE id = ?',
        values: [id],
    }) as any;
    return result.length === 1 ? result[0] as Settlement : null;
};

export const findByStatus = async (status: number) => {
    const result = await sql({
        query: 'SELECT * FROM Settlements WHERE status = ? ORDER BY created_at DESC',
        values: [status],
    }) as any;
    return result as Settlement[];
};

export const findPendingByAdminId = async (admin_id: number) => {
    const result = await sql({
        query: 'SELECT * FROM Settlements WHERE admin_id = ? AND status = 0 ORDER BY created_at DESC',
        values: [admin_id],
    }) as any;
    return result as Settlement[];
};

export const read = async () => {
    const settlements = await sql({
        query: 'SELECT * FROM Settlements ORDER BY created_at DESC',
    });
    return settlements as Settlement[];
};

export const readPage = async (
    pageIndex: number, 
    pageSize: number = 10, 
    admin_id?: number, 
    status?: number, 
    admin_level?: number,
    start_time?: string,
    end_time?: string
) => {
    const offset = (pageIndex - 1) * pageSize;
    
    let _sql = {
        query: 'SELECT * FROM Settlements',
        values: [] as (string | number)[],
    };
    
    const conditions = [];
    
    if (admin_id !== undefined) {
        conditions.push('admin_id = ?');
        _sql.values.push(admin_id);
    }
    
    if (status !== undefined) {
        conditions.push('status = ?');
        _sql.values.push(status);
    }
    
    if (admin_level !== undefined) {
        conditions.push('admin_level = ?');
        _sql.values.push(admin_level);
    }
    
    if (start_time && end_time) {
        conditions.push('timestamp(created_at) between ? and ?');
        _sql.values.push(start_time, end_time);
    }
    
    if (conditions.length > 0) {
        _sql.query += ' WHERE ' + conditions.join(' AND ');
    }
    
    _sql.query += ' ORDER BY created_at DESC LIMIT ?, ?';
    _sql.values.push(offset, pageSize);
    
    const settlements = await sql(_sql);
    return settlements as Settlement[];
};

export const count = async (
    admin_id?: number, 
    status?: number, 
    admin_level?: number,
    start_time?: string,
    end_time?: string
) => {
    try {
        let _sql = {
            query: 'SELECT COUNT(*) AS total FROM Settlements',
            values: [] as (string | number)[],
        };
        
        const conditions = [];
        
        if (admin_id !== undefined) {
            conditions.push('admin_id = ?');
            _sql.values.push(admin_id);
        }
        
        if (status !== undefined) {
            conditions.push('status = ?');
            _sql.values.push(status);
        }
        
        if (admin_level !== undefined) {
            conditions.push('admin_level = ?');
            _sql.values.push(admin_level);
        }
        
        if (start_time && end_time) {
            conditions.push('timestamp(created_at) between ? and ?');
            _sql.values.push(start_time, end_time);
        }
        
        if (conditions.length > 0) {
            _sql.query += ' WHERE ' + conditions.join(' AND ');
        }
        
        const result: any = await sql(_sql);
        const rows = result as { total: number }[];
        return rows[0].total;
    } catch (error) {
        console.error('Failed to count Settlements:', error);
        return 0;
    }
};

export const getTotalAmountByStatus = async (status: number, admin_id?: number) => {
    try {
        let _sql = {
            query: 'SELECT SUM(settlement_amount) AS total FROM Settlements WHERE status = ?',
            values: [status] as number[],
        };
        
        if (admin_id !== undefined) {
            _sql.query += ' AND admin_id = ?';
            _sql.values.push(admin_id);
        }
        
        const result: any = await sql(_sql);
        const rows = result as { total: number }[];
        return rows[0].total || 0;
    } catch (error) {
        console.error('Failed to get total settlement amount:', error);
        return 0;
    }
};

export const insert = async (settlementData: Omit<Settlement, 'id' | 'created_at' | 'updated_at'>, connection: PoolConnection) => {
    const [result] = await connection.execute(
        'INSERT INTO Settlements (admin_id, admin_name, admin_level, total_amount, divide_rate, settlement_amount, status, settlement_date, remark, u_address, settlement_method, channel_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
            settlementData.admin_id,
            settlementData.admin_name,
            settlementData.admin_level,
            settlementData.total_amount || 0,
            settlementData.divide_rate || 0,
            settlementData.settlement_amount || 0,
            settlementData.status || 0,
            settlementData.settlement_date || null,
            settlementData.remark || '',
            settlementData.u_address || '',
            settlementData.settlement_method || 'U',
            settlementData.channel_code || '',
        ],
    );
    return result;
};

export const updateStatus = async (id: number, status: number, remark?: string) => {
    const fields = ['status = ?'];
    const values: (string | number)[] = [status];
    
    if (status === 1) {
        // 已结算状态，设置结算时间
        fields.push('settlement_date = NOW()');
    }
    
    if (remark !== undefined) {
        fields.push('remark = ?');
        values.push(remark);
    }
    
    fields.push('updated_at = NOW()');
    values.push(id);
    
    await sql({
        query: `UPDATE Settlements SET ${fields.join(', ')} WHERE id = ?`,
        values: values,
    });
};

export const update = async (id: number, settlementData: Partial<Omit<Settlement, 'id' | 'created_at' | 'updated_at'>>) => {
    const fields = [];
    const values = [];
    
    if (settlementData.admin_id !== undefined) {
        fields.push('admin_id = ?');
        values.push(settlementData.admin_id);
    }
    if (settlementData.admin_name !== undefined) {
        fields.push('admin_name = ?');
        values.push(settlementData.admin_name);
    }
    if (settlementData.admin_level !== undefined) {
        fields.push('admin_level = ?');
        values.push(settlementData.admin_level);
    }
    if (settlementData.total_amount !== undefined) {
        fields.push('total_amount = ?');
        values.push(settlementData.total_amount);
    }
    if (settlementData.divide_rate !== undefined) {
        fields.push('divide_rate = ?');
        values.push(settlementData.divide_rate);
    }
    if (settlementData.settlement_amount !== undefined) {
        fields.push('settlement_amount = ?');
        values.push(settlementData.settlement_amount);
    }
    if (settlementData.status !== undefined) {
        fields.push('status = ?');
        values.push(settlementData.status);
    }
    if (settlementData.settlement_date !== undefined) {
        fields.push('settlement_date = ?');
        values.push(settlementData.settlement_date);
    }
    if (settlementData.remark !== undefined) {
        fields.push('remark = ?');
        values.push(settlementData.remark);
    }
    
    if (fields.length > 0) {
        fields.push('updated_at = NOW()');
        values.push(id);
        
        await sql({
            query: `UPDATE Settlements SET ${fields.join(', ')} WHERE id = ?`,
            values: values,
        });
    }
};

export const remove = async (id: number) => {
    await sql({
        query: 'DELETE FROM Settlements WHERE id = ?',
        values: [id],
    });
};

export const removeByAdminId = async (admin_id: number) => {
    await sql({
        query: 'DELETE FROM Settlements WHERE admin_id = ?',
        values: [admin_id],
    });
};

export interface SettlementActor extends RowDataPacket {
    id: number;
    level: number;
    name: string;
    channel_code: string | null;
    divide_rate: number;
    u_address: string | null;
    is_active: number;
}

export async function getSettlementActor(db: PoolConnection, id: number, lock: boolean) {
    const [rows] = await db.execute<SettlementActor[]>(
        `SELECT id, level, name, channel_code, divide_rate, u_address, is_active FROM Admins
         WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]
    );
    return rows[0];
}

export async function getSettlementBalance(db: PoolConnection, actor: SettlementActor) {
    // Follow the current channel tree; the cached permission list may predate a reparenting.
    const [revenue] = await db.execute<RowDataPacket[]>(
        `WITH RECURSIVE channels(code) AS (
             SELECT channel_code FROM Admins WHERE id = ? AND channel_code <> ''
             UNION DISTINCT
             SELECT r.child_channel_code FROM AgentRelationships r
             JOIN channels c ON c.code = r.parent_channel_code WHERE ? > 0
         )
         SELECT COALESCE(SUM(IF(u.channel_code = ?, p.amount, 0)), 0) own,
                COALESCE(SUM(IF(u.channel_code <> ?, p.amount, 0)), 0) children
         FROM channels JOIN Users u ON u.channel_code = channels.code
         JOIN PaymentRecords p ON p.user_id = u.id
         WHERE p.payment_status = 3 AND COALESCE(p.payment_way, '') NOT LIKE '%平台币%'`,
        [actor.id, actor.level, actor.channel_code, actor.channel_code]
    );
    const [reserved] = await db.execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(IF(status=1,total_amount,0)),0) settled,
                COALESCE(SUM(IF(status=0,total_amount,0)),0) pending,
                COUNT(CASE WHEN total_amount < 0 OR settlement_amount < 0 THEN 1 END) invalid_history
         FROM Settlements WHERE admin_id = ? AND status IN (0,1)`, [actor.id]
    );
    if (Number(reserved[0].invalid_history) > 0) {
        throw createError({ statusCode: 409, message: '历史结算金额异常，需核对后结算' });
    }
    const own = Number(revenue[0].own), children = Number(revenue[0].children);
    const totalCents = Math.round(own * 100) + Math.round(children * 100);
    const settled = Number(reserved[0].settled), pending = Number(reserved[0].pending);
    const availableCents = Math.max(0, totalCents - Math.round(settled * 100) - Math.round(pending * 100));
    const rate = Number(actor.divide_rate || 0);
    return {
        total_amount: totalCents / 100, settled_amount: settled, pending_amount: pending,
        available_amount: availableCents / 100,
        own_channel_amount: own, child_channels_amount: children,
        own_channel_commission: own * rate / 100, child_channels_commission: children * rate / 100,
        withdrawable_amount: Math.floor(availableCents * rate / 100) / 100, divide_rate: rate,
    };
}

// The level-1 agents have no persisted parent edge. Other levels must have a current direct edge.
const directChild = `subject.level = ? + 1 AND (? = 0 OR EXISTS (
    SELECT 1 FROM AgentRelationships r WHERE r.parent_channel_code = ? AND r.child_channel_code = subject.channel_code
))`;

export async function listSettlements(db: PoolConnection, actor: SettlementActor, onlyChildren: boolean,
    page: number, pageSize: number, channel?: string, status?: number) {
    const scope = onlyChildren ? directChild : `s.admin_id = ? OR (${directChild})`;
    const values: (string | number | null)[] = onlyChildren ? [] : [actor.id];
    values.push(actor.level, actor.level, actor.channel_code);
    let from = `FROM Settlements s JOIN Admins subject ON subject.id = s.admin_id
                WHERE (${scope})`;
    if (channel) { from += ' AND subject.channel_code = ?'; values.push(channel); }
    if (status !== undefined) { from += ' AND s.status = ?'; values.push(status); }
    const [rows] = await db.query<RowDataPacket[]>(
        `SELECT s.*, (s.admin_id = ?) is_own ${from}
         ORDER BY ${onlyChildren ? 's.status,' : ''} s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
        [actor.id, ...values, pageSize, (page - 1) * pageSize]
    );
    const [[count]] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) n ${from}`, values);
    return { data: rows, total: Number(count.n), page, pageSize };
}

export async function reviewPendingSettlement(db: PoolConnection, actor: SettlementActor, id: number, status: 1 | 2, remark: string) {
    const [[row]] = await db.execute<RowDataPacket[]>(
        `SELECT s.id, s.admin_id, s.status, s.settlement_amount, s.total_amount, s.divide_rate, subject.channel_code
         FROM Settlements s JOIN Admins subject ON subject.id = s.admin_id
         WHERE s.id = ? AND s.admin_id <> ? AND ${directChild} FOR UPDATE`,
        [id, actor.id, actor.level, actor.level, actor.channel_code]
    );
    if (!row) throw createError({ statusCode: 403, message: '仅可审核直属下级的申请' });
    if (actor.level !== 0) {
        // Hold the live relationship until the status change commits, including during a reparenting.
        const [edge] = await db.execute<RowDataPacket[]>(
            'SELECT id FROM AgentRelationships WHERE parent_channel_code=? AND child_channel_code=? LIMIT 1 FOR SHARE',
            [actor.channel_code, row.channel_code]
        );
        if (!edge.length) throw createError({ statusCode: 403, message: '仅可审核直属下级的申请' });
    }
    if (row.status !== 0) throw createError({ statusCode: 409, message: '该申请已处理' });

    if (status === 1) {
        const applicant = await getSettlementActor(db, row.admin_id, true);
        if (!applicant || !applicant.is_active || ![1, 2].includes(applicant.level)) {
            throw createError({ statusCode: 403, message: '申请人不可结算' });
        }
        // Old pending applications can cover the same turnover; recheck before the final approval.
        const balance = await getSettlementBalance(db, applicant);
        const payment = toPaymentMinorUnits(row.settlement_amount);
        const basis = toPaymentMinorUnits(row.total_amount);
        const rate = Number(row.divide_rate);
        if (!basis || !payment || !(rate > 0 && rate <= 100) || payment > Math.floor(basis * rate / 100)
            || basis > Math.round(balance.total_amount * 100) - Math.round(balance.settled_amount * 100)) {
            throw createError({ statusCode: 409, message: '申请金额或可结算流水需核对' });
        }
    }
    await db.execute(
        'UPDATE Settlements SET status=?, remark=?, settlement_date=IF(?=1,NOW(),settlement_date), updated_at=NOW() WHERE id=? AND status=0',
        [status, remark, status, id]
    );
}

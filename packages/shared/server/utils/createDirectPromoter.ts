import crypto from 'node:crypto';

type Connection = {
    beginTransaction(): Promise<void>;
    query(statement: string, values?: any[]): Promise<[any, any]>;
    commit(): Promise<void>;
    rollback(): Promise<void>;
    release(): void;
};

type CreatePromoterOptions = {
    pool: { getConnection(): Promise<Connection> };
    portal: 'agent-admin' | 'op-admin';
    actorId: unknown;
    clientIp?: string;
    body: Record<string, any>;
    validateChannelCodeFormat: (code: string) => { valid: boolean; message: string };
    refreshPermissions: (channelCode: string) => Promise<unknown>;
};

function creationError(statusCode: number, message: string) {
    return Object.assign(new Error(message), { statusCode });
}

export async function createDirectPromoter({
    pool, portal, actorId, clientIp, body, validateChannelCodeFormat, refreshPermissions
}: CreatePromoterOptions) {
    if (typeof actorId !== 'number' || !Number.isSafeInteger(actorId) || actorId <= 0) {
        throw creationError(401, '需要有效的管理员会话');
    }
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || typeof body.password !== 'string' || !body.password) {
        throw creationError(400, '缺少代理名称或密码');
    }
    for (const field of ['phone', 'tg_account', 'qq_account', 'email']) {
        if (body[field] != null && typeof body[field] !== 'string') {
            throw creationError(400, '联系方式格式无效');
        }
    }
    const settlementType = body.settlement_type ?? 0;
    if (!['number', 'string'].includes(typeof settlementType) || !Number.isInteger(Number(settlementType))) {
        throw creationError(400, '结算方式无效');
    }
    const validation = validateChannelCodeFormat(body.channel_code);
    if (!validation.valid) throw creationError(400, validation.message);
    const channelCode = body.channel_code.trim();
    const matchesId = (value: unknown, id: number) => value === id || value === String(id);
    for (const claimed of [body.current_admin_id, body.admin_id, body.adminId]) {
        if (claimed !== undefined && !matchesId(claimed, actorId)) {
            throw creationError(403, '操作者与登录账号不一致');
        }
    }

    const connection = await pool.getConnection();
    let newAdminId: number;
    let level: number;
    try {
        // 旧库的代理名与渠道没有唯一索引，锁定查重范围直到整笔创建提交。
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await connection.beginTransaction();
        const [actors] = await connection.query(
            'SELECT id, name, level, channel_code, divide_rate, allowed_game_ids, is_active FROM Admins WHERE id = ? FOR UPDATE',
            [actorId]
        );
        const actor = (actors as any[])[0];
        const minLevel = portal === 'op-admin' ? 0 : 1;
        if (!actor || Number(actor.is_active) !== 1 || !Number.isInteger(actor.level) || actor.level < minLevel || actor.level >= 4) {
            throw creationError(403, '当前账号不能创建下级代理');
        }
        level = actor.level + 1;
        if (body.level !== undefined && !matchesId(body.level, level)) {
            throw creationError(403, '只能创建直属下一级代理');
        }

        // 一级代理是代理树的根；其余等级一律挂在建号人自己的渠道下。
        const parentChannel = actor.level === 0 ? null : actor.channel_code;
        if (actor.level !== 0 && !parentChannel) {
            throw creationError(403, '当前账号缺少直属渠道');
        }
        if ((body.parent_admin_id != null && (!parentChannel || !matchesId(body.parent_admin_id, actorId))) ||
            (body.parent_channel_code != null && body.parent_channel_code !== '' && body.parent_channel_code !== parentChannel)) {
            throw creationError(403, '指定的上级与直属渠道不一致');
        }
        const rawRate = body.divide_rate ?? 0;
        const divideRate = Number(rawRate);
        const maxRate = actor.level === 0 ? 100 : Math.max(0, Number(actor.divide_rate || 0) - 5);
        if (!['number', 'string'].includes(typeof rawRate) || !Number.isFinite(divideRate) || divideRate < 0 || divideRate > maxRate) {
            throw creationError(400, `分成比例必须在 0 到 ${maxRate} 之间`);
        }
        const [duplicates] = await connection.query(
            'SELECT id FROM Admins WHERE name = ? OR channel_code = ? LIMIT 1 FOR UPDATE', [name, channelCode]
        );
        if ((duplicates as any[]).length) throw creationError(409, '代理名称或渠道代码已存在');
        const [relationships] = await connection.query(
            'SELECT id FROM AgentRelationships WHERE parent_channel_code = ? OR child_channel_code = ? LIMIT 1 FOR UPDATE',
            [channelCode, channelCode]
        );
        if ((relationships as any[]).length) throw creationError(409, '渠道代码已有代理关系');

        const SALT = '1a!@#33er4r';
        const inner = crypto.createHash('md5').update(body.password).digest('hex');
        const password = crypto.createHash('md5').update(inner + SALT).digest('hex');
        const gameIds = typeof actor.allowed_game_ids === 'string' ? JSON.parse(actor.allowed_game_ids) : actor.allowed_game_ids;
        const [insert] = await connection.query(
            `INSERT INTO Admins (level, name, password, channel_code, settlement_type, divide_rate,
               tg_account, qq_account, email, phone, is_active, allowed_channel_codes, allowed_game_ids,
               settlement_amount, settlement_amount_available, platform_coins, available_platform_coins)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 0, 0)`,
            [level, name, password, channelCode, Number(settlementType), divideRate,
             body.tg_account || '', body.qq_account || '', body.email || '', body.phone || '',
             JSON.stringify([channelCode]), JSON.stringify(Array.isArray(gameIds) ? gameIds : [])]
        );
        newAdminId = insert.insertId;
        if (parentChannel) {
            await connection.query(
                'INSERT INTO AgentRelationships (parent_channel_code, child_channel_code) VALUES (?, ?)',
                [parentChannel, channelCode]
            );
        }
        const audit = {
            new_admin_name: name, new_admin_level: level, new_channel_code: channelCode,
            parent_channel_code: parentChannel, divide_rate: divideRate, client_ip: clientIp, portal
        };
        await connection.query(
            `INSERT INTO gm_operation_logs (op_type, server, player_id, player_name, open_id, admin_id, admin_name,
               request_params, response_result, success)
             VALUES ('create_admin', 'system', '0', 'system', 'system', ?, ?, CAST(? AS JSON), CAST(? AS JSON), 1)`,
            [actor.id, actor.name, JSON.stringify(audit), JSON.stringify({ success: true, new_admin_id: newAdminId })]
        );
        await connection.commit();
    } catch (err: any) {
        await connection.rollback();
        if (err.statusCode) throw err;
        if (err.code === 'ER_DUP_ENTRY' || err.code === 'ER_LOCK_DEADLOCK') {
            throw creationError(409, '建号冲突，请刷新后重试');
        }
        console.error('创建代理事务失败', err.code);
        throw creationError(500, '代理创建失败');
    } finally {
        connection.release();
    }

    try {
        await refreshPermissions(channelCode);
    } catch (err) {
        console.error('创建代理后刷新上级渠道权限失败', err);
    }
    return { success: true, message: '代理创建成功', data: { id: newAdminId, name, channel_code: channelCode, level } };
}

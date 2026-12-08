const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const test = require('node:test');
const { createEvent } = require('h3');
const { createJiti } = require('jiti');
const mysql = require('mysql2/promise');

function request(actorId, body) {
    const event = createEvent({
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }, {});
    event.context.adminId = actorId;
    event.context.adminClientIp = '192.0.2.7';
    return event;
}

test('createPromoter binds actor, direct child, relationship and audit in one transaction', {
    skip: !process.env.ADMIN_TEST_MYSQL_SOCKET,
}, async (t) => {
    const config = { socketPath: process.env.ADMIN_TEST_MYSQL_SOCKET, user: 'root' };
    const database = 'promoter_test_' + randomUUID().replaceAll('-', '');
    const admin = await mysql.createConnection(config);
    await admin.query('CREATE DATABASE ??', [database]);
    const pool = mysql.createPool({ ...config, database });
    t.after(async () => {
        await pool.end();
        try { await admin.query('DROP DATABASE ??', [database]); } finally { await admin.end(); }
    });

    const schema = readFileSync(path.join(__dirname, '../quantum_db.sql'), 'utf8');
    for (const table of ['Admins', 'AgentRelationships', 'gm_operation_logs']) {
        const declaration = new RegExp('CREATE TABLE (?:IF NOT EXISTS )?`?' + table + '`? \\([\\s\\S]*?;\\r?\\n', 'i');
        const ddl = schema.match(declaration)?.[0];
        assert.ok(ddl, table);
        await pool.query(ddl.replace(new RegExp(table, 'i'), table));
    }
    await pool.query(`INSERT INTO Admins (id, level, name, password, channel_code, is_active, allowed_game_ids)
        VALUES (1, 0, 'root-fixture', '', 'root-test', 1, '[7]'), (2, 1, 'disabled-fixture', '', 'disabled', 0, '[]')`);

    // Give the application's DB module the isolated socket pool. All model queries use real InnoDB tables.
    t.mock.method(mysql, 'createPool', () => pool);
    const { createPromoter } = createJiti(__filename)('../server/controller/admin.ts');
    const body = (name, attrs = {}) => ({ name, password: 'fixture-password', channel_code: name, ...attrs });

    const ids = [1];
    for (let level = 1; level <= 4; level++) {
        const actor = ids[level - 1];
        const name = 'branch-' + level;
        const parent = level === 1 ? {} : { parent_admin_id: actor, parent_channel_code: 'branch-' + (level - 1) };
        const result = await createPromoter(request(actor, body(name, { level, ...parent })));
        ids.push(result.data.id);
        const [[child]] = await pool.execute('SELECT level, allowed_game_ids FROM Admins WHERE id=?', [result.data.id]);
        assert.equal(child.level, level);
        assert.deepEqual(child.allowed_game_ids, [7]);
        const [parents] = await pool.execute('SELECT parent_channel_code FROM AgentRelationships WHERE child_channel_code=?', [name]);
        assert.deepEqual(parents.map(row => row.parent_channel_code), level === 1 ? [] : [parent.parent_channel_code]);
        const [[log]] = await pool.execute("SELECT admin_id, admin_name, request_params, response_result FROM gm_operation_logs WHERE op_type='create_admin' ORDER BY id DESC LIMIT 1");
        assert.equal(log.admin_id, actor);
        assert.equal(log.admin_name, level === 1 ? 'root-fixture' : parent.parent_channel_code);
        assert.equal(log.request_params.client_ip, '192.0.2.7');
        assert.equal(log.response_result.new_admin_id, result.data.id);
    }

    for (const [actor, attrs, statusCode] of [
        [undefined, { current_admin_id: 1 }, 401], [0, {}, 401],
        [2, {}, 403], [999999, {}, 403], [ids[4], {}, 403],
        [1, { level: 0 }, 403], [ids[1], { level: 1 }, 403], [ids[1], { level: 3 }, 403],
        [ids[1], { current_admin_id: 1 }, 403], [ids[1], { admin_id: 1 }, 403],
        [ids[1], { parent_admin_id: ids[2] }, 403], [ids[1], { parent_channel_code: 'branch-2' }, 403],
    ]) {
        await assert.rejects(createPromoter(request(actor, body('denied', attrs))), { statusCode });
    }

    await pool.query(`CREATE TRIGGER reject_fixture_audit BEFORE INSERT ON gm_operation_logs
        FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture audit failure'`);
    await assert.rejects(createPromoter(request(ids[1], body('rollback'))), { statusCode: 500 });
    const [[counts]] = await pool.query(`SELECT (SELECT COUNT(*) FROM Admins) AS accounts,
        (SELECT COUNT(*) FROM AgentRelationships) AS links, (SELECT COUNT(*) FROM gm_operation_logs) AS audits`);
    assert.deepEqual(counts, { accounts: 6, links: 3, audits: 4 });
    await pool.query('DROP TRIGGER reject_fixture_audit');

    await t.test('agent portal uses its own signed session for direct-child creation and status changes', async (t) => {
        const agentRequire = createRequire(path.resolve(__dirname, '../../agent-admin/package.json'));
        const agentMysql = agentRequire('mysql2/promise');
        if (agentMysql !== mysql) t.mock.method(agentMysql, 'createPool', () => pool);
        // Exercise request signing without a Redis server or any HTTP forwarding.
        const Redis = agentRequire('ioredis');
        t.mock.method(Redis.prototype, 'connect', async () => {});
        t.mock.method(Redis.prototype, 'set', async () => 'OK');
        t.mock.method(globalThis, 'fetch', () => assert.fail('agent actions must execute locally'));
        for (const key of ['ADMIN_SESSION_SECRET', 'API_SIGN_KEY']) {
            const previous = process.env[key];
            process.env[key] = randomUUID();
            t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
        }

        const load = createJiti(agentRequire.resolve('./package.json'));
        const guard = load('./server/middleware/auth-guard.ts').default;
        const { signAdminSession } = load('./server/utils/auth.ts');
        const { calcDailyToken, calcSign, pickSignParams } = load('./server/utils/apiSign.ts');
        const create = load('./server/api/admin/create-promoter.post.ts').default;
        const toggle = load('./server/api/admin/toggle-promoter-status.post.ts').default;
        async function call(action, actor, values, signed = true) {
            const payload = { ...values };
            if (signed) {
                payload.ts = Math.floor(Date.now() / 1000);
                payload.nonce = randomUUID();
                payload.sign = calcSign(pickSignParams(payload), calcDailyToken(new Date(payload.ts * 1000)));
            }
            const headers = { host: 'agent.example.test', 'content-type': 'application/json' };
            if (actor != null) headers.cookie = 'admin_sid=' + signAdminSession(actor);
            const event = createEvent({
                url: '/api/admin/' + (action === create ? 'create-promoter' : 'toggle-promoter-status'),
                method: 'POST', body: JSON.stringify(payload), headers, socket: { remoteAddress: '192.0.2.44' },
            }, {});
            await guard(event);
            return action(event);
        }

        for (const [action, values] of [[create, body('portal-denied')], [toggle, { id: ids[2], is_active: false }]]) {
            await assert.rejects(call(action, null, values), { statusCode: 401 });
            await assert.rejects(call(action, ids[1], values, false), { statusCode: 401 });
            await assert.rejects(call(action, 999999, values), { statusCode: 403, statusMessage: 'Account unavailable' });
            for (const actor of [1, 2, ids[4]]) {
                await assert.rejects(call(action, actor, values), { statusCode: 403 });
            }
            await assert.rejects(call(action, ids[1], { ...values, current_admin_id: 1 }), { statusCode: 403 });
        }
        await assert.rejects(call(create, ids[1], body('portal-denied', { parent_admin_id: ids[2] })), { statusCode: 403 });
        const child = await call(create, ids[1], body('portal-child'));
        assert.equal(child.data.level, 2);
        const [[link]] = await pool.query('SELECT parent_channel_code FROM AgentRelationships WHERE child_channel_code=?', ['portal-child']);
        assert.equal(link.parent_channel_code, 'branch-1');
        const [[creation]] = await pool.query("SELECT admin_id, response_result FROM gm_operation_logs WHERE op_type='create_admin' ORDER BY id DESC LIMIT 1");
        assert.equal(creation.admin_id, ids[1]);
        assert.equal(creation.response_result.new_admin_id, child.data.id);

        const [sibling] = await pool.query("INSERT INTO Admins (name, password, level, channel_code) VALUES ('sibling', '', 1, 'sibling')");
        await assert.rejects(call(toggle, sibling.insertId, { id: child.data.id, is_active: false }), { statusCode: 403 });
        for (const wanted of [false, false, true]) {
            const result = await call(toggle, ids[1], { id: child.data.id, is_active: wanted });
            assert.equal(result.success, true);
            const [[row]] = await pool.query('SELECT is_active FROM Admins WHERE id=?', [child.data.id]);
            assert.equal(row.is_active, Number(wanted));
        }
        const [audit] = await pool.query("SELECT admin_id, success FROM gm_operation_logs WHERE op_type='toggle_promoter_status' ORDER BY id");
        assert.deepEqual(audit, [{ admin_id: ids[1], success: 1 }, { admin_id: ids[1], success: 1 }]);
        await pool.query(`CREATE TRIGGER reject_fixture_toggle BEFORE INSERT ON gm_operation_logs
            FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture toggle audit failure'`);
        await assert.rejects(call(toggle, ids[1], { id: child.data.id, is_active: false }));
        const [[restored]] = await pool.query('SELECT is_active FROM Admins WHERE id=?', [child.data.id]);
        assert.equal(restored.is_active, 1);
    });
});

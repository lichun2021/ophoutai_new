const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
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
        VALUES (1, 0, 'root-fixture', '', 'root-test', 1, '[7]'), (2, 0, 'disabled-fixture', '', 'disabled', 0, '[]')`);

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
});

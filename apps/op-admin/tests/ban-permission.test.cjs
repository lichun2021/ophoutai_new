const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createEvent, createError, readBody, defineEventHandler } = require('h3');
const { createJiti } = require('jiti');

function request(url, actorId, status) {
    const evt = createEvent({
        method: 'POST', url, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user_id: 7, admin_id: 1, status }),
    }, {});
    if (actorId !== undefined) evt.context.adminId = actorId;
    return evt;
}

test('ban and unban use the active session supervisor; the player SDK no longer dispatches this action', {
    skip: !process.env.ADMIN_TEST_MYSQL_SOCKET,
}, async t => {
    const config = { socketPath: process.env.ADMIN_TEST_MYSQL_SOCKET, user: 'root' };
    const database = 'ban_test_' + randomUUID().replaceAll('-', '');
    const db = await mysql.createConnection(config);
    await db.query('CREATE DATABASE ??', [database]);
    const pool = mysql.createPool({ ...config, database });
    t.after(async () => {
        await pool.end();
        try { await db.query('DROP DATABASE ??', [database]); } finally { await db.end(); }
    });
    await pool.query('CREATE TABLE Admins (id INT PRIMARY KEY, name VARCHAR(32), level INT, is_active TINYINT) ENGINE=InnoDB');
    await pool.query('CREATE TABLE Users (id INT PRIMARY KEY, status TINYINT) ENGINE=InnoDB');
    await pool.query("INSERT INTO Admins VALUES (1,'verified-root',0,1),(2,'agent',1,1),(3,'disabled',0,0)");
    await pool.query('INSERT INTO Users VALUES (7,0)');
    t.mock.method(mysql, 'createPool', () => pool);
    // Use the same H3 functions that Nitro auto-imports in the built application.
    Object.assign(global, { createError, readBody, defineEventHandler });
    t.after(() => { delete global.createError; delete global.readBody; delete global.defineEventHandler; });
    const load = createJiti(__filename, { alias: { h3: require.resolve('h3') } });
    const { banUser } = load('../server/controller/user.ts');
    const sdk = load('../server/routes/sdkapi/[...].ts').default;
    const status = async () => (await pool.query('SELECT status FROM Users WHERE id=7'))[0][0].status;

    const sdkRequest = request('/sdkapi/user/ban', 1, 1);
    assert.equal(await sdk(sdkRequest), undefined);
    assert.equal(sdkRequest.context.matchedRoute, undefined);
    for (const [actorId, expected] of [[undefined, 401], [2, 403], [3, 403], [99, 403]]) {
        await assert.rejects(banUser(request('/api/user/ban', actorId, 1)), { statusCode: expected });
    }
    assert.equal(await status(), 0);
    const result = await banUser(request('/api/user/ban', 1, 1));
    assert.equal(result.data.operator, 'verified-root');
    assert.equal(await status(), 1);
    await assert.rejects(banUser(request('/api/user/ban', 2, 0)), { statusCode: 403 });
    assert.equal(await status(), 1);
    await banUser(request('/api/user/ban', 1, 0));
    assert.equal(await status(), 0);
});

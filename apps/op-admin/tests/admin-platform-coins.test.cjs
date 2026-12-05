const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createEvent } = require('h3');
const { createJiti } = require('jiti');
const mysql = require('mysql2/promise');

function request(adminId, body) {
    const event = createEvent({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {});
    event.context.adminId = adminId;
    return event;
}

test('fund transfers charge only the active operator, preserve signed recalls, and commit balances with the ledger', {
    skip: !process.env.ADMIN_TEST_MYSQL_SOCKET,
}, async t => {
    const connection = { socketPath: process.env.ADMIN_TEST_MYSQL_SOCKET, user: 'root' };
    const schemaName = 'funds_test_' + randomUUID().replaceAll('-', '');
    const admin = await mysql.createConnection(connection);
    await admin.query('CREATE DATABASE ??', [schemaName]);
    const pool = mysql.createPool({ ...connection, database: schemaName });
    t.after(async () => {
        await pool.end();
        try { await admin.query('DROP DATABASE ??', [schemaName]); } finally { await admin.end(); }
    });
    const schema = readFileSync(path.join(__dirname, '../quantum_db.sql'), 'utf8');
    for (const table of ['Admins', 'Users', 'PaymentRecords', 'AdminPlatformCoinTransactions', 'AdminToPlayerPlatformCoinTransactions']) {
        const ddl = schema.match(new RegExp('CREATE TABLE `' + table + '` \\([\\s\\S]*?;\\r?\\n', 'i'))?.[0];
        assert.ok(ddl, table);
        await pool.query(ddl.replace(new RegExp('`' + table + '`', 'i'), '`' + table + '`').replace('REFERENCES `users`', 'REFERENCES `Users`'));
    }
    const run = (q, params=[]) => pool.execute(q, params).then(([rows]) => rows);
    await run("INSERT INTO Admins (id,name,level,channel_code,password,is_active,available_platform_coins) VALUES (1,'A',0,'fund-a','',1,20.10),(2,'B',1,'fund-b','',1,5.05),(3,'C',0,'fund-c','',0,90)");
    await run("INSERT INTO Users (id,username,thirdparty_uid,channel_code,platform_coins) VALUES (13,'target','target-13','fund-b',3.20)");
    t.mock.method(mysql, 'createPool', () => pool);
    const api = createJiti(__filename)('../server/controller/admin.ts');
    const transfer = (id, amount, overrides={}) => api.adminTransferPlatformCoins(request(id, {
        from_channel_code:'fund-a', to_channel_code:'fund-b', operator_channel_code:'fund-a', amount, ...overrides,
    }));
    const player = (id, amount, overrides={}) => api.adminTransferToPlayer(request(id, {
        admin_channel_code:'fund-a', operator_channel_code:'fund-a', user_id:13, amount, ...overrides,
    }));
    const balances = async () => (await run('SELECT available_platform_coins amount FROM Admins WHERE id IN (1,2) ORDER BY id')).map(r=>r.amount);

    for (const send of [transfer, player]) {
        await assert.rejects(send(undefined, 1), e=>e.statusCode===401);
        await assert.rejects(send(2, 1), e=>e.statusCode===403);
        await assert.rejects(send(3, 1), e=>e.statusCode===403);
        await assert.rejects(send(1, 1, {operator_channel_code:'fund-b'}), e=>e.statusCode===403);
        for (const amount of [0, '1.005', '2x', true]) await assert.rejects(send(1, amount));
    }
    await assert.rejects(transfer(1, 1, {from_channel_code:'fund-b'}), e=>e.statusCode===403);
    await assert.rejects(player(1, 1, {admin_channel_code:'fund-b'}), e=>e.statusCode===403);
    await assert.rejects(transfer(1, 1, {to_channel_code:'fund-a'}));
    await assert.rejects(transfer(1, -5.06));
    await assert.rejects(player(1, -3.21));
    await assert.rejects(player(1, 5, {user_id:'13x'}));
    assert.deepEqual(await balances(), ['20.10','5.05']);

    const concurrent = await Promise.allSettled([transfer(1,'15.05'),transfer(1,'15.05')]);
    assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
    assert.deepEqual(await balances(), ['5.05','20.10']);
    await transfer(1, '-0.05');
    await player(1, '1.10');
    await player(1, '-0.20');
    assert.deepEqual(await balances(), ['4.20','20.05']);
    assert.equal((await run('SELECT platform_coins FROM Users WHERE id=13'))[0].platform_coins,'4.10');
    for(const table of ['AdminPlatformCoinTransactions','AdminToPlayerPlatformCoinTransactions']) {
        const ledger=await run('SELECT operator_channel_code FROM '+table);
        assert.deepEqual(ledger.map(r=>r.operator_channel_code),['fund-a','fund-a']);
    }
    const payments=await run('SELECT ptb_before,ptb_change,ptb_after FROM PaymentRecords ORDER BY id');
    assert.deepEqual(payments.map(r=>[r.ptb_before,r.ptb_change,r.ptb_after]),[['3.20','1.10','4.30'],['4.30','-0.20','4.10']]);
    await pool.query("CREATE TRIGGER fail_transfer BEFORE INSERT ON AdminPlatformCoinTransactions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test journal failure'");
    await assert.rejects(transfer(1, 1), /test journal failure/);
    assert.deepEqual(await balances(), ['4.20','20.05']);
});

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createEvent } = require('h3');
const { createJiti } = require('jiti');
const mysql = require('mysql2/promise');

function request(id, body) {
    const event = createEvent({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {});
    event.context.adminId = id;
    return event;
}

test('settlements enforce the session, current direct parent, eligible level and one reservation per turnover', {
    skip: !process.env.ADMIN_TEST_MYSQL_SOCKET,
}, async t => {
    const conf = { user: 'root', socketPath: process.env.ADMIN_TEST_MYSQL_SOCKET };
    const database = 'settlement_test_' + randomUUID().replaceAll('-', '');
    const admin = await mysql.createConnection(conf);
    await admin.query('CREATE DATABASE ??', [database]);
    const pool = mysql.createPool({ ...conf, database });
    t.after(async () => {
        await pool.end();
        try { await admin.query('DROP DATABASE ??', [database]); } finally { await admin.end(); }
    });
    const schema = readFileSync(path.join(__dirname, '../quantum_db.sql'), 'utf8');
    for (const table of ['Admins', 'AgentRelationships', 'Users', 'PaymentRecords', 'Settlements']) {
        const match = schema.match(new RegExp('CREATE TABLE `' + table + '` \\([\\s\\S]*?;\\r?\\n', 'i'));
        assert.ok(match, table);
        await pool.query(match[0].replace(new RegExp(table, 'i'), table).replace(/`users`/g, '`Users`').replace(/`admins`/g, '`Admins`'));
    }
    // Production settlement fields used by the existing application are newer than the initial SQL dump.
    await pool.query("ALTER TABLE Settlements ADD u_address VARCHAR(100), ADD settlement_method VARCHAR(16), ADD channel_code VARCHAR(100)");
    await pool.query(`INSERT INTO Admins (id, level, name, password, channel_code, is_active, divide_rate)
        VALUES (1,0,'root','','op',1,0),(2,1,'parent','','P',1,50),(3,2,'child','','C',1,35),
               (4,1,'other','','O',1,50),(5,3,'grandchild','','G',1,10),(6,2,'disabled','','D',0,35)`);
    await pool.query("INSERT INTO AgentRelationships (parent_channel_code,child_channel_code) VALUES ('P','C'),('C','G'),('P','D')");
    await pool.query("INSERT INTO Users (id,username,thirdparty_uid,channel_code) VALUES (1,'fixture','fixture','G')");
    await pool.query(`INSERT INTO PaymentRecords (user_id,transaction_id,mch_order_id,wuid,product_name,product_des,payment_way,amount,payment_status)
        VALUES (1,'cash','cash','1','test','test','微信',100,3),(1,'coins','coins','1','test','test','平台币',3000,3)`);
    t.mock.method(mysql, 'createPool', () => pool);
    const actions = createJiti(__filename)('../server/controller/settlements.ts');
    const submit = (id, values = {}) => actions.submitSettlementRequest(request(id, { settlement_amount: 35, u_address: 'fixture-address', ...values }));
    const review = (id, settlement, status = 1) => actions.reviewSettlementRequest(request(id, { settlement_id: settlement, status }));
    await assert.rejects(submit(undefined), { statusCode: 401 });
    await assert.rejects(submit(6), { statusCode: 403 });
    await assert.rejects(submit(3, { admin_id: 4 }), { statusCode: 403 });
    await assert.rejects(submit(5), { statusCode: 403 });
    for (const value of [-1, 0, 0.001, '35XYZ']) await assert.rejects(submit(3, { settlement_amount: value }), { statusCode: 400 });
    await assert.rejects(submit(3, { settlement_amount: 35.01 }), { statusCode: 409 });
    const parallel = await Promise.allSettled([submit(3), submit(3)]);
    assert.equal(parallel.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(parallel.find(r => r.status === 'rejected').reason.statusCode, 409);
    const pending = parallel.find(r => r.status === 'fulfilled').value.data.insertId;
    assert.equal((await actions.calculateWithdrawableAmount(request(3, {}))).data.withdrawable_amount, 0);
    assert.equal((await actions.getChildSettlementRequests(request(4, {selected_agent:'C'}))).data.total, 0);
    assert.equal((await actions.getChildSettlementRequests(request(2, {selected_agent:'C'}))).data.total, 1);
    for (const id of [1, 3, 4]) await assert.rejects(review(id, pending), { statusCode: 403 });
    await assert.rejects(actions.updateAdminUAddress(request(3, {admin_id:4, u_address:'newaddress-000'})), { statusCode: 403 });
    const concurrentReview = await Promise.allSettled([review(2, pending, 2), review(2, pending, 2)]);
    assert.equal(concurrentReview.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(concurrentReview.find(r => r.status === 'rejected').reason.statusCode, 409);
    const next = await submit(3);
    // A legacy duplicate pending record cannot be paid after the same turnover was already approved.
    await pool.query(`INSERT INTO Settlements (admin_id,admin_name,admin_level,total_amount,divide_rate,settlement_amount,status,channel_code)
                      VALUES (3,'child',2,100,35,35,0,'C')`);
    await review(2, next.data.insertId);
    const [[duplicate]] = await pool.query('SELECT id FROM Settlements WHERE status=0');
    await assert.rejects(review(2, duplicate.id), { statusCode: 409 });
    await review(2, duplicate.id, 2);
    const rootReview = await submit(2, { settlement_amount:50 });
    await review(1, rootReview.data.insertId);
});

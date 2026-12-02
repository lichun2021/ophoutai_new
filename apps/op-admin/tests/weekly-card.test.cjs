const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createJiti } = require('jiti');

const root = path.resolve(__dirname, '../../..');
const { activatePaidCard, claimCardDailyCoins, readCardEntitlementState } =
    createJiti(__filename)(path.join(root, 'packages/shared/server/utils/cardEntitlements.ts'));

test('weekly card payment, seven Beijing dates, concurrent claims and overlapping cards', {
    skip: !process.env.CARD_TEST_MYSQL_SOCKET,
}, async (t) => {
    const socketPath = process.env.CARD_TEST_MYSQL_SOCKET;
    const database = 'card_test_' + randomUUID().replaceAll('-', '');
    const admin = await mysql.createConnection({ socketPath, user: 'root' });
    await admin.query('CREATE DATABASE ??', [database]);
    const pool = mysql.createPool({ socketPath, user: 'root', database, dateStrings: true, multipleStatements: true });
    t.after(async () => {
        await pool.end();
        try { await admin.query('DROP DATABASE ??', [database]); } finally { await admin.end(); }
    });

    const schema = readFileSync(path.join(root, 'apps/op-admin/quantum_db.sql'), 'utf8');
    for (const [source, target] of [['users', 'Users'], ['paymentrecords', 'PaymentRecords']]) {
        const start = schema.indexOf('CREATE TABLE `' + source + '`');
        assert.notEqual(start, -1);
        const ddl = schema.slice(start, schema.indexOf(';\n', start));
        await pool.query(ddl.replaceAll('`' + source + '`', '`' + target + '`').replace('REFERENCES `users`', 'REFERENCES `Users`'));
    }
    const benefits = readFileSync(path.join(root, 'apps/user-center/sql-benefits.sql'), 'utf8');
    await pool.query(benefits.replace("'monthly','lifetime','weekly'", "'monthly','lifetime'"));
    await pool.query("INSERT INTO MonthlyCards (user_id, card_type, daily_coins, start_date) VALUES (2,'monthly',648,'2026-12-01'),(2,'lifetime',500,'2026-12-01')");
    await pool.query(readFileSync(path.join(root, 'apps/user-center/sql-add-weekly-card.sql'), 'utf8'));
    const [legacy] = await pool.query('SELECT card_type FROM MonthlyCards WHERE user_id=2 ORDER BY id');
    assert.deepEqual(legacy.map(row => row.card_type), ['monthly', 'lifetime']);

    await pool.query("INSERT INTO Users (id, username, thirdparty_uid) VALUES (1,'weekly-test','weekly-test')");
    async function order(id, name, amount) {
        await pool.query('INSERT INTO PaymentRecords (user_id, transaction_id, mch_order_id, wuid, product_name, product_des, amount) VALUES (1,?,?,\'weekly-test\',?,\'\',?)', [id, id, name, amount]);
        return { transactionId: id, paidAmount: amount };
    }
    const firstDay = Date.parse('2026-12-28T15:59:59Z'); // 23:59:59 in Beijing
    let now = firstDay;
    t.mock.method(Date, 'now', () => now);
    const weekly = await order('weekly-a', '周卡', 88);
    await assert.rejects(activatePaidCard(pool, { ...weekly, paidAmount: 87.99 }), /实付金额/);
    const payments = await Promise.all([activatePaidCard(pool, weekly), activatePaidCard(pool, weekly)]);
    assert.deepEqual(payments.map(p => p.replayed).sort(), [false, true]);
    const state = await readCardEntitlementState(pool, 1);
    assert.equal(state.cards.length, 1);
    assert.equal(state.cards[0].start_date, '2026-12-28');
    assert.equal(state.cards[0].expire_date, '2027-01-03');
    assert.equal(state.totalDailyCoins, 888);

    for (let day = 0; day < 7; day++) {
        now = day === 0 ? firstDay : firstDay + 1000 + (day - 1) * 86400_000;
        const results = await Promise.all([claimCardDailyCoins(pool, 1), claimCardDailyCoins(pool, 1)]);
        assert.deepEqual(results.map(r => r.code).sort(), [200, 400]);
        assert.equal(results.find(r => r.code === 200).data.coins_claimed, 888);
    }
    now = Date.parse('2027-01-03T16:00:00Z'); // day eight
    assert.equal((await claimCardDailyCoins(pool, 1)).code, 400);
    const [[user]] = await pool.query('SELECT platform_coins FROM Users WHERE id=1');
    assert.equal(Number(user.platform_coins), 7 * 888);

    for (const [id, name, price] of [['weekly-b','周卡',88], ['weekly-c','周卡',88], ['monthly','月卡',328], ['lifetime','终身卡',980]]) {
        await activatePaidCard(pool, await order(id, name, price));
    }
    const combined = await readCardEntitlementState(pool, 1);
    assert.equal(combined.cards.length, 3);
    assert.equal(combined.cards.find(card => card.card_type === 'weekly').expire_date, '2027-01-17');
    assert.equal((await claimCardDailyCoins(pool, 1)).data.coins_claimed, 888 + 648 + 500);
});

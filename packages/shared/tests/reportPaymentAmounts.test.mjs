import assert from 'node:assert/strict';
import test from 'node:test';
import { readReportPaymentAmounts } from '../server/utils/reportPaymentAmounts.ts';

function createMockSql({ hasArchive = false, rows = [] } = {}) {
    const calls = [];
    const sql = async (input) => {
        calls.push(input);
        if (input.query.includes('information_schema.tables')) {
            return hasArchive ? [{ name: 'paymentrecords_archive' }] : [];
        }
        return rows;
    };
    return { sql, calls };
}

test('readReportPaymentAmounts applies INTERVAL 7 DAY when limitDays is 7 (live + archive)', async () => {
    const { sql, calls } = createMockSql({
        hasArchive: true,
        rows: [{ date: '2026-12-10', cashAmount: '128.50', steamAmount: '30.00' }],
    });

    const result = await readReportPaymentAmounts(sql, {
        startDate: '2026-11-01',
        endDate: '2026-12-11',
        channelCodes: ['ch_a'],
        gameCodes: ['g_1'],
        limitDays: 7,
    });

    assert.equal(calls.length, 2);
    const dataQuery = calls[1].query;
    assert.equal(
        (dataQuery.match(/pr\.created_at >= DATE_SUB\(CURDATE\(\), INTERVAL 7 DAY\)/g) || []).length,
        2,
        'both live and archive branches must enforce INTERVAL 7 DAY'
    );
    assert.doesNotMatch(dataQuery, /INTERVAL 1 MONTH/);
    assert.deepEqual(result.get('2026-12-10'), { cashAmount: 128.5, steamAmount: 30 });
});

test('readReportPaymentAmounts leaves op-admin queries unrestricted when no limit option is passed', async () => {
    const { sql, calls } = createMockSql({ hasArchive: false, rows: [] });

    await readReportPaymentAmounts(sql, {
        startDate: '2026-01-01',
        endDate: '2026-12-11',
    });

    const dataQuery = calls[1].query;
    assert.doesNotMatch(dataQuery, /DATE_SUB\(CURDATE\(\)/);
});

test('readReportPaymentAmounts preserves limitToLastMonth compatibility and rejects invalid limitDays', async () => {
    const { sql, calls } = createMockSql({ hasArchive: false, rows: [] });
    await readReportPaymentAmounts(sql, {
        startDate: '2026-01-01',
        endDate: '2026-12-11',
        limitToLastMonth: true,
    });
    assert.match(calls[1].query, /pr\.created_at >= DATE_SUB\(CURDATE\(\), INTERVAL 1 MONTH\)/);

    for (const bad of [0, -7, 1.5, Number.NaN]) {
        await assert.rejects(
            () => readReportPaymentAmounts(sql, { startDate: '2026-12-01', endDate: '2026-12-11', limitDays: bad }),
            /无效的天数限制/
        );
    }
});

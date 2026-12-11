import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const agentRoot = path.resolve(import.meta.dirname, '..');

test('agent-admin backend enforces 7-day history window instead of 1 month', () => {
    const adminController = fs.readFileSync(path.join(agentRoot, 'server/controller/admin.ts'), 'utf8');

    assert.match(adminController, /const AGENT_HISTORY_WINDOW_DAYS = 7;/);
    assert.match(
        adminController,
        /const AGENT_HISTORY_START_SQL = `DATE_SUB\(CURDATE\(\), INTERVAL \$\{AGENT_HISTORY_WINDOW_DAYS\} DAY\)`;/
    );
    assert.equal(
        (adminController.match(/limitDays:\s*AGENT_HISTORY_WINDOW_DAYS/g) || []).length,
        2,
        'both readReportPaymentAmounts calls in agent-admin must pass limitDays: AGENT_HISTORY_WINDOW_DAYS'
    );
    assert.doesNotMatch(adminController, /INTERVAL 1 MONTH/);
    assert.doesNotMatch(adminController, /limitToLastMonth/);
});

test('agent-admin pages have no stale 1-month copy or >7-day report presets', () => {
    const restrictedPages = [
        'pages/data/payment-data.vue',
        'pages/channel-list.vue',
        'pages/data/channel-settlement-data.vue',
        'pages/data/daily-data.vue',
        'pages/data/channel-data.vue',
        'pages/data/overview-data.vue',
        'pages/data/ltv-data.vue',
        'pages/home.vue',
    ];

    for (const rel of restrictedPages) {
        const content = fs.readFileSync(path.join(agentRoot, rel), 'utf8');
        assert.doesNotMatch(content, /一个月/, `${rel} still mentions 一个月`);
        assert.doesNotMatch(content, /最近(14|30|60|90)天/, `${rel} still contains >7-day quick preset`);
    }

    const homeContent = fs.readFileSync(path.join(agentRoot, 'pages/home.vue'), 'utf8');
    assert.doesNotMatch(homeContent, /label:\s*'(30|60)日'/);
});

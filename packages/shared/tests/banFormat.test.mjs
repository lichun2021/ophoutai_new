import assert from 'node:assert/strict';
import test from 'node:test';
import {
    PERMANENT_BAN_DURATION_SECONDS,
    computeBanUntilMs,
    evaluateBanTiming,
    formatAccountBanMessage,
    formatRemainingDurationMs,
    formatRoleBanSummary,
    normalizeBanReason,
    normalizeBanServerKey,
} from '../banFormat.ts';

test('computeBanUntilMs handles permanent sentinels and finite durations', () => {
    const now = 1_700_000_000_000;
    assert.equal(computeBanUntilMs(undefined, now), 0);
    assert.equal(computeBanUntilMs(null, now), 0);
    assert.equal(computeBanUntilMs('', now), 0);
    assert.equal(computeBanUntilMs(0, now), 0);
    assert.equal(computeBanUntilMs(-60, now), 0);
    assert.equal(computeBanUntilMs(PERMANENT_BAN_DURATION_SECONDS, now), 0);
    assert.equal(computeBanUntilMs(PERMANENT_BAN_DURATION_SECONDS + 100, now), 0);
    assert.equal(computeBanUntilMs(3600, now), now + 3_600_000);
    assert.equal(computeBanUntilMs('86400', now), now + 86_400_000);
});

test('formatRemainingDurationMs formats days, hours, minutes, sub-minute, and expired', () => {
    assert.equal(formatRemainingDurationMs(0), '已到期');
    assert.equal(formatRemainingDurationMs(-1000), '已到期');
    assert.equal(formatRemainingDurationMs(30_000), '不足1分钟');
    assert.equal(formatRemainingDurationMs(60_000), '1分钟');
    assert.equal(formatRemainingDurationMs(45 * 60_000), '45分钟');
    assert.equal(formatRemainingDurationMs(2 * 3_600_000), '2小时');
    assert.equal(formatRemainingDurationMs(2 * 3_600_000 + 15 * 60_000), '2小时15分钟');
    assert.equal(formatRemainingDurationMs(3 * 86_400_000), '3天');
    assert.equal(formatRemainingDurationMs(3 * 86_400_000 + 5 * 3_600_000), '3天5小时');
    assert.equal(formatRemainingDurationMs(1 * 86_400_000 + 20 * 60_000), '1天20分钟');
});

test('evaluateBanTiming distinguishes permanent, active timed, and expired bans', () => {
    const now = 1_700_000_000_000;
    assert.deepEqual(evaluateBanTiming(null, now), {
        isPermanent: true,
        isExpired: false,
        banUntilMs: 0,
        remainingMs: null,
        remainingText: '永久封禁',
        banUntilText: '永久封禁',
    });
    assert.equal(evaluateBanTiming(0, now).isPermanent, true);

    const expired = evaluateBanTiming(now - 1000, now);
    assert.equal(expired.isExpired, true);
    assert.equal(expired.isPermanent, false);
    assert.equal(expired.remainingText, '已到期');

    const active = evaluateBanTiming(now + 90 * 60_000, now);
    assert.equal(active.isExpired, false);
    assert.equal(active.isPermanent, false);
    assert.equal(active.remainingText, '1小时30分钟');
});

test('formatAccountBanMessage builds clear player messages for all cases', () => {
    const now = 1_700_000_000_000;
    assert.equal(
        formatAccountBanMessage('使用外挂脚本', 0, now),
        '您的账号已被永久封禁，封禁原因：使用外挂脚本'
    );
    assert.equal(
        formatAccountBanMessage('', null, now),
        '您的账号已被永久封禁，如有疑问请联系客服'
    );
    assert.equal(
        formatAccountBanMessage('恶意刷单', now + (2 * 86_400 + 3 * 3_600) * 1000, now),
        '您的账号已被封禁，封禁原因：恶意刷单，剩余时间：2天3小时'
    );
    assert.equal(
        formatAccountBanMessage(null, now + 15 * 60_000, now),
        '您的账号已被封禁，剩余时间：15分钟'
    );
});

test('formatRoleBanSummary and normalizers handle edge cases', () => {
    const now = 1_700_000_000_000;
    const active = formatRoleBanSummary('违规交易', now + 86_400_000, now);
    assert.equal(active.is_banned, true);
    assert.equal(active.is_permanent, false);
    assert.equal(active.remaining_text, '1天');
    assert.equal(active.message, '该角色已被封禁，剩余时间：1天（原因：违规交易）');

    const perm = formatRoleBanSummary('严重违规', 0, now);
    assert.equal(perm.is_banned, true);
    assert.equal(perm.is_permanent, true);
    assert.equal(perm.message, '该角色已被永久封禁（原因：严重违规）');

    const expired = formatRoleBanSummary('测试', now - 1, now);
    assert.equal(expired.is_banned, false);
    assert.equal(expired.message, '');

    assert.equal(normalizeBanServerKey('game_10005'), '10005');
    assert.equal(normalizeBanServerKey(' 10007 '), '10007');
    assert.equal(normalizeBanReason('  测试原因  '), '测试原因');
    assert.equal(normalizeBanReason('a'.repeat(600)).length, 500);
});

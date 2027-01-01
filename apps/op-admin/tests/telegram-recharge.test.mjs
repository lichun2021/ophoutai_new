import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tgDir = path.resolve(__dirname, '../server/telegram');

test('getChinaDayRange computes half-open [dayStart, nextDayStart) across month/year/leap boundaries', async () => {
    const { getChinaDayRange } = await import(path.resolve(__dirname, '../server/utils/timezone.ts'));

    assert.deepEqual(getChinaDayRange('2026-12-31'), {
        dateStr: '2026-12-31',
        dayStart: '2026-12-31 00:00:00',
        nextDayStart: '2027-01-01 00:00:00'
    });
    assert.deepEqual(getChinaDayRange('2027-01-01'), {
        dateStr: '2027-01-01',
        dayStart: '2027-01-01 00:00:00',
        nextDayStart: '2027-01-02 00:00:00'
    });
    assert.deepEqual(getChinaDayRange('2024-02-28'), {
        dateStr: '2024-02-28',
        dayStart: '2024-02-28 00:00:00',
        nextDayStart: '2024-02-29 00:00:00'
    });
    assert.deepEqual(getChinaDayRange('2024-02-29'), {
        dateStr: '2024-02-29',
        dayStart: '2024-02-29 00:00:00',
        nextDayStart: '2024-03-01 00:00:00'
    });
    assert.deepEqual(getChinaDayRange('2027-02-28'), {
        dateStr: '2027-02-28',
        dayStart: '2027-02-28 00:00:00',
        nextDayStart: '2027-03-01 00:00:00'
    });
    assert.throws(() => getChinaDayRange('2027/01/01'), /无效日期格式/);
});

test('Telegram /recharge and /stats SQL use indexed created_at range predicates (no DATE() full scans)', () => {
    const serviceSrc = fs.readFileSync(path.join(tgDir, 'service.ts'), 'utf8');
    assert.doesNotMatch(serviceSrc, /WHERE\s+DATE\s*\(/i, 'must not wrap created_at in DATE() in WHERE clause');
    assert.match(serviceSrc, /WHERE\s+created_at\s*>=\s*\?\s*AND\s+created_at\s*<\s*\?/);
});

test('Telegram config prefers direct api.telegram.org with Worker fallback', async () => {
    const { getTelegramApiRoots, DEFAULT_TELEGRAM_API_ROOT, DEFAULT_TELEGRAM_FALLBACK_API_ROOT } = await import(
        path.join(tgDir, 'config.ts')
    );
    assert.equal(DEFAULT_TELEGRAM_API_ROOT, 'https://api.telegram.org');
    assert.deepEqual(
        getTelegramApiRoots({ apiRoot: DEFAULT_TELEGRAM_API_ROOT, fallbackApiRoot: DEFAULT_TELEGRAM_FALLBACK_API_ROOT }),
        ['https://api.telegram.org', 'https://black-tooth-5408.3848885926.workers.dev']
    );
    assert.deepEqual(
        getTelegramApiRoots({ apiRoot: 'https://custom.example.com/', fallbackApiRoot: 'https://custom.example.com' }),
        ['https://custom.example.com', 'https://api.telegram.org']
    );
});

test('Telegram bot startup avoids 500s stall and preserves restart-window /recharge messages', () => {
    const botSrc = fs.readFileSync(path.join(tgDir, 'bot.ts'), 'utf8');
    assert.match(botSrc, /timeoutSeconds:\s*60/);
    assert.match(botSrc, /drop_pending_updates:\s*false/);
    assert.match(botSrc, /AbortSignal\.timeout\(STARTUP_GET_ME_TIMEOUT_MS\)/);
    assert.match(botSrc, /scheduleRestart\(/);
    assert.match(botSrc, /ctx\.message\?\.date/);
    assert.doesNotMatch(botSrc, /ctx\.callbackQuery\?\.message\?\.date/);
});

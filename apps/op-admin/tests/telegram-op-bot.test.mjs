import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

test('OP Telegram config reads token only from env and never hardcodes a bot token', () => {
  const configSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/telegram/config.ts'),
    'utf8'
  );
  assert.doesNotMatch(configSrc, /\d{8,12}:AA[A-Za-z0-9_-]{20,}/);
  assert.ok(configSrc.includes('process.env.TELEGRAM_BOT_TOKEN'));
  assert.ok(configSrc.includes('adminBindings'));
});

test('OP Telegram access config parses allowedUserIds, allowedGroupIds, and validated adminBindings', async () => {
  const tmpFile = path.join(os.tmpdir(), `op-tg-test-${Date.now()}.json`);
  fs.writeFileSync(
    tmpFile,
    JSON.stringify({
      allowedUserIds: [7443692430, 8325668228],
      allowedGroupIds: [-4939690783],
      adminBindings: {
        '7443692430': 1,
        'bad-key': 1,
        '8325668228': 1,
        '999': -5
      }
    }),
    'utf8'
  );
  const prev = process.env.TELEGRAM_CONFIG_PATH;
  process.env.TELEGRAM_CONFIG_PATH = tmpFile;
  try {
    const { getTelegramAccessConfig } = await import('../server/telegram/config.ts');
    const cfg = await getTelegramAccessConfig();
    assert.deepEqual(cfg.allowedUserIds, [7443692430, 8325668228]);
    assert.deepEqual(cfg.allowedGroupIds, [-4939690783]);
    assert.deepEqual(cfg.adminBindings, { '7443692430': 1, '8325668228': 1 });
  } finally {
    if (prev === undefined) delete process.env.TELEGRAM_CONFIG_PATH;
    else process.env.TELEGRAM_CONFIG_PATH = prev;
    fs.rmSync(tmpFile, { force: true });
  }
});

test('OP Telegram bot wires full main feature parity (/stats, /recharge, /online, /order, /settlement, /grant, /cancel)', () => {
  const botSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/telegram/bot.ts'),
    'utf8'
  );
  const opsSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/telegram/operations.ts'),
    'utf8'
  );
  const coinsSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/model/platformCoins.ts'),
    'utf8'
  );
  const userSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/model/user.ts'),
    'utf8'
  );

  assert.ok(botSrc.includes("import { registerOperations } from './operations'"));
  for (const cmd of ['stats', 'recharge', 'online', 'order', 'settlement', 'grant', 'cancel', 'myid', 'menu']) {
    assert.ok(
      botSrc.includes(`command: '${cmd}'`) || opsSrc.includes(`bot.command('${cmd}'`),
      `Expected command /${cmd} to be wired`
    );
  }
  assert.ok(opsSrc.includes('getChannelSettlementData'));
  assert.ok(opsSrc.includes('grantPlayerPlatformCoins'));
  assert.ok(coinsSrc.includes('export const grantToPlayerFromAdmin'));
  assert.ok(coinsSrc.includes('bonus_tg_'));
  assert.ok(userSrc.includes('export const findExactAccountMatches'));
});

test('OP online stats (Telegram /online and /api/admin/server-status) use Inter protocol instead of legacy IDIP 4295', () => {
  const tgServiceSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/telegram/service.ts'),
    'utf8'
  );
  const apiSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/api/[...].ts'),
    'utf8'
  );
  const onlineStatsSrc = fs.readFileSync(
    path.join(repoRoot, 'apps/op-admin/server/utils/opOnlineStats.ts'),
    'utf8'
  );

  assert.equal(tgServiceSrc.includes('/script/idip/4295'), false);
  assert.equal(apiSrc.includes('/script/idip/4295'), false);
  assert.ok(tgServiceSrc.includes('queryOpOnlineStats'));
  assert.ok(apiSrc.includes('queryOpOnlineStats'));
  assert.ok(onlineStatsSrc.includes('getOnlineStats'));
});

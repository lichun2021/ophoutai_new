import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

function activeLines(relPath) {
    return fs
        .readFileSync(path.join(repoRoot, relPath), 'utf8')
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('//'));
}

test('all /sdkapi/user/register and /sdkapi/user/token routes are disabled across all three apps', () => {
    const sdkRouters = [
        'apps/op-admin/server/routes/sdkapi/[...].ts',
        'apps/agent-admin/server/routes/sdkapi/[...].ts',
        'apps/user-center/server/routes/sdkapi/[...].ts',
    ];

    for (const rel of sdkRouters) {
        const active = activeLines(rel).join('\n');
        assert.doesNotMatch(active, /router\.post\(\s*['"]\/user\/register['"]/, `${rel} must not expose POST /sdkapi/user/register`);
        assert.doesNotMatch(active, /router\.get\(\s*['"]\/user\/token['"]/, `${rel} must not expose GET /sdkapi/user/token`);
    }
});

test('op-admin and agent-admin do not expose /api/user/register or /api/user/token, while user-center keeps protected /api/user/register', () => {
    const opApi = activeLines('apps/op-admin/server/api/[...].ts').join('\n');
    assert.doesNotMatch(opApi, /router\.post\(\s*['"]\/user\/register['"]/);
    assert.doesNotMatch(opApi, /router\.get\(\s*['"]\/user\/token['"]/);

    const opGuard = activeLines('apps/op-admin/server/middleware/auth-guard.ts').join('\n');
    assert.doesNotMatch(opGuard, /['"]\/api\/user\/register['"]/);
    assert.doesNotMatch(opGuard, /['"]\/api\/user\/token['"]/);

    const agentGuard = activeLines('apps/agent-admin/server/middleware/auth-guard.ts').join('\n');
    assert.doesNotMatch(agentGuard, /['"]\/api\/user\/register['"]/);
    assert.doesNotMatch(agentGuard, /['"]\/api\/user\/token['"]/);

    const userApi = activeLines('apps/user-center/server/api/[...].ts').join('\n');
    assert.match(userApi, /router\.post\(\s*['"]\/user\/register['"]/, 'user-center must keep POST /api/user/register');
    assert.doesNotMatch(userApi, /router\.get\(\s*['"]\/user\/token['"]/);

    const userGuard = activeLines('apps/user-center/server/middleware/auth-guard.ts').join('\n');
    assert.match(userGuard, /['"]\/api\/user\/register['"]/);
    assert.doesNotMatch(userGuard, /['"]\/api\/user\/token['"]/);
});

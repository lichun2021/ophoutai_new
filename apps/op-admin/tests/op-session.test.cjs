const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const h3 = require('h3');

function source(file) {
    return fs.readFileSync(path.resolve(__dirname, file), 'utf8');
}

function load(sourceText, fixtures) {
    const js = ts.transpileModule(sourceText, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    const loadDependency = id => {
        if (Object.hasOwn(fixtures, id)) return fixtures[id];
        if (id === './sessionKey' || id === '@quantum/shared/server/utils/sessionKey') {
            return load(source('../../../packages/shared/server/utils/sessionKey.ts'), {});
        }
        if (id === 'h3' || id === 'crypto' || id.startsWith('node:')) return require(id);
        throw Error('Unexpected test dependency: ' + id);
    };
    vm.compileFunction(js, ['exports', 'require'])(exports, loadDependency);
    return exports;
}

function event(cookie) {
    const headers = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = 'admin_sid=' + cookie;
    const req = {
        url: '/api/admin/login', method: 'POST', headers,
        body: Buffer.from(JSON.stringify({ name: 'fixture' })),
        socket: { remoteAddress: '43.199.31.40' },
    };
    const res = { setHeader(key, value) { this[key.toLowerCase()] = value; } };
    return h3.createEvent(req, res);
}

test('切换密钥时玩家和代理的旧会话自然到期，重新登录使用新密钥', t => {
    const jwt = require(require.resolve('jsonwebtoken', { paths: [path.resolve(__dirname, '../../user-center')] }));
    const user = load(source('../../../packages/shared/server/utils/jwt.ts'), { jsonwebtoken: { default: jwt } });
    const agent = load(source('../../agent-admin/server/utils/auth.ts'), { '../config': {}, '../model/apis': {}, qrcode: {} });
    const random = () => require('node:crypto').randomBytes(32).toString('hex');
    let now = Math.floor(Date.now() / 1000);
    t.mock.method(Date, 'now', () => now * 1000);
    const settings = {
        JWT_SECRET: random(), ADMIN_SESSION_SECRET: random(),
        PREVIOUS_JWT_SECRET: random(), PREVIOUS_ADMIN_SESSION_SECRET: random(),
        SESSION_KEY_SWITCH_AT: String(now + 10),
    };
    for (const [name, value] of Object.entries(settings)) {
        const prior = process.env[name];
        t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
        process.env[name] = value;
    }
    const original = user.signJWT({ userId: 12, username: 'fixture', channelCode: 'test' });
    const previousAgent = agent.signAdminSession(17);
    assert.equal(jwt.verify(original, settings.PREVIOUS_JWT_SECRET).userId, 12);
    now += 10;
    assert.equal(user.verifyJWT(original).userId, 12);
    assert.equal(agent.verifyAdminSession(previousAgent).adminId, 17);
    const fresh = user.refreshJWT(original);
    const freshAgent = agent.signAdminSession(17);
    assert.equal(jwt.verify(fresh, settings.JWT_SECRET).userId, 12);
    now += 4 * 3600 - 10;
    assert.throws(() => user.verifyJWT(original));
    assert.equal(agent.verifyAdminSession(previousAgent).ok, false);
    assert.equal(user.verifyJWT(fresh).userId, 12);
    assert.equal(agent.verifyAdminSession(freshAgent).adminId, 17);
});

test('只撤销指定用户和签发时刻，保留其他会话及正常重登', t => {
    const jwt = require(require.resolve('jsonwebtoken', { paths: [path.resolve(__dirname, '../../user-center')] }));
    const key = require('node:crypto').randomBytes(32).toString('hex');
    const iat = Math.floor(Date.now() / 1000) - 60;
    for (const name of ['JWT_SECRET', 'JWT_REVOKED_ISSUES']) {
        const prior = process.env[name];
        t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    }
    process.env.JWT_SECRET = key;
    process.env.JWT_REVOKED_ISSUES = '42:' + iat;
    const session = load(source('../../../packages/shared/server/utils/jwt.ts'), { jsonwebtoken: { default: jwt } });
    const issued = userId => jwt.sign({ userId, iat }, key, { expiresIn: '4h' });
    assert.throws(() => session.verifyJWT(issued(42)));
    assert.equal(session.verifyJWT(issued(43)).userId, 43);
    assert.equal(session.verifyJWT(session.signJWT({ userId: 42, username: 'fixture', channelCode: 'test' })).userId, 42);
});

function sessionFixture() {
    const enabled = new Set([17]);
    const sets = new Map();
    const redis = {
        multi() {
            const tx = {
                zremrangebyscore(key, min, max) {
                    for (const [token, expires] of sets.get(key) || []) {
                        if (expires <= max) sets.get(key).delete(token);
                    }
                    return tx;
                },
                zadd(key, expires, token) {
                    if (!sets.has(key)) sets.set(key, new Map());
                    sets.get(key).set(token, expires);
                    return tx;
                },
                expire() { return tx; },
                async exec() { return [[null, 0], [null, 1], [null, 1]]; },
            };
            return tx;
        },
        async del(key) { sets.delete(key); },
        async zscore(key, token) { return sets.get(key)?.get(token) ?? null; },
    };
    async function select(sql, [id]) {
        assert.match(sql, /is_active\s*=\s*1/i);
        return [enabled.has(id) ? [{ id }] : []];
    }
    const conn = {
        async execute(sql, args) {
            assert.match(sql, /FOR UPDATE/i);
            return select(sql, args);
        },
        async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    };
    const pool = { execute: select, async getConnection() { return conn; } };
    const sessions = load(source('../server/utils/adminSession.ts'), {
        '../db': { pool }, './redis-cluster': { getRedisCluster: () => redis },
    });
    return { ...sessions, enabled };
}

test('parallel logins have independent sessions; disable and revocation take effect on later requests', async () => {
    const { issueAdminSession, requireActiveAdminSession, revokeAdminSessions, enabled } = sessionFixture();
    const [first, second] = await Promise.all([issueAdminSession(17), issueAdminSession(17)]);
    assert.notEqual(first, second);
    for (const token of [first, second]) assert.equal(await requireActiveAdminSession(event(token)), 17);

    enabled.delete(17);
    await assert.rejects(requireActiveAdminSession(event(first)), { statusCode: 403 });
    await assert.rejects(issueAdminSession(17), { statusCode: 403 });
    await revokeAdminSessions(17);
    enabled.add(17);
    for (const token of [first, second]) {
        await assert.rejects(requireActiveAdminSession(event(token)), { statusCode: 401 });
    }
    assert.equal(await requireActiveAdminSession(event(await issueAdminSession(17))), 17);
});

test('expired, legacy and agent cookies do not establish an operator session', async t => {
    const { issueAdminSession, requireActiveAdminSession } = sessionFixture();
    let now = Date.parse('2026-12-06T12:00:00Z');
    t.mock.method(Date, 'now', () => now);
    const token = await issueAdminSession(17);
    now += 4 * 60 * 60 * 1000;
    await assert.rejects(requireActiveAdminSession(event(token)), { statusCode: 401 });
    await assert.rejects(requireActiveAdminSession(event('17.100.200.' + '0'.repeat(64))), { statusCode: 401 });

    const agent = load(source('../../agent-admin/server/utils/auth.ts'), { '../config': {}, '../model/apis': {}, qrcode: {} });
    const previous = process.env.ADMIN_SESSION_SECRET;
    process.env.ADMIN_SESSION_SECRET = 'isolated-test-only';
    try {
        const agentToken = agent.signAdminSession(17);
        assert.equal(agent.verifyAdminSession(agentToken).ok, true);
        await assert.rejects(requireActiveAdminSession(event(agentToken)), { statusCode: 401 });
    } finally {
        if (previous === undefined) delete process.env.ADMIN_SESSION_SECRET;
        else process.env.ADMIN_SESSION_SECRET = previous;
    }
});

test('actual login route issues an admin cookie and records success only after completed authentication', async () => {
    const file = '../server/api/[...].ts';
    const tree = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true);
    const route = tree.statements.find(statement => ts.isExpressionStatement(statement) &&
        ts.isCallExpression(statement.expression) && statement.expression.expression.getText(tree) === 'router.post' &&
        statement.expression.arguments[0]?.text === '/admin/login');
    assert.ok(route, 'admin login route must be registered');

    let result;
    const issued = [], audits = [];
    const address = load(source('../server/utils/adminAccessIp.ts'), {});
    const { handler } = load(`
        import {createRouter, defineEventHandler, readBody, useBase} from 'h3';
        import * as AdminCtrl from '../controller/admin';
        import {requireAdminClientIp} from '../utils/adminAccessIp';
        import {issueAdminSession} from '../utils/adminSession';
        const router = createRouter();
        ${route.getText(tree)}
        export const handler = useBase('/api', router.handler);
    `, {
        '../controller/admin': { async login() { return result; } },
        '../utils/adminAccessIp': address,
        '../utils/adminSession': { async issueAdminSession(id) { issued.push(id); return 'fixture-session'; } },
        '../db': { async sql({ values }) { audits.push(values); } },
    });
    for (result of [
        { code: 202, data: { require_2fa: true, admin_id: 17 } },
        { code: 401, message: '错误验证码', data: null },
        { code: 403, data: { id: 17 } },
        { code: 200, data: null },
    ]) {
        const req = event();
        assert.equal(await handler(req), result);
        assert.equal(req.node.res['set-cookie'], undefined);
        assert.equal(audits.at(-1)[1], null);
        assert.equal(audits.at(-1)[4], 0);
    }
    assert.deepEqual(issued, []);
    result = { code: 200, data: { id: 17 } };
    const req = event();
    assert.equal(await handler(req), result);
    assert.deepEqual(issued, [17]);
    assert.ok(req.node.res['set-cookie'].some(c => c.startsWith('admin_sid=fixture-session;')));
    assert.equal(audits.length, 5);
    assert.equal(audits.at(-1)[1], 17);
    assert.equal(audits.at(-1)[2], '43.199.31.40');
    assert.equal(audits.at(-1)[4], 1);
});

test('login controller requires an enabled account, matching password and verified second factor', async t => {
    t.mock.method(console, 'log', () => {});
    const file = '../server/controller/admin.ts';
    const tree = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true);
    const loginDeclaration = tree.statements.find(s => ts.isVariableStatement(s) &&
        s.declarationList.declarations.some(d => d.name.getText(tree) === 'login'));
    assert.ok(loginDeclaration, 'login controller must exist');
    const account = {
        id: 37, name: 'fixture', level: 1, is_active: 1, allowed_channel_codes: ['example'],
        password: '1b2fdd928d68b3fb3829da61ec89dcb7', google_2fa_secret: 'fixture-only-mfa-seed',
    };
    const model = {
        async getByName(name) { return name === account.name ? account : null; },
        async getAdminWithPermissions(id) { return id === account.id ? { ...account } : null; },
    };
    const { login } = load(`
        import {readBody, createError} from 'h3';
        import {checkTextFields} from '@quantum/shared/server/utils/inputTypes';
        import * as crypto from 'node:crypto';
        import * as AdminModel from '../model/admin';
        import {verify2FAToken} from '../utils/auth';
        ${loginDeclaration.getText(tree)}
    `, {
        '@quantum/shared/server/utils/inputTypes': load(source('../../../packages/shared/server/utils/inputTypes.ts'), {}),
        '../model/admin': model,
        '../utils/auth': { verify2FAToken: (code, seed) => code === '123456' && seed === account.google_2fa_secret },
    });
    async function attempt(google_code, password = 'fixture-test-password') {
        const req = event();
        req.node.req.body = Buffer.from(JSON.stringify({ name: account.name, password, google_code }));
        return login(req, req.node.req.socket.remoteAddress);
    }
    assert.equal((await attempt('123456', 'incorrect')).data, null);
    assert.equal((await attempt()).code, 202);
    assert.equal((await attempt('000000')).code, 401);
    account.is_active = 0;
    assert.equal((await attempt('123456')).data, null);
    account.is_active = 1;
    const result = await attempt('123456');
    assert.equal(result.code, 200);
    assert.equal(result.data.id, account.id);
    for (const field of ['password', 'google_2fa_secret']) {
        assert.equal(Object.hasOwn(result.data, field), false);
        assert.equal(JSON.stringify(result.data).includes(account[field]), false);
    }
});

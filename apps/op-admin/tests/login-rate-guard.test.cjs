const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const h3 = require('h3');

// Load the actual router, controller and limiter without starting Nitro, MySQL or Redis.
function compile(file) {
    const source = fs.readFileSync(path.resolve(__dirname, file), 'utf8');
    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const run = vm.compileFunction(js, ['exports', 'require', 'console', 'defineEventHandler',
        'readBody', 'getMethod', 'getRequestURL', 'setResponseHeader'], { filename: file });
    return (fixtures = {}) => {
        const exports = {};
        run(exports, id => {
            if (id === 'h3' || id === 'crypto') return require(id);
            if (Object.hasOwn(fixtures, id)) return fixtures[id];
            throw Error('Unexpected test dependency: ' + id);
        }, { log() {}, warn() {}, error: console.error }, h3.defineEventHandler,
        h3.readBody, h3.getMethod, h3.getRequestURL, h3.setResponseHeader);
        return exports;
    };
}

const loadLimits = compile('../server/utils/loginRateLimit.ts');
const loadUser = compile('../server/controller/user.ts');
const loadRouter = compile('../server/routes/sdkapi/[...].ts');
const inputTypes = compile('../../../packages/shared/server/utils/inputTypes.ts')();
const ip = '192.0.2.10';
const accountCount = 'login:acct_fail_cnt:player';
const accountLock = 'login:acct_fail_lock:player';
const ipLock = 'login:ip_fail_lock:' + ip;

function fixture(t) {
    const values = new Map(), ttl = new Map(), writes = [];
    const redis = {
        eval(_script, _n, key) { return key === 'autologin:test' ? '2' : null; },
        get(key) { return values.get(key) ?? null; },
        ttl(key) { return ttl.get(key) ?? (values.has(key) ? -1 : -2); },
        incr(key) {
            writes.push(key);
            const next = (values.get(key) ?? 0) + 1;
            values.set(key, next);
            return next;
        },
        expire(key, seconds) { writes.push(key); ttl.set(key, seconds); },
        set(key, value, mode, seconds, flag) {
            if (flag === 'NX' && values.has(key)) return null;
            writes.push(key);
            values.set(key, value);
            if (mode === 'EX') ttl.set(key, seconds);
        },
        del(key) { writes.push(key); values.delete(key); ttl.delete(key); },
    };
    const cluster = { getRedisCluster: () => redis };
    const limits = loadLimits({ './redis-cluster': cluster });
    const i18n = { sdkMessages: { login: { invalidCredentials: () => 'invalid', success: () => 'ok' } } };
    const user = loadUser({
        '@quantum/shared/server/utils/inputTypes': inputTypes,
        '../model/user': {}, '../model/admin': {}, '../model/apis': {}, '../model/payment': {},
        '../utils/auth': {}, '../utils/systemConfig': {}, '../config': { config: {} },
        '../utils/loginRateLimit': limits, '../utils/redis-cluster': cluster, '../utils/i18n': i18n,
        '../model/userLoginLogs': { recordLogin() {} }, '../utils/gameIp': { selectGameIpByAmount: () => '' },
        './payment': { generateUserLoginUrl: () => '' },
        '../db': { sql({ query, values }) {
            if (query.includes('PaymentRecords')) return [{ total: 0 }];
            if (query.includes('WHERE id = ?') && values[0] === 2) return [{ id: 2, username: 'other', status: 0 }];
            return values[1] === 'correct' ? [{ id: 1, username: 'player', status: 0 }] : [];
        } },
    });
    const login = t.mock.fn(user.sdkLogin);
    const handler = loadRouter({
        uuid: {}, '../../utils/sdkSign': { verifySdkSign: () => true },
        '../../controller/user': { ...user, sdkLogin: login }, '../../utils/loginRateLimit': limits,
        '../../controller/admin': {}, '../../controller/paymentSettings': {}, '../../controller/payment': {},
        '../../controller/steamPayment': {}, '../../utils/i18n': i18n,
    }).default;
    async function request(fields = {}, ua = 'Dalvik/2.1.0', address = ip) {
        const event = h3.createEvent({
            url: '/sdkapi/login/dologin', method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': ua, 'x-real-ip': address },
            body: Buffer.from(JSON.stringify({ z: 'Player', b: 'correct', sid: null, ...fields })),
        }, { statusCode: 200, setHeader() {} });
        const body = await handler(event);
        return { status: event.node.res.statusCode, z: body.z };
    }
    return { request, values, ttl, writes, login, userLogin: user.userLogin };
}

test('同 IP 连错五次仍锁 IP，后续被拦截的请求不牵连第二个账号', async t => {
    const { request, values, ttl } = fixture(t);
    for (let i = 0; i < 5; i++) await request({ b: 'wrong' });
    assert.equal(ttl.get(ipLock), 1800);
    for (let i = 0; i < 15; i++) assert.equal((await request({ z: 'other' })).status, 429);
    assert.equal(values.get(accountCount), 5);
    assert.ok(!values.has('login:acct_fail_cnt:other') && !values.has('login:acct_fail_lock:other'));
});

test('免密登录附带的用户名不能清掉其他账号的密码保护', async t => {
    const { userLogin, values, ttl, writes } = fixture(t);
    values.set(accountLock, '1');
    ttl.set(accountLock, 200);
    const event = h3.createEvent({
        url: '/api/user/login', method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip },
        body: Buffer.from(JSON.stringify({ username: 'player', t: 'test' })),
    }, {});
    const result = await userLogin(event);
    assert.equal(result.data.user.id, 2);
    assert.deepEqual(writes, []);
    assert.equal(ttl.get(accountLock), 200);
});

test('IP 锁下连续请求不累计账号失败，也不延长现有锁', async t => {
    const { request, values, ttl, writes, login } = fixture(t);
    values.set(ipLock, '1');
    ttl.set(ipLock, 42);
    for (let i = 0; i < 12; i++) assert.deepEqual(await request(), { status: 429, z: -1 });
    assert.equal(login.mock.callCount(), 0);
    assert.deepEqual(writes, []);
    assert.equal(ttl.get(ipLock), 42);
    assert.ok(!values.has(accountCount) && !values.has(accountLock));
});

test('账号锁和两种 IP 黑名单预检只读', async t => {
    for (const [key, status] of [[accountLock, 429], ['login:ip_blacklist:' + ip, 403], ['global:ip_blacklist:' + ip, 403]]) {
        const { request, values, ttl, writes, login } = fixture(t);
        values.set(key, '1');
        ttl.set(key, 30);
        assert.deepEqual(await request(), { status, z: -1 });
        assert.equal(login.mock.callCount(), 0);
        assert.deepEqual(writes, []);
    }
});

test('实际错密第十次触发账号锁，锁定期间不续期', async t => {
    const { request, values, ttl, writes, login } = fixture(t);
    for (let i = 1; i <= 10; i++) {
        // Independent client addresses isolate the account threshold from the per-IP threshold.
        assert.deepEqual(await request({ b: 'wrong', d: 'op', e: 'device' }, 'Dalvik', '192.0.2.' + i), { status: 200, z: -1 });
        assert.equal(values.has(accountLock), i === 10);
        if (i < 10) assert.equal(values.get(accountCount), i);
    }
    assert.equal(ttl.get(accountLock), 1800);
    assert.ok(!values.has(accountCount));
    writes.length = 0;
    assert.deepEqual(await request(), { status: 429, z: -1 });
    assert.equal(login.mock.callCount(), 10);
    assert.deepEqual(writes, []);
});

test('正常密码登录清除账号和 IP 的失败计数', async t => {
    const { request, values } = fixture(t);
    const ipCount = 'login:ip_fail_cnt:' + ip;
    await request({ b: 'wrong' });
    assert.equal(values.get(accountCount), 1);
    assert.equal(values.get(ipCount), 1);
    assert.deepEqual(await request(), { status: 200, z: 1 });
    assert.ok(!values.has(accountCount) && !values.has(ipCount));
});

test('默认 okhttp/4.9.3 同时缺少游戏和设备标识时拒绝，限流状态不变', async t => {
    const { request, login, writes } = fixture(t);
    for (const fields of [{}, { d: '', e: '  ' }, { d: null, e: null }]) {
        assert.deepEqual(await request(fields, 'okhttp/4.9.3'), { status: 403, z: -1 });
    }
    assert.equal(login.mock.callCount(), 0);
    assert.deepEqual(writes, []);
});

test('有任一标识的 okhttp/4.9.3 和缺标识的旧版客户端可登录', async t => {
    const { request, login } = fixture(t);
    for (const fields of [{ d: 'op' }, { e: 'device' }, { d: 'op', e: 'device' }]) {
        assert.deepEqual(await request(fields, 'okhttp/4.9.3'), { status: 200, z: 1 });
    }
    for (const ua of ['Dalvik/2.1.0', 'okhttp/4.9.2', 'okhttp/4.9.30']) {
        assert.deepEqual(await request({}, ua), { status: 200, z: 1 });
    }
    assert.equal(login.mock.callCount(), 6);
});

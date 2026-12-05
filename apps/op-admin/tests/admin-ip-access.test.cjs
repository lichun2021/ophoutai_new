const assert = require('node:assert/strict');
const test = require('node:test');
const { createEvent } = require('h3');
const { createJiti } = require('jiti');

const load = createJiti(__filename);
const { requireAdminClientIp } = load('../server/utils/adminAccessIp.ts');
const guard = load('../server/middleware/auth-guard.ts').default;
const allowedIps = ['43.199.31.40', '18.142.239.126'];
const proxy = '202.95.6.109';
const other = '192.0.2.10';

function request(peer, url = '/api/admin/login', headers = {}) {
    return createEvent({ url, method: 'POST', headers, socket: { remoteAddress: peer } }, {});
}

test('both fixed addresses are accepted directly, including mapped IPv4', () => {
    for (const ip of allowedIps) {
        assert.equal(requireAdminClientIp(request(ip)), ip);
        assert.equal(requireAdminClientIp(request('::ffff:' + ip)), ip);
    }
});

test('only the trusted proxy supplies the single originating address', () => {
    for (const ip of allowedIps) {
        assert.equal(requireAdminClientIp(request(proxy, '/', { 'x-real-ip': ip })), ip);
    }
    for (const [peer, headers] of [
        [other, { 'x-real-ip': allowedIps[0] }],
        [undefined, {}],
        [proxy, {}],
        [proxy, { 'x-forwarded-for': allowedIps[0] }],
        [proxy, { 'x-real-ip': other }],
        [proxy, { 'x-real-ip': allowedIps.join(', ') }],
        [proxy, { 'x-real-ip': allowedIps }],
    ]) {
        assert.throws(() => requireAdminClientIp(request(peer, '/', headers)), { statusCode: 403 });
    }
});

test('management routes enforce the IP rule before the login or session checks', async () => {
    for (const path of [
        '/admin/login', '/api/admin/login', '/api/admin/2fa/generate', '/api/admin/2fa/confirm',
        '/api/gm/players', '/api/admin/item-config', '/api/user/ban', '/sdkapi/user/ban',
    ]) {
        await assert.rejects(async () => guard(request(other, path)), { statusCode: 403 }, path);
    }
    await guard(request(allowedIps[0], '/api/admin/login'));
    await assert.rejects(async () => guard(request(allowedIps[0], '/api/gm/players')), { statusCode: 401 });
});

test('public CDK, user login and payment traffic retain their existing middleware behavior', async () => {
    for (const path of [
        '/api/user/login', '/api/client/cdk/servers', '/api/client/cdk/redeem',
        '/sdkapi/Unipay/pay', '/api/payment/third-party-notify', '/api/payment/cashier-notify',
        '/api/payment/steam-notify', '/api/internal/payment/query',
    ]) {
        await guard(request(other, path));
    }
});

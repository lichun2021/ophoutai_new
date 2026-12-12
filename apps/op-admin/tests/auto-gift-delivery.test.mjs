import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildServerRemarkMatchParams,
    getRoleDailyConsume,
    getRoleTotalConsume,
    getUserRoleTargets,
    hasRoleReceivedPackage,
    processUserAutoGifts
} from '../部署/scripts/auto-gift-delivery.js';

function matchSqlLike(text, pattern) {
    const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
    return new RegExp(`^${escaped}$`).test(String(text || ''));
}

function createStatefulMockDb(seed) {
    const state = {
        subusers: seed.subusers || [],
        gamecharacters: seed.gamecharacters || [],
        paymentrecords: seed.paymentrecords || [],
        externalgiftpackages: seed.externalgiftpackages || [],
        giftpackagepurchaserecords: seed.giftpackagepurchaserecords || [],
        gameservers: seed.gameservers || [],
        nextRecordId: 1000,
    };

    const matchesOwnerAndServer = (gc, pr) =>
        gc.user_id === pr.user_id &&
        (pr.sub_user_id == null || gc.subuser_id === pr.sub_user_id) &&
        gc.server_id === pr.world_id;

    const isPtb = (pr) => [3, 4].includes(pr.payment_status) && String(pr.payment_way || '').includes('平台币');
    const isThirdPartyGift = (pr) =>
        [3, 4].includes(pr.payment_status) &&
        /(微信|支付宝|wechat|alipay)/i.test(String(pr.payment_way || '')) &&
        String(pr.server_url || '').startsWith('gift://');

    const connection = {
        state,
        async execute(sql, params = []) {
            const q = sql.replace(/\s+/g, ' ').trim();

            if (/FROM subusers su/i.test(q)) {
                const sub = state.subusers.find((s) => s.id === params[0]);
                return [sub ? [sub] : []];
            }

            if (/SELECT parent_user_id FROM subusers WHERE id = \?/i.test(q)) {
                const sub = state.subusers.find((s) => s.id === params[0]);
                return [sub ? [{ parent_user_id: sub.parent_user_id }] : []];
            }

            if (/SELECT DISTINCT gc\.server_id as server_id, gc\.uuid as role_uuid/i.test(q)) {
                const [subUserId, targetDate] = params;
                const isGift = /pr\.role_id = gc\.uuid/i.test(q);
                const rows = [];
                for (const gc of state.gamecharacters) {
                    if (gc.subuser_id !== subUserId || gc.server_id == null || !gc.uuid) continue;
                    const hit = state.paymentrecords.some((pr) => {
                        if (pr.created_at.slice(0, 10) !== targetDate) return false;
                        if (!matchesOwnerAndServer(gc, pr)) return false;
                        return isGift ? (pr.role_id === gc.uuid && isThirdPartyGift(pr)) : (pr.wuid === gc.uuid && isPtb(pr));
                    });
                    if (hit) rows.push({ server_id: gc.server_id, role_uuid: gc.uuid });
                }
                return [rows];
            }

            if (/SELECT COALESCE\(SUM\(pr\.amount\), 0\) as (daily_amount|total_amount|gift_amount)/i.test(q)) {
                const isGift = /pr\.role_id = \?/i.test(q);
                const hasDate = /DATE\(pr\.created_at\) = \?/i.test(q);
                const [roleUuid, subUserId, serverId, gcUuid, targetDate] = params;
                assert.equal(roleUuid, gcUuid, 'query must filter both pr role column and gc.uuid with same roleUuid');

                let sum = 0;
                for (const pr of state.paymentrecords) {
                    if (hasDate && pr.created_at.slice(0, 10) !== targetDate) continue;
                    if (isGift ? (pr.role_id !== roleUuid || !isThirdPartyGift(pr)) : (pr.wuid !== roleUuid || !isPtb(pr))) continue;
                    const gcHit = state.gamecharacters.some(
                        (gc) => gc.uuid === roleUuid && gc.subuser_id === subUserId && gc.server_id === serverId && matchesOwnerAndServer(gc, pr)
                    );
                    if (gcHit) sum += Number(pr.amount);
                }
                const key = /as daily_amount/i.test(q) ? 'daily_amount' : (/as gift_amount/i.test(q) ? 'gift_amount' : 'total_amount');
                return [[{ [key]: sum }]];
            }

            if (/SELECT \* FROM externalgiftpackages/i.test(q)) {
                const category = params[0];
                const rows = state.externalgiftpackages
                    .filter((p) => p.is_active === 1 && p.category === category)
                    .sort((a, b) => a.price_platform_coins - b.price_platform_coins);
                return [rows];
            }

            if (/SELECT COUNT\(\*\) as count FROM giftpackagepurchaserecords/i.test(q)) {
                const hasDate = /DATE\(created_at\) = \?/i.test(q);
                const [userId, roleUuid, packageId, pat1, pat2, targetDate] = params;
                const count = state.giftpackagepurchaserecords.filter((r) =>
                    r.user_id === userId &&
                    r.thirdparty_uid === roleUuid &&
                    r.package_id === packageId &&
                    r.status === 'delivered' &&
                    r.game_delivery_status === 'success' &&
                    (matchSqlLike(r.remark, pat1) || matchSqlLike(r.remark, pat2)) &&
                    (!hasDate || r.created_at.slice(0, 10) === targetDate)
                ).length;
                return [[{ count }]];
            }

            if (/SELECT id FROM giftpackagepurchaserecords/i.test(q)) {
                const hasDate = /DATE\(created_at\) = \?/i.test(q);
                const [userId, roleUuid, packageId, pat1, pat2, targetDate] = params;
                const rows = state.giftpackagepurchaserecords
                    .filter((r) =>
                        r.user_id === userId &&
                        r.thirdparty_uid === roleUuid &&
                        r.package_id === packageId &&
                        r.status === 'paid' &&
                        r.game_delivery_status === 'failed' &&
                        (matchSqlLike(r.remark, pat1) || matchSqlLike(r.remark, pat2)) &&
                        (!hasDate || r.created_at.slice(0, 10) === targetDate)
                    )
                    .sort((a, b) => b.created_at.localeCompare(a.created_at));
                return [rows.slice(0, 1).map((r) => ({ id: r.id }))];
            }

            if (/SELECT DATE\(created_at\) as record_date/i.test(q)) {
                return [[]];
            }

            if (/INSERT INTO giftpackagepurchaserecords/i.test(q)) {
                const id = state.nextRecordId++;
                const [
                    user_id, thirdparty_uid, package_id, package_code, package_name, quantity,
                    unit_price, total_amount, balance_before, balance_after, gift_items,
                    status, game_delivery_status, remark, created_at
                ] = params;
                state.giftpackagepurchaserecords.push({
                    id, user_id, thirdparty_uid, package_id, package_code, package_name, quantity,
                    unit_price, total_amount, balance_before, balance_after, gift_items,
                    status, game_delivery_status, remark, created_at, delivery_attempts: 0
                });
                return [{ insertId: id }];
            }

            if (/SELECT \* FROM giftpackagepurchaserecords WHERE id = \?/i.test(q)) {
                const rec = state.giftpackagepurchaserecords.find((r) => r.id === params[0]);
                return [rec ? [rec] : []];
            }

            if (/FROM gameservers WHERE server_id = \?/i.test(q)) {
                const [sid, bname] = params;
                const srv = state.gameservers.find((s) => s.server_id === sid || s.bname === bname);
                return [srv ? [srv] : []];
            }

            if (/UPDATE giftpackagepurchaserecords SET game_delivery_status = \?, delivery_attempts/i.test(q)) {
                const rec = state.giftpackagepurchaserecords.find((r) => r.id === params[1]);
                if (rec) {
                    rec.game_delivery_status = params[0];
                    rec.delivery_attempts = (rec.delivery_attempts || 0) + 1;
                }
                return [{ affectedRows: 1 }];
            }

            if (/UPDATE giftpackagepurchaserecords SET game_delivery_data = \?/i.test(q)) {
                const rec = state.giftpackagepurchaserecords.find((r) => r.id === params[1]);
                if (rec) rec.game_delivery_data = params[0];
                return [{ affectedRows: 1 }];
            }

            if (/UPDATE giftpackagepurchaserecords SET status = \?, game_delivery_status = \?, delivered_at = NOW\(\)/i.test(q)) {
                const rec = state.giftpackagepurchaserecords.find((r) => r.id === params[2]);
                if (rec) {
                    rec.status = params[0];
                    rec.game_delivery_status = params[1];
                }
                return [{ affectedRows: 1 }];
            }

            throw new Error(`Unexpected SQL in mock DB: ${q}`);
        },
    };
    return connection;
}

test('same subuser + same server: new Role B starts cumulative spend at 0 instead of inheriting Role A 50k, and gets its own tiers', async (t) => {
    const deliveredPayloads = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        deliveredPayloads.push(JSON.parse(init.body));
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            text: async () => JSON.stringify({ code: 0, msg: 'ok' }),
        };
    });

    const db = createStatefulMockDb({
        subusers: [{ id: 1310477, parent_user_id: 326273, channel_code: 'ch1' }],
        gamecharacters: [
            { user_id: 326273, subuser_id: 1310477, server_id: 10024, uuid: 'role-A', last_login_at: '2026-12-12 18:00:00' },
            { user_id: 326273, subuser_id: 1310477, server_id: 10024, uuid: 'role-B', last_login_at: '2026-12-12 10:00:00' },
        ],
        paymentrecords: [
            // Role A spent 50,000 earlier
            { user_id: 326273, sub_user_id: 1310477, wuid: 'role-A', role_id: '', world_id: 10024, amount: 50000, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-06 12:00:00' },
            // Role B created later and spent 1,200 today
            { user_id: 326273, sub_user_id: 1310477, wuid: 'role-B', role_id: '', world_id: 10024, amount: 1200, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-12 11:00:00' },
        ],
        externalgiftpackages: [
            { id: 1, package_code: 'leiji1000', package_name: '累计消费1000平台币', price_platform_coins: 1000, category: 'cumulative', is_active: 1, gift_items: '[{"i":101,"a":1}]' },
            { id: 3, package_code: 'leiji2000', package_name: '累计消费2000平台币', price_platform_coins: 2000, category: 'cumulative', is_active: 1, gift_items: '[{"i":102,"a":1}]' },
            { id: 7, package_code: 'leiji50000', package_name: '累计消费50000平台币', price_platform_coins: 50000, category: 'cumulative', is_active: 1, gift_items: '[{"i":103,"a":1}]' },
            { id: 8, package_code: 'leiji100000', package_name: '累计消费100000平台币', price_platform_coins: 100000, category: 'cumulative', is_active: 1, gift_items: '[{"i":104,"a":1}]' },
        ],
        giftpackagepurchaserecords: [
            // Role A already received 1000, 2000, 50000 on 10024
            { id: 1, user_id: 326273, thirdparty_uid: 'role-A', package_id: 1, status: 'delivered', game_delivery_status: 'success', remark: '自动发放 - 服务器10024 - 累计平台币消费达到50000.00元', created_at: '2026-12-06 15:59:59' },
            { id: 2, user_id: 326273, thirdparty_uid: 'role-A', package_id: 3, status: 'delivered', game_delivery_status: 'success', remark: '自动发放 - 服务器10024 - 累计平台币消费达到50000.00元', created_at: '2026-12-06 15:59:59' },
            { id: 3, user_id: 326273, thirdparty_uid: 'role-A', package_id: 7, status: 'delivered', game_delivery_status: 'success', remark: '自动发放 - 服务器10024 - 累计平台币消费达到50000.00元', created_at: '2026-12-06 15:59:59' },
        ],
        gameservers: [{ server_id: 10024, bname: 'game_10024', webhost: 'http://192.168.10.68:8080' }],
    });

    assert.deepEqual(await getUserRoleTargets(db, 1310477, '2026-12-12'), [{ serverId: 10024, roleUuid: 'role-B' }]);
    assert.equal(await getRoleTotalConsume(db, 1310477, 10024, 'role-B'), 1200);
    assert.equal(await getRoleTotalConsume(db, 1310477, 10024, 'role-A'), 50000);

    const res = await processUserAutoGifts(db, 1310477, '2026-12-12');
    assert.deepEqual(res, { processed: 1, delivered: 1 });
    assert.equal(deliveredPayloads.length, 1);
    assert.equal(deliveredPayloads[0].roleId, 'role-B', 'must deliver directly to Role B even though Role A logged in later');
    assert.equal(deliveredPayloads[0].mailTitle, '累计消费1000平台币');

    const inserted = db.state.giftpackagepurchaserecords.filter((r) => r.id >= 1000);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].thirdparty_uid, 'role-B');
    assert.match(inserted[0].remark, /服务器10024 - 累计平台币消费达到1200\.00元/);

    // Re-running on the same day must be idempotent for Role B
    const rerun = await processUserAutoGifts(db, 1310477, '2026-12-12');
    assert.deepEqual(rerun, { processed: 0, delivered: 0 });
});

test('same parent account across multiple subusers on same server: Sub B role is NOT blocked by Sub A grants', async (t) => {
    const deliveredPayloads = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        deliveredPayloads.push(JSON.parse(init.body));
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            text: async () => JSON.stringify({ code: 0, msg: 'ok' }),
        };
    });

    const db = createStatefulMockDb({
        subusers: [
            { id: 1052183, parent_user_id: 70757, channel_code: 'ch1' },
            { id: 1052214, parent_user_id: 70757, channel_code: 'ch1' },
        ],
        gamecharacters: [
            { user_id: 70757, subuser_id: 1052183, server_id: 10022, uuid: 'role-subA' },
            { user_id: 70757, subuser_id: 1052214, server_id: 10022, uuid: 'role-subB' },
        ],
        paymentrecords: [
            { user_id: 70757, sub_user_id: 1052214, wuid: 'role-subB', role_id: '', world_id: 10022, amount: 1944, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-12 09:00:00' },
        ],
        externalgiftpackages: [
            { id: 1, package_code: 'leiji1000', package_name: '累计消费1000平台币', price_platform_coins: 1000, category: 'cumulative', is_active: 1, gift_items: '[{"i":101,"a":1}]' },
        ],
        giftpackagepurchaserecords: [
            // Sub A already claimed tier 1 on 10022 under same parent_user_id = 70757
            { id: 1, user_id: 70757, thirdparty_uid: 'role-subA', package_id: 1, status: 'delivered', game_delivery_status: 'success', remark: '自动发放 - 服务器10022 - 累计平台币消费达到1944.00元', created_at: '2026-12-08 15:59:59' },
        ],
        gameservers: [{ server_id: 10022, bname: 'game_10022', webhost: 'http://192.168.10.67:8081' }],
    });

    const res = await processUserAutoGifts(db, 1052214, '2026-12-12');
    assert.deepEqual(res, { processed: 1, delivered: 1 });
    assert.equal(deliveredPayloads.length, 1);
    assert.equal(deliveredPayloads[0].roleId, 'role-subB');
    assert.equal(deliveredPayloads[0].openId, '1052214');
});

test('daily spend is also isolated per role and never combined across two roles on same server', async (t) => {
    const deliveredPayloads = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        deliveredPayloads.push(JSON.parse(init.body));
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            text: async () => JSON.stringify({ code: 0, msg: 'ok' }),
        };
    });

    const db = createStatefulMockDb({
        subusers: [{ id: 2001, parent_user_id: 500, channel_code: 'ch1' }],
        gamecharacters: [
            { user_id: 500, subuser_id: 2001, server_id: 10024, uuid: 'daily-A' },
            { user_id: 500, subuser_id: 2001, server_id: 10024, uuid: 'daily-B' },
        ],
        paymentrecords: [
            // Role A spends 600, Role B spends 500 -> combined 1100, individually both < 1000
            { user_id: 500, sub_user_id: 2001, wuid: 'daily-A', role_id: '', world_id: 10024, amount: 600, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-12 08:00:00' },
            { user_id: 500, sub_user_id: 2001, wuid: 'daily-B', role_id: '', world_id: 10024, amount: 500, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-12 09:00:00' },
        ],
        externalgiftpackages: [
            { id: 10, package_code: 'daily1000', package_name: '当日消费1000', price_platform_coins: 1000, category: 'daily', is_active: 1, gift_items: '[{"i":201,"a":1}]' },
        ],
        giftpackagepurchaserecords: [],
        gameservers: [{ server_id: 10024, bname: 'game_10024', webhost: 'http://192.168.10.68:8080' }],
    });

    assert.equal(await getRoleDailyConsume(db, 2001, '2026-12-12', 10024, 'daily-A'), 600);
    assert.equal(await getRoleDailyConsume(db, 2001, '2026-12-12', 10024, 'daily-B'), 500);
    assert.deepEqual(await processUserAutoGifts(db, 2001, '2026-12-12'), { processed: 0, delivered: 0 });

    // Now Role A spends 400 more (total 1000 today) -> only Role A receives the daily package
    db.state.paymentrecords.push({
        user_id: 500, sub_user_id: 2001, wuid: 'daily-A', role_id: '', world_id: 10024, amount: 400, payment_status: 3, payment_way: '平台币', server_url: '', created_at: '2026-12-12 10:00:00'
    });
    const res = await processUserAutoGifts(db, 2001, '2026-12-12');
    assert.deepEqual(res, { processed: 1, delivered: 1 });
    assert.equal(deliveredPayloads.length, 1);
    assert.equal(deliveredPayloads[0].roleId, 'daily-A');
});

test('server remark match avoids prefix collision (server 1001 vs 10010) and isolates failed-record retries per role', async () => {
    assert.deepEqual(buildServerRemarkMatchParams(1001), ['%服务器1001 - %', '%服务器1001']);

    const db = createStatefulMockDb({
        subusers: [{ id: 3001, parent_user_id: 600, channel_code: 'ch1' }],
        giftpackagepurchaserecords: [
            { id: 10, user_id: 600, thirdparty_uid: 'role-X', package_id: 1, status: 'delivered', game_delivery_status: 'success', remark: '自动发放 - 服务器10010 - 累计平台币消费达到1000.00元', created_at: '2026-12-10 15:59:59' },
            { id: 11, user_id: 600, thirdparty_uid: 'role-Y', package_id: 1, status: 'paid', game_delivery_status: 'failed', remark: '自动发放 - 服务器1001 - 累计平台币消费达到1000.00元', created_at: '2026-12-10 15:59:59' },
        ],
    });

    // Server 10010 grant on role-X must NOT mark server 1001 as received; role-Y's failed record must NOT be retried for role-X
    const checkX = await hasRoleReceivedPackage(db, 3001, 'role-X', 1, 'cumulative', 1001, null, 600);
    assert.deepEqual(checkX, { received: false, failedRecordId: null });

    // Server 10010 grant on role-X IS detected on server 10010
    const checkX10010 = await hasRoleReceivedPackage(db, 3001, 'role-X', 1, 'cumulative', 10010, null, 600);
    assert.deepEqual(checkX10010, { received: true, failedRecordId: null });

    // Role-Y DOES see its own failed record on server 1001
    const checkY = await hasRoleReceivedPackage(db, 3001, 'role-Y', 1, 'cumulative', 1001, null, 600);
    assert.deepEqual(checkY, { received: false, failedRecordId: 11 });
});

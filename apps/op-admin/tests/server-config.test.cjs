const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createEvent } = require('h3');
const { createJiti } = require('jiti');
const mysql = require('mysql2/promise');
const load = createJiti(__filename);
const { isApprovedGameServer } = load('../server/utils/gameServerTargets.ts');

const config = {
    server_id: 10001, name: 'S1', webhost: 'http://192.168.10.67:8080', dbip: '192.168.10.67',
    bname: 'game_10001', dbuser: 'sample-user', dbpass: 'sample-password'
};
function event(adminId, body = {}, id) {
    const req = createEvent({
        method: 'POST', url: id === undefined ? '/' : '/?id=' + id,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    }, {});
    req.context.adminId = adminId;
    req.context.adminClientIp = '192.0.2.7';
    return req;
}

test('named game targets must match an approved origin, its DB host and a game schema', () => {
    assert.equal(isApprovedGameServer(config), true);
    assert.equal(isApprovedGameServer({ ...config, webhost: config.webhost + '/', bname: 'game_9998' }), true);
    assert.equal(isApprovedGameServer({
        ...config, server_id: 10025, name: 'S25', webhost: 'http://192.168.10.104:8080', dbip: '192.168.10.104', bname: 'game_10025'
    }), true);
    for (const patch of [
        { dbip: 'localhost' }, { dbip: '192.168.10.68' }, { bname: 'quantum_db' },
        { webhost: 'http://127.0.0.1:1' }, { webhost: 'http://192.168.10.67:9090' },
        { webhost: config.webhost + '/script' }, { webhost: config.webhost + '?q=1' },
        { webhost: 'http://user:pass@192.168.10.67:8080' },
    ]) assert.equal(isApprovedGameServer({ ...config, ...patch }), false);
});

test('server management requires an active superadmin and commits a redacted audit with each change', {
    skip: !process.env.ADMIN_TEST_MYSQL_SOCKET
}, async t => {
    const database = 'server_test_' + randomUUID().replaceAll('-', '');
    const mysqlConfig = { socketPath: process.env.ADMIN_TEST_MYSQL_SOCKET, user: 'root' };
    const admin = await mysql.createConnection(mysqlConfig);
    await admin.query('CREATE DATABASE ??', [database]);
    const pool = mysql.createPool({ ...mysqlConfig, database });
    t.after(async () => {
        await pool.end();
        try { await admin.query('DROP DATABASE ??', [database]); } finally { await admin.end(); }
    });
    const schema = readFileSync(path.join(__dirname, '../quantum_db.sql'), 'utf8');
    for (const name of ['Admins', 'GameServers', 'gm_operation_logs']) {
        const ddl = schema.match(new RegExp('CREATE TABLE (?:IF NOT EXISTS )?`?' + name + '`? \\([\\s\\S]*?;\\r?\\n','i'))?.[0];
        assert.ok(ddl, name);
        await pool.query(ddl.replace(new RegExp(name, 'i'), name));
    }
    await pool.query("INSERT INTO Admins (id,level,name,password,channel_code,is_active) VALUES (1,0,'operator','','A',1),(2,0,'disabled','','B',0),(3,1,'agent','','C',1)");
    t.mock.method(mysql, 'createPool', () => pool);
    const { list, create, update, remove } = load('../server/controller/serverConfig.ts');
    const targets = load('../server/model/gameServers.ts');
    for (const unauthorized of [2,3]) {
        for (const action of [list, create, update, remove]) {
            await assert.rejects(action(event(unauthorized, config, 1)), err => err.statusCode === 403);
        }
    }

    await assert.rejects(create(event(1, { ...config, dbip: '127.0.0.1' })), err => err.statusCode === 400);
    await create(event(1, config));
    const [rendered] = (await list(event(1))).data;
    assert.equal(rendered.name, config.name);
    assert.ok(!Object.hasOwn(rendered,'dbpass') && !Object.hasOwn(rendered,'dbuser'));
    await update(event(1, { name: 'S1-renamed', dbuser: '', dbpass: '' }, rendered.id));
    const updated = await targets.getByIdentifier(config.server_id);
    assert.deepEqual([updated.name, updated.dbuser, updated.dbpass], ['S1-renamed', config.dbuser, config.dbpass]);

    await assert.rejects(create(event(1, { ...config, server_id:3, dbip:'192.168.10.68', webhost:'http://192.168.10.68:8080', copy_from_id:rendered.id, dbuser:'', dbpass:'' })), e=>e.statusCode===400);
    await create(event(1, { ...config, server_id:3, name:'S3', copy_from_id:rendered.id, dbuser:'', dbpass:'' }));
    const copy = await targets.getByServerId(3);
    assert.deepEqual([copy.dbuser,copy.dbpass], [config.dbuser,config.dbpass]);
    await remove(event(1, {},copy.id));

    await pool.execute("INSERT INTO GameServers (server_id,name,webhost,dbip,bname,dbuser,dbpass) VALUES (2,'bad','http://127.0.0.1:1','127.0.0.1','game_2','sample-user','sample-password')");
    assert.deepEqual((await targets.listActive()).map(row => row.id), [rendered.id]);
    assert.deepEqual((await targets.listCdkRedeemable()).map(row => row.id), [rendered.id]);
    await assert.rejects(targets.getByWorldId(2));
    await assert.rejects(targets.getByIdentifier('game_2'));

    await pool.query('RENAME TABLE gm_operation_logs TO unavailable_audit');
    await assert.rejects(update(event(1, { name:'must-rollback' },rendered.id)));
    assert.equal((await targets.getByIdentifier(config.server_id)).name, 'S1-renamed');
    await pool.query('RENAME TABLE unavailable_audit TO gm_operation_logs');
    await remove(event(1, {},rendered.id));
    assert.equal(await targets.getByIdentifier(config.server_id),null);
    const [logs] = await pool.query('SELECT op_type,admin_id,admin_name,request_params,response_result FROM gm_operation_logs ORDER BY id');
    assert.deepEqual(logs.map(l=>l.op_type), ['server_create','server_update','server_create','server_remove','server_remove']);
    assert.ok(logs.every(l=>l.admin_id===1 && l.admin_name==='operator' && l.request_params.client_ip==='192.0.2.7'));
    assert.equal(logs[1].request_params.before.name, 'S1');
    assert.equal(logs[1].response_result.after.name, 'S1-renamed');
    assert.equal(logs[1].response_result.credentials_changed,false);
    assert.ok(!JSON.stringify(logs).includes(config.dbpass) && !JSON.stringify(logs).includes(config.dbuser));
});

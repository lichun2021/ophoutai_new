import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { transform } from 'esbuild';

const require = createRequire(import.meta.url);
const source = await readFile(require.resolve('@quantum/shared/server/utils/directAdminAccess'), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm' });
const { shouldDenyDirectAdminAccess: deny } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

test('direct app ports deny management routes but retain SDK, payment and player endpoints', () => {
  for (const localPort of [3001, 3002, 3003]) {
    const socket = { localPort, localAddress: '192.0.2.10' };
    for (const path of ['/admin/login', '/api/admin/login', '/api/admin/2fa/confirm', '/api/gm/world',
      '/pages/admin', '/data', '/home', '/game-list', '/channel-list', '/promoter-info']) {
      assert.equal(deny(socket, path), true, path);
    }
    for (const path of ['/sdkapi/login/dologin', '/api/payment/cashier-notify', '/user/login', '/api/user/login', '/admin-assets']) {
      assert.equal(deny(socket, path), false, path);
    }
    assert.equal(deny(socket, '/'), localPort !== 3001);
  }
});

test('the proxy loopback connection and in-process requests use the existing authentication checks', () => {
  for (const localAddress of ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
    assert.equal(deny({ localPort: 3003, localAddress }, '/api/admin/login'), false);
  }
  assert.equal(deny(undefined, '/api/admin/login'), false);
  assert.equal(deny({ localAddress: '192.0.2.10', localPort: 9010 }, '/api/admin/login'), false);
});

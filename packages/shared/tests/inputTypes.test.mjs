import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPaymentFields, checkSqlValues, checkTextFields, identifier } from '../server/utils/inputTypes.ts';

test('保留密码、自动登录和原生客户端的文本凭据', () => {
  checkTextFields({ username: 'test', password: '0012' }, 'username', 'password', 't');
  checkTextFields({ t: 'opaque' }, 'username', 'password', 't');
  checkTextFields({ z: 'test', b: 'abc', sid: null }, 'z', 'b');
  for (const value of [{}, [], true, 12]) {
    for (const field of ['username', 'password', 't', 'z', 'b', 'name']) {
      assert.throws(() => checkTextFields({ [field]: value }, field), { statusCode: 400 });
    }
  }
});

test('查单与兑换码保留前导零，支付允许数字和文本，拒绝复杂类型', () => {
  assert.equal(identifier('0012'), '0012');
  assert.equal(identifier(12), '12');
  assert.equal(identifier(null), '');
  checkPaymentFields({ f: 'player', tr: 3, p: '0.01', cashier_payment: 'false', sid: null });
  for (const value of [{}, [], false, Infinity]) {
    assert.throws(() => identifier(value), { statusCode: 400 });
    assert.throws(() => checkPaymentFields({ f: 'player', x: value }), { statusCode: 400 });
  }
});

test('每个 SQL 占位符只绑定一个值，兼容日期、二进制和数值字段', () => {
  checkSqlValues(['a', 1, 0, false, null, new Date(), Buffer.alloc(1)]);
  for (const values of [[{}], [['a']], [NaN], [Infinity], {}]) {
    assert.throws(() => checkSqlValues(values), { statusCode: 400 });
  }
});

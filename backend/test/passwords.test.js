// Unit tests for password hashing (scrypt). Run with: npm test (no database needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../src/passwords');

test('hashes a password with a random salt and verifies it', async () => {
  const first = await hashPassword('Secret-pass-123');
  const second = await hashPassword('Secret-pass-123');
  assert.notEqual(first, second);
  assert.match(first, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.equal(await verifyPassword('Secret-pass-123', first), true);
  assert.equal(await verifyPassword('wrong-password', first), false);
  assert.equal(await verifyPassword('Secret-pass-123', 'garbage'), false);
});

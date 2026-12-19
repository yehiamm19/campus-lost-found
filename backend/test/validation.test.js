// Unit tests for the validation rules. Run with: npm test (no database needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  detectImageType,
  validateNewItem,
  validateStatus,
  validateAccount,
  validateLogin,
  parseId,
  isValidIsoDate,
  isValidPhone,
} = require('../src/validation');

const valid = {
  title: 'Black backpack',
  description: 'Black Adidas backpack with a laptop inside',
  category: 'Bags & Wallets',
  type: 'LOST',
  location: 'Library, 2nd floor',
  contact_phone: '+20 100 123 4567',
  date_reported: '2026-12-01',
};

test('accepts a complete valid item', () => {
  assert.deepEqual(validateNewItem(valid), []);
});

test('rejects missing required fields', () => {
  const errors = validateNewItem({});
  assert.ok(errors.length >= 7);
  assert.ok(errors.includes('Contact phone is required.'));
});

test('validates contact phone numbers', () => {
  assert.equal(isValidPhone('+20 100 123 4567'), true);
  assert.equal(isValidPhone('01001234567'), true);
  assert.equal(isValidPhone('12345'), false);
  assert.equal(isValidPhone('call me maybe'), false);
  assert.equal(validateNewItem({ ...valid, contact_phone: 'abc' }).some((e) => e.includes('Contact phone')), true);
});

test('validates account registration fields and login fields', () => {
  const good = { name: 'Yehia Mohamed', email: 'Yehia@Example.com', student_id: '23101609', password: 'strongpass123' };
  assert.deepEqual(validateAccount(good), []);
  assert.ok(validateAccount({ ...good, email: 'not-an-email' }).length >= 1);
  assert.ok(validateAccount({ ...good, student_id: 'a b' }).length >= 1);
  assert.ok(validateAccount({ ...good, password: 'short' }).length >= 1);
  assert.ok(validateAccount({ ...good, role: 'superuser' }).length >= 1);
  assert.deepEqual(validateLogin({ email: 'a@b.co', password: 'x' }), []);
  assert.ok(validateLogin({ email: '', password: '' }).length >= 2);
});

test('rejects wrong type and category', () => {
  const errors = validateNewItem({ ...valid, type: 'STOLEN', category: 'Cars' });
  assert.equal(errors.length, 2);
});

test('rejects future and impossible dates', () => {
  assert.equal(validateNewItem({ ...valid, date_reported: '2999-01-01' }).length, 1);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(isValidIsoDate('01/12/2026'), false);
});

test('rejects text that is too long', () => {
  assert.equal(validateNewItem({ ...valid, title: 'x'.repeat(101) }).length, 1);
});

test('validates status values', () => {
  assert.deepEqual(validateStatus({ status: 'RETURNED' }), []);
  assert.equal(validateStatus({ status: 'LOST' }).length, 1);
});

test('detects images by content, not by name', () => {
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(detectImageType(Buffer.from('<script>alert(1)</script>')), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
});

test('parses ids safely', () => {
  assert.equal(parseId('12'), 12);
  assert.equal(parseId('0'), null);
  assert.equal(parseId('abc'), null);
  assert.equal(parseId('1;DROP TABLE items'), null);
});

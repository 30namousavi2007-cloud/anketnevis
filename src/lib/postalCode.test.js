// اجرا: npm run test:unit  (node:test؛ بدون نیاز به نصب بسته‌ی اضافه)
import test from 'node:test';
import assert from 'node:assert';
import { validatePostalCode, normalizePostalCode } from './postalCode.js';

test('۱۰ رقم معتبر', () => assert.deepStrictEqual(validatePostalCode('1234567890'), { ok: true, value: '1234567890' }));
test('ارقام فارسی و عربی نرمال می‌شوند', () => {
  assert.strictEqual(validatePostalCode('۱۲۳۴۵۶۷۸۹۰').value, '1234567890');
  assert.strictEqual(validatePostalCode('١٢٣٤٥٦٧٨٩٠').value, '1234567890');
});
test('فاصله و خط‌تیره حذف می‌شود', () => assert.strictEqual(normalizePostalCode('12345-67890 '), '1234567890'));
test('کوتاه و بلند رد می‌شود', () => {
  assert.strictEqual(validatePostalCode('123456789').ok, false);
  assert.strictEqual(validatePostalCode('12345678901').ok, false);
});
test('حروف و غیررشته رد می‌شود', () => {
  assert.strictEqual(validatePostalCode('12345abcde').ok, false);
  assert.strictEqual(validatePostalCode(1234567890).ok, false);
  assert.strictEqual(validatePostalCode('').ok, false);
});

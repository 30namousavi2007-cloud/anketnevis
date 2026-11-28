// تست واحد اعتبارسنجی سمت کاربر کاور (بدون DOM): node --test src/lib/coverImage.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCoverFile, coverSrc, COVER_MAX_BYTES } from './coverImage.js';

const f = (name, type, size = 1000) => ({ name, type, size });

test('JPEG، PNG و WebP معتبر پذیرفته می‌شود', () => {
  assert.equal(validateCoverFile(f('a.jpg', 'image/jpeg')), null);
  assert.equal(validateCoverFile(f('a.JPEG', 'image/jpeg')), null);
  assert.equal(validateCoverFile(f('a.png', 'image/png')), null);
  assert.equal(validateCoverFile(f('a.webp', 'image/webp')), null);
});
test('SVG، GIF، PDF و نوع/پسوند ناسازگار رد می‌شود (پیام فارسی)', () => {
  assert.match(validateCoverFile(f('a.svg', 'image/svg+xml')), /SVG/);
  assert.match(validateCoverFile(f('a.svg', 'image/png')), /SVG/);
  assert.match(validateCoverFile(f('a.gif', 'image/gif')), /پشتیبانی/);
  assert.match(validateCoverFile(f('a.pdf', 'application/pdf')), /پشتیبانی/);
  assert.match(validateCoverFile(f('a.exe', 'image/png')), /پشتیبانی/);
});
test('حجم: دقیقاً ۵ مگابایت مجاز، یک بایت بیشتر رد؛ فایل خالی رد', () => {
  assert.equal(validateCoverFile(f('a.png', 'image/png', COVER_MAX_BYTES)), null);
  assert.match(validateCoverFile(f('a.png', 'image/png', COVER_MAX_BYTES + 1)), /۵ مگابایت/);
  assert.match(validateCoverFile(f('a.png', 'image/png', 0)), /خالی/);
  assert.ok(validateCoverFile(null));
});
test('coverSrc: بدون coverUrl مقدار null؛ با coverUrl آدرس کامل', () => {
  assert.equal(coverSrc({ coverUrl: null }, 'https://api.x'), null);
  assert.equal(coverSrc(undefined, 'https://api.x'), null);
  assert.equal(coverSrc({ coverUrl: '/media/covers/1?v=a' }, 'https://api.x'), 'https://api.x/media/covers/1?v=a');
});

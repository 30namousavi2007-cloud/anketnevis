// فاز ۵: اعتبارسنجی محتوای واقعی تصویر کاور (تست واحد خالص؛ بدون وابستگی npm).
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateImage, MAX_BYTES } = require('../utils/imageValidator');
const { makePng, makeJpeg, makeWebp, SVG } = require('./helpers/images');

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test('JPEG، PNG و WebP معتبر پذیرفته می‌شوند و ابعاد از محتوا خوانده می‌شود', () => {
  assert.deepEqual([validateImage(makeJpeg(300, 200)).kind, validateImage(makeJpeg(300, 200)).width], ['jpeg', 300]);
  const png = validateImage(makePng(150, 220)); assert.equal(png.ext, 'png'); assert.equal(png.height, 220);
  const webp = validateImage(makeWebp(400, 500)); assert.equal(webp.mime, 'image/webp'); assert.equal(webp.width, 400);
});

test('SVG و هر نشانه‌گذاری (XML/HTML) رد می‌شود', () => {
  assert.equal(code(() => validateImage(SVG)), 'SVG');
  assert.equal(code(() => validateImage(Buffer.from('  \n<?xml version="1.0"?><svg/>'))), 'SVG');
  assert.equal(code(() => validateImage(Buffer.from('<html><script>x</script></html>'))), 'SVG');
});

test('فایل غیرتصویری (متن، PDF، GIF) رد می‌شود', () => {
  assert.equal(code(() => validateImage(Buffer.from('hello world, not an image'))), 'UNSUPPORTED');
  assert.equal(code(() => validateImage(Buffer.from('%PDF-1.4 ....'))), 'UNSUPPORTED');
  assert.equal(code(() => validateImage(Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'))), 'UNSUPPORTED');
});

test('خالی و بیش از ۵ مگابایت رد می‌شود', () => {
  assert.equal(code(() => validateImage(Buffer.alloc(0))), 'EMPTY');
  const big = Buffer.concat([makePng(), Buffer.alloc(MAX_BYTES)]);
  assert.equal(code(() => validateImage(big)), 'TOO_LARGE');
});

test('فایل کوتاه‌شده یا خراب رد می‌شود (JPEG/PNG/WebP)', () => {
  for (const img of [makeJpeg(), makePng(), makeWebp()]) {
    assert.equal(code(() => validateImage(img.subarray(0, img.length - 5))), 'CORRUPT');
    assert.equal(code(() => validateImage(img.subarray(0, 12))), 'CORRUPT');
  }
});

test('PNG: CRC خراب، داده‌ی اضافه بعد از IEND و IHDR نامعتبر رد می‌شود', () => {
  const png = makePng(); const bad = Buffer.from(png); bad[20] ^= 0xff; // وسط IHDR
  assert.equal(code(() => validateImage(bad)), 'CORRUPT');
  assert.equal(code(() => validateImage(Buffer.concat([png, Buffer.from('<script>')]))), 'CORRUPT');
});

test('MIME جعلی: محتوای HTML/SVG با هر ادعایی (مثلاً image/png) بر اساس بایت‌ها رد می‌شود', () => {
  // اعتبارسنج فقط بایت می‌بیند؛ نام و MIME اصلاً ورودی‌اش نیستند
  assert.equal(code(() => validateImage(SVG)), 'SVG');
  assert.ok(['SVG', 'UNSUPPORTED'].includes(code(() => validateImage(Buffer.concat([Buffer.from('GIF89a'), SVG])))));
});

test('JPEG با داده‌ی پشت EOI یا بدون SOF رد می‌شود', () => {
  const j = makeJpeg();
  assert.equal(code(() => validateImage(Buffer.concat([j, Buffer.from('<?php ?>')]))), 'CORRUPT');
  assert.equal(code(() => validateImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))), 'CORRUPT');
});

test('ابعاد خیلی کوچک یا خیلی بزرگ رد می‌شود (ابعاد از محتوا، نه از کلاینت)', () => {
  assert.equal(code(() => validateImage(makePng(20, 20))), 'DIMENSIONS');
  assert.equal(code(() => validateImage(makeJpeg(9000, 100))), 'DIMENSIONS');
  assert.equal(code(() => validateImage(makeWebp(8000, 8000))), 'DIMENSIONS'); // ۶۴ مگاپیکسل
});

test('WebP متحرک (VP8X با بیت انیمیشن) رد می‌شود', () => {
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x02; vp8x.writeUIntLE(199, 4, 3); vp8x.writeUIntLE(199, 7, 3);
  const c = Buffer.alloc(8); c.write('VP8X', 0, 'latin1'); c.writeUInt32LE(10, 4);
  const inner = Buffer.concat([Buffer.from('WEBP'), c, vp8x]);
  const head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(inner.length, 4);
  assert.equal(code(() => validateImage(Buffer.concat([head, inner]))), 'ANIMATED');
});

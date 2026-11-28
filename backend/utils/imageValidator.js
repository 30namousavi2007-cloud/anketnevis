// اعتبارسنجی «محتوای واقعی» تصویر کاور (بدون وابستگی جدید).
// فقط JPEG، PNG و WebP (ثابت، نه انیمیشن) پذیرفته می‌شود. نام فایل، MIME و ابعاد ادعاشده‌ی کاربر هیچ نقشی ندارند:
// نوع، ابعاد و سالم‌بودن ساختار از خودِ بایت‌ها خوانده می‌شود.
//
// نکته‌ی صادقانه: این بررسی «ساختاری» است (امضا، هدر، ابعاد، طول/CRC بخش‌ها، انتهای فایل)، نه رمزگشایی کامل پیکسل‌ها،
// و تصویر دوباره رمزگذاری (re-encode) نمی‌شود. فایل‌های کوتاه‌شده/ناقص/ساختگی رد می‌شوند، ولی داده‌ی فشرده‌ی خراب در
// میانه‌ی یک فایل با ساختار درست ممکن است رد نشود. پیامد این مورد با هدرهای پاسخ (nosniff + CSP sandbox + Content-Type ثابت) محدود شده است.

const MAX_BYTES = 5 * 1024 * 1024; // ۵ مگابایت
const MIN_SIDE = 100;
const MAX_SIDE = 8000;
const MAX_PIXELS = 40 * 1000 * 1000;

const TYPES = {
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
};

class ImageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ImageError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new ImageError(code, message); };

const MSG = {
  EMPTY: 'فایل خالی است.',
  TOO_LARGE: 'حجم تصویر بیشتر از ۵ مگابایت است.',
  SVG: 'فرمت SVG مجاز نیست. تصویر JPEG، PNG یا WebP انتخاب کنید.',
  UNSUPPORTED: 'فرمت تصویر پشتیبانی نمی‌شود. فقط JPEG، PNG و WebP مجاز است.',
  CORRUPT: 'فایل تصویر معتبر یا کامل نیست.',
  DIMENSIONS: `ابعاد تصویر باید حداقل ${MIN_SIDE}×${MIN_SIDE} و حداکثر ${MAX_SIDE}×${MAX_SIDE} پیکسل باشد.`,
  ANIMATED: 'تصویر متحرک مجاز نیست.',
};

const corrupt = () => fail('CORRUPT', MSG.CORRUPT);

function checkDimensions(width, height) {
  if (!(width >= MIN_SIDE && height >= MIN_SIDE && width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS)) {
    fail('DIMENSIONS', MSG.DIMENSIONS);
  }
}

// ---------------------------------------------------------------- تشخیص نوع
function looksLikeSvgOrMarkup(buf) {
  // BOM و فاصله‌ی ابتدایی را رد می‌کنیم؛ هر چیزی که شبیه XML/HTML/SVG باشد صریحاً رد می‌شود
  const head = buf.toString('latin1', 0, Math.min(buf.length, 2048)).replace(/^\uFEFF|^\xEF\xBB\xBF/, '').trimStart().toLowerCase();
  return head.startsWith('<') || /<svg[\s>]/.test(head) || head.startsWith('<?xml');
}

function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.compare(PNG_SIG, 0, 8, 0, 8) === 0) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// ---------------------------------------------------------------- JPEG
function parseJpeg(buf) {
  // انتهای فایل باید EOI (FFD9) باشد (صفرهای انتهایی نادیده گرفته می‌شود)
  let end = buf.length;
  while (end > 2 && buf[end - 1] === 0x00) end -= 1;
  if (!(buf[end - 2] === 0xff && buf[end - 1] === 0xd9)) corrupt();

  let pos = 2;
  let dims = null;
  while (pos < end) {
    if (buf[pos] !== 0xff) corrupt();
    while (pos < end && buf[pos] === 0xff) pos += 1; // بایت‌های پُرکننده‌ی FF
    const marker = buf[pos];
    pos += 1;
    if (marker === undefined) corrupt();
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // بدون طول
    if (marker === 0xd9) break; // EOI
    if (pos + 2 > end) corrupt();
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > end) corrupt();
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) { // baseline / extended / progressive
      if (len < 8) corrupt();
      const precision = buf[pos + 2];
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      const components = buf[pos + 7];
      if (precision !== 8 || (components !== 1 && components !== 3)) fail('UNSUPPORTED', MSG.UNSUPPORTED);
      dims = { width, height };
    } else if (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      fail('UNSUPPORTED', MSG.UNSUPPORTED); // lossless / arithmetic / hierarchical
    }
    if (marker === 0xda) { // شروع داده‌ی فشرده: باید قبلاً SOF دیده باشیم
      if (!dims) corrupt();
      return dims;
    }
    pos += len;
  }
  corrupt(); // به SOS نرسیدیم
}

// ---------------------------------------------------------------- PNG
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let CRC_TABLE = null;
function crc32(buf, start, end) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

function parsePng(buf) {
  let pos = 8;
  let dims = null;
  let sawIdat = false;
  let first = true;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    if (len > buf.length || pos + 12 + len > buf.length) corrupt();
    const crcStored = buf.readUInt32BE(pos + 8 + len);
    if (crc32(buf, pos + 4, pos + 8 + len) !== crcStored) corrupt();
    if (first) {
      if (type !== 'IHDR' || len !== 13) corrupt();
      const width = buf.readUInt32BE(pos + 8);
      const height = buf.readUInt32BE(pos + 12);
      const depth = buf[pos + 16];
      const colorType = buf[pos + 17];
      if (!PNG_DEPTHS[colorType] || !PNG_DEPTHS[colorType].includes(depth)) corrupt();
      if (buf[pos + 18] !== 0 || buf[pos + 19] !== 0 || buf[pos + 20] > 1) corrupt();
      dims = { width, height };
      first = false;
    } else if (type === 'IDAT') {
      sawIdat = true;
    } else if (type === 'IEND') {
      if (len !== 0 || !sawIdat) corrupt();
      if (pos + 12 !== buf.length) corrupt(); // داده‌ی اضافه بعد از IEND (مثلاً فایل چندگانه/polyglot)
      return dims;
    }
    pos += 12 + len;
  }
  corrupt(); // IEND پیدا نشد (فایل کوتاه‌شده)
}

// ---------------------------------------------------------------- WebP
function parseWebp(buf) {
  if (buf.length < 20) corrupt();
  const riffSize = buf.readUInt32LE(4);
  if (riffSize + 8 !== buf.length) corrupt(); // کوتاه‌شده یا دارای داده‌ی اضافه
  const chunk = buf.toString('latin1', 12, 16);
  const size = buf.readUInt32LE(16);
  const body = 20;
  if (body + size > buf.length) corrupt();

  if (chunk === 'VP8 ') { // lossy
    if (size < 10) corrupt();
    if (buf[body + 3] !== 0x9d || buf[body + 4] !== 0x01 || buf[body + 5] !== 0x2a) corrupt();
    return { width: buf.readUInt16LE(body + 6) & 0x3fff, height: buf.readUInt16LE(body + 8) & 0x3fff };
  }
  if (chunk === 'VP8L') { // lossless
    if (size < 5 || buf[body] !== 0x2f) corrupt();
    const bits = buf.readUInt32LE(body + 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') { // extended
    if (size < 10) corrupt();
    if (buf[body] & 0x02) fail('ANIMATED', MSG.ANIMATED); // بیت انیمیشن
    const width = (buf[body + 4] | (buf[body + 5] << 8) | (buf[body + 6] << 16)) + 1;
    const height = (buf[body + 7] | (buf[body + 8] << 8) | (buf[body + 9] << 16)) + 1;
    // باید دست‌کم یک بخش تصویر (VP8/VP8L) بعد از VP8X باشد و همه‌ی بخش‌ها داخل فایل جا شوند
    let pos = body + size + (size & 1);
    let image = false;
    while (pos + 8 <= buf.length) {
      const t = buf.toString('latin1', pos, pos + 4);
      const s = buf.readUInt32LE(pos + 4);
      if (pos + 8 + s > buf.length) corrupt();
      if (t === 'ANIM' || t === 'ANMF') fail('ANIMATED', MSG.ANIMATED);
      if (t === 'VP8 ' || t === 'VP8L') image = true;
      pos += 8 + s + (s & 1);
    }
    if (!image) corrupt();
    return { width, height };
  }
  fail('UNSUPPORTED', MSG.UNSUPPORTED);
}

// ---------------------------------------------------------------- ورودی اصلی
// validateImage(buffer) → { kind, ext, mime, width, height, size } یا ImageError با code:
// EMPTY | TOO_LARGE | SVG | UNSUPPORTED | CORRUPT | DIMENSIONS | ANIMATED
function validateImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) fail('EMPTY', MSG.EMPTY);
  if (buffer.length > MAX_BYTES) fail('TOO_LARGE', MSG.TOO_LARGE);

  const kind = sniff(buffer);
  if (!kind) {
    if (looksLikeSvgOrMarkup(buffer)) fail('SVG', MSG.SVG);
    fail('UNSUPPORTED', MSG.UNSUPPORTED);
  }
  let dims;
  try {
    dims = kind === 'jpeg' ? parseJpeg(buffer) : kind === 'png' ? parsePng(buffer) : parseWebp(buffer);
  } catch (err) {
    if (err instanceof ImageError) throw err;
    corrupt(); // هر خطای خواندن بایت (RangeError و ...) = فایل ناقص
  }
  checkDimensions(dims.width, dims.height);
  return { kind, ...TYPES[kind], width: dims.width, height: dims.height, size: buffer.length };
}

module.exports = { validateImage, ImageError, MAX_BYTES, MIN_SIDE, MAX_SIDE, MAX_PIXELS, TYPES };

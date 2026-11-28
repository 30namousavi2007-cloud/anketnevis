const crypto = require('crypto');
const pool = require('../db/pool');
const { toEnglishDigits } = require('./postalCode');

// کد رهگیری آنکت‌نویس: «AN-» + ۱۰ نویسه‌ی تصادفی (بدون حروف/ارقام گیج‌کننده مثل 0/O و 1/I/L).
// با crypto.randomInt ساخته می‌شود (CSPRNG)، نه با شماره‌ی ترتیبی سفارش. ≈ 31^10 حالت.
// این کد غیر از «شماره‌ی رهگیری پستی» است که ادمین بعد از ارسال وارد می‌کند.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = /^AN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;

function generateTrackingCode() {
  let s = '';
  for (let i = 0; i < 10; i += 1) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `AN-${s}`;
}

// ورودی کاربر را یکدست می‌کند (ارقام فارسی، حروف کوچک، فاصله) و فقط قالب درست را برمی‌گرداند؛ وگرنه null
function normalizeTrackingCode(raw) {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const v = toEnglishDigits(raw).replace(/[\s\u200c\u200d\u200e\u200f]/g, '').toUpperCase();
  const withDash = /^AN[^-]/.test(v) ? `AN-${v.slice(2)}` : v;
  return CODE_RE.test(withDash) ? withDash : null;
}

// برای سفارشی که کد ندارد (سفارش قدیمی یا خطای موقت) کد می‌سازد. برخورد یکتایی (23505) با کد جدید دوباره تلاش می‌شود.
// اگر ستون هنوز در دیتابیس نباشد (migration اجرا نشده) خطا بالا می‌رود؛ فراخوان‌ها باید آن را مدیریت کنند.
async function ensureTrackingCode(orderId, db = pool) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateTrackingCode();
    try {
      const r = await db.query(
        'UPDATE orders SET tracking_code = $1 WHERE id = $2 AND tracking_code IS NULL RETURNING tracking_code',
        [code, orderId]
      );
      if (r.rows[0]) return r.rows[0].tracking_code;
      const cur = await db.query('SELECT tracking_code FROM orders WHERE id = $1', [orderId]);
      return cur.rows[0] ? cur.rows[0].tracking_code : null;
    } catch (err) {
      if (err && err.code === '23505') continue; // برخورد: کد دیگری بساز
      throw err;
    }
  }
  throw new Error('ساخت کد رهگیری یکتا ممکن نشد.');
}

module.exports = { generateTrackingCode, normalizeTrackingCode, ensureTrackingCode, CODE_RE };

// لینک امضاشده و کوتاه‌عمر برای پخش فایل‌ها.
// به‌جای گذاشتن توکن ورود در آدرس، سرور بعد از بررسی دسترسی یک لینک مخصوص همان فایل «و همان کاربر» می‌سازد.
//  - شناسه‌ی کاربر (uid) جزو داده‌ی امضاشده است؛ تغییر آن امضا را باطل می‌کند.
//  - هنگام پخش، دسترسی همان کاربر دوباره بررسی می‌شود (مسدودشدن یا از دست رفتن خرید فوراً اثر می‌کند).
//  - عمر پیش‌فرض ۳۰ دقیقه است (قابل تنظیم با FILE_URL_TTL_SECONDS، بین ۶۰ ثانیه تا ۲ ساعت).
const crypto = require('crypto');

const DEFAULT_TTL_SECONDS = 30 * 60;
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 2 * 60 * 60;

function defaultTtl() {
  const n = Number(process.env.FILE_URL_TTL_SECONDS);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TTL_SECONDS;
  return Math.min(Math.max(Math.floor(n), MIN_TTL_SECONDS), MAX_TTL_SECONDS);
}

function key() {
  // نسخه‌ی v2: لینک‌های قدیمیِ بدون کاربر (v1) دیگر معتبر نیستند
  return crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('file-url-v2').digest();
}

function signature(itemId, kind, userId, exp) {
  return crypto.createHmac('sha256', key()).update(`${itemId}:${kind}:${userId}:${exp}`).digest('base64url');
}

// createSignedPath(itemId, kind, { userId, ttlSeconds })
function createSignedPath(itemId, kind, { userId, ttlSeconds } = {}) {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error('لینک فایل باید به یک کاربر مشخص وابسته باشد.');
  const ttl = ttlSeconds === undefined ? defaultTtl() : ttlSeconds;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  return `/api/items/${itemId}/stream/${kind}?exp=${exp}&uid=${userId}&sig=${signature(itemId, kind, userId, exp)}`;
}

// اگر امضا معتبر باشد شناسه‌ی کاربرِ لینک (عدد) را برمی‌گرداند، وگرنه null
function verifySigned(itemId, kind, exp, uid, sig) {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return null;
  if (typeof uid !== 'string' || !/^\d{1,9}$/.test(uid) || typeof sig !== 'string') return null;
  const userId = Number(uid);
  if (userId <= 0) return null;
  const expected = Buffer.from(signature(itemId, kind, userId, expNum));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return userId;
}

module.exports = { createSignedPath, verifySigned, defaultTtl, DEFAULT_TTL_SECONDS };

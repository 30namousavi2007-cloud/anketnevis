// ذخیره‌ی تصویر کاور اثر. مثل بقیه‌ی فایل‌های سایت (utils/storage.js) از Supabase Storage با کلید service-role
// «فقط در بک‌اند» استفاده می‌کند؛ ولی در یک bucket جدا و «خصوصی» (پیش‌فرض: publication-covers) تا با فایل‌های PDF/صوتی کتاب‌ها قاطی نشود.
// bucket عمومی نمی‌شود: تصویر از مسیر عمومی بک‌اند (GET /media/covers/:id) پخش می‌شود تا
//   ۱) مسیر ذخیره‌سازی هرگز به مرورگر نرسد، ۲) حذف/جایگزینی کاور فوراً اثر کند، ۳) هیچ policy ای روی Storage لازم نباشد.
// بدون SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY: حالت local (پوشه‌ی covers داخل UPLOAD_DIR؛ فقط با دیسک دائمی مناسب است).
//
// مسیر شیء همیشه از ساختار items/<شناسه‌ی عددی اثر>/<۳۲ نویسه‌ی hex تصادفی>.<jpg|png|webp> است.
// هر مسیری که با این الگو نخواند (چه از دیتابیس، چه از هر جای دیگر) قبل از هر عملیات Storage رد می‌شود.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PATH_RE = /^items\/(\d{1,9})\/[a-f0-9]{32}\.(jpg|png|webp)$/;
const MIME_BY_EXT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// همان قاعده‌ی middleware/upload.js (بدون require کردن آن تا multer لازم نشود)؛ در لحظه‌ی استفاده خوانده می‌شود
function uploadDir() {
  return process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(__dirname, '..', 'uploads');
}

function config() {
  return {
    url: String(process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    bucket: process.env.SUPABASE_COVERS_BUCKET || 'publication-covers',
  };
}

function useSupabase() {
  const c = config();
  return Boolean(c.url && c.key);
}

const authHeaders = (extra = {}) => ({ apikey: config().key, Authorization: `Bearer ${config().key}`, ...extra });

function isValidPath(p, itemId) {
  if (typeof p !== 'string' || p.length > 80) return false;
  const m = PATH_RE.exec(p);
  if (!m) return false;
  return itemId === undefined || m[1] === String(itemId);
}

// نام یکتا و غیرقابل‌حدس؛ هیچ بخشی از نام فایل کاربر استفاده نمی‌شود (پسوند از «نوع واقعی» تصویر می‌آید)
function newObjectPath(itemId, ext) {
  if (!/^\d{1,9}$/.test(String(itemId)) || !MIME_BY_EXT[ext]) throw new Error('پارامتر مسیر کاور نامعتبر است.');
  return `items/${itemId}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
}

function mimeForPath(p) {
  const m = PATH_RE.exec(p || '');
  return m ? MIME_BY_EXT[m[2]] : null;
}

function objectUrl(p, prefix = '') {
  const c = config();
  return `${c.url}/storage/v1/object/${prefix}${encodeURIComponent(c.bucket)}/${p.split('/').map(encodeURIComponent).join('/')}`;
}

function localPath(p) {
  const full = path.resolve(uploadDir(), 'covers', p);
  const root = path.resolve(uploadDir(), 'covers') + path.sep;
  if (!full.startsWith(root)) throw new Error('مسیر کاور نامعتبر است.'); // دفاع اضافه در برابر path traversal
  return full;
}

async function errorText(res) {
  try { return (await res.text()).slice(0, 120); } catch (_) { return ''; }
}

// آپلود (هرگز overwrite نمی‌کند: x-upsert=false). در خطا throw می‌کند.
async function put(p, buffer, mime) {
  if (!isValidPath(p)) throw new Error('مسیر کاور نامعتبر است.');
  if (!useSupabase()) {
    const full = localPath(p);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, buffer, { flag: 'wx' }); // wx: اگر وجود داشت خطا
    return;
  }
  const res = await fetch(objectUrl(p), {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': mime, 'x-upsert': 'false', 'Cache-Control': 'max-age=31536000' }),
    body: buffer,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`آپلود کاور در Storage ناموفق بود (${res.status}): ${await errorText(res)}`);
}

// حذف. true = شیء دیگر وجود ندارد (حذف شد یا از قبل نبود)، false = شکست خورد (برای پاکسازی بعدی). هرگز throw نمی‌کند.
async function remove(p) {
  if (!p) return true;
  if (!isValidPath(p)) { console.warn('حذف کاور رد شد: مسیر نامعتبر.'); return false; }
  try {
    if (!useSupabase()) {
      await fs.promises.unlink(localPath(p)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
      return true;
    }
    const res = await fetch(objectUrl(p), { method: 'DELETE', headers: authHeaders(), signal: AbortSignal.timeout(20000) });
    if (res.ok || res.status === 404) return true;
    console.warn(`هشدار: حذف کاور از Storage ناموفق بود (${res.status}).`);
    return false;
  } catch (err) {
    console.warn('هشدار: حذف کاور از Storage ناموفق بود:', err.code || err.name || 'خطا');
    return false;
  }
}

// خواندن شیء: { status: 200, buffer } | { status: 404 } ؛ در خطای ذخیره‌گاه throw می‌کند
async function read(p) {
  if (!isValidPath(p)) return { status: 404 };
  if (!useSupabase()) {
    try { return { status: 200, buffer: await fs.promises.readFile(localPath(p)) }; } catch (err) {
      if (err.code === 'ENOENT') return { status: 404 };
      throw err;
    }
  }
  const res = await fetch(objectUrl(p, 'authenticated/'), { headers: authHeaders(), signal: AbortSignal.timeout(20000) });
  if (res.status === 404 || res.status === 400) return { status: 404 };
  if (!res.ok) throw new Error(`خواندن کاور از Storage ناموفق بود (${res.status})`);
  return { status: 200, buffer: Buffer.from(await res.arrayBuffer()) };
}

module.exports = { PATH_RE, isValidPath, newObjectPath, mimeForPath, put, remove, read, useSupabase, config };

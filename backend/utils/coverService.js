// منطق جایگزینی/حذف کاور. ترتیب عمداً این است:
//   جایگزینی: اعتبارسنجی → آپلود فایل جدید (مسیر یکتا) → UPDATE شرطی دیتابیس → فقط بعد از موفقیت: حذف فایل قدیمی.
//   اگر UPDATE شکست بخورد (یا هم‌زمانی رخ داده باشد) فایل تازه‌آپلودشده پاک می‌شود و کاور قبلی دست‌نخورده می‌ماند.
//   حذف: اول مرجع در دیتابیس null می‌شود، بعد فایل پاک می‌شود. اگر حذف فایل شکست بخورد، مسیرش در cover_cleanup_queue می‌ماند.
// هم‌زمانی: UPDATE فقط وقتی اعمال می‌شود که cover_image_path هنوز همان مقداری باشد که هنگام خواندن دیدیم (compare-and-swap)؛
// دو درخواست هم‌زمان یکدیگر را بی‌صدا overwrite نمی‌کنند: برنده یکی است و دیگری COVER_CONFLICT (۴۰۹) می‌گیرد.
const { validateImage } = require('./imageValidator');
const coverStorage = require('./coverStorage');

class CoverError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'CoverError';
    this.status = status;
    this.code = code;
  }
}

// ثبت مسیرِ فایلی که حذفش نشد (مسیر شیء راز نیست؛ هیچ توکن یا URL امضاشده‌ای ذخیره/لاگ نمی‌شود)
async function enqueueCleanup(pool, storagePath, reason) {
  try {
    await pool.query('INSERT INTO cover_cleanup_queue (storage_path, reason) VALUES ($1, $2)', [storagePath, reason]);
  } catch (err) {
    console.warn(`هشدار: مسیر کاور برای پاکسازی بعدی ثبت نشد (${storagePath}):`, err.code || err.name || 'خطا');
  }
}

async function discardObject(pool, storagePath, reason) {
  const ok = await coverStorage.remove(storagePath);
  if (!ok) await enqueueCleanup(pool, storagePath, reason);
  return ok;
}

// item: ردیف فعلی items (با cover_image_path). مالکیت باید «قبل از فراخوانی» بررسی شده باشد.
async function replaceCover(pool, item, buffer) {
  let info;
  try {
    info = validateImage(buffer);
  } catch (err) {
    throw new CoverError(400, `IMAGE_${err.code || 'INVALID'}`, err.message);
  }

  const oldPath = item.cover_image_path || null;
  const newPath = coverStorage.newObjectPath(item.id, info.ext);

  try {
    await coverStorage.put(newPath, buffer, info.mime);
  } catch (err) {
    console.error('خطا در آپلود کاور:', String(err.message).slice(0, 160));
    // ممکن است آپلود نیمه‌کاره مانده باشد؛ تلاش برای حذف (اگر وجود نداشته باشد مشکلی نیست)
    await discardObject(pool, newPath, 'upload-failed');
    throw new CoverError(502, 'STORAGE_UPLOAD_FAILED', 'ذخیره‌ی تصویر ناموفق بود. دوباره تلاش کنید.');
  }

  let result;
  try {
    result = await pool.query(
      `UPDATE items SET cover_image_path = $1, cover_updated_at = now()
        WHERE id = $2 AND cover_image_path IS NOT DISTINCT FROM $3
        RETURNING *`,
      [newPath, item.id, oldPath]
    );
  } catch (err) {
    console.error('خطا در ثبت کاور در دیتابیس:', err.code || err.name || 'خطا');
    await discardObject(pool, newPath, 'db-update-failed');
    throw new CoverError(500, 'DB_UPDATE_FAILED', 'ثبت تصویر ناموفق بود. کاور قبلی حفظ شد؛ دوباره تلاش کنید.');
  }
  if (!result.rows[0]) {
    // کاور هم‌زمان توسط درخواست دیگری عوض شد (یا اثر حذف شد)
    await discardObject(pool, newPath, 'concurrent-change');
    throw new CoverError(409, 'COVER_CONFLICT', 'هم‌زمان تصویر دیگری ثبت شد. صفحه را تازه کنید و دوباره تلاش کنید.');
  }

  if (oldPath) await discardObject(pool, oldPath, 'replaced');
  return result.rows[0];
}

async function removeCover(pool, item) {
  const oldPath = item.cover_image_path || null;
  if (!oldPath) return { row: item, removed: false };

  let result;
  try {
    result = await pool.query(
      `UPDATE items SET cover_image_path = NULL, cover_updated_at = now()
        WHERE id = $1 AND cover_image_path IS NOT DISTINCT FROM $2
        RETURNING *`,
      [item.id, oldPath]
    );
  } catch (err) {
    console.error('خطا در حذف کاور از دیتابیس:', err.code || err.name || 'خطا');
    throw new CoverError(500, 'DB_UPDATE_FAILED', 'حذف تصویر ناموفق بود. دوباره تلاش کنید.');
  }
  if (!result.rows[0]) throw new CoverError(409, 'COVER_CONFLICT', 'وضعیت تصویر هم‌زمان تغییر کرد. صفحه را تازه کنید.');

  await discardObject(pool, oldPath, 'removed');
  return { row: result.rows[0], removed: true };
}

module.exports = { replaceCover, removeCover, enqueueCleanup, discardObject, CoverError };

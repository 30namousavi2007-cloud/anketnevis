// دریافت تصویر کاور در حافظه (حداکثر ۵ مگابایت، فقط یک فایل با نام فیلد «cover»). روی دیسک چیزی نوشته نمی‌شود.
// فیلتر MIME فقط برای پیام زودهنگام است؛ بررسی اصلی «محتوای واقعی» در utils/imageValidator.js انجام می‌شود.
const multer = require('multer');
const { MAX_BYTES } = require('../utils/imageValidator');

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 2 },
  fileFilter(req, file, cb) {
    if (file.fieldname !== 'cover') return cb(Object.assign(new Error('unexpected'), { code: 'LIMIT_UNEXPECTED_FILE' }));
    if (!ALLOWED_MIME.includes(String(file.mimetype).toLowerCase())) {
      return cb(Object.assign(new Error('mime'), { code: 'COVER_BAD_MIME' }));
    }
    cb(null, true);
  },
}).single('cover');

// پیام فارسی و کد HTTP مناسب برای خطاهای multer
function uploadErrorResponse(err) {
  if (err.code === 'LIMIT_FILE_SIZE') return { status: 413, error: 'حجم تصویر بیشتر از ۵ مگابایت است.' };
  if (err.code === 'COVER_BAD_MIME') return { status: 400, error: 'فرمت تصویر پشتیبانی نمی‌شود. فقط JPEG، PNG و WebP مجاز است.' };
  return { status: 400, error: 'درخواست آپلود نامعتبر است.' };
}

module.exports = { coverUpload, uploadErrorResponse, ALLOWED_MIME };

// فاز ۵: اعتبارسنجی سمت کاربر برای تصویر کاور (فقط برای پیام زودهنگام؛ اعتبارسنجی اصلی در بک‌اند است).
export const COVER_MAX_BYTES = 5 * 1024 * 1024;
export const COVER_ACCEPT = 'image/jpeg,image/png,image/webp';
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_EXT = /\.(jpe?g|png|webp)$/i;

// null = معتبر؛ در غیر این صورت پیام فارسی
export function validateCoverFile(file) {
  if (!file) return 'تصویری انتخاب نشده است.';
  if (/\.svg$/i.test(file.name || '') || file.type === 'image/svg+xml') return 'فرمت SVG مجاز نیست. تصویر JPEG، PNG یا WebP انتخاب کنید.';
  if (!ALLOWED_TYPES.includes(file.type) || !ALLOWED_EXT.test(file.name || '')) return 'فرمت تصویر پشتیبانی نمی‌شود. فقط JPEG، PNG و WebP مجاز است.';
  if (file.size === 0) return 'فایل خالی است.';
  if (file.size > COVER_MAX_BYTES) return 'حجم تصویر بیشتر از ۵ مگابایت است.';
  return null;
}

// آدرس کامل نمایش کاور از فیلد coverUrl بک‌اند
export function coverSrc(item, filesBase) {
  return item && item.coverUrl ? `${filesBase}${item.coverUrl}` : null;
}

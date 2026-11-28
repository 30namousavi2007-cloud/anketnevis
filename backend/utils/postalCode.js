// کد پستی ایران: دقیقاً ۱۰ رقم.
// توجه: این فقط بررسی «قالب» است و تأیید رسمی آدرس در پایگاه داده‌ی شرکت ملی پست نیست.
// تا زمانی که سرویس واقعی استعلام کد پستی وصل نشده، هیچ‌جا نباید ادعای «آدرس تأییدشده» شود.

const PERSIAN_ZERO = 0x06f0; // ۰
const ARABIC_ZERO = 0x0660; // ٠

// ارقام فارسی و عربی را به انگلیسی تبدیل می‌کند
function toEnglishDigits(value) {
  return String(value).replace(/[\u06f0-\u06f9\u0660-\u0669]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= PERSIAN_ZERO + 0 && code <= PERSIAN_ZERO + 9 ? code - PERSIAN_ZERO : code - ARABIC_ZERO);
  });
}

// فاصله، نیم‌فاصله، علامت‌های جهت و خط‌تیره حذف می‌شوند تا ورودی یکدست شود
function normalizePostalCode(value) {
  return toEnglishDigits(value).replace(/[\s\u200c\u200d\u200e\u200f\u00a0\-\u2010-\u2015\u2212]/g, '');
}

// → { ok: true, value: '1234567890' } یا { ok: false, error: 'پیام فارسی' }
function validatePostalCode(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, error: 'کد پستی را وارد کنید.' };
  }
  const value = normalizePostalCode(raw);
  if (/[^0-9]/.test(value)) {
    return { ok: false, error: 'کد پستی فقط باید شامل رقم باشد.' };
  }
  if (value.length !== 10) {
    return { ok: false, error: 'کد پستی باید دقیقاً ۱۰ رقم باشد.' };
  }
  return { ok: true, value };
}

module.exports = { toEnglishDigits, normalizePostalCode, validatePostalCode };

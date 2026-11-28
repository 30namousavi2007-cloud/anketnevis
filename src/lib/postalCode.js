// کد پستی ایران: دقیقاً ۱۰ رقم. منطق همسان با backend/utils/postalCode.js
// فقط بررسی «قالب» است؛ تأیید رسمی آدرس در پایگاه داده‌ی پست نیست و نباید چنین ادعایی شود.

export function toEnglishDigits(value) {
  return String(value ?? '').replace(/[\u06f0-\u06f9\u0660-\u0669]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 && code <= 0x06f9 ? code - 0x06f0 : code - 0x0660);
  });
}

export function normalizePostalCode(value) {
  return toEnglishDigits(value).replace(/[\s\u200c\u200d\u200e\u200f\u00a0\-\u2010-\u2015\u2212]/g, '');
}

// → { ok, value, error }
export function validatePostalCode(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, error: 'کد پستی را وارد کنید.' };
  const value = normalizePostalCode(raw);
  if (/[^0-9]/.test(value)) return { ok: false, error: 'کد پستی فقط باید شامل رقم باشد.' };
  if (value.length !== 10) return { ok: false, error: 'کد پستی باید دقیقاً ۱۰ رقم باشد.' };
  return { ok: true, value };
}

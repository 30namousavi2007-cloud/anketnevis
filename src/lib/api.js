// آدرس بک‌اند و تابع درخواست؛ از App.jsx منتقل شده تا صفحه‌های جدید هم از آن استفاده کنند.
// رفتار همان قبلی است؛ فقط خطای پرتاب‌شده حالا status (کد HTTP) هم دارد (۰ = خطای شبکه).
const RAW_API_URL = import.meta.env?.VITE_API_URL;
export const API_BASE_URL = (RAW_API_URL === undefined ? 'http://localhost:4000' : RAW_API_URL).replace(/\/+$/, '').replace(/\/api$/, '');
export const FILES_BASE_URL = (import.meta.env?.VITE_FILES_URL || API_BASE_URL).replace(/\/+$/, '').replace(/\/api$/, '');

export async function apiRequest(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials: 'include', // کوکی نشست
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'anketnevis', // محافظ CSRF
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    const err = new Error('ارتباط با سرور برقرار نشد.');
    err.status = 0;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* بدنه‌ی خالی */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'خطای ناشناخته از سرور');
    err.status = res.status;
    err.data = data; // بدنه‌ی خطا (مثلاً code و quote در خطای ۴۰۹ تغییر قیمت)
    throw err;
  }
  return data;
}

// نمایش مبلغ به تومان با ارقام فارسی
export function formatToman(amount) {
  return `${Number(amount || 0).toLocaleString('fa-IR')} تومان`;
}

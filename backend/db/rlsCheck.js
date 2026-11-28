// بررسی نقش اتصال دیتابیس نسبت به RLS (فقط هشدار؛ هرگز اجرای برنامه را متوقف نمی‌کند و هیچ رمز یا آدرس اتصالی چاپ نمی‌کند).
// جدول order_status_history دارای RLS و بدون policy است؛ پس نقش اتصال بک‌اند باید RLS را دور بزند.
// DATABASE_URL لزوماً کاربر postgres نیست (مثلاً کاربر محدود Supabase pooler یا نقش سفارشی)، پس این بررسی لازم است.

const CHECK_SQL = `SELECT r.rolname AS role_name, r.rolsuper, r.rolbypassrls,
       c.oid IS NOT NULL AS table_exists,
       COALESCE(c.relrowsecurity, false) AS rls_enabled,
       COALESCE(c.relforcerowsecurity, false) AS rls_forced,
       COALESCE(pg_get_userbyid(c.relowner) = r.rolname, false) AS is_owner
  FROM pg_roles r
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.order_status_history')
 WHERE r.rolname = current_user`;

// ورودی: یک سطر از CHECK_SQL. خروجی: { level: 'ok' | 'info' | 'warn', message }
function evaluateRlsAccess(row) {
  if (!row) return { level: 'warn', message: 'نقش فعلی دیتابیس قابل بررسی نبود.' };
  if (!row.table_exists) return { level: 'info', message: 'جدول order_status_history هنوز وجود ندارد (migration 002 اجرا نشده است).' };
  if (!row.rls_enabled) return { level: 'info', message: 'RLS روی order_status_history فعال نیست؛ supabase-rls.sql را اجرا کنید (فقط Supabase).' };
  if (row.rolsuper || row.rolbypassrls) return { level: 'ok', message: 'نقش اتصال، RLS را دور می‌زند (superuser یا BYPASSRLS).' };
  if (row.is_owner && !row.rls_forced) return { level: 'ok', message: 'نقش اتصال مالک جدول است و RLS را دور می‌زند.' };
  return {
    level: 'warn',
    message: `نقش اتصال «${row.role_name}» نه BYPASSRLS است و نه مالک جدول order_status_history (یا FORCE RLS فعال است). `
      + 'ثبت و نمایش تاریخچه‌ی سفارش‌ها شکست می‌خورد. به‌جای تضعیف RLS، از DATABASE_URL با نقش ممتاز استفاده کنید (راهنمای DATABASE-MIGRATIONS-GUIDE.md).',
  };
}

async function checkRlsAccess(db) {
  const r = await db.query(CHECK_SQL);
  return evaluateRlsAccess(r.rows[0]);
}

module.exports = { CHECK_SQL, evaluateRlsAccess, checkRlsAccess };

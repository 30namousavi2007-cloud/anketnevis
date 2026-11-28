-- اختیاری ولی توصیه‌شده (فقط برای Supabase): در SQL Editor اجرا کنید.
-- جدول‌های schema در بخش public هستند و Supabase آن‌ها را از طریق REST API هم در دسترس می‌گذارد.
-- با فعال کردن RLS (بدون هیچ policy) دسترسی از طریق API عمومی کاملاً بسته می‌شود.
-- بک‌اند با کاربر postgres به دیتابیس وصل می‌شود که RLS را دور می‌زند، پس سایت تغییری حس نمی‌کند.
ALTER TABLE public.users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders   ENABLE ROW LEVEL SECURITY;
-- فاز ۳: جدول تاریخچه‌ی وضعیت سفارش‌ها (migration 002). عمداً هیچ policy عمومی (به‌ویژه SELECT) برای آن ساخته نمی‌شود.
-- فقط اتصال ممتاز بک‌اند (نقش postgres که RLS را دور می‌زند) به آن دسترسی دارد.
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
-- فاز ۴: انواع سفارش و قاعده‌های قیمت‌گذاری (migration 003). عمداً هیچ policy عمومی ساخته نمی‌شود:
-- فقط اتصال ممتاز بک‌اند (نقش postgres که RLS را دور می‌زند) می‌خواند/می‌نویسد. قیمت‌های عمومی از GET /api/pricing می‌آیند.
ALTER TABLE public.order_types   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_rules ENABLE ROW LEVEL SECURITY;
-- فاز ۵: صف پاکسازی کاورها (migration 004). عمداً هیچ policy عمومی ساخته نمی‌شود؛ فقط اتصال ممتاز بک‌اند.
ALTER TABLE public.cover_cleanup_queue ENABLE ROW LEVEL SECURITY;

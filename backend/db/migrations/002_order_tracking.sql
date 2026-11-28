-- Phase 3: پیگیری و مدیریت سفارش. پشتیبان‌گیری‌شده و بازگشت‌پذیر؛ چندبار اجرا کردنش بی‌خطر است و هیچ داده‌ای پاک نمی‌شود.
-- پیش‌نیاز: db/schema.sql (جدول orders) و migration شماره‌ی 001. همین بلوک در انتهای db/schema.sql هم تکرار شده است.
-- وضعیت پرداخت همان ستون موجود orders.status است (pending | paid | failed) و تغییر نمی‌کند.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_code VARCHAR(16);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfillment_status VARCHAR(20) NOT NULL DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_status VARCHAR(20) NOT NULL DEFAULT 'not_applicable';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipment_tracking_number VARCHAR(40);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS admin_notes TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_fulfillment_status_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_fulfillment_status_check
      CHECK (fulfillment_status IN ('pending', 'preparing', 'ready', 'completed', 'cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_shipping_status_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_shipping_status_check
      CHECK (shipping_status IN ('not_applicable', 'awaiting', 'shipped', 'delivered', 'delivery_failed'));
  END IF;
END $$;

-- یکتایی کد رهگیری در سطح دیتابیس. سفارش‌های قدیمی NULL می‌مانند (برنامه هنگام اولین مشاهده کد می‌سازد).
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_tracking_code ON orders (tracking_code) WHERE tracking_code IS NOT NULL;

-- سفارش‌های قدیمی: وضعیت‌های تازه را از داده‌ی موجود (kind/status/shipped) می‌سازد. فقط ردیف‌هایی که هنوز مقدار پیش‌فرض دارند.
UPDATE orders SET shipping_status = CASE WHEN shipped THEN 'shipped' ELSE 'awaiting' END
 WHERE kind = 'print' AND status = 'paid' AND shipping_status = 'not_applicable';
UPDATE orders SET fulfillment_status = 'completed'
 WHERE status = 'paid' AND fulfillment_status = 'pending' AND (kind = 'digital' OR shipped);
UPDATE orders SET shipped_at = paid_at WHERE shipped AND shipped_at IS NULL AND paid_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_admin_filters ON orders (status, fulfillment_status, shipping_status);

-- تاریخچه‌ی تغییر وضعیت (ممیزی). سطرها هرگز ویرایش یا حذف نمی‌شوند؛ با حذف سفارش پاک می‌شوند.
CREATE TABLE IF NOT EXISTS order_status_history (
  id          SERIAL PRIMARY KEY,
  order_id    INTEGER      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  field       VARCHAR(40)  NOT NULL,
  old_value   VARCHAR(255),
  new_value   VARCHAR(255),
  changed_by  INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history (order_id, created_at);

-- امنیت (Supabase و هر PostgreSQL دیگر): تاریخچه‌ی ممیزی نباید از طریق API عمومی Supabase (نقش‌های anon/authenticated) خوانده شود.
-- RLS فعال می‌شود و عمداً هیچ policy ای (SELECT/INSERT/UPDATE/DELETE) ساخته نمی‌شود؛ پس این نقش‌ها هیچ دسترسی ندارند.
-- بک‌اند باید با نقشی وصل شود که RLS را دور می‌زند: مالک جدول، superuser یا نقش دارای BYPASSRLS (نقش postgres در Supabase).
-- هرگز FORCE ROW LEVEL SECURITY نزنید (مالک جدول را هم محدود می‌کند و بک‌اند از کار می‌افتد). راهنمای بررسی نقش: DATABASE-MIGRATIONS-GUIDE.md
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;

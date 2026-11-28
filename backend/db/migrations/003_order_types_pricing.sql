-- Phase 4: انواع سفارش و مدیریت قیمت‌گذاری.
-- چندبار اجرا کردنش بی‌خطر است (idempotent) و هیچ داده‌ای پاک نمی‌شود. هیچ‌چیز روی production اجرا نشده است.
-- پیش‌نیاز: db/schema.sql (جدول‌های users و orders) و migration های 001 و 002.
-- همین بلوک در انتهای db/schema.sql هم تکرار شده است.
--
-- واحد پول: «تومان» (عدد صحیح)، مثل items.price و orders.amount. فقط utils/zarinpal.js هنگام تماس با درگاه ×۱۰ می‌کند.
-- مدل: قیمت پایه‌ی هر سفارش همان قیمت اثر است (نویسنده تعیین می‌کند). ادمین برای هر «نوع سفارش» می‌تواند
--   flat_fee (مبلغ ثابت اضافه، مثلاً هزینه‌ی ارسال) و price_limits (حداقل/حداکثر قیمتی که نویسنده‌ها می‌توانند بگذارند) تعریف کند.
-- بدون هیچ قاعده‌ی flat_fee فعال، مبلغ سفارش دقیقاً مثل قبل برابر قیمت اثر است.

-- 1) انواع سفارش. فقط دو نوعِ موجود در برنامه: digital و print (CHECK، نوع دلخواه جدید اجازه نمی‌دهد).
--    requires_shipping با نوع قفل است (print = کد پستی لازم، digital = لازم نیست) و از پنل قابل تغییر نیست.
CREATE TABLE IF NOT EXISTS order_types (
  code               VARCHAR(20)  PRIMARY KEY CHECK (code IN ('digital', 'print')),
  name_fa            VARCHAR(80)  NOT NULL,
  description_fa     VARCHAR(500) NOT NULL DEFAULT '',
  requires_shipping  BOOLEAN      NOT NULL,
  is_active          BOOLEAN      NOT NULL DEFAULT true,
  sort_order         SMALLINT     NOT NULL DEFAULT 0,
  updated_by         INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT order_types_shipping_matches_code CHECK (requires_shipping = (code = 'print'))
);

INSERT INTO order_types (code, name_fa, description_fa, requires_shipping, sort_order)
SELECT 'digital', 'نسخه‌ی دیجیتال', 'بعد از پرداخت موفق، PDF و فایل صوتی اثر برای حساب شما باز می‌شود. کد پستی و آدرس لازم نیست.', false, 1
WHERE NOT EXISTS (SELECT 1 FROM order_types WHERE code = 'digital');

INSERT INTO order_types (code, name_fa, description_fa, requires_shipping, sort_order)
SELECT 'print', 'نسخه‌ی چاپی', 'نسخه‌ی چاپی اثر برای آدرس شما ارسال می‌شود. نام گیرنده، شماره تماس، آدرس و کد پستی ۱۰ رقمی لازم است.', true, 2
WHERE NOT EXISTS (SELECT 1 FROM order_types WHERE code = 'print');

-- 2) قاعده‌های قیمت‌گذاری. هیچ قیمت منفی/صفر/اعشاری یا خارج از سقف قابل ذخیره نیست (CHECK).
CREATE TABLE IF NOT EXISTS pricing_rules (
  id          SERIAL PRIMARY KEY,
  order_type  VARCHAR(20)  NOT NULL REFERENCES order_types(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  rule_type   VARCHAR(20)  NOT NULL CHECK (rule_type IN ('flat_fee', 'price_limits')),
  label_fa    VARCHAR(80)  NOT NULL,
  fee_amount  INTEGER,
  min_price   INTEGER,
  max_price   INTEGER,
  is_active   BOOLEAN      NOT NULL DEFAULT true,
  note        VARCHAR(500),
  created_by  INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  updated_by  INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT pricing_rules_shape CHECK (
    (rule_type = 'flat_fee'
      AND fee_amount IS NOT NULL AND fee_amount BETWEEN 1 AND 10000000
      AND min_price IS NULL AND max_price IS NULL)
    OR
    (rule_type = 'price_limits'
      AND fee_amount IS NULL
      AND min_price IS NOT NULL AND max_price IS NOT NULL
      AND min_price >= 1 AND max_price <= 100000000 AND min_price <= max_price)
  )
);

-- حداکثر یک قاعده‌ی «فعال» برای هر (نوع سفارش، نوع قاعده): کدام قاعده اعمال می‌شود همیشه بدون ابهام است.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_rules_one_active ON pricing_rules (order_type, rule_type) WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_pricing_rules_lookup ON pricing_rules (order_type, rule_type, is_active);

-- قاعده‌های پیش‌فرضِ «محدوده‌ی قیمت» = همان عددهای ثابت قبلی کد (دیجیتال ۱ تا ۱۰۰٬۰۰۰٬۰۰۰، چاپی ۱۰۰۰ تا ۱۰۰٬۰۰۰٬۰۰۰ تومان).
-- هیچ قاعده‌ی «مبلغ ثابت» ساخته نمی‌شود؛ پس مبلغ سفارش‌ها تغییری نمی‌کند.
INSERT INTO pricing_rules (order_type, rule_type, label_fa, min_price, max_price, note)
SELECT 'digital', 'price_limits', 'محدوده‌ی قیمت نسخه‌ی دیجیتال', 1, 100000000, 'مقدار پیش‌فرض (معادل محدودیت قبلی). قیمت ۰ همچنان رایگان است.'
WHERE NOT EXISTS (SELECT 1 FROM pricing_rules WHERE order_type = 'digital' AND rule_type = 'price_limits');

INSERT INTO pricing_rules (order_type, rule_type, label_fa, min_price, max_price, note)
SELECT 'print', 'price_limits', 'محدوده‌ی قیمت نسخه‌ی چاپی', 1000, 100000000, 'مقدار پیش‌فرض (معادل محدودیت قبلی).'
WHERE NOT EXISTS (SELECT 1 FROM pricing_rules WHERE order_type = 'print' AND rule_type = 'price_limits');

-- 3) قیمت و قاعده‌های اعمال‌شده در لحظه‌ی خرید روی خودِ سفارش ذخیره می‌شود. بعداً هرگز بازمحاسبه نمی‌شود.
--    base_amount: قیمت اثر | fee_amount: جمع مبلغ‌های ثابت | amount (موجود): مبلغ نهایی = base_amount + fee_amount | pricing_snapshot: جزئیات (JSON، بدون اطلاعات شخصی)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS base_amount INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS fee_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pricing_snapshot JSONB;

-- سفارش‌های قدیمی: هیچ مبلغ اضافه‌ای وجود نداشته؛ پس base_amount = amount (همان مقدار ذخیره‌شده، نه بازمحاسبه). pricing_snapshot برایشان NULL می‌ماند.
UPDATE orders SET base_amount = amount WHERE base_amount IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_amount_breakdown_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_amount_breakdown_check
      CHECK (base_amount IS NULL OR (base_amount >= 0 AND fee_amount >= 0 AND amount = base_amount + fee_amount));
  END IF;
  -- NOT VALID: فقط سفارش‌های «جدید» بررسی می‌شوند؛ داده‌ی قدیمی دست‌نخورده می‌ماند.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_amount_positive_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_amount_positive_check CHECK (amount > 0) NOT VALID;
  END IF;
END $$;

-- 4) امنیت (Supabase و هر PostgreSQL دیگر): کاربران عادی/عمومی نباید بتوانند قیمت‌گذاری را بخوانند یا تغییر دهند.
-- RLS فعال می‌شود و عمداً هیچ policy ای ساخته نمی‌شود؛ پس نقش‌های anon/authenticated هیچ دسترسی ندارند.
-- بک‌اند با نقش ممتاز (مالک جدول/superuser/BYPASSRLS؛ در Supabase نقش postgres) وصل می‌شود، مثل order_status_history در migration 002.
-- هرگز FORCE ROW LEVEL SECURITY نزنید. قیمت‌های عمومی فقط از طریق API بک‌اند (GET /api/pricing) در دسترس‌اند.
ALTER TABLE order_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE pricing_rules ENABLE ROW LEVEL SECURITY;

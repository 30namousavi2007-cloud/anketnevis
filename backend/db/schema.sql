-- جدول کاربران: هسته‌ی سیستم احراز هویت
CREATE TABLE IF NOT EXISTS users (
  id              SERIAL PRIMARY KEY,
  name            VARCHAR(120)  NOT NULL,
  email           VARCHAR(255)  NOT NULL UNIQUE,
  password_hash   TEXT          NOT NULL,
  role            VARCHAR(20)   NOT NULL DEFAULT 'reader', -- reader | author | admin
  is_blocked      BOOLEAN       NOT NULL DEFAULT false,
  otp_code        VARCHAR(10),
  otp_expires_at  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));

-- برای دیتابیس‌هایی که قبلاً جدول users را بدون این ستون‌ها ساخته‌اند
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_code VARCHAR(10);
ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;

-- جدول آثار: کتاب‌ها، رمان‌ها و مقاله‌ها
CREATE TABLE IF NOT EXISTS items (
  id            SERIAL PRIMARY KEY,
  title         VARCHAR(255)  NOT NULL,
  author_name   VARCHAR(120)  NOT NULL,
  category      VARCHAR(20)   NOT NULL CHECK (category IN ('books', 'articles')),
  item_type     VARCHAR(60)   NOT NULL DEFAULT 'PDF',
  description   TEXT          NOT NULL DEFAULT '',
  cover_gradient VARCHAR(60)  NOT NULL DEFAULT 'from-rose-700 to-red-950',
  rating        NUMERIC(2,1)  NOT NULL DEFAULT 5.0,
  owner_id      INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  pdf_filename  VARCHAR(255),
  audio_filename VARCHAR(255),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items (category);
CREATE INDEX IF NOT EXISTS idx_items_created_at ON items (created_at DESC);

-- برای دیتابیس‌هایی که قبلاً جدول items را بدون این ستون‌ها ساخته‌اند
ALTER TABLE items ADD COLUMN IF NOT EXISTS pdf_filename VARCHAR(255);
ALTER TABLE items ADD COLUMN IF NOT EXISTS audio_filename VARCHAR(255);

-- جدول نظرات کاربران روی هر اثر
CREATE TABLE IF NOT EXISTS comments (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER      NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  author_name VARCHAR(120) NOT NULL,
  content     TEXT         NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comments_item_id ON comments (item_id, created_at DESC);

-- در گام‌های بعدی این جدول‌ها هم اضافه می‌شن:
-- comments (نظرات)، files (فایل صوتی/PDF)

-- ---------------------------------------------------------------------------
-- امتیازدهی کاربران به آثار (هر کاربر برای هر اثر فقط یک امتیاز دارد)
-- ---------------------------------------------------------------------------
ALTER TABLE items ADD COLUMN IF NOT EXISTS rating_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ALTER COLUMN rating SET DEFAULT 0;

CREATE TABLE IF NOT EXISTS ratings (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER      NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value       SMALLINT     NOT NULL CHECK (value BETWEEN 1 AND 5),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (item_id, user_id)
);

-- آثاری که هنوز هیچ امتیازی نگرفته‌اند، امتیازشان صفر باشد (نه عدد ثابت قدیمی ۵)
UPDATE items SET rating = 0 WHERE rating_count = 0;

-- ---------------------------------------------------------------------------
-- فروش آثار: قیمت نسخه‌ی دیجیتال و چاپی (به تومان) و جدول سفارش‌ها
-- ---------------------------------------------------------------------------
ALTER TABLE items ADD COLUMN IF NOT EXISTS price INTEGER NOT NULL DEFAULT 0;   -- ۰ = رایگان
ALTER TABLE items ADD COLUMN IF NOT EXISTS print_price INTEGER;                -- NULL = نسخه‌ی چاپی ندارد

CREATE TABLE IF NOT EXISTS orders (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER      REFERENCES items(id) ON DELETE SET NULL,
  item_title  VARCHAR(255) NOT NULL,
  seller_id   INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  buyer_id    INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  kind        VARCHAR(10)  NOT NULL CHECK (kind IN ('digital', 'print')),
  amount      INTEGER      NOT NULL,
  status      VARCHAR(10)  NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  authority   VARCHAR(64),
  ref_id      VARCHAR(64),
  ship_name    VARCHAR(120),
  ship_address TEXT,
  ship_phone   VARCHAR(20),
  shipped     BOOLEAN      NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  paid_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders (buyer_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders (seller_id, kind, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_authority ON orders (authority) WHERE authority IS NOT NULL;

-- ---------------------------------------------------------------------------
-- امنیت ورود: کد تأیید به‌صورت هش ذخیره می‌شود و تعداد تلاش‌های اشتباه شمارش می‌شود
-- ---------------------------------------------------------------------------
ALTER TABLE users ALTER COLUMN otp_code TYPE VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- تأیید ایمیل در ثبت‌نام: حساب‌های موجود تأییدشده فرض می‌شوند (ورودشان از قبل با کد ایمیلی بوده)
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- بازیابی رمز عبور: کد بازیابی جدا از کد ورود نگه داشته می‌شود تا یکی جای دیگری استفاده نشود.
-- password_changed_at: بعد از تغییر رمز، نشست‌های قدیمی (توکن‌های صادرشده قبل از آن) باطل می‌شوند.
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- فاز ۱: کد پستی جداگانه برای سفارش چاپی (۱۰ رقم انگلیسی، نرمال‌شده توسط بک‌اند).
-- سفارش‌های قدیمی NULL می‌مانند و معتبرند. فقط قالب بررسی می‌شود، نه تأیید رسمی آدرس.
-- ---------------------------------------------------------------------------
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_postal_code VARCHAR(10);

-- ---------------------------------------------------------------------------
-- فاز ۳: پیگیری و مدیریت سفارش (همان migration شماره‌ی 002)
-- ---------------------------------------------------------------------------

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_tracking_code ON orders (tracking_code) WHERE tracking_code IS NOT NULL;

UPDATE orders SET shipping_status = CASE WHEN shipped THEN 'shipped' ELSE 'awaiting' END
 WHERE kind = 'print' AND status = 'paid' AND shipping_status = 'not_applicable';
UPDATE orders SET fulfillment_status = 'completed'
 WHERE status = 'paid' AND fulfillment_status = 'pending' AND (kind = 'digital' OR shipped);
UPDATE orders SET shipped_at = paid_at WHERE shipped AND shipped_at IS NULL AND paid_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_admin_filters ON orders (status, fulfillment_status, shipping_status);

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

-- ---------------------------------------------------------------------------
-- فاز ۴: انواع سفارش و مدیریت قیمت‌گذاری (همان migration شماره‌ی 003)
-- ---------------------------------------------------------------------------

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

-- ===== Phase 5 (migration 004): تصویر کاور اثر =====
-- پیش‌نیاز: جدول items (schema.sql).

-- 1) مسیر شیء کاور در Storage (نه آدرس کامل). NULL = اثر بدون کاور (مثل همه‌ی آثار موجود).
ALTER TABLE items ADD COLUMN IF NOT EXISTS cover_image_path VARCHAR(255);
ALTER TABLE items ADD COLUMN IF NOT EXISTS cover_updated_at TIMESTAMPTZ;

-- 2) قالب مسیر: items/<شناسه>/<۳۲ نویسه hex>.<jpg|png|webp> (جلوگیری از ذخیره‌ی مسیر دلخواه/path traversal).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_cover_path_format_check') THEN
    ALTER TABLE items ADD CONSTRAINT items_cover_path_format_check
      CHECK (cover_image_path IS NULL OR cover_image_path ~ '^items/[0-9]{1,9}/[a-f0-9]{32}\.(jpg|png|webp)$');
  END IF;
END $$;

-- 3) صف پاکسازی: اگر حذف یک فایل از Storage شکست بخورد، مسیرش اینجا می‌ماند تا بعداً با «npm run covers:cleanup» پاک شود.
CREATE TABLE IF NOT EXISTS cover_cleanup_queue (
  id            SERIAL PRIMARY KEY,
  storage_path  VARCHAR(255) NOT NULL,
  reason        VARCHAR(40)  NOT NULL DEFAULT 'unknown',
  attempts      INTEGER      NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  last_attempt_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cover_cleanup_created ON cover_cleanup_queue (created_at);

-- 4) امنیت: RLS فعال و عمداً بدون هیچ policy (مثل migration 002 و 003). فقط اتصال ممتاز بک‌اند دسترسی دارد.
ALTER TABLE cover_cleanup_queue ENABLE ROW LEVEL SECURITY;

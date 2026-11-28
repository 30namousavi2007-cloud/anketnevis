-- Phase 5: تصویر کاور اثر.
-- چندبار اجرا کردنش بی‌خطر است (idempotent)، داده‌ای پاک یا تغییر نمی‌کند و هیچ اثری را ملزم به داشتن کاور نمی‌کند.
-- هیچ‌چیز روی production اجرا نشده است. همین بلوک در انتهای db/schema.sql هم تکرار شده است.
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

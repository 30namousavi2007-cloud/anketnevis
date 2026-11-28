-- Phase 1: کد پستی سفارش‌های چاپی. چندبار اجرا کردن بی‌خطر است و داده‌ای پاک نمی‌شود.
-- همین دستور در انتهای db/schema.sql هم هست (npm run migrate آن را اجرا می‌کند).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_postal_code VARCHAR(10);

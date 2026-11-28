// ایجاد سفارش در انتظار پرداخت (قبل از رفتن به درگاه). منطق از routes/payments.js جدا شده تا بدون Express و PostgreSQL تست شود.
//
// قواعد امنیتی:
//  - مبلغ هرگز از بدنه‌ی درخواست خوانده نمی‌شود. فقط «expectedAmount» (اختیاری) با مبلغ محاسبه‌شده‌ی سرور «مقایسه» می‌شود
//    تا اگر قیمت بین نمایش و پرداخت عوض شد، کاربر بی‌خبر مبلغ دیگری نپردازد (۴۰۹ با کد PRICE_CHANGED).
//  - قیمت اثر و قاعده‌های قیمت با قفل اشتراکی (FOR SHARE) خوانده و سفارش در «همان» تراکنش ثبت می‌شود؛
//    تغییر هم‌زمان قیمت (نویسنده یا ادمین) تا پایان تراکنش منتظر می‌ماند. تماس با زرین‌پال بعد از COMMIT و بیرون از تراکنش است.
//  - قیمت و قاعده‌های اعمال‌شده همراه سفارش ذخیره می‌شود (base_amount، fee_amount، pricing_snapshot) و هرگز بازمحاسبه نمی‌شود.

const { loadPricingContext, computeBreakdown, buildSnapshot, publicQuote, PricingError, parseAmount } = require('./pricing');

const fail = (status, error, code, extra) => ({ ok: false, status, body: { error, ...(code ? { code } : {}), ...(extra || {}) } });

// ورودی: { withTransaction, userHasAccess, parseShipping, user, body }
// خروجی: { ok: true, order: { id, amount, kind, itemId, title, sellerId }, breakdown } | { ok: false, status, body }
async function createCheckoutOrder({ withTransaction, userHasAccess, parseShipping, user, body }) {
  const b = body || {};
  const itemId = Number(b.itemId);
  const kind = b.kind;
  if (!Number.isInteger(itemId) || itemId < 1 || itemId > 2147483647 || !['digital', 'print'].includes(kind)) {
    return fail(400, 'درخواست خرید نامعتبر است.');
  }
  let expected = null;
  if (b.expectedAmount !== undefined && b.expectedAmount !== null) {
    expected = parseAmount(b.expectedAmount);
    if (expected === null || expected < 1) return fail(400, 'مبلغ مورد انتظار نامعتبر است.');
  }

  try {
    return await withTransaction(async (db) => {
      const itemResult = await db.query('SELECT * FROM items WHERE id = $1 FOR SHARE', [itemId]);
      const item = itemResult.rows[0];
      if (!item) return fail(404, 'اثر مورد نظر پیدا نشد.');
      if (item.owner_id === user.id) return fail(400, 'نمی‌توانید اثر خودتان را بخرید.');

      let shipping = null;
      if (kind === 'digital') {
        if (!(Number(item.price) > 0)) return fail(400, 'این اثر رایگان است و نیازی به خرید ندارد.');
        if (!item.pdf_filename && !item.audio_filename) {
          return fail(400, 'هنوز فایلی برای این اثر بارگذاری نشده و فعلاً قابل خرید نیست.');
        }
        if (await userHasAccess(user, item)) return fail(409, 'شما قبلاً نسخه‌ی دیجیتال این اثر را خریده‌اید.');
      } else {
        if (item.print_price == null) return fail(400, 'این اثر نسخه‌ی چاپی ندارد.');
        const parsed = parseShipping(b.shipping);
        if (parsed.error) return fail(400, parsed.error);
        shipping = parsed.shipping;
      }

      // قیمت‌گذاری مورد اعتماد (دیتابیس). نوع سفارش غیرفعال/پیکربندی نامعتبر → PricingError
      const ctx = await loadPricingContext(db, kind, { lock: true });
      const breakdown = computeBreakdown({ kind, item, feeRule: ctx.feeRule });
      if (expected !== null && expected !== breakdown.total) {
        return fail(409, 'قیمت این سفارش تغییر کرده است. مبلغ جدید را بررسی کنید و دوباره تلاش کنید.', 'PRICE_CHANGED', {
          quote: publicQuote(breakdown, ctx.orderType),
        });
      }

      const shipVals = [shipping?.name || null, shipping?.address || null, shipping?.phone || null, shipping?.postalCode || null];
      let row;
      if (ctx.legacy) {
        // migration فاز ۴ هنوز اجرا نشده: همان رفتار قبلی (مبلغ = قیمت اثر)
        const r = await db.query(
          `INSERT INTO orders (item_id, item_title, seller_id, buyer_id, kind, amount, ship_name, ship_address, ship_phone, ship_postal_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [item.id, item.title, item.owner_id, user.id, kind, breakdown.total, ...shipVals]
        );
        row = r.rows[0];
      } else {
        const feeAmount = breakdown.fees.reduce((s, f) => s + f.amount, 0);
        const r = await db.query(
          `INSERT INTO orders (item_id, item_title, seller_id, buyer_id, kind, amount, ship_name, ship_address, ship_phone, ship_postal_code, base_amount, fee_amount, pricing_snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
           RETURNING id, amount`,
          [item.id, item.title, item.owner_id, user.id, kind, breakdown.total, ...shipVals, breakdown.itemPrice, feeAmount, JSON.stringify(buildSnapshot(breakdown, ctx.orderType))]
        );
        row = r.rows[0];
      }
      if (!row) throw new Error('ثبت سفارش ناموفق بود.');
      // مبلغ ذخیره‌شده باید دقیقاً همان مبلغ محاسبه‌شده باشد (فقط همین مبلغ به درگاه می‌رود)
      if (row.amount !== undefined && Number(row.amount) !== breakdown.total) throw new Error('مبلغ ذخیره‌شده‌ی سفارش با مبلغ محاسبه‌شده نمی‌خواند.');

      return { ok: true, order: { id: row.id, amount: breakdown.total, kind, itemId: item.id, title: item.title, sellerId: item.owner_id }, breakdown };
    });
  } catch (err) {
    if (err instanceof PricingError) return fail(err.status, err.message, err.code);
    throw err;
  }
}

module.exports = { createCheckoutOrder };

const express = require('express');
const pool = require('../db/pool');
const {
  ORDER_TYPE_CODES, DEFAULT_ORDER_TYPES, DEFAULT_LIMITS, PricingError,
  getPriceLimits, publicQuote, quoteItem,
} = require('../utils/pricing');

const router = express.Router();

// مسیرهای عمومی (بدون ورود): فقط خواندن. هیچ قیمتی از کاربر پذیرفته نمی‌شود و هیچ قاعده‌ی غیرفعال یا یادداشت داخلی نشان داده نمی‌شود.
// قیمت‌ها نباید کش شوند (تغییر ادمین باید فوری دیده شود).
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// GET /api/pricing → انواع سفارش (فعال/غیرفعال)، مبلغ ثابت فعال هر نوع و محدوده‌ی مجاز قیمت اثر. واحد: تومان
router.get('/', async (req, res) => {
  try {
    const reg = await pool.query("SELECT to_regclass('public.order_types') AS ot, to_regclass('public.pricing_rules') AS pr");
    const r = reg.rows[0] || {};
    if (!r.ot || !r.pr) {
      // migration فاز ۴ هنوز اجرا نشده: همان رفتار قبلی (هر دو نوع فعال، بدون مبلغ ثابت)
      return res.json({
        currency: 'toman',
        source: 'default',
        orderTypes: DEFAULT_ORDER_TYPES.map((t) => ({ code: t.code, name: t.nameFa, description: t.descriptionFa, requiresShipping: t.requiresShipping, isActive: true, fee: null })),
        limits: DEFAULT_LIMITS,
      });
    }
    const types = await pool.query('SELECT code, name_fa, description_fa, requires_shipping, is_active, sort_order FROM order_types ORDER BY sort_order, code');
    const fees = await pool.query("SELECT order_type, label_fa, fee_amount FROM pricing_rules WHERE rule_type = 'flat_fee' AND is_active = true ORDER BY id");
    const limits = await getPriceLimits(pool);
    const feeByType = {};
    for (const f of fees.rows) if (!feeByType[f.order_type]) feeByType[f.order_type] = { label: f.label_fa, amount: Number(f.fee_amount) };
    res.json({
      currency: 'toman',
      source: 'database',
      orderTypes: types.rows.map((t) => ({
        code: t.code,
        name: t.name_fa,
        description: t.description_fa || '',
        requiresShipping: t.requires_shipping === true,
        isActive: t.is_active === true,
        fee: feeByType[t.code] || null,
      })),
      limits,
    });
  } catch (err) {
    if (err instanceof PricingError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error('خطا در دریافت پیکربندی قیمت‌گذاری:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// GET /api/pricing/quote?itemId=11&kind=print → ریز قیمت دقیقاً مطابق آنچه هنگام ثبت سفارش محاسبه می‌شود
router.get('/quote', async (req, res) => {
  try {
    const { itemId, kind } = req.query;
    if (typeof itemId !== 'string' || !/^\d{1,9}$/.test(itemId) || !ORDER_TYPE_CODES.includes(kind)) {
      return res.status(400).json({ error: 'درخواست قیمت نامعتبر است.' });
    }
    const found = await pool.query('SELECT * FROM items WHERE id = $1', [Number(itemId)]);
    const item = found.rows[0];
    if (!item) return res.status(404).json({ error: 'اثر مورد نظر پیدا نشد.' });
    if (kind === 'digital' && !(Number(item.price) > 0)) return res.status(400).json({ error: 'این اثر رایگان است و نیازی به خرید ندارد.' });
    if (kind === 'print' && item.print_price == null) return res.status(400).json({ error: 'این اثر نسخه‌ی چاپی ندارد.' });
    const { ctx, breakdown } = await quoteItem(pool, item, kind);
    res.json({ quote: publicQuote(breakdown, ctx.orderType) });
  } catch (err) {
    if (err instanceof PricingError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error('خطا در محاسبه‌ی قیمت:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;

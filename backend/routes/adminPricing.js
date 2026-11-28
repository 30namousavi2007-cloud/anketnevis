const express = require('express');
const pool = require('../db/pool');
const { withTransaction } = require('../db/tx');
const { requireAuth, requireAdmin } = require('../middleware/authMiddleware');
const {
  ORDER_TYPE_CODES, DEFAULT_LIMITS, MAX_PRICE, MAX_FEE, PricingError,
  validateRuleCreate, validateRuleUpdate, validateOrderTypeUpdate, serializeOrderType, serializeRule,
  loadPricingContext, computeBreakdown, publicQuote, getPriceLimits,
} = require('../utils/pricing');

const router = express.Router();
// مجوز فقط در بک‌اند اعمال می‌شود (پنهان‌بودن دکمه در فرانت امنیت نیست). هیچ مسیر عمومی در این فایل نیست.
router.use(requireAuth, requireAdmin);

router.param('id', (req, res, next, id) => {
  if (!/^\d{1,9}$/.test(id)) return res.status(404).json({ error: 'قاعده‌ی قیمت‌گذاری پیدا نشد.' });
  next();
});
router.param('code', (req, res, next, code) => {
  if (!ORDER_TYPE_CODES.includes(code)) return res.status(404).json({ error: 'نوع سفارش پیدا نشد.' });
  next();
});

const MSG_ACTIVE_CONFLICT = 'برای این نوع سفارش و این نوع قاعده، قاعده‌ی فعال دیگری وجود دارد. ابتدا آن را غیرفعال کنید.';
const TYPE_COLS = 'code, name_fa, description_fa, requires_shipping, is_active, sort_order, updated_at';

function sendError(res, err, logMessage) {
  if (err instanceof PricingError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err && err.code === '23505') return res.status(409).json({ error: MSG_ACTIVE_CONFLICT, code: 'ACTIVE_RULE_CONFLICT' });
  if (err && err.code === '23514') return res.status(400).json({ error: 'مقدار واردشده با محدودیت‌های دیتابیس نمی‌خواند.' });
  console.error(logMessage, err);
  return res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
}

// اگر migration 003 اجرا نشده باشد، پیام روشن می‌دهیم (به‌جای ۵۰۰ مبهم)
async function ensureTables(db) {
  const reg = await db.query("SELECT to_regclass('public.order_types') AS ot, to_regclass('public.pricing_rules') AS pr");
  const r = reg.rows[0] || {};
  if (!r.ot || !r.pr) {
    throw new PricingError(503, 'MIGRATION_REQUIRED', 'جدول‌های قیمت‌گذاری وجود ندارند. ابتدا migration شماره‌ی 003 را اجرا کنید (DATABASE-MIGRATIONS-GUIDE.md).');
  }
}

// GET /api/admin/pricing → انواع سفارش (با قیمت‌های فعلی) + همه‌ی قاعده‌ها (فعال و غیرفعال)
router.get('/', async (req, res) => {
  try {
    await ensureTables(pool);
    const types = await pool.query(`SELECT ${TYPE_COLS} FROM order_types ORDER BY sort_order, code`);
    const rules = await pool.query('SELECT * FROM pricing_rules ORDER BY order_type, rule_type, is_active DESC, id');
    const stats = await pool.query(
      `SELECT 'digital' AS code, COUNT(*) FILTER (WHERE price > 0)::int AS n, MIN(price) FILTER (WHERE price > 0) AS min_price, MAX(price) FILTER (WHERE price > 0) AS max_price FROM items
       UNION ALL
       SELECT 'print', COUNT(*) FILTER (WHERE print_price IS NOT NULL)::int, MIN(print_price), MAX(print_price) FROM items`
    );
    const limits = await getPriceLimits(pool);
    const serializedRules = rules.rows.map(serializeRule);
    const statByType = Object.fromEntries(stats.rows.map((s) => [s.code, s]));
    const orderTypes = types.rows.map((t) => {
      const base = serializeOrderType(t);
      const fee = serializedRules.find((r) => r.orderType === t.code && r.ruleType === 'flat_fee' && r.isActive) || null;
      const s = statByType[t.code] || {};
      const n = Number(s.n) || 0;
      const min = s.min_price == null ? null : Number(s.min_price);
      const max = s.max_price == null ? null : Number(s.max_price);
      const feeAmount = fee ? fee.feeAmount : 0;
      return {
        ...base,
        activeFeeRule: fee ? { id: fee.id, label: fee.label, amount: fee.feeAmount } : null,
        effectiveLimits: limits[t.code],
        items: { count: n, minPrice: min, maxPrice: max },
        // قیمت نهایی فعلی برای مشتری = قیمت اثر (تعیین‌شده توسط نویسنده) + مبلغ ثابت فعال
        currentTotal: n > 0 ? { min: min + feeAmount, max: max + feeAmount } : null,
      };
    });
    res.json({
      currency: 'toman',
      orderTypes,
      rules: serializedRules,
      constraints: { maxPrice: MAX_PRICE, maxFee: MAX_FEE, defaultLimits: DEFAULT_LIMITS },
    });
  } catch (err) {
    sendError(res, err, 'خطا در دریافت قیمت‌گذاری (ادمین):');
  }
});

// PUT /api/admin/pricing/order-types/:code  { nameFa?, descriptionFa?, isActive? }
// کد نوع سفارش و الزام آدرس/کد پستی قابل تغییر نیست. سفارش‌های قبلی و پرداخت‌های در جریان تغییر نمی‌کنند.
router.put('/order-types/:code', async (req, res) => {
  try {
    const v = validateOrderTypeUpdate(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    await ensureTables(pool);
    const map = { nameFa: 'name_fa', descriptionFa: 'description_fa', isActive: 'is_active' }; // فهرست سفید ستون‌ها
    const sets = [];
    const params = [req.params.code];
    for (const [k, col] of Object.entries(map)) {
      if (v.value[k] !== undefined) { params.push(v.value[k]); sets.push(`${col} = $${params.length}`); }
    }
    params.push(req.user.id);
    const r = await pool.query(
      `UPDATE order_types SET ${sets.join(', ')}, updated_by = $${params.length}, updated_at = now() WHERE code = $1 RETURNING ${TYPE_COLS}`,
      params
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'نوع سفارش پیدا نشد.' });
    res.json({ orderType: serializeOrderType(r.rows[0]) });
  } catch (err) {
    sendError(res, err, 'خطا در ویرایش نوع سفارش:');
  }
});

// POST /api/admin/pricing/rules  { orderType, ruleType, labelFa, feeAmount | minPrice+maxPrice, note?, isActive? }
router.post('/rules', async (req, res) => {
  try {
    const v = validateRuleCreate(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    await ensureTables(pool);
    const x = v.value;
    const r = await pool.query(
      `INSERT INTO pricing_rules (order_type, rule_type, label_fa, fee_amount, min_price, max_price, is_active, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
       RETURNING *`,
      [x.orderType, x.ruleType, x.labelFa, x.ruleType === 'flat_fee' ? x.feeAmount : null, x.ruleType === 'price_limits' ? x.minPrice : null,
        x.ruleType === 'price_limits' ? x.maxPrice : null, x.isActive, x.note || null, req.user.id]
    );
    res.status(201).json({ rule: serializeRule(r.rows[0]) });
  } catch (err) {
    if (err && err.code === '23503') return res.status(400).json({ error: 'نوع سفارش نامعتبر است.' });
    sendError(res, err, 'خطا در ساخت قاعده‌ی قیمت‌گذاری:');
  }
});

// PUT /api/admin/pricing/rules/:id  { labelFa?, feeAmount?, minPrice?, maxPrice?, note? }
// فقط سفارش‌های «بعدی» از مقدار جدید استفاده می‌کنند؛ سفارش‌های ثبت‌شده قیمت اصلی خود را (pricing_snapshot) نگه می‌دارند.
router.put('/rules/:id', async (req, res) => {
  try {
    const out = await withTransaction(async (db) => {
      await ensureTables(db);
      const cur = (await db.query('SELECT * FROM pricing_rules WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) return { status: 404, body: { error: 'قاعده‌ی قیمت‌گذاری پیدا نشد.' } };
      const v = validateRuleUpdate(req.body, cur);
      if (!v.ok) return { status: 400, body: { error: v.error } };
      const map = { labelFa: 'label_fa', feeAmount: 'fee_amount', minPrice: 'min_price', maxPrice: 'max_price', note: 'note' }; // فهرست سفید ستون‌ها
      const sets = [];
      const params = [cur.id];
      for (const [k, col] of Object.entries(map)) {
        if (v.value[k] !== undefined) { params.push(v.value[k]); sets.push(`${col} = $${params.length}`); }
      }
      params.push(req.user.id);
      const r = await db.query(`UPDATE pricing_rules SET ${sets.join(', ')}, updated_by = $${params.length}, updated_at = now() WHERE id = $1 RETURNING *`, params);
      return { status: 200, body: { rule: serializeRule(r.rows[0]) } };
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    sendError(res, err, 'خطا در ویرایش قاعده‌ی قیمت‌گذاری:');
  }
});

function setActive(active) {
  return async (req, res) => {
    try {
      const out = await withTransaction(async (db) => {
        await ensureTables(db);
        const cur = (await db.query('SELECT * FROM pricing_rules WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
        if (!cur) return { status: 404, body: { error: 'قاعده‌ی قیمت‌گذاری پیدا نشد.' } };
        if (cur.is_active === active) return { status: 200, body: { rule: serializeRule(cur), changed: false } };
        if (active) {
          const other = await db.query(
            'SELECT id FROM pricing_rules WHERE order_type = $1 AND rule_type = $2 AND is_active = true AND id <> $3',
            [cur.order_type, cur.rule_type, cur.id]
          );
          if (other.rows.length > 0) return { status: 409, body: { error: MSG_ACTIVE_CONFLICT, code: 'ACTIVE_RULE_CONFLICT' } };
        }
        const r = await db.query('UPDATE pricing_rules SET is_active = $2, updated_by = $3, updated_at = now() WHERE id = $1 RETURNING *', [cur.id, active, req.user.id]);
        return { status: 200, body: { rule: serializeRule(r.rows[0]), changed: true } };
      });
      res.status(out.status).json(out.body);
    } catch (err) {
      // رقابت هم‌زمان دو فعال‌سازی: ایندکس یکتای جزئی دیتابیس مانع می‌شود → ۴۰۹
      sendError(res, err, 'خطا در تغییر وضعیت قاعده‌ی قیمت‌گذاری:');
    }
  };
}
router.post('/rules/:id/activate', setActive(true));
router.post('/rules/:id/deactivate', setActive(false));

// GET /api/admin/pricing/preview?orderType=print&itemId=11 → کدام قاعده‌ها برای این اثر و نوع سفارش اعمال می‌شوند و مبلغ نهایی چقدر است
router.get('/preview', async (req, res) => {
  try {
    const { orderType, itemId } = req.query;
    if (!ORDER_TYPE_CODES.includes(orderType) || typeof itemId !== 'string' || !/^\d{1,9}$/.test(itemId)) {
      return res.status(400).json({ error: 'نوع سفارش یا شناسه‌ی اثر نامعتبر است.' });
    }
    await ensureTables(pool);
    const item = (await pool.query('SELECT * FROM items WHERE id = $1', [Number(itemId)])).rows[0];
    if (!item) return res.status(404).json({ error: 'اثر مورد نظر پیدا نشد.' });
    const limits = await getPriceLimits(pool);
    try {
      const ctx = await loadPricingContext(pool, orderType);
      const breakdown = computeBreakdown({ kind: orderType, item, feeRule: ctx.feeRule });
      return res.json({ available: true, quote: publicQuote(breakdown, ctx.orderType), appliedRules: breakdown.fees.map((f) => ({ id: f.ruleId, ruleType: f.ruleType, label: f.label, amount: f.amount })), limits: limits[orderType] });
    } catch (e) {
      if (e instanceof PricingError && ['ORDER_TYPE_INACTIVE', 'INVALID_ITEM_PRICE'].includes(e.code)) {
        return res.json({ available: false, reason: e.message, code: e.code, limits: limits[orderType] });
      }
      throw e;
    }
  } catch (err) {
    sendError(res, err, 'خطا در پیش‌نمایش قیمت:');
  }
});

module.exports = router;

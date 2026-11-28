const express = require('express');
const pool = require('../db/pool');
const { requireAuth } = require('../middleware/authMiddleware');
const { ensureTrackingCode } = require('../utils/trackingCode');

const router = express.Router();
router.use(requireAuth);

const COLS = `id, item_id, item_title, kind, amount, status, fulfillment_status, shipping_status, tracking_code,
              ref_id, created_at, paid_at, shipped_at, shipment_tracking_number,
              ship_name, ship_address, ship_phone, ship_postal_code`;

// هیچ‌وقت admin_notes یا تاریخچه‌ی داخلی به مشتری داده نمی‌شود
function serialize(r, withShipping) {
  const o = {
    id: r.id,
    itemId: r.item_id,
    title: r.item_title,
    kind: r.kind,
    amount: r.amount,
    paymentStatus: r.status,
    fulfillmentStatus: r.fulfillment_status,
    shippingStatus: r.shipping_status,
    trackingCode: r.tracking_code || null,
    refId: r.ref_id,
    createdAt: r.created_at,
    paidAt: r.paid_at,
    shippedAt: r.shipped_at || null,
    postalTrackingNumber: r.shipment_tracking_number || null,
  };
  if (withShipping && r.kind === 'print') {
    o.shipName = r.ship_name;
    o.shipAddress = r.ship_address;
    o.shipPhone = r.ship_phone;
    o.shipPostalCode = r.ship_postal_code || null; // سفارش‌های قدیمی کد پستی ندارند
  }
  return o;
}

// سفارش قدیمی بدون کد رهگیری: هنگام اولین مشاهده‌ی صاحبش کد می‌گیرد
async function fillMissingCode(row) {
  if (row.tracking_code) return row;
  try { row.tracking_code = await ensureTrackingCode(row.id); } catch (err) { console.error('ساخت کد رهگیری ناموفق بود:', err.message); }
  return row;
}

// GET /api/my-orders — فقط سفارش‌های خودِ کاربر (buyer_id از نشست سرور می‌آید، نه از درخواست)
router.get('/', async (req, res) => {
  try {
    const r = await pool.query(`SELECT ${COLS} FROM orders WHERE buyer_id = $1 ORDER BY created_at DESC LIMIT 200`, [req.user.id]);
    const rows = [];
    for (const row of r.rows) rows.push(await fillMissingCode(row));
    res.json({ orders: rows.map((x) => serialize(x, false)) });
  } catch (err) {
    console.error('خطا در دریافت سفارش‌های من:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// GET /api/my-orders/:id — جزئیات؛ اگر سفارش مال کاربر دیگری باشد همان ۴۰۴ سفارش ناموجود برمی‌گردد
router.get('/:id', async (req, res) => {
  try {
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    const r = await pool.query(`SELECT ${COLS} FROM orders WHERE id = $1 AND buyer_id = $2`, [req.params.id, req.user.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    res.json({ order: serialize(await fillMissingCode(r.rows[0]), true) });
  } catch (err) {
    console.error('خطا در دریافت جزئیات سفارش:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;

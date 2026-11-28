const express = require('express');
const pool = require('../db/pool');
const { withTransaction } = require('../db/tx');
const { requireAuth, requireAdmin } = require('../middleware/authMiddleware');
const { ensureTrackingCode, normalizeTrackingCode } = require('../utils/trackingCode');
const { PAYMENT, FULFILLMENT, SHIPPING, checkFulfillmentChange, checkShippingChange, checkShippedAtChange, normalizeShipmentNumber } = require('../utils/orderStatus');

const router = express.Router();
// مجوز فقط در بک‌اند اعمال می‌شود (دکمه‌های فرانت امنیت نیستند)
router.use(requireAuth, requireAdmin);

router.param('id', (req, res, next, id) => {
  if (!/^\d{1,9}$/.test(id)) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
  next();
});

function serialize(r) {
  return {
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
    adminNotes: r.admin_notes || '',
    buyerId: r.buyer_id,
    buyerName: r.buyer_name || null,
    buyerEmail: r.buyer_email || null,
    shipName: r.ship_name,
    shipAddress: r.ship_address,
    shipPhone: r.ship_phone,
    shipPostalCode: r.ship_postal_code || null,
    // فاز ۴: قیمت و قاعده‌های اعمال‌شده «در لحظه‌ی خرید». سفارش‌های قدیمی (قبل از migration 003) pricing = null دارند و هرگز بازمحاسبه نمی‌شوند.
    baseAmount: r.base_amount == null ? null : Number(r.base_amount),
    feeAmount: r.base_amount == null ? null : Number(r.fee_amount || 0),
    pricing: r.pricing_snapshot || null,
  };
}

// GET /api/admin/orders?q=&payment=&fulfillment=&shipping=&limit=&offset=
router.get('/', async (req, res) => {
  try {
    const where = [];
    const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    const { payment, fulfillment, shipping } = req.query;
    if (payment !== undefined && payment !== '') {
      if (!PAYMENT.includes(payment)) return res.status(400).json({ error: 'فیلتر وضعیت پرداخت نامعتبر است.' });
      add('o.status = ?', payment);
    }
    if (fulfillment !== undefined && fulfillment !== '') {
      if (!FULFILLMENT.includes(fulfillment)) return res.status(400).json({ error: 'فیلتر وضعیت اجرا نامعتبر است.' });
      add('o.fulfillment_status = ?', fulfillment);
    }
    if (shipping !== undefined && shipping !== '') {
      if (!SHIPPING.includes(shipping)) return res.status(400).json({ error: 'فیلتر وضعیت ارسال نامعتبر است.' });
      add('o.shipping_status = ?', shipping);
    }
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q) {
      const code = normalizeTrackingCode(q);
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      params.push(like);
      const l = `$${params.length}`;
      let cond = `o.item_title ILIKE ${l} OR u.name ILIKE ${l} OR u.email ILIKE ${l} OR o.shipment_tracking_number ILIKE ${l} OR o.tracking_code ILIKE ${l}`;
      if (/^\d{1,9}$/.test(q)) { params.push(Number(q)); cond += ` OR o.id = $${params.length}`; }
      if (code) { params.push(code); cond += ` OR o.tracking_code = $${params.length}`; }
      where.push(`(${cond})`);
    }
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await pool.query(`SELECT COUNT(*)::int AS n FROM orders o LEFT JOIN users u ON u.id = o.buyer_id ${clause}`, params);
    const rows = await pool.query(
      `SELECT o.*, u.name AS buyer_name, u.email AS buyer_email
         FROM orders o LEFT JOIN users u ON u.id = o.buyer_id
         ${clause} ORDER BY o.created_at DESC, o.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    );
    res.json({ orders: rows.rows.map(serialize), total: total.rows[0].n, limit, offset });
  } catch (err) {
    console.error('خطا در دریافت سفارش‌ها (ادمین):', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

async function loadOrder(id, db = pool, lock = false) {
  const r = await db.query(
    `SELECT o.*, u.name AS buyer_name, u.email AS buyer_email
       FROM orders o LEFT JOIN users u ON u.id = o.buyer_id WHERE o.id = $1${lock ? ' FOR UPDATE OF o' : ''}`,
    [id]
  );
  return r.rows[0] || null;
}

// GET /api/admin/orders/:id — جزئیات کامل + تاریخچه‌ی تغییرها
router.get('/:id', async (req, res) => {
  try {
    const row = await loadOrder(req.params.id);
    if (!row) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    if (!row.tracking_code) { row.tracking_code = await ensureTrackingCode(row.id); }
    const h = await pool.query(
      `SELECT h.field, h.old_value, h.new_value, h.created_at, u.name AS changed_by_name
         FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.order_id = $1 ORDER BY h.created_at DESC, h.id DESC LIMIT 200`,
      [row.id]
    );
    res.json({
      order: serialize(row),
      history: h.rows.map((x) => ({ field: x.field, oldValue: x.old_value, newValue: x.new_value, at: x.created_at, by: x.changed_by_name || null })),
    });
  } catch (err) {
    console.error('خطا در دریافت جزئیات سفارش (ادمین):', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// POST /api/admin/orders/:id — { fulfillmentStatus?, shippingStatus?, postalTrackingNumber?, shippedAt?, adminNotes? }
// (POST به‌جای PATCH چون تنظیمات CORS فعلی PATCH را مجاز نمی‌کند.) هر تغییر در order_status_history ثبت می‌شود.
router.post('/:id', async (req, res) => {
  const b = req.body || {};
  try {
    const result = await withTransaction(async (db) => {
      const order = await loadOrder(req.params.id, db, true);
      if (!order) return { status: 404, error: 'سفارش پیدا نشد.' };

      const changes = []; // [field, old, new]
      const sets = [];
      const params = [order.id];
      const set = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };

      // وضعیت نهایی پیشنهادی: هر بررسی با وضعیت حاصل از کل درخواست انجام می‌شود، نه فقط با وضعیت اولیه
      for (const [key, list, msg] of [['fulfillmentStatus', FULFILLMENT, 'وضعیت اجرا نامعتبر است.'], ['shippingStatus', SHIPPING, 'وضعیت ارسال نامعتبر است.']]) {
        if (b[key] !== undefined && (typeof b[key] !== 'string' || !list.includes(b[key]))) return { status: 400, error: msg };
      }
      const finalFulfillment = b.fulfillmentStatus !== undefined ? b.fulfillmentStatus : order.fulfillment_status;
      const finalShipping = b.shippingStatus !== undefined ? b.shippingStatus : order.shipping_status;

      if (b.fulfillmentStatus !== undefined) {
        const err = checkFulfillmentChange(order, b.fulfillmentStatus, finalShipping);
        if (err) return { status: 400, error: err };
        if (b.fulfillmentStatus !== order.fulfillment_status) {
          set('fulfillment_status', b.fulfillmentStatus);
          changes.push(['fulfillment_status', order.fulfillment_status, b.fulfillmentStatus]);
        }
      }
      if (b.shippingStatus !== undefined) {
        const err = checkShippingChange(order, b.shippingStatus, finalFulfillment);
        if (err) return { status: 400, error: err };
        if (b.shippingStatus !== order.shipping_status) {
          set('shipping_status', finalShipping);
          set('shipped', ['shipped', 'delivered'].includes(finalShipping)); // سازگاری با ستون و صفحه‌ی قدیمی «ارسال شد»
          changes.push(['shipping_status', order.shipping_status, finalShipping]);
        }
      }
      // تاریخ ارسال: یک تصمیم واحد بر اساس وضعیت ارسال نهایی
      const oldShippedAt = order.shipped_at ? new Date(order.shipped_at).toISOString() : null;
      let newShippedAt = oldShippedAt;
      if (b.shippedAt !== undefined) {
        if (order.kind !== 'print') return { status: 400, error: 'سفارش دیجیتال تاریخ ارسال ندارد.' };
        let when = null;
        if (b.shippedAt !== null && b.shippedAt !== '') {
          const d = typeof b.shippedAt === 'string' ? new Date(b.shippedAt) : null;
          if (!d || Number.isNaN(d.getTime())) return { status: 400, error: 'تاریخ ارسال نامعتبر است.' };
          if (d.getTime() > Date.now() + 24 * 3600 * 1000) return { status: 400, error: 'تاریخ ارسال نمی‌تواند در آینده باشد.' };
          when = d.toISOString();
        }
        const err = checkShippedAtChange(order, finalShipping, when);
        if (err) return { status: 400, error: err };
        newShippedAt = when;
      } else if (finalShipping !== order.shipping_status) {
        if (finalShipping === 'shipped' && !oldShippedAt) newShippedAt = new Date().toISOString();
        if (finalShipping === 'awaiting') newShippedAt = null; // بازگشت به «در انتظار ارسال»: تاریخ قبلی دیگر معتبر نیست
      }
      if (newShippedAt !== oldShippedAt) {
        set('shipped_at', newShippedAt);
        changes.push(['shipped_at', oldShippedAt, newShippedAt]);
      }
      if (b.postalTrackingNumber !== undefined) {
        if (order.kind !== 'print') return { status: 400, error: 'سفارش دیجیتال شماره‌ی رهگیری پستی ندارد.' };
        const n = normalizeShipmentNumber(b.postalTrackingNumber);
        if (!n.ok) return { status: 400, error: n.error };
        if (n.value !== (order.shipment_tracking_number || null)) {
          set('shipment_tracking_number', n.value);
          changes.push(['shipment_tracking_number', order.shipment_tracking_number || null, n.value]);
        }
      }
      if (b.adminNotes !== undefined) {
        if (typeof b.adminNotes !== 'string' || b.adminNotes.length > 2000) return { status: 400, error: 'یادداشت داخلی باید متن و حداکثر ۲۰۰۰ نویسه باشد.' };
        const notes = b.adminNotes.trim() || null;
        if (notes !== (order.admin_notes || null)) {
          set('admin_notes', notes);
          changes.push(['admin_notes', null, '(یادداشت داخلی تغییر کرد)']); // متن یادداشت در تاریخچه تکرار نمی‌شود
        }
      }
      if (sets.length === 0) return { status: 200, noop: true, order };
      set('updated_at', new Date().toISOString());
      await db.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = $1`, params);
      for (const [field, oldV, newV] of changes) {
        await db.query(
          'INSERT INTO order_status_history (order_id, field, old_value, new_value, changed_by) VALUES ($1, $2, $3, $4, $5)',
          [order.id, field, oldV, newV, req.user.id]
        );
      }
      return { status: 200, order: await loadOrder(order.id, db) };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ order: serialize(result.order), changed: !result.noop });
  } catch (err) {
    console.error('خطا در به‌روزرسانی سفارش (ادمین):', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;

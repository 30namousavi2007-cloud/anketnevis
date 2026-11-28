const express = require('express');
const pool = require('../db/pool');
const { requireAuth, requireAuthor } = require('../middleware/authMiddleware');
const { withTransaction } = require('../db/tx');
const { checkShippingChange } = require('../utils/orderStatus');

const router = express.Router();

// همه‌ی مسیرهای این فایل فقط برای نویسنده‌ها و ادمین‌اند
router.use(requireAuth, requireAuthor);

function serializePrintOrder(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    title: row.item_title,
    amount: row.amount,
    refId: row.ref_id,
    paidAt: row.paid_at,
    shipped: row.shipped,
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
    shipName: row.ship_name,
    shipAddress: row.ship_address,
    shipPhone: row.ship_phone,
    shipPostalCode: row.ship_postal_code || null, // سفارش‌های قدیمی کد پستی ندارند
  };
}

// GET /api/orders/print
//  - نویسنده: سفارش‌های چاپیِ پرداخت‌شده‌ی آثار خودش
//  - ادمین: همه‌ی سفارش‌های چاپیِ پرداخت‌شده
router.get('/print', async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const result = await pool.query(
      `SELECT o.*, b.name AS buyer_name, b.email AS buyer_email
         FROM orders o
         LEFT JOIN users b ON b.id = o.buyer_id
        WHERE o.kind = 'print' AND o.status = 'paid'
          AND ($1::boolean OR o.seller_id = $2)
        ORDER BY o.shipped ASC, o.paid_at DESC`,
      [isAdmin, req.user.id]
    );
    res.json({ orders: result.rows.map(serializePrintOrder) });
  } catch (err) {
    console.error('خطا در دریافت سفارش‌های چاپی:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// POST /api/orders/:id/shipped  { shipped: true | false }  → علامت‌گذاری «ارسال شد» (دکمه‌ی قدیمی نویسنده/ادمین)
// این مسیر باید همان قواعد فاز ۳ را رعایت کند (پرداخت‌شده، چاپی، لغونشده، انتقال‌های مجاز)، همه‌چیز در یک تراکنش انجام شود
// و هر تغییر در order_status_history ثبت شود. اگر migration فاز ۳ هنوز اجرا نشده (ستون shipping_status نیست)،
// رفتار قدیمیِ ساده حفظ می‌شود تا دکمه از کار نیفتد.
router.post('/:id/shipped', async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
  try {
    const want = req.body?.shipped !== false;
    const isAdmin = req.user.role === 'admin';
    const out = await withTransaction(async (db) => {
      const r = await db.query(
        `SELECT * FROM orders
          WHERE id = $1 AND kind = 'print' AND status = 'paid' AND ($2::boolean OR seller_id = $3)
          FOR UPDATE`,
        [req.params.id, isAdmin, req.user.id]
      );
      const o = r.rows[0];
      if (!o) return { status: 404, error: 'سفارش پیدا نشد.' };

      if (o.shipping_status === undefined) { // پیش از migration فاز ۳
        await db.query('UPDATE orders SET shipped = $1 WHERE id = $2', [want, o.id]);
        return { status: 200, body: { id: o.id, shipped: want } };
      }

      // سفارش چاپیِ پرداخت‌شده‌ای که وضعیت ارسالش هنوز not_applicable مانده، عملاً «در انتظار ارسال» است
      const cur = o.shipping_status === 'not_applicable' ? 'awaiting' : o.shipping_status;
      let next = cur;
      if (want) {
        if (!['shipped', 'delivered'].includes(cur)) {
          const err = checkShippingChange({ ...o, shipping_status: cur }, 'shipped');
          if (err) return { status: 400, error: err };
          next = 'shipped';
        }
      } else if (cur === 'shipped') {
        if (o.fulfillment_status === 'completed') return { status: 409, error: 'سفارش تکمیل‌شده را نمی‌توان به حالت «ارسال‌نشده» برگرداند.' };
        next = 'awaiting';
      } else if (cur === 'delivered' || cur === 'delivery_failed') {
        return { status: 409, error: 'وضعیت این سفارش (تحویل‌شده یا تحویل‌ناموفق) را فقط از پنل مدیریت سفارش‌ها می‌توان تغییر داد.' };
      }

      const nowShipped = ['shipped', 'delivered'].includes(next);
      const oldAt = o.shipped_at ? new Date(o.shipped_at).toISOString() : null;
      let newAt = oldAt;
      if (next === 'shipped' && !oldAt) newAt = new Date().toISOString();
      if (next === 'awaiting') newAt = null;
      if (next === o.shipping_status && newAt === oldAt && nowShipped === Boolean(o.shipped)) {
        return { status: 200, body: { id: o.id, shipped: nowShipped } }; // بدون تغییر
      }
      await db.query(
        'UPDATE orders SET shipping_status = $2, shipped = $3, shipped_at = $4, updated_at = $5 WHERE id = $1',
        [o.id, next, nowShipped, newAt, new Date().toISOString()]
      );
      if (next !== o.shipping_status) {
        await db.query(
          'INSERT INTO order_status_history (order_id, field, old_value, new_value, changed_by) VALUES ($1, $2, $3, $4, $5)',
          [o.id, 'shipping_status', o.shipping_status, next, req.user.id]
        );
      }
      if (newAt !== oldAt) {
        await db.query(
          'INSERT INTO order_status_history (order_id, field, old_value, new_value, changed_by) VALUES ($1, $2, $3, $4, $5)',
          [o.id, 'shipped_at', oldAt, newAt, req.user.id]
        );
      }
      return { status: 200, body: { id: o.id, shipped: nowShipped } };
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.json(out.body);
  } catch (err) {
    console.error('خطا در تغییر وضعیت ارسال:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;

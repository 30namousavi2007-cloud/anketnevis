const express = require('express');
const pool = require('../db/pool');
const { normalizeTrackingCode } = require('../utils/trackingCode');

const router = express.Router();

// GET /api/tracking/:code  — عمومی (بدون ورود)، با محدودیت تعداد درخواست در server.js.
// فقط حداقل اطلاعات برمی‌گردد: هرگز آدرس، تلفن، ایمیل، نام خریدار، عنوان اثر، یادداشت داخلی یا اطلاعات پرداخت.
router.get('/:code', async (req, res) => {
  const notFound = () => res.status(404).json({ error: 'سفارشی با این کد رهگیری پیدا نشد.' });
  try {
    const code = normalizeTrackingCode(req.params.code);
    if (!code) return res.status(400).json({ error: 'کد رهگیری نامعتبر است. قالب درست مثل AN-XXXXXXXXXX است.' });
    const r = await pool.query(
      `SELECT kind, status, fulfillment_status, shipping_status, created_at, shipped_at, shipment_tracking_number
         FROM orders WHERE tracking_code = $1`,
      [code]
    );
    const o = r.rows[0];
    if (!o) return notFound();
    res.json({
      order: {
        orderType: o.kind,
        paymentStatus: o.status,
        fulfillmentStatus: o.fulfillment_status,
        shippingStatus: o.shipping_status,
        createdAt: o.created_at,
        shippedAt: o.shipped_at || null,
        // شماره‌ی رهگیری پستی را ادمین دستی ثبت کرده؛ دریافت خودکار از پست وجود ندارد
        postalTrackingNumber: o.shipment_tracking_number || null,
      },
    });
  } catch (err) {
    console.error('خطا در پیگیری سفارش:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;

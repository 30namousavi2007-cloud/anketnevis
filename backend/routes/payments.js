const express = require('express');
const pool = require('../db/pool');
const { withTransaction } = require('../db/tx');
const { requireAuth } = require('../middleware/authMiddleware');
const { userHasAccess } = require('../utils/access');
const zarinpal = require('../utils/zarinpal');
const { sendPrintOrderEmail } = require('../utils/mailer');
const { toEnglishDigits, validatePostalCode } = require('../utils/postalCode');
const { ensureTrackingCode } = require('../utils/trackingCode');
const { createCheckoutOrder } = require('../utils/checkout');

const router = express.Router();

// اطلاعات ارسال سفارش چاپی را بررسی و پاکسازی می‌کند
function parseShipping(body) {
  const name = String(body?.name || '').trim();
  const address = String(body?.address || '').trim();
  const phone = toEnglishDigits(body?.phone || '').replace(/[\s\-()]/g, '');

  if (name.length < 3 || name.length > 120) return { error: 'نام و نام خانوادگی گیرنده را کامل وارد کنید.' };
  if (address.length < 15 || address.length > 1000) return { error: 'آدرس را کامل وارد کنید (استان، شهر، خیابان و پلاک).' };
  if (!/^\+?\d{8,15}$/.test(phone)) return { error: 'شماره تماس معتبر نیست.' };
  const postal = validatePostalCode(body?.postalCode);
  if (!postal.ok) return { error: postal.error };
  return { shipping: { name, address, phone, postalCode: postal.value } };
}

// آدرسی که زرین‌پال بعد از پرداخت کاربر را به آن برمی‌گرداند (باید روی همین بک‌اند باشد)
function callbackUrl() {
  const base = (process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/+$/, '');
  return `${base}/api/payments/callback`;
}

// POST /api/payments/checkout  { itemId, kind: 'digital' | 'print', shipping?: { name, address, phone, postalCode }, expectedAmount?: number }
// → { paymentUrl }   (فرانت کاربر را به paymentUrl هدایت می‌کند)
// مبلغ همیشه از دیتابیس محاسبه می‌شود (قیمت اثر + قاعده‌های فعال قیمت‌گذاری)، نه از درخواست کاربر.
// expectedAmount (اختیاری) فقط با مبلغ محاسبه‌شده مقایسه می‌شود؛ اگر نخواند ۴۰۹ با کد PRICE_CHANGED برمی‌گردد.
router.post('/checkout', requireAuth, async (req, res) => {
  try {
    const result = await createCheckoutOrder({
      withTransaction,
      userHasAccess,
      parseShipping,
      user: req.user,
      body: req.body,
    });
    if (!result.ok) return res.status(result.status).json(result.body);
    const { order } = result;
    const orderId = order.id;
    // کد رهگیری امن (سمت سرور). اگر migration فاز ۳ هنوز اجرا نشده باشد، خرید خراب نمی‌شود؛ کد بعداً هنگام مشاهده ساخته می‌شود.
    try { await ensureTrackingCode(orderId); } catch (err) { console.error('ساخت کد رهگیری هنگام ثبت سفارش ناموفق بود:', err.message); }

    try {
      // مبلغ ارسالی به درگاه همان مبلغ محاسبه‌شده و ذخیره‌شده‌ی سفارش است (تومان؛ زرین‌پال ×۱۰ می‌کند)
      const payment = await zarinpal.requestPayment({
        amountToman: order.amount,
        callbackUrl: callbackUrl(),
        description: `${order.kind === 'print' ? 'نسخه‌ی چاپی' : 'نسخه‌ی دیجیتال'} «${order.title}»`.slice(0, 400),
        email: req.user.email,
      });
      await pool.query('UPDATE orders SET authority = $1 WHERE id = $2', [payment.authority, orderId]);
      res.json({ paymentUrl: payment.url, orderId });
    } catch (gatewayErr) {
      console.error('خطا در اتصال به درگاه پرداخت:', gatewayErr);
      await pool.query("UPDATE orders SET status = 'failed' WHERE id = $1", [orderId]);
      res.status(502).json({ error: 'اتصال به درگاه پرداخت برقرار نشد. کمی بعد دوباره تلاش کنید.' });
    }
  } catch (err) {
    console.error('خطا در شروع پرداخت:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// GET /api/payments/callback?Authority=...&Status=OK|NOK
// کاربر بعد از پرداخت با مرورگرش به این آدرس می‌آید. پرداخت همیشه از خود زرین‌پال تأیید (verify) می‌شود؛
// Status در آدرس (چه OK چه NOK) اعتبار ندارد. بعد کاربر به سایت برمی‌گردد.
router.get('/callback', async (req, res) => {
  const client = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  const back = (state, order) => {
    const params = new URLSearchParams({ payment: state });
    if (order) {
      params.set('order', String(order.id));
      params.set('kind', order.kind);
      if (order.item_id) params.set('item', String(order.item_id));
    }
    res.redirect(`${client}/?${params.toString()}`);
  };

  try {
    // Status در آدرس را مرورگر می‌فرستد و قابل اعتماد نیست؛ فقط پاسخ verify خودِ زرین‌پال تعیین‌کننده است.
    // (کاربر ممکن است در درگاه «انصراف» بزند و با همان authority دوباره پرداخت کند، پس Status=NOK هرگز سفارش را failed نمی‌کند.)
    const authority = req.query.Authority;
    if (typeof authority !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(authority)) return back('failed');

    const found = await pool.query('SELECT * FROM orders WHERE authority = $1', [authority]);
    const order = found.rows[0];
    if (!order) return back('failed');

    // کاربر صفحه را رفرش کرده یا برای بار دوم آمده: دوباره verify نکن، ایمیل هم دوباره نرود
    if (order.status === 'paid') return back('ok', order);

    // فاز ۴: اگر سفارش ریز قیمت دارد، جمع آن باید با مبلغ ذخیره‌شده بخواند (محافظ دوم در کنار CHECK دیتابیس).
    // ناسازگاری یعنی داده‌ی خراب؛ به درگاه تأیید فرستاده نمی‌شود و سفارش دست‌نخورده می‌ماند.
    if (order.base_amount != null && Number(order.base_amount) + Number(order.fee_amount || 0) !== Number(order.amount)) {
      console.error(`ناسازگاری مبلغ در سفارش ${order.id}: تأیید پرداخت انجام نشد.`);
      return back('error', order);
    }

    // سفارش pending (یا failed قدیمی که authority دارد؛ مثلاً از نسخه‌ی قبلی که Status=NOK را باور می‌کرد) از زرین‌پال تأیید می‌شود.
    // مبلغ همیشه همان مبلغ ذخیره‌شده‌ی سفارش است (نه مبلغی که مرورگر بفرستد).
    let verification;
    try {
      verification = await zarinpal.verifyPayment({ amountToman: Number(order.amount), authority });
    } catch (verifyErr) {
      // مشکل شبکه: وضعیت سفارش دست نمی‌خورد تا با بازگشت دوباره‌ی کاربر یا رفرش، دوباره تلاش شود
      console.error('خطا در تأیید پرداخت:', verifyErr.message);
      return back('error', order);
    }
    if (verification.inconclusive) {
      console.error('پاسخ نامعتبر یا ناقص از درگاه هنگام تأیید پرداخت (سفارش بدون تغییر ماند).');
      return back('error', order);
    }
    if (!verification.ok) {
      // درگاه پرداخت را تأیید نکرد (انصراف، پرداخت‌نشده یا مبلغ نامطابق). وضعیت دیتابیس عمداً تغییر نمی‌کند
      // تا اگر کاربر بعداً با همان authority پرداخت کرد، verify بعدی بتواند موفق شود. فقط به کاربر «ناموفق» نشان داده می‌شود.
      return back('failed', order);
    }

    // انتقال اتمیک: پرداخت، وضعیت اولیه‌ی ارسال/اجرا و ردیف‌های تاریخچه همه در «یک» تراکنش انجام می‌شوند.
    // فقط درخواستی که واقعاً سفارش را paid می‌کند (outcome === 'paid') ایمیل می‌فرستد؛ ایمیل بعد از COMMIT می‌رود.
    // اگر تراکنش خطا بدهد، هر دو (پرداخت و تاریخچه) برگردانده می‌شوند و سفارش دست‌نخورده می‌ماند (کاربر «error» می‌بیند
    // و با رفرش دوباره verify می‌شود؛ پول از دست نمی‌رود چون verify تکرارپذیر است).
    let result;
    try {
      result = await markOrderPaid(order.id, verification.refId);
    } catch (txErr) {
      console.error('ثبت پرداخت موفق (تراکنش) ناموفق بود؛ سفارش بدون تغییر ماند:', txErr.message);
      return back('error', order);
    }
    if (result.outcome === 'already_paid') return back('ok', order); // درخواست هم‌زمان دیگری زودتر paid کرده
    if (result.outcome !== 'paid') return back('error', order);
    if (result.order.kind === 'print') {
      notifyPrintOrder(result.order).catch((err) => console.error('خطا در ارسال ایمیل سفارش چاپی:', err));
    }
    return back('ok', order);
  } catch (err) {
    console.error('خطا در برگشت از درگاه:', err);
    return back('error');
  }
});

// بازیگر سیستمی در تاریخچه: ستون changed_by عمداً NULL می‌ماند (کاربر واقعی نیست؛ شناسه‌ی ساختگی هم ساخته نمی‌شود تا کلید خارجی نقض نشود).
// NULL یعنی «تغییر خودکار سیستم (callback درگاه پرداخت)». فقط وضعیت‌ها در تاریخچه می‌روند؛
// authority، ref_id، ایمیل، آدرس و تلفن هرگز در تاریخچه نوشته نمی‌شوند.
const SYSTEM_ACTOR = null;

// پرداخت موفق را در یک تراکنش ثبت می‌کند. خروجی: { outcome, order, historyRecorded }
//  outcome: 'paid' (همین درخواست paid کرد) | 'already_paid' (قبلاً paid بوده) | 'not_payable' (وضعیت دیگر)
// قفل ردیف (FOR UPDATE) درخواست‌های هم‌زمان را پشت سر هم می‌چیند؛ درخواست دوم paid می‌بیند و هیچ تاریخچه‌ای نمی‌نویسد.
async function markOrderPaid(orderId, refId) {
  return withTransaction(async (db) => {
    const locked = await db.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const cur = locked.rows[0] && { ...locked.rows[0] }; // نسخه‌ی مستقل؛ مقادیر «قبلی» برای تاریخچه نباید با UPDATE عوض شوند
    if (!cur) return { outcome: 'not_payable', order: null, historyRecorded: false };
    if (cur.status === 'paid') return { outcome: 'already_paid', order: cur, historyRecorded: false };
    if (!['pending', 'failed'].includes(cur.status)) return { outcome: 'not_payable', order: cur, historyRecorded: false };

    const updated = await db.query(
      `UPDATE orders SET status = 'paid', ref_id = $2, paid_at = now()
        WHERE id = $1 AND status IN ('pending', 'failed')
        RETURNING *`,
      [cur.id, refId]
    );
    const paid = updated.rows[0];
    if (!paid) return { outcome: 'already_paid', order: cur, historyRecorded: false };

    // migration فاز ۳ اجرا شده؟ (ستون‌ها در SELECT * هستند). داخل تراکنش PostgreSQL نمی‌شود کوئری ناموفق را try/catch کرد
    // (تراکنش خراب می‌شود)، پس وجود ستون‌ها از ردیف قفل‌شده تشخیص داده می‌شود.
    const hasPhase3 = cur.shipping_status !== undefined && cur.fulfillment_status !== undefined;
    if (!hasPhase3) {
      console.error('migration 002 اجرا نشده است: پرداخت ثبت شد ولی وضعیت اولیه و تاریخچه‌ی سفارش ثبت نشد.');
      return { outcome: 'paid', order: paid, historyRecorded: false };
    }
    // جدول تاریخچه «پیش از» هر تغییر در وضعیت ارسال/اجرا بررسی می‌شود: اگر نباشد، فقط پرداخت ثبت می‌شود و
    // وضعیت اولیه عمداً دست نمی‌خورد تا تغییری بدون ردیف تاریخچه‌ی متناظر ایجاد نشود.
    const reg = await db.query("SELECT to_regclass('public.order_status_history') AS t");
    if (reg.rows[0]?.t == null) {
      console.error('هشدار: جدول order_status_history وجود ندارد (migration 002 ناقص است): پرداخت ثبت شد ولی وضعیت ارسال/اجرا تغییر نکرد و تاریخچه ثبت نشد.');
      return { outcome: 'paid', order: paid, historyRecorded: false };
    }

    // وضعیت اولیه: فقط از مقدار پیش‌فرض ‌اولیه تغییر می‌کند؛ اگر ادمین قبلاً چیزی را عوض کرده باشد (مثلاً لغو)، دست نمی‌خورد.
    const changes = [['payment_status', cur.status, 'paid']];
    let nextShipping = cur.shipping_status;
    let nextFulfillment = cur.fulfillment_status;
    if (cur.kind === 'print' && cur.shipping_status === 'not_applicable') nextShipping = 'awaiting';
    if (cur.kind === 'digital' && cur.fulfillment_status === 'pending') nextFulfillment = 'completed';
    if (nextShipping !== cur.shipping_status) changes.push(['shipping_status', cur.shipping_status, nextShipping]);
    if (nextFulfillment !== cur.fulfillment_status) changes.push(['fulfillment_status', cur.fulfillment_status, nextFulfillment]);

    if (changes.length > 1) {
      const u = await db.query(
        'UPDATE orders SET shipping_status = $2, fulfillment_status = $3, updated_at = now() WHERE id = $1 RETURNING *',
        [cur.id, nextShipping, nextFulfillment]
      );
      Object.assign(paid, u.rows[0] || { shipping_status: nextShipping, fulfillment_status: nextFulfillment });
    }
    for (const [field, oldV, newV] of changes) {
      await db.query(
        'INSERT INTO order_status_history (order_id, field, old_value, new_value, changed_by) VALUES ($1, $2, $3, $4, $5)',
        [cur.id, field, oldV, newV, SYSTEM_ACTOR]
      );
    }
    return { outcome: 'paid', order: paid, historyRecorded: true };
  });
}

// اطلاع‌رسانی ایمیلی سفارش چاپی به نویسنده‌ی اثر و همه‌ی ادمین‌ها (اگر ایمیل تنظیم باشد)
async function notifyPrintOrder(order) {
  const recipients = await pool.query(
    `SELECT DISTINCT email FROM users
      WHERE is_blocked = false AND (id = $1 OR role = 'admin')`,
    [order.seller_id]
  );
  const buyer = await pool.query('SELECT name, email FROM users WHERE id = $1', [order.buyer_id]);
  const emails = recipients.rows.map((r) => r.email);
  if (emails.length === 0) return;
  await sendPrintOrderEmail(emails, order, buyer.rows[0] || {});
}

// GET /api/payments/my  → خریدهای موفق کاربر واردشده
router.get('/my', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, item_id, item_title, kind, amount, ref_id, shipped, paid_at, ship_postal_code
         FROM orders
        WHERE buyer_id = $1 AND status = 'paid'
        ORDER BY paid_at DESC`,
      [req.user.id]
    );
    res.json({
      purchases: result.rows.map((r) => ({
        id: r.id,
        itemId: r.item_id,
        title: r.item_title,
        kind: r.kind,
        amount: r.amount,
        refId: r.ref_id,
        shipped: r.shipped,
        paidAt: r.paid_at,
        shipPostalCode: r.ship_postal_code || null,
      })),
    });
  } catch (err) {
    console.error('خطا در دریافت خریدها:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

// GET /api/payments/my/:id  → جزئیات یک سفارش پرداخت‌شده‌ی خودِ کاربر (برای صفحه‌ی پیگیری سفارش)
router.get('/my/:id', requireAuth, async (req, res) => {
  try {
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    const result = await pool.query(
      `SELECT id, item_id, item_title, kind, amount, ref_id, shipped, paid_at,
              ship_name, ship_address, ship_phone, ship_postal_code
         FROM orders
        WHERE id = $1 AND buyer_id = $2 AND status = 'paid'`,
      [req.params.id, req.user.id]
    );
    const r = result.rows[0];
    if (!r) return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    const order = {
      id: r.id,
      itemId: r.item_id,
      title: r.item_title,
      kind: r.kind,
      amount: r.amount,
      refId: r.ref_id,
      shipped: r.shipped,
      paidAt: r.paid_at,
    };
    if (r.kind === 'print') {
      order.shipName = r.ship_name;
      order.shipAddress = r.ship_address;
      order.shipPhone = r.ship_phone;
      order.shipPostalCode = r.ship_postal_code || null;
    }
    res.json({ order });
  } catch (err) {
    console.error('خطا در دریافت جزئیات سفارش:', err);
    res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
  }
});

module.exports = router;
module.exports.markOrderPaid = markOrderPaid;

require('dotenv').config();
require('./utils/checkEnv')();
const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const itemsRoutes = require('./routes/items');
const adminRoutes = require('./routes/admin');
const authorsRoutes = require('./routes/authors');
const paymentsRoutes = require('./routes/payments');
const ordersRoutes = require('./routes/orders');
const trackingRoutes = require('./routes/tracking');
const myOrdersRoutes = require('./routes/myOrders');
const adminOrdersRoutes = require('./routes/adminOrders');
const adminPricingRoutes = require('./routes/adminPricing');
const pricingRoutes = require('./routes/pricing');
const mediaRoutes = require('./routes/media');
const { allowedOrigins, securityHeaders, csrfGuard, rateLimit, emailKey } = require('./utils/security');
const compressJson = require('./utils/compressJson');

const app = express();
const PORT = process.env.PORT || 4000;

app.disable('x-powered-by');

// پشت پروکسی (Railway، Render، Nginx و ...) آی‌پی واقعی کاربر از هدر X-Forwarded-For می‌آید.
// بدون این تنظیم، محدودکننده‌ی درخواست همه‌ی کاربران را یک نفر می‌بیند. تعداد پروکسی‌ها: TRUST_PROXY (پیش‌فرض ۱ در production)
const trustProxy = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : '');
if (trustProxy !== '') app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true');

app.use(securityHeaders);
app.use(compressJson);
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowedOrigins().includes(origin)),
    credentials: true, // کوکی نشست
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Requested-With'],
    maxAge: 600,
  })
);
app.use(express.json({ limit: '100kb' }));
app.use(csrfGuard);

// ---------------------------------------------------------------------------
// محدودیت تعداد درخواست
// ---------------------------------------------------------------------------
const MIN = 60 * 1000;
const tooMany = 'تعداد درخواست‌های شما زیاد بود. چند دقیقه بعد دوباره تلاش کنید.';

app.use('/api', rateLimit({ windowMs: MIN, max: 300 }));

app.use('/api/auth/login', rateLimit({ windowMs: 15 * MIN, max: 10, message: tooMany }));
app.use('/api/auth/login', rateLimit({ windowMs: 15 * MIN, max: 10, keyFn: emailKey('login'), message: tooMany }));
app.use('/api/auth/verify-otp', rateLimit({ windowMs: 15 * MIN, max: 15, message: tooMany }));
app.use('/api/auth/verify-otp', rateLimit({ windowMs: 15 * MIN, max: 10, keyFn: emailKey('otp'), message: tooMany }));
app.use('/api/auth/resend-otp', rateLimit({ windowMs: 15 * MIN, max: 5, message: tooMany }));
app.use('/api/auth/resend-otp', rateLimit({ windowMs: 15 * MIN, max: 5, keyFn: emailKey('resend'), message: tooMany }));
app.use('/api/auth/forgot-password', rateLimit({ windowMs: 15 * MIN, max: 5, message: tooMany }));
app.use('/api/auth/forgot-password', rateLimit({ windowMs: 15 * MIN, max: 3, keyFn: emailKey('forgot'), message: tooMany }));
app.use('/api/auth/reset-password', rateLimit({ windowMs: 15 * MIN, max: 20, message: tooMany }));
app.use('/api/auth/reset-password', rateLimit({ windowMs: 15 * MIN, max: 10, keyFn: emailKey('reset'), message: tooMany }));
app.use('/api/auth/register', rateLimit({ windowMs: 60 * MIN, max: 10, message: tooMany }));
app.use('/api/auth/admin-setup', rateLimit({ windowMs: 60 * MIN, max: 5, message: tooMany }));

app.use('/api/payments/checkout', rateLimit({ windowMs: 10 * MIN, max: 20, message: tooMany }));
app.use('/api/payments/callback', rateLimit({ windowMs: 10 * MIN, max: 60, message: tooMany })); // هر فراخوانی ممکن است یک verify به درگاه بزند
// پیگیری عمومی سفارش: بدون ورود در دسترس است، پس محدودیت سخت‌گیرانه‌ی هر آی‌پی برای جلوگیری از حدس‌زدن کدها
app.use('/api/tracking', rateLimit({ windowMs: 10 * MIN, max: 30, message: tooMany }));
// قیمت‌های عمومی: بدون ورود در دسترس‌اند، پس محدودیت جدا دارند
app.use('/api/pricing', rateLimit({ windowMs: 10 * MIN, max: 120, message: tooMany }));
app.post('/api/items/:id/comments', rateLimit({ windowMs: 10 * MIN, max: 30, message: tooMany }));
app.post('/api/items/:id/rating', rateLimit({ windowMs: 10 * MIN, max: 60, message: tooMany }));
app.post('/api/items/:id/files', rateLimit({ windowMs: 60 * MIN, max: 30, message: tooMany }));
// فاز ۵: آپلود/حذف کاور (آپلود تا ۵ مگابایت در حافظه؛ پس سخت‌گیرانه محدود می‌شود)
app.post('/api/items/:id/cover', rateLimit({ windowMs: 10 * MIN, max: 30, message: tooMany }));
app.delete('/api/items/:id/cover', rateLimit({ windowMs: 10 * MIN, max: 30, message: tooMany }));
// پخش عمومی تصویر کاور (خارج از /api تا سهمیه‌ی API را مصرف نکند)
app.use('/media', rateLimit({ windowMs: MIN, max: 600 }));

// بررسی سلامت سرور
app.get('/api/health', (req, res) => {
  // ip: آی‌پیِ کاربر از دید سرور؛ برای اطمینان از درست بودن TRUST_PROXY (باید با آی‌پی واقعی خودتان یکی باشد)
  res.json({ status: 'ok', time: new Date().toISOString(), ip: req.ip });
});

app.use('/api/auth', authRoutes);
app.use('/api/items', itemsRoutes);
app.use('/api/admin/orders', adminOrdersRoutes); // قبل از adminRoutes تا مسیر دقیق‌تر اول بررسی شود
app.use('/api/admin/pricing', adminPricingRoutes); // فاز ۴: مدیریت قیمت‌گذاری (فقط ادمین؛ قبل از adminRoutes)
app.use('/api/admin', adminRoutes);
app.use('/api/authors', authorsRoutes);
app.use('/api/pricing', pricingRoutes); // فاز ۴: پیکربندی عمومی و ریز قیمت (فقط خواندنی)
app.use('/api/payments', paymentsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/tracking', trackingRoutes);
app.use('/api/my-orders', myOrdersRoutes);
app.use('/media', mediaRoutes); // فاز ۵: تصویر کاور آثر

// هندلر خطای ۴۰۴ برای مسیرهای ناشناخته
app.use((req, res) => {
  res.status(404).json({ error: 'مسیر مورد نظر پیدا نشد.' });
});

// هندلر خطای عمومی: جزئیات خطا هیچ‌وقت به کاربر نشان داده نمی‌شود
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'بدنه‌ی درخواست نامعتبر است.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'حجم درخواست بیش از حد مجاز است.' });
  console.error('خطای پیش‌بینی‌نشده:', err);
  res.status(500).json({ error: 'مشکلی در سرور پیش آمد.' });
});

process.on('unhandledRejection', (reason) => {
  console.error('unhandledRejection:', reason);
});

if (require.main === module) {
  // هنگام راه‌اندازی اتصال دیتابیس یک‌بار آزمایش می‌شود تا خطای گواهی TLS یا آدرس غلط همان لحظه در لاگ دیده شود
  const dbPool = require('./db/pool');
  dbPool
    .query('SELECT 1')
    .then(() => {
      console.log('✅ اتصال به دیتابیس برقرار است.');
      // فقط هشدار می‌دهد (رمز یا آدرس اتصال چاپ نمی‌شود): نقش اتصال باید بتواند RLS جدول order_status_history را دور بزند
      return require('./db/rlsCheck').checkRlsAccess(dbPool)
        .then((r) => (r.level === 'warn' ? console.warn('⚠️  RLS:', r.message) : console.log(`ℹ️  RLS: ${r.message}`)))
        .catch((err) => console.warn('بررسی نقش RLS انجام نشد:', err.code || 'خطا'));
    })
    .catch((err) => {
      console.error('❌ اتصال به دیتابیس برقرار نشد:', err.message);
      if (/self[- ]signed|unable to verify|certificate/i.test(err.message)) {
        console.error('   خطای گواهی TLS: گواهی ریشه‌ی دیتابیس را در DB_SSL_CA بگذارید، یا موقتاً DB_SSL_REJECT_UNAUTHORIZED=false تنظیم کنید.');
      }
    });

  app.listen(PORT, () => {
    console.log(`🚀 سرور آنکت‌نویس روی پورت ${PORT} اجرا شد`);
    console.log(`   http://localhost:${PORT}/api/health`);
  });
}

module.exports = app;

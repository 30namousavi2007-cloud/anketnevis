// فاز ۵: پخش عمومی تصویر کاور. کاور اثر برای همه‌ی بازدیدکنندگان (حتی بدون ورود) قابل نمایش است، مثل خودِ فهرست آثار.
// فایل از bucket خصوصی خوانده می‌شود؛ مسیر Storage هیچ‌وقت به کلاینت داده نمی‌شود.
// خارج از /api است تا صدها درخواست تصویر یک صفحه، سهمیه‌ی درخواست‌های API را مصرف نکند (محدودکننده‌ی جدا در server.js).
const express = require('express');
const crypto = require('crypto');
const pool = require('../db/pool');
const coverStorage = require('../utils/coverStorage');

const router = express.Router();

router.get('/covers/:id', async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).end();
  try {
    const row = (await pool.query('SELECT id, cover_image_path FROM items WHERE id = $1', [req.params.id])).rows[0];
    if (!row || !row.cover_image_path) return res.status(404).end();
    const mime = coverStorage.mimeForPath(row.cover_image_path);
    if (!mime) return res.status(404).end();
    const obj = await coverStorage.read(row.cover_image_path);
    if (obj.status !== 200) return res.status(404).end();

    const etag = `"${crypto.createHash('sha256').update(row.cover_image_path).digest('hex').slice(0, 24)}"`;
    res.setHeader('ETag', etag);
    // آدرس با پارامتر v (تغییر می‌کند وقتی کاور عوض شود) تا یک سال کش می‌شود؛ بدون v فقط ۵ دقیقه
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.setHeader('Content-Type', mime); // همیشه نوع تشخیص‌داده‌شده از مسیر (که از محتوای واقعی ساخته شده)، نه ادعای کاربر
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Content-Length', String(obj.buffer.length));
    res.status(200).end(obj.buffer);
  } catch (err) {
    console.error('خطا در پخش کاور:', err.code || err.name);
    if (!res.headersSent) res.status(502).end();
  }
});

module.exports = router;

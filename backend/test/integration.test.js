// تست یکپارچه‌ی مسیرهای حساس (دسترسی فایل، پرداخت، ورود، آپلود) با دیتابیس ساختگی در حافظه
// نوع دیتابیس = ساختگی (MOCK)، نه PostgreSQL/Supabase واقعی. BEGIN/COMMIT/ROLLBACK این mock بدون اثرند؛
// آزمایش rollback و قفل هم‌زمانی (شبیه‌سازی‌شده) در payment-atomicity.test.js است.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'));
process.env.JWT_SECRET = 'y'.repeat(40);
process.env.DATABASE_URL = 'postgres://u:p@localhost/db';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.UPLOAD_DIR = UPLOAD_DIR;
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

// ---------- دیتابیس ساختگی ----------
const users = {
  1: { id: 1, name: 'نویسنده', email: 'owner@x.ir', role: 'author', is_blocked: false },
  2: { id: 2, name: 'خریدار', email: 'buyer@x.ir', role: 'reader', is_blocked: false },
  3: { id: 3, name: 'غریبه', email: 'other@x.ir', role: 'reader', is_blocked: false },
  4: { id: 4, name: 'ادمین', email: 'admin@x.ir', role: 'admin', is_blocked: false },
  5: { id: 5, name: 'بلاک', email: 'blocked@x.ir', role: 'reader', is_blocked: true },
};
const items = {
  10: { id: 10, owner_id: 1, title: 'رایگان', price: 0, pdf_filename: 'free.pdf', audio_filename: null },
  11: { id: 11, owner_id: 1, title: 'پولی', price: 5000, pdf_filename: 'paid.pdf', audio_filename: 'paid.mp3' },
};
let orders = [];
let history = [];
const log = { verifyCalls: 0, lastVerify: null };

const norm = (sql) => sql.replace(/\s+/g, ' ').trim();
const { handlePricingQuery, createPricingState } = require('./helpers/fakePricingDb');
const pricingState = createPricingState(); // فاز ۴: جدول‌های order_types/pricing_rules (ساختگی؛ هر دو نوع فعال، بدون مبلغ ثابت)
const fakePool = {
  async query(sql, params = []) {
    const q = norm(sql);
    const pr = handlePricingQuery(q, params, pricingState); if (pr) return pr; // فاز ۴
    let m;
    if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) {
      const u = users[params[0]];
      return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
    }
    if (/^SELECT id, name, email, role FROM users WHERE id = \$1/.test(q)) {
      const u = users[params[0]];
      return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
    }
    if (/^SELECT \* FROM users WHERE LOWER\(email\) = \$1/.test(q)) {
      const u = Object.values(users).find((x) => x.email === params[0]);
      return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
    }
    if (/^UPDATE users SET otp_attempts = otp_attempts \+ 1 WHERE id = \$1 RETURNING otp_attempts/.test(q)) {
      users[params[0]].otp_attempts = (users[params[0]].otp_attempts || 0) + 1;
      return { rows: [{ otp_attempts: users[params[0]].otp_attempts }], rowCount: 1 };
    }
    if (/^UPDATE users SET otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0(, email_verified = true)? WHERE id = \$1/.test(q)) {
      Object.assign(users[params[0]], { otp_code: null, otp_expires_at: null, otp_attempts: 0 });
      if (/email_verified = true/.test(q)) users[params[0]].email_verified = true;
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT id, email_verified, otp_expires_at FROM users WHERE LOWER\(email\) = \$1/.test(q)) {
      const u = Object.values(users).find((x) => x.email === params[0]);
      return { rows: u ? [{ id: u.id, email_verified: u.email_verified !== false, otp_expires_at: u.otp_expires_at }] : [], rowCount: u ? 1 : 0 };
    }
    if (/^INSERT INTO users \(name, email, password_hash, role, email_verified, otp_code, otp_expires_at, otp_attempts\)/.test(q)) {
      const id = 100 + Object.keys(users).length;
      users[id] = { id, name: params[0], email: params[1], password_hash: params[2], role: 'reader', is_blocked: false, email_verified: false, otp_code: params[3], otp_expires_at: params[4], otp_attempts: 0 };
      return { rows: [users[id]], rowCount: 1 };
    }
    if (/^UPDATE users SET name = \$1, password_hash = \$2, otp_code = \$3, otp_expires_at = \$4, otp_attempts = 0 WHERE id = \$5/.test(q)) {
      Object.assign(users[params[4]], { name: params[0], password_hash: params[1], otp_code: params[2], otp_expires_at: params[3], otp_attempts: 0 });
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE users SET otp_code = NULL, otp_expires_at = NULL WHERE id = \$1/.test(q)) {
      Object.assign(users[params[0]], { otp_code: null, otp_expires_at: null });
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE users SET reset_code = \$1, reset_expires_at = \$2, reset_attempts = 0 WHERE id = \$3/.test(q)) {
      Object.assign(users[params[2]], { reset_code: params[0], reset_expires_at: params[1], reset_attempts: 0 });
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE users SET reset_attempts = reset_attempts \+ 1 WHERE id = \$1 RETURNING reset_attempts/.test(q)) {
      users[params[0]].reset_attempts = (users[params[0]].reset_attempts || 0) + 1;
      return { rows: [{ reset_attempts: users[params[0]].reset_attempts }], rowCount: 1 };
    }
    if (/^UPDATE users SET reset_code = NULL, reset_expires_at = NULL WHERE id = \$1/.test(q)) {
      Object.assign(users[params[0]], { reset_code: null, reset_expires_at: null });
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE users SET password_hash = \$1, password_changed_at = now\(\), reset_code = NULL/.test(q) && /WHERE id = \$2 AND reset_code = \$3/.test(q)) {
      const u = users[params[1]];
      if (!u || u.reset_code !== params[2]) return { rows: [], rowCount: 0 };
      Object.assign(u, { password_hash: params[0], password_changed_at: new Date(), reset_code: null, reset_expires_at: null, reset_attempts: 0, otp_code: null, otp_expires_at: null, otp_attempts: 0, email_verified: true });
      return { rows: [], rowCount: 1 };
    }
    if ((m = /^SELECT id, owner_id, price, (\w+) FROM items WHERE id = \$1/.exec(q)) || /^SELECT \* FROM items WHERE id = \$1/.test(q)) {
      const it = items[params[0]];
      return { rows: it ? [{ ...it }] : [], rowCount: it ? 1 : 0 };
    }
    if ((m = /^SELECT (\w+) AS filename FROM items WHERE id = \$1/.exec(q))) {
      const it = items[params[0]];
      return { rows: it ? [{ filename: it[m[1]] }] : [], rowCount: it ? 1 : 0 };
    }
    if (/^SELECT 1 FROM orders WHERE buyer_id = \$1 AND item_id = \$2/.test(q)) {
      const hit = orders.filter((o) => o.buyer_id === params[0] && o.item_id === params[1] && o.kind === 'digital' && o.status === 'paid');
      return { rows: hit.map(() => ({ '?column?': 1 })), rowCount: hit.length };
    }
    if (/^UPDATE items SET pdf_filename = COALESCE/.test(q)) {
      const it = items[params[2]];
      if (params[0]) it.pdf_filename = params[0];
      if (params[1]) it.audio_filename = params[1];
      return { rows: [{ ...it }], rowCount: 1 };
    }
    if (/^SELECT \* FROM orders WHERE authority = \$1/.test(q)) {
      const o = orders.find((x) => x.authority === params[0]);
      return { rows: o ? [o] : [], rowCount: o ? 1 : 0 };
    }
    if (/^UPDATE orders SET status = 'failed' WHERE id = \$1/.test(q)) {
      const o = orders.find((x) => x.id === params[0]);
      if (o && (!/AND status = 'pending'/.test(q) || o.status === 'pending')) o.status = 'failed';
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE orders SET status = 'paid', ref_id = \$2, paid_at = now\(\) WHERE id = \$1 AND status IN \('pending', 'failed'\) RETURNING \*/.test(q)) {
      const o = orders.find((x) => x.id === params[0]);
      if (!o || !['pending', 'failed'].includes(o.status)) return { rows: [], rowCount: 0 };
      Object.assign(o, { status: 'paid', ref_id: String(params[1]) });
      return { rows: [o], rowCount: 1 };
    }
    if (/^SELECT status FROM orders WHERE id = \$1/.test(q)) {
      const o = orders.find((x) => x.id === params[0]);
      return { rows: o ? [{ status: o.status }] : [], rowCount: o ? 1 : 0 };
    }
    if (/^SELECT \* FROM orders WHERE id = \$1 FOR UPDATE$/.test(q)) {
      const o = orders.find((x) => x.id === params[0]);
      return { rows: o ? [{ ...o }] : [], rowCount: o ? 1 : 0 };
    }
    if (/^SELECT to_regclass\('public\.order_status_history'\) AS t$/.test(q)) return { rows: [{ t: 'order_status_history' }], rowCount: 1 };
    if (/^UPDATE orders SET shipping_status = \$2, fulfillment_status = \$3, updated_at = now\(\) WHERE id = \$1 RETURNING \*/.test(q)) {
      const o = orders.find((x) => x.id === params[0]);
      Object.assign(o, { shipping_status: params[1], fulfillment_status: params[2] });
      return { rows: [{ ...o }], rowCount: 1 };
    }
    if (/^INSERT INTO order_status_history \(order_id, field, old_value, new_value, changed_by\) VALUES/.test(q)) {
      history.push({ order_id: params[0], field: params[1], old_value: params[2], new_value: params[3], changed_by: params[4] });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT DISTINCT email FROM users/.test(q)) return { rows: [{ email: 'admin@x.ir' }], rowCount: 1 };
    if (/^SELECT name, email FROM users WHERE id = \$1/.test(q)) return { rows: [{ name: 'خریدار', email: 'buyer@x.ir' }], rowCount: 1 };
    throw new Error('کوئری پیش‌بینی‌نشده در تست: ' + q);
  },
  on() {},
  end() {},
};
// تراکنش (withTransaction) از pool.connect() استفاده می‌کند؛ در این mock BEGIN/COMMIT/ROLLBACK بی‌اثرند
fakePool.connect = async () => ({
  query: (sql, params) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(norm(sql)) ? Promise.resolve({ rows: [], rowCount: 0 }) : fakePool.query(sql, params)),
  release() {},
});
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };

const sentMails = [];
const printMails = [];
const mailerPath = require.resolve('../utils/mailer');
require.cache[mailerPath] = {
  id: mailerPath,
  filename: mailerPath,
  loaded: true,
  exports: {
    sendOtpEmail: async (to, code, purpose) => { sentMails.push({ to, code, purpose }); },
    sendPrintOrderEmail: async (to, order) => { printMails.push({ to, orderId: order.id }); },
  },
};

const zarinpal = require('../utils/zarinpal');
const realVerifyPayment = zarinpal.verifyPayment;
const app = require('../server');

let server;
let base;
test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, 'free.pdf'), '%PDF-1.4 free');
  fs.writeFileSync(path.join(UPLOAD_DIR, 'paid.pdf'), '%PDF-1.4 paid');
  fs.writeFileSync(path.join(UPLOAD_DIR, 'paid.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(30)]));
});
test.after(() => { server.close(); fs.rmSync(UPLOAD_DIR, { recursive: true, force: true }); });

const cookieFor = (userId) => `anketnevis_session=${jwt.sign({ userId }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
const csrf = { 'X-Requested-With': 'anketnevis', 'Content-Type': 'application/json' };
const get = (p, userId) => fetch(base + p, { headers: userId ? { Cookie: cookieFor(userId) } : {} });
const uploadsEmpty = () => fs.readdirSync(UPLOAD_DIR).filter((f) => !['free.pdf', 'paid.pdf', 'paid.mp3'].includes(f)).length === 0;

// ======================= احراز هویت و CSRF =======================
test('بدون کوکی نشست، لینک فایل ۴۰۱ است؛ توکن در هدر Authorization هم قبول نمی‌شود', async () => {
  assert.strictEqual((await get('/api/items/10/file-url/pdf')).status, 401);
  const token = cookieFor(2).split('=')[1];
  const r = await fetch(base + '/api/items/10/file-url/pdf', { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(r.status, 401);
});

test('کاربر بلاک‌شده و توکن جعلی/الگوریتم none رد می‌شوند', async () => {
  assert.strictEqual((await get('/api/items/10/file-url/pdf', 5)).status, 403);
  const none = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url') + '.' + Buffer.from('{"userId":4}').toString('base64url') + '.';
  const r = await fetch(base + '/api/items/10/file-url/pdf', { headers: { Cookie: `anketnevis_session=${none}` } });
  assert.strictEqual(r.status, 401);
  const forged = jwt.sign({ userId: 4 }, 'wrong-secret-wrong-secret-wrong-secret!!');
  const r2 = await fetch(base + '/api/items/10/file-url/pdf', { headers: { Cookie: `anketnevis_session=${forged}` } });
  assert.strictEqual(r2.status, 401);
});

test('CSRF: درخواست POST بدون هدر سفارشی یا از مبدأ بیگانه ۴۰۳ است', async () => {
  const body = JSON.stringify({ itemId: 11, kind: 'digital' });
  let r = await fetch(base + '/api/payments/checkout', { method: 'POST', headers: { Cookie: cookieFor(2), 'Content-Type': 'application/json' }, body });
  assert.strictEqual(r.status, 403);
  r = await fetch(base + '/api/payments/checkout', { method: 'POST', headers: { ...csrf, Cookie: cookieFor(2), Origin: 'https://evil.example' }, body });
  assert.strictEqual(r.status, 403);
});

test('هدرهای امنیتی روی پاسخ‌ها هست', async () => {
  const r = await get('/api/health');
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(r.headers.get('x-powered-by'), null);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors http:\/\/localhost:5173/);
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
});

test('CORS فقط برای مبدأ مجاز با credentials است', async () => {
  const ok = await fetch(base + '/api/health', { headers: { Origin: 'http://localhost:5173' } });
  assert.strictEqual(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.strictEqual(ok.headers.get('access-control-allow-credentials'), 'true');
  const bad = await fetch(base + '/api/health', { headers: { Origin: 'https://evil.example' } });
  assert.strictEqual(bad.headers.get('access-control-allow-origin'), null);
});

// ======================= دسترسی به فایل‌ها =======================
test('اثر رایگان برای هر کاربر واردشده لینک می‌دهد و فایل با لینک پخش می‌شود', async () => {
  const r = await get('/api/items/10/file-url/pdf', 3);
  assert.strictEqual(r.status, 200);
  const { url } = await r.json();
  const file = await fetch(base + url);
  assert.strictEqual(file.status, 200);
  assert.strictEqual(file.headers.get('content-type'), 'application/pdf');
  assert.strictEqual(await file.text(), '%PDF-1.4 free');
});

test('اثر پولی: غریبه ۴۰۳، خریدار/صاحب/ادمین ۲۰۰', async () => {
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 3)).status, 403);
  assert.strictEqual((await get('/api/items/11/file-url/audio', 3)).status, 403);
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 1)).status, 200, 'صاحب');
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 4)).status, 200, 'ادمین');

  assert.strictEqual((await get('/api/items/11/file-url/pdf', 2)).status, 403, 'خریدار هنوز نخریده');
  orders.push({ id: 100, item_id: 11, buyer_id: 2, kind: 'digital', status: 'paid' });
  const r = await get('/api/items/11/file-url/audio', 2);
  assert.strictEqual(r.status, 200);
  const file = await fetch(base + (await r.json()).url, { headers: { Range: 'bytes=0-2' } });
  assert.strictEqual(file.status, 206);
  assert.strictEqual(file.headers.get('content-type'), 'audio/mpeg');
  assert.strictEqual(await file.text(), 'ID3');
  orders = [];
});

test('خرید نسخه‌ی چاپی یا پرداخت‌نشده دسترسی به فایل نمی‌دهد', async () => {
  orders.push({ id: 101, item_id: 11, buyer_id: 3, kind: 'print', status: 'paid' });
  orders.push({ id: 102, item_id: 11, buyer_id: 3, kind: 'digital', status: 'pending' });
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 3)).status, 403);
  orders = [];
});

test('پخش مستقیم بدون امضا، با امضای جعلی یا منقضی ۴۰۳ است (حتی برای اثر رایگان)', async () => {
  assert.strictEqual((await get('/api/items/11/stream/pdf')).status, 403);
  assert.strictEqual((await get('/api/items/11/stream/pdf?exp=9999999999&sig=abc')).status, 403);
  assert.strictEqual((await get('/api/items/10/stream/pdf', 1)).status, 403, 'کوکی به‌تنهایی کافی نیست');
  const { createSignedPath } = require('../utils/signedUrl');
  assert.strictEqual((await get(createSignedPath(11, 'pdf', { userId: 1, ttlSeconds: -5 }))).status, 403, 'منقضی');
  // امضای اثر ۱۰ روی اثر ۱۱ کار نکند
  const sig = new URL('http://x' + createSignedPath(10, 'pdf', { userId: 1 }));
  assert.strictEqual((await get(`/api/items/11/stream/pdf${sig.search}`)).status, 403);
});

test('شناسه‌ی غیرعددی ۴۰۴ می‌دهد نه ۵۰۰', async () => {
  assert.strictEqual((await get('/api/items/abc/file-url/pdf', 2)).status, 404);
  assert.strictEqual((await get("/api/items/1;DROP TABLE users")).status, 404);
});

// ======================= آپلود =======================
function pdfForm(content, type = 'application/pdf') {
  const fd = new FormData();
  fd.append('pdf', new Blob([content], { type }), 'book.pdf');
  return fd;
}

test('آپلود: غیرمالک ۴۰۳ و هیچ فایلی روی دیسک نمی‌ماند', async () => {
  const r = await fetch(base + '/api/items/11/files', { method: 'POST', headers: { 'X-Requested-With': 'anketnevis', Cookie: cookieFor(3) }, body: pdfForm('%PDF-1.4 x') });
  assert.strictEqual(r.status, 403);
  assert.ok(uploadsEmpty());
});

test('آپلود: فایل جعلی با پسوند و نوع PDF رد و پاک می‌شود', async () => {
  const r = await fetch(base + '/api/items/11/files', { method: 'POST', headers: { 'X-Requested-With': 'anketnevis', Cookie: cookieFor(1) }, body: pdfForm('<script>alert(1)</script>') });
  assert.strictEqual(r.status, 400);
  assert.ok(uploadsEmpty(), 'فایل جعلی باید پاک شده باشد');
  assert.strictEqual(items[11].pdf_filename, 'paid.pdf', 'اثر تغییر نکرده');
});

test('آپلود: PDF واقعی ذخیره می‌شود و فایل قدیمی پاک می‌شود', async () => {
  const r = await fetch(base + '/api/items/11/files', { method: 'POST', headers: { 'X-Requested-With': 'anketnevis', Cookie: cookieFor(1) }, body: pdfForm('%PDF-1.4 new-version') });
  assert.strictEqual(r.status, 200);
  assert.notStrictEqual(items[11].pdf_filename, 'paid.pdf');
  assert.ok(fs.existsSync(path.join(UPLOAD_DIR, items[11].pdf_filename)), 'فایل جدید روی دیسک باشد');
  // حذف فایل قدیمی در پس‌زمینه انجام می‌شود؛ کمی صبر می‌کنیم
  for (let i = 0; i < 20 && fs.existsSync(path.join(UPLOAD_DIR, 'paid.pdf')); i += 1) await new Promise((r2) => setTimeout(r2, 25));
  assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, 'paid.pdf')), 'فایل قدیمی حذف شود');
});

// ======================= ورود با کد تأیید =======================
const hashOtp = (code) => crypto.createHmac('sha256', process.env.JWT_SECRET).update(`otp:${code}`).digest('hex');

test('کد تأیید: بعد از ۵ حدس اشتباه، حتی کد درست هم کار نمی‌کند', async () => {
  Object.assign(users[2], { otp_code: hashOtp('123456'), otp_expires_at: new Date(Date.now() + 60000), otp_attempts: 0 });
  const verify = (code) => fetch(base + '/api/auth/verify-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'buyer@x.ir', code }) });
  for (let i = 0; i < 5; i += 1) assert.strictEqual((await verify('000000')).status, 400);
  const sixth = await verify('123456');
  assert.strictEqual(sixth.status, 429);
  assert.strictEqual(users[2].otp_code, null, 'کد باطل شده');
});

test('کد تأیید درست: کوکی httpOnly می‌دهد و توکن در بدنه نیست', async () => {
  Object.assign(users[2], { otp_code: hashOtp('654321'), otp_expires_at: new Date(Date.now() + 60000), otp_attempts: 0 });
  const r = await fetch(base + '/api/auth/verify-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'buyer@x.ir', code: '654321' }) });
  assert.strictEqual(r.status, 200);
  const body = await r.json();
  assert.strictEqual(body.token, undefined);
  assert.strictEqual(body.user.email, 'buyer@x.ir');
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /^anketnevis_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  // کوکی گرفته‌شده واقعاً کار می‌کند
  const me = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } });
  assert.strictEqual(me.status, 200);
  // خروج کوکی را پاک می‌کند
  const out = await fetch(base + '/api/auth/logout', { method: 'POST', headers: csrf });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
});

test('ارسال دوباره‌ی کد برای ایمیل ناشناس همان پاسخ ایمیل موجود را می‌دهد (بدون افشای حساب‌ها)', async () => {
  const send = (email) => fetch(base + '/api/auth/resend-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email }) });
  const unknown = await send('nobody@x.ir');
  assert.strictEqual(unknown.status, 200);
  assert.deepStrictEqual(await unknown.json(), { sent: true });
});

test('ثبت‌نام: رمز کوتاه‌تر از ۸ کاراکتر رد می‌شود', async () => {
  const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: csrf, body: JSON.stringify({ name: 'تست', email: 'new@x.ir', password: '1234567' }) });
  assert.strictEqual(r.status, 400);
});

// ======================= پرداخت =======================
const callback = (authority, status = 'OK') => fetch(`${base}/api/payments/callback?Authority=${authority}&Status=${status}`, { redirect: 'manual' });
const newOrder = (over) => {
  const o = { id: 200 + orders.length, item_id: 11, item_title: 'پولی', seller_id: 1, buyer_id: 2, kind: 'digital', amount: 5000, status: 'pending', fulfillment_status: 'pending', shipping_status: 'not_applicable', authority: 'A' + (orders.length + 1).toString().padStart(35, '0'), ...over };
  orders.push(o);
  return o;
};

test('پرداخت موفق: فقط یک‌بار از زرین‌پال verify می‌شود و رفرش دوباره verify نمی‌کند', async () => {
  const order = newOrder({});
  zarinpal.verifyPayment = async () => { log.verifyCalls += 1; return { ok: true, refId: 777 }; };
  const r1 = await callback(order.authority);
  assert.strictEqual(r1.status, 302);
  assert.match(r1.headers.get('location'), /payment=ok/);
  assert.strictEqual(order.status, 'paid');
  assert.strictEqual(order.ref_id, '777');
  const r2 = await callback(order.authority);
  assert.match(r2.headers.get('location'), /payment=ok/);
  assert.strictEqual(log.verifyCalls, 1);
  orders = [];
});

test('پرداخت هم‌زمان (دو callback همزمان): سفارش فقط یک‌بار paid می‌شود', async () => {
  const order = newOrder({ kind: 'print' });
  zarinpal.verifyPayment = async () => { await new Promise((r) => setTimeout(r, 20)); return { ok: true, refId: 888 }; };
  const [a, b] = await Promise.all([callback(order.authority), callback(order.authority)]);
  assert.match(a.headers.get('location'), /payment=ok/);
  assert.match(b.headers.get('location'), /payment=ok/);
  assert.strictEqual(order.status, 'paid');
  orders = [];
});

// ======================= یکپارچگی پرداخت (فاز ۳ – اصلاح نهایی) =======================
// نکته: همه‌ی این تست‌ها با دیتابیس ساختگی در حافظه و زرین‌پال ساختگی اجرا می‌شوند (نه PostgreSQL و نه درگاه واقعی).
const stubVerify = (fn) => { zarinpal.verifyPayment = async (args) => { log.verifyCalls += 1; log.lastVerify = args; return fn(args); }; };

test('Status=NOK به‌تنهایی سفارش را failed نمی‌کند؛ verify ناموفق هم سفارش را pending نگه می‌دارد و فایل باز نمی‌شود', async () => {
  const o = newOrder({});
  stubVerify(() => ({ ok: false, code: -51 }));
  const r1 = await callback(o.authority, 'NOK');
  assert.match(r1.headers.get('location'), /payment=failed/); // فقط نمایش به کاربر
  assert.strictEqual(o.status, 'pending');
  const r2 = await callback(o.authority, 'OK');
  assert.match(r2.headers.get('location'), /payment=failed/);
  assert.strictEqual(o.status, 'pending');
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 2)).status, 403);
  orders = [];
});

test('NOK و سپس پرداخت موفق با همان authority: verify بعدی سفارش را paid می‌کند', async () => {
  const o = newOrder({});
  stubVerify(() => ({ ok: false, code: -51 }));
  await callback(o.authority, 'NOK');
  assert.strictEqual(o.status, 'pending');
  stubVerify(() => ({ ok: true, code: 100, refId: '555' }));
  const r = await callback(o.authority, 'OK');
  assert.match(r.headers.get('location'), /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.ref_id, '555');
  assert.strictEqual((await get('/api/items/11/file-url/pdf', 2)).status, 200);
  orders = [];
});

test('Status=NOK ولی زرین‌پال پرداخت را تأیید کند: پاسخ زرین‌پال تعیین‌کننده است', async () => {
  const o = newOrder({});
  stubVerify(() => ({ ok: true, code: 100, refId: '12' }));
  const r = await callback(o.authority, 'NOK');
  assert.match(r.headers.get('location'), /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  orders = [];
});

test('callback تکراری موفق: یک verify، یک ایمیل و وضعیت paid دست‌نخورده می‌ماند (حتی با Status=NOK بعدی)', async () => {
  const o = newOrder({ kind: 'print' });
  const verifyBefore = log.verifyCalls; const mailsBefore = printMails.length;
  stubVerify(() => ({ ok: true, code: 100, refId: '901' }));
  await callback(o.authority);
  await callback(o.authority);
  await callback(o.authority, 'NOK');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(log.verifyCalls - verifyBefore, 1);
  assert.strictEqual(printMails.length - mailsBefore, 1);
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.ref_id, '901');
  orders = [];
});

test('خطای شبکه یا پاسخ ناقص هنگام verify: نه paid می‌شود نه failed؛ تلاش بعدی موفق می‌شود', async () => {
  const o = newOrder({});
  zarinpal.verifyPayment = async () => { throw new Error('ECONNRESET'); };
  let r = await callback(o.authority);
  assert.match(r.headers.get('location'), /payment=error/);
  assert.strictEqual(o.status, 'pending');
  stubVerify(() => ({ ok: false, inconclusive: true, code: undefined }));
  r = await callback(o.authority);
  assert.match(r.headers.get('location'), /payment=error/);
  assert.strictEqual(o.status, 'pending');
  stubVerify(() => ({ ok: true, code: 100, refId: '31' }));
  r = await callback(o.authority);
  assert.match(r.headers.get('location'), /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  orders = [];
});

test('authority نامعتبر (خالی، تکراری، بلند، حاوی نویسه‌ی خطرناک): بدون verify و بدون تغییر سفارش', async () => {
  const o = newOrder({});
  const before = log.verifyCalls;
  const urls = [
    `${base}/api/payments/callback?Status=OK`,
    `${base}/api/payments/callback?Authority=${o.authority}&Authority=${o.authority}&Status=OK`,
    `${base}/api/payments/callback?Authority=A${'1'.repeat(100)}&Status=OK`,
    `${base}/api/payments/callback?Authority=${encodeURIComponent("A1'; DROP TABLE orders;--")}&Status=OK`,
    `${base}/api/payments/callback?Authority[]=x&Status=OK`,
  ];
  for (const u of urls) {
    const r = await fetch(u, { redirect: 'manual' });
    assert.match(r.headers.get('location'), /payment=failed/, u);
  }
  assert.strictEqual(log.verifyCalls, before);
  assert.strictEqual(o.status, 'pending');
  orders = [];
});

test('مبلغ: همیشه مبلغ ذخیره‌شده‌ی سفارش به زرین‌پال می‌رود (نه Amount آدرس)؛ عدم‌تطابق (کد -۵۰) سفارش را paid نمی‌کند', async () => {
  const o = newOrder({ amount: 5000 });
  stubVerify(({ amountToman }) => (amountToman === 5000 ? { ok: false, code: -50 } : { ok: true, code: 100, refId: '1' }));
  const r = await fetch(`${base}/api/payments/callback?Authority=${o.authority}&Status=OK&Amount=1&amount=1`, { redirect: 'manual' });
  assert.strictEqual(log.lastVerify.amountToman, 5000);
  assert.strictEqual(log.lastVerify.authority, o.authority);
  assert.match(r.headers.get('location'), /payment=failed/);
  assert.strictEqual(o.status, 'pending');
  assert.strictEqual(o.ref_id, undefined);
  orders = [];
});

test('verifyPayment واقعی (با fetch ساختگی): مبلغ تومان ×۱۰ می‌شود، 100/101 موفق‌اند و پاسخ بدون کد inconclusive است', async () => {
  const realVerify = realVerifyPayment;
  const realFetch = global.fetch; const sent = [];
  const reply = (body) => { global.fetch = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return { json: async () => body }; }; };
  try {
    // توجه: fetch سراسری فقط داخل این تست عوض می‌شود و در انتها برمی‌گردد
    reply({ data: { code: 100, ref_id: 42 } });
    let v = await realVerify({ amountToman: 5000, authority: 'A1' });
    assert.strictEqual(sent[0].body.amount, 50000);
    assert.deepStrictEqual([v.ok, v.inconclusive, v.refId], [true, false, '42']);
    reply({ data: { code: 101, ref_id: 42 } });
    assert.strictEqual((await realVerify({ amountToman: 5000, authority: 'A1' })).ok, true);
    reply({ data: { code: -50 }, errors: [] });
    v = await realVerify({ amountToman: 5000, authority: 'A1' });
    assert.deepStrictEqual([v.ok, v.inconclusive], [false, false]);
    reply(null);
    v = await realVerify({ amountToman: 5000, authority: 'A1' });
    assert.deepStrictEqual([v.ok, v.inconclusive], [false, true]);
    await assert.rejects(() => realVerify({ amountToman: 0, authority: 'A1' }));
    await assert.rejects(() => realVerify({ amountToman: '5000', authority: 'A1' }));
  } finally { global.fetch = realFetch; }
});

test('دو callback هم‌زمان برای سفارش چاپی: فقط یک‌بار paid و فقط یک ایمیل', async () => {
  const o = newOrder({ kind: 'print' });
  const mailsBefore = printMails.length;
  stubVerify(async () => { await new Promise((r) => setTimeout(r, 25)); return { ok: true, code: 100, refId: '700' }; });
  const rs = await Promise.all([callback(o.authority), callback(o.authority), callback(o.authority, 'NOK')]);
  for (const r of rs) assert.match(r.headers.get('location'), /payment=ok/);
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(printMails.length - mailsBefore, 1);
  orders = [];
});

test('سفارش failed قدیمی که authority دارد (ناشی از رفتار قبلی NOK) با تأیید زرین‌پال به paid برمی‌گردد؛ بدون تأیید failed می‌ماند', async () => {
  const o = newOrder({ status: 'failed' });
  stubVerify(() => ({ ok: false, code: -51 }));
  assert.match((await callback(o.authority, 'NOK')).headers.get('location'), /payment=failed/);
  assert.strictEqual(o.status, 'failed');
  stubVerify(() => ({ ok: true, code: 100, refId: '66' }));
  assert.match((await callback(o.authority)).headers.get('location'), /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  orders = [];
});

// ---- تاریخچه‌ی پرداخت (فاز ۳ – اصلاح نهایی). دیتابیس: ساختگی (MOCK) ----
const histRows = (id) => history.filter((h) => h.order_id === id).map((h) => [h.field, h.old_value, h.new_value]);

test('[MOCK-DB] تاریخچه: pending → paid و وضعیت اولیه‌ی دیجیتال (completed) از مسیر HTTP ثبت می‌شود', async () => {
  history = [];
  const o = newOrder({ kind: 'digital' });
  stubVerify(() => ({ ok: true, code: 100, refId: '31' }));
  assert.match((await callback(o.authority)).headers.get('location'), /payment=ok/);
  assert.deepStrictEqual(histRows(o.id), [['payment_status', 'pending', 'paid'], ['fulfillment_status', 'pending', 'completed']]);
  assert.ok(history.every((h) => h.changed_by === null), 'بازیگر سیستمی: NULL، نه شناسه‌ی ساختگی');
  orders = [];
});

test('[MOCK-DB] تاریخچه: failed قدیمی → paid ثبت می‌شود و سفارش چاپی وضعیت ارسال awaiting می‌گیرد', async () => {
  history = [];
  const o = newOrder({ kind: 'print', status: 'failed' });
  stubVerify(() => ({ ok: true, code: 100, refId: '32' }));
  await callback(o.authority, 'NOK');
  assert.deepStrictEqual(histRows(o.id), [['payment_status', 'failed', 'paid'], ['shipping_status', 'not_applicable', 'awaiting']]);
  orders = [];
});

test('[MOCK-DB] callback های هم‌زمان و تکراری: تاریخچه فقط یک دسته و فقط یک ایمیل', async () => {
  history = [];
  const o = newOrder({ kind: 'print' });
  const mailsBefore = printMails.length;
  stubVerify(async () => { await new Promise((r) => setTimeout(r, 20)); return { ok: true, code: 100, refId: '33' }; });
  await Promise.all([callback(o.authority), callback(o.authority), callback(o.authority, 'NOK')]);
  await callback(o.authority);
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(history.filter((h) => h.order_id === o.id).length, 2);
  assert.strictEqual(printMails.length - mailsBefore, 1);
  orders = [];
});

test('[MOCK-DB] verify ناموفق یا خطای شبکه: وضعیت‌ها و تاریخچه بدون تغییر', async () => {
  history = [];
  const o = newOrder({ kind: 'print' });
  const before = { ...o };
  stubVerify(() => ({ ok: false, code: -51 }));
  await callback(o.authority);
  stubVerify(() => { throw new Error('ECONNRESET'); });
  await callback(o.authority);
  assert.deepStrictEqual({ ...o }, before);
  assert.strictEqual(history.length, 0);
  orders = [];
});

test('[MOCK-DB] بدون migration 002 (ستون‌های فاز ۳ نیست): پرداخت کار می‌کند ولی هیچ تاریخچه‌ای (و ادعایی) ثبت نمی‌شود', async () => {
  history = [];
  const o = newOrder({ kind: 'print' });
  delete o.shipping_status; delete o.fulfillment_status;
  stubVerify(() => ({ ok: true, code: 100, refId: '34' }));
  const origErr = console.error; console.error = () => {};
  try { assert.match((await callback(o.authority)).headers.get('location'), /payment=ok/); } finally { console.error = origErr; }
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(history.length, 0);
  orders = [];
});

// ======================= لینک‌های امضاشده‌ی فایل (وابسته به کاربر) =======================
const { createSignedPath, defaultTtl } = require('../utils/signedUrl');
const linkFor = async (itemId, kind, userId) => (await (await get(`/api/items/${itemId}/file-url/${kind}`, userId)).json()).url;
const withCookie = (p, userId) => fetch(base + p, { headers: { Cookie: cookieFor(userId) } });

test('لینک فایل: به کاربر وابسته است، عمر پیش‌فرض ۳۰ دقیقه است و FILE_URL_TTL_SECONDS محدود می‌شود', async () => {
  assert.throws(() => createSignedPath(10, 'pdf'), /کاربر/);
  assert.throws(() => createSignedPath(10, 'pdf', { ttlSeconds: 60 }), /کاربر/);
  const url = await linkFor(10, 'pdf', 3);
  const q = new URL('http://x' + url).searchParams;
  assert.strictEqual(q.get('uid'), '3');
  const ttl = Number(q.get('exp')) - Math.floor(Date.now() / 1000);
  assert.ok(ttl > 1790 && ttl <= 1800, `ttl=${ttl}`);
  const prev = process.env.FILE_URL_TTL_SECONDS;
  try {
    process.env.FILE_URL_TTL_SECONDS = '5'; assert.strictEqual(defaultTtl(), 60);
    process.env.FILE_URL_TTL_SECONDS = '999999'; assert.strictEqual(defaultTtl(), 7200);
    process.env.FILE_URL_TTL_SECONDS = '600'; assert.strictEqual(defaultTtl(), 600);
    process.env.FILE_URL_TTL_SECONDS = 'abc'; assert.strictEqual(defaultTtl(), 1800);
  } finally { if (prev === undefined) delete process.env.FILE_URL_TTL_SECONDS; else process.env.FILE_URL_TTL_SECONDS = prev; }
});

test('لینک فایل: تغییر uid یا لینک قدیمیِ بدون uid ۴۰۳ است و لینک منقضی کار نمی‌کند', async () => {
  const url = await linkFor(10, 'pdf', 3);
  assert.strictEqual((await get(url)).status, 200);
  assert.strictEqual((await get(url.replace('uid=3', 'uid=2'))).status, 403, 'uid دستکاری‌شده');
  assert.strictEqual((await get(url.replace('uid=3', 'uid=abc'))).status, 403);
  assert.strictEqual((await get(url.replace(/&uid=3/, ''))).status, 403, 'بدون uid (قالب قدیمی)');
  assert.strictEqual((await get(createSignedPath(10, 'pdf', { userId: 3, ttlSeconds: -1 }))).status, 403, 'منقضی');
});

test('لینک فایل: لینک معتبر برای کسی که حق دسترسی ندارد، همچنان ۴۰۳ است (دسترسی هنگام پخش دوباره سنجیده می‌شود)', async () => {
  const forged = createSignedPath(11, 'pdf', { userId: 3 }); // غریبه؛ امضا درست ولی خرید ندارد
  assert.strictEqual((await get(forged)).status, 403);
  orders.push({ id: 300, item_id: 11, buyer_id: 3, kind: 'print', status: 'paid' }); // چاپی دسترسی نمی‌دهد
  assert.strictEqual((await get(forged)).status, 403);
  orders = [];
});

test('لینک فایل: صاحب، ادمین و خریدار دیجیتال پخش می‌کنند (Range پشتیبانی می‌شود)؛ پس از لغو دسترسی ۴۰۳ می‌شود', async () => {
  assert.strictEqual((await get(await linkFor(11, 'pdf', 1))).status, 200, 'صاحب');
  assert.strictEqual((await get(await linkFor(11, 'pdf', 4))).status, 200, 'ادمین');
  orders.push({ id: 301, item_id: 11, buyer_id: 2, kind: 'digital', status: 'paid' });
  const url = await linkFor(11, 'audio', 2);
  const ranged = await fetch(base + url, { headers: { Range: 'bytes=0-2' } });
  assert.strictEqual(ranged.status, 206);
  assert.strictEqual(await ranged.text(), 'ID3');
  orders = []; // دسترسی خریدار برداشته شد
  assert.strictEqual((await get(url)).status, 403);
});

test('لینک فایل: حساب مسدودشده بعد از صدور لینک دیگر پخش نمی‌کند', async () => {
  const url = await linkFor(10, 'pdf', 3);
  assert.strictEqual((await get(url)).status, 200);
  users[3].is_blocked = true;
  try { assert.strictEqual((await get(url)).status, 403); } finally { users[3].is_blocked = false; }
});

test('لینک فایل: کوکی کاربر دیگر همراه لینک رد می‌شود؛ کوکی خودِ کاربر و (پیش‌فرض) بدون کوکی قبول است', async () => {
  const url = await linkFor(10, 'pdf', 3);
  assert.strictEqual((await withCookie(url, 2)).status, 403, 'کاربر دیگرِ واردشده با لینک دیگری');
  assert.strictEqual((await withCookie(url, 1)).status, 403, 'حتی صاحب اثر با لینک کاربر دیگر');
  assert.strictEqual((await withCookie(url, 3)).status, 200, 'خودِ کاربر');
  assert.strictEqual((await get(url)).status, 200, 'بدون کوکی در حالت پیش‌فرض (سازگار با <audio>/<iframe> در cross-site)');
  const stale = await fetch(base + url, { headers: { Cookie: 'anketnevis_session=garbage' } });
  assert.strictEqual(stale.status, 200, 'کوکی نامعتبر مثل نبودن کوکی است');
});

test('FILE_URL_REQUIRE_SESSION=true: بدون کوکیِ هم‌کاربر پخش نمی‌شود', async () => {
  const url = await linkFor(10, 'pdf', 3);
  process.env.FILE_URL_REQUIRE_SESSION = 'true';
  try {
    assert.strictEqual((await get(url)).status, 403, 'بدون کوکی');
    assert.strictEqual((await withCookie(url, 2)).status, 403, 'کوکی کاربر دیگر');
    assert.strictEqual((await withCookie(url, 3)).status, 200, 'کوکی خودِ کاربر');
  } finally { delete process.env.FILE_URL_REQUIRE_SESSION; }
});


test('authority ناشناخته: بدون فراخوانی زرین‌پال به صفحه‌ی خطا می‌رود', async () => {
  const before = log.verifyCalls;
  const r = await callback('Aunknown');
  assert.match(r.headers.get('location'), /payment=failed/);
  assert.strictEqual(log.verifyCalls, before);
});

test('خرید اثر خودِ نویسنده، و خرید نسخه‌ی چاپی بدون اطلاعات ارسال رد می‌شود', async () => {
  let r = await fetch(base + '/api/payments/checkout', { method: 'POST', headers: { ...csrf, Cookie: cookieFor(1) }, body: JSON.stringify({ itemId: 11, kind: 'digital' }) });
  assert.strictEqual(r.status, 400);
  items[11].print_price = 20000;
  r = await fetch(base + '/api/payments/checkout', { method: 'POST', headers: { ...csrf, Cookie: cookieFor(3) }, body: JSON.stringify({ itemId: 11, kind: 'print', shipping: { name: 'علی', address: 'کوتاه', phone: '123' } }) });
  assert.strictEqual(r.status, 400);
});

test('محدودیت درخواست ورود: بعد از ۱۰ تلاش ۴۲۹ می‌شود', async () => {
  const attempt = () => fetch(base + '/api/auth/login', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'nobody@x.ir', password: 'wrongpass' }) });
  let last;
  for (let i = 0; i < 11; i += 1) last = await attempt();
  assert.strictEqual(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
});

// ======================= تأیید ایمیل در ثبت‌نام =======================
const register = (body) => fetch(base + '/api/auth/register', { method: 'POST', headers: csrf, body: JSON.stringify(body) });
const newUserBody = { name: 'کاربر جدید', email: 'fresh@x.ir', password: 'password123' };

test('ثبت‌نام: بدون کد ایمیل نشستی داده نمی‌شود، ایمیل تأیید می‌رود', async () => {
  const mailsBefore = sentMails.length;
  const r = await register(newUserBody);
  assert.strictEqual(r.status, 201);
  const body = await r.json();
  assert.deepStrictEqual(body, { requiresOtp: true, email: 'fresh@x.ir' });
  assert.strictEqual(r.headers.get('set-cookie'), null, 'قبل از تأیید کوکی نباید داده شود');
  const user = Object.values(users).find((u) => u.email === 'fresh@x.ir');
  assert.strictEqual(user.email_verified, false);
  assert.notStrictEqual(user.password_hash, 'password123', 'رمز هش شده ذخیره شود');
  assert.strictEqual(sentMails.length, mailsBefore + 1);
  const mail = sentMails[sentMails.length - 1];
  assert.strictEqual(mail.to, 'fresh@x.ir');
  assert.strictEqual(mail.purpose, 'register');
  assert.match(mail.code, /^\d{6}$/);
  assert.notStrictEqual(user.otp_code, mail.code, 'کد به‌صورت هش ذخیره شود');
});

test('ثبت‌نام: با کد ایمیل تأیید می‌شود و بعد وارد می‌شود', async () => {
  const mail = [...sentMails].reverse().find((m) => m.to === 'fresh@x.ir');
  const wrong = await fetch(base + '/api/auth/verify-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'fresh@x.ir', code: '000000' }) });
  assert.strictEqual(wrong.status, 400);
  const r = await fetch(base + '/api/auth/verify-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'fresh@x.ir', code: mail.code }) });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /^anketnevis_session=.*HttpOnly/);
  const user = Object.values(users).find((u) => u.email === 'fresh@x.ir');
  assert.strictEqual(user.email_verified, true);
  assert.strictEqual((await r.json()).user.role, 'reader', 'کاربر جدید فقط خواننده است');
  assert.strictEqual(user.role, 'reader');
  // با نشست همین کاربر جدید نمی‌توان اثر منتشر کرد
  const session = r.headers.get('set-cookie').split(';')[0];
  const publish = await fetch(base + '/api/items', { method: 'POST', headers: { ...csrf, Cookie: session }, body: JSON.stringify({ title: 'اثر من', category: 'books' }) });
  assert.strictEqual(publish.status, 403);
});

test('ثبت‌نام دوباره با ایمیل تأییدشده ۴۰۹ است', async () => {
  const r = await register(newUserBody);
  assert.strictEqual(r.status, 409);
});

test('ثبت‌نام تأییدنشده: در ۶۰ ثانیه‌ی اول چیزی عوض نمی‌شود، بعدش حساب بازنویسی و کد تازه فرستاده می‌شود', async () => {
  const body = { name: 'نیمه‌کاره', email: 'pending@x.ir', password: 'firstpassword' };
  assert.strictEqual((await register(body)).status, 201);
  const user = Object.values(users).find((u) => u.email === 'pending@x.ir');
  const firstHash = user.password_hash;
  const mailsAfterFirst = sentMails.length;

  // تلاش دوباره‌ی فوری (مثلاً مهاجم): نه رمز عوض می‌شود نه ایمیل جدید می‌رود
  const again = await register({ ...body, password: 'attackerpass1' });
  assert.strictEqual(again.status, 201);
  assert.strictEqual(user.password_hash, firstHash);
  assert.strictEqual(sentMails.length, mailsAfterFirst);

  // بعد از گذشت زمان، همان کاربر می‌تواند اشتباهش را درست کند
  user.otp_expires_at = new Date(Date.now() - 10 * 60 * 1000);
  const later = await register({ ...body, name: 'نام درست', password: 'secondpassword' });
  assert.strictEqual(later.status, 201);
  assert.strictEqual(user.name, 'نام درست');
  assert.notStrictEqual(user.password_hash, firstHash);
  assert.strictEqual(sentMails.length, mailsAfterFirst + 1);
});

test('ثبت‌نام: ورودی نامعتبر رد می‌شود', async () => {
  assert.strictEqual((await register({ name: 'x', email: 'not-an-email', password: 'password123' })).status, 400);
  assert.strictEqual((await register({ name: '', email: 'a@x.ir', password: 'password123' })).status, 400);
  assert.strictEqual((await register({ name: 'x', email: 'a@x.ir', password: 123456789 })).status, 400);
});

// ======================= فقط نویسنده‌ها منتشر می‌کنند =======================
test('خواننده نمی‌تواند اثر بسازد یا فایل آپلود کند (حتی صاحب قدیمی اثری که دیگر نویسنده نیست)', async () => {
  const create = await fetch(base + '/api/items', { method: 'POST', headers: { ...csrf, Cookie: cookieFor(2) }, body: JSON.stringify({ title: 'اثر', category: 'books' }) });
  assert.strictEqual(create.status, 403);

  users[6] = { id: 6, name: 'نویسنده‌ی تنزل‌یافته', email: 'demoted@x.ir', role: 'reader', is_blocked: false };
  items[12] = { id: 12, owner_id: 6, title: 'اثر قدیمی', price: 0, pdf_filename: null, audio_filename: null };
  const filesBefore = fs.readdirSync(UPLOAD_DIR).sort();
  const up = await fetch(base + '/api/items/12/files', { method: 'POST', headers: { 'X-Requested-With': 'anketnevis', Cookie: cookieFor(6) }, body: pdfForm('%PDF-1.4 x') });
  assert.strictEqual(up.status, 403);
  assert.deepStrictEqual(fs.readdirSync(UPLOAD_DIR).sort(), filesBefore, 'هیچ فایلی نباید نوشته شود');
});

// ======================= فراموشی رمز عبور =======================
const forgot = (email) => fetch(base + '/api/auth/forgot-password', { method: 'POST', headers: csrf, body: JSON.stringify({ email }) });
const reset = (email, code, newPassword) => fetch(base + '/api/auth/reset-password', { method: 'POST', headers: csrf, body: JSON.stringify({ email, code, newPassword }) });
const lastMailTo = (email) => [...sentMails].reverse().find((m) => m.to === email);

test('فراموشی رمز: برای ایمیل ناشناس همان پاسخ موفق، بدون ارسال ایمیل', async () => {
  const before = sentMails.length;
  const r = await forgot('ghost@x.ir');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(await r.json(), { sent: true });
  assert.strictEqual(sentMails.length, before);
});

test('فراموشی رمز: کد بازیابی هش ذخیره می‌شود و تا ۶۰ ثانیه دوباره ارسال نمی‌شود', async () => {
  const before = sentMails.length;
  assert.strictEqual((await forgot('buyer@x.ir')).status, 200);
  const mail = lastMailTo('buyer@x.ir');
  assert.strictEqual(sentMails.length, before + 1);
  assert.strictEqual(mail.purpose, 'reset');
  assert.match(mail.code, /^\d{6}$/);
  assert.ok(users[2].reset_code && users[2].reset_code !== mail.code);
  assert.strictEqual((await forgot('buyer@x.ir')).status, 200);
  assert.strictEqual(sentMails.length, before + 1, 'درخواست پشت‌سرهم ایمیل جدید نمی‌فرستد');
});

test('کد بازیابی و کد ورود قابل جایگزینی با هم نیستند', async () => {
  // کد بازیابی برای ورود (verify-otp) کار نمی‌کند
  const mail = lastMailTo('buyer@x.ir');
  const asLogin = await fetch(base + '/api/auth/verify-otp', { method: 'POST', headers: csrf, body: JSON.stringify({ email: 'buyer@x.ir', code: mail.code }) });
  assert.strictEqual(asLogin.status, 400);
  // کد ورود برای تغییر رمز کار نمی‌کند
  Object.assign(users[3], { otp_code: hashOtp('111111'), otp_expires_at: new Date(Date.now() + 60000), reset_code: null, reset_expires_at: null });
  const asReset = await reset('other@x.ir', '111111', 'brandnewpass1');
  assert.strictEqual(asReset.status, 400);
  assert.strictEqual(users[3].password_hash, undefined, 'رمز عوض نشده');
});

test('بازیابی رمز: بعد از ۵ حدس اشتباه حتی کد درست هم باطل است', async () => {
  assert.strictEqual((await forgot('other@x.ir')).status, 200);
  const mail = lastMailTo('other@x.ir');
  for (let i = 0; i < 5; i += 1) assert.strictEqual((await reset('other@x.ir', '000000', 'brandnewpass1')).status, 400);
  assert.strictEqual((await reset('other@x.ir', mail.code, 'brandnewpass1')).status, 429);
  assert.strictEqual(users[3].reset_code, null);
});

test('بازیابی رمز موفق: رمز عوض می‌شود، نشست‌های قدیمی باطل می‌شوند و کد دوباره قابل استفاده نیست', async () => {
  const oldSession = `anketnevis_session=${jwt.sign({ userId: 3, iat: Math.floor(Date.now() / 1000) - 100 }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
  assert.strictEqual((await fetch(base + '/api/auth/me', { headers: { Cookie: oldSession } })).status, 200, 'قبل از بازیابی معتبر است');

  assert.strictEqual((await forgot('other@x.ir')).status, 200);
  const mail = lastMailTo('other@x.ir');

  const weak = await reset('other@x.ir', mail.code, 'short');
  assert.strictEqual(weak.status, 400, 'رمز کوتاه رد می‌شود');

  const ok = await reset('other@x.ir', mail.code, 'brandnewpass1');
  assert.strictEqual(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /Max-Age=0/);
  const bcrypt = require('bcryptjs');
  assert.ok(await bcrypt.compare('brandnewpass1', users[3].password_hash), 'رمز جدید هش شده ذخیره شود');
  assert.strictEqual(users[3].reset_code, null);
  assert.strictEqual(users[3].email_verified, true);
  assert.ok(users[3].password_changed_at);

  assert.strictEqual((await fetch(base + '/api/auth/me', { headers: { Cookie: oldSession } })).status, 401, 'نشست قدیمی باید باطل شود');
  const freshSession = `anketnevis_session=${jwt.sign({ userId: 3, iat: Math.floor(Date.now() / 1000) + 2 }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
  assert.strictEqual((await fetch(base + '/api/auth/me', { headers: { Cookie: freshSession } })).status, 200, 'نشست تازه معتبر است');

  assert.strictEqual((await reset('other@x.ir', mail.code, 'anotherpass12')).status, 400, 'کد یک‌بار مصرف است');
});

// ======================= حالت Supabase Storage (مسیر واقعی روی Render رایگان) =======================
test('حالت Supabase: آپلود در Storage، حذف فایل قبلی و پخش از Storage با لینک امضاشده', async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.SUPABASE_BUCKET = 'books';
  const realFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    if (String(url).startsWith(base)) return realFetch(url, opts);
    calls.push({ url: String(url), method: opts.method || 'GET' });
    if (opts.method === 'POST' || opts.method === 'DELETE') return { ok: true, status: 200 };
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('%PDF-remote')); c.close(); } });
    return { ok: true, status: 200, body, headers: new Headers({ 'content-length': '11' }) };
  };
  try {
    const before = items[11].pdf_filename;
    const r = await fetch(base + '/api/items/11/files', { method: 'POST', headers: { 'X-Requested-With': 'anketnevis', Cookie: cookieFor(1) }, body: pdfForm('%PDF-1.4 supabase-mode') });
    assert.strictEqual(r.status, 200);

    const uploadCall = calls.find((c) => c.method === 'POST');
    assert.match(uploadCall.url, /\/storage\/v1\/object\/books\/[0-9a-f]{32}\.pdf$/);
    assert.ok(items[11].pdf_filename.endsWith('.pdf') && items[11].pdf_filename !== before);
    assert.ok(uploadCall.url.endsWith(items[11].pdf_filename), 'نام ذخیره‌شده در دیتابیس همان نام داخل Storage است');
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(`/${before}`)), 'فایل قبلی از Storage حذف شود');
    assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, items[11].pdf_filename)), 'فایل موقت روی دیسک نماند');

    const link = await get('/api/items/11/file-url/pdf', 1);
    assert.strictEqual(link.status, 200);
    const file = await fetch(base + (await link.json()).url);
    assert.strictEqual(file.status, 200);
    assert.strictEqual(file.headers.get('content-type'), 'application/pdf');
    assert.strictEqual(await file.text(), '%PDF-remote');
    assert.ok(calls.some((c) => c.method === 'GET' && c.url.includes('/storage/v1/object/authenticated/books/')));

    // لینک بدون امضا حتی در حالت Supabase هیچ تماسی با Storage نمی‌گیرد
    const callsBefore = calls.length;
    assert.strictEqual((await get('/api/items/11/stream/pdf')).status, 403);
    assert.strictEqual(calls.length, callsBefore);
  } finally {
    global.fetch = realFetch;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_BUCKET;
  }
});

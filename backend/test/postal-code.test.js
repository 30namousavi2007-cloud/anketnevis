// تست کد پستی (فاز ۱): تابع‌های خالص + مسیر checkout و نمایش در سفارش‌ها، با دیتابیس ساختگی
process.env.JWT_SECRET = 'z'.repeat(40);
process.env.DATABASE_URL = 'postgres://u:p@localhost/db';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { validatePostalCode, normalizePostalCode } = require('../utils/postalCode');

// ---------- تابع‌های خالص ----------
test('کد پستی ۱۰ رقمی معتبر است', () => {
  assert.deepStrictEqual(validatePostalCode('1234567890'), { ok: true, value: '1234567890' });
});
test('ارقام فارسی و عربی به انگلیسی تبدیل می‌شوند', () => {
  assert.strictEqual(validatePostalCode('۱۲۳۴۵۶۷۸۹۰').value, '1234567890');
  assert.strictEqual(validatePostalCode('١٢٣٤٥٦٧٨٩٠').value, '1234567890');
  assert.strictEqual(validatePostalCode('۱۲۳۴۵ ٦٧٨٩0').value, '1234567890'); // ترکیبی + فاصله
});
test('فاصله، نیم‌فاصله و خط‌تیره حذف می‌شوند', () => {
  assert.strictEqual(normalizePostalCode(' 12345-67890 '), '1234567890');
  assert.strictEqual(normalizePostalCode('12345\u200c67890'), '1234567890');
});
test('طول کوتاه و بلند رد می‌شود', () => {
  assert.strictEqual(validatePostalCode('123456789').ok, false);
  assert.strictEqual(validatePostalCode('12345678901').ok, false);
  assert.match(validatePostalCode('123').error, /۱۰ رقم/);
});
test('حروف و نمادها رد می‌شود', () => {
  for (const bad of ['12345abcde', 'abcdefghij', '12345 6789x', '1234567890.', '+123456789']) {
    const r = validatePostalCode(bad);
    assert.strictEqual(r.ok, false, bad);
    assert.match(r.error, /فقط باید شامل رقم/);
  }
});
test('خالی و غیررشته (عدد، آرایه، شیء، null) رد می‌شود', () => {
  for (const bad of ['', '   ', undefined, null, 1234567890, ['1234567890'], { a: 1 }]) {
    assert.strictEqual(validatePostalCode(bad).ok, false);
  }
});

// ---------- دیتابیس ساختگی ----------
const users = {
  1: { id: 1, name: 'نویسنده', email: 'owner@x.ir', role: 'author', is_blocked: false },
  2: { id: 2, name: 'خریدار', email: 'buyer@x.ir', role: 'reader', is_blocked: false },
  3: { id: 3, name: 'غریبه', email: 'other@x.ir', role: 'reader', is_blocked: false },
  4: { id: 4, name: 'ادمین', email: 'admin@x.ir', role: 'admin', is_blocked: false },
};
const items = { 11: { id: 11, owner_id: 1, title: 'کتاب', price: 5000, print_price: 20000, pdf_filename: 'a.pdf', audio_filename: null } };
let orders = [];
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const { handlePricingQuery, createPricingState } = require('./helpers/fakePricingDb');
const pricingState = createPricingState(); // فاز ۴: جدول‌های order_types/pricing_rules (ساختگی؛ هر دو نوع فعال، بدون مبلغ ثابت)
const fakePool = {
  async query(sql, params = []) {
    const q = norm(sql);
    const pr = handlePricingQuery(q, params, pricingState); if (pr) return pr; // فاز ۴
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(q)) return { rows: [], rowCount: 0 }; // تراکنش ثبت سفارش (فاز ۴)
    if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) {
      const u = users[params[0]]; return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
    }
    if (/^SELECT \* FROM items WHERE id = \$1/.test(q)) {
      const it = items[params[0]]; return { rows: it ? [{ ...it }] : [], rowCount: it ? 1 : 0 };
    }
    if (/^SELECT 1 FROM orders WHERE buyer_id = \$1 AND item_id = \$2/.test(q)) return { rows: [], rowCount: 0 };
    if (/^INSERT INTO orders/.test(q)) {
      assert.match(q, /ship_postal_code, base_amount, fee_amount, pricing_snapshot\) VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10, \$11, \$12, \$13::jsonb\)/);
      assert.equal(params[5], params[10] + params[11], 'amount = base + fee'); // فاز ۴
      const o = { id: 500 + orders.length, item_id: params[0], item_title: params[1], seller_id: params[2], buyer_id: params[3], kind: params[4], amount: params[5], ship_name: params[6], ship_address: params[7], ship_phone: params[8], ship_postal_code: params[9], status: 'pending', shipped: false };
      orders.push(o); return { rows: [{ id: o.id }], rowCount: 1 };
    }
    if (/^UPDATE orders SET authority = \$1 WHERE id = \$2/.test(q)) {
      orders.find((o) => o.id === params[1]).authority = params[0]; return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE orders SET status = 'failed'/.test(q)) return { rows: [], rowCount: 1 };
    if (/^SELECT o\.\*, b\.name AS buyer_name/.test(q)) {
      return { rows: orders.filter((o) => o.kind === 'print' && o.status === 'paid').map((o) => ({ ...o, buyer_name: 'خریدار', buyer_email: 'buyer@x.ir', item_title: o.item_title })), rowCount: 1 };
    }
    if (/^SELECT id, item_id, item_title, kind, amount, ref_id, shipped, paid_at, ship_postal_code FROM orders WHERE buyer_id/.test(q)) {
      return { rows: orders.filter((o) => o.buyer_id === params[0] && o.status === 'paid'), rowCount: 1 };
    }
    if (/^SELECT id, item_id, item_title, kind, amount, ref_id, shipped, paid_at, ship_name, ship_address, ship_phone, ship_postal_code FROM orders WHERE id = \$1 AND buyer_id = \$2/.test(q)) {
      const o = orders.find((x) => String(x.id) === String(params[0]) && x.buyer_id === params[1] && x.status === 'paid');
      return { rows: o ? [o] : [], rowCount: o ? 1 : 0 };
    }
    throw new Error('کوئری پیش‌بینی‌نشده در تست: ' + q);
  },
  async connect() { return { query: (s, p) => fakePool.query(s, p), release() {} }; }, // withTransaction
  on() {}, end() {},
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };
const zarinpal = require('../utils/zarinpal');
zarinpal.requestPayment = async () => ({ authority: 'A' + Math.random().toString(36).slice(2), url: 'https://pay.example/start' });
const app = require('../server');

let server; let base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const cookie = (id) => `anketnevis_session=${jwt.sign({ userId: id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
const headers = (id) => ({ 'X-Requested-With': 'anketnevis', 'Content-Type': 'application/json', Cookie: cookie(id) });
const baseShip = { name: 'علی رضایی', address: 'تهران، خیابان ولیعصر، پلاک ۱۲', phone: '09121234567' };
const checkout = (kind, shipping) => fetch(base + '/api/payments/checkout', { method: 'POST', headers: headers(2), body: JSON.stringify({ itemId: 11, kind, shipping }) });

test('سفارش چاپی بدون کد پستی ۴۰۰ می‌شود و سفارشی ساخته نمی‌شود', async () => {
  orders = [];
  const r = await checkout('print', baseShip);
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).error, /کد پستی/);
  assert.strictEqual(orders.length, 0);
});

test('سفارش چاپی با کد پستی کوتاه، بلند یا حرفی ۴۰۰ می‌شود', async () => {
  orders = [];
  for (const postalCode of ['123456789', '12345678901', '12345abcde', 1234567890]) {
    const r = await checkout('print', { ...baseShip, postalCode });
    assert.strictEqual(r.status, 400, String(postalCode));
  }
  assert.strictEqual(orders.length, 0);
});

test('سفارش چاپی با کد پستی معتبر ثبت می‌شود', async () => {
  orders = [];
  const r = await checkout('print', { ...baseShip, postalCode: '1234567890' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(orders[0].ship_postal_code, '1234567890');
  assert.strictEqual(orders[0].ship_address, baseShip.address); // آدرس جدا و دست‌نخورده
});

test('ارقام فارسی و عربی قبل از ذخیره به انگلیسی نرمال می‌شوند', async () => {
  orders = [];
  assert.strictEqual((await checkout('print', { ...baseShip, postalCode: '۱۲۳۴۵۶۷۸۹۰' })).status, 200);
  assert.strictEqual((await checkout('print', { ...baseShip, postalCode: '١٢٣٤٥٦٧٨٩٠' })).status, 200);
  assert.deepStrictEqual(orders.map((o) => o.ship_postal_code), ['1234567890', '1234567890']);
});

test('خرید دیجیتال بدون کد پستی بدون مشکل ثبت می‌شود و کد پستی ذخیره نمی‌شود', async () => {
  orders = [];
  const r = await checkout('digital');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(orders[0].ship_postal_code, null);
  // حتی اگر مقدار بی‌ربط یا نامعتبر برای دیجیتال فرستاده شود، رد نمی‌شود و ذخیره هم نمی‌شود
  const r2 = await checkout('digital', { postalCode: 'abc' });
  assert.strictEqual(r2.status, 200);
  assert.strictEqual(orders[1].ship_postal_code, null);
});

test('کد پستی در فهرست سفارش‌های نویسنده/ادمین و جزئیات سفارش خریدار نمایش داده می‌شود؛ سفارش قدیمی null است', async () => {
  orders = [
    { id: 1, item_id: 11, item_title: 'کتاب', buyer_id: 2, seller_id: 1, kind: 'print', amount: 20000, status: 'paid', shipped: false, ship_name: 'علی', ship_address: 'تهران، خیابان ولیعصر، پلاک ۱۲', ship_phone: '0912', ship_postal_code: '1234567890' },
    { id: 2, item_id: 11, item_title: 'کتاب', buyer_id: 2, seller_id: 1, kind: 'print', amount: 20000, status: 'paid', shipped: false, ship_name: 'قدیمی', ship_address: 'آدرس قدیمی بدون کد پستی', ship_phone: '0912' },
  ];
  const list = await (await fetch(base + '/api/orders/print', { headers: headers(4) })).json();
  assert.deepStrictEqual(list.orders.map((o) => o.shipPostalCode), ['1234567890', null]);

  const mine = await (await fetch(base + '/api/payments/my', { headers: headers(2) })).json();
  assert.deepStrictEqual(mine.purchases.map((p) => p.shipPostalCode), ['1234567890', null]);

  const one = await (await fetch(base + '/api/payments/my/1', { headers: headers(2) })).json();
  assert.strictEqual(one.order.shipPostalCode, '1234567890');
  assert.strictEqual(one.order.shipAddress, 'تهران، خیابان ولیعصر، پلاک ۱۲');
  const old = await (await fetch(base + '/api/payments/my/2', { headers: headers(2) })).json();
  assert.strictEqual(old.order.shipPostalCode, null);
});

test('جزئیات سفارش دیگران ۴۰۴ است و شناسه‌ی نامعتبر خطا نمی‌دهد', async () => {
  assert.strictEqual((await fetch(base + '/api/payments/my/1', { headers: headers(3) })).status, 404);
  assert.strictEqual((await fetch(base + '/api/payments/my/abc', { headers: headers(2) })).status, 404);
  assert.strictEqual((await fetch(base + '/api/payments/my/1')).status, 401);
});

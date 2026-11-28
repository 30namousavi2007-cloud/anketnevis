// تست‌های فاز ۳ (پیگیری و مدیریت سفارش) با دیتابیس ساختگی در حافظه.
// توجه: نوع دیتابیس = ساختگی (MOCK) در حافظه. اینجا اتصال واقعی به Supabase/PostgreSQL نیست؛ SQL واقعی، قفل‌ها و migration با دیتابیس واقعی آزمایش نمی‌شود.
// (BEGIN/COMMIT/ROLLBACK در این mock فقط بدون اثر هستند؛ آزمایش rollback واقعاً شبیه‌سازی‌شده در payment-atomicity.test.js است.)
process.env.JWT_SECRET = 'z'.repeat(40);
process.env.DATABASE_URL = 'postgres://u:p@localhost/db';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

const users = {
  1: { id: 1, name: 'نویسنده', email: 'owner@x.ir', role: 'author', is_blocked: false },
  2: { id: 2, name: 'خریدار', email: 'buyer@x.ir', role: 'reader', is_blocked: false },
  3: { id: 3, name: 'غریبه', email: 'other@x.ir', role: 'reader', is_blocked: false },
  4: { id: 4, name: 'ادمین', email: 'admin@x.ir', role: 'admin', is_blocked: false },
  6: { id: 6, name: 'نویسنده‌ی دیگر', email: 'author2@x.ir', role: 'author', is_blocked: false },
};
const items = { 11: { id: 11, owner_id: 1, title: 'کتاب', price: 5000, print_price: 20000, pdf_filename: 'a.pdf', audio_filename: null } };
let orders = [];
let history = [];
let failTrackingOnce = false;

const mkOrder = (over = {}) => ({
  id: 1000 + orders.length, item_id: 11, item_title: 'کتاب', seller_id: 1, buyer_id: 2, kind: 'print', amount: 20000,
  status: 'paid', fulfillment_status: 'pending', shipping_status: 'awaiting', tracking_code: null, ref_id: 'R1',
  created_at: new Date('2026-01-01'), paid_at: new Date('2026-01-01'), shipped_at: null, shipment_tracking_number: null,
  admin_notes: 'یادداشت محرمانه ادمین', ship_name: 'علی رضایی', ship_address: 'تهران خیابان ولیعصر پلاک ۱۲ واحد ۳',
  ship_phone: '09121234567', ship_postal_code: '1234567890', shipped: false, authority: null, ...over,
});
const withBuyer = (o) => ({ ...o, buyer_name: users[o.buyer_id]?.name, buyer_email: users[o.buyer_id]?.email });
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const { handlePricingQuery, createPricingState } = require('./helpers/fakePricingDb');
const pricingState = createPricingState(); // فاز ۴: جدول‌های order_types/pricing_rules (ساختگی؛ هر دو نوع فعال، بدون مبلغ ثابت)

async function run(sql, params = []) {
  const q = norm(sql);
  { const pr = handlePricingQuery(q, params, pricingState); if (pr) return pr; } // فاز ۴
  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(q)) return { rows: [], rowCount: 0 };
  if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) {
    const u = users[params[0]]; return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
  }
  if (/^SELECT \* FROM items WHERE id = \$1/.test(q)) { const it = items[params[0]]; return { rows: it ? [{ ...it }] : [], rowCount: 1 }; }
  if (/^SELECT 1 FROM orders WHERE buyer_id = \$1 AND item_id = \$2/.test(q)) return { rows: [], rowCount: 0 };
  if (/^INSERT INTO orders/.test(q)) {
    const o = mkOrder({ item_id: params[0], item_title: params[1], seller_id: params[2], buyer_id: params[3], kind: params[4], amount: params[5], ship_name: params[6], ship_address: params[7], ship_phone: params[8], ship_postal_code: params[9], status: 'pending', shipping_status: 'not_applicable', paid_at: null, admin_notes: null });
    orders.push(o); return { rows: [{ id: o.id }], rowCount: 1 };
  }
  if (/^UPDATE orders SET authority = \$1 WHERE id = \$2/.test(q)) { orders.find((o) => o.id === params[1]).authority = params[0]; return { rows: [], rowCount: 1 }; }
  if (/^UPDATE orders SET tracking_code = \$1 WHERE id = \$2 AND tracking_code IS NULL/.test(q)) {
    if (failTrackingOnce) { failTrackingOnce = false; const e = new Error('dup'); e.code = '23505'; throw e; }
    if (orders.some((o) => o.tracking_code === params[0])) { const e = new Error('dup'); e.code = '23505'; throw e; }
    const o = orders.find((x) => x.id === params[1] && !x.tracking_code);
    if (!o) return { rows: [], rowCount: 0 };
    o.tracking_code = params[0]; return { rows: [{ tracking_code: params[0] }], rowCount: 1 };
  }
  if (/^SELECT tracking_code FROM orders WHERE id = \$1/.test(q)) { const o = orders.find((x) => x.id === Number(params[0])); return { rows: o ? [{ tracking_code: o.tracking_code }] : [], rowCount: o ? 1 : 0 }; }
  if (/^SELECT \* FROM orders WHERE authority = \$1/.test(q)) { const o = orders.find((x) => x.authority === params[0]); return { rows: o ? [o] : [], rowCount: o ? 1 : 0 }; }
  if (/^UPDATE orders SET status = 'paid', ref_id = \$2, paid_at = now\(\) WHERE id = \$1 AND status IN \('pending', 'failed'\) RETURNING \*/.test(q)) {
    const o = orders.find((x) => x.id === params[0] && ['pending', 'failed'].includes(x.status));
    if (!o) return { rows: [], rowCount: 0 }; Object.assign(o, { status: 'paid', ref_id: params[1], paid_at: new Date() }); return { rows: [o], rowCount: 1 };
  }
  // مسیر پرداخت (تراکنش اتمیک): قفل ردیف، تشخیص وجود جدول تاریخچه، وضعیت اولیه‌ی ارسال/اجرا
  if (/^SELECT \* FROM orders WHERE id = \$1 FOR UPDATE$/.test(q)) { const o = orders.find((x) => x.id === params[0]); return { rows: o ? [{ ...o }] : [], rowCount: o ? 1 : 0 }; }
  if (/^SELECT to_regclass\('public\.order_status_history'\) AS t$/.test(q)) return { rows: [{ t: 'order_status_history' }], rowCount: 1 };
  if (/^UPDATE orders SET shipping_status = \$2, fulfillment_status = \$3, updated_at = now\(\) WHERE id = \$1 RETURNING \*/.test(q)) {
    const o = orders.find((x) => x.id === params[0]);
    Object.assign(o, { shipping_status: params[1], fulfillment_status: params[2] });
    return { rows: [{ ...o }], rowCount: 1 };
  }
  if (/^SELECT status FROM orders WHERE id = \$1/.test(q)) { const o = orders.find((x) => x.id === params[0]); return { rows: o ? [{ status: o.status }] : [], rowCount: o ? 1 : 0 }; }
  // مسیر قدیمی «ارسال شد» (routes/orders.js)
  if (/^SELECT \* FROM orders WHERE id = \$1 AND kind = 'print' AND status = 'paid' AND \(\$2::boolean OR seller_id = \$3\) FOR UPDATE/.test(q)) {
    const o = orders.find((x) => String(x.id) === String(params[0]) && x.kind === 'print' && x.status === 'paid' && (params[1] || x.seller_id === params[2]));
    return { rows: o ? [{ ...o }] : [], rowCount: o ? 1 : 0 };
  }
  if (/^UPDATE orders SET shipped = \$1 WHERE id = \$2$/.test(q)) { orders.find((x) => x.id === params[1]).shipped = params[0]; return { rows: [], rowCount: 1 }; }
  if (/^SELECT DISTINCT email FROM users/.test(q) || /^SELECT name, email FROM users WHERE id = \$1/.test(q)) return { rows: [], rowCount: 0 };
  // پیگیری عمومی
  if (/FROM orders WHERE tracking_code = \$1$/.test(q)) {
    const o = orders.find((x) => x.tracking_code === params[0]); return { rows: o ? [o] : [], rowCount: o ? 1 : 0 };
  }
  // سفارش‌های من
  if (/FROM orders WHERE buyer_id = \$1 ORDER BY created_at DESC/.test(q)) return { rows: orders.filter((o) => o.buyer_id === params[0]), rowCount: 1 };
  if (/FROM orders WHERE id = \$1 AND buyer_id = \$2$/.test(q)) {
    const o = orders.find((x) => String(x.id) === String(params[0]) && x.buyer_id === params[1]); return { rows: o ? [o] : [], rowCount: o ? 1 : 0 };
  }
  // ادمین
  if (/^SELECT COUNT\(\*\)::int AS n FROM orders o/.test(q)) return { rows: [{ n: filterAdmin(q, params).length }], rowCount: 1 };
  if (/^SELECT o\.\*, u\.name AS buyer_name, u\.email AS buyer_email FROM orders o LEFT JOIN users u ON u\.id = o\.buyer_id WHERE o\.id = \$1/.test(q)) {
    const o = orders.find((x) => String(x.id) === String(params[0])); return { rows: o ? [withBuyer(o)] : [], rowCount: o ? 1 : 0 };
  }
  if (/^SELECT o\.\*, u\.name AS buyer_name, u\.email AS buyer_email FROM orders o LEFT JOIN users u ON u\.id = o\.buyer_id/.test(q)) return { rows: filterAdmin(q, params).map(withBuyer), rowCount: 1 };
  if (/^SELECT h\.field, h\.old_value/.test(q)) {
    return { rows: history.filter((h) => h.order_id === Number(params[0])).map((h) => ({ ...h, changed_by_name: users[h.changed_by]?.name })).reverse(), rowCount: 1 };
  }
  if (/^UPDATE orders SET .* WHERE id = \$1$/.test(q)) {
    const o = orders.find((x) => x.id === params[0]);
    for (const m of q.matchAll(/(\w+) = \$(\d+)/g)) o[m[1]] = params[Number(m[2]) - 1];
    return { rows: [], rowCount: 1 };
  }
  if (/^INSERT INTO order_status_history/.test(q)) {
    history.push({ order_id: params[0], field: params[1], old_value: params[2], new_value: params[3], changed_by: params[4], created_at: new Date() });
    return { rows: [], rowCount: 1 };
  }
  throw new Error('کوئری پیش‌بینی‌نشده در تست: ' + q);
}
function filterAdmin(q, params) {
  let list = orders.slice();
  for (const m of q.matchAll(/o\.(status|fulfillment_status|shipping_status) = \$(\d+)/g)) list = list.filter((o) => o[m[1]] === params[Number(m[2]) - 1]);
  return list;
}
const fakePool = { query: run, async connect() { return { query: run, release() {} }; }, on() {}, end() {} };
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };
const zarinpal = require('../utils/zarinpal');
zarinpal.requestPayment = async () => ({ authority: 'A' + Math.random().toString(36).slice(2).padEnd(35, '0'), url: 'https://pay.example/start' });
zarinpal.verifyPayment = async () => ({ ok: true, refId: 'REF123' });
const { generateTrackingCode, normalizeTrackingCode, ensureTrackingCode } = require('../utils/trackingCode');
const status = require('../utils/orderStatus');
const app = require('../server');

let server; let base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
test.beforeEach(() => { orders = []; history = []; failTrackingOnce = false; });

const cookie = (id) => `anketnevis_session=${jwt.sign({ userId: id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
const H = (id) => ({ 'X-Requested-With': 'anketnevis', 'Content-Type': 'application/json', ...(id ? { Cookie: cookie(id) } : {}) });
const get = (p, id) => fetch(base + p, { headers: id ? { Cookie: cookie(id) } : {} });
const post = (p, id, body) => fetch(base + p, { method: 'POST', headers: H(id), body: JSON.stringify(body) });
const seed = (over) => { const o = mkOrder(over); orders.push(o); return o; };

// ---------- تولید کد ----------
test('کد رهگیری: قالب درست، تصادفی و یکتا (۲۰۰۰ کد بدون تکرار)', () => {
  const set = new Set();
  for (let i = 0; i < 2000; i += 1) { const c = generateTrackingCode(); assert.match(c, /^AN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/); set.add(c); }
  assert.strictEqual(set.size, 2000);
});

test('نرمال‌سازی کد: حروف کوچک، فاصله و ارقام فارسی؛ ورودی بد null می‌شود', () => {
  assert.strictEqual(normalizeTrackingCode(' an-abcdefghjk '), 'AN-ABCDEFGHJK');
  assert.strictEqual(normalizeTrackingCode('ANABCDEFGHJK'), 'AN-ABCDEFGHJK');
  assert.strictEqual(normalizeTrackingCode('AN-۲۳۴۵۶۷۸۹AB'), 'AN-23456789AB');
  for (const bad of ['', 'AN-123', 'AN-0000000000', "AN-'; DROP TABLE orders;--", 12345, null, 'x'.repeat(100)]) assert.strictEqual(normalizeTrackingCode(bad), null);
});

test('برخورد یکتایی کد (23505) با کد جدید دوباره تلاش می‌شود', async () => {
  const o = seed({ id: 1 });
  failTrackingOnce = true;
  const code = await ensureTrackingCode(o.id, { query: run });
  assert.match(code, /^AN-/);
  assert.strictEqual(o.tracking_code, code);
  assert.strictEqual(await ensureTrackingCode(o.id, { query: run }), code); // دوباره صدا زدن کد را عوض نمی‌کند
});

test('انتقال‌های وضعیت: معتبر، نامعتبر و بدون پرداخت', () => {
  const paidPrint = { kind: 'print', status: 'paid', fulfillment_status: 'pending', shipping_status: 'awaiting' };
  assert.strictEqual(status.checkFulfillmentChange(paidPrint, 'preparing'), null);
  assert.ok(status.checkFulfillmentChange(paidPrint, 'completed'));
  assert.ok(status.checkFulfillmentChange(paidPrint, 'bogus'));
  assert.ok(status.checkFulfillmentChange({ ...paidPrint, status: 'pending' }, 'preparing'));
  assert.strictEqual(status.checkFulfillmentChange({ ...paidPrint, status: 'pending' }, 'cancelled'), null);
  assert.ok(status.checkFulfillmentChange({ ...paidPrint, fulfillment_status: 'cancelled' }, 'preparing'));
  assert.strictEqual(status.checkShippingChange(paidPrint, 'shipped'), null);
  assert.ok(status.checkShippingChange(paidPrint, 'delivered'));
  assert.ok(status.checkShippingChange({ ...paidPrint, kind: 'digital', shipping_status: 'not_applicable' }, 'shipped'));
  assert.ok(status.checkShippingChange({ ...paidPrint, status: 'pending' }, 'shipped'));
  assert.deepStrictEqual(status.normalizeShipmentNumber('۱۲۳۴۵۶۷۸۹۰۱۲۳'), { ok: true, value: '1234567890123' });
  assert.strictEqual(status.normalizeShipmentNumber('a b').ok, false);
  assert.strictEqual(status.normalizeShipmentNumber('<script>x</script>').ok, false);
});

// ---------- ثبت سفارش و پرداخت ----------
test('checkout: سفارش جدید کد رهگیری سمت سرور می‌گیرد و بعد از پرداخت وضعیت ارسال جدا از پرداخت تنظیم می‌شود', async () => {
  const shipping = { name: 'علی رضایی', address: 'تهران، خیابان ولیعصر، پلاک ۱۲', phone: '09121234567', postalCode: '1234567890' };
  const r = await post('/api/payments/checkout', 2, { itemId: 11, kind: 'print', shipping, trackingCode: 'AN-HACKED2222', fulfillmentStatus: 'completed' });
  assert.strictEqual(r.status, 200);
  const o = orders[0];
  assert.match(o.tracking_code, /^AN-/);
  assert.notStrictEqual(o.tracking_code, 'AN-HACKED2222'); // ورودی کاربر نادیده گرفته می‌شود
  assert.strictEqual(o.fulfillment_status, 'pending');
  assert.strictEqual(o.shipping_status, 'not_applicable'); // هنوز پرداخت نشده
  const cb = await fetch(`${base}/api/payments/callback?Authority=${o.authority}&Status=OK`, { redirect: 'manual' });
  assert.strictEqual(cb.status, 302);
  await new Promise((res) => setTimeout(res, 30));
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.shipping_status, 'awaiting'); // پرداخت ≠ ارسال
  assert.strictEqual(o.fulfillment_status, 'pending');
  // [MOCK-DB] تغییر پرداخت و وضعیت اولیه‌ی ارسال در تاریخچه ثبت شده است (بازیگر سیستمی: changed_by = NULL)
  assert.deepStrictEqual(
    history.filter((h) => h.order_id === o.id).map((h) => [h.field, h.old_value, h.new_value, h.changed_by]),
    [['payment_status', 'pending', 'paid', null], ['shipping_status', 'not_applicable', 'awaiting', null]]
  );
  // ادمین همین ردیف‌ها را در جزئیات سفارش می‌بیند؛ بازیگر سیستمی نام کاربری ندارد و اطلاعات خصوصی در تاریخچه نیست
  const d = await (await get(`/api/admin/orders/${o.id}`, 4)).json();
  assert.deepStrictEqual(d.history.map((x) => x.field).sort(), ['payment_status', 'shipping_status']);
  assert.ok(d.history.every((x) => x.by === null));
  const dump = JSON.stringify(d.history);
  for (const secret of [o.authority, 'REF123', 'buyer@x.ir', 'ولیعصر', '09121234567', '1234567890']) assert.ok(!dump.includes(secret));
});

test('[MOCK-DB] مسیر پرداخت سفارش دیجیتال: وضعیت اجرا pending → completed در تاریخچه ثبت می‌شود و وضعیت ارسال بدون تغییر می‌ماند', async () => {
  const o = seed({ kind: 'digital', status: 'pending', amount: 5000, shipping_status: 'not_applicable', paid_at: null, authority: 'ADIGITAL' + '0'.repeat(27), ship_name: null, ship_address: null, ship_phone: null, ship_postal_code: null });
  const cb = await fetch(`${base}/api/payments/callback?Authority=${o.authority}&Status=OK`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.fulfillment_status, 'completed');
  assert.deepStrictEqual(
    history.filter((h) => h.order_id === o.id).map((h) => [h.field, h.old_value, h.new_value]),
    [['payment_status', 'pending', 'paid'], ['fulfillment_status', 'pending', 'completed']]
  );
});

test('[MOCK-DB] callback تکراری برای سفارش paid: هیچ ردیف تاریخچه‌ی اضافه‌ای ساخته نمی‌شود', async () => {
  const o = seed({ status: 'pending', shipping_status: 'not_applicable', paid_at: null, authority: 'AREPEAT' + '0'.repeat(28) });
  for (let i = 0; i < 3; i += 1) await fetch(`${base}/api/payments/callback?Authority=${o.authority}&Status=OK`, { redirect: 'manual' });
  assert.strictEqual(history.filter((h) => h.order_id === o.id).length, 2);
});

// ---------- مدیریت دسترسی ادمین ----------
test('مسیرهای ادمین: مهمان ۴۰۱، خواننده و نویسنده ۴۰۳', async () => {
  const o = seed();
  assert.strictEqual((await get('/api/admin/orders')).status, 401);
  for (const id of [2, 1]) {
    assert.strictEqual((await get('/api/admin/orders', id)).status, 403);
    assert.strictEqual((await get(`/api/admin/orders/${o.id}`, id)).status, 403);
    assert.strictEqual((await post(`/api/admin/orders/${o.id}`, id, { fulfillmentStatus: 'preparing' })).status, 403);
  }
  assert.strictEqual(o.fulfillment_status, 'pending');
});

test('ادمین: فهرست، فیلتر و جزئیات کامل با ساخت کد برای سفارش قدیمی', async () => {
  seed({ id: 1, status: 'paid' }); seed({ id: 2, status: 'failed', shipping_status: 'not_applicable' });
  let j = await (await get('/api/admin/orders', 4)).json();
  assert.strictEqual(j.total, 2);
  j = await (await get('/api/admin/orders?payment=failed', 4)).json();
  assert.deepStrictEqual(j.orders.map((x) => x.id), [2]);
  assert.strictEqual((await get('/api/admin/orders?payment=hacked', 4)).status, 400);
  assert.strictEqual((await get('/api/admin/orders?shipping=hacked', 4)).status, 400);
  const d = await (await get('/api/admin/orders/1', 4)).json();
  assert.match(d.order.trackingCode, /^AN-/);
  assert.strictEqual(d.order.shipAddress.includes('ولیعصر'), true);
  assert.strictEqual(d.order.adminNotes, 'یادداشت محرمانه ادمین');
  assert.strictEqual((await get('/api/admin/orders/abc', 4)).status, 404);
  assert.strictEqual((await get('/api/admin/orders/999', 4)).status, 404);
});

test('ادمین: به‌روزرسانی وضعیت، شماره‌ی پستی، تاریخ ارسال، یادداشت و ثبت تاریخچه', async () => {
  const o = seed({ id: 5 });
  let r = await post('/api/admin/orders/5', 4, { fulfillmentStatus: 'completed' });
  assert.strictEqual(r.status, 400); // پرش از pending به completed مجاز نیست
  r = await post('/api/admin/orders/5', 4, { fulfillmentStatus: 'preparing' });
  assert.strictEqual(r.status, 200);
  r = await post('/api/admin/orders/5', 4, { fulfillmentStatus: 'ready' });
  assert.strictEqual(r.status, 200);
  r = await post('/api/admin/orders/5', 4, { shippingStatus: 'delivered' });
  assert.strictEqual(r.status, 400);
  r = await post('/api/admin/orders/5', 4, { shippingStatus: 'shipped', postalTrackingNumber: 'ab 12', });
  assert.strictEqual(r.status, 400); // شماره‌ی پستی نامعتبر؛ هیچ تغییری اعمال نمی‌شود
  assert.strictEqual(o.shipping_status, 'awaiting');
  r = await post('/api/admin/orders/5', 4, { shippingStatus: 'shipped', postalTrackingNumber: '۲۴۱۰۰۰۱۲۳۴۵۶۷', adminNotes: 'با پیک سپرده شد' });
  const j = await r.json();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(j.order.shippingStatus, 'shipped');
  assert.strictEqual(j.order.postalTrackingNumber, '2410001234567');
  assert.ok(o.shipped_at, 'تاریخ ارسال خودکار ثبت می‌شود');
  assert.strictEqual(o.shipped, true);
  r = await post('/api/admin/orders/5', 4, { shippedAt: '2999-01-01' });
  assert.strictEqual(r.status, 400);
  r = await post('/api/admin/orders/5', 4, { shippedAt: 'نه تاریخ' });
  assert.strictEqual(r.status, 400);
  r = await post('/api/admin/orders/5', 4, { fulfillmentStatus: 'completed' });
  assert.strictEqual(r.status, 200);
  r = await post('/api/admin/orders/5', 4, { adminNotes: 'x'.repeat(2001) });
  assert.strictEqual(r.status, 400);
  const fields = history.map((h) => h.field);
  for (const f of ['fulfillment_status', 'shipping_status', 'shipment_tracking_number', 'admin_notes']) assert.ok(fields.includes(f), f);
  assert.ok(history.every((h) => h.changed_by === 4));
  assert.ok(!history.some((h) => String(h.new_value).includes('پیک')), 'متن یادداشت در تاریخچه تکرار نمی‌شود');
  const d = await (await get('/api/admin/orders/5', 4)).json();
  assert.ok(d.history.length >= 5);
});

test('سفارش دیجیتال: ارسال و شماره‌ی پستی مجاز نیست؛ بدون تغییر، تاریخچه‌ای ثبت نمی‌شود', async () => {
  seed({ id: 6, kind: 'digital', shipping_status: 'not_applicable', fulfillment_status: 'completed', ship_name: null, ship_address: null, ship_phone: null, ship_postal_code: null });
  assert.strictEqual((await post('/api/admin/orders/6', 4, { shippingStatus: 'shipped' })).status, 400);
  assert.strictEqual((await post('/api/admin/orders/6', 4, { postalTrackingNumber: 'ABCDE12345' })).status, 400);
  const r = await post('/api/admin/orders/6', 4, { fulfillmentStatus: 'completed' });
  assert.strictEqual((await r.json()).changed, false);
  assert.strictEqual(history.length, 0);
});

test('سفارش پرداخت‌نشده وارد مراحل ارسال نمی‌شود اما لغوش ممکن است', async () => {
  seed({ id: 7, status: 'pending', shipping_status: 'not_applicable' });
  assert.strictEqual((await post('/api/admin/orders/7', 4, { fulfillmentStatus: 'preparing' })).status, 400);
  assert.strictEqual((await post('/api/admin/orders/7', 4, { shippingStatus: 'shipped' })).status, 400);
  assert.strictEqual((await post('/api/admin/orders/7', 4, { fulfillmentStatus: 'cancelled' })).status, 200);
});

// ---------- فاز ۳ (اصلاح): تاریخ ارسال و به‌روزرسانی ترکیبی ----------
test('تاریخ ارسال: برای سفارش در انتظار ارسال یا پرداخت‌نشده ثبت نمی‌شود', async () => {
  const o = seed({ id: 50 }); // paid + awaiting
  let r = await post('/api/admin/orders/50', 4, { shippedAt: '2026-02-01' });
  assert.strictEqual(r.status, 400);
  r = await post('/api/admin/orders/50', 4, { shippingStatus: 'awaiting', shippedAt: '2026-02-01' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(o.shipped_at, null);
  const u = seed({ id: 51, status: 'pending', shipping_status: 'not_applicable' });
  r = await post('/api/admin/orders/51', 4, { shippedAt: '2026-02-01' });
  assert.strictEqual(r.status, 400);
  r = await post('/api/admin/orders/51', 4, { shippingStatus: 'shipped', shippedAt: '2026-02-01' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(u.shipped_at, null);
  assert.strictEqual(history.length, 0);
});

test('تاریخ ارسال همراه با وضعیت: با وضعیت نهایی سنجیده می‌شود', async () => {
  const o = seed({ id: 52 });
  let r = await post('/api/admin/orders/52', 4, { shippingStatus: 'shipped', shippedAt: '2026-02-01' });
  assert.strictEqual(r.status, 200); // awaiting → shipped و تاریخ در یک درخواست
  assert.strictEqual(o.shipping_status, 'shipped');
  assert.strictEqual(new Date(o.shipped_at).toISOString(), '2026-02-01T00:00:00.000Z');
  r = await post('/api/admin/orders/52', 4, { shippedAt: null });
  assert.strictEqual(r.status, 400); // ارسال‌شده بدون تاریخ نمی‌شود
  r = await post('/api/admin/orders/52', 4, { shippingStatus: 'delivery_failed' });
  assert.strictEqual(r.status, 200);
  r = await post('/api/admin/orders/52', 4, { shippedAt: '2026-02-03' });
  assert.strictEqual(r.status, 200); // بسته قبلاً ارسال شده بوده
  r = await post('/api/admin/orders/52', 4, { shippingStatus: 'awaiting' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(o.shipped_at, null, 'بازگشت به در انتظار ارسال تاریخ را پاک می‌کند');
  const f = history.filter((h) => h.field === 'shipped_at');
  assert.ok(f.length >= 3 && f.every((h) => h.changed_by === 4));
});

test('تاریخ ارسال: ارسال خودکار هنوز کار می‌کند و تاریخ ارسال بدون تغییر دوباره ثبت نمی‌شود', async () => {
  const o = seed({ id: 53 });
  assert.strictEqual((await post('/api/admin/orders/53', 4, { shippingStatus: 'shipped' })).status, 200);
  assert.ok(o.shipped_at);
  const n = history.length;
  const same = await post('/api/admin/orders/53', 4, { shippedAt: new Date(o.shipped_at).toISOString() });
  assert.strictEqual((await same.json()).changed, false);
  assert.strictEqual(history.length, n);
});

test('به‌روزرسانی ترکیبی: اعتبارسنجی با وضعیت نهایی پیشنهادی', async () => {
  // ready + shipped در یک درخواست، سپس completed همراه با delivered
  const o = seed({ id: 54, fulfillment_status: 'ready' });
  let r = await post('/api/admin/orders/54', 4, { fulfillmentStatus: 'completed', shippingStatus: 'shipped' });
  assert.strictEqual(r.status, 200, 'completed همراه با shipped باید با وضعیت نهایی سنجیده شود');
  assert.strictEqual(o.fulfillment_status, 'completed');
  assert.strictEqual(o.shipping_status, 'shipped');
  // completed با وضعیت ارسالِ نهایی ناسازگار رد می‌شود
  const p = seed({ id: 55, fulfillment_status: 'ready' });
  r = await post('/api/admin/orders/55', 4, { fulfillmentStatus: 'completed', shippingStatus: 'awaiting' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(p.fulfillment_status, 'ready');
  // لغو و ارسال با هم: ارسالِ سفارش لغوشده مجاز نیست و هیچ تغییری اعمال نمی‌شود
  const c = seed({ id: 56, fulfillment_status: 'preparing' });
  r = await post('/api/admin/orders/56', 4, { fulfillmentStatus: 'cancelled', shippingStatus: 'shipped' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(c.fulfillment_status, 'preparing');
  assert.strictEqual(c.shipping_status, 'awaiting');
  // انتقال نامعتبر در هر کدام کل درخواست را رد می‌کند
  const d = seed({ id: 57 });
  r = await post('/api/admin/orders/57', 4, { fulfillmentStatus: 'preparing', shippingStatus: 'delivered' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(d.fulfillment_status, 'pending');
  // مقدار غیررشته‌ای
  r = await post('/api/admin/orders/57', 4, { fulfillmentStatus: ['preparing'] });
  assert.strictEqual(r.status, 400);
});

test('توابع وضعیت: وضعیت نهایی پیشنهادی، و رفتار پیش‌فرض بدون آرگومان دوم حفظ می‌شود', () => {
  const o = { kind: 'print', status: 'paid', fulfillment_status: 'ready', shipping_status: 'awaiting' };
  assert.ok(status.checkFulfillmentChange(o, 'completed'));
  assert.strictEqual(status.checkFulfillmentChange(o, 'completed', 'shipped'), null);
  assert.ok(status.checkShippingChange({ ...o, fulfillment_status: 'preparing' }, 'shipped', 'cancelled'));
  assert.strictEqual(status.checkShippedAtChange(o, 'shipped', '2026-01-01T00:00:00.000Z'), null);
  assert.ok(status.checkShippedAtChange(o, 'awaiting', '2026-01-01T00:00:00.000Z'));
  assert.ok(status.checkShippedAtChange({ ...o, status: 'pending' }, 'shipped', '2026-01-01T00:00:00.000Z'));
  assert.strictEqual(status.checkShippedAtChange(o, 'awaiting', null), null);
});

// ---------- RLS ----------
test('supabase-rls.sql: RLS برای order_status_history فعال است و هیچ policy ای ندارد', () => {
  const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '../db/supabase-rls.sql'), 'utf8');
  assert.match(sql, /^ALTER TABLE public\.order_status_history ENABLE ROW LEVEL SECURITY;$/m);
  assert.ok(!/CREATE\s+POLICY/i.test(sql), 'نباید policy عمومی ساخته شود');
});

// ---------- فاز ۳ (اصلاح نهایی): پاک‌کردن تاریخ ارسال ----------
test('checkShippedAtChange: پاک‌کردن تاریخ فقط برای awaiting/not_applicable مجاز است (delivery_failed هم ممنوع)', () => {
  const paid = { kind: 'print', status: 'paid' };
  for (const st of ['shipped', 'delivered', 'delivery_failed']) {
    assert.ok(status.checkShippedAtChange(paid, st, null), `نباید پاک شود: ${st}`);
    assert.strictEqual(status.checkShippedAtChange(paid, st, '2026-01-01T00:00:00.000Z'), null, `ثبت مجاز: ${st}`);
  }
  for (const st of ['awaiting', 'not_applicable']) {
    assert.strictEqual(status.checkShippedAtChange(paid, st, null), null, `پاک‌کردن مجاز: ${st}`);
    assert.ok(status.checkShippedAtChange(paid, st, '2026-01-01T00:00:00.000Z'), `ثبت ممنوع: ${st}`);
  }
  for (const st of ['shipped', 'delivered', 'delivery_failed', 'awaiting']) {
    assert.ok(status.checkShippedAtChange({ ...paid, status: 'pending' }, st, '2026-01-01T00:00:00.000Z'), `پرداخت‌نشده: ${st}`);
    assert.ok(status.checkShippedAtChange({ ...paid, status: 'failed' }, st, '2026-01-01T00:00:00.000Z'), `ناموفق: ${st}`);
  }
});

test('ادمین: تاریخ ارسالِ delivery_failed پاک نمی‌شود، اما برای awaiting پاک می‌شود', async () => {
  const f = seed({ id: 60, shipping_status: 'delivery_failed', shipped: true, shipped_at: new Date('2026-02-01') });
  for (const val of [null, '']) {
    const r = await post('/api/admin/orders/60', 4, { shippedAt: val });
    assert.strictEqual(r.status, 400, `shippedAt=${JSON.stringify(val)}`);
  }
  assert.strictEqual(new Date(f.shipped_at).toISOString(), '2026-02-01T00:00:00.000Z');
  assert.strictEqual(history.length, 0);
  // delivery_failed → shipped همراه با پاک‌کردن تاریخ: وضعیت نهایی shipped است، پس رد می‌شود
  assert.strictEqual((await post('/api/admin/orders/60', 4, { shippingStatus: 'shipped', shippedAt: null })).status, 400);
  // delivery_failed → awaiting همراه با پاک‌کردن تاریخ: وضعیت نهایی awaiting است، پس مجاز است
  let r = await post('/api/admin/orders/60', 4, { shippingStatus: 'awaiting', shippedAt: null });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(f.shipped_at, null);
  assert.strictEqual(f.shipping_status, 'awaiting');

  const a = seed({ id: 61, shipping_status: 'awaiting', shipped_at: new Date('2026-02-01') }); // داده‌ی ناسازگار قدیمی
  r = await post('/api/admin/orders/61', 4, { shippedAt: null });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(a.shipped_at, null);
  assert.ok(history.some((h) => h.order_id === 61 && h.field === 'shipped_at' && h.new_value === null));

  for (const [id, st] of [[62, 'shipped'], [63, 'delivered']]) {
    const o = seed({ id, shipping_status: st, shipped_at: new Date('2026-02-01') });
    assert.strictEqual((await post(`/api/admin/orders/${id}`, 4, { shippedAt: null })).status, 400, st);
    assert.ok(o.shipped_at, st);
  }
});

test('ادمین: سفارش پرداخت‌نشده تاریخ ارسال نمی‌گیرد؛ پرداخت‌شده در وضعیت ارسال‌شده می‌گیرد؛ ترکیب‌های معتبر همچنان کار می‌کنند', async () => {
  const u = seed({ id: 64, status: 'pending', shipping_status: 'not_applicable' });
  assert.strictEqual((await post('/api/admin/orders/64', 4, { shippedAt: '2026-02-01' })).status, 400);
  const noop = await (await post('/api/admin/orders/64', 4, { shippedAt: null })).json();
  assert.strictEqual(noop.changed, false);
  assert.strictEqual(u.shipped_at, null);
  const p = seed({ id: 65, status: 'paid', fulfillment_status: 'ready' });
  let r = await post('/api/admin/orders/65', 4, { fulfillmentStatus: 'completed', shippingStatus: 'shipped', shippedAt: '2026-02-01', postalTrackingNumber: 'AB12345' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([p.fulfillment_status, p.shipping_status, p.shipped], ['completed', 'shipped', true]);
  assert.strictEqual(new Date(p.shipped_at).toISOString(), '2026-02-01T00:00:00.000Z');
  const fields = history.filter((h) => h.order_id === 65).map((h) => h.field).sort();
  assert.deepStrictEqual(fields, ['fulfillment_status', 'shipment_tracking_number', 'shipped_at', 'shipping_status']);
  r = await post('/api/admin/orders/65', 4, { shippedAt: '2026-02-02' }); // تغییر تاریخ در وضعیت ارسال‌شده مجاز است
  assert.strictEqual(r.status, 200);
});

// ---------- مسیر قدیمی «ارسال شد» نباید قواعد فاز ۳ را دور بزند ----------
test('مسیر قدیمی ارسال: فقط فروشنده/ادمین؛ سفارش پرداخت‌نشده، دیجیتال و غیرمالک ۴۰۴/۴۰۳', async () => {
  const o = seed({ id: 70 });
  assert.strictEqual((await post('/api/orders/70/shipped', null, { shipped: true })).status, 401);
  assert.strictEqual((await post('/api/orders/70/shipped', 2, { shipped: true })).status, 403, 'خواننده');
  assert.strictEqual((await post('/api/orders/70/shipped', 6, { shipped: true })).status, 404, 'نویسنده‌ی دیگر');
  assert.strictEqual((await post('/api/orders/abc/shipped', 1, { shipped: true })).status, 404);
  seed({ id: 71, status: 'pending', shipping_status: 'not_applicable' });
  seed({ id: 72, kind: 'digital', shipping_status: 'not_applicable' });
  assert.strictEqual((await post('/api/orders/71/shipped', 1, { shipped: true })).status, 404, 'پرداخت‌نشده');
  assert.strictEqual((await post('/api/orders/72/shipped', 1, { shipped: true })).status, 404, 'دیجیتال');
  assert.strictEqual(o.shipping_status, 'awaiting');
  assert.strictEqual(history.length, 0);
});

test('مسیر قدیمی ارسال: علامت‌گذاری و برگشت، تاریخچه‌ی ثبت‌شده و idempotent بودن', async () => {
  const o = seed({ id: 73 });
  let r = await post('/api/orders/73/shipped', 1, { shipped: true });
  assert.deepStrictEqual(await r.json(), { id: 73, shipped: true });
  assert.deepStrictEqual([o.shipping_status, o.shipped], ['shipped', true]);
  assert.ok(o.shipped_at);
  const n = history.length;
  assert.deepStrictEqual(history.map((h) => [h.field, h.changed_by]).sort(), [['shipped_at', 1], ['shipping_status', 1]]);
  r = await post('/api/orders/73/shipped', 1, { shipped: true }); // دوباره
  assert.strictEqual(r.status, 200);
  assert.strictEqual(history.length, n, 'تکرار، تاریخچه‌ی اضافه نمی‌سازد');
  r = await post('/api/orders/73/shipped', 1, { shipped: false });
  assert.deepStrictEqual(await r.json(), { id: 73, shipped: false });
  assert.deepStrictEqual([o.shipping_status, o.shipped, o.shipped_at], ['awaiting', false, null]);
  assert.strictEqual(history.length, n + 2);
  // ادمین می‌تواند سفارش هر فروشنده‌ای را علامت بزند
  assert.strictEqual((await post('/api/orders/73/shipped', 4, { shipped: true })).status, 200);
});

test('مسیر قدیمی ارسال: سفارش لغوشده، تحویل‌شده، تحویل‌ناموفق و تکمیل‌شده قواعد فاز ۳ را دور نمی‌زنند', async () => {
  const c = seed({ id: 74, fulfillment_status: 'cancelled' });
  assert.strictEqual((await post('/api/orders/74/shipped', 1, { shipped: true })).status, 400);
  assert.deepStrictEqual([c.shipping_status, c.shipped], ['awaiting', false]);

  const d = seed({ id: 75, shipping_status: 'delivered', shipped: true, shipped_at: new Date('2026-02-01'), fulfillment_status: 'completed' });
  assert.strictEqual((await post('/api/orders/75/shipped', 1, { shipped: false })).status, 409);
  assert.deepStrictEqual([d.shipping_status, d.shipped], ['delivered', true]);
  assert.strictEqual((await (await post('/api/orders/75/shipped', 1, { shipped: true })).json()).shipped, true); // بدون تغییر

  const f = seed({ id: 76, shipping_status: 'delivery_failed', shipped: true, shipped_at: new Date('2026-02-01') });
  assert.strictEqual((await post('/api/orders/76/shipped', 1, { shipped: false })).status, 409);
  assert.strictEqual(f.shipping_status, 'delivery_failed');
  assert.strictEqual((await post('/api/orders/76/shipped', 1, { shipped: true })).status, 200); // ارسال مجدد مجاز است
  assert.strictEqual(f.shipping_status, 'shipped');

  const k = seed({ id: 77, shipping_status: 'shipped', shipped: true, shipped_at: new Date('2026-02-01'), fulfillment_status: 'completed' });
  assert.strictEqual((await post('/api/orders/77/shipped', 1, { shipped: false })).status, 409, 'completed بدون ارسال ممنوع است');
  assert.strictEqual(k.shipping_status, 'shipped');
});

test('مسیر قدیمی ارسال: پیش از migration فاز ۳ (بدون ستون shipping_status) رفتار ساده‌ی قبلی حفظ می‌شود', async () => {
  const o = seed({ id: 78 });
  delete o.shipping_status;
  const r = await post('/api/orders/78/shipped', 1, { shipped: true });
  assert.deepStrictEqual(await r.json(), { id: 78, shipped: true });
  assert.strictEqual(o.shipped, true);
  assert.strictEqual(history.length, 0);
});

// ---------- RLS و migration ----------
// بخش اول رفتار واقعی توابع بررسی نقش است (واحد)، بخش دوم بررسی ایستای فایل‌های SQL.
// هیچ‌کدام جایگزین آزمایش روی PostgreSQL/Supabase واقعی نیستند؛ آن آزمایش در این محیط انجام نشده است.
const { evaluateRlsAccess, checkRlsAccess, CHECK_SQL } = require('../db/rlsCheck');
const fsx = require('node:fs'); const pathx = require('node:path');
const sqlOf = (rel) => fsx.readFileSync(pathx.join(__dirname, '..', rel), 'utf8');
const stripComments = (sql) => sql.replace(/--.*$/gm, '');

test('rlsCheck: نقش‌های superuser/BYPASSRLS/مالک مجازند و نقش معمولی (یا FORCE RLS) هشدار می‌گیرد', () => {
  const base = { role_name: 'app_user', rolsuper: false, rolbypassrls: false, table_exists: true, rls_enabled: true, rls_forced: false, is_owner: false };
  assert.strictEqual(evaluateRlsAccess({ ...base, rolsuper: true }).level, 'ok');
  assert.strictEqual(evaluateRlsAccess({ ...base, rolbypassrls: true }).level, 'ok');
  assert.strictEqual(evaluateRlsAccess({ ...base, is_owner: true }).level, 'ok');
  assert.strictEqual(evaluateRlsAccess({ ...base, is_owner: true, rls_forced: true }).level, 'warn');
  const w = evaluateRlsAccess(base);
  assert.strictEqual(w.level, 'warn');
  assert.ok(w.message.includes('app_user') && !/postgres(ql)?:\/\//i.test(w.message), 'نام نقش هست ولی آدرس/رمز اتصال نیست');
  assert.strictEqual(evaluateRlsAccess({ ...base, table_exists: false }).level, 'info');
  assert.strictEqual(evaluateRlsAccess({ ...base, rls_enabled: false }).level, 'info');
  assert.strictEqual(evaluateRlsAccess(undefined).level, 'warn');
});

test('rlsCheck: checkRlsAccess کوئری فقط‌خواندنی می‌زند و نتیجه را ارزیابی می‌کند', async () => {
  const calls = [];
  const db = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ role_name: 'x', rolsuper: false, rolbypassrls: true, table_exists: true, rls_enabled: true, rls_forced: false, is_owner: false }] }; } };
  assert.strictEqual((await checkRlsAccess(db)).level, 'ok');
  assert.strictEqual(calls.length, 1);
  assert.match(calls[0][0], /^SELECT/);
  assert.ok(!/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i.test(CHECK_SQL));
});

test('migration 002 و schema.sql: RLS روی order_status_history بعد از ساخت جدول فعال می‌شود، بدون policy و بدون FORCE', () => {
  for (const rel of ['db/migrations/002_order_tracking.sql', 'db/schema.sql']) {
    const sql = stripComments(sqlOf(rel));
    const create = sql.search(/CREATE TABLE IF NOT EXISTS order_status_history/i);
    const enable = sql.search(/ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;/i);
    assert.ok(create >= 0 && enable > create, `${rel}: ENABLE RLS باید بعد از CREATE TABLE بیاید`);
    assert.ok(!/CREATE\s+POLICY/i.test(sql), `${rel}: policy عمومی نباید ساخته شود`);
    assert.ok(!/FORCE\s+ROW\s+LEVEL\s+SECURITY/i.test(sql), `${rel}: FORCE RLS مالک/بک‌اند را قفل می‌کند`);
    assert.ok(!/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(sql));
    assert.ok(!/GRANT\s+.*order_status_history.*\b(anon|authenticated|public)\b/is.test(sql), `${rel}: نباید به نقش‌های عمومی دسترسی داد`);
  }
});

test('supabase-rls.sql: RLS برای order_status_history (و جدول‌های قبلی) فعال است و policy ای ندارد', () => {
  const sql = stripComments(sqlOf('db/supabase-rls.sql'));
  for (const t of ['users', 'items', 'comments', 'ratings', 'orders', 'order_status_history']) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${t}\\s+ENABLE ROW LEVEL SECURITY;`), t);
  }
  assert.ok(!/CREATE\s+POLICY/i.test(sql) && !/FORCE\s+ROW/i.test(sql));
});

test('کد برنامه به جدول order_status_history فقط با نقش ممتاز دسترسی دارد: هیچ مسیر عمومی (بدون requireAuth/requireAdmin) آن را نمی‌خواند', async () => {
  seed({ id: 90, buyer_id: 3 });
  assert.strictEqual((await get('/api/admin/orders/90')).status, 401);
  assert.strictEqual((await get('/api/admin/orders/90', 2)).status, 403);
  assert.strictEqual((await get('/api/my-orders/90', 2)).status, 404);
  const t = await (await get('/api/tracking/AN-ZZZZZZZZZ2')).text();
  assert.ok(!t.includes('old_value') && !t.includes('history'));
});

// ---------- سفارش‌های من (مالکیت) ----------
test('سفارش‌های من: فقط سفارش خود کاربر؛ دسترسی به سفارش دیگران ۴۰۴؛ بدون یادداشت داخلی؛ کد برای سفارش قدیمی ساخته می‌شود', async () => {
  seed({ id: 20, buyer_id: 2 }); seed({ id: 21, buyer_id: 3 });
  assert.strictEqual((await get('/api/my-orders')).status, 401);
  const list = await (await get('/api/my-orders', 2)).json();
  assert.deepStrictEqual(list.orders.map((x) => x.id), [20]);
  assert.match(list.orders[0].trackingCode, /^AN-/);
  assert.strictEqual((await get('/api/my-orders/21', 2)).status, 404);
  assert.strictEqual((await get('/api/my-orders/21', 4)).status, 404); // حتی ادمین از این مسیر سفارش دیگران را نمی‌گیرد
  assert.strictEqual((await get('/api/my-orders/abc', 2)).status, 404);
  const d = await get('/api/my-orders/20', 2);
  const text = await d.text();
  assert.strictEqual(d.status, 200);
  assert.ok(!text.includes('محرمانه') && !text.includes('admin_notes') && !text.includes('adminNotes'));
  assert.ok(text.includes('1234567890')); // کد پستی خود کاربر
});

test('مشتری نمی‌تواند وضعیت سفارش را تغییر دهد', async () => {
  seed({ id: 30, buyer_id: 2 });
  for (const m of ['POST', 'PUT', 'DELETE']) {
    const r = await fetch(`${base}/api/my-orders/30`, { method: m, headers: H(2), body: JSON.stringify({ fulfillmentStatus: 'completed' }) });
    assert.ok([404, 405].includes(r.status));
  }
  assert.strictEqual(orders[0].fulfillment_status, 'pending');
});

// ---------- پیگیری عمومی ----------
test('پیگیری عمومی: بدون ورود کار می‌کند و فقط حداقل اطلاعات را برمی‌گرداند', async () => {
  const o = seed({ id: 40, tracking_code: 'AN-ABCDEFGHJK', shipping_status: 'shipped', shipment_tracking_number: '24100123456', shipped_at: new Date('2026-02-01') });
  const r = await get('/api/tracking/an-abcdefghjk');
  assert.strictEqual(r.status, 200);
  const text = await r.text();
  const j = JSON.parse(text);
  assert.deepStrictEqual(Object.keys(j.order).sort(), ['createdAt', 'fulfillmentStatus', 'orderType', 'paymentStatus', 'postalTrackingNumber', 'shippedAt', 'shippingStatus']);
  assert.strictEqual(j.order.postalTrackingNumber, '24100123456');
  for (const secret of [o.ship_address, o.ship_phone, o.ship_name, 'buyer@x.ir', 'محرمانه', o.item_title, o.ref_id, o.ship_postal_code, 'buyer']) {
    assert.ok(!text.includes(secret), `نباید فاش شود: ${secret}`);
  }
});

test('پیگیری عمومی: کد نامعتبر ۴۰۰، کد ناموجود ۴۰۴ و شماره‌ی ترتیبی سفارش جواب نمی‌دهد', async () => {
  seed({ id: 41, tracking_code: 'AN-ABCDEFGHJK' });
  assert.strictEqual((await get('/api/tracking/41')).status, 400);
  assert.strictEqual((await get('/api/tracking/AN-123')).status, 400);
  assert.strictEqual((await get('/api/tracking/AN-ZZZZZZZZZZ')).status, 404);
  assert.strictEqual((await get("/api/tracking/AN-'OR'1'='1")).status, 400);
});

// این تست آخر است چون شمارنده‌ی محدودکننده را پر می‌کند
test('پیگیری عمومی: محدودیت تعداد درخواست (۴۲۹) برای حدس‌زدن کدها', async () => {
  let got429 = false;
  for (let i = 0; i < 60 && !got429; i += 1) got429 = (await get('/api/tracking/AN-ZZZZZZZZZZ')).status === 429;
  assert.ok(got429);
});

// فاز ۴: تست مستقیم هندلرهای routes/adminPricing.js و routes/pricing.js.
// نوع: تست «هندلر با بدل Express» + دیتابیس ساختگی در حافظه. Express و PostgreSQL واقعی نیستند (helpers/miniExpress.js).
// middleware واقعی authMiddleware (requireAuth/requireAdmin) اجرا می‌شود؛ فقط jsonwebtoken با بدل ساده جایگزین شده (توکن «uid:<id>»).
// آزمون HTTP واقعی با Express در integration.test.js الگوی قبلی پروژه است و در این محیط (نبودن node_modules) اجرا نشد.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'y'.repeat(40);
process.env.NODE_ENV = 'test';

const mini = require('./helpers/miniExpress');
mini.install();
const { createFakeDb } = require('./helpers/fakePricingDb');

const users = {
  1: { id: 1, name: 'نویسنده', email: 'a@x.ir', role: 'author', is_blocked: false },
  2: { id: 2, name: 'خریدار', email: 'b@x.ir', role: 'reader', is_blocked: false },
  4: { id: 4, name: 'ادمین', email: 'adm@x.ir', role: 'admin', is_blocked: false },
  5: { id: 5, name: 'ادمین بلاک', email: 'bl@x.ir', role: 'admin', is_blocked: true },
};
const db = createFakeDb({
  items: {
    11: { id: 11, owner_id: 1, title: 'کتاب', price: 5000, print_price: 20000, pdf_filename: 'a.pdf', audio_filename: null },
    12: { id: 12, owner_id: 1, title: 'رایگان', price: 0, print_price: null, pdf_filename: 'f.pdf', audio_filename: null },
  },
});
const wrapped = {
  async query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) { const u = users[params[0]]; return { rows: u ? [u] : [], rowCount: u ? 1 : 0 }; }
    return db.pool.query(sql, params);
  },
  connect: db.pool.connect, on() {}, end() {},
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: wrapped };

const admin = require('../routes/adminPricing');
const pub = require('../routes/pricing');
const as = (id) => ({ cookie: `anketnevis_session=uid:${id}` });
const call = (router, method, url, who, body) => mini.dispatch(router, method, url, { headers: who ? as(who) : {}, body });
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

// ---------- مجوزدهی ----------
test('[handler] همه‌ی مسیرهای ادمین: بدون ورود ۴۰۱، کاربر عادی/نویسنده ۴۰۳، ادمین مسدود ۴۰۳', async () => {
  const routes = [
    ['GET', '/'], ['PUT', '/order-types/print'], ['POST', '/rules'], ['PUT', '/rules/1'],
    ['POST', '/rules/1/activate'], ['POST', '/rules/1/deactivate'], ['GET', '/preview?orderType=print&itemId=11'],
  ];
  const before = JSON.stringify([db.state.rules, db.state.types]);
  for (const [m, u] of routes) {
    assert.equal((await call(admin, m, u, null, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount: 1 })).status, 401, `${m} ${u} بدون ورود`);
    assert.equal((await call(admin, m, u, 2, { isActive: false, feeAmount: 1 })).status, 403, `${m} ${u} reader`);
    assert.equal((await call(admin, m, u, 1, { isActive: false, feeAmount: 1 })).status, 403, `${m} ${u} author`);
    assert.equal((await call(admin, m, u, 5)).status, 403, `${m} ${u} مسدود`);
  }
  assert.equal(JSON.stringify([db.state.rules, db.state.types]), before, 'هیچ تغییری روی داده نخورد');
});

// ---------- خواندن ----------
test('[handler] GET /api/admin/pricing: انواع سفارش با قیمت فعلی و همه‌ی قاعده‌ها', async () => {
  const r = await call(admin, 'GET', '/', 4);
  assert.equal(r.status, 200); assert.equal(r.body.currency, 'toman');
  const print = r.body.orderTypes.find((t) => t.code === 'print');
  assert.equal(print.requiresShipping, true); assert.deepEqual(print.effectiveLimits, { min: 1000, max: 100000000 });
  assert.deepEqual(print.currentTotal, { min: 20000, max: 20000 }); assert.equal(print.activeFeeRule, null);
  assert.equal(r.body.orderTypes.find((t) => t.code === 'digital').requiresShipping, false);
  assert.equal(r.body.rules.length, 2);
});

// ---------- ساخت/ویرایش/فعال‌سازی ----------
let feeId;
test('[handler] ساخت قاعده‌ی مبلغ ثابت و اثر آن روی قیمت فعلی', async () => {
  const r = await call(admin, 'POST', '/rules', 4, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'هزینه‌ی ارسال', feeAmount: '۱۵٬۰۰۰' });
  assert.equal(r.status, 201); assert.equal(r.body.rule.feeAmount, 15000); assert.equal(r.body.rule.isActive, true);
  assert.equal(r.body.rule.createdAt !== undefined, true);
  feeId = r.body.rule.id;
  const g = await call(admin, 'GET', '/', 4);
  assert.deepEqual(g.body.orderTypes.find((t) => t.code === 'print').currentTotal, { min: 35000, max: 35000 });
});
test('[handler] قاعده‌ی دوم فعال از همان نوع → ۴۰۹؛ غیرفعال ساخته شود مجاز است', async () => {
  const dup = await call(admin, 'POST', '/rules', 4, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'دوم', feeAmount: 2000 });
  assert.equal(dup.status, 409); assert.equal(dup.body.code, 'ACTIVE_RULE_CONFLICT');
  const off = await call(admin, 'POST', '/rules', 4, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'دوم', feeAmount: 2000, isActive: false });
  assert.equal(off.status, 201); assert.equal(off.body.rule.isActive, false);
  const act = await call(admin, 'POST', `/rules/${off.body.rule.id}/activate`, 4);
  assert.equal(act.status, 409);
  assert.equal((await call(admin, 'GET', '/', 4)).body.rules.filter((r) => r.ruleType === 'flat_fee' && r.isActive).length, 1);
});
test('[handler] ساخت با مقدار نامعتبر ۴۰۰ و بدون تغییر داده', async () => {
  const n = db.state.rules.length;
  for (const b of [
    { orderType: 'print', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: -1 }, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: 0 },
    { orderType: 'print', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: 12.5 }, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: 'abc' },
    { orderType: 'print', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: 99999999999 }, { orderType: 'physical', ruleType: 'flat_fee', labelFa: 'x1', feeAmount: 5 },
    { orderType: 'print', ruleType: 'price_limits', labelFa: 'x1', minPrice: 5000, maxPrice: 1000 },
  ]) assert.equal((await call(admin, 'POST', '/rules', 4, b)).status, 400, JSON.stringify(b));
  assert.equal(db.state.rules.length, n);
});
test('[handler] ویرایش مبلغ، عنوان؛ ویرایش نامعتبر/نامربوط ۴۰۰؛ قاعده‌ی ناموجود ۴۰۴؛ شناسه‌ی غیرعددی ۴۰۴', async () => {
  const u = await call(admin, 'PUT', `/rules/${feeId}`, 4, { feeAmount: 20000, labelFa: 'ارسال پستی' });
  assert.equal(u.status, 200); assert.equal(u.body.rule.feeAmount, 20000); assert.equal(u.body.rule.label, 'ارسال پستی');
  assert.equal((await call(admin, 'PUT', `/rules/${feeId}`, 4, { feeAmount: -5 })).status, 400);
  assert.equal((await call(admin, 'PUT', `/rules/${feeId}`, 4, { minPrice: 5 })).status, 400);
  assert.equal((await call(admin, 'PUT', `/rules/${feeId}`, 4, { orderType: 'digital' })).status, 400);
  assert.equal((await call(admin, 'PUT', '/rules/99999', 4, { feeAmount: 5 })).status, 404);
  assert.equal((await call(admin, 'PUT', '/rules/abc', 4, { feeAmount: 5 })).status, 404);
  assert.equal(db.state.rules.find((r) => r.id === feeId).fee_amount, 20000);
});
test('[handler] غیرفعال/فعال کردن قاعده (idempotent) و اثر آن روی قیمت', async () => {
  const d = await call(admin, 'POST', `/rules/${feeId}/deactivate`, 4);
  assert.equal(d.status, 200); assert.equal(d.body.rule.isActive, false); assert.equal(d.body.changed, true);
  assert.equal((await call(admin, 'POST', `/rules/${feeId}/deactivate`, 4)).body.changed, false);
  assert.equal((await call(pub, 'GET', '/quote?itemId=11&kind=print')).body.quote.total, 20000);
  const a = await call(admin, 'POST', `/rules/${feeId}/activate`, 4);
  assert.equal(a.status, 200); assert.equal(a.body.rule.isActive, true);
  assert.equal((await call(pub, 'GET', '/quote?itemId=11&kind=print')).body.quote.total, 40000);
});
test('[handler] ویرایش نوع سفارش: نام/توضیح/فعال؛ requiresShipping و code ممنوع؛ نوع ناشناخته ۴۰۴', async () => {
  const r = await call(admin, 'PUT', '/order-types/print', 4, { nameFa: 'نسخه‌ی چاپی ویژه', descriptionFa: 'توضیح' });
  assert.equal(r.status, 200); assert.equal(r.body.orderType.name, 'نسخه‌ی چاپی ویژه'); assert.equal(r.body.orderType.requiresShipping, true);
  assert.equal((await call(admin, 'PUT', '/order-types/print', 4, { requiresShipping: false })).status, 400);
  assert.equal((await call(admin, 'PUT', '/order-types/digital', 4, { requiresShipping: true })).status, 400);
  assert.equal((await call(admin, 'PUT', '/order-types/physical', 4, { isActive: false })).status, 404);
  assert.equal((await call(admin, 'PUT', '/order-types/print', 4, {})).status, 400);
  assert.equal(db.state.types.find((t) => t.code === 'print').requires_shipping, true);
});
test('[handler] پیش‌نمایش: قاعده‌ی اعمال‌شده و جمع؛ نوع غیرفعال → available=false', async () => {
  const p = await call(admin, 'GET', '/preview?orderType=print&itemId=11', 4);
  assert.equal(p.body.available, true); assert.equal(p.body.quote.total, 40000); assert.equal(p.body.appliedRules[0].id, feeId);
  assert.equal((await call(admin, 'GET', '/preview?orderType=print&itemId=999', 4)).status, 404);
  assert.equal((await call(admin, 'GET', '/preview?orderType=x&itemId=11', 4)).status, 400);
  await call(admin, 'PUT', '/order-types/print', 4, { isActive: false });
  const off = await call(admin, 'GET', '/preview?orderType=print&itemId=11', 4);
  assert.equal(off.body.available, false); assert.equal(off.body.code, 'ORDER_TYPE_INACTIVE');
  await call(admin, 'PUT', '/order-types/print', 4, { isActive: true });
});

// ---------- مسیرهای عمومی ----------
test('[handler] GET /api/pricing عمومی است، فقط قاعده‌ی فعال را نشان می‌دهد و کش نمی‌شود', async () => {
  await call(admin, 'POST', '/rules', 4, { orderType: 'digital', ruleType: 'flat_fee', labelFa: 'غیرفعال', feeAmount: 100, isActive: false });
  const r = await call(pub, 'GET', '/', null);
  assert.equal(r.status, 200); assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.deepEqual(r.body.orderTypes.map((t) => t.code), ['digital', 'print']);
  assert.deepEqual(r.body.orderTypes.find((t) => t.code === 'print').fee, { label: 'ارسال پستی', amount: 20000 });
  assert.equal(r.body.orderTypes.find((t) => t.code === 'digital').fee, null);
  assert.ok(!JSON.stringify(r.body).includes('note')); // یادداشت داخلی نشت نمی‌کند
});
test('[handler] GET /api/pricing/quote: مبلغ هر نوع سفارش و ورودی نامعتبر', async () => {
  assert.equal((await call(pub, 'GET', '/quote?itemId=11&kind=digital')).body.quote.total, 5000);
  const p = (await call(pub, 'GET', '/quote?itemId=11&kind=print')).body.quote;
  assert.deepEqual([p.itemPrice, p.total, p.fees.length], [20000, 40000, 1]);
  for (const u of ['/quote', '/quote?itemId=x&kind=print', '/quote?itemId=11&kind=x', '/quote?itemId=11&kind[]=print', '/quote?itemId=-1&kind=print']) assert.equal((await call(pub, 'GET', u)).status, 400, u);
  assert.equal((await call(pub, 'GET', '/quote?itemId=999&kind=print')).status, 404);
  assert.equal((await call(pub, 'GET', '/quote?itemId=12&kind=digital')).status, 400); // رایگان
  assert.equal((await call(pub, 'GET', '/quote?itemId=12&kind=print')).status, 400);    // بدون نسخه‌ی چاپی
});
test('[handler] quote برای نوع غیرفعال ۴۰۹ با کد ORDER_TYPE_INACTIVE', async () => {
  await call(admin, 'PUT', '/order-types/digital', 4, { isActive: false });
  const r = await call(pub, 'GET', '/quote?itemId=11&kind=digital');
  assert.equal(r.status, 409); assert.equal(r.body.code, 'ORDER_TYPE_INACTIVE');
  assert.equal((await call(pub, 'GET', '/', null)).body.orderTypes.find((t) => t.code === 'digital').isActive, false);
});
test('[handler] بدون migration: API عمومی پیش‌فرض می‌دهد و API ادمین ۵۰۳ با پیام روشن', async () => {
  db.state.applied = false;
  const r = await call(pub, 'GET', '/', null);
  assert.equal(r.body.source, 'default'); assert.ok(r.body.orderTypes.every((t) => t.isActive));
  const a = await call(admin, 'GET', '/', 4);
  assert.equal(a.status, 503); assert.equal(a.body.code, 'MIGRATION_REQUIRED');
  assert.equal((await call(admin, 'POST', '/rules', 4, { orderType: 'print', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount: 5 })).status, 503);
  db.state.applied = true;
});
test('[handler] خطای غیرمنتظره دیتابیس: ۵۰۰ عمومی بدون نشت جزئیات', async () => {
  const orig = db.state.rules;
  db.state.rules = null; // خراب‌کردن عمدی
  const r = await quiet(() => call(admin, 'GET', '/', 4));
  db.state.rules = orig;
  assert.equal(r.status, 500); assert.deepEqual(r.body, { error: 'مشکلی در سرور پیش آمد.' });
});

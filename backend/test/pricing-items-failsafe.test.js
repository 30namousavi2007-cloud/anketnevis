// بازبینی نهایی فاز ۴: مسیرهای واقعی POST/PUT routes/items.js وقتی محدوده‌ی قیمت قابل خواندن نیست.
// نوع: تست هندلر با بدل Express/multer/jsonwebtoken + دیتابیس ساختگی در حافظه (نه Express/PostgreSQL واقعی).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os'); const path = require('path'); const fs = require('fs');
process.env.JWT_SECRET = 'y'.repeat(40);
process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'));

const mini = require('./helpers/miniExpress');
mini.install();
const { createFakeDb } = require('./helpers/fakePricingDb');

const users = { 1: { id: 1, name: 'نویسنده', email: 'a@x.ir', role: 'author', is_blocked: false } };
const db = createFakeDb({ items: {} });
db.state.rules.find((r) => r.id === 1).min_price = 5000; // سیاست ادمین: حداقل قیمت دیجیتال ۵۰۰۰
const writes = []; let failLimits = false; let failRegclass = false;
const SECRET = 'password authentication failed for user "postgres" postgres://u:SuperSecret@db.example:5432/app';
const wrapped = {
  async query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) { const u = users[params[0]]; return { rows: u ? [u] : [], rowCount: u ? 1 : 0 }; }
    if (failRegclass && /to_regclass\('public\.pricing_rules'\)/.test(q)) throw Object.assign(new Error(SECRET), { code: '57P03' });
    if (failLimits && /FROM pricing_rules WHERE rule_type = 'price_limits'/.test(q)) throw Object.assign(new Error(SECRET), { code: '57P03' });
    if (/^SELECT owner_id FROM items WHERE id = \$1/.test(q)) return { rows: [{ owner_id: 1 }], rowCount: 1 };
    if (/^(INSERT INTO items|UPDATE items)/.test(q)) {
      writes.push(q);
      return { rows: [{ id: 50, title: 't', author_name: 'n', category: 'books', item_type: 'x', description: '', cover_gradient: 'g', rating: 0, rating_count: 0, owner_id: 1, price: params[7] ?? params[5], print_price: params[8] ?? params[6], created_at: new Date() }], rowCount: 1 };
    }
    return db.pool.query(sql, params);
  },
  connect: db.pool.connect, on() {}, end() {},
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: wrapped };
const items = require('../routes/items');
const pub = require('../routes/pricing');

const H = { cookie: 'anketnevis_session=uid:1' };
const post = (body) => mini.dispatch(items, 'POST', '/', { headers: H, body });
const put = (body) => mini.dispatch(items, 'PUT', '/50', { headers: H, body });
const quiet = async (fn) => { const e = console.error; const w = console.warn; const logs = []; console.error = (...a) => logs.push(a.join(' ')); console.warn = console.error; try { return { r: await fn(), logs }; } finally { console.error = e; console.warn = w; } };
const body = (price) => ({ title: 'اثر', category: 'books', description: 'x', price });

test('[handler] دیتابیس سالم: قیمت ۱ تومان با حداقل ۵۰۰۰ رد می‌شود؛ ۵۰۰۰ پذیرفته می‌شود (POST و PUT)', async () => {
  assert.equal((await post(body(1))).status, 400);
  assert.equal((await put(body(1))).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await post(body(5000))).status, 201);
  assert.equal((await put(body(5000))).status, 200);
  writes.length = 0;
});

for (const [label, flag] of [['خواندن قاعده‌های فعال شکست می‌خورد', 'failLimits'], ['بررسی وجود جدول شکست می‌خورد', 'failRegclass']]) {
  test(`[handler] ${label}: POST و PUT با ۵۰۳ امن رد می‌شوند، چیزی ذخیره نمی‌شود، جزئیات نشت نمی‌کند`, async () => {
    failLimits = flag === 'failLimits'; failRegclass = flag === 'failRegclass';
    try {
      for (const call of [post, put]) {
        const { r, logs } = await quiet(() => call(body(1))); // قیمت ۱ که سیاست ادمین آن را رد می‌کرد
        assert.equal(r.status, 503); assert.equal(r.body.code, 'PRICE_LIMITS_UNAVAILABLE');
        assert.ok(!/SuperSecret|postgres|password|SELECT|pricing_rules|5432/i.test(JSON.stringify(r.body)), 'پاسخ بدون جزئیات فنی');
        assert.ok(logs.every((l) => !/SuperSecret|postgres:\/\/|password/.test(l)), 'لاگ بدون رمز/آدرس اتصال');
      }
      assert.equal(writes.length, 0, 'هیچ INSERT/UPDATE اجرا نشد');
    } finally { failLimits = false; failRegclass = false; }
  });
}

test('[handler] خطا باعث پذیرفتن قیمت نمی‌شود؛ بعد از رفع خطا رفتار عادی برمی‌گردد', async () => {
  assert.equal((await post(body(1))).status, 400);
});

test('[handler] بدون migration 003 (جدول وجود ندارد): رفتار legacy حفظ شده (قیمت ۱ پذیرفته می‌شود)', async () => {
  db.state.applied = false;
  try { assert.equal((await post(body(1))).status, 201); } finally { db.state.applied = true; writes.length = 0; }
});

test('[handler] GET /api/pricing عمومی هم هنگام خطای محدوده ۵۰۳ امن می‌دهد (نه ۵۰۰ و نه پیش‌فرض)', async () => {
  failLimits = true;
  try {
    const { r } = await quiet(() => mini.dispatch(pub, 'GET', '/', {}));
    assert.equal(r.status, 503); assert.equal(r.body.code, 'PRICE_LIMITS_UNAVAILABLE');
    assert.ok(!/SuperSecret|postgres/i.test(JSON.stringify(r.body)));
  } finally { failLimits = false; }
});

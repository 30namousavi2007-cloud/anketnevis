// تست‌های «اتمیک‌بودن پرداخت و تاریخچه‌ی وضعیت سفارش» (فاز ۳ – اصلاح نهایی)
//
// ⚠️ نوع دیتابیس: **ساختگی (MOCK) در حافظه** – نه PostgreSQL و نه Supabase واقعی.
// دیتابیس ساختگی این فایل «رفتار تراکنش» را شبیه‌سازی می‌کند (BEGIN/COMMIT/ROLLBACK با لغو نوشتن‌ها و قفل ردیف برای
// FOR UPDATE) تا منطق مسیر پرداخت آزمایش شود؛ اما درستیِ SQL، قفل‌گذاری و محدودیت‌های واقعی PostgreSQL را ثابت نمی‌کند.
// آزمایش روی PostgreSQL واقعی باید جداگانه و روی یک دیتابیس آزمایشی (نه production) انجام شود.
// زرین‌پال و ایمیل هم ساختگی‌اند. این تست‌ها HTTP/سرور بالا نمی‌آورند: handler مسیر /callback مستقیم صدا زده می‌شود.
process.env.JWT_SECRET = 'p'.repeat(40);
process.env.DATABASE_URL = 'postgres://u:p@localhost/db';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');

// ---------- دیتابیس ساختگی با تراکنش (MOCK) ----------
let orders = [];
let history = [];
let failWhen = null;       // (q, params) => boolean : تزریق خطا
let lockWaits = 0;         // چند بار یک تراکنش منتظر قفل ردیف ماند (اثبات اینکه تست هم‌زمانی واقعاً برخورد داشته)
let historyTableExists = true;
const queryLog = [];       // همه‌ی کوئری‌های مسیر تراکنش (برای بررسی «کوئری نزده است»)
const rowLocks = new Map(); // orderId -> { holder, queue: [] }

const norm = (s) => s.replace(/\s+/g, ' ').trim();

async function acquireLock(id, holder) {
  const l = rowLocks.get(id) || { holder: null, queue: [] };
  rowLocks.set(id, l);
  if (l.holder === holder) return;
  if (l.holder) {
    lockWaits += 1;
    await new Promise((resolve) => l.queue.push(resolve));
  }
  l.holder = holder;
}
function releaseLocks(holder) {
  for (const l of rowLocks.values()) {
    if (l.holder === holder) {
      l.holder = null;
      const next = l.queue.shift();
      if (next) next();
    }
  }
}

// ctx: { undo: [] } برای کلاینت داخل تراکنش، یا null برای pool.query بیرون از تراکنش
async function exec(sql, params, ctx, holder) {
  const q = norm(sql);
  queryLog.push(q);
  // هر کوئری یک چرخه‌ی حلقه‌ی رویداد وقت می‌گیرد (مثل رفت‌وبرگشت شبکه)، تا تراکنش‌های هم‌زمان واقعاً در هم بپیچند
  await new Promise((resolve) => setImmediate(resolve));
  if (failWhen && failWhen(q, params)) throw new Error('خطای تزریق‌شده‌ی دیتابیس (تست)');
  const rec = (undo) => { if (ctx) ctx.undo.push(undo); };

  if (/^SELECT \* FROM orders WHERE authority = \$1/.test(q)) {
    const o = orders.find((x) => x.authority === params[0]);
    return { rows: o ? [{ ...o }] : [], rowCount: o ? 1 : 0 };
  }
  if (/^SELECT \* FROM orders WHERE id = \$1 FOR UPDATE$/.test(q)) {
    await acquireLock(params[0], holder);
    const o = orders.find((x) => x.id === params[0]);
    return { rows: o ? [{ ...o }] : [], rowCount: o ? 1 : 0 };
  }
  if (/^UPDATE orders SET status = 'paid', ref_id = \$2, paid_at = now\(\) WHERE id = \$1 AND status IN \('pending', 'failed'\) RETURNING \*/.test(q)) {
    const o = orders.find((x) => x.id === params[0] && ['pending', 'failed'].includes(x.status));
    if (!o) return { rows: [], rowCount: 0 };
    const before = { ...o };
    Object.assign(o, { status: 'paid', ref_id: String(params[1]), paid_at: new Date() });
    rec(() => { Object.keys(o).forEach((k) => delete o[k]); Object.assign(o, before); });
    return { rows: [{ ...o }], rowCount: 1 };
  }
  if (/^SELECT to_regclass\('public\.order_status_history'\) AS t$/.test(q)) {
    return { rows: [{ t: historyTableExists ? 'order_status_history' : null }], rowCount: 1 };
  }
  if (/^UPDATE orders SET shipping_status = \$2, fulfillment_status = \$3, updated_at = now\(\) WHERE id = \$1 RETURNING \*/.test(q)) {
    const o = orders.find((x) => x.id === params[0]);
    const before = { ...o };
    Object.assign(o, { shipping_status: params[1], fulfillment_status: params[2], updated_at: new Date() });
    rec(() => { Object.keys(o).forEach((k) => delete o[k]); Object.assign(o, before); });
    return { rows: [{ ...o }], rowCount: 1 };
  }
  if (/^INSERT INTO order_status_history \(order_id, field, old_value, new_value, changed_by\) VALUES \(\$1, \$2, \$3, \$4, \$5\)$/.test(q)) {
    const row = { order_id: params[0], field: params[1], old_value: params[2], new_value: params[3], changed_by: params[4] };
    // کلید خارجی: changed_by یا NULL است یا کاربر واقعی. شناسه‌ی ساختگی (مثل 0 یا -1) رد می‌شود.
    if (row.changed_by !== null && ![1, 2, 3, 4].includes(row.changed_by)) throw new Error('نقض کلید خارجی changed_by (شبیه‌سازی)');
    history.push(row);
    rec(() => { history.splice(history.indexOf(row), 1); });
    return { rows: [], rowCount: 1 };
  }
  if (/^SELECT DISTINCT email FROM users/.test(q)) return { rows: [{ email: 'admin@x.ir' }], rowCount: 1 };
  if (/^SELECT name, email FROM users WHERE id = \$1/.test(q)) return { rows: [{ name: 'خریدار', email: 'buyer@x.ir' }], rowCount: 1 };
  throw new Error('کوئری پیش‌بینی‌نشده در تست: ' + q);
}

let clientSeq = 0;
const fakePool = {
  query: (sql, params = []) => exec(sql, params, null, null),
  async connect() {
    const holder = ++clientSeq;
    const ctx = { undo: [] };
    return {
      async query(sql, params = []) {
        const q = norm(sql);
        if (q === 'BEGIN') { ctx.undo = []; queryLog.push(q); return { rows: [], rowCount: 0 }; }
        if (q === 'COMMIT') { queryLog.push(q); ctx.undo = []; releaseLocks(holder); return { rows: [], rowCount: 0 }; }
        if (q === 'ROLLBACK') { queryLog.push(q); ctx.undo.reverse().forEach((u) => u()); ctx.undo = []; releaseLocks(holder); return { rows: [], rowCount: 0 }; }
        return exec(sql, params, ctx, holder);
      },
      release() { releaseLocks(holder); },
    };
  },
  on() {},
  end() {},
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };

const printMails = [];
const mailerPath = require.resolve('../utils/mailer');
require.cache[mailerPath] = {
  id: mailerPath, filename: mailerPath, loaded: true,
  exports: { sendOtpEmail: async () => {}, sendPrintOrderEmail: async (to, order) => { printMails.push({ to, orderId: order.id }); } },
};

const zarinpal = require('../utils/zarinpal');
const payments = require('../routes/payments');
const verifyLog = [];
const stubVerify = (fn) => { zarinpal.verifyPayment = async (args) => { verifyLog.push(args); return fn(args); }; };

// handler واقعی /callback را از خود router می‌گیریم و بدون HTTP صدا می‌زنیم
const cbHandler = payments.stack.find((l) => l.route && l.route.path === '/callback').route.stack[0].handle;
async function callback(authority, status = 'OK') {
  let location = null;
  const req = { query: { Authority: authority, Status: status } };
  const res = { redirect(url) { location = url; } };
  await cbHandler(req, res);
  return location;
}
const flush = () => new Promise((r) => setTimeout(r, 25)); // ایمیل بعد از COMMIT و بدون await ارسال می‌شود

let seq = 0;
const mkOrder = (over = {}) => {
  seq += 1;
  const o = {
    id: 500 + seq, item_id: 11, item_title: 'کتاب', seller_id: 1, buyer_id: 2, kind: 'digital', amount: 5000,
    status: 'pending', fulfillment_status: 'pending', shipping_status: 'not_applicable', ref_id: null, paid_at: null,
    authority: 'A' + String(seq).padStart(35, '0'), tracking_code: 'AN-ABCDEFGHJK', shipped: false, shipped_at: null,
    ship_name: over.kind === 'print' ? 'علی رضایی' : null, ship_address: over.kind === 'print' ? 'تهران خیابان ولیعصر پلاک ۱۲ واحد ۳' : null,
    ship_phone: over.kind === 'print' ? '09121234567' : null, ship_postal_code: over.kind === 'print' ? '1234567890' : null,
    ...over,
  };
  orders.push(o);
  return o;
};

test.beforeEach(() => {
  orders = []; history = []; failWhen = null; lockWaits = 0; historyTableExists = true;
  queryLog.length = 0; printMails.length = 0; verifyLog.length = 0; rowLocks.clear();
  stubVerify(async () => ({ ok: true, code: 100, refId: '9001' }));
});

// ایمیل چاپی بعد از callback «بدون await» ارسال می‌شود؛ صبر می‌کنیم تا ایمیل یک تست به تست بعدی نشت نکند
test.afterEach(flush);

const rows = (orderId) => history.filter((h) => h.order_id === orderId).map((h) => [h.field, h.old_value, h.new_value]);

// ======================= ثبت در تاریخچه =======================
test('[MOCK-DB] pending → paid برای سفارش دیجیتال: پرداخت و وضعیت اجرا (completed) در تاریخچه ثبت می‌شود', async () => {
  const o = mkOrder({ kind: 'digital' });
  const loc = await callback(o.authority);
  assert.match(loc, /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.fulfillment_status, 'completed');
  assert.strictEqual(o.shipping_status, 'not_applicable');
  assert.deepStrictEqual(rows(o.id), [
    ['payment_status', 'pending', 'paid'],
    ['fulfillment_status', 'pending', 'completed'],
  ]);
});

test('[MOCK-DB] سفارش چاپی: وضعیت ارسال not_applicable → awaiting ثبت می‌شود و وضعیت اجرا دست نمی‌خورد', async () => {
  const o = mkOrder({ kind: 'print', amount: 20000 });
  await callback(o.authority);
  assert.strictEqual(o.shipping_status, 'awaiting');
  assert.strictEqual(o.fulfillment_status, 'pending');
  assert.deepStrictEqual(rows(o.id), [
    ['payment_status', 'pending', 'paid'],
    ['shipping_status', 'not_applicable', 'awaiting'],
  ]);
});

test('[MOCK-DB] سفارش failed قدیمی که زرین‌پال پرداختش را تأیید کرده: failed → paid ثبت می‌شود', async () => {
  const o = mkOrder({ kind: 'print', status: 'failed' });
  await callback(o.authority, 'NOK'); // Status آدرس بی‌اعتبار است؛ فقط verify تعیین‌کننده است
  assert.strictEqual(o.status, 'paid');
  assert.deepStrictEqual(rows(o.id)[0], ['payment_status', 'failed', 'paid']);
  assert.ok(rows(o.id).some((r) => r[0] === 'shipping_status' && r[2] === 'awaiting'));
});

test('[MOCK-DB] بازیگر سیستمی: changed_by برابر NULL است (نه شناسه‌ی ساختگی) و کلید خارجی نقض نمی‌شود', async () => {
  const o = mkOrder({ kind: 'print' });
  await callback(o.authority);
  assert.ok(history.length >= 2);
  assert.ok(history.every((h) => h.changed_by === null));
});

test('[MOCK-DB] تاریخچه اطلاعات خصوصی ندارد: بدون authority، ref_id، ایمیل، آدرس، تلفن و کد پستی', async () => {
  const o = mkOrder({ kind: 'print' });
  await callback(o.authority);
  const dump = JSON.stringify(history);
  for (const secret of [o.authority, '9001', 'buyer@x.ir', 'ولیعصر', '09121234567', '1234567890', 'علی رضایی']) {
    assert.ok(!dump.includes(secret), `تاریخچه نباید شامل «${secret}» باشد`);
  }
  assert.ok(history.every((h) => ['payment_status', 'shipping_status', 'fulfillment_status'].includes(h.field)));
});

test('[MOCK-DB] تاریخچه‌ی موجود حفظ می‌شود (سطر قبلی دست‌نخورده می‌ماند و فقط سطرهای تازه اضافه می‌شوند)', async () => {
  const o = mkOrder({ kind: 'digital', status: 'failed' });
  const old = { order_id: o.id, field: 'admin_notes', old_value: null, new_value: '(یادداشت داخلی تغییر کرد)', changed_by: 4 };
  history.push(old);
  await callback(o.authority);
  assert.strictEqual(history[0], old);
  assert.deepStrictEqual({ ...history[0] }, { ...old });
  assert.ok(history.length > 1);
});

// ======================= اتمیک‌بودن و rollback =======================
test('[MOCK-DB] خطا هنگام نوشتن تاریخچه: پرداخت، وضعیت اولیه و تاریخچه همه rollback می‌شوند و ایمیلی نمی‌رود', async () => {
  const o = mkOrder({ kind: 'print' });
  let inserts = 0;
  failWhen = (q) => /^INSERT INTO order_status_history/.test(q) && (inserts += 1) === 2; // ردیف اول نوشته می‌شود، دومی خطا می‌دهد
  const loc = await callback(o.authority);
  await flush();
  assert.match(loc, /payment=error/);
  assert.strictEqual(o.status, 'pending');
  assert.strictEqual(o.ref_id, null);
  assert.strictEqual(o.paid_at, null);
  assert.strictEqual(o.shipping_status, 'not_applicable');
  assert.strictEqual(history.length, 0, 'ردیف اول تاریخچه هم باید برگردد');
  assert.strictEqual(printMails.length, 0);
  assert.ok(queryLog.includes('ROLLBACK') && !queryLog.includes('COMMIT'));
  // تلاش بعدی (مثلاً رفرش کاربر) سالم کار می‌کند و دقیقاً یک دسته تاریخچه می‌سازد
  failWhen = null;
  assert.match(await callback(o.authority), /payment=ok/);
  await flush();
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(history.length, 2);
  assert.strictEqual(printMails.length, 1);
});

test('[MOCK-DB] خطا هنگام به‌روزرسانی وضعیت اولیه (بعد از paid شدن در همان تراکنش): پرداخت هم برمی‌گردد', async () => {
  const o = mkOrder({ kind: 'digital' });
  failWhen = (q) => /^UPDATE orders SET shipping_status = \$2/.test(q);
  const loc = await callback(o.authority);
  assert.match(loc, /payment=error/);
  assert.strictEqual(o.status, 'pending');
  assert.strictEqual(o.fulfillment_status, 'pending');
  assert.strictEqual(o.paid_at, null);
  assert.strictEqual(history.length, 0);
});

test('[MOCK-DB] خطا هنگام UPDATE پرداخت: هیچ تغییری و هیچ تاریخچه‌ای نمی‌ماند', async () => {
  const o = mkOrder({ kind: 'print' });
  failWhen = (q) => /^UPDATE orders SET status = 'paid'/.test(q);
  assert.match(await callback(o.authority), /payment=error/);
  assert.strictEqual(o.status, 'pending');
  assert.strictEqual(history.length, 0);
  assert.strictEqual(printMails.length, 0);
});

// ======================= هم‌زمانی و تکرار =======================
test('[MOCK-DB] callback های هم‌زمان: تاریخچه تکراری ساخته نمی‌شود و فقط یک ایمیل می‌رود', async () => {
  const o = mkOrder({ kind: 'print' });
  stubVerify(async () => { await new Promise((r) => setTimeout(r, 15)); return { ok: true, code: 100, refId: '9002' }; });
  const locs = await Promise.all([1, 2, 3, 4, 5].map((i) => callback(o.authority, i % 2 ? 'OK' : 'NOK')));
  await flush();
  for (const l of locs) assert.match(l, /payment=ok/);
  assert.strictEqual(o.status, 'paid');
  assert.ok(lockWaits > 0, 'تست باید واقعاً برخورد روی قفل ردیف را شبیه‌سازی کرده باشد');
  assert.deepStrictEqual(rows(o.id), [
    ['payment_status', 'pending', 'paid'],
    ['shipping_status', 'not_applicable', 'awaiting'],
  ]);
  assert.strictEqual(printMails.length, 1);
});

test('[MOCK-DB] markOrderPaid مستقیم، هم‌زمان: دقیقاً یکی outcome=paid می‌گیرد و بقیه already_paid', async () => {
  const o = mkOrder({ kind: 'digital' });
  const rs = await Promise.all([1, 2, 3, 4].map(() => payments.markOrderPaid(o.id, '9003')));
  assert.strictEqual(rs.filter((r) => r.outcome === 'paid').length, 1);
  assert.strictEqual(rs.filter((r) => r.outcome === 'already_paid').length, 3);
  assert.strictEqual(history.filter((h) => h.field === 'payment_status').length, 1);
});

test('[MOCK-DB] callback های تکراریِ پشت‌سرهم: verify و ایمیل و تاریخچه فقط یک‌بار', async () => {
  const o = mkOrder({ kind: 'print' });
  for (let i = 0; i < 3; i += 1) assert.match(await callback(o.authority, i === 2 ? 'NOK' : 'OK'), /payment=ok/);
  await flush();
  assert.strictEqual(verifyLog.length, 1);
  assert.strictEqual(printMails.length, 1);
  assert.strictEqual(history.length, 2);
});

test('[MOCK-DB] سفارش دیجیتال ایمیل چاپی نمی‌فرستد', async () => {
  const o = mkOrder({ kind: 'digital' });
  await callback(o.authority);
  await flush();
  assert.strictEqual(printMails.length, 0);
});

// ======================= verify ناموفق =======================
test('[MOCK-DB] verify ناموفق، ناقص یا خطای شبکه: سفارش، وضعیت‌ها و تاریخچه بدون تغییر می‌مانند', async () => {
  for (const impl of [
    async () => ({ ok: false, code: -51 }),
    async () => ({ ok: false, inconclusive: true }),
    async () => { throw new Error('ECONNRESET'); },
  ]) {
    const o = mkOrder({ kind: 'print' });
    const before = { ...o };
    stubVerify(impl);
    const loc = await callback(o.authority, 'OK'); // Status=OK هم اعتبار ندارد
    assert.match(loc, /payment=(failed|error)/);
    assert.deepStrictEqual({ ...o }, before);
    assert.strictEqual(history.length, 0);
  }
  assert.strictEqual(printMails.length, 0);
  assert.ok(!queryLog.includes('BEGIN'), 'بدون تأیید زرین‌پال تراکنشی شروع نمی‌شود');
});

test('[MOCK-DB] مبلغ verify همیشه مبلغ ذخیره‌شده‌ی سفارش است', async () => {
  const o = mkOrder({ kind: 'print', amount: 20000 });
  await callback(o.authority);
  assert.deepStrictEqual(verifyLog, [{ amountToman: 20000, authority: o.authority }]);
});

// ======================= سفارش‌های موجود =======================
test('[MOCK-DB] سفارش paid موجود دست‌نخورده می‌ماند: verify، تاریخچه و ایمیل ندارد', async () => {
  const o = mkOrder({ kind: 'print', status: 'paid', ref_id: 'OLD', shipping_status: 'shipped', fulfillment_status: 'preparing', paid_at: new Date('2026-01-01') });
  const before = { ...o };
  assert.match(await callback(o.authority), /payment=ok/);
  await flush();
  assert.deepStrictEqual({ ...o }, before);
  assert.strictEqual(history.length, 0);
  assert.strictEqual(verifyLog.length, 0);
  assert.strictEqual(printMails.length, 0);
});

test('[MOCK-DB] بازیابی سفارش failed قدیمی، وضعیتی را که ادمین قبلاً عوض کرده بازنویسی نمی‌کند (مثلاً لغو)', async () => {
  const o = mkOrder({ kind: 'digital', status: 'failed', fulfillment_status: 'cancelled' });
  await callback(o.authority);
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.fulfillment_status, 'cancelled');
  assert.deepStrictEqual(rows(o.id), [['payment_status', 'failed', 'paid']]);
});

// ======================= سازگاری بدون migration 002 =======================
test('[MOCK-DB] بدون migration 002 (ستون‌های فاز ۳ نیست): پرداخت ثبت می‌شود، تاریخچه ثبت نمی‌شود و گزارش هم نمی‌شود', async () => {
  const o = mkOrder({ kind: 'print' });
  delete o.shipping_status; delete o.fulfillment_status; delete o.tracking_code;
  const errors = []; const origErr = console.error; console.error = (...a) => errors.push(a.join(' '));
  let result;
  try { result = await payments.markOrderPaid(o.id, '9004'); } finally { console.error = origErr; }
  assert.strictEqual(result.outcome, 'paid');
  assert.strictEqual(result.historyRecorded, false, 'نباید ادعا شود تاریخچه نوشته شده');
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(history.length, 0);
  assert.ok(!queryLog.some((q) => /order_status_history|shipping_status/.test(q)), 'هیچ کوئری‌ای به ستون/جدول فاز ۳ نزده است');
  assert.ok(errors.some((e) => e.includes('migration 002')), 'وضعیت باید لاگ شود');
});

test('[MOCK-DB] بدون migration 002 از مسیر callback: کاربر payment=ok می‌بیند و ایمیل چاپی می‌رود', async () => {
  const o = mkOrder({ kind: 'print' });
  delete o.shipping_status; delete o.fulfillment_status;
  const origErr = console.error; console.error = () => {};
  try { assert.match(await callback(o.authority), /payment=ok/); } finally { console.error = origErr; }
  await flush();
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(history.length, 0);
  assert.strictEqual(printMails.length, 1);
});

for (const kind of ['print', 'digital']) {
  test(`[MOCK-DB] ستون‌ها هست ولی جدول order_status_history نیست (${kind}): فقط پرداخت ثبت می‌شود؛ وضعیت ارسال/اجرا بدون تغییر، بدون تاریخچه، historyRecorded=false`, async () => {
    historyTableExists = false;
    const o = mkOrder({ kind });
    const errors = []; const origErr = console.error; console.error = (...a) => errors.push(a.join(' '));
    let result;
    try { result = await payments.markOrderPaid(o.id, '9005'); } finally { console.error = origErr; }
    assert.strictEqual(result.outcome, 'paid');
    assert.strictEqual(result.historyRecorded, false);
    assert.strictEqual(o.status, 'paid');
    assert.strictEqual(o.shipping_status, 'not_applicable');
    assert.strictEqual(o.fulfillment_status, 'pending');
    assert.strictEqual(history.length, 0);
    assert.ok(!queryLog.some((q) => /^UPDATE orders SET shipping_status|^INSERT INTO order_status_history/.test(q)), 'هیچ UPDATE وضعیت اولیه یا INSERT تاریخچه‌ای نباید زده شود');
    assert.ok(queryLog.includes('COMMIT'));
    assert.ok(errors.some((e) => e.includes('order_status_history')), 'هشدار روشن لاگ شود');
  });
}

test('[MOCK-DB] markOrderPaid با migration 002: historyRecorded=true', async () => {
  const o = mkOrder({ kind: 'digital' });
  const r = await payments.markOrderPaid(o.id, '9006');
  assert.strictEqual(r.outcome, 'paid');
  assert.strictEqual(r.historyRecorded, true);
});

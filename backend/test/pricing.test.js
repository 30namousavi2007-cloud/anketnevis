// فاز ۴: تست واحد و «یکپارچه‌ی ساختگی» هسته‌ی قیمت‌گذاری و ثبت سفارش.
// نوع: بخش‌های «Unit» توابع خالص‌اند. بخش‌های «Mock-DB» با دیتابیس ساختگی در حافظه (helpers/fakePricingDb.js) اجرا می‌شوند، نه PostgreSQL/Supabase واقعی.
// این فایل هیچ پکیج npm ای نیاز ندارد. هیچ تماس شبکه‌ای (زرین‌پال واقعی) انجام نمی‌شود.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../utils/pricing');
const { createCheckoutOrder } = require('../utils/checkout');
const { validatePostalCode, toEnglishDigits } = require('../utils/postalCode');
const { createFakeDb } = require('./helpers/fakePricingDb');

// ---------- ابزار ----------
const ITEMS = () => ({
  11: { id: 11, owner_id: 1, title: 'کتاب', price: 5000, print_price: 20000, pdf_filename: 'a.pdf', audio_filename: null },
  12: { id: 12, owner_id: 1, title: 'رایگان', price: 0, print_price: null, pdf_filename: 'f.pdf', audio_filename: null },
  13: { id: 13, owner_id: 1, title: 'بدون چاپی', price: 7000, print_price: null, pdf_filename: 'g.pdf', audio_filename: null },
  14: { id: 14, owner_id: 1, title: 'بدون فایل', price: 7000, print_price: 9000, pdf_filename: null, audio_filename: null },
});
// همان قواعد parseShipping در routes/payments.js (آن فایل Express می‌خواهد؛ اینجا همان منطق با توابع خود پروژه تکرار شده)
function parseShipping(body) {
  const name = String(body?.name || '').trim();
  const address = String(body?.address || '').trim();
  const phone = toEnglishDigits(body?.phone || '').replace(/[\s\-()]/g, '');
  if (name.length < 3) return { error: 'نام و نام خانوادگی گیرنده را کامل وارد کنید.' };
  if (address.length < 15) return { error: 'آدرس را کامل وارد کنید (استان، شهر، خیابان و پلاک).' };
  if (!/^\+?\d{8,15}$/.test(phone)) return { error: 'شماره تماس معتبر نیست.' };
  const postal = validatePostalCode(body?.postalCode);
  if (!postal.ok) return { error: postal.error };
  return { shipping: { name, address, phone, postalCode: postal.value } };
}
const SHIP = { name: 'علی رضایی', address: 'تهران، خیابان ولیعصر، پلاک ۱۲', phone: '09121234567', postalCode: '1234567890' };
const BUYER = { id: 2, email: 'b@x.ir', role: 'reader' };

function setup(opts = {}) {
  const db = createFakeDb({ items: ITEMS(), ...opts });
  const withTransaction = async (fn) => {
    const c = await db.pool.connect();
    try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); return out; }
    catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  };
  let access = false;
  const run = (body, user = BUYER) => createCheckoutOrder({ withTransaction, userHasAccess: async () => access, parseShipping, user, body });
  return { ...db, run, setAccess: (v) => { access = v; }, withTransaction };
}
const addFee = (s, amount = 15000, active = true) => s.state.rules.push({ id: s.state.nextRuleId++, order_type: 'print', rule_type: 'flat_fee', label_fa: 'هزینه‌ی ارسال', fee_amount: amount, min_price: null, max_price: null, is_active: active, note: null });

// ===================== Unit: ورودی‌ها =====================
test('[unit] parseAmount: فقط عدد صحیح (ارقام فارسی/جداکننده مجاز)', () => {
  assert.equal(P.parseAmount('۱٬۵۰۰'), 1500);
  assert.equal(P.parseAmount(1500), 1500);
  for (const bad of ['-5', '1.5', '1e3', '', 'abc', null, undefined, NaN, 1.5, -1 / 0, {}, [], true, '9'.repeat(13)]) assert.equal(P.parseAmount(bad), null, String(bad));
});

test('[unit] validateRuleCreate: قیمت‌های نامعتبر رد می‌شوند', () => {
  const ok = P.validateRuleCreate({ orderType: 'print', ruleType: 'flat_fee', labelFa: 'هزینه‌ی ارسال', feeAmount: 15000 });
  assert.deepEqual(ok, { ok: true, value: { orderType: 'print', ruleType: 'flat_fee', isActive: true, labelFa: 'هزینه‌ی ارسال', feeAmount: 15000 } });
  for (const feeAmount of [0, -1, 1.5, '1.5', '-9', 10000001, 'abc', null, undefined, NaN, Infinity, '1e5']) {
    assert.equal(P.validateRuleCreate({ orderType: 'print', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount }).ok, false, String(feeAmount));
  }
  const bad = [
    { orderType: 'physical', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount: 100 },         // نوع سفارش دلخواه
    { orderType: 'print', ruleType: 'discount', labelFa: 'ارسال', feeAmount: 100 },           // نوع قاعده دلخواه
    { orderType: 'print', ruleType: 'flat_fee', labelFa: '', feeAmount: 100 },
    { orderType: 'print', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount: 100, minPrice: 5 }, // فیلد نامربوط
    { orderType: 'print', ruleType: 'flat_fee', labelFa: 'ارسال', feeAmount: 100, isActive: 'yes' },
    { orderType: 'print', ruleType: 'price_limits', labelFa: 'محدوده', minPrice: 5000, maxPrice: 1000 },
    { orderType: 'print', ruleType: 'price_limits', labelFa: 'محدوده', minPrice: 0, maxPrice: 1000 },
    { orderType: 'print', ruleType: 'price_limits', labelFa: 'محدوده', minPrice: 1, maxPrice: 100000001 },
    { orderType: 'print', ruleType: 'price_limits', labelFa: 'محدوده', minPrice: 1, maxPrice: 10, feeAmount: 5 },
    null, 'x', [],
  ];
  for (const b of bad) assert.equal(P.validateRuleCreate(b).ok, false, JSON.stringify(b));
});

test('[unit] validateRuleUpdate: نوع قاعده/سفارش و isActive قابل تغییر نیستند', () => {
  const ex = { id: 3, order_type: 'print', rule_type: 'flat_fee', fee_amount: 15000 };
  assert.equal(P.validateRuleUpdate({ feeAmount: 20000 }, ex).value.feeAmount, 20000);
  assert.equal(P.validateRuleUpdate({ orderType: 'digital' }, ex).ok, false);
  assert.equal(P.validateRuleUpdate({ ruleType: 'price_limits' }, ex).ok, false);
  assert.equal(P.validateRuleUpdate({ isActive: false }, ex).ok, false);
  assert.equal(P.validateRuleUpdate({}, ex).ok, false);
  assert.equal(P.validateRuleUpdate({ feeAmount: -1 }, ex).ok, false);
  const lim = { id: 2, order_type: 'print', rule_type: 'price_limits', min_price: 1000, max_price: 5000 };
  assert.equal(P.validateRuleUpdate({ minPrice: 6000 }, lim).ok, false); // با max موجود تناقض دارد
  assert.deepEqual(P.validateRuleUpdate({ maxPrice: 9000 }, lim).value, { minPrice: 1000, maxPrice: 9000 });
});

test('[unit] validateOrderTypeUpdate: requiresShipping و code تغییر نمی‌کنند', () => {
  assert.equal(P.validateOrderTypeUpdate({ requiresShipping: false }).ok, false);
  assert.equal(P.validateOrderTypeUpdate({ code: 'x' }).ok, false);
  assert.equal(P.validateOrderTypeUpdate({ isActive: 'false' }).ok, false);
  assert.equal(P.validateOrderTypeUpdate({ nameFa: 'a' }).ok, false);
  assert.deepEqual(P.validateOrderTypeUpdate({ nameFa: 'چاپی ویژه', isActive: false }).value, { nameFa: 'چاپی ویژه', isActive: false });
});

// ===================== Unit: محاسبه =====================
test('[unit] computeBreakdown: قیمت هر نوع سفارش از ستون درست و مبلغ ثابت', () => {
  const item = { id: 11, price: 5000, print_price: 20000 };
  assert.deepEqual(P.computeBreakdown({ kind: 'digital', item, feeRule: null }), { currency: 'toman', kind: 'digital', itemId: 11, itemPrice: 5000, fees: [], total: 5000 });
  const b = P.computeBreakdown({ kind: 'print', item, feeRule: { id: 3, label_fa: 'ارسال', fee_amount: 15000 } });
  assert.equal(b.itemPrice, 20000); assert.equal(b.total, 35000); assert.deepEqual(b.fees, [{ ruleId: 3, ruleType: 'flat_fee', label: 'ارسال', amount: 15000 }]);
});

test('[unit] computeBreakdown: قیمت یا مبلغ ثابت نامعتبر هرگز مبلغ نمی‌دهد', () => {
  for (const price of [0, -5, 1.5, null, undefined, NaN, '12.5', 100000001, Infinity]) {
    assert.throws(() => P.computeBreakdown({ kind: 'digital', item: { id: 1, price }, feeRule: null }), (e) => e instanceof P.PricingError, String(price));
  }
  assert.throws(() => P.computeBreakdown({ kind: 'print', item: { id: 1, print_price: null }, feeRule: null }), P.PricingError);
  for (const fee_amount of [0, -1, 1.5, null, 10000001, NaN]) {
    assert.throws(() => P.computeBreakdown({ kind: 'print', item: { id: 1, print_price: 2000 }, feeRule: { id: 1, label_fa: 'x', fee_amount } }), (e) => e.code === 'INVALID_FEE_RULE', String(fee_amount));
  }
});

test('[unit] واحد پول: همه‌چیز تومان است و زرین‌پال ×۱۰ می‌کند', async () => {
  const zarinpal = require('../utils/zarinpal');
  const seen = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => { seen.push({ url, body: JSON.parse(opts.body) }); return { json: async () => (url.includes('verify') ? { data: { code: 100, ref_id: 77 } } : { data: { code: 100, authority: 'A0001' } }) }; };
  try {
    await zarinpal.requestPayment({ amountToman: 35000, callbackUrl: 'http://x/cb', description: 'd' });
    assert.equal(seen[0].body.amount, 350000); // ریال = تومان × ۱۰
    const v = await zarinpal.verifyPayment({ amountToman: 35000, authority: 'A0001' });
    assert.equal(seen[1].body.amount, 350000); assert.equal(v.ok, true);
    const before = seen.length;
    for (const bad of [0, -5, 1.5, NaN, '35000', null, Number.MAX_SAFE_INTEGER + 2]) {
      await assert.rejects(() => zarinpal.requestPayment({ amountToman: bad, callbackUrl: 'http://x/cb', description: 'd' }), String(bad));
      await assert.rejects(() => zarinpal.verifyPayment({ amountToman: bad, authority: 'A' }), String(bad));
    }
    assert.equal(seen.length, before, 'برای مبلغ نامعتبر هیچ درخواستی به درگاه نرفت');
  } finally { global.fetch = realFetch; }
});

// ===================== Mock-DB: بارگذاری پیکربندی =====================
test('[mock-db] loadPricingContext: بدون migration رفتار قبلی (legacy)', async () => {
  const s = setup({ applied: false });
  assert.deepEqual(await P.loadPricingContext(s.pool, 'print'), { legacy: true, orderType: null, feeRule: null });
});
test('[mock-db] loadPricingContext: نوع غیرفعال، ردیف گمشده، قاعده‌ی مبهم', async () => {
  const s = setup();
  s.state.types.find((t) => t.code === 'print').is_active = false;
  await assert.rejects(() => P.loadPricingContext(s.pool, 'print'), (e) => e.status === 409 && e.code === 'ORDER_TYPE_INACTIVE');
  assert.equal((await P.loadPricingContext(s.pool, 'digital')).legacy, false);
  s.state.types.splice(0, s.state.types.length);
  await assert.rejects(() => P.loadPricingContext(s.pool, 'digital'), (e) => e.status === 503 && e.code === 'ORDER_TYPE_MISSING');
  const s2 = setup(); addFee(s2, 1000); addFee(s2, 2000); // دو قاعده‌ی فعال (ایندکس یکتا در دیتابیس واقعی مانع است؛ اینجا دفاع لایه‌ی دوم)
  await assert.rejects(() => P.loadPricingContext(s2.pool, 'print'), (e) => e.code === 'AMBIGUOUS_PRICING_RULES');
  await assert.rejects(() => P.loadPricingContext(s2.pool, 'physical'), (e) => e.code === 'INVALID_KIND');
});
// ---- getPriceLimits: بسته‌ی امن (بازبینی نهایی فاز ۴) ----
const quietConsole = async (fn) => {
  const logs = []; const e = console.error; const w = console.warn;
  console.error = (...a) => logs.push(a.map(String).join(' ')); console.warn = (...a) => logs.push(a.map(String).join(' '));
  try { return { out: await fn(), logs }; } finally { console.error = e; console.warn = w; }
};
const SECRET_ERR = () => Object.assign(new Error('password authentication failed for user "postgres" at postgres://u:SuperSecret@db.example:5432/app; SELECT order_type FROM pricing_rules'), { code: '57P03' });
// pool ساختگی که فقط کوئری‌های مشخص را خراب می‌کند
const failingPool = (s, re) => ({ query: async (sql, p) => { if (re.test(sql.replace(/\s+/g, ' '))) throw SECRET_ERR(); return s.pool.query(sql, p); } });

test('[mock-db] getPriceLimits: جدول واقعاً وجود ندارد (migration 003 اجرا نشده) → پیش‌فرض‌های legacy', async () => {
  const s = setup({ applied: false });
  assert.deepEqual(await P.getPriceLimits(s.pool), { digital: { min: 1, max: 100000000 }, print: { min: 1000, max: 100000000 } });
});
test('[mock-db] getPriceLimits: جدول هست و خواندن موفق → قاعده‌ی فعال؛ قاعده‌ی غیرفعال‌شده‌ی عمدی → پیش‌فرض', async () => {
  const s = setup();
  s.state.rules.find((r) => r.id === 2).min_price = 5000;
  assert.equal((await P.getPriceLimits(s.pool)).print.min, 5000);
  s.state.rules.find((r) => r.id === 2).is_active = false; // تصمیم صریح ادمین، نه خطا
  assert.equal((await P.getPriceLimits(s.pool)).print.min, 1000);
});
test('[mock-db] getPriceLimits: خطای دیتابیس در خود بررسی وجود جدول → رد می‌شود (وجود/نبود جدول قابل تأیید نیست)، نه پیش‌فرض', async () => {
  const s = setup();
  const { out, logs } = await quietConsole(() => assert.rejects(() => P.getPriceLimits(failingPool(s, /to_regclass\('public\.pricing_rules'\)/)), (e) => e instanceof P.PricingError && e.status === 503 && e.code === 'PRICE_LIMITS_UNAVAILABLE'));
  void out;
  assert.ok(logs.every((l) => !/SuperSecret|postgres:\/\/|password/.test(l)), 'جزئیات خطا در لاگ هم نیست');
});
test('[mock-db] getPriceLimits: جدول تأیید شده ولی خواندن قاعده‌های فعال شکست می‌خورد → PricingError 503 و بدون نشت جزئیات', async () => {
  const s = setup();
  s.state.rules.find((r) => r.id === 1).min_price = 5000; // سیاست فعلی ادمین: حداقل دیجیتال ۵۰۰۰
  const pool = failingPool(s, /FROM pricing_rules WHERE rule_type = 'price_limits'/);
  const { logs } = await quietConsole(async () => {
    await assert.rejects(() => P.getPriceLimits(pool), (e) => {
      assert.ok(e instanceof P.PricingError); assert.equal(e.status, 503); assert.equal(e.code, 'PRICE_LIMITS_UNAVAILABLE');
      assert.ok(!/SuperSecret|postgres|password|SELECT|pricing_rules|5432|db\.example/i.test(e.message + JSON.stringify(e.extra)), 'پیام امن است');
      return true;
    });
  });
  assert.ok(logs.length > 0 && logs.every((l) => !/SuperSecret|postgres:\/\/|password|SELECT/.test(l)), 'فقط کد خطا لاگ می‌شود');
});
test('[mock-db] خطای خواندن محدوده نمی‌تواند سیاست ادمین را دور بزند (قیمت ۱ تومانی با حداقل ۵۰۰۰)', async () => {
  const s = setup();
  s.state.rules.find((r) => r.id === 1).min_price = 5000;
  const flow = async (pool) => P.parseItemPrices({ price: 1 }, await P.getPriceLimits(pool)); // همان الگوی routes/items.js
  assert.ok((await flow(s.pool)).error, 'با دیتابیس سالم: قیمت ۱ رد می‌شود');
  let accepted = null;
  await quietConsole(async () => {
    await assert.rejects(async () => { accepted = await flow(failingPool(s, /FROM pricing_rules WHERE rule_type = 'price_limits'/)); }, P.PricingError);
  });
  assert.equal(accepted, null, 'هیچ نتیجه‌ی «پذیرفته‌شده»ای برنگشت');
});
test('[mock-db] getPriceLimits: قاعده‌ی فعال نامعتبر یا مبهم → ۵۰۳ INVALID_PRICE_LIMITS، نه پیش‌فرض بی‌صدا', async () => {
  const bad = [
    { order_type: 'digital', min_price: 0, max_price: 100 },            // حداقل صفر
    { order_type: 'digital', min_price: 5000, max_price: 100 },         // min > max
    { order_type: 'print', min_price: 1000, max_price: 100000001 },     // بالاتر از سقف
    { order_type: 'print', min_price: null, max_price: null },          // خالی
    { order_type: 'print', min_price: 1.5, max_price: 10 },             // اعشاری
    { order_type: 'physical', min_price: 1, max_price: 10 },            // نوع ناشناخته
  ];
  for (const row of bad) {
    const pool = { query: async (sql) => (/to_regclass/.test(sql) ? { rows: [{ pr: 'pricing_rules' }] } : { rows: [row] }) };
    const { logs } = await quietConsole(() => assert.rejects(() => P.getPriceLimits(pool), (e) => e instanceof P.PricingError && e.status === 503 && e.code === 'INVALID_PRICE_LIMITS', JSON.stringify(row)));
    void logs;
  }
  const dup = { query: async (sql) => (/to_regclass/.test(sql) ? { rows: [{ pr: 'pricing_rules' }] } : { rows: [{ order_type: 'print', min_price: 1000, max_price: 5000 }, { order_type: 'print', min_price: 1, max_price: 9 }] }) };
  await quietConsole(() => assert.rejects(() => P.getPriceLimits(dup), (e) => e.code === 'INVALID_PRICE_LIMITS')); // دو قاعده‌ی فعال هم‌نوع
});
test('[unit] parseItemPrices: رفتار قبلی با محدوده‌ی پیش‌فرض حفظ شده', () => {
  assert.deepEqual(P.parseItemPrices({ price: '', printPrice: '' }), { price: 0, printPrice: null });
  assert.deepEqual(P.parseItemPrices({ price: 5000, printPrice: 1000 }), { price: 5000, printPrice: 1000 });
  assert.ok(P.parseItemPrices({ price: -1 }).error);
  assert.ok(P.parseItemPrices({ price: 1.5 }).error);
  assert.ok(P.parseItemPrices({ price: 100000001 }).error);
  assert.ok(P.parseItemPrices({ price: 0, printPrice: 999 }).error);
  assert.ok(P.parseItemPrices({ price: 0, printPrice: 100000001 }).error);
  const custom = { digital: { min: 2000, max: 50000 }, print: { min: 5000, max: 60000 } };
  assert.ok(P.parseItemPrices({ price: 1500 }, custom).error);
  assert.deepEqual(P.parseItemPrices({ price: 0, printPrice: 5000 }, custom), { price: 0, printPrice: 5000 });
  assert.ok(P.parseItemPrices({ price: 0, printPrice: 4999 }, custom).error);
});

// ===================== Mock-DB: ثبت سفارش =====================
test('[mock-db] سفارش دیجیتال: بدون کد پستی، مبلغ = قیمت اثر، ریز قیمت ذخیره می‌شود', async () => {
  const s = setup();
  const r = await s.run({ itemId: 11, kind: 'digital' });
  assert.equal(r.ok, true);
  const o = s.store.orders[0];
  assert.equal(o.kind, 'digital'); assert.equal(o.amount, 5000); assert.equal(o.base_amount, 5000); assert.equal(o.fee_amount, 0);
  assert.equal(o.ship_postal_code, null);
  assert.equal(o.pricing_snapshot.total, 5000); assert.deepEqual(o.pricing_snapshot.fees, []);
  assert.equal(r.order.amount, 5000);
});
test('[mock-db] سفارش چاپی: کد پستی لازم است؛ بدون مبلغ ثابت مبلغ = قیمت چاپی', async () => {
  const s = setup();
  for (const postalCode of [undefined, '', '123', '12345678901', 'abcdefghij', '12 34']) {
    const r = await s.run({ itemId: 11, kind: 'print', shipping: { ...SHIP, postalCode } });
    assert.equal(r.ok, false, String(postalCode)); assert.equal(r.status, 400);
  }
  assert.equal(s.store.orders.length, 0);
  const r = await s.run({ itemId: 11, kind: 'print', shipping: { ...SHIP, postalCode: '۱۲۳۴۵۶۷۸۹۰' } }); // ارقام فارسی نرمال می‌شوند
  assert.equal(r.ok, true);
  assert.equal(s.store.orders[0].ship_postal_code, '1234567890'); assert.equal(s.store.orders[0].amount, 20000);
});
test('[mock-db] مبلغ ثابت فعال به سفارش چاپی اضافه و ثبت می‌شود؛ دیجیتال تغییری نمی‌کند', async () => {
  const s = setup(); addFee(s, 15000);
  const p = await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  assert.equal(p.ok, true); assert.equal(p.order.amount, 35000);
  const o = s.store.orders[0];
  assert.deepEqual([o.base_amount, o.fee_amount, o.amount], [20000, 15000, 35000]);
  assert.deepEqual(o.pricing_snapshot.fees.map((f) => [f.label, f.amount]), [['هزینه‌ی ارسال', 15000]]);
  assert.equal(o.pricing_snapshot.version, 1);
  assert.ok(!JSON.stringify(o.pricing_snapshot).includes('1234567890'), 'اطلاعات شخصی در snapshot نیست');
  const d = await s.run({ itemId: 11, kind: 'digital' });
  assert.equal(d.order.amount, 5000);
});
test('[mock-db] مبلغ ثابت غیرفعال اعمال نمی‌شود', async () => {
  const s = setup(); addFee(s, 15000, false);
  assert.equal((await s.run({ itemId: 11, kind: 'print', shipping: SHIP })).order.amount, 20000);
});
test('[mock-db] دستکاری قیمت از فرانت: amount/price/fee/total در بدنه نادیده گرفته می‌شود', async () => {
  const s = setup(); addFee(s, 15000);
  const r = await s.run({ itemId: 11, kind: 'print', shipping: SHIP, amount: 1, price: 1, printPrice: 1, total: 1, feeAmount: 0, fee_amount: 0, base_amount: 1, itemPrice: 1 });
  assert.equal(r.ok, true); assert.equal(r.order.amount, 35000); assert.equal(s.store.orders[0].amount, 35000);
});
test('[mock-db] expectedAmount: مطابق → ادامه؛ نامطابق → ۴۰۹ PRICE_CHANGED و هیچ سفارشی ساخته نمی‌شود؛ نامعتبر → ۴۰۰', async () => {
  const s = setup(); addFee(s, 15000);
  const bad = await s.run({ itemId: 11, kind: 'print', shipping: SHIP, expectedAmount: 20000 });
  assert.equal(bad.status, 409); assert.equal(bad.body.code, 'PRICE_CHANGED'); assert.equal(bad.body.quote.total, 35000);
  assert.equal(s.store.orders.length, 0);
  assert.equal((await s.run({ itemId: 11, kind: 'print', shipping: SHIP, expectedAmount: 'x' })).status, 400);
  assert.equal((await s.run({ itemId: 11, kind: 'print', shipping: SHIP, expectedAmount: -5 })).status, 400);
  assert.equal((await s.run({ itemId: 11, kind: 'print', shipping: SHIP, expectedAmount: 35000 })).ok, true);
});
test('[mock-db] نوع سفارش غیرفعال: ثبت سفارش رد می‌شود و سفارشی ساخته نمی‌شود', async () => {
  const s = setup();
  s.state.types.find((t) => t.code === 'print').is_active = false;
  const r = await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'ORDER_TYPE_INACTIVE'); assert.equal(s.store.orders.length, 0);
  assert.equal((await s.run({ itemId: 11, kind: 'digital' })).ok, true); // نوع دیگر مستقل است
});
test('[mock-db] پیکربندی ناقص (ردیف نوع سفارش نیست) بسته‌ی امن است: ۵۰۳ و بدون سفارش', async () => {
  const s = setup(); s.state.types.splice(0, 2);
  const r = await s.run({ itemId: 11, kind: 'digital' });
  assert.equal(r.status, 503); assert.equal(s.store.orders.length, 0);
});
test('[mock-db] قیمت اثر نامعتبر در دیتابیس (منفی/اعشاری/صفر) → خرید ممکن نیست', async () => {
  const s = setup();
  s.store.items[11].print_price = -100;
  assert.equal((await s.run({ itemId: 11, kind: 'print', shipping: SHIP })).status, 400);
  s.store.items[11].price = 12.5;
  assert.equal((await s.run({ itemId: 11, kind: 'digital' })).status, 400);
  assert.equal(s.store.orders.length, 0);
});
test('[mock-db] قیمت سفارش‌های قبلی با تغییر قاعده عوض نمی‌شود (حفظ تاریخچه)', async () => {
  const s = setup(); addFee(s, 15000);
  await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  const old = JSON.stringify(s.store.orders[0]);
  s.state.rules.find((r) => r.rule_type === 'flat_fee').fee_amount = 40000; // ادمین قاعده را ویرایش می‌کند
  s.store.items[11].print_price = 99999;                                       // نویسنده قیمت را عوض می‌کند
  assert.equal(JSON.stringify(s.store.orders[0]), old, 'سفارش قبلی دست‌نخورده');
  const next = await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  assert.equal(next.order.amount, 99999 + 40000);
  assert.equal(s.store.orders[0].amount, 35000);
  assert.equal(s.store.orders[0].pricing_snapshot.fees[0].amount, 15000);
});
test('[mock-db] بدون migration (legacy): همان INSERT قبلی و مبلغ = قیمت اثر', async () => {
  const s = setup({ applied: false });
  const r = await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  assert.equal(r.ok, true); assert.equal(s.store.orders[0].amount, 20000);
  assert.equal(s.store.orders[0].base_amount, undefined);
  assert.ok(s.store.log.some((q) => /^INSERT INTO orders \(item_id, item_title, seller_id, buyer_id, kind, amount, ship_name, ship_address, ship_phone, ship_postal_code\) VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10\)/.test(q)));
});
test('[mock-db] قواعد قبلی خرید حفظ شده: رایگان، اثر خود کاربر، بدون چاپی، بدون فایل، خرید تکراری، ورودی نامعتبر', async () => {
  const s = setup();
  assert.equal((await s.run({ itemId: 12, kind: 'digital' })).status, 400);
  assert.equal((await s.run({ itemId: 11, kind: 'digital' }, { id: 1, role: 'author' })).status, 400);
  assert.equal((await s.run({ itemId: 13, kind: 'print', shipping: SHIP })).status, 400);
  assert.equal((await s.run({ itemId: 14, kind: 'digital' })).status, 400);
  assert.equal((await s.run({ itemId: 99, kind: 'digital' })).status, 404);
  s.setAccess(true); assert.equal((await s.run({ itemId: 11, kind: 'digital' })).status, 409); s.setAccess(false);
  for (const body of [{}, { itemId: 'x', kind: 'digital' }, { itemId: 11, kind: 'x' }, { itemId: 1.5, kind: 'digital' }, { itemId: 0, kind: 'digital' }, { itemId: 99999999999, kind: 'digital' }]) {
    assert.equal((await s.run(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(s.store.orders.length, 0);
});
test('[mock-db] خطا هنگام ثبت: تراکنش rollback می‌شود', async () => {
  const s = setup();
  const w = async (fn) => s.withTransaction(async (c) => fn({ query: async (sql, p) => { if (/^INSERT INTO orders/.test(sql.replace(/\s+/g, ' ').trim())) throw new Error('disk'); return c.query(sql, p); } }));
  await assert.rejects(() => createCheckoutOrder({ withTransaction: w, userHasAccess: async () => false, parseShipping, user: BUYER, body: { itemId: 11, kind: 'digital' } }), /disk/);
  assert.equal(s.store.orders.length, 0);
  assert.ok(s.store.log.includes('ROLLBACK'));
});
test('[mock-db] قیمت‌ها با FOR SHARE خوانده می‌شوند (محافظت از تغییر هم‌زمان قیمت)', async () => {
  const s = setup(); addFee(s);
  await s.run({ itemId: 11, kind: 'print', shipping: SHIP });
  const l = s.store.log;
  assert.ok(l.some((q) => /FROM items WHERE id = \$1 FOR SHARE$/.test(q)));
  assert.ok(l.some((q) => /FROM order_types WHERE code = \$1 FOR SHARE$/.test(q)));
  assert.ok(l.some((q) => /FROM pricing_rules .* FOR SHARE$/.test(q)));
  assert.ok(l.indexOf('BEGIN') < l.findIndex((q) => /^INSERT INTO orders/.test(q)) && l.findIndex((q) => /^INSERT INTO orders/.test(q)) < l.indexOf('COMMIT'));
});
test('[mock-db] محدودیت دیتابیس سفارش: amount باید برابر base+fee باشد', async () => {
  const s = setup();
  await assert.rejects(() => s.exec('INSERT INTO orders (item_id, item_title, seller_id, buyer_id, kind, amount, ship_name, ship_address, ship_phone, ship_postal_code, base_amount, fee_amount, pricing_snapshot) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb) RETURNING id, amount', [11, 't', 1, 2, 'digital', 100, null, null, null, null, 5000, 0, '{}']), (e) => e.code === '23514');
});

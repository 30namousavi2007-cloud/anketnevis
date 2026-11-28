// فاز ۴: هسته‌ی قیمت‌گذاری سفارش (سمت سرور).
//
// واحد پول: همه‌ی مبلغ‌ها در دیتابیس و API «تومان» و عدد صحیح‌اند (مثل items.price و orders.amount).
// فقط utils/zarinpal.js هنگام تماس با درگاه ×۱۰ می‌کند و ریال می‌فرستد. هیچ تبدیل دیگری جایی انجام نمی‌شود.
//
// مدل قیمت‌گذاری (مطابق مدل کسب‌وکار فعلی):
//  - قیمت پایه‌ی هر سفارش = قیمت همان اثر که نویسنده تعیین کرده (items.price برای digital، items.print_price برای print).
//  - ادمین می‌تواند برای هر «نوع سفارش» (digital | print) این قواعد را مدیریت کند:
//      flat_fee      : مبلغ ثابت اضافه روی سفارش (مثلاً هزینه‌ی ارسال چاپی). حداکثر یک قاعده‌ی «فعال» برای هر نوع سفارش.
//      price_limits  : حداقل/حداکثر قیمتی که نویسنده‌ها می‌توانند برای آن نوع تعیین کنند (جایگزین عددهای ثابت قبلی در کد).
//  - بدون هیچ قاعده‌ی فعال flat_fee، مبلغ سفارش دقیقاً مثل قبل برابر قیمت اثر است.
//
// این فایل به pool وابسته نیست؛ db (pool یا client تراکنش) همیشه به‌عنوان آرگومان می‌آید تا در تست بدون دیتابیس اجرا شود.

const { toEnglishDigits } = require('./postalCode');

const ORDER_TYPE_CODES = ['digital', 'print'];
const RULE_TYPES = ['flat_fee', 'price_limits'];
const MAX_PRICE = 100000000;            // سقف قیمت اثر (همان سقف قبلی items.js)
const MAX_FEE = 10000000;               // سقف مبلغ ثابت اضافه
const MAX_TOTAL = MAX_PRICE + MAX_FEE;  // کمتر از سقف INTEGER در PostgreSQL (2147483647) و در محدوده‌ی امن ×۱۰ برای ریال
const DEFAULT_LIMITS = Object.freeze({
  digital: Object.freeze({ min: 1, max: MAX_PRICE }),    // ۰ = رایگان؛ هر قیمت پولی حداقل ۱ تومان
  print: Object.freeze({ min: 1000, max: MAX_PRICE }),   // همان حداقل ۱۰۰۰ تومانِ قبلی
});

// نام و توضیح پیش‌فرض (وقتی migration فاز ۴ هنوز اجرا نشده یا ردیفی ویرایش نشده)
const DEFAULT_ORDER_TYPES = Object.freeze([
  { code: 'digital', nameFa: 'نسخه‌ی دیجیتال', descriptionFa: 'بعد از پرداخت موفق، PDF و فایل صوتی اثر برای حساب شما باز می‌شود. کد پستی و آدرس لازم نیست.', requiresShipping: false, isActive: true, sortOrder: 1 },
  { code: 'print', nameFa: 'نسخه‌ی چاپی', descriptionFa: 'نسخه‌ی چاپی اثر برای آدرس شما ارسال می‌شود. نام گیرنده، شماره تماس، آدرس و کد پستی ۱۰ رقمی لازم است.', requiresShipping: true, isActive: true, sortOrder: 2 },
]);

class PricingError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.name = 'PricingError';
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

// ---------------------------------------------------------------------------
// ورودی‌ها
// ---------------------------------------------------------------------------

// عدد صحیح از عدد یا رشته‌ی ارقام (انگلیسی/فارسی/عربی، با جداکننده‌ی هزارگان). اعشار، علامت، نماد علمی و غیره → null
function parseAmount(raw) {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) ? raw : null;
  if (typeof raw === 'string') {
    const s = toEnglishDigits(raw).replace(/[,\u066c\u060c\s\u200c]/g, '');
    if (/^\d{1,12}$/.test(s)) return Number(s);
  }
  return null;
}

function cleanText(raw, { min, max, required }) {
  if (raw === undefined || raw === null || raw === '') return required ? { error: 'EMPTY' } : { value: null };
  if (typeof raw !== 'string') return { error: 'TYPE' };
  // eslint-disable-next-line no-control-regex
  const v = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (v.length < min || v.length > max) return { error: 'LENGTH' };
  return { value: v };
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ایجاد قاعده: { orderType, ruleType, labelFa, feeAmount | minPrice+maxPrice, note?, isActive? }
function validateRuleCreate(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (!ORDER_TYPE_CODES.includes(b.orderType)) return { ok: false, error: 'نوع سفارش نامعتبر است.' };
  if (!RULE_TYPES.includes(b.ruleType)) return { ok: false, error: 'نوع قاعده‌ی قیمت‌گذاری نامعتبر است.' };
  if (b.isActive !== undefined && typeof b.isActive !== 'boolean') return { ok: false, error: 'وضعیت فعال بودن باید درست یا نادرست باشد.' };
  const v = validateRuleFields(b.ruleType, b, { requireAll: true });
  if (!v.ok) return v;
  return { ok: true, value: { orderType: b.orderType, ruleType: b.ruleType, isActive: b.isActive !== false, ...v.value } };
}

// ویرایش قاعده: فقط فیلدهای ارسال‌شده عوض می‌شوند. نوع سفارش و نوع قاعده قابل تغییر نیستند.
function validateRuleUpdate(body, existing) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (hasOwn(b, 'orderType') && b.orderType !== existing.order_type) return { ok: false, error: 'نوع سفارش قاعده قابل تغییر نیست؛ قاعده‌ی جدید بسازید.' };
  if (hasOwn(b, 'ruleType') && b.ruleType !== existing.rule_type) return { ok: false, error: 'نوع قاعده قابل تغییر نیست؛ قاعده‌ی جدید بسازید.' };
  if (hasOwn(b, 'isActive')) return { ok: false, error: 'برای فعال یا غیرفعال کردن از مسیرهای activate و deactivate استفاده کنید.' };
  const v = validateRuleFields(existing.rule_type, b, { requireAll: false, existing });
  if (!v.ok) return v;
  if (Object.keys(v.value).length === 0) return { ok: false, error: 'هیچ تغییری ارسال نشده است.' };
  return v;
}

function validateRuleFields(ruleType, b, { requireAll, existing }) {
  const out = {};
  if (hasOwn(b, 'labelFa') || requireAll) {
    const label = cleanText(b.labelFa, { min: 2, max: 80, required: true });
    if (label.error) return { ok: false, error: 'عنوان قاعده باید بین ۲ تا ۸۰ نویسه باشد.' };
    out.labelFa = label.value;
  }
  if (hasOwn(b, 'note')) {
    const n = cleanText(b.note, { min: 0, max: 500, required: false });
    if (n.error) return { ok: false, error: 'یادداشت حداکثر ۵۰۰ نویسه می‌تواند باشد.' };
    out.note = n.value;
  }

  if (ruleType === 'flat_fee') {
    if (b.minPrice != null || b.maxPrice != null) return { ok: false, error: 'حداقل و حداکثر قیمت برای قاعده‌ی «مبلغ ثابت» معتبر نیست.' };
    if (hasOwn(b, 'feeAmount') || requireAll) {
      const fee = parseAmount(b.feeAmount);
      if (fee === null || fee < 1 || fee > MAX_FEE) return { ok: false, error: `مبلغ باید عددی صحیح بین ۱ و ${MAX_FEE.toLocaleString('fa-IR')} تومان باشد.` };
      out.feeAmount = fee;
    }
  } else {
    if (b.feeAmount != null) return { ok: false, error: 'مبلغ ثابت برای قاعده‌ی «محدوده‌ی قیمت» معتبر نیست.' };
    if (hasOwn(b, 'minPrice') || hasOwn(b, 'maxPrice') || requireAll) {
      const min = hasOwn(b, 'minPrice') || requireAll ? parseAmount(b.minPrice) : existing && Number(existing.min_price);
      const max = hasOwn(b, 'maxPrice') || requireAll ? parseAmount(b.maxPrice) : existing && Number(existing.max_price);
      if (min === null || min < 1 || min > MAX_PRICE) return { ok: false, error: `حداقل قیمت باید عددی صحیح بین ۱ و ${MAX_PRICE.toLocaleString('fa-IR')} تومان باشد.` };
      if (max === null || max < 1 || max > MAX_PRICE) return { ok: false, error: `حداکثر قیمت باید عددی صحیح بین ۱ و ${MAX_PRICE.toLocaleString('fa-IR')} تومان باشد.` };
      if (min > max) return { ok: false, error: 'حداقل قیمت نمی‌تواند از حداکثر قیمت بیشتر باشد.' };
      out.minPrice = min;
      out.maxPrice = max;
    }
  }
  return { ok: true, value: out };
}

// ویرایش نوع سفارش: { nameFa?, descriptionFa?, isActive? }. «code» و «requiresShipping» هرگز قابل تغییر نیستند
// (الزام کد پستی سفارش چاپی و نبودنش در سفارش دیجیتال ثابت می‌ماند).
function validateOrderTypeUpdate(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (hasOwn(b, 'requiresShipping') || hasOwn(b, 'code')) return { ok: false, error: 'شناسه‌ی نوع سفارش و الزام آدرس/کد پستی قابل تغییر نیستند.' };
  const out = {};
  if (hasOwn(b, 'nameFa')) {
    const n = cleanText(b.nameFa, { min: 2, max: 80, required: true });
    if (n.error) return { ok: false, error: 'نام نوع سفارش باید بین ۲ تا ۸۰ نویسه باشد.' };
    out.nameFa = n.value;
  }
  if (hasOwn(b, 'descriptionFa')) {
    const d = cleanText(b.descriptionFa, { min: 0, max: 500, required: false });
    if (d.error) return { ok: false, error: 'توضیح نوع سفارش حداکثر ۵۰۰ نویسه می‌تواند باشد.' };
    out.descriptionFa = d.value || '';
  }
  if (hasOwn(b, 'isActive')) {
    if (typeof b.isActive !== 'boolean') return { ok: false, error: 'وضعیت فعال بودن باید درست یا نادرست باشد.' };
    out.isActive = b.isActive;
  }
  if (Object.keys(out).length === 0) return { ok: false, error: 'هیچ تغییری ارسال نشده است.' };
  return { ok: true, value: out };
}

// ---------------------------------------------------------------------------
// خروجی‌ها
// ---------------------------------------------------------------------------

function serializeOrderType(row) {
  return {
    code: row.code,
    name: row.name_fa,
    description: row.description_fa || '',
    requiresShipping: row.requires_shipping === true,
    isActive: row.is_active === true,
    sortOrder: Number(row.sort_order) || 0,
    updatedAt: row.updated_at || null,
  };
}

function serializeRule(row) {
  return {
    id: row.id,
    orderType: row.order_type,
    ruleType: row.rule_type,
    label: row.label_fa,
    feeAmount: row.fee_amount == null ? null : Number(row.fee_amount),
    minPrice: row.min_price == null ? null : Number(row.min_price),
    maxPrice: row.max_price == null ? null : Number(row.max_price),
    isActive: row.is_active === true,
    note: row.note || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

// ---------------------------------------------------------------------------
// محاسبه
// ---------------------------------------------------------------------------

// db: pool یا client تراکنش. lock=true → قفل اشتراکی (FOR SHARE) روی ردیف‌های قیمت: تغییر هم‌زمان ادمین تا پایان تراکنش
// سفارش منتظر می‌ماند، پس قیمتی که در سفارش ثبت می‌شود همان قیمتی است که محاسبه شد.
// خروجی: { legacy: true } وقتی migration فاز ۴ اجرا نشده (رفتار قبلی: فقط قیمت اثر؛ هر دو نوع فعال)،
//         وگرنه { legacy: false, orderType, feeRule }.
// پیکربندی ناقص/مبهم (نبودن ردیف نوع سفارش، چند قاعده‌ی فعال هم‌زمان) هرگز نادیده گرفته نمی‌شود و PricingError پرتاب می‌شود.
async function loadPricingContext(db, kind, { lock = false } = {}) {
  if (!ORDER_TYPE_CODES.includes(kind)) throw new PricingError(400, 'INVALID_KIND', 'نوع سفارش نامعتبر است.');
  const reg = await db.query("SELECT to_regclass('public.order_types') AS ot, to_regclass('public.pricing_rules') AS pr");
  const r = (reg.rows && reg.rows[0]) || {};
  if (!r.ot && !r.pr) return { legacy: true, orderType: null, feeRule: null };
  if (!r.ot || !r.pr) throw new PricingError(503, 'PRICING_SCHEMA_INCOMPLETE', 'پیکربندی قیمت‌گذاری ناقص است. با پشتیبانی تماس بگیرید.');

  const sfx = lock ? ' FOR SHARE' : '';
  const t = await db.query(
    `SELECT code, name_fa, description_fa, requires_shipping, is_active, sort_order, updated_at FROM order_types WHERE code = $1${sfx}`,
    [kind]
  );
  const orderType = t.rows[0];
  if (!orderType) throw new PricingError(503, 'ORDER_TYPE_MISSING', 'پیکربندی این نوع سفارش پیدا نشد. با پشتیبانی تماس بگیرید.');
  if (orderType.is_active !== true) {
    throw new PricingError(409, 'ORDER_TYPE_INACTIVE', `ثبت سفارش «${orderType.name_fa}» در حال حاضر غیرفعال است.`);
  }
  const f = await db.query(
    `SELECT id, order_type, rule_type, label_fa, fee_amount FROM pricing_rules
      WHERE order_type = $1 AND rule_type = 'flat_fee' AND is_active = true ORDER BY id${sfx}`,
    [kind]
  );
  if (f.rows.length > 1) throw new PricingError(503, 'AMBIGUOUS_PRICING_RULES', 'پیکربندی قیمت‌گذاری مبهم است. با پشتیبانی تماس بگیرید.');
  return { legacy: false, orderType, feeRule: f.rows[0] || null };
}

// ریز قیمت. هیچ مبلغی از کاربر گرفته نمی‌شود: قیمت اثر از ردیف items و مبلغ ثابت از قاعده‌ی فعال دیتابیس می‌آید.
function computeBreakdown({ kind, item, feeRule }) {
  const raw = kind === 'digital' ? item.price : item.print_price;
  const itemPrice = raw == null ? NaN : Number(raw);
  if (!Number.isSafeInteger(itemPrice) || itemPrice < 1 || itemPrice > MAX_PRICE) {
    throw new PricingError(400, 'INVALID_ITEM_PRICE', 'قیمت این اثر نامعتبر است و فعلاً قابل خرید نیست.');
  }
  const fees = [];
  if (feeRule) {
    const amount = Number(feeRule.fee_amount);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_FEE) {
      throw new PricingError(503, 'INVALID_FEE_RULE', 'پیکربندی قیمت‌گذاری نامعتبر است. با پشتیبانی تماس بگیرید.');
    }
    fees.push({ ruleId: feeRule.id, ruleType: 'flat_fee', label: feeRule.label_fa, amount });
  }
  const total = fees.reduce((s, f) => s + f.amount, itemPrice);
  if (!Number.isSafeInteger(total) || total < 1 || total > MAX_TOTAL) {
    throw new PricingError(503, 'INVALID_TOTAL', 'مبلغ نهایی سفارش نامعتبر است.');
  }
  return { currency: 'toman', kind, itemId: item.id, itemPrice, fees, total };
}

// آنچه همراه سفارش ذخیره می‌شود (بدون هیچ اطلاعات شخصی). بعداً هرگز بازمحاسبه نمی‌شود.
function buildSnapshot(breakdown, orderTypeRow) {
  return {
    version: 1,
    currency: 'toman',
    orderType: breakdown.kind,
    orderTypeName: orderTypeRow ? orderTypeRow.name_fa : null,
    itemId: breakdown.itemId,
    itemPrice: breakdown.itemPrice,
    fees: breakdown.fees.map((f) => ({ ruleId: f.ruleId, ruleType: f.ruleType, label: f.label, amount: f.amount })),
    total: breakdown.total,
    calculatedAt: new Date().toISOString(),
  };
}

// نمایش عمومی ریز قیمت برای فرانت
function publicQuote(breakdown, orderTypeRow) {
  return {
    currency: 'toman',
    kind: breakdown.kind,
    orderType: orderTypeRow
      ? { code: orderTypeRow.code, name: orderTypeRow.name_fa, requiresShipping: orderTypeRow.requires_shipping === true }
      : { code: breakdown.kind, name: DEFAULT_ORDER_TYPES.find((t) => t.code === breakdown.kind).nameFa, requiresShipping: breakdown.kind === 'print' },
    itemId: breakdown.itemId,
    itemPrice: breakdown.itemPrice,
    fees: breakdown.fees.map((f) => ({ label: f.label, amount: f.amount })),
    total: breakdown.total,
  };
}

// کل چرخه‌ی «قیمت یک اثر برای یک نوع سفارش». item باید ردیف کامل items باشد.
async function quoteItem(db, item, kind, opts) {
  const ctx = await loadPricingContext(db, kind, opts);
  const breakdown = computeBreakdown({ kind, item, feeRule: ctx.feeRule });
  return { ctx, breakdown };
}

// ---------------------------------------------------------------------------
// محدوده‌ی قیمتی که نویسنده می‌تواند تعیین کند
// ---------------------------------------------------------------------------

// محدوده‌ی قیمت مجاز برای نویسنده‌ها. سه حالت (بسته‌ی امن، نه باز):
//  1) جدول pricing_rules «واقعاً وجود ندارد» (to_regclass موفق و null) → migration 003 اجرا نشده → همان مقدارهای ثابت قبلی (رفتار legacy مستند).
//  2) جدول هست و خواندن موفق است → قاعده‌های فعال price_limits. اگر برای یک نوع قاعده‌ی فعالی نیست (ادمین عمداً غیرفعالش کرده) مقدار پیش‌فرض.
//  3) هر خطای دیتابیس (از جمله خودِ بررسی وجود جدول؛ پس وجود/نبود جدول قابل تأیید نیست)، یا داده‌ی نامعتبر/مبهم در قاعده‌ی فعال
//     → PricingError(503). هرگز بی‌صدا به پیش‌فرض برنمی‌گردد، چون ممکن است سیاست فعلی ادمین را دور بزند.
// پیام خطا برای کاربر عمومی است و جزئیات دیتابیس (متن خطا، SQL، اطلاعات اتصال) را ندارد؛ جزئیات فنی فقط در لاگ سرور است.
const LIMITS_UNAVAILABLE = 'محدوده‌ی قیمت‌ها اکنون قابل بررسی نیست. چند دقیقه بعد دوباره تلاش کنید.';

async function getPriceLimits(db) {
  try {
    const reg = await db.query("SELECT to_regclass('public.pricing_rules') AS pr");
    if (!reg.rows[0] || !reg.rows[0].pr) {
      return { digital: { ...DEFAULT_LIMITS.digital }, print: { ...DEFAULT_LIMITS.print } }; // migration 003 اجرا نشده
    }
    const r = await db.query(
      "SELECT order_type, min_price, max_price FROM pricing_rules WHERE rule_type = 'price_limits' AND is_active = true"
    );
    const limits = { digital: { ...DEFAULT_LIMITS.digital }, print: { ...DEFAULT_LIMITS.print } };
    const seen = new Set();
    for (const row of r.rows) {
      const min = Number(row.min_price);
      const max = Number(row.max_price);
      const valid = Object.prototype.hasOwnProperty.call(limits, row.order_type)
        && !seen.has(row.order_type)
        && Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 1 && min <= max && max <= MAX_PRICE;
      if (!valid) throw new PricingError(503, 'INVALID_PRICE_LIMITS', LIMITS_UNAVAILABLE);
      seen.add(row.order_type);
      limits[row.order_type] = { min, max };
    }
    return limits;
  } catch (err) {
    if (err instanceof PricingError) {
      console.error('پیکربندی نامعتبر یا مبهم برای محدوده‌ی قیمت (در دیتابیس بررسی شود).');
      throw err;
    }
    console.error('خواندن محدوده‌ی قیمت از دیتابیس ناموفق بود؛ درخواست رد می‌شود:', err && err.code ? `کد ${err.code}` : 'خطای دیتابیس');
    throw new PricingError(503, 'PRICE_LIMITS_UNAVAILABLE', LIMITS_UNAVAILABLE);
  }
}

const fa = (n) => Number(n).toLocaleString('fa-IR');

// قیمت‌های ثبت/ویرایش اثر. price خالی/۰ = رایگان. printPrice خالی = نسخه‌ی چاپی ندارد.
function parseItemPrices(body, limits = DEFAULT_LIMITS) {
  const d = limits.digital;
  const p = limits.print;
  const rawPrice = body.price === '' || body.price == null ? 0 : Number(body.price);
  if (!Number.isInteger(rawPrice) || rawPrice < 0 || rawPrice > d.max) {
    return { error: `قیمت نسخه‌ی دیجیتال باید عددی صحیح و حداقل ۰ باشد (۰ یعنی رایگان) و از ${fa(d.max)} تومان بیشتر نباشد.` };
  }
  if (rawPrice > 0 && rawPrice < d.min) {
    return { error: `قیمت نسخه‌ی دیجیتال باید ۰ (رایگان) یا حداقل ${fa(d.min)} تومان باشد.` };
  }
  let printPrice = null;
  if (body.printPrice !== '' && body.printPrice != null) {
    printPrice = Number(body.printPrice);
    if (!Number.isInteger(printPrice) || printPrice < p.min || printPrice > p.max) {
      return { error: `قیمت نسخه‌ی چاپی باید بین ${fa(p.min)} و ${fa(p.max)} تومان باشد (یا خالی بگذارید).` };
    }
  }
  return { price: rawPrice, printPrice };
}

module.exports = {
  ORDER_TYPE_CODES, RULE_TYPES, MAX_PRICE, MAX_FEE, MAX_TOTAL, DEFAULT_LIMITS, DEFAULT_ORDER_TYPES,
  PricingError,
  parseAmount, validateRuleCreate, validateRuleUpdate, validateOrderTypeUpdate,
  serializeOrderType, serializeRule,
  loadPricingContext, computeBreakdown, buildSnapshot, publicQuote, quoteItem,
  getPriceLimits, parseItemPrices,
};

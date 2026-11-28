// فاز ۴: توابع کمکی قیمت‌گذاری در فرانت. «اعتبارسنجی اینجا فقط برای تجربه‌ی کاربری است»؛ بک‌اند همه‌چیز را دوباره بررسی می‌کند
// و مبلغ نهایی هرگز از فرانت پذیرفته نمی‌شود. واحد همه‌ی مبلغ‌ها: تومان (عدد صحیح).
import { toEnglishDigits } from './postalCode.js';

export const RULE_TYPE_LABELS = { flat_fee: 'مبلغ ثابت اضافه', price_limits: 'محدوده‌ی قیمت اثر' };
export const ORDER_TYPE_FALLBACK_NAMES = { digital: 'نسخه‌ی دیجیتال', print: 'نسخه‌ی چاپی' };
export const MAX_PRICE = 100000000;
export const MAX_FEE = 10000000;

// «۱٬۲۰۰» یا "1,200" یا 1200 → 1200 ؛ هر چیز دیگر (اعشار، منفی، خالی، حروف) → null
export function parseToman(raw) {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = toEnglishDigits(raw).replace(/[,\u066c\u060c\s\u200c]/g, '');
  return /^\d{1,12}$/.test(s) ? Number(s) : null;
}

const fa = (n) => Number(n).toLocaleString('fa-IR');

// فرم قاعده → { ok, error?, value? }. value همان بدنه‌ی API است.
export function validateRuleForm({ ruleType, label, fee, min, max }) {
  const l = String(label || '').trim();
  if (l.length < 2 || l.length > 80) return { ok: false, error: 'عنوان قاعده باید بین ۲ تا ۸۰ نویسه باشد.' };
  if (ruleType === 'flat_fee') {
    const f = parseToman(fee);
    if (f === null || f < 1 || f > MAX_FEE) return { ok: false, error: `مبلغ باید عددی صحیح بین ۱ و ${fa(MAX_FEE)} تومان باشد.` };
    return { ok: true, value: { labelFa: l, feeAmount: f } };
  }
  const a = parseToman(min);
  const b = parseToman(max);
  if (a === null || a < 1 || a > MAX_PRICE) return { ok: false, error: `حداقل قیمت باید عددی صحیح بین ۱ و ${fa(MAX_PRICE)} تومان باشد.` };
  if (b === null || b < 1 || b > MAX_PRICE) return { ok: false, error: `حداکثر قیمت باید عددی صحیح بین ۱ و ${fa(MAX_PRICE)} تومان باشد.` };
  if (a > b) return { ok: false, error: 'حداقل قیمت نمی‌تواند از حداکثر قیمت بیشتر باشد.' };
  return { ok: true, value: { labelFa: l, minPrice: a, maxPrice: b } };
}

// توضیح کوتاه یک قاعده برای نمایش
export function describeRule(rule) {
  if (rule.ruleType === 'flat_fee') return `${fa(rule.feeAmount)} تومان به هر سفارش اضافه می‌شود`;
  return `قیمت اثر باید بین ${fa(rule.minPrice)} و ${fa(rule.maxPrice)} تومان باشد`;
}

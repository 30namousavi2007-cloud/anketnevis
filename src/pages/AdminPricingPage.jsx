import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest, formatToman } from '../lib/api.js';
import { RULE_TYPE_LABELS, describeRule, validateRuleForm, parseToman } from '../lib/pricing.js';

// مدیریت انواع سفارش و قیمت‌گذاری (فقط ادمین). مجوز اصلی در بک‌اند است؛ RequireAuth فقط تجربه‌ی کاربری را بهتر می‌کند.
// مدل: قیمت پایه‌ی هر اثر را نویسنده تعیین می‌کند. اینجا (۱) فعال/غیرفعال بودن هر نوع سفارش، (۲) «مبلغ ثابت اضافه» (مثلاً هزینه‌ی ارسال)
// و (۳) «محدوده‌ی قیمت» مجاز برای نویسنده‌ها مدیریت می‌شود. تغییرها فقط روی سفارش‌های بعدی اثر دارند؛ سفارش‌های قبلی قیمت اصلی را نگه می‌دارند.

const inputCls = (d) => `w-full px-3 py-2 rounded-xl border text-sm ${d ? 'bg-stone-900 border-stone-800' : 'bg-white border-stone-300'}`;
const cardCls = (d) => `p-4 md:p-5 rounded-2xl border ${d ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`;
const btn = 'text-sm font-bold px-4 py-2 rounded-xl transition disabled:opacity-60';
const TYPE_NAMES = { digital: 'نسخه‌ی دیجیتال', print: 'نسخه‌ی چاپی' };

function Notice({ notice }) {
  if (!notice) return null;
  const ok = notice.type === 'ok';
  return (
    <div role={ok ? 'status' : 'alert'} data-testid="pricing-notice"
      className={`flex items-center gap-2 text-sm px-4 py-3 rounded-xl mb-6 ${ok ? 'text-emerald-600 bg-emerald-500/10' : 'text-red-500 bg-red-500/10'}`}>
      {ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
      <span>{notice.text}</span>
    </div>
  );
}

export default function AdminPricingPage({ darkMode }) {
  const [state, setState] = useState('loading'); // loading | ok | error
  const [errorText, setErrorText] = useState('');
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(() => apiRequest('/api/admin/pricing')
    .then((d) => { setData(d); setState('ok'); })
    .catch((e) => { setErrorText(e.message || 'دریافت اطلاعات ناموفق بود.'); setState('error'); }), []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn, okText) => {
    setNotice(null);
    try {
      await fn();
      await load();
      setNotice({ type: 'ok', text: okText });
      return true;
    } catch (e) {
      setNotice({ type: 'error', text: e.message || 'عملیات ناموفق بود.' });
      return false;
    }
  };

  return (
    <main className="max-w-5xl mx-auto p-4 md:p-8" data-testid="admin-pricing-page">
      <Link to={PATHS.admin} className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline">
        <ArrowLeft className="w-4 h-4 rotate-180" />
        بازگشت به پنل مدیریت
      </Link>
      <h1 className="text-3xl font-black mb-2 border-r-4 brand-border pr-3">انواع سفارش و قیمت‌ها</h1>
      <p className={`text-sm mb-6 ${darkMode ? 'text-stone-400' : 'text-stone-600'}`}>
        قیمت پایه‌ی هر اثر را نویسنده تعیین می‌کند. همه‌ی مبلغ‌ها به تومان‌اند. تغییرها فقط روی سفارش‌های بعدی اثر دارند؛ سفارش‌های ثبت‌شده قیمت زمان خرید خود را نگه می‌دارند.
      </p>

      <Notice notice={notice} />

      {state === 'loading' && (
        <div className="flex items-center gap-2 text-sm text-stone-500" role="status"><Loader2 className="w-4 h-4 animate-spin" />در حال دریافت...</div>
      )}
      {state === 'error' && (
        <div role="alert" className="text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl" data-testid="pricing-load-error">{errorText}</div>
      )}

      {state === 'ok' && data && (
        <>
          <h2 className="text-xl font-bold mb-3 border-r-4 brand-border pr-3">انواع سفارش</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-10">
            {data.orderTypes.map((t) => (
              <OrderTypeCard key={t.code} type={t} darkMode={darkMode} run={run} />
            ))}
          </div>

          <h2 className="text-xl font-bold mb-3 border-r-4 brand-border pr-3">قاعده‌های قیمت‌گذاری</h2>
          <p className={`text-xs mb-3 ${darkMode ? 'text-stone-400' : 'text-stone-600'}`}>
            برای هر نوع سفارش و هر نوع قاعده فقط یک قاعده‌ی «فعال» می‌تواند وجود داشته باشد؛ پس همیشه روشن است کدام قاعده اعمال می‌شود. قاعده حذف نمی‌شود؛ غیرفعال کنید.
          </p>
          <div className="space-y-3 mb-6" data-testid="rules-list">
            {data.rules.length === 0 && <div className={`${cardCls(darkMode)} text-sm text-stone-500 text-center`}>هنوز قاعده‌ای تعریف نشده است.</div>}
            {data.rules.map((r) => <RuleCard key={r.id} rule={r} darkMode={darkMode} run={run} />)}
          </div>

          <AddRuleForm darkMode={darkMode} run={run} />
          <PreviewTool darkMode={darkMode} />
        </>
      )}
    </main>
  );
}

function OrderTypeCard({ type, darkMode, run }) {
  const [name, setName] = useState(type.name);
  const [desc, setDesc] = useState(type.description);
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(type.name); setDesc(type.description); }, [type.name, type.description]);

  const call = async (body, text) => { setBusy(true); await run(() => apiRequest(`/api/admin/pricing/order-types/${type.code}`, { method: 'PUT', body }), text); setBusy(false); };
  const dirty = name !== type.name || desc !== type.description;
  const total = type.currentTotal;

  return (
    <section className={cardCls(darkMode)} data-testid={`admin-type-${type.code}`}>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h3 className="font-bold">{type.name} <span className="text-[11px] text-stone-500" dir="ltr">({type.code})</span></h3>
        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${type.isActive ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'}`}>
          {type.isActive ? 'فعال' : 'غیرفعال'}
        </span>
      </div>

      <dl className="text-xs space-y-1.5 mb-4">
        <div className="flex justify-between gap-3"><dt>قیمت اثر (تعیین‌شده توسط نویسنده‌ها)</dt>
          <dd>{type.items.count > 0 ? `${formatToman(type.items.minPrice)} تا ${formatToman(type.items.maxPrice)} · ${type.items.count.toLocaleString('fa-IR')} اثر` : 'اثری ثبت نشده'}</dd></div>
        <div className="flex justify-between gap-3"><dt>مبلغ ثابت فعال</dt>
          <dd data-testid={`active-fee-${type.code}`}>{type.activeFeeRule ? `${type.activeFeeRule.label}: ${formatToman(type.activeFeeRule.amount)}` : 'ندارد'}</dd></div>
        <div className="flex justify-between gap-3 font-bold"><dt>قیمت نهایی فعلی برای مشتری</dt>
          <dd data-testid={`current-total-${type.code}`}>{total ? (total.min === total.max ? formatToman(total.min) : `${formatToman(total.min)} تا ${formatToman(total.max)}`) : '—'}</dd></div>
        <div className="flex justify-between gap-3"><dt>محدوده‌ی مجاز قیمت اثر</dt>
          <dd>{formatToman(type.effectiveLimits.min)} تا {formatToman(type.effectiveLimits.max)}</dd></div>
        <div className="flex justify-between gap-3"><dt>آدرس و کد پستی</dt><dd>{type.requiresShipping ? 'لازم است (ثابت)' : 'لازم نیست (ثابت)'}</dd></div>
      </dl>

      <label className="block text-xs mb-1" htmlFor={`name-${type.code}`}>نام نمایشی</label>
      <input id={`name-${type.code}`} className={`${inputCls(darkMode)} mb-2`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <label className="block text-xs mb-1" htmlFor={`desc-${type.code}`}>توضیح</label>
      <textarea id={`desc-${type.code}`} rows="2" className={`${inputCls(darkMode)} mb-3`} value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} />

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !dirty} className={`${btn} brand-bg text-white`}
          onClick={() => call({ nameFa: name, descriptionFa: desc }, 'نوع سفارش ذخیره شد.')}>ذخیره‌ی نام و توضیح</button>
        {type.isActive ? (
          confirmOff ? (
            <>
              <button type="button" disabled={busy} className={`${btn} bg-red-600 text-white`} data-testid={`confirm-deactivate-${type.code}`}
                onClick={async () => { setConfirmOff(false); await call({ isActive: false }, 'نوع سفارش غیرفعال شد.'); }}>تأیید غیرفعال‌سازی</button>
              <button type="button" className={`${btn} border ${darkMode ? 'border-stone-700' : 'border-stone-300'}`} onClick={() => setConfirmOff(false)}>انصراف</button>
            </>
          ) : (
            <button type="button" disabled={busy} className={`${btn} border ${darkMode ? 'border-stone-700' : 'border-stone-300'}`} data-testid={`deactivate-${type.code}`}
              onClick={() => setConfirmOff(true)}>غیرفعال کردن</button>
          )
        ) : (
          <button type="button" disabled={busy} className={`${btn} bg-emerald-600 text-white`} data-testid={`activate-${type.code}`}
            onClick={() => call({ isActive: true }, 'نوع سفارش فعال شد.')}>فعال کردن</button>
        )}
      </div>
      {confirmOff && <p className="text-xs text-amber-600 mt-2">با غیرفعال‌شدن، ثبت سفارش جدید از این نوع متوقف می‌شود. سفارش‌ها و پرداخت‌های قبلی تغییری نمی‌کنند.</p>}
    </section>
  );
}

function RuleCard({ rule, darkMode, run }) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(rule.label);
  const [fee, setFee] = useState(String(rule.feeAmount ?? ''));
  const [min, setMin] = useState(String(rule.minPrice ?? ''));
  const [max, setMax] = useState(String(rule.maxPrice ?? ''));
  const [note, setNote] = useState(rule.note || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const v = validateRuleForm({ ruleType: rule.ruleType, label, fee, min, max });
    if (!v.ok) { setErr(v.error); return; }
    setErr('');
    setBusy(true);
    const ok = await run(() => apiRequest(`/api/admin/pricing/rules/${rule.id}`, { method: 'PUT', body: { ...v.value, note } }), 'قاعده ذخیره شد.');
    setBusy(false);
    if (ok) setEditing(false);
  };
  const toggle = async () => {
    setBusy(true);
    await run(() => apiRequest(`/api/admin/pricing/rules/${rule.id}/${rule.isActive ? 'deactivate' : 'activate'}`, { method: 'POST', body: {} }), rule.isActive ? 'قاعده غیرفعال شد.' : 'قاعده فعال شد.');
    setBusy(false);
  };

  return (
    <article className={cardCls(darkMode)} data-testid={`rule-${rule.id}`}>
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm">{rule.label}</h3>
          <p className="text-xs text-stone-500 mt-1">{TYPE_NAMES[rule.orderType]} · {RULE_TYPE_LABELS[rule.ruleType]}</p>
          <p className="text-xs mt-1">{describeRule(rule)}</p>
          {rule.note && <p className="text-xs text-stone-500 mt-1">{rule.note}</p>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${rule.isActive ? 'bg-emerald-500/10 text-emerald-600' : 'bg-stone-500/10 text-stone-500'}`} data-testid={`rule-${rule.id}-status`}>
            {rule.isActive ? 'فعال' : 'غیرفعال'}
          </span>
          <button type="button" className={`${btn} border ${darkMode ? 'border-stone-700' : 'border-stone-300'}`} onClick={() => setEditing((v) => !v)}>{editing ? 'بستن' : 'ویرایش'}</button>
          <button type="button" disabled={busy} className={`${btn} ${rule.isActive ? 'border border-amber-500 text-amber-600' : 'bg-emerald-600 text-white'}`} data-testid={`rule-${rule.id}-toggle`} onClick={toggle}>
            {rule.isActive ? 'غیرفعال کردن' : 'فعال کردن'}
          </button>
        </div>
      </div>

      {editing && (
        <form onSubmit={save} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3" noValidate>
          <div className="md:col-span-2"><label className="block text-xs mb-1">عنوان (نمایش به مشتری)</label><input className={inputCls(darkMode)} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></div>
          {rule.ruleType === 'flat_fee' ? (
            <div><label className="block text-xs mb-1">مبلغ (تومان)</label><input inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={fee} onChange={(e) => setFee(e.target.value)} /></div>
          ) : (
            <>
              <div><label className="block text-xs mb-1">حداقل قیمت (تومان)</label><input inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={min} onChange={(e) => setMin(e.target.value)} /></div>
              <div><label className="block text-xs mb-1">حداکثر قیمت (تومان)</label><input inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={max} onChange={(e) => setMax(e.target.value)} /></div>
            </>
          )}
          <div className="md:col-span-2"><label className="block text-xs mb-1">یادداشت داخلی (اختیاری)</label><input className={inputCls(darkMode)} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
          {err && <p role="alert" className="md:col-span-2 text-xs text-red-500">{err}</p>}
          <div className="md:col-span-2"><button type="submit" disabled={busy} className={`${btn} brand-bg text-white`}>ذخیره‌ی قاعده</button></div>
        </form>
      )}
    </article>
  );
}

function AddRuleForm({ darkMode, run }) {
  const empty = { orderType: 'print', ruleType: 'flat_fee', label: '', fee: '', min: '', max: '', note: '', active: true };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const v = validateRuleForm({ ruleType: f.ruleType, label: f.label, fee: f.fee, min: f.min, max: f.max });
    if (!v.ok) { setErr(v.error); return; }
    setErr('');
    setBusy(true);
    const ok = await run(() => apiRequest('/api/admin/pricing/rules', { method: 'POST', body: { orderType: f.orderType, ruleType: f.ruleType, isActive: f.active, note: f.note || undefined, ...v.value } }), 'قاعده‌ی جدید ساخته شد.');
    setBusy(false);
    if (ok) setF(empty);
  };

  return (
    <section className={`${cardCls(darkMode)} mb-10`} data-testid="add-rule-form">
      <h3 className="font-bold mb-3">افزودن قاعده</h3>
      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-3" noValidate>
        <div><label className="block text-xs mb-1" htmlFor="nr-type">نوع سفارش</label>
          <select id="nr-type" className={inputCls(darkMode)} value={f.orderType} onChange={set('orderType')}><option value="print">نسخه‌ی چاپی</option><option value="digital">نسخه‌ی دیجیتال</option></select></div>
        <div><label className="block text-xs mb-1" htmlFor="nr-rule">نوع قاعده</label>
          <select id="nr-rule" className={inputCls(darkMode)} value={f.ruleType} onChange={set('ruleType')}><option value="flat_fee">مبلغ ثابت اضافه (مثلاً هزینه‌ی ارسال)</option><option value="price_limits">محدوده‌ی قیمت اثر</option></select></div>
        <div className="md:col-span-2"><label className="block text-xs mb-1" htmlFor="nr-label">عنوان (نمایش به مشتری)</label>
          <input id="nr-label" className={inputCls(darkMode)} value={f.label} maxLength={80} onChange={set('label')} placeholder="مثلاً هزینه‌ی ارسال" /></div>
        {f.ruleType === 'flat_fee' ? (
          <div><label className="block text-xs mb-1" htmlFor="nr-fee">مبلغ (تومان)</label>
            <input id="nr-fee" inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={f.fee} onChange={set('fee')} /></div>
        ) : (
          <>
            <div><label className="block text-xs mb-1" htmlFor="nr-min">حداقل قیمت (تومان)</label>
              <input id="nr-min" inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={f.min} onChange={set('min')} /></div>
            <div><label className="block text-xs mb-1" htmlFor="nr-max">حداکثر قیمت (تومان)</label>
              <input id="nr-max" inputMode="numeric" dir="ltr" className={`${inputCls(darkMode)} text-right`} value={f.max} onChange={set('max')} /></div>
          </>
        )}
        <div className="md:col-span-2"><label className="block text-xs mb-1" htmlFor="nr-note">یادداشت داخلی (اختیاری)</label>
          <input id="nr-note" className={inputCls(darkMode)} value={f.note} maxLength={500} onChange={set('note')} /></div>
        <label className="md:col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={f.active} onChange={set('active')} />بلافاصله فعال شود (اگر قاعده‌ی فعال دیگری از همین نوع باشد، ابتدا آن را غیرفعال کنید)</label>
        {err && <p role="alert" className="md:col-span-2 text-xs text-red-500" data-testid="add-rule-error">{err}</p>}
        <div className="md:col-span-2"><button type="submit" disabled={busy} className={`${btn} brand-bg text-white`}>{busy ? 'در حال ذخیره...' : 'ساخت قاعده'}</button></div>
      </form>
    </section>
  );
}

// «کدام قاعده برای این اثر و نوع سفارش اعمال می‌شود؟» (محاسبه‌ی همان منطقی که هنگام ثبت سفارش اجرا می‌شود)
function PreviewTool({ darkMode }) {
  const [orderType, setOrderType] = useState('print');
  const [itemId, setItemId] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (e) => {
    e.preventDefault();
    const id = parseToman(itemId);
    if (id === null || id < 1) { setErr('شناسه‌ی اثر را به‌صورت عدد وارد کنید.'); setRes(null); return; }
    setErr(''); setBusy(true);
    try { setRes(await apiRequest(`/api/admin/pricing/preview?orderType=${orderType}&itemId=${id}`)); }
    catch (x) { setRes(null); setErr(x.message || 'پیش‌نمایش ناموفق بود.'); }
    setBusy(false);
  };

  return (
    <section className={cardCls(darkMode)} data-testid="preview-tool">
      <h3 className="font-bold mb-3">پیش‌نمایش قیمت یک اثر</h3>
      <form onSubmit={go} className="flex flex-col sm:flex-row gap-2 mb-3" noValidate>
        <select aria-label="نوع سفارش" className={inputCls(darkMode)} value={orderType} onChange={(e) => setOrderType(e.target.value)}><option value="print">نسخه‌ی چاپی</option><option value="digital">نسخه‌ی دیجیتال</option></select>
        <input aria-label="شناسه‌ی اثر" inputMode="numeric" dir="ltr" placeholder="شناسه‌ی اثر (مثلاً ۱۱)" className={`${inputCls(darkMode)} text-right`} value={itemId} onChange={(e) => setItemId(e.target.value)} />
        <button type="submit" disabled={busy} className={`${btn} brand-bg text-white whitespace-nowrap`}>محاسبه</button>
      </form>
      {err && <p role="alert" className="text-xs text-red-500">{err}</p>}
      {res && !res.available && <p className="text-xs text-amber-600" data-testid="preview-unavailable">{res.reason}</p>}
      {res && res.available && (
        <div className="text-xs space-y-1.5" data-testid="preview-result">
          <div className="flex justify-between gap-3"><span>قیمت اثر</span><span>{formatToman(res.quote.itemPrice)}</span></div>
          {res.quote.fees.map((x, i) => <div key={i} className="flex justify-between gap-3"><span>{x.label}</span><span>{formatToman(x.amount)}</span></div>)}
          <div className="flex justify-between gap-3 font-black text-sm"><span>مبلغ قابل پرداخت</span><span>{formatToman(res.quote.total)}</span></div>
          <p className="text-stone-500">
            {res.appliedRules.length ? `قاعده‌ی اعمال‌شده: ${res.appliedRules.map((r) => `${r.label} (#${r.id})`).join('، ')}` : 'هیچ مبلغ ثابتی اعمال نمی‌شود.'}
          </p>
        </div>
      )}
    </section>
  );
}

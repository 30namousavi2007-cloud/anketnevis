import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, Loader2, Search } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest } from '../lib/api.js';
import { FULFILLMENT_LABELS, KIND_LABELS, PAYMENT_LABELS, SHIPPING_LABELS, fmtDate } from '../lib/orderStatus.js';
import OrderTimeline from '../components/OrderTimeline.jsx';

const PERSIAN_ARABIC = /[\u06f0-\u06f9\u0660-\u0669]/g;
// همان قالب بک‌اند: AN- و ۱۰ نویسه (بک‌اند همیشه دوباره بررسی می‌کند)
export function normalizeCode(raw) {
  const v = String(raw || '').replace(PERSIAN_ARABIC, (c) => String(c.charCodeAt(0) >= 0x06f0 ? c.charCodeAt(0) - 0x06f0 : c.charCodeAt(0) - 0x0660)).replace(/[\s\u200c\u200d]/g, '').toUpperCase();
  const withDash = /^AN[^-]/.test(v) ? `AN-${v.slice(2)}` : v;
  return /^AN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/.test(withDash) ? withDash : null;
}

// پیگیری عمومی سفارش با کد رهگیری آنکت‌نویس. فقط اطلاعات حداقلی نمایش داده می‌شود (بدون آدرس، تلفن، ایمیل).
export default function PublicTrackingPage({ darkMode }) {
  const { code: urlCode } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(urlCode || '');
  const [error, setError] = useState('');
  const [state, setState] = useState('idle'); // idle | loading | ok | notfound | error
  const [order, setOrder] = useState(null);

  const lookup = async (raw) => {
    setError('');
    const code = normalizeCode(raw);
    if (!code) { setState('idle'); setOrder(null); setError('کد رهگیری معتبر نیست. قالب درست مثل AN-XXXXXXXXXX است.'); return; }
    setState('loading'); setOrder(null);
    try {
      const d = await apiRequest(`/api/tracking/${encodeURIComponent(code)}`);
      setOrder(d.order); setState('ok');
    } catch (e) {
      if (e.status === 404) setState('notfound');
      else if (e.status === 429) { setState('idle'); setError('تعداد درخواست‌ها زیاد بود. چند دقیقه بعد دوباره تلاش کنید.'); }
      else if (e.status === 400) { setState('idle'); setError(e.message); }
      else setState('error');
    }
  };

  // لینک مستقیم /track/:code
  useEffect(() => { if (urlCode) { setInput(urlCode); lookup(urlCode); } }, [urlCode]);

  const submit = (e) => {
    e.preventDefault();
    const code = normalizeCode(input);
    if (!code) { setError('کد رهگیری معتبر نیست. قالب درست مثل AN-XXXXXXXXXX است.'); return; }
    if (urlCode && normalizeCode(urlCode) === code) lookup(code); else navigate(PATHS.trackCode(code));
  };

  const row = (label, value, dir) => (
    <div className="flex flex-col sm:flex-row sm:gap-3 py-2 text-sm"><span className="text-stone-500 sm:w-40 shrink-0">{label}</span><span className="break-words" dir={dir}>{value}</span></div>
  );

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-8" data-testid="public-tracking-page">
      <h1 className="text-2xl font-black mb-2 border-r-4 brand-border pr-3">پیگیری سفارش</h1>
      <p className={`text-sm mb-6 ${darkMode ? 'text-stone-400' : 'text-stone-600'}`}>کد رهگیری آنکت‌نویس را وارد کنید. این کد را در صفحه‌ی «سفارش‌های من» می‌بینید و با شماره‌ی رهگیری پستی فرق دارد.</p>
      <form onSubmit={submit} className="flex gap-2 mb-4" noValidate>
        <input
          value={input} onChange={(e) => setInput(e.target.value)} dir="ltr" placeholder="AN-XXXXXXXXXX" aria-label="کد رهگیری"
          className={`flex-1 px-4 py-3 rounded-xl border text-sm ${darkMode ? 'bg-stone-900 border-stone-800' : 'bg-white border-stone-300'}`}
        />
        <button type="submit" className="brand-bg text-white px-5 rounded-xl font-bold text-sm flex items-center gap-2"><Search className="w-4 h-4" />پیگیری</button>
      </form>
      {error && <div role="alert" className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl mb-4"><AlertCircle className="w-4 h-4 shrink-0" />{error}</div>}
      {state === 'loading' && <div className="flex items-center justify-center gap-2 py-12 text-stone-500 text-sm" role="status"><Loader2 className="w-5 h-5 animate-spin" />در حال جستجو...</div>}
      {state === 'notfound' && <div role="alert" data-testid="tracking-notfound" className="text-sm text-amber-600 bg-amber-500/10 px-4 py-3 rounded-xl">سفارشی با این کد رهگیری پیدا نشد. کد را دوباره بررسی کنید.</div>}
      {state === 'error' && <div role="alert" className="text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl">دریافت اطلاعات ناموفق بود. کمی بعد دوباره تلاش کنید.</div>}
      {state === 'ok' && order && (
        <section data-testid="tracking-result" className={`p-6 rounded-3xl border ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`}>
          <OrderTimeline order={order} darkMode={darkMode} />
          {row('نوع سفارش', KIND_LABELS[order.orderType] || order.orderType)}
          {row('وضعیت پرداخت', PAYMENT_LABELS[order.paymentStatus] || order.paymentStatus)}
          {row('وضعیت اجرا', FULFILLMENT_LABELS[order.fulfillmentStatus] || order.fulfillmentStatus)}
          {order.orderType === 'print' && row('وضعیت ارسال', SHIPPING_LABELS[order.shippingStatus] || order.shippingStatus)}
          {row('تاریخ ثبت سفارش', fmtDate(order.createdAt))}
          {order.shippedAt && row('تاریخ ارسال', fmtDate(order.shippedAt))}
          {order.postalTrackingNumber && row('شماره‌ی رهگیری پستی', order.postalTrackingNumber, 'ltr')}
          {order.postalTrackingNumber && <p className="text-xs text-stone-500 mt-2">این شماره را مدیریت سایت ثبت کرده است. وضعیت لحظه‌ای مرسوله را با همین شماره در سامانه‌ی رسمی رهگیری شرکت ملی پست جمهوری اسلامی ایران پیگیری کنید؛ آنکت‌نویس رویدادهای پستی را به‌صورت خودکار دریافت نمی‌کند.</p>}
        </section>
      )}
      <p className="text-xs text-stone-500 mt-6">برای دیدن جزئیات کامل سفارش، <Link to={PATHS.myOrders} className="brand-text font-bold hover:underline">وارد حساب کاربری شوید</Link>.</p>
    </main>
  );
}

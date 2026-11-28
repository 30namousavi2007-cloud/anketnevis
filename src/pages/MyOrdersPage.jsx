import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest, formatToman } from '../lib/api.js';
import { FULFILLMENT_LABELS, KIND_LABELS, PAYMENT_LABELS, SHIPPING_LABELS, fmtDate } from '../lib/orderStatus.js';

// سفارش‌های من: همه‌ی سفارش‌های خودِ کاربر (فقط بر اساس نشست سرور). وضعیت پرداخت، اجرا و ارسال جدا نمایش داده می‌شوند.
export default function MyOrdersPage({ darkMode }) {
  const [orders, setOrders] = useState([]);
  const [state, setState] = useState('loading'); // loading | ok | error

  useEffect(() => {
    let cancelled = false;
    apiRequest('/api/my-orders')
      .then((d) => { if (!cancelled) { setOrders(d.orders); setState('ok'); } })
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; };
  }, []);

  const badge = (text, tone) => (
    <span className={`text-xs px-2 py-1 rounded-lg font-semibold ${tone === 'good' ? 'bg-green-500/15 text-green-600' : tone === 'bad' ? 'bg-red-500/15 text-red-500' : darkMode ? 'bg-stone-800 text-stone-300' : 'bg-stone-100 text-stone-600'}`}>{text}</span>
  );

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-8" data-testid="my-orders-page">
      <Link to={PATHS.home} className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline">
        <ArrowLeft className="w-4 h-4 rotate-180" />بازگشت به صفحه اصلی
      </Link>
      <h1 className="text-2xl font-black border-r-4 brand-border pr-3 mb-6">سفارش‌های من</h1>
      {state === 'loading' && <div className="flex items-center justify-center gap-2 py-16 text-stone-500 text-sm" role="status"><Loader2 className="w-5 h-5 animate-spin" />در حال دریافت سفارش‌ها...</div>}
      {state === 'error' && <div role="alert" className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl"><AlertCircle className="w-4 h-4 shrink-0" />دریافت سفارش‌ها ناموفق بود.</div>}
      {state === 'ok' && orders.length === 0 && <p className="text-sm text-stone-500 py-8 text-center">هنوز سفارشی ثبت نکرده‌اید.</p>}
      <ul className="flex flex-col gap-4">
        {orders.map((o) => (
          <li key={o.id} data-testid="my-order-row" className={`p-5 rounded-2xl border ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`}>
            <div className="flex justify-between gap-3 items-start">
              <div>
                <h2 className="font-bold">{o.itemId ? <Link to={PATHS.publication(o.itemId)} className="hover:underline">{o.title}</Link> : o.title}</h2>
                <p className="text-xs text-stone-500 mt-1">سفارش شماره‌ی {o.id.toLocaleString('fa-IR')} · {KIND_LABELS[o.kind]} · {fmtDate(o.createdAt)}</p>
              </div>
              <span className="font-bold text-sm whitespace-nowrap">{formatToman(o.amount)}</span>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {badge(PAYMENT_LABELS[o.paymentStatus], o.paymentStatus === 'paid' ? 'good' : o.paymentStatus === 'failed' ? 'bad' : '')}
              {badge(FULFILLMENT_LABELS[o.fulfillmentStatus], o.fulfillmentStatus === 'completed' ? 'good' : o.fulfillmentStatus === 'cancelled' ? 'bad' : '')}
              {o.kind === 'print' && badge(SHIPPING_LABELS[o.shippingStatus], o.shippingStatus === 'delivered' ? 'good' : o.shippingStatus === 'delivery_failed' ? 'bad' : '')}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs">
              <span className="text-stone-500">کد رهگیری: <bdi dir="ltr" className="font-mono font-bold" data-testid="my-order-code">{o.trackingCode || '—'}</bdi></span>
              <span className="flex gap-3">
                {o.trackingCode && <Link to={PATHS.trackCode(o.trackingCode)} className="brand-text font-bold hover:underline">پیگیری عمومی</Link>}
                <Link to={PATHS.order(o.id)} className="brand-text font-bold hover:underline">جزئیات سفارش</Link>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}

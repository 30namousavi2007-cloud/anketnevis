import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest, formatToman } from '../lib/api.js';
import { FULFILLMENT_LABELS, KIND_LABELS, PAYMENT_LABELS, SHIPPING_LABELS, fmtDate } from '../lib/orderStatus.js';
import OrderTimeline from '../components/OrderTimeline.jsx';
import NotFoundPage from './NotFoundPage.jsx';

// جزئیات یک سفارشِ خودِ کاربر (مالکیت در بک‌اند بررسی می‌شود). کد پستی فقط برای سفارش چاپی نمایش داده می‌شود.
export default function OrderTrackingPage({ darkMode }) {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [state, setState] = useState('loading'); // loading | ok | notfound | error

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    apiRequest(`/api/my-orders/${encodeURIComponent(id)}`)
      .then((d) => { if (!cancelled) { setOrder(d.order); setState('ok'); } })
      .catch((e) => { if (!cancelled) setState(e.status === 404 ? 'notfound' : 'error'); });
    return () => { cancelled = true; };
  }, [id]);

  if (state === 'notfound') return <NotFoundPage darkMode={darkMode} message="این سفارش پیدا نشد یا متعلق به حساب شما نیست." />;

  const row = (label, value, dir) => (
    <div className="flex flex-col sm:flex-row sm:gap-3 py-2 text-sm">
      <span className="text-stone-500 sm:w-40 shrink-0">{label}</span>
      <span className="break-words" dir={dir}>{value}</span>
    </div>
  );

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-8" data-testid="order-tracking">
      <Link to={PATHS.myOrders} className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline">
        <ArrowLeft className="w-4 h-4 rotate-180" />بازگشت به سفارش‌های من
      </Link>
      <h1 className="text-2xl font-black mb-6 border-r-4 brand-border pr-3">جزئیات سفارش</h1>
      {state === 'loading' && <div className="flex items-center justify-center gap-2 py-16 text-stone-500 text-sm" role="status"><Loader2 className="w-5 h-5 animate-spin" />در حال دریافت سفارش...</div>}
      {state === 'error' && <div role="alert" className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl"><AlertCircle className="w-4 h-4 shrink-0" />دریافت اطلاعات سفارش ناموفق بود.</div>}
      {state === 'ok' && order && (
        <div className={`p-6 rounded-3xl border divide-y ${darkMode ? 'bg-stone-900/60 border-stone-800 divide-stone-800' : 'bg-white border-stone-200 divide-stone-100 shadow-sm'}`}>
          <OrderTimeline order={order} darkMode={darkMode} />
          {row('اثر', order.itemId ? <Link to={PATHS.publication(order.itemId)} className="font-bold hover:underline">{order.title}</Link> : order.title)}
          {row('نوع سفارش', KIND_LABELS[order.kind])}
          {row('مبلغ', formatToman(order.amount))}
          {row('وضعیت پرداخت', PAYMENT_LABELS[order.paymentStatus])}
          {row('وضعیت اجرا', FULFILLMENT_LABELS[order.fulfillmentStatus])}
          {order.kind === 'print' && row('وضعیت ارسال', SHIPPING_LABELS[order.shippingStatus])}
          {row('تاریخ ثبت', fmtDate(order.createdAt))}
          {order.paidAt && row('تاریخ پرداخت', fmtDate(order.paidAt))}
          {row('کد پیگیری پرداخت', order.refId || '—', 'ltr')}
          {row('کد رهگیری آنکت‌نویس', order.trackingCode ? <Link to={PATHS.trackCode(order.trackingCode)} className="font-mono font-bold hover:underline" data-testid="detail-tracking-code">{order.trackingCode}</Link> : '—', 'ltr')}
          {order.kind === 'print' && (
            <>
              {order.shippedAt && row('تاریخ ارسال', fmtDate(order.shippedAt))}
              {row('شماره‌ی رهگیری پستی', order.postalTrackingNumber || 'هنوز ثبت نشده', order.postalTrackingNumber ? 'ltr' : undefined)}
              {row('گیرنده', order.shipName)}
              {row('تلفن', order.shipPhone, 'ltr')}
              {row('آدرس', order.shipAddress)}
              {row('کد پستی', order.shipPostalCode ? order.shipPostalCode : 'ثبت نشده (سفارش قدیمی)', order.shipPostalCode ? 'ltr' : undefined)}
            </>
          )}
        </div>
      )}
    </main>
  );
}

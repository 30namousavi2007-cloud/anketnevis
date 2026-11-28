import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest, formatToman } from '../lib/api.js';
import {
  FULFILLMENT_LABELS, FULFILLMENT_NEXT, KIND_LABELS, PAYMENT_LABELS, SHIPPING_LABELS, SHIPPING_NEXT, fmtDate,
} from '../lib/orderStatus.js';

const FIELD_LABELS = { payment_status: 'وضعیت پرداخت', fulfillment_status: 'وضعیت اجرا', shipping_status: 'وضعیت ارسال', shipment_tracking_number: 'شماره‌ی رهگیری پستی', shipped_at: 'تاریخ ارسال', admin_notes: 'یادداشت داخلی' };
const valueLabel = (field, v) => (v == null ? '—' : field === 'payment_status' ? PAYMENT_LABELS[v] || v : field === 'fulfillment_status' ? FULFILLMENT_LABELS[v] || v : field === 'shipping_status' ? SHIPPING_LABELS[v] || v : field === 'shipped_at' ? fmtDate(v) : v);

// مدیریت سفارش‌ها (فقط ادمین؛ مجوز اصلی در بک‌اند است). /admin/orders و /admin/orders/:id
export default function AdminOrdersPage({ darkMode }) {
  const { id } = useParams();
  return id ? <OrderDetail id={id} darkMode={darkMode} /> : <OrderList darkMode={darkMode} />;
}

const PAGE_SIZE = 20;

const inputCls = (d) => `px-3 py-2 rounded-xl border text-sm ${d ? 'bg-stone-900 border-stone-800' : 'bg-white border-stone-300'}`;

function OrderList({ darkMode }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [payment, setPayment] = useState('');
  const [fulfillment, setFulfillment] = useState('');
  const [shipping, setShipping] = useState('');
  const [state, setState] = useState('loading');
  const [data, setData] = useState({ orders: [], total: 0 });
  const [page, setPage] = useState(1);
  // فیلترها و عبارت جستجوی «اعمال‌شده»؛ تایپ در کادر جستجو تا زدن Enter/دکمه روی صفحه‌بندی اثر نمی‌گذارد
  const [appliedQ, setAppliedQ] = useState('');
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setState('loading');
    const p = new URLSearchParams();
    if (appliedQ) p.set('q', appliedQ);
    if (payment) p.set('payment', payment);
    if (fulfillment) p.set('fulfillment', fulfillment);
    if (shipping) p.set('shipping', shipping);
    p.set('limit', String(PAGE_SIZE));
    p.set('offset', String((page - 1) * PAGE_SIZE));
    return apiRequest(`/api/admin/orders?${p.toString()}`)
      .then((d) => {
        if (id !== reqId.current) return; // پاسخ قدیمی
        const pages = Math.max(1, Math.ceil(d.total / PAGE_SIZE));
        if (page > pages) { setPage(pages); return; } // مثلاً بعد از تغییر داده‌ها صفحه دیگر وجود ندارد
        setData(d); setState('ok');
      })
      .catch(() => { if (id === reqId.current) setState('error'); });
  }, [appliedQ, payment, fulfillment, shipping, page]);

  useEffect(() => { load(); }, [load]);

  const changeFilter = (set) => (v) => { set(v); setPage(1); };
  const submitSearch = (e) => { e.preventDefault(); setPage(1); setAppliedQ(q.trim()); };
  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const from = data.total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, data.total);

  const select = (label, value, set, labels) => (
    <select aria-label={label} value={value} onChange={(e) => changeFilter(set)(e.target.value)} className={inputCls(darkMode)}>
      <option value="">{label}: همه</option>
      {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );

  return (
    <main className="max-w-5xl mx-auto p-4 md:p-8" data-testid="admin-orders-page">
      <Link to={PATHS.admin} className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline"><ArrowLeft className="w-4 h-4 rotate-180" />بازگشت به پنل مدیریت</Link>
      <h1 className="text-2xl font-black mb-6 border-r-4 brand-border pr-3">مدیریت سفارش‌ها</h1>
      <form onSubmit={submitSearch} className="flex flex-wrap gap-2 mb-6">
        <input aria-label="جستجوی سفارش" value={q} onChange={(e) => setQ(e.target.value)} placeholder="شماره، کد رهگیری، عنوان، نام یا ایمیل خریدار" className={`${inputCls(darkMode)} flex-1 min-w-[14rem]`} />
        <button type="submit" className="brand-bg text-white px-4 rounded-xl text-sm font-bold">جستجو</button>
        {select('پرداخت', payment, setPayment, PAYMENT_LABELS)}
        {select('اجرا', fulfillment, setFulfillment, FULFILLMENT_LABELS)}
        {select('ارسال', shipping, setShipping, SHIPPING_LABELS)}
      </form>
      {state === 'loading' && <div className="flex items-center justify-center gap-2 py-12 text-stone-500 text-sm" role="status"><Loader2 className="w-5 h-5 animate-spin" />در حال دریافت...</div>}
      {state === 'error' && <div role="alert" className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 px-4 py-3 rounded-xl"><AlertCircle className="w-4 h-4" />دریافت سفارش‌ها ناموفق بود.</div>}
      {state === 'ok' && (
        <>
          <p className="text-xs text-stone-500 mb-3" data-testid="admin-orders-total">{data.total.toLocaleString('fa-IR')} سفارش یافت شد{data.total > 0 ? ` (نمایش ${from.toLocaleString('fa-IR')} تا ${to.toLocaleString('fa-IR')})` : ''}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead><tr className="text-stone-500 text-xs"><th className="p-2">شماره</th><th className="p-2">اثر</th><th className="p-2">نوع</th><th className="p-2">مبلغ</th><th className="p-2">پرداخت</th><th className="p-2">اجرا</th><th className="p-2">ارسال</th><th className="p-2">تاریخ</th></tr></thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr key={o.id} data-testid="admin-order-row" onClick={() => navigate(`/admin/orders/${o.id}`)} className={`cursor-pointer border-t ${darkMode ? 'border-stone-800 hover:bg-stone-900' : 'border-stone-100 hover:bg-stone-50'}`}>
                    <td className="p-2"><Link to={`/admin/orders/${o.id}`} onClick={(e) => e.stopPropagation()} className="brand-text font-bold">{o.id.toLocaleString('fa-IR')}</Link></td>
                    <td className="p-2">{o.title}</td><td className="p-2">{KIND_LABELS[o.kind]}</td><td className="p-2 whitespace-nowrap">{formatToman(o.amount)}</td>
                    <td className="p-2">{PAYMENT_LABELS[o.paymentStatus]}</td><td className="p-2">{FULFILLMENT_LABELS[o.fulfillmentStatus]}</td>
                    <td className="p-2">{o.kind === 'print' ? SHIPPING_LABELS[o.shippingStatus] : '—'}</td><td className="p-2 whitespace-nowrap">{fmtDate(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.orders.length === 0 && <p className="text-sm text-stone-500 py-8 text-center">سفارشی با این فیلتر پیدا نشد.</p>}
          {data.total > 0 && (
            <nav aria-label="صفحه‌بندی سفارش‌ها" data-testid="admin-orders-pagination" className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mt-6 text-sm">
              <span className="text-stone-500 text-center sm:text-right" aria-live="polite" data-testid="admin-orders-page-info">
                صفحه‌ی {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')} · {data.total.toLocaleString('fa-IR')} سفارش
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setPage((n) => Math.max(1, n - 1))} disabled={page <= 1} className={`flex-1 sm:flex-none flex items-center justify-center gap-1 px-4 py-2 rounded-xl border font-bold disabled:opacity-40 disabled:cursor-not-allowed ${darkMode ? 'border-stone-700' : 'border-stone-300'}`}><ChevronRight className="w-4 h-4" />قبلی</button>
                <button type="button" onClick={() => setPage((n) => Math.min(totalPages, n + 1))} disabled={page >= totalPages} className={`flex-1 sm:flex-none flex items-center justify-center gap-1 px-4 py-2 rounded-xl border font-bold disabled:opacity-40 disabled:cursor-not-allowed ${darkMode ? 'border-stone-700' : 'border-stone-300'}`}>بعدی<ChevronLeft className="w-4 h-4" /></button>
              </div>
            </nav>
          )}
        </>
      )}
    </main>
  );
}

function OrderDetail({ id, darkMode }) {
  const [state, setState] = useState('loading'); // loading | ok | notfound | error
  const [order, setOrder] = useState(null);
  const [history, setHistory] = useState([]);
  const [fulfillment, setFulfillment] = useState('');
  const [shipping, setShipping] = useState('');
  const [postal, setPostal] = useState('');
  const [shippedAt, setShippedAt] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ type: '', text: '' });

  const apply = (o) => {
    setOrder(o); setFulfillment(o.fulfillmentStatus); setShipping(o.shippingStatus); setPostal(o.postalTrackingNumber || '');
    setShippedAt(o.shippedAt ? new Date(o.shippedAt).toISOString().slice(0, 10) : ''); setNotes(o.adminNotes || '');
  };

  const load = useCallback(() => apiRequest(`/api/admin/orders/${encodeURIComponent(id)}`)
    .then((d) => { apply(d.order); setHistory(d.history); setState('ok'); })
    .catch((e) => setState(e.status === 404 ? 'notfound' : 'error')), [id]);
  useEffect(() => { setState('loading'); load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    setMsg({ type: '', text: '' });
    const body = {};
    if (fulfillment !== order.fulfillmentStatus) body.fulfillmentStatus = fulfillment;
    if (shipping !== order.shippingStatus) body.shippingStatus = shipping;
    if (order.kind === 'print') {
      if (postal.trim() !== (order.postalTrackingNumber || '')) body.postalTrackingNumber = postal.trim() === '' ? null : postal.trim();
      const cur = order.shippedAt ? new Date(order.shippedAt).toISOString().slice(0, 10) : '';
      if (shippedAt !== cur) body.shippedAt = shippedAt || null;
    }
    if (notes.trim() !== (order.adminNotes || '').trim()) body.adminNotes = notes;
    if (Object.keys(body).length === 0) { setMsg({ type: 'info', text: 'تغییری برای ذخیره وجود ندارد.' }); return; }
    setSaving(true);
    try {
      const d = await apiRequest(`/api/admin/orders/${encodeURIComponent(id)}`, { method: 'POST', body });
      apply(d.order); await load();
      setMsg({ type: 'ok', text: 'تغییرات ذخیره شد.' });
    } catch (err) {
      setMsg({ type: 'error', text: err.message || 'ذخیره‌ی تغییرات ناموفق بود.' });
    } finally { setSaving(false); }
  };

  if (state === 'loading') return <main className="max-w-3xl mx-auto p-8"><div className="flex items-center justify-center gap-2 py-16 text-stone-500 text-sm" role="status"><Loader2 className="w-5 h-5 animate-spin" />در حال دریافت...</div></main>;
  if (state === 'notfound') return <main className="max-w-3xl mx-auto p-8" data-testid="admin-order-notfound"><p className="text-sm text-stone-500">این سفارش پیدا نشد.</p><Link to="/admin/orders" className="brand-text font-bold text-sm">بازگشت به فهرست</Link></main>;
  if (state === 'error') return <main className="max-w-3xl mx-auto p-8"><div role="alert" className="text-sm text-red-500">دریافت سفارش ناموفق بود.</div></main>;

  const fOpts = [order.fulfillmentStatus, ...(FULFILLMENT_NEXT[order.fulfillmentStatus] || [])];
  const sOpts = [order.shippingStatus, ...(SHIPPING_NEXT[order.shippingStatus] || [])];
  const row = (l, v, dir) => <div className="flex flex-col sm:flex-row sm:gap-3 py-2 text-sm"><span className="text-stone-500 sm:w-40 shrink-0">{l}</span><span className="break-words" dir={dir}>{v}</span></div>;

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-8" data-testid="admin-order-detail">
      <Link to="/admin/orders" className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline"><ArrowLeft className="w-4 h-4 rotate-180" />بازگشت به فهرست سفارش‌ها</Link>
      <h1 className="text-2xl font-black mb-6 border-r-4 brand-border pr-3">سفارش شماره‌ی {order.id.toLocaleString('fa-IR')}</h1>
      <div className={`p-6 rounded-3xl border divide-y mb-6 ${darkMode ? 'bg-stone-900/60 border-stone-800 divide-stone-800' : 'bg-white border-stone-200 divide-stone-100 shadow-sm'}`}>
        {row('اثر', order.title)}{row('نوع', KIND_LABELS[order.kind])}{row('مبلغ', formatToman(order.amount))}
        {order.pricing && Array.isArray(order.pricing.fees) && row('ریز قیمت زمان خرید', <span data-testid="order-pricing-breakdown">{[`قیمت اثر ${formatToman(order.pricing.itemPrice)}`, ...order.pricing.fees.map((f) => `${f.label} ${formatToman(f.amount)} (قاعده‌ی شماره‌ی ${Number(f.ruleId).toLocaleString('fa-IR')})`)].join(' + ')} = {formatToman(order.pricing.total)}</span>)}
        {row('وضعیت پرداخت', PAYMENT_LABELS[order.paymentStatus])}{row('کد پیگیری پرداخت', order.refId || '—', 'ltr')}
        {row('کد رهگیری آنکت‌نویس', order.trackingCode || '—', 'ltr')}
        {row('خریدار', `${order.buyerName || '—'} (${order.buyerEmail || '—'})`)}
        {row('تاریخ ثبت', fmtDate(order.createdAt))}
        {order.kind === 'print' && <>{row('گیرنده', order.shipName)}{row('تلفن', order.shipPhone, 'ltr')}{row('آدرس', order.shipAddress)}{row('کد پستی', order.shipPostalCode || 'ثبت نشده (سفارش قدیمی)', 'ltr')}</>}
      </div>

      <form onSubmit={save} className={`p-6 rounded-3xl border flex flex-col gap-4 mb-6 ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`}>
        <h2 className="font-bold">به‌روزرسانی وضعیت</h2>
        <label className="text-sm flex flex-col gap-1">وضعیت اجرا
          <select value={fulfillment} onChange={(e) => setFulfillment(e.target.value)} className={inputCls(darkMode)}>{fOpts.map((k) => <option key={k} value={k}>{FULFILLMENT_LABELS[k]}</option>)}</select>
        </label>
        {order.kind === 'print' ? (
          <>
            <label className="text-sm flex flex-col gap-1">وضعیت ارسال
              <select value={shipping} onChange={(e) => setShipping(e.target.value)} className={inputCls(darkMode)}>{sOpts.map((k) => <option key={k} value={k}>{SHIPPING_LABELS[k]}</option>)}</select>
            </label>
            <label className="text-sm flex flex-col gap-1">شماره‌ی رهگیری پستی (دستی؛ با کد رهگیری آنکت‌نویس فرق دارد)
              <input dir="ltr" value={postal} onChange={(e) => setPostal(e.target.value)} className={inputCls(darkMode)} placeholder="مثلاً 2410001234567" />
            </label>
            <label className="text-sm flex flex-col gap-1">تاریخ ارسال
              <input type="date" dir="ltr" value={shippedAt} onChange={(e) => setShippedAt(e.target.value)} className={inputCls(darkMode)} />
            </label>
          </>
        ) : <p className="text-xs text-stone-500">سفارش دیجیتال ارسال فیزیکی ندارد.</p>}
        <label className="text-sm flex flex-col gap-1">یادداشت داخلی (برای مشتری نمایش داده نمی‌شود)
          <textarea rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls(darkMode)} />
        </label>
        {msg.text && <div role={msg.type === 'error' ? 'alert' : 'status'} className={`text-sm px-4 py-3 rounded-xl ${msg.type === 'error' ? 'text-red-500 bg-red-500/10' : msg.type === 'ok' ? 'text-green-600 bg-green-500/10' : 'text-stone-500 bg-stone-500/10'}`}>{msg.text}</div>}
        <button type="submit" disabled={saving} className="brand-bg text-white px-5 py-3 rounded-xl font-bold text-sm self-start disabled:opacity-60">{saving ? 'در حال ذخیره...' : 'ذخیره‌ی تغییرات'}</button>
      </form>

      <section aria-label="تاریخچه‌ی تغییرات" data-testid="admin-order-history">
        <h2 className="font-bold mb-3">تاریخچه‌ی تغییرات</h2>
        {history.length === 0 ? <p className="text-sm text-stone-500">هنوز تغییری ثبت نشده است.</p> : (
          <ul className="flex flex-col gap-2 text-sm">
            {history.map((h, i) => (
              <li key={i} className="border-r-2 brand-border pr-3">
                <span className="font-bold">{FIELD_LABELS[h.field] || h.field}</span>: {valueLabel(h.field, h.oldValue)} ← {valueLabel(h.field, h.newValue)}
                <span className="text-xs text-stone-500 block">{new Date(h.at).toLocaleString('fa-IR')}{h.by ? ` · ${h.by}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

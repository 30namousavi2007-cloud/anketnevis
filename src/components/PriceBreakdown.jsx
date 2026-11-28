import React, { useEffect, useState, useCallback } from 'react';
import { apiRequest, formatToman } from '../lib/api.js';

// فاز ۴: دریافت پیکربندی عمومی قیمت و ریز قیمت هر نوع سفارش از بک‌اند (واحد: تومان).
// اگر بک‌اند این مسیرها را نداشته باشد یا خطا بدهد، هیچ‌چیز نمایش داده نمی‌شود و صفحه مثل قبل کار می‌کند (قیمت اثر).
// مبلغ نهایی «فقط نمایشی» است؛ بک‌اند هنگام ثبت سفارش دوباره محاسبه و مقایسه می‌کند.
export function useOrderQuotes(item) {
  const [config, setConfig] = useState(null);
  const [quotes, setQuotes] = useState({});
  const [tick, setTick] = useState(0);
  const itemId = item ? item.id : null;
  const hasDigital = !!item && item.price > 0;
  const hasPrint = !!item && item.printPrice != null;
  const price = item ? item.price : null;
  const printPrice = item ? item.printPrice : null;

  useEffect(() => {
    if (!itemId) { setConfig(null); return undefined; }
    let live = true;
    apiRequest('/api/pricing').then((d) => { if (live) setConfig(d); }).catch(() => { if (live) setConfig(null); });
    return () => { live = false; };
  }, [itemId, tick]);

  useEffect(() => {
    setQuotes({});
    if (!itemId) return undefined;
    let live = true;
    const kinds = [hasDigital && 'digital', hasPrint && 'print'].filter(Boolean);
    kinds.forEach((kind) => {
      apiRequest(`/api/pricing/quote?itemId=${itemId}&kind=${kind}`)
        .then((d) => { if (live && d && d.quote) setQuotes((q) => ({ ...q, [kind]: d.quote })); })
        .catch(() => { /* قیمت اثر نمایش داده می‌شود */ });
    });
    return () => { live = false; };
  }, [itemId, hasDigital, hasPrint, price, printPrice, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const typeOf = (kind) => (config && Array.isArray(config.orderTypes) ? config.orderTypes.find((t) => t.code === kind) || null : null);
  return { config, quotes, typeOf, refresh };
}

// ریز قیمت یک نوع سفارش: قیمت اثر + مبلغ‌های ثابت = مبلغ قابل پرداخت
export default function PriceBreakdown({ quote, darkMode, title }) {
  if (!quote) return null;
  const line = darkMode ? 'border-stone-800' : 'border-stone-200';
  return (
    <div className={`mt-3 rounded-xl border p-3 text-xs ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200'}`} data-testid={`price-breakdown-${quote.kind}`}>
      <div className="font-bold mb-2">{title || `جزئیات قیمت · ${quote.orderType?.name || ''}`}</div>
      <dl className="space-y-1.5">
        <div className="flex justify-between gap-3"><dt>قیمت اثر</dt><dd className="whitespace-nowrap">{formatToman(quote.itemPrice)}</dd></div>
        {quote.fees.map((f, i) => (
          <div key={i} className="flex justify-between gap-3"><dt>{f.label}</dt><dd className="whitespace-nowrap">{formatToman(f.amount)}</dd></div>
        ))}
        <div className={`flex justify-between gap-3 pt-1.5 border-t font-black text-sm ${line}`}>
          <dt>مبلغ قابل پرداخت</dt><dd className="whitespace-nowrap" data-testid={`price-total-${quote.kind}`}>{formatToman(quote.total)}</dd>
        </div>
      </dl>
    </div>
  );
}

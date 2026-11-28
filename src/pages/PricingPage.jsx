import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CreditCard, Package } from 'lucide-react';
import { PATHS } from '../routes/paths.js';
import { apiRequest, formatToman } from '../lib/api.js';

// انواع سفارش و قیمت‌ها. قیمت پایه‌ی هر اثر را نویسنده تعیین می‌کند؛ نام، وضعیت (فعال/غیرفعال) و مبلغ ثابت اضافه‌ی هر نوع سفارش
// از پیکربندی ادمین (GET /api/pricing) می‌آید. اگر آن مسیر در دسترس نباشد، همان متن‌ها و رفتار قبلی (هر دو نوع فعال) نمایش داده می‌شود.
const FALLBACK = {
  limits: { digital: { min: 1 }, print: { min: 1000 } },
  orderTypes: [
    { code: 'digital', name: 'نسخه‌ی دیجیتال', description: '', requiresShipping: false, isActive: true, fee: null },
    { code: 'print', name: 'نسخه‌ی چاپی', description: '', requiresShipping: true, isActive: true, fee: null },
  ],
};

export default function PricingPage({ darkMode, items, loading }) {
  const [config, setConfig] = useState(FALLBACK);
  useEffect(() => {
    let live = true;
    apiRequest('/api/pricing')
      .then((d) => { if (live && d && Array.isArray(d.orderTypes) && d.orderTypes.length) setConfig(d); })
      .catch(() => { /* پیکربندی در دسترس نیست: متن‌های پیش‌فرض */ });
    return () => { live = false; };
  }, []);

  const card = `p-5 rounded-2xl border ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`;
  const priced = (items || []).filter((i) => i.price > 0 || i.printPrice != null);
  const bullets = darkMode ? 'text-stone-300' : 'text-stone-700';
  const printMin = config.limits?.print?.min ?? 1000;

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-8" data-testid="pricing-page">
      <Link to={PATHS.home} className="flex items-center gap-2 text-sm brand-text font-bold mb-6 hover:underline">
        <ArrowLeft className="w-4 h-4 rotate-180" />
        بازگشت به صفحه اصلی
      </Link>
      <h1 className="text-3xl font-black mb-2 border-r-4 brand-border pr-3">انواع سفارش و قیمت‌ها</h1>
      <p className={`text-sm mb-8 ${darkMode ? 'text-stone-400' : 'text-stone-600'}`}>
        قیمت هر اثر را نویسنده‌ی همان اثر تعیین می‌کند. مبلغ قابل پرداخت = قیمت اثر + مبلغ ثابت نوع سفارش (در صورت وجود). ریز قیمت قبل از پرداخت نمایش داده می‌شود و همه‌ی مبلغ‌ها به تومان‌اند.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-10" data-testid="order-type-cards">
        {config.orderTypes.map((t) => (
          <div key={t.code} className={card} data-testid={`order-type-${t.code}`}>
            <h2 className="font-bold mb-2 flex items-center gap-2 flex-wrap">
              {t.code === 'print' ? <Package className="w-5 h-5 brand-text" /> : <CreditCard className="w-5 h-5 brand-text" />}
              {t.name}
              {t.isActive === false && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600" data-testid={`order-type-${t.code}-inactive`}>فعلاً غیرفعال</span>
              )}
            </h2>
            {t.description && <p className={`text-sm mb-2 ${bullets}`}>{t.description}</p>}
            <ul className={`text-sm leading-7 list-disc pr-5 ${bullets}`}>
              {t.code === 'digital' ? (
                <>
                  <li>بعد از پرداخت موفق، PDF و فایل صوتی اثر برای حساب شما باز می‌شود.</li>
                  <li>آثار با قیمت ۰ رایگان‌اند و برای کاربران واردشده باز هستند.</li>
                </>
              ) : (
                <>
                  <li>وضعیت ارسال را در «سفارش‌های من» پیگیری می‌کنید.</li>
                  <li>قیمت نسخه‌ی چاپی حداقل {formatToman(printMin)} است.</li>
                </>
              )}
              {t.requiresShipping ? (
                <>
                  <li>نام گیرنده، شماره تماس، آدرس و کد پستی ۱۰ رقمی لازم است.</li>
                  <li>کد پستی فقط از نظر قالب (۱۰ رقم) بررسی می‌شود؛ صحت آدرس از طریق پست استعلام نمی‌شود.</li>
                </>
              ) : (
                <li>برای این نوع سفارش کد پستی و آدرس لازم نیست.</li>
              )}
              {t.fee && <li data-testid={`order-type-${t.code}-fee`}>{t.fee.label}: {formatToman(t.fee.amount)} (به قیمت اثر اضافه می‌شود)</li>}
            </ul>
          </div>
        ))}
      </div>

      <h2 className="text-xl font-bold mb-4 border-r-4 brand-border pr-3">قیمت آثار منتشرشده</h2>
      {loading ? (
        <p className="text-sm text-stone-500">در حال دریافت آثار...</p>
      ) : priced.length === 0 ? (
        <div className={`${card} text-center text-sm text-stone-500`}>هنوز اثر پولی یا دارای نسخه‌ی چاپی منتشر نشده است.</div>
      ) : (
        <div className="space-y-3">
          {priced.map((i) => (
            <Link key={i.id} to={PATHS.publication(i.id)} className={`${card} flex flex-col md:flex-row md:items-center justify-between gap-2 hover:border-rose-600 transition`}>
              <span className="font-bold text-sm">{i.title}</span>
              <span className="text-xs text-stone-500">
                {i.price > 0 ? `دیجیتال ${formatToman(i.price)}` : 'دیجیتال رایگان'}
                {i.printPrice != null ? ` · چاپی ${formatToman(i.printPrice)}` : ''}
              </span>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}

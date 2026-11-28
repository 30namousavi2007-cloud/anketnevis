import React from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { PATHS } from '../routes/paths.js';

export default function NotFoundPage({ darkMode, message }) {
  return (
    <main className="max-w-xl mx-auto p-4 md:p-8 text-center" data-testid="not-found">
      <div className={`p-8 md:p-12 rounded-3xl border ${darkMode ? 'bg-stone-900/60 border-stone-800' : 'bg-white border-stone-200 shadow-sm'}`}>
        <AlertCircle className="w-12 h-12 brand-text mx-auto mb-4 opacity-80" />
        <h1 className="text-3xl font-black mb-2">۴۰۴ — صفحه پیدا نشد</h1>
        <p className={`text-sm leading-7 mb-6 ${darkMode ? 'text-stone-400' : 'text-stone-600'}`}>
          {message || 'آدرسی که باز کرده‌اید وجود ندارد یا جابه‌جا شده است.'}
        </p>
        <Link to={PATHS.home} className="inline-flex items-center gap-2 text-sm brand-text font-bold hover:underline">
          <ArrowLeft className="w-4 h-4 rotate-180" />
          بازگشت به صفحه اصلی
        </Link>
      </div>
    </main>
  );
}

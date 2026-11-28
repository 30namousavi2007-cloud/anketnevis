import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PATHS } from './paths.js';

// محافظ مسیرهای خصوصی. تا وقتی نشست از سرور بررسی می‌شود (مثلاً بعد از رفرش) کاربر به صفحه‌ی ورود
// فرستاده نمی‌شود، پس رفرش صفحه‌ی خصوصی کاربر واردشده را بیرون نمی‌اندازد.
//  allow(user) → true/false؛ اگر کاربر وارد است ولی دسترسی ندارد، به صفحه‌ی اصلی می‌رود.
export default function RequireAuth({ user, checking, allow, children }) {
  const location = useLocation();
  if (checking) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-stone-500 text-sm" role="status">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>در حال بررسی ورود...</span>
      </div>
    );
  }
  if (!user) {
    return <Navigate to={PATHS.login} replace state={{ from: location.pathname + location.search }} />;
  }
  if (allow && !allow(user)) {
    return <Navigate to={PATHS.home} replace />;
  }
  return children;
}

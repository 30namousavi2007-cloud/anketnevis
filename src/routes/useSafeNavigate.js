import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// نسخه‌ی امن‌تر useNavigate: اگر مقصد دقیقاً همین صفحه‌ی فعلی باشد (مسیر + query) ورودی تازه‌ای به تاریخچه
// اضافه نمی‌کند و ورودی فعلی را جایگزین می‌کند؛ پس چند بار کلیک روی یک دکمه، Back را «گیر» نمی‌اندازد.
// عدد (مثل navigate(-1)) و گزینه‌های صریح replace بدون تغییر عبور داده می‌شوند.
export function resolveTarget(to, currentPath, currentSearch) {
  if (typeof to === 'string') {
    const [p, s = ''] = to.split('?');
    return { pathname: p, search: s ? `?${s}` : '' };
  }
  return { pathname: to.pathname ?? currentPath, search: to.search ?? currentSearch };
}

export function isSameLocation(to, location) {
  if (typeof to === 'number') return false;
  const t = resolveTarget(to, location.pathname, location.search);
  return t.pathname === location.pathname && (t.search || '') === (location.search || '');
}

export default function useSafeNavigate() {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback((to, options) => {
    if (typeof to === 'number') return navigate(to);
    if (isSameLocation(to, location) && !(options && options.replace === false)) {
      return navigate(to, { ...(options || {}), replace: true });
    }
    return navigate(to, options);
  }, [navigate, location]);
}

import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { PATHS } from '../routes/paths.js';

// منوی اصلی سایت: در دسکتاپ افقی، در موبایل دکمه‌ی همبرگری.
// منوی موبایل با هر تغییر مسیر (کلیک روی لینک، Back، Forward)، کلید Escape و کلیک بیرون از منو بسته می‌شود.
// هیچ‌کدام از این‌ها به تاریخچه چیزی اضافه نمی‌کند و ربطی به نشست (Logout) ندارد.
export const NAV_LINKS = [
  { to: PATHS.home, label: 'خانه', end: true },
  { to: PATHS.library, label: 'کتابخانه' },
  { to: PATHS.pricing, label: 'انواع سفارش و قیمت‌ها' },
  { to: PATHS.track, label: 'پیگیری سفارش' },
  { to: PATHS.about, label: 'درباره ما' },
];

export default function SiteNav({ darkMode }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const boxRef = useRef(null);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  const linkClass = ({ isActive }) =>
    `text-sm px-3 py-2 rounded-xl font-semibold transition ${
      isActive ? 'brand-bg text-white' : darkMode ? 'text-stone-300 hover:bg-stone-900' : 'text-stone-700 hover:bg-stone-100'
    }`;

  return (
    <div ref={boxRef} className="relative">
      <nav aria-label="منوی اصلی" className="hidden md:flex items-center gap-1" data-testid="site-nav-desktop">
        {NAV_LINKS.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} className={linkClass}>{l.label}</NavLink>
        ))}
      </nav>

      <button
        type="button"
        className={`md:hidden p-2.5 rounded-xl border transition ${darkMode ? 'border-stone-800 bg-stone-900 text-stone-200' : 'border-stone-300 bg-stone-100 text-stone-700'}`}
        aria-label={open ? 'بستن منو' : 'باز کردن منو'}
        aria-expanded={open}
        aria-controls="mobile-site-menu"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
      </button>

      {open && (
        <nav
          id="mobile-site-menu"
          aria-label="منوی موبایل"
          data-testid="site-nav-mobile"
          className={`md:hidden absolute top-full mt-2 end-0 w-60 p-2 flex flex-col gap-1 rounded-2xl border shadow-xl z-50 ${darkMode ? 'bg-[#150c0e] border-stone-800' : 'bg-white border-stone-200'}`}
        >
          {NAV_LINKS.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} className={linkClass}>{l.label}</NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}

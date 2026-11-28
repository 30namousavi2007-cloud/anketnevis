import React, { useEffect, useState } from 'react';
import { FILES_BASE_URL } from '../lib/api.js';
import { coverSrc } from '../lib/coverImage.js';

// نمایش کاور اثر با جایگزین امن: اگر اثر کاور نداشته باشد یا بارگذاری تصویر شکست بخورد، همان گرادیان قبلی
// (item.coverBg) با نوشته‌ی «کاور اثر» نشان داده می‌شود؛ هیچ‌وقت آیکون تصویر شکسته دیده نمی‌شود.
// ارتفاع/اندازه از className می‌آید (ثابت)، پس بارگذاری تصویر جابه‌جایی چیدمان ایجاد نمی‌کند.
export default function CoverImage({ item, className = '', label = true, eager = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [item?.coverUrl]);
  const src = failed ? null : coverSrc(item, FILES_BASE_URL);
  const title = item?.title || '';

  return (
    <div
      data-testid="cover"
      data-has-image={src ? 'true' : 'false'}
      className={`relative overflow-hidden bg-gradient-to-tr ${item?.coverBg || 'from-rose-700 to-red-950'} flex items-center justify-center text-white ${className}`}
      {...(src ? {} : { role: 'img', 'aria-label': `کاور اثر «${title}» (بدون تصویر)` })}
    >
      {src ? (
        <img
          src={src}
          alt={`کاور اثر «${title}»`}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        label && <span aria-hidden="true">کاور اثر</span>
      )}
    </div>
  );
}

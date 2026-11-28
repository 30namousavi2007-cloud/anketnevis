import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, RotateCcw, AlertCircle, Loader2 } from 'lucide-react';
import { COVER_ACCEPT, validateCoverFile, coverSrc } from '../lib/coverImage.js';
import { FILES_BASE_URL } from '../lib/api.js';

// فیلد کاور در فرم اثر: انتخاب، پیش‌نمایش، جایگزینی و حذف.
//  file: فایل انتخاب‌شده (یا null)، onFile(file|null)
//  existing: اثر در حال ویرایش (اگر کاور ذخیره‌شده دارد، نمایش داده می‌شود)
//  removed / onRemovedChange: علامت «حذف کاور فعلی هنگام ذخیره»
//  uploading: در حال آپلود (دکمه‌ها غیرفعال)؛ error: خطای آپلود از والد (نگه‌داشتن فایل برای تلاش دوباره)
export default function CoverUploader({ file, onFile, existing, removed, onRemovedChange, uploading, error, darkMode }) {
  const inputRef = useRef(null);
  const [localError, setLocalError] = useState('');
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!file) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const savedSrc = !removed && existing?.hasCover ? coverSrc(existing, FILES_BASE_URL) : null;
  const shown = preview || savedSrc;

  const handlePick = (e) => {
    const picked = e.target.files?.[0] || null;
    e.target.value = ''; // انتخاب دوباره‌ی همان فایل هم رویداد بدهد
    if (!picked) return;
    const problem = validateCoverFile(picked);
    if (problem) { setLocalError(problem); return; } // فایل نامعتبر جایگزین انتخاب قبلی نمی‌شود
    setLocalError('');
    onFile(picked);
    onRemovedChange(false);
  };

  const border = darkMode ? 'border-stone-800 bg-stone-950/40' : 'border-stone-300 bg-stone-50';
  const message = localError || error;

  return (
    <div data-testid="cover-uploader" className={`p-4 rounded-2xl border-2 border-dashed ${border}`}>
      <p className="text-sm font-bold mb-3">تصویر کاور (اختیاری)</p>
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div className={`w-32 h-44 shrink-0 rounded-xl overflow-hidden flex items-center justify-center text-xs text-center text-stone-500 ${darkMode ? 'bg-stone-900' : 'bg-white'} border ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
          {shown ? (
            <img data-testid="cover-preview" src={shown} alt="پیش‌نمایش تصویر کاور" className="w-full h-full object-cover" />
          ) : (
            <span data-testid="cover-empty" className="px-2">{removed ? 'کاور هنگام ذخیره حذف می‌شود' : 'بدون تصویر کاور'}</span>
          )}
        </div>

        <div className="flex-1 space-y-2 min-w-0">
          <p className="text-xs text-stone-500">JPEG، PNG یا WebP؛ حداکثر ۵ مگابایت. اگر تصویری انتخاب نکنید، کاور گرادیانی پیش‌فرض نمایش داده می‌شود.</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="cover-pick"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-rose-600/40 brand-text hover:bg-rose-600/10 disabled:opacity-60"
            >
              <ImagePlus className="w-4 h-4" />
              {file || savedSrc ? 'تغییر تصویر' : 'انتخاب تصویر'}
            </button>
            {file && (
              <button type="button" data-testid="cover-clear" disabled={uploading} onClick={() => { onFile(null); setLocalError(''); }} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm border border-stone-400/40 hover:bg-stone-500/10 disabled:opacity-60">
                <RotateCcw className="w-4 h-4" /> لغو انتخاب
              </button>
            )}
            {!file && existing?.hasCover && !removed && (
              <button type="button" data-testid="cover-remove" disabled={uploading} onClick={() => onRemovedChange(true)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm border border-red-500/40 text-red-500 hover:bg-red-500/10 disabled:opacity-60">
                <Trash2 className="w-4 h-4" /> حذف تصویر فعلی
              </button>
            )}
            {removed && (
              <button type="button" data-testid="cover-undo-remove" disabled={uploading} onClick={() => onRemovedChange(false)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm border border-stone-400/40 hover:bg-stone-500/10">
                <RotateCcw className="w-4 h-4" /> انصراف از حذف
              </button>
            )}
          </div>
          {file && <p className="text-xs text-stone-500 truncate" dir="ltr">{file.name}</p>}
          {uploading && (
            <p data-testid="cover-uploading" className="flex items-center gap-2 text-xs brand-text"><Loader2 className="w-4 h-4 animate-spin" /> در حال آپلود تصویر…</p>
          )}
          {message && (
            <div role="alert" data-testid="cover-error" className="flex items-center gap-2 text-xs text-red-500 bg-red-500/10 px-3 py-2 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0" /><span>{message}</span>
            </div>
          )}
          <input ref={inputRef} data-testid="cover-input" type="file" accept={COVER_ACCEPT} className="hidden" onChange={handlePick} />
        </div>
      </div>
    </div>
  );
}

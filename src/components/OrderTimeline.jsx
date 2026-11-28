import React from 'react';
import { buildTimeline } from '../lib/orderStatus.js';

// خط زمانی پیشرفت سفارش (فقط نمایش). از وضعیت‌های سرور ساخته می‌شود، نه از حدس فرانت.
export default function OrderTimeline({ order, darkMode }) {
  const steps = buildTimeline(order);
  const dot = { done: 'bg-green-500 text-white', current: 'brand-bg text-white animate-pulse', pending: darkMode ? 'bg-stone-800 text-stone-500' : 'bg-stone-200 text-stone-500', failed: 'bg-red-500 text-white' };
  const stateText = { done: 'انجام شد', current: 'در جریان', pending: 'در انتظار', failed: 'ناموفق' };
  return (
    <ol className="flex flex-col gap-3 my-4" data-testid="order-timeline" aria-label="مراحل سفارش">
      {steps.map((s, i) => (
        <li key={s.key} className="flex items-center gap-3 text-sm" data-state={s.state}>
          <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${dot[s.state]}`} aria-hidden="true">{s.state === 'done' ? '✓' : s.state === 'failed' ? '×' : (i + 1).toLocaleString('fa-IR')}</span>
          <span className={s.state === 'pending' ? 'text-stone-500' : 'font-bold'}>{s.label}</span>
          <span className="text-xs text-stone-500">({stateText[s.state]})</span>
        </li>
      ))}
    </ol>
  );
}

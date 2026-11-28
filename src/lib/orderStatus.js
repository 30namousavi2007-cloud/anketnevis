// برچسب‌های فارسی وضعیت‌ها و ساخت خط زمانی پیشرفت سفارش. سه وضعیت پرداخت، اجرا و ارسال مستقل‌اند.
export const PAYMENT_LABELS = { pending: 'در انتظار پرداخت', paid: 'پرداخت‌شده', failed: 'پرداخت ناموفق' };
export const FULFILLMENT_LABELS = { pending: 'در انتظار بررسی', preparing: 'در حال آماده‌سازی', ready: 'آماده‌ی ارسال', completed: 'تکمیل‌شده', cancelled: 'لغوشده' };
export const SHIPPING_LABELS = { not_applicable: 'بدون ارسال فیزیکی', awaiting: 'در انتظار ارسال', shipped: 'ارسال‌شده', delivered: 'تحویل‌شده', delivery_failed: 'تحویل ناموفق' };
export const KIND_LABELS = { digital: 'نسخه‌ی دیجیتال', print: 'نسخه‌ی چاپی' };

// انتقال‌های مجاز (همان قواعد بک‌اند؛ بک‌اند همیشه دوباره بررسی می‌کند و این فقط برای نمایش گزینه‌هاست)
export const FULFILLMENT_NEXT = { pending: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['preparing', 'completed', 'cancelled'], completed: [], cancelled: [] };
export const SHIPPING_NEXT = { not_applicable: [], awaiting: ['shipped'], shipped: ['delivered', 'delivery_failed'], delivery_failed: ['shipped', 'awaiting'], delivered: [] };

// هر مرحله: { key, label, state: 'done' | 'current' | 'pending' | 'failed' }
export function buildTimeline(o) {
  const paid = o.paymentStatus === 'paid';
  const steps = [{ key: 'created', label: 'ثبت سفارش', state: 'done' }];
  steps.push({ key: 'payment', label: 'پرداخت', state: paid ? 'done' : o.paymentStatus === 'failed' ? 'failed' : 'current' });
  if (o.paymentStatus === 'failed') return steps;
  if (o.fulfillmentStatus === 'cancelled') { steps.push({ key: 'cancelled', label: 'لغوشده', state: 'failed' }); return steps; }
  if (o.orderType === 'digital' || o.kind === 'digital') {
    steps.push({ key: 'access', label: 'دسترسی به نسخه‌ی دیجیتال', state: paid ? 'done' : 'pending' });
    return steps;
  }
  const f = o.fulfillmentStatus; const s = o.shippingStatus;
  const prepDone = ['ready', 'completed'].includes(f) || ['shipped', 'delivered'].includes(s);
  steps.push({ key: 'prepare', label: 'آماده‌سازی', state: !paid ? 'pending' : prepDone ? 'done' : 'current' });
  const shipped = ['shipped', 'delivered'].includes(s);
  steps.push({ key: 'ship', label: s === 'delivery_failed' ? 'تحویل ناموفق' : 'ارسال', state: shipped ? 'done' : s === 'delivery_failed' ? 'failed' : paid && prepDone ? 'current' : 'pending' });
  steps.push({ key: 'delivered', label: 'تحویل', state: s === 'delivered' ? 'done' : shipped ? 'current' : 'pending' });
  return steps;
}

export const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('fa-IR') : '—');

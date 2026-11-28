// وضعیت‌های سفارش و انتقال‌های مجاز. سه وضعیت مستقل‌اند:
//  - پرداخت (orders.status):  pending | paid | failed   (refunded در درگاه فعلی پشتیبانی نمی‌شود)
//  - اجرا (fulfillment_status): pending | preparing | ready | completed | cancelled
//  - ارسال (shipping_status):  not_applicable | awaiting | shipped | delivered | delivery_failed
// پرداخت موفق به‌معنی ارسال یا تحویل نیست.
const PAYMENT = ['pending', 'paid', 'failed'];
const FULFILLMENT = ['pending', 'preparing', 'ready', 'completed', 'cancelled'];
const SHIPPING = ['not_applicable', 'awaiting', 'shipped', 'delivered', 'delivery_failed'];

const FULFILLMENT_NEXT = {
  pending: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['preparing', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};
const SHIPPING_NEXT = {
  not_applicable: [],
  awaiting: ['shipped'],
  shipped: ['delivered', 'delivery_failed'],
  delivery_failed: ['shipped', 'awaiting'],
  delivered: [],
};

// سفارش پرداخت‌نشده نباید وارد مراحل اجرا یا ارسال شود (لغو همیشه مجاز است)
// finalShipping: وضعیت ارسالِ پیشنهادیِ نهایی (وقتی هر دو وضعیت در یک درخواست می‌آیند)؛ پیش‌فرض: وضعیت فعلی
function checkFulfillmentChange(order, next, finalShipping = order.shipping_status) {
  if (!FULFILLMENT.includes(next)) return 'وضعیت اجرا نامعتبر است.';
  if (next === order.fulfillment_status) return null;
  if (!FULFILLMENT_NEXT[order.fulfillment_status]?.includes(next)) return 'این تغییر وضعیت اجرا مجاز نیست.';
  if (next !== 'cancelled' && order.status !== 'paid') return 'فقط سفارش پرداخت‌شده وارد مراحل اجرا می‌شود.';
  if (next === 'completed' && order.kind === 'print' && !['shipped', 'delivered'].includes(finalShipping)) {
    return 'سفارش چاپی پیش از ارسال نمی‌تواند «تکمیل‌شده» شود.';
  }
  return null;
}

// finalFulfillment: وضعیت اجرای پیشنهادیِ نهایی؛ پیش‌فرض: وضعیت فعلی
function checkShippingChange(order, next, finalFulfillment = order.fulfillment_status) {
  if (!SHIPPING.includes(next)) return 'وضعیت ارسال نامعتبر است.';
  if (next === order.shipping_status) return null;
  if (order.kind !== 'print') return 'سفارش دیجیتال ارسال فیزیکی ندارد.';
  if (order.status !== 'paid') return 'فقط سفارش پرداخت‌شده قابل ارسال است.';
  if (finalFulfillment === 'cancelled') return 'سفارش لغوشده قابل ارسال نیست.';
  if (!SHIPPING_NEXT[order.shipping_status]?.includes(next)) return 'این تغییر وضعیت ارسال مجاز نیست.';
  return null;
}

// تاریخ ارسال فقط وقتی معنی دارد که سفارش پرداخت‌شده باشد و وضعیت ارسالِ نهایی «ارسال‌شده» یا بعد از آن باشد
// (delivery_failed یعنی بسته قبلاً ارسال شده بوده). awaiting/not_applicable هیچ تاریخ ارسالی ندارند.
const SHIPPED_DATE_STATES = ['shipped', 'delivered', 'delivery_failed'];
function checkShippedAtChange(order, finalShipping, when) {
  if (when === null) {
    // پاک‌کردن تاریخ فقط وقتی مجاز است که بسته هرگز ارسال‌شده حساب نشود (awaiting / not_applicable).
    // delivery_failed یعنی بسته قبلاً ارسال شده بود، پس تاریخ ارسالش باید بماند.
    if (SHIPPED_DATE_STATES.includes(finalShipping)) return 'برای سفارشی که ارسال شده است (ارسال‌شده، تحویل‌شده یا تحویل‌ناموفق) تاریخ ارسال لازم است و پاک نمی‌شود.';
    return null;
  }
  if (order.status !== 'paid') return 'برای سفارش پرداخت‌نشده تاریخ ارسال ثبت نمی‌شود.';
  if (!SHIPPED_DATE_STATES.includes(finalShipping)) return 'تاریخ ارسال فقط برای سفارش ارسال‌شده قابل ثبت است؛ سفارشی که در انتظار ارسال است تاریخ ارسال ندارد.';
  return null;
}

// شماره‌ی رهگیری پستی را ادمین دستی وارد می‌کند (اتصال خودکار به پست وجود ندارد)
function normalizeShipmentNumber(raw) {
  if (raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'شماره‌ی رهگیری پستی نامعتبر است.' };
  const value = raw.replace(/[\u06f0-\u06f9\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) >= 0x06f0 ? c.charCodeAt(0) - 0x06f0 : c.charCodeAt(0) - 0x0660)).trim();
  if (!/^[A-Za-z0-9-]{5,40}$/.test(value)) return { ok: false, error: 'شماره‌ی رهگیری پستی باید ۵ تا ۴۰ حرف انگلیسی، رقم یا خط‌تیره باشد.' };
  return { ok: true, value: value.toUpperCase() };
}

module.exports = { PAYMENT, FULFILLMENT, SHIPPING, FULFILLMENT_NEXT, SHIPPING_NEXT, checkFulfillmentChange, checkShippingChange, checkShippedAtChange, SHIPPED_DATE_STATES, normalizeShipmentNumber };

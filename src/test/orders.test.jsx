// تست‌های فاز ۳ (فرانت): پیگیری عمومی، سفارش‌های من، جزئیات سفارش و مدیریت سفارش
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import { normalizeCode } from '../pages/PublicTrackingPage.jsx';
import { buildTimeline } from '../lib/orderStatus.js';
import { installMockApi, READER } from './mockApi.js';

const ADMIN = { id: 4, name: 'ادمین آزمایشی', email: 'admin@example.test', role: 'admin' };
const PRINT = {
  id: 21, itemId: 1, title: 'کتاب آزمایشی', kind: 'print', amount: 20000, paymentStatus: 'paid', fulfillmentStatus: 'preparing', shippingStatus: 'awaiting',
  trackingCode: 'AN-ABCDEFGHJK', refId: 'R9', createdAt: '2026-01-01T00:00:00.000Z', paidAt: '2026-01-01T00:00:00.000Z', shippedAt: null, postalTrackingNumber: null,
  shipName: 'علی رضایی', shipAddress: 'تهران، خیابان ولیعصر، پلاک ۱۲', shipPhone: '09121234567', shipPostalCode: '1234567890', adminNotes: '', buyerName: 'خریدار', buyerEmail: 'b@example.test',
};
const DIGITAL = { ...PRINT, id: 22, kind: 'digital', shippingStatus: 'not_applicable', fulfillmentStatus: 'completed', trackingCode: 'AN-23456789AB', shipName: undefined, shipAddress: undefined, shipPhone: undefined, shipPostalCode: undefined };

function mount(path) {
  window.history.replaceState({}, '', path);
  return render(<BrowserRouter><App /></BrowserRouter>);
}
let api;
beforeEach(() => { api = installMockApi({}); });
afterEach(() => cleanup());

describe('منطق کمکی', () => {
  it('normalizeCode ارقام فارسی، حروف کوچک و ورودی بد را درست می‌سنجد', () => {
    expect(normalizeCode(' an-abcdefghjk ')).toBe('AN-ABCDEFGHJK');
    expect(normalizeCode('AN-۲۳۴۵۶۷۸۹AB')).toBe('AN-23456789AB');
    expect(normalizeCode('123')).toBeNull();
    expect(normalizeCode('AN-0000000000')).toBeNull();
  });
  it('خط زمانی: چاپی پرداخت‌شده، دیجیتال و پرداخت ناموفق', () => {
    expect(buildTimeline({ ...PRINT }).map((s) => s.state)).toEqual(['done', 'done', 'current', 'pending', 'pending']);
    expect(buildTimeline({ ...PRINT, shippingStatus: 'shipped', fulfillmentStatus: 'ready' }).map((s) => s.state)).toEqual(['done', 'done', 'done', 'done', 'current']);
    expect(buildTimeline({ ...DIGITAL }).map((s) => s.key)).toEqual(['created', 'payment', 'access']);
    expect(buildTimeline({ ...PRINT, paymentStatus: 'failed' }).map((s) => s.state)).toEqual(['done', 'failed']);
  });
});

describe('پیگیری عمومی', () => {
  it('صفحه‌ی /track بدون ورود باز می‌شود و کد نامعتبر پیام فارسی می‌دهد', async () => {
    mount('/track');
    expect(await screen.findByTestId('public-tracking-page')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('کد رهگیری'), '123');
    await userEvent.click(screen.getByRole('button', { name: /پیگیری/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('کد رهگیری معتبر نیست');
    expect(api.calls.some((c) => c.includes('/api/tracking'))).toBe(false);
  });

  it('کد درست: وضعیت و خط زمانی نمایش داده می‌شود و داده‌ی خصوصی دیده نمی‌شود', async () => {
    api.tracking = { 'AN-ABCDEFGHJK': { orderType: 'print', paymentStatus: 'paid', fulfillmentStatus: 'ready', shippingStatus: 'shipped', createdAt: '2026-01-01T00:00:00.000Z', shippedAt: '2026-01-03T00:00:00.000Z', postalTrackingNumber: '2410001234567' } };
    mount('/track/an-abcdefghjk');
    const res = await screen.findByTestId('tracking-result');
    expect(within(res).getByTestId('order-timeline')).toBeInTheDocument();
    expect(res).toHaveTextContent('2410001234567');
    expect(res).toHaveTextContent('ارسال‌شده');
    expect(document.body).not.toHaveTextContent('ولیعصر');
  });

  it('کد ناموجود پیام «پیدا نشد» می‌دهد', async () => {
    mount('/track/AN-ZZZZZZZZZZ');
    expect(await screen.findByTestId('tracking-notfound')).toBeInTheDocument();
  });
});

describe('سفارش‌های من و جزئیات', () => {
  it('کاربر واردنشده به /login می‌رود', async () => {
    mount('/my-orders');
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  it('فهرست سفارش‌ها وضعیت‌های جدا و کد رهگیری را نشان می‌دهد؛ دیجیتال وضعیت ارسال ندارد', async () => {
    api.user = READER; api.myOrders = [PRINT, DIGITAL];
    mount('/my-orders');
    const rows = await screen.findAllByTestId('my-order-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('در انتظار ارسال')).toBeInTheDocument();
    expect(within(rows[0]).getByTestId('my-order-code')).toHaveTextContent('AN-ABCDEFGHJK');
    expect(within(rows[1]).queryByText('بدون ارسال فیزیکی')).not.toBeInTheDocument();
  });

  it('جزئیات سفارش چاپی کد پستی و شماره‌ی رهگیری را دارد؛ سفارش دیگران ۴۰۴ است', async () => {
    api.user = READER; api.myOrders = [PRINT];
    mount('/orders/21');
    const page = await screen.findByTestId('order-tracking');
    expect(page).toHaveTextContent('1234567890');
    expect(page).toHaveTextContent('هنوز ثبت نشده');
    cleanup();
    mount('/orders/999');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });
});

describe('مدیریت سفارش (ادمین)', () => {
  it('غیرادمین به خانه برمی‌گردد', async () => {
    api.user = READER;
    mount('/admin/orders');
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('ادمین فهرست را می‌بیند و جزئیات را باز می‌کند و تغییر وضعیت را می‌فرستد', async () => {
    api.user = ADMIN; api.adminOrders = [PRINT, DIGITAL];
    mount('/admin/orders');
    const rows = await screen.findAllByTestId('admin-order-row');
    expect(rows).toHaveLength(2);
    await userEvent.click(rows[0]);
    expect(await screen.findByTestId('admin-order-detail')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/admin/orders/21');
    await userEvent.selectOptions(screen.getByLabelText('وضعیت اجرا'), 'ready');
    await userEvent.type(screen.getByLabelText(/شماره‌ی رهگیری پستی/), '2410001234567');
    await userEvent.click(screen.getByRole('button', { name: 'ذخیره‌ی تغییرات' }));
    await waitFor(() => expect(api.adminUpdates).toHaveLength(1));
    expect(api.adminUpdates[0]).toEqual({ fulfillmentStatus: 'ready', postalTrackingNumber: '2410001234567' });
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/admin/orders'));
  });

  it('در سفارش چاپی گزینه‌های ارسال فقط انتقال‌های مجاز را دارد و سفارش دیجیتال بخش ارسال ندارد', async () => {
    api.user = ADMIN; api.adminOrders = [PRINT, DIGITAL];
    mount('/admin/orders/21');
    const sel = await screen.findByLabelText('وضعیت ارسال');
    expect([...sel.querySelectorAll('option')].map((o) => o.value)).toEqual(['awaiting', 'shipped']);
    cleanup();
    mount('/admin/orders/22');
    await screen.findByTestId('admin-order-detail');
    expect(screen.queryByLabelText('وضعیت ارسال')).not.toBeInTheDocument();
  });
});

describe('صفحه‌بندی مدیریت سفارش‌ها', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ ...PRINT, id: 1000 - i, title: `اثر ${i + 1}`, paymentStatus: i % 2 === 0 ? 'paid' : 'failed' }));
  const lastQuery = () => new URLSearchParams(api.adminOrderQueries[api.adminOrderQueries.length - 1]);

  it('صفحه‌ی اول ۲۰ سفارش، اطلاعات صفحه و تعداد کل را نشان می‌دهد و «قبلی» غیرفعال است', async () => {
    api.user = ADMIN; api.adminOrders = many(45);
    mount('/admin/orders');
    expect(await screen.findAllByTestId('admin-order-row')).toHaveLength(20);
    expect(screen.getByTestId('admin-orders-page-info').textContent).toContain('صفحه‌ی ۱ از ۳');
    expect(screen.getByTestId('admin-orders-page-info').textContent).toContain('۴۵ سفارش');
    expect(screen.getByRole('button', { name: /قبلی/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /بعدی/ })).toBeEnabled();
    expect(lastQuery().get('limit')).toBe('20');
    expect(lastQuery().get('offset')).toBe('0');
  });

  it('«بعدی» و «قبلی» صفحه‌ی درست را با offset درست می‌گیرند؛ صفحه‌ی آخر کوتاه‌تر است', async () => {
    const user = userEvent.setup();
    api.user = ADMIN; api.adminOrders = many(45);
    mount('/admin/orders');
    await screen.findAllByTestId('admin-order-row');
    await user.click(screen.getByRole('button', { name: /بعدی/ }));
    await waitFor(() => expect(lastQuery().get('offset')).toBe('20'));
    await waitFor(() => expect(screen.getByTestId('admin-orders-page-info').textContent).toContain('صفحه‌ی ۲ از ۳'));
    await user.click(screen.getByRole('button', { name: /بعدی/ }));
    await waitFor(() => expect(screen.getAllByTestId('admin-order-row')).toHaveLength(5));
    expect(lastQuery().get('offset')).toBe('40');
    expect(screen.getByRole('button', { name: /بعدی/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /قبلی/ }));
    await waitFor(() => expect(lastQuery().get('offset')).toBe('20'));
  });

  it('فیلتر و جستجو هنگام عوض شدن صفحه حفظ می‌شوند و تغییر فیلتر به صفحه‌ی ۱ برمی‌گردد', async () => {
    const user = userEvent.setup();
    api.user = ADMIN; api.adminOrders = many(100); // ۵۰ سفارش paid
    mount('/admin/orders');
    await screen.findAllByTestId('admin-order-row');
    await user.selectOptions(screen.getByLabelText('پرداخت'), 'paid');
    await waitFor(() => expect(lastQuery().get('payment')).toBe('paid'));
    await waitFor(() => expect(screen.getByTestId('admin-orders-page-info').textContent).toContain('۵۰ سفارش'));
    await user.click(screen.getByRole('button', { name: /بعدی/ }));
    await waitFor(() => expect(lastQuery().get('offset')).toBe('20'));
    expect(lastQuery().get('payment')).toBe('paid');
    // متن تایپ‌شده تا ثبت جستجو روی صفحه‌ی جاری اثر ندارد
    await user.type(screen.getByLabelText('جستجوی سفارش'), 'اثر 1');
    expect(lastQuery().get('q')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'جستجو' }));
    await waitFor(() => expect(lastQuery().get('q')).toBe('اثر 1'));
    expect(lastQuery().get('offset')).toBe('0');
    expect(lastQuery().get('payment')).toBe('paid');
  });

  it('وقتی همه‌ی سفارش‌ها در یک صفحه جا شوند هر دو دکمه غیرفعال‌اند و بدون نتیجه، صفحه‌بندی نمایش داده نمی‌شود', async () => {
    api.user = ADMIN; api.adminOrders = many(3);
    mount('/admin/orders');
    await screen.findAllByTestId('admin-order-row');
    expect(screen.getByRole('button', { name: /قبلی/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /بعدی/ })).toBeDisabled();
    cleanup();
    api.adminOrders = [];
    mount('/admin/orders');
    await screen.findByText('سفارشی با این فیلتر پیدا نشد.');
    expect(screen.queryByTestId('admin-orders-pagination')).not.toBeInTheDocument();
  });
});

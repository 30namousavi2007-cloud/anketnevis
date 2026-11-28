// فاز ۴: تست فرانت‌اند قیمت‌گذاری (vitest + jsdom؛ بک‌اند ساختگی در mockApi.js). هیچ دیتابیس یا درگاه واقعی در کار نیست.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import { installMockApi, READER, ADMIN } from './mockApi.js';

afterEach(() => cleanup());

const types = (over = {}) => ({
  currency: 'toman', source: 'database', limits: { digital: { min: 1, max: 100000000 }, print: { min: 1000, max: 100000000 } },
  orderTypes: [
    { code: 'digital', name: 'نسخه‌ی دیجیتال', description: '', requiresShipping: false, isActive: true, fee: null, ...(over.digital || {}) },
    { code: 'print', name: 'نسخه‌ی چاپی', description: '', requiresShipping: true, isActive: true, fee: null, ...(over.print || {}) },
  ],
});
const quote = (kind, itemPrice, fees = []) => ({
  currency: 'toman', kind, orderType: { code: kind, name: kind === 'print' ? 'نسخه‌ی چاپی' : 'نسخه‌ی دیجیتال', requiresShipping: kind === 'print' },
  itemId: 1, itemPrice, fees, total: itemPrice + fees.reduce((s, f) => s + f.amount, 0),
});
const mount = (path) => { window.history.replaceState({}, '', path); return render(<BrowserRouter><App /></BrowserRouter>); };

describe('صفحه‌ی قیمت‌ها', () => {
  it('بدون پیکربندی بک‌اند همان دو نوع سفارش پیش‌فرض نمایش داده می‌شود', async () => {
    installMockApi({ user: null });
    mount('/pricing');
    expect(await screen.findByTestId('pricing-page')).toBeInTheDocument();
    expect(screen.getByTestId('order-type-digital')).toBeInTheDocument();
    expect(screen.getByTestId('order-type-print')).toBeInTheDocument();
  });

  it('نوع غیرفعال و مبلغ ثابت فعال را از پیکربندی نشان می‌دهد؛ کد پستی فقط برای چاپی', async () => {
    installMockApi({ user: null, pricingConfig: types({ print: { isActive: false, fee: { label: 'هزینه‌ی ارسال', amount: 15000 } } }) });
    mount('/pricing');
    expect(await screen.findByTestId('order-type-print-inactive')).toBeInTheDocument();
    expect(screen.getByTestId('order-type-print-fee')).toHaveTextContent('هزینه‌ی ارسال');
    expect(within(screen.getByTestId('order-type-digital')).getByText(/کد پستی و آدرس لازم نیست/)).toBeInTheDocument();
    expect(within(screen.getByTestId('order-type-print')).getByText(/کد پستی ۱۰ رقمی لازم است/)).toBeInTheDocument();
  });
});

describe('خرید در صفحه‌ی اثر', () => {
  it('ریز قیمت (قیمت اثر + هزینه‌ی ارسال = جمع) نمایش داده و expectedAmount همراه سفارش چاپی ارسال می‌شود', async () => {
    const api = installMockApi({
      user: READER,
      pricingConfig: types(),
      quotes: { digital: quote('digital', 5000), print: quote('print', 20000, [{ label: 'هزینه‌ی ارسال', amount: 15000 }]) },
    });
    mount('/publications/1');
    await userEvent.click(await screen.findByText(/سفارش نسخه‌ی چاپی · /));
    const bd = await screen.findByTestId('price-breakdown-print');
    expect(within(bd).getByText('هزینه‌ی ارسال')).toBeInTheDocument();
    expect(screen.getByTestId('price-total-print')).toHaveTextContent((35000).toLocaleString('fa-IR'));
    await userEvent.type(screen.getByPlaceholderText('نام و نام خانوادگی گیرنده'), 'علی رضایی');
    await userEvent.type(screen.getByPlaceholderText(/شماره تماس/), '09121234567');
    await userEvent.type(screen.getByPlaceholderText(/آدرس کامل/), 'تهران، خیابان ولیعصر، پلاک ۱۲');
    await userEvent.type(screen.getByTestId('postal-code-input'), '1234567890');
    await userEvent.click(screen.getByText('ثبت سفارش و پرداخت'));
    await waitFor(() => expect(api.checkoutBodies).toHaveLength(1));
    expect(api.checkoutBodies[0]).toMatchObject({ itemId: 1, kind: 'print', expectedAmount: 35000, shipping: { postalCode: '1234567890' } });
    // مبلغ فقط برای مقایسه است؛ هیچ فیلد amount/price در درخواست نیست
    expect(api.checkoutBodies[0]).not.toHaveProperty('amount');
    expect(api.checkoutBodies[0]).not.toHaveProperty('price');
  });

  it('سفارش دیجیتال بدون کد پستی ثبت می‌شود و expectedAmount دارد', async () => {
    const api = installMockApi({ user: READER, pricingConfig: types(), quotes: { digital: quote('digital', 5000), print: quote('print', 20000) } });
    mount('/publications/1');
    await screen.findByTestId('price-breakdown-digital'); // صبر برای رسیدن قیمت
    await userEvent.click(await screen.findByText(/خرید نسخه‌ی دیجیتال · /));
    await waitFor(() => expect(api.checkoutBodies).toHaveLength(1));
    expect(api.checkoutBodies[0]).toEqual({ itemId: 1, kind: 'digital', expectedAmount: 5000 });
  });

  it('نوع سفارش غیرفعال: دکمه‌ی خرید نشان داده نمی‌شود و پیام غیرفعال بودن می‌آید', async () => {
    installMockApi({ user: READER, pricingConfig: types({ print: { isActive: false } }), quotes: { digital: quote('digital', 5000) } });
    mount('/publications/1');
    expect(await screen.findByTestId('print-inactive-notice')).toBeInTheDocument();
    expect(screen.queryByText(/سفارش نسخه‌ی چاپی · /)).toBeNull();
    expect(screen.getByText(/خرید نسخه‌ی دیجیتال · /)).toBeInTheDocument();
  });

  it('خطای تغییر قیمت (۴۰۹ PRICE_CHANGED) پیام روشن می‌دهد و کاربر به درگاه نمی‌رود', async () => {
    const api = installMockApi({
      user: READER, pricingConfig: types(), quotes: { digital: quote('digital', 5000) },
      checkoutResponse: { status: 409, body: { error: 'قیمت تغییر کرده است.', code: 'PRICE_CHANGED', quote: quote('digital', 6000) } },
    });
    mount('/publications/1');
    await screen.findByTestId('price-breakdown-digital');
    await userEvent.click(await screen.findByText(/خرید نسخه‌ی دیجیتال · /));
    expect(await screen.findByText(/قیمت این سفارش تغییر کرده است/)).toBeInTheDocument();
    expect(api.checkoutBodies).toHaveLength(1);
  });

  it('وقتی بک‌اند مسیر قیمت ندارد، رفتار قبلی حفظ می‌شود (قیمت اثر، بدون expectedAmount)', async () => {
    const api = installMockApi({ user: READER });
    mount('/publications/1');
    await userEvent.click(await screen.findByText(/خرید نسخه‌ی دیجیتال · /));
    await waitFor(() => expect(api.checkoutBodies).toHaveLength(1));
    expect(api.checkoutBodies[0]).toEqual({ itemId: 1, kind: 'digital' });
  });
});

const adminData = () => ({
  currency: 'toman',
  constraints: { maxPrice: 100000000, maxFee: 10000000 },
  orderTypes: [
    { code: 'digital', name: 'نسخه‌ی دیجیتال', description: 'توضیح دیجیتال', requiresShipping: false, isActive: true, activeFeeRule: null, effectiveLimits: { min: 1, max: 100000000 }, items: { count: 1, minPrice: 5000, maxPrice: 5000 }, currentTotal: { min: 5000, max: 5000 } },
    { code: 'print', name: 'نسخه‌ی چاپی', description: 'توضیح چاپی', requiresShipping: true, isActive: true, activeFeeRule: { id: 3, label: 'هزینه‌ی ارسال', amount: 15000 }, effectiveLimits: { min: 1000, max: 100000000 }, items: { count: 1, minPrice: 20000, maxPrice: 20000 }, currentTotal: { min: 35000, max: 35000 } },
  ],
  rules: [
    { id: 3, orderType: 'print', ruleType: 'flat_fee', label: 'هزینه‌ی ارسال', feeAmount: 15000, minPrice: null, maxPrice: null, isActive: true, note: '' },
    { id: 4, orderType: 'print', ruleType: 'flat_fee', label: 'هزینه‌ی ارسال قدیمی', feeAmount: 9000, minPrice: null, maxPrice: null, isActive: false, note: '' },
  ],
});

describe('مدیریت قیمت‌ها (ادمین)', () => {
  it('کاربر غیرادمین به صفحه‌ی اصلی هدایت می‌شود و صفحه‌ی مدیریت نمایش داده نمی‌شود', async () => {
    installMockApi({ user: READER, adminPricing: adminData() });
    mount('/admin/pricing');
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(screen.queryByTestId('admin-pricing-page')).toBeNull();
  });

  it('ادمین قیمت فعلی هر نوع و همه‌ی قاعده‌ها را می‌بیند', async () => {
    installMockApi({ user: ADMIN, adminPricing: adminData() });
    mount('/admin/pricing');
    expect(await screen.findByTestId('admin-pricing-page')).toBeInTheDocument();
    expect(screen.getByTestId('current-total-print')).toHaveTextContent((35000).toLocaleString('fa-IR'));
    expect(screen.getByTestId('active-fee-print')).toHaveTextContent('هزینه‌ی ارسال');
    expect(screen.getByTestId('rule-3-status')).toHaveTextContent('فعال');
    expect(screen.getByTestId('rule-4-status')).toHaveTextContent('غیرفعال');
  });

  it('فعال/غیرفعال کردن قاعده مسیر درست را صدا می‌زند و پیام موفقیت می‌دهد', async () => {
    const api = installMockApi({ user: ADMIN, adminPricing: adminData() });
    mount('/admin/pricing');
    await userEvent.click(await screen.findByTestId('rule-3-toggle'));
    await waitFor(() => expect(api.pricingWrites).toHaveLength(1));
    expect(api.pricingWrites[0]).toMatchObject({ method: 'POST', path: '/api/admin/pricing/rules/3/deactivate' });
    expect(await screen.findByText('قاعده غیرفعال شد.')).toBeInTheDocument();
  });

  it('فرم افزودن قاعده: مبلغ نامعتبر (منفی/اعشاری/صفر) رد می‌شود و درخواستی ارسال نمی‌شود', async () => {
    const api = installMockApi({ user: ADMIN, adminPricing: adminData() });
    mount('/admin/pricing');
    const form = await screen.findByTestId('add-rule-form');
    await userEvent.type(within(form).getByLabelText(/عنوان/), 'هزینه‌ی بسته‌بندی');
    for (const bad of ['-5', '12.5', '0', 'abc', '99999999999']) {
      const fee = within(form).getByLabelText(/مبلغ/);
      await userEvent.clear(fee);
      await userEvent.type(fee, bad);
      await userEvent.click(within(form).getByRole('button', { name: 'ساخت قاعده' }));
      expect(await within(form).findByTestId('add-rule-error')).toBeInTheDocument();
    }
    expect(api.pricingWrites ?? []).toHaveLength(0);
  });

  it('فرم افزودن قاعده: مبلغ معتبر با ارقام فارسی به‌صورت عدد صحیح ارسال می‌شود', async () => {
    const api = installMockApi({ user: ADMIN, adminPricing: adminData() });
    mount('/admin/pricing');
    const form = await screen.findByTestId('add-rule-form');
    await userEvent.type(within(form).getByLabelText(/عنوان/), 'هزینه‌ی بسته‌بندی');
    await userEvent.type(within(form).getByLabelText(/مبلغ/), '۲٬۵۰۰');
    await userEvent.click(within(form).getByRole('button', { name: 'ساخت قاعده' }));
    await waitFor(() => expect(api.pricingWrites).toHaveLength(1));
    expect(api.pricingWrites[0]).toMatchObject({ method: 'POST', path: '/api/admin/pricing/rules', body: { orderType: 'print', ruleType: 'flat_fee', feeAmount: 2500, labelFa: 'هزینه‌ی بسته‌بندی', isActive: true } });
  });

  it('خطای سرور (مثلاً تداخل قاعده‌ی فعال) به ادمین نمایش داده می‌شود', async () => {
    installMockApi({ user: ADMIN, adminPricing: adminData(), pricingWriteResponse: { status: 409, body: { error: 'قاعده‌ی فعال دیگری وجود دارد.', code: 'ACTIVE_RULE_CONFLICT' } } });
    mount('/admin/pricing');
    await userEvent.click(await screen.findByTestId('rule-4-toggle'));
    expect(await screen.findByTestId('pricing-notice')).toHaveTextContent('قاعده‌ی فعال دیگری وجود دارد.');
  });

  it('غیرفعال‌کردن نوع سفارش نیاز به تأیید دارد', async () => {
    const api = installMockApi({ user: ADMIN, adminPricing: adminData() });
    mount('/admin/pricing');
    await userEvent.click(await screen.findByTestId('deactivate-print'));
    expect(api.pricingWrites ?? []).toHaveLength(0);
    await userEvent.click(screen.getByTestId('confirm-deactivate-print'));
    await waitFor(() => expect(api.pricingWrites).toHaveLength(1));
    expect(api.pricingWrites[0]).toMatchObject({ method: 'PUT', path: '/api/admin/pricing/order-types/print', body: { isActive: false } });
  });

  it('وقتی migration اجرا نشده پیام خطای روشن نمایش داده می‌شود', async () => {
    installMockApi({ user: ADMIN });
    mount('/admin/pricing');
    expect(await screen.findByTestId('pricing-load-error')).toHaveTextContent('جدول‌های قیمت‌گذاری');
  });
});

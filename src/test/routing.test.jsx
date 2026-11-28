// تست مسیریابی: از History API واقعی jsdom و BrowserRouter استفاده می‌کند تا رفتار Back/Refresh/لینک مستقیم دقیق‌تر سنجیده شود.
// «Back موبایل» همان رویداد popstate مرورگر است و جداگانه قابل شبیه‌سازی نیست؛ همین تست‌ها آن را پوشش می‌دهند.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import { installMockApi, READER, AUTHOR } from './mockApi.js';

function mount(path) {
  window.history.replaceState({}, '', path);
  return render(<BrowserRouter><App /></BrowserRouter>);
}

let api;
beforeEach(() => { api = installMockApi({}); });
afterEach(() => cleanup());

describe('مسیریابی', () => {
  it('لینک مستقیم به صفحه‌ی اثر کار می‌کند', async () => {
    mount('/publications/1');
    expect((await screen.findAllByText('کتاب آزمایشی')).length).toBeGreaterThan(0);
    expect(window.location.pathname).toBe('/publications/1');
  });

  it('اثر ناموجود و آدرس ناشناخته صفحه‌ی ۴۰۴ نشان می‌دهند', async () => {
    mount('/publications/999');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
    cleanup();
    mount('/no-such-page');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });

  it('لینک مستقیم به پروفایل نویسنده و نویسنده‌ی ناموجود', async () => {
    mount('/authors/7');
    expect((await screen.findAllByText('نویسنده آزمایشی')).length).toBeGreaterThan(0);
    cleanup();
    mount('/authors/55');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });

  it('انتقال بین صفحه‌ها و Back مرورگر به صفحه‌ی قبلی داخلی برمی‌گردد و خروج (Logout) رخ نمی‌دهد', async () => {
    api.user = READER;
    mount('/');
    await screen.findByText('سفارش‌های من'); // یعنی کاربر وارد شده است
    await userEvent.click(within(screen.getByTestId('site-nav-desktop')).getByText('انواع سفارش و قیمت‌ها')); // فقط لینک منو، نه فوتر
    expect(await screen.findByTestId('pricing-page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/pricing');

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(screen.queryByTestId('pricing-page')).not.toBeInTheDocument();
    expect(api.logoutCalls).toBe(0);
    expect(screen.getByText('سفارش‌های من')).toBeInTheDocument(); // هنوز وارد است
  });

  it('رفرش صفحه‌ی خصوصی کاربر واردشده را بیرون نمی‌اندازد', async () => {
    api.user = READER;
    const first = mount('/my-orders');
    expect(await screen.findByTestId('my-orders-page')).toBeInTheDocument();
    first.unmount(); // رفرش = از بین رفتن برنامه و بالا آمدن دوباره روی همان آدرس
    mount('/my-orders');
    expect(await screen.findByTestId('my-orders-page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/my-orders');
    expect(api.logoutCalls).toBe(0);
  });

  it('کاربر واردنشده روی مسیر خصوصی به /login می‌رود', async () => {
    mount('/dashboard');
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  it('خواننده‌ی عادی به داشبورد نویسنده راه ندارد و ویرایش اثر دیگران ۴۰۴ است', async () => {
    api.user = READER;
    mount('/dashboard');
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    cleanup();
    api.user = { ...AUTHOR, id: 99 }; // نویسنده‌ی دیگر؛ اثر ۱ مال کاربر ۷ است
    mount('/dashboard/publications/1/edit');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });

  it('خروج فقط با دکمه‌ی صریح Logout انجام می‌شود', async () => {
    api.user = READER;
    mount('/');
    await screen.findByText('سفارش‌های من');
    expect(api.logoutCalls).toBe(0);
    await userEvent.click(screen.getByText('خروج'));
    await waitFor(() => expect(api.logoutCalls).toBe(1));
    await waitFor(() => expect(screen.queryByText('سفارش‌های من')).not.toBeInTheDocument());
  });
});

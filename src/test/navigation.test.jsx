// تست‌های فاز ۲: منوی اصلی/موبایل، Back/Forward، تاریخچه‌ی بدون تکرار، مسیرهای محافظت‌شده و ۴۰۴
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import { isSameLocation } from '../routes/useSafeNavigate.js';
import { installMockApi, READER, AUTHOR } from './mockApi.js';

function mount(path) {
  window.history.replaceState({}, '', path);
  return render(<BrowserRouter><App /></BrowserRouter>);
}

let api;
beforeEach(() => { api = installMockApi({}); });
afterEach(() => cleanup());

describe('isSameLocation (منطق جلوگیری از تاریخچه‌ی تکراری)', () => {
  const loc = { pathname: '/pricing', search: '' };
  it('همین آدرس را تشخیص می‌دهد', () => {
    expect(isSameLocation('/pricing', loc)).toBe(true);
    expect(isSameLocation({ pathname: '/pricing', search: '' }, loc)).toBe(true);
  });
  it('آدرس دیگر یا query دیگر یا عدد را همان‌جا نمی‌داند', () => {
    expect(isSameLocation('/about', loc)).toBe(false);
    expect(isSameLocation('/search?q=a', { pathname: '/search', search: '?q=b' })).toBe(false);
    expect(isSameLocation(-1, loc)).toBe(false);
  });
});

describe('منوی اصلی و موبایل', () => {
  it('لینک‌های اصلی در منوی دسکتاپ هستند و لوگو به صفحه‌ی اصلی می‌رود', async () => {
    mount('/pricing');
    const nav = await screen.findByTestId('site-nav-desktop');
    for (const label of ['خانه', 'کتابخانه', 'انواع سفارش و قیمت‌ها', 'درباره ما']) {
      expect(within(nav).getByText(label)).toBeInTheDocument();
    }
    await userEvent.click(screen.getByLabelText('آنکت‌نویس — صفحه‌ی اصلی'));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('منوی موبایل باز می‌شود، با انتخاب لینک می‌رود و بسته می‌شود', async () => {
    mount('/');
    expect(screen.queryByTestId('site-nav-mobile')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('باز کردن منو'));
    const menu = await screen.findByTestId('site-nav-mobile');
    await userEvent.click(within(menu).getByText('انواع سفارش و قیمت‌ها'));
    expect(await screen.findByTestId('pricing-page')).toBeInTheDocument();
    expect(screen.queryByTestId('site-nav-mobile')).not.toBeInTheDocument();
  });

  it('منوی موبایل با Escape و با Back بسته می‌شود و خروج رخ نمی‌دهد', async () => {
    api.user = READER;
    mount('/');
    await screen.findByText('سفارش‌های من');
    await userEvent.click(screen.getByLabelText('باز کردن منو'));
    await screen.findByTestId('site-nav-mobile');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('site-nav-mobile')).not.toBeInTheDocument());

    await userEvent.click(screen.getByLabelText('باز کردن منو'));
    await userEvent.click(within(await screen.findByTestId('site-nav-mobile')).getByText('درباره ما'));
    await waitFor(() => expect(window.location.pathname).toBe('/about'));
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(screen.queryByTestId('site-nav-mobile')).not.toBeInTheDocument();
    expect(api.logoutCalls).toBe(0);
  });
});

describe('Back / Forward و تاریخچه', () => {
  it('Back و Forward بین چند صفحه‌ی داخلی کار می‌کنند', async () => {
    mount('/');
    const nav = await screen.findByTestId('site-nav-desktop');
    await userEvent.click(within(nav).getByText('انواع سفارش و قیمت‌ها'));
    await waitFor(() => expect(window.location.pathname).toBe('/pricing'));
    await userEvent.click(within(screen.getByTestId('site-nav-desktop')).getByText('درباره ما'));
    await waitFor(() => expect(window.location.pathname).toBe('/about'));

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/pricing'));
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    window.history.forward();
    await waitFor(() => expect(window.location.pathname).toBe('/pricing'));
  });

  it('کلیک دوباره روی لینک صفحه‌ی فعلی ورودی تکراری نمی‌سازد', async () => {
    // رفتار قابل مشاهده را می‌سنجیم، نه window.history.length (که بین تست‌ها مشترک است و در jsdom قابل اتکا نیست):
    // اگر کلیک‌های تکراری ورودی جدید ساخته بودند، یک Back هنوز روی /pricing می‌ماند.
    mount('/');
    const nav = await screen.findByTestId('site-nav-desktop');
    await userEvent.click(within(nav).getByText('انواع سفارش و قیمت‌ها'));
    await waitFor(() => expect(window.location.pathname).toBe('/pricing'));
    expect(await screen.findByTestId('pricing-page')).toBeInTheDocument();
    for (let i = 0; i < 3; i += 1) {
      await userEvent.click(within(screen.getByTestId('site-nav-desktop')).getByText('انواع سفارش و قیمت‌ها'));
    }
    expect(window.location.pathname).toBe('/pricing');
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await waitFor(() => expect(screen.queryByTestId('pricing-page')).not.toBeInTheDocument());
  });

  it('بعد از Logout، Back به صفحه‌ی خصوصی کاربر را به /login می‌برد نه داخل صفحه', async () => {
    api.user = READER;
    mount('/my-orders');
    await screen.findByTestId('my-orders-page');
    // تاریخچه: [/my-orders, /pricing]
    await userEvent.click(within(screen.getByTestId('site-nav-desktop')).getByText('انواع سفارش و قیمت‌ها'));
    expect(await screen.findByTestId('pricing-page')).toBeInTheDocument();
    // Logout روی صفحه‌ی عمومی: ورودی /pricing با / جایگزین می‌شود (replace)
    await userEvent.click(screen.getByText('خروج'));
    await waitFor(() => expect(api.logoutCalls).toBe(1));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(api.user).toBeNull();

    // محتوای خصوصی در هیچ لحظه‌ای از Back نباید رندر شود
    let leaked = false;
    const watcher = new MutationObserver(() => {
      if (document.querySelector('[data-testid="my-orders-page"]')) leaked = true;
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    watcher.disconnect();
    expect(leaked).toBe(false);
    expect(screen.queryByTestId('my-orders-page')).not.toBeInTheDocument();
  });

  it('Logout مستقیم روی صفحه‌ی خصوصی: محتوای خصوصی ناپدید می‌شود و کاربر در مسیر عمومی می‌ماند', async () => {
    // مقصد دقیق (/ یا /login) به ترتیب اجرای navigate(home) در handleLogout و Navigate در RequireAuth بستگی دارد؛
    // الزام امنیتی این است که صفحه‌ی خصوصی دیگر نمایش داده نشود و مسیر نهایی عمومی باشد.
    api.user = READER;
    mount('/my-orders');
    await screen.findByTestId('my-orders-page');
    await userEvent.click(screen.getByText('خروج'));
    await waitFor(() => expect(api.logoutCalls).toBe(1));
    await waitFor(() => expect(screen.queryByTestId('my-orders-page')).not.toBeInTheDocument());
    await waitFor(() => expect(['/', '/login']).toContain(window.location.pathname));
    expect(api.user).toBeNull();
  });
});

describe('مسیرهای محافظت‌شده و ۴۰۴', () => {
  it('فهرست آثار نویسنده (/dashboard/publications) برای نویسنده باز است و برای مهمان محافظت می‌شود', async () => {
    mount('/dashboard/publications');
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    cleanup();
    api.user = AUTHOR;
    mount('/dashboard/publications');
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard/publications'));
    expect(screen.queryByTestId('not-found')).not.toBeInTheDocument();
  });

  it('/admin برای غیرادمین به خانه برمی‌گردد و زیرمسیر ناشناخته ۴۰۴ است', async () => {
    api.user = READER;
    mount('/admin');
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    cleanup();
    mount('/admin/unknown-page');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
    cleanup();
    mount('/library/nonexistent');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });

  it('شناسه‌ی غیرعددی در آدرس ویرایش/اثر ۴۰۴ می‌دهد', async () => {
    api.user = AUTHOR;
    mount('/dashboard/publications/abc/edit');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
    cleanup();
    mount('/publications/abc');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
  });

  it('مقصد بعد از ورود فقط مسیر داخلی است (open-redirect بسته است)', async () => {
    const { safeInternalPath } = await import('../routes/paths.js');
    expect(safeInternalPath('//evil.example')).toBe('/');
    expect(safeInternalPath('https://evil.example')).toBe('/');
    expect(safeInternalPath('/my-orders')).toBe('/my-orders');
  });
});

// تست فرم سفارش چاپی و کد پستی
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import { installMockApi, READER } from './mockApi.js';

let api;
beforeEach(() => { api = installMockApi({ user: READER }); });
afterEach(() => cleanup());

async function openPrintForm() {
  window.history.replaceState({}, '', '/publications/1');
  render(<BrowserRouter><App /></BrowserRouter>);
  await userEvent.click(await screen.findByText(/سفارش نسخه‌ی چاپی/));
  await userEvent.type(screen.getByPlaceholderText('نام و نام خانوادگی گیرنده'), 'علی رضایی');
  await userEvent.type(screen.getByPlaceholderText(/شماره تماس/), '09121234567');
  await userEvent.type(screen.getByPlaceholderText(/آدرس کامل/), 'تهران، خیابان ولیعصر، پلاک ۱۲');
  return screen.getByTestId('postal-code-input');
}

describe('کد پستی سفارش چاپی', () => {
  it('کد پستی فیلد جدا از آدرس است و بازخورد لحظه‌ای فارسی می‌دهد', async () => {
    const input = await openPrintForm();
    await userEvent.type(input, '123');
    expect(screen.getByTestId('postal-code-hint')).toHaveTextContent('دقیقاً ۱۰ رقم');
    await userEvent.clear(input);
    await userEvent.type(input, '12ab');
    expect(screen.getByTestId('postal-code-hint')).toHaveTextContent('فقط باید شامل رقم');
    await userEvent.clear(input);
    await userEvent.type(input, '1234567890');
    expect(screen.getByTestId('postal-code-hint')).toHaveTextContent('قالب کد پستی درست است');
  });

  it('ارقام فارسی و عربی به انگلیسی تبدیل می‌شوند', async () => {
    const input = await openPrintForm();
    await userEvent.type(input, '۱۲۳۴۵٦٧٨٩٠');
    expect(input).toHaveValue('1234567890');
  });

  it('بدون کد پستی معتبر درخواست پرداخت ارسال نمی‌شود', async () => {
    const input = await openPrintForm();
    await userEvent.type(input, '12345');
    await userEvent.click(screen.getByText('ثبت سفارش و پرداخت'));
    expect(api.checkoutBodies).toHaveLength(0);
    expect(screen.getByTestId('postal-code-hint')).toHaveTextContent('دقیقاً ۱۰ رقم');
  });

  it('با کد پستی معتبر، کد نرمال‌شده همراه آدرس جدا ارسال می‌شود', async () => {
    const input = await openPrintForm();
    await userEvent.type(input, '۱۲۳۴۵۶۷۸۹۰');
    await userEvent.click(screen.getByText('ثبت سفارش و پرداخت'));
    await waitFor(() => expect(api.checkoutBodies).toHaveLength(1));
    expect(api.checkoutBodies[0]).toMatchObject({ itemId: 1, kind: 'print', shipping: { postalCode: '1234567890', address: 'تهران، خیابان ولیعصر، پلاک ۱۲' } });
  });

  it('خرید دیجیتال بدون کد پستی و آدرس انجام می‌شود', async () => {
    window.history.replaceState({}, '', '/publications/1');
    render(<BrowserRouter><App /></BrowserRouter>);
await userEvent.click(
  await screen.findByRole('button', {
    name: /خرید نسخه‌ی دیجیتال/
  })
);    await waitFor(() => expect(api.checkoutBodies).toHaveLength(1));
    expect(api.checkoutBodies[0]).toEqual({ itemId: 1, kind: 'digital' });
  });
});

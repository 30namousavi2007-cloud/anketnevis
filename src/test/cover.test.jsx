// فاز ۵: تست فرانت‌اند کاور (vitest + jsdom + Testing Library؛ بک‌اند ساختگی در mockApi.js). هیچ سرور/Supabase واقعی در کار نیست.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import App from '../App.jsx';
import CoverUploader from '../components/CoverUploader.jsx';
import CoverImage from '../components/CoverImage.jsx';
import { installMockApi, ITEM, AUTHOR, ADMIN } from './mockApi.js';

const mount = (path) => { window.history.replaceState({}, '', path); return render(<BrowserRouter><App /></BrowserRouter>); };
const COVERED = { ...ITEM, hasCover: true, coverUrl: '/media/covers/1?v=abc123' };
const png = (name = 'cover.png', size = 2000) => new File([new Uint8Array(size)], name, { type: 'image/png' });
const pick = (file) => fireEvent.change(screen.getByTestId('cover-input'), { target: { files: [file] } });

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview-1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => cleanup());

// ---- کامپوننت آپلودر به‌تنهایی ----
function Harness({ existing = null, uploading = false, error = '' }) {
  const [file, setFile] = React.useState(null);
  const [removed, setRemoved] = React.useState(false);
  return <CoverUploader file={file} onFile={setFile} existing={existing} removed={removed} onRemovedChange={setRemoved} uploading={uploading} error={error} darkMode={false} />;
}

describe('CoverUploader', () => {
  it('انتخاب تصویر معتبر پیش‌نمایش نشان می‌دهد', async () => {
    render(<Harness />);
    expect(screen.getByTestId('cover-empty')).toBeInTheDocument();
    pick(png());
    expect(await screen.findByTestId('cover-preview')).toHaveAttribute('src', 'blob:preview-1');
  });

  it('فایل نامعتبر (SVG / فرمت ناشناخته) پیام فارسی می‌دهد و پیش‌نمایشی ساخته نمی‌شود', async () => {
    render(<Harness />);
    pick(new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }));
    expect(await screen.findByTestId('cover-error')).toHaveTextContent('SVG');
    pick(new File(['GIF89a'], 'a.gif', { type: 'image/gif' }));
    expect(screen.getByTestId('cover-error')).toHaveTextContent('پشتیبانی');
    expect(screen.queryByTestId('cover-preview')).toBeNull();
  });

  it('فایل بزرگ‌تر از ۵ مگابایت پیام حجم می‌دهد', async () => {
    render(<Harness />);
    pick(png('big.png', 5 * 1024 * 1024 + 1));
    expect(await screen.findByTestId('cover-error')).toHaveTextContent('۵ مگابایت');
  });

  it('فایل نامعتبر انتخاب قبلیِ معتبر را از بین نمی‌برد', async () => {
    render(<Harness />);
    pick(png());
    await screen.findByTestId('cover-preview');
    pick(new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    expect(screen.getByTestId('cover-error')).toBeInTheDocument();
    expect(screen.getByTestId('cover-preview')).toBeInTheDocument();
  });

  it('ویرایش: کاور ذخیره‌شده نمایش داده می‌شود؛ انتخاب فایل جدید آن را جایگزین پیش‌نمایش می‌کند', async () => {
    render(<Harness existing={COVERED} />);
    expect(screen.getByTestId('cover-preview').getAttribute('src')).toContain('/media/covers/1?v=abc123');
    pick(png('new.png'));
    await waitFor(() => expect(screen.getByTestId('cover-preview')).toHaveAttribute('src', 'blob:preview-1'));
    await userEvent.click(screen.getByTestId('cover-clear')); // لغو انتخاب ← برگشت به کاور ذخیره‌شده
    expect(screen.getByTestId('cover-preview').getAttribute('src')).toContain('/media/covers/1');
  });

  it('حذف کاور موجود: علامت حذف و امکان انصراف', async () => {
    render(<Harness existing={COVERED} />);
    await userEvent.click(screen.getByTestId('cover-remove'));
    expect(screen.getByTestId('cover-empty')).toHaveTextContent('حذف می‌شود');
    await userEvent.click(screen.getByTestId('cover-undo-remove'));
    expect(screen.getByTestId('cover-preview')).toBeInTheDocument();
  });

  it('حالت در حال آپلود: نشانگر نمایش داده می‌شود و دکمه‌ها غیرفعال‌اند', () => {
    render(<Harness existing={COVERED} uploading />);
    expect(screen.getByTestId('cover-uploading')).toHaveTextContent('در حال آپلود');
    expect(screen.getByTestId('cover-pick')).toBeDisabled();
    expect(screen.getByTestId('cover-remove')).toBeDisabled();
  });
});

// ---- نمایش کاور ----
describe('CoverImage', () => {
  it('بدون کاور: جایگزین گرادیانی با متن دسترس‌پذیر، بدون <img>', () => {
    render(<CoverImage item={ITEM} className="h-48" />);
    const el = screen.getByTestId('cover');
    expect(el).toHaveAttribute('data-has-image', 'false');
    expect(el.querySelector('img')).toBeNull();
    expect(el).toHaveAttribute('aria-label', expect.stringContaining('کتاب آزمایشی'));
  });

  it('با کاور: تصویر lazy با alt معنادار', () => {
    render(<CoverImage item={COVERED} className="h-48" />);
    const img = screen.getByTestId('cover').querySelector('img');
    expect(img.getAttribute('src')).toContain('/media/covers/1?v=abc123');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img.getAttribute('alt')).toContain('کتاب آزمایشی');
  });

  it('خطای بارگذاری تصویر (حذف‌شده/خراب) به جایگزین برمی‌گردد و تصویر شکسته نمی‌ماند', () => {
    render(<CoverImage item={COVERED} className="h-48" />);
    fireEvent.error(screen.getByTestId('cover').querySelector('img'));
    expect(screen.getByTestId('cover')).toHaveAttribute('data-has-image', 'false');
    expect(screen.getByTestId('cover').querySelector('img')).toBeNull();
  });
});

describe('نمایش کاور در صفحه‌ها', () => {
  it('کارت‌های صفحه‌ی اصلی و صفحه‌ی جزئیات اثر کاور را نشان می‌دهند', async () => {
    installMockApi({ user: null, items: [COVERED] });
    const view = mount('/');
    await screen.findAllByText('کتاب آزمایشی');
    await waitFor(() => expect(document.querySelector('[data-testid="cover"] img')).not.toBeNull());
    view.unmount();
    mount('/publications/1');
    await screen.findAllByText('کتاب آزمایشی');
    await waitFor(() => expect(document.querySelector('[data-testid="cover"] img')).not.toBeNull());
  });

  it('اثر بدون کاور (قدیمی) بدون خطا با جایگزین نمایش داده می‌شود', async () => {
    installMockApi({ user: null, items: [ITEM] });
    mount('/');
    await screen.findAllByText('کتاب آزمایشی');
    expect(screen.getAllByTestId('cover').every((c) => c.getAttribute('data-has-image') === 'false')).toBe(true);
  });
});

// ---- فرم اثر (ویرایش) ----
describe('فرم ویرایش اثر', () => {
  it('شکست آپلود کاور: خطا نمایش داده می‌شود، فیلدهای فرم و فایل انتخاب‌شده حفظ می‌شوند و از فرم خارج نمی‌شود', async () => {
    const api = installMockApi({ user: AUTHOR, items: [ITEM], coverResponse: { status: 400, body: { error: 'فرمت تصویر پشتیبانی نمی‌شود.' } } });
    mount('/dashboard/publications/1/edit');
    const title = await screen.findByPlaceholderText('مثلاً: داستان کوتاه زمستان');
    await userEvent.clear(title);
    await userEvent.type(title, 'عنوان تازه');
    pick(png());
    await userEvent.click(screen.getByRole('button', { name: 'ذخیره‌ی تغییرات' }));
    expect(await screen.findByTestId('cover-error')).toHaveTextContent('اطلاعات اثر ذخیره شد');
    expect(screen.getByPlaceholderText('مثلاً: داستان کوتاه زمستان')).toHaveValue('عنوان تازه');
    expect(screen.getByTestId('cover-preview')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard/publications/1/edit');
    expect(api.coverCalls).toHaveLength(1);
  });

  it('ذخیره‌ی بدون تغییر تصویر، هیچ درخواست کاوری نمی‌فرستد (نیازی به آپلود دوباره نیست)', async () => {
    const api = installMockApi({ user: AUTHOR, items: [COVERED] });
    mount('/dashboard/publications/1/edit');
    const title = await screen.findByPlaceholderText('مثلاً: داستان کوتاه زمستان');
    await userEvent.clear(title);
    await userEvent.type(title, 'فقط عنوان');
    await userEvent.click(screen.getByRole('button', { name: 'ذخیره‌ی تغییرات' }));
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(api.coverCalls ?? []).toHaveLength(0);
  });

  it('انتخاب تصویر جدید هنگام ذخیره با POST /cover فرستاده می‌شود', async () => {
    const api = installMockApi({ user: AUTHOR, items: [COVERED] });
    mount('/dashboard/publications/1/edit');
    await screen.findByPlaceholderText('مثلاً: داستان کوتاه زمستان');
    pick(png());
    await userEvent.click(screen.getByRole('button', { name: 'ذخیره‌ی تغییرات' }));
    await waitFor(() => expect(api.coverCalls?.[0]?.method).toBe('POST'));
    expect(api.coverCalls[0].body).toBeInstanceOf(FormData);
    expect(api.coverCalls[0].body.get('cover')).toBeInstanceOf(File);
  });

  it('حذف کاور فعلی هنگام ذخیره با DELETE /cover انجام می‌شود', async () => {
    const api = installMockApi({ user: AUTHOR, items: [COVERED] });
    mount('/dashboard/publications/1/edit');
    await screen.findByPlaceholderText('مثلاً: داستان کوتاه زمستان');
    await userEvent.click(screen.getByTestId('cover-remove'));
    await userEvent.click(screen.getByRole('button', { name: 'ذخیره‌ی تغییرات' }));
    await waitFor(() => expect(api.coverCalls?.[0]?.method).toBe('DELETE'));
  });
});

// ---- ادمین ----
describe('پنل ادمین: کاور آثر', () => {
  it('آثر بدون کاور قابل شناسایی است و ادمین می‌تواند کاور نامناسب را حذف کند', async () => {
    const other = { ...ITEM, id: 2, title: 'اثر بدون کاور' };
    const api = installMockApi({ user: ADMIN, items: [COVERED, other] });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mount('/admin');
    const section = await screen.findByTestId('admin-covers');
    expect(within(section).getByTestId('admin-cover-row-1')).toBeInTheDocument();
    await userEvent.click(within(section).getByTestId('admin-covers-missing-only'));
    expect(within(section).queryByTestId('admin-cover-row-1')).toBeNull();
    expect(within(section).getByTestId('admin-cover-row-2')).toBeInTheDocument();
    await userEvent.click(within(section).getByTestId('admin-covers-missing-only'));
    await userEvent.click(within(section).getByTestId('admin-cover-remove-1'));
    await waitFor(() => expect(api.coverCalls?.[0]?.method).toBe('DELETE'));
  });
});

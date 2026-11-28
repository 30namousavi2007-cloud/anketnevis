// بک‌اند ساختگی برای تست‌ها: fetch را جایگزین می‌کند. هیچ داده‌ی واقعی کاربر یا اتصال واقعی در کار نیست.
import { vi } from 'vitest';

export const ITEM = {
  id: 1, title: 'کتاب آزمایشی', author: 'نویسنده آزمایشی', category: 'books', type: 'رمان', desc: 'توضیح',
  coverBg: 'from-rose-700 to-rose-950', rating: 0, ratingCount: 0, ownerId: 7, hasPdf: true, hasAudio: false,
  price: 5000, printPrice: 20000, createdAt: '2026-01-01T00:00:00.000Z',
};

export const READER = { id: 2, name: 'خواننده آزمایشی', email: 'reader@example.test', role: 'reader' };
export const ADMIN = { id: 9, name: 'مدیر آزمایشی', email: 'admin@example.test', role: 'admin' };
export const AUTHOR = { id: 7, name: 'نویسنده آزمایشی', email: 'author@example.test', role: 'author' };

const json = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

// state.user = کاربر واردشده (نشست کوکی را شبیه‌سازی می‌کند؛ بعد از «رفرش» هم باقی می‌ماند)
export function installMockApi(state = {}) {
  state.user = state.user ?? null;
  state.items = state.items ?? [ITEM];
  state.calls = [];
  state.logoutCalls = 0;
  state.checkoutBodies = [];

  const impl = (url, opts = {}) => {
    const u = new URL(url, 'http://localhost');
    const path = u.pathname;
    const method = (opts.method || 'GET').toUpperCase();
    state.calls.push(`${method} ${path}${u.search}`);

    if (path === '/api/auth/me') return state.user ? json(200, { user: state.user }) : json(401, { error: 'وارد نشده‌اید.' });
    if (path === '/api/auth/logout') { state.logoutCalls += 1; state.user = null; return json(200, { ok: true }); }
    if (path === '/api/items' && !u.searchParams.get('q')) return json(200, { items: state.items, total: state.items.length });
    if (path === '/api/items') return json(200, { items: state.items, total: state.items.length });
    let m = path.match(/^\/api\/items\/(\d+)$/);
    if (m) { const it = state.items.find((i) => i.id === Number(m[1])); return it ? json(200, { item: it }) : json(404, { error: 'اثر مورد نظر پیدا نشد.' }); }
    if (/^\/api\/items\/\d+\/comments$/.test(path)) return json(200, { comments: [] });
    if (/^\/api\/items\/\d+\/my-rating$/.test(path)) return json(200, { value: null });
    m = path.match(/^\/api\/authors\/(\d+)$/);
    if (m) return Number(m[1]) === AUTHOR.id
      ? json(200, { author: { id: AUTHOR.id, name: AUTHOR.name, bio: '', role: 'author', joinedAt: '2026-01-01T00:00:00.000Z' }, items: [ITEM] })
      : json(404, { error: 'نویسنده پیدا نشد.' });
    if (path === '/api/authors/me') return json(200, { ok: true });
    if (path === '/api/my-orders') return json(200, { orders: state.myOrders ?? [] });
    m = path.match(/^\/api\/my-orders\/(\d+)$/);
    if (m) { const o = (state.myOrders ?? []).find((x) => x.id === Number(m[1])); return o ? json(200, { order: o }) : json(404, { error: 'سفارش پیدا نشد.' }); }
    m = path.match(/^\/api\/tracking\/(.+)$/);
    if (m) return state.tracking && state.tracking[decodeURIComponent(m[1])] ? json(200, { order: state.tracking[decodeURIComponent(m[1])] }) : json(404, { error: 'سفارشی با این کد رهگیری پیدا نشد.' });
    if (path === '/api/admin/orders') {
      // فیلتر و صفحه‌بندی ساده مثل بک‌اند (limit/offset)؛ درخواست‌ها در state.adminOrderQueries ثبت می‌شوند
      state.adminOrderQueries = [...(state.adminOrderQueries ?? []), u.search];
      let list = state.adminOrders ?? [];
      const pay = u.searchParams.get('payment'); if (pay) list = list.filter((o) => o.paymentStatus === pay);
      const qq = u.searchParams.get('q'); if (qq) list = list.filter((o) => String(o.title).includes(qq) || String(o.id) === qq);
      const lim = u.searchParams.get('limit'); const off = Number(u.searchParams.get('offset') || 0);
      return json(200, { orders: lim ? list.slice(off, off + Number(lim)) : list, total: list.length });
    }
    m = path.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (m) { const o = (state.adminOrders ?? []).find((x) => x.id === Number(m[1])); if (!o) return json(404, { error: 'سفارش پیدا نشد.' }); if (method === 'POST') { state.adminUpdates = [...(state.adminUpdates ?? []), JSON.parse(opts.body)]; return json(200, { order: o, changed: true }); } return json(200, { order: o, history: state.adminHistory ?? [] }); }
    if (path === '/api/payments/my') return json(200, { purchases: state.purchases ?? [] });
    if (path === '/api/orders/print') return json(200, { orders: [] });
    if (path === '/api/admin/users') return json(200, { users: [] });
    // فاز ۴ (اختیاری): فقط وقتی تست state.pricingConfig / state.quotes / state.adminPricing را بگذارد پاسخ می‌دهد؛ وگرنه ۴۰۴ مثل بک‌اندِ بدون این مسیرها
    if (path === '/api/pricing') return state.pricingConfig ? json(200, state.pricingConfig) : json(404, { error: 'مسیر ساختگی ناشناخته: ' + path });
    if (path === '/api/pricing/quote') {
      const q = state.quotes && state.quotes[u.searchParams.get('kind')];
      return q ? json(200, { quote: q }) : json(404, { error: 'قیمت موجود نیست.' });
    }
    if (path === '/api/admin/pricing/preview') return state.preview ? json(200, state.preview) : json(404, { error: 'اثر مورد نظر پیدا نشد.' });
    if (path === '/api/admin/pricing' && method === 'GET') return state.adminPricing ? json(200, state.adminPricing) : json(503, { error: 'جدول‌های قیمت‌گذاری وجود ندارند.' });
    if (path.startsWith('/api/admin/pricing/')) {
      state.pricingWrites = [...(state.pricingWrites ?? []), { method, path, body: opts.body ? JSON.parse(opts.body) : null }];
      return state.pricingWriteResponse ? json(state.pricingWriteResponse.status, state.pricingWriteResponse.body) : json(200, { ok: true });
    }
    // فاز ۵: کاور (state.coverResponse = { status, body } برای شبیه‌سازی خطا؛ بدنه‌ی FormData در state.coverCalls[].body می‌ماند)
    m = path.match(/^\/api\/items\/(\d+)\/cover$/);
    if (m) {
      state.coverCalls = [...(state.coverCalls ?? []), { method, body: opts.body }];
      if (state.coverResponse) return json(state.coverResponse.status, state.coverResponse.body);
      const it = state.items.find((i) => i.id === Number(m[1]));
      if (!it) return json(404, { error: 'اثر مورد نظر پیدا نشد.' });
      return method === 'DELETE'
        ? json(200, { item: { ...it, hasCover: false, coverUrl: null } })
        : json(200, { item: { ...it, hasCover: true, coverUrl: `/media/covers/${it.id}?v=new` } });
    }
    if (path === '/api/payments/checkout') {
      state.checkoutBodies.push(JSON.parse(opts.body));
      if (state.checkoutResponse) return json(state.checkoutResponse.status, state.checkoutResponse.body);
      return json(200, { paymentUrl: 'about:blank#payment', orderId: 1 });
    }
    return json(404, { error: 'مسیر ساختگی ناشناخته: ' + path });
  };
  const spy = vi.fn(impl);
  globalThis.fetch = spy;
  return state;
}

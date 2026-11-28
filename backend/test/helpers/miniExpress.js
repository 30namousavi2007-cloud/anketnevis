// «بدل» بسیار ساده‌ی express فقط برای تست مستقیم هندلرهای مسیر در محیطی که پکیج‌های npm نصب نیستند.
// این «Express واقعی نیست»: فقط Router.use/param/get/post/put/delete، پارامتر مسیر و req.query/params/body را شبیه‌سازی می‌کند.
// نتیجه‌ی این تست‌ها جایگزین تست‌های HTTP واقعی (integration.test.js با Express و fetch) نیست.

function Router() {
  const stack = []; const params = {};
  const add = (method) => (p, ...h) => stack.push({ method, path: p, handlers: h.flat() });
  return { stack, params, use: (...h) => stack.push({ method: null, path: null, handlers: h.flat() }), param: (n, fn) => { params[n] = fn; },
    get: add('GET'), post: add('POST'), put: add('PUT'), delete: add('DELETE') };
}

// Module._load را برای «express» و «jsonwebtoken» عوض می‌کند (فقط در همین پروسه‌ی تست)؛ jwt ساختگی توکن «uid:<id>» را می‌پذیرد.
function install() {
  const Module = require('module');
  const express = () => { throw new Error('app() در این بدل پشتیبانی نمی‌شود'); };
  express.Router = Router;
  express.json = () => (req, res, next) => next();
  const jwt = { verify(token) { const m = /^uid:(\d+)$/.exec(String(token)); if (!m) throw new Error('bad token'); return { userId: Number(m[1]), iat: Math.floor(Date.now() / 1000) }; } };
  // multer فقط برای بارگذاری routes/items.js لازم است (آپلود در این تست‌ها استفاده نمی‌شود)
  const multer = () => ({ single: () => (q, r, n) => n(q._uploadError), fields: () => (q, r, n) => n(), any: () => (q, r, n) => n(), array: () => (q, r, n) => n() });
  multer.diskStorage = () => ({}); multer.memoryStorage = () => ({});
  const orig = Module._load;
  Module._load = function load(request, ...rest) {
    if (request === 'express') return express;
    if (request === 'jsonwebtoken') return jwt;
    if (request === 'multer') return multer;
    return orig.call(this, request, ...rest);
  };
  return () => { Module._load = orig; };
}

function match(pattern, url) {
  const a = pattern.split('/').filter(Boolean); const b = url.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) out[a[i].slice(1)] = decodeURIComponent(b[i]); else if (a[i] !== b[i]) return null;
  }
  return out;
}

// router را با درخواست ساختگی اجرا می‌کند → { status, body, headers }
async function dispatch(router, method, rawUrl, { headers = {}, body, file, uploadError } = {}) {
  const u = new URL(rawUrl, 'http://x');
  const query = Object.fromEntries(u.searchParams.entries());
  const out = { status: 200, body: undefined, headers: {}, ended: false };
  const res = {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; out.ended = true; if (out._resolve) out._resolve(); return this; },
    set(k, v) { out.headers[k] = v; return this; },
    append(k, v) { out.headers[k] = v; return this; },
    setHeader(k, v) { out.headers[k] = v; return this; },
    end(b) { out.body = b; out.ended = true; if (out._resolve) out._resolve(); return this; },
  };
  const req = { method, query, body: body ?? {}, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), params: {}, get(h) { return this.headers[h.toLowerCase()]; } };
  if (file) req.file = file; // فاز ۵: فایل آپلودشده‌ی ساختگی (جای multer.single)
  if (uploadError) req._uploadError = uploadError;
  const steps = [];
  for (const layer of router.stack) {
    if (layer.method === null) { steps.push(...layer.handlers.map((h) => ({ h }))); continue; }
    if (layer.method !== method) continue;
    const p = match(layer.path, u.pathname);
    if (!p) continue;
    steps.push({ params: p, handlers: layer.handlers });
    break;
  }
  const routeStep = steps.find((s) => s.handlers);
  const queue = [];
  for (const s of steps) {
    if (s.h) { queue.push(s.h); continue; }
    queue.push((rq, rs, next) => { // router.param
      Object.assign(rq.params, s.params);
      for (const [k, v] of Object.entries(s.params)) {
        if (router.params[k]) {
          let called = false;
          router.params[k](rq, rs, () => { called = true; }, v);
          if (!called) return; // پاسخ داده شد
        }
      }
      next();
    });
    queue.push(...s.handlers);
  }
  if (!routeStep) { out.status = 404; out.body = { error: 'no route (mini)' }; return out; }
  let i = 0;
  await new Promise((resolve, reject) => {
    out._resolve = resolve;
    const next = (err) => {
      if (err) return reject(err);
      const h = queue[i++];
      if (!h) return resolve(); // زنجیره بدون پاسخ تمام شد
      if (out.ended) return resolve();
      try {
        const p = h(req, res, next);
        if (p && typeof p.catch === 'function') p.catch(reject);
      } catch (e) { reject(e); }
    };
    next();
  });
  return out;
}

module.exports = { Router, install, dispatch };

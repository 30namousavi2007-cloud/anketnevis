// فاز ۵: تست هندلرهای کاور (routes/items.js + routes/media.js + utils/coverService.js + utils/coverStorage.js).
// نوع: «هندلر با بدل Express» (helpers/miniExpress.js) + دیتابیس ساختگی در حافظه + ذخیره‌گاه local در پوشه‌ی موقت
// و (در چند تست) Supabase Storage «ساختگی» با global.fetch جعلی. هیچ Express/multer/PostgreSQL/Supabase واقعی در کار نیست.
// middleware واقعی requireAuth/requireAuthor اجرا می‌شود (jwt ساختگی: توکن «uid:<id>»). multer بدل شده است؛ پس
// «محدودیت ۵ مگابایتیِ خودِ multer» اینجا با uploadError شبیه‌سازی می‌شود و در مسیر واقعی HTTP آزموده نشده است.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'y'.repeat(40);
process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'covers-'));
delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const mini = require('./helpers/miniExpress');
mini.install();
const { makePng, makeJpeg, makeWebp, SVG } = require('./helpers/images');

const users = {
  1: { id: 1, name: 'نویسنده', email: 'a@x.ir', role: 'author', is_blocked: false },
  2: { id: 2, name: 'نویسنده دوم', email: 'b@x.ir', role: 'author', is_blocked: false },
  3: { id: 3, name: 'خواننده', email: 'r@x.ir', role: 'reader', is_blocked: false },
  4: { id: 4, name: 'ادمین', email: 'adm@x.ir', role: 'admin', is_blocked: false },
};
const items = {};
const queue = [];
const flags = { failCoverUpdate: false, racing: false };
const resetItems = () => {
  for (const k of Object.keys(items)) delete items[k];
  items[10] = { id: 10, owner_id: 1, title: 'اثر ۱۰', author_name: 'نویسنده', category: 'books', rating: 0, price: 0, cover_gradient: 'g', cover_image_path: null };
  items[11] = { id: 11, owner_id: 2, title: 'اثر ۱۱', author_name: 'دوم', category: 'books', rating: 0, price: 0, cover_gradient: 'g', cover_image_path: null };
  queue.length = 0; flags.failCoverUpdate = false; flags.racing = false;
};
resetItems();

const fakePool = {
  async query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (/^SELECT id, name, email, role, is_blocked, password_changed_at FROM users WHERE id = \$1/.test(q)) { const u = users[params[0]]; return { rows: u ? [u] : [], rowCount: u ? 1 : 0 }; }
    if (/^SELECT \* FROM items WHERE id = \$1/.test(q)) { const i = items[params[0]]; return { rows: i ? [{ ...i }] : [], rowCount: i ? 1 : 0 }; }
    if (/^SELECT id, cover_image_path FROM items WHERE id = \$1/.test(q)) { const i = items[params[0]]; return { rows: i ? [{ id: i.id, cover_image_path: i.cover_image_path }] : [], rowCount: i ? 1 : 0 }; }
    if (/^SELECT owner_id, pdf_filename, audio_filename, cover_image_path FROM items WHERE id = \$1/.test(q)) { const i = items[params[0]]; return { rows: i ? [{ ...i }] : [], rowCount: i ? 1 : 0 }; }
    if (/^UPDATE items SET cover_image_path = \$1, cover_updated_at = now\(\) WHERE id = \$2 AND cover_image_path IS NOT DISTINCT FROM \$3/.test(q)) {
      if (flags.failCoverUpdate) throw Object.assign(new Error('db down'), { code: '57P01' });
      const [np, id, expected] = params; const i = items[id];
      if (flags.racing) i.cover_image_path = 'items/10/' + 'e'.repeat(32) + '.png'; // درخواست دیگری وسط کار کاور را عوض کرد
      if (!i || (i.cover_image_path ?? null) !== (expected ?? null)) return { rows: [], rowCount: 0 };
      i.cover_image_path = np; return { rows: [{ ...i }], rowCount: 1 };
    }
    if (/^UPDATE items SET cover_image_path = NULL, cover_updated_at = now\(\) WHERE id = \$1 AND cover_image_path IS NOT DISTINCT FROM \$2/.test(q)) {
      const [id, expected] = params; const i = items[id];
      if (!i || (i.cover_image_path ?? null) !== (expected ?? null)) return { rows: [], rowCount: 0 };
      i.cover_image_path = null; return { rows: [{ ...i }], rowCount: 1 };
    }
    if (/^INSERT INTO cover_cleanup_queue/.test(q)) { queue.push({ storage_path: params[0], reason: params[1] }); return { rows: [], rowCount: 1 }; }
    if (/^DELETE FROM items WHERE id = \$1/.test(q)) { delete items[params[0]]; return { rows: [], rowCount: 1 }; }
    throw new Error('پرسوجوی پیش‌بینی‌نشده در تست: ' + q.slice(0, 90));
  },
  connect: async () => ({ query: fakePool.query, release() {} }), on() {}, end() {},
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };
// قیمت‌گذاری فاز ۴ در این تست‌ها استفاده نمی‌شود
const itemsRouter = require('../routes/items');
const mediaRouter = require('../routes/media');
const coverStorage = require('../utils/coverStorage');

const as = (id) => ({ cookie: `anketnevis_session=uid:${id}` });
const post = (id, who, file, extra = {}) => mini.dispatch(itemsRouter, 'POST', `/${id}/cover`, { headers: who ? as(who) : {}, file, ...extra });
const del = (id, who) => mini.dispatch(itemsRouter, 'DELETE', `/${id}/cover`, { headers: who ? as(who) : {} });
const png = () => ({ buffer: makePng(), mimetype: 'image/png', originalname: '../../evil.php' });
const quiet = async (fn) => { const e = [console.error, console.warn]; console.error = () => {}; console.warn = () => {}; try { return await fn(); } finally { [console.error, console.warn] = e; } };
const localFiles = () => { const root = path.join(process.env.UPLOAD_DIR, 'covers'); const out = []; (function walk(d) { if (!fs.existsSync(d)) return; for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : out.push(path.relative(root, p).split(path.sep).join('/')); } })(root); return out; };

test.beforeEach(() => { resetItems(); fs.rmSync(path.join(process.env.UPLOAD_DIR, 'covers'), { recursive: true, force: true }); });

// ---------- آپلود موفق ----------
for (const [name, make, mime, ext] of [['JPEG', makeJpeg, 'image/jpeg', 'jpg'], ['PNG', makePng, 'image/png', 'png'], ['WebP', makeWebp, 'image/webp', 'webp']]) {
  test(`[handler] آپلود ${name} معتبر توسط صاحب اثر: ذخیره، مسیر یکتا و بدون نام اصلی فایل`, async () => {
    const r = await post(10, 1, { buffer: make(), mimetype: mime, originalname: '../../etc/passwd.php' });
    assert.equal(r.status, 200);
    assert.equal(r.body.item.hasCover, true);
    assert.match(r.body.item.coverUrl, /^\/media\/covers\/10\?v=[a-f0-9]{12}$/);
    assert.ok(!JSON.stringify(r.body).includes('items/10/'), 'مسیر Storage نباید به کلاینت برسد');
    assert.match(items[10].cover_image_path, new RegExp(`^items/10/[a-f0-9]{32}\\.${ext}$`));
    assert.deepEqual(localFiles(), [items[10].cover_image_path]);
  });
}

test('[handler] پسوند از نوع واقعی تصویر می‌آید، نه از نام یا MIME ادعاشده (PNG با MIME «image/jpeg»)', async () => {
  const r = await post(10, 1, { buffer: makePng(), mimetype: 'image/jpeg', originalname: 'x.jpg' });
  assert.equal(r.status, 200);
  assert.match(items[10].cover_image_path, /\.png$/);
});

// ---------- رد شدن ----------
test('[handler] SVG با MIME جعلی image/png رد می‌شود و چیزی ذخیره نمی‌شود', async () => {
  const r = await post(10, 1, { buffer: SVG, mimetype: 'image/png', originalname: 'a.png' });
  assert.equal(r.status, 400); assert.equal(r.body.code, 'IMAGE_SVG');
  assert.equal(items[10].cover_image_path, null); assert.deepEqual(localFiles(), []);
});
test('[handler] محتوای نامعتبر، فایل کوتاه‌شده و متن با پسوند تصویر رد می‌شود', async () => {
  for (const buffer of [Buffer.from('not an image at all'), makePng().subarray(0, 40), makeJpeg().subarray(0, 30)]) {
    const r = await post(10, 1, { buffer, mimetype: 'image/png', originalname: 'a.png' });
    assert.equal(r.status, 400);
  }
  assert.deepEqual(localFiles(), []);
});
test('[handler] فایل بزرگ‌تر از ۵ مگابایت: خطای multer ← ۴۱۳ (شبیه‌سازی‌شده)؛ و بافر بزرگ در اعتبارسنج ← ۴۰۰', async () => {
  const r = await post(10, 1, undefined, { uploadError: Object.assign(new Error('x'), { code: 'LIMIT_FILE_SIZE' }) });
  assert.equal(r.status, 413);
  const r2 = await post(10, 1, { buffer: Buffer.concat([makePng(), Buffer.alloc(5 * 1024 * 1024)]), mimetype: 'image/png' });
  assert.equal(r2.status, 400); assert.equal(r2.body.code, 'IMAGE_TOO_LARGE');
});
test('[handler] MIME غیرمجاز (فیلتر multer) و نبودن فایل', async () => {
  const r = await post(10, 1, undefined, { uploadError: Object.assign(new Error('m'), { code: 'COVER_BAD_MIME' }) });
  assert.equal(r.status, 400);
  const r2 = await post(10, 1, undefined);
  assert.equal(r2.status, 400);
});

// ---------- مجوزدهی ----------
test('[handler] بدون ورود ۴۰۱؛ خواننده ۴۰۳؛ نویسنده‌ی دیگر ۴۰۳؛ حتی ادمین نمی‌تواند به‌جای صاحب آپلود کند؛ اثر ناموجود ۴۰۴', async () => {
  assert.equal((await post(10, null, png())).status, 401);
  assert.equal((await post(10, 3, png())).status, 403);
  assert.equal((await post(10, 2, png())).status, 403);
  assert.equal((await post(10, 4, png())).status, 403);
  assert.equal((await post(999, 1, png())).status, 404);
  assert.equal((await mini.dispatch(itemsRouter, 'POST', '/abc/cover', { headers: as(1), file: png() })).status, 404);
  assert.equal(items[10].cover_image_path, null); assert.deepEqual(localFiles(), []);
});
test('[handler] حذف کاور: بدون ورود ۴۰۱، غریبه ۴۰۳ (و کاور سالم می‌ماند)، صاحب و ادمین مجاز', async () => {
  await post(10, 1, png());
  const stored = items[10].cover_image_path;
  assert.equal((await del(10, null)).status, 401);
  assert.equal((await del(10, 2)).status, 403);
  assert.equal((await del(10, 3)).status, 403);
  assert.equal(items[10].cover_image_path, stored); assert.equal(localFiles().length, 1);
  const r = await del(10, 4); // ادمین
  assert.equal(r.status, 200); assert.equal(r.body.item.hasCover, false);
  assert.deepEqual(localFiles(), []);
  await post(10, 1, png());
  assert.equal((await del(10, 1)).status, 200); // صاحب
});
test('[handler] حذف کاور برای اثر بدون کاور بی‌خطر است', async () => {
  const r = await del(10, 1);
  assert.equal(r.status, 200); assert.equal(r.body.item.hasCover, false);
});

// ---------- جایگزینی ----------
test('[handler] جایگزینی موفق: فایل جدید ذخیره، دیتابیس به‌روز، فایل قدیمی بعد از آن پاک می‌شود', async () => {
  await post(10, 1, png()); const first = items[10].cover_image_path;
  const r = await post(10, 1, { buffer: makeJpeg(), mimetype: 'image/jpeg' });
  assert.equal(r.status, 200);
  assert.notEqual(items[10].cover_image_path, first);
  assert.deepEqual(localFiles(), [items[10].cover_image_path]);
});
test('[handler] شکست دیتابیس بعد از آپلود: فایل جدید پاک می‌شود و کاور قبلی (فایل و رکورد) سالم می‌ماند', async () => {
  await post(10, 1, png()); const first = items[10].cover_image_path;
  flags.failCoverUpdate = true;
  const r = await quiet(() => post(10, 1, { buffer: makeJpeg(), mimetype: 'image/jpeg' }));
  assert.equal(r.status, 500); assert.equal(r.body.code, 'DB_UPDATE_FAILED');
  assert.equal(items[10].cover_image_path, first);
  assert.deepEqual(localFiles(), [first]);
});
test('[handler] شکست آپلود در Storage: کاور قبلی دست‌نخورده و فایلی یتیم نمی‌ماند', async () => {
  await post(10, 1, png()); const first = items[10].cover_image_path;
  const origPut = coverStorage.put; coverStorage.put = async () => { throw new Error('storage down'); };
  try {
    const r = await quiet(() => post(10, 1, { buffer: makeJpeg(), mimetype: 'image/jpeg' }));
    assert.equal(r.status, 502); assert.equal(items[10].cover_image_path, first); assert.deepEqual(localFiles(), [first]);
  } finally { coverStorage.put = origPut; }
});
test('[handler] درخواست هم‌زمان: دومی ۴۰۹ می‌گیرد، فایل خودش پاک می‌شود و کاور برنده بازنویسی نمی‌شود', async () => {
  flags.racing = true;
  const r = await quiet(() => post(10, 1, png()));
  assert.equal(r.status, 409); assert.equal(r.body.code, 'COVER_CONFLICT');
  assert.equal(items[10].cover_image_path, 'items/10/' + 'e'.repeat(32) + '.png'); // مقدار درخواست دیگر حفظ شد
  assert.deepEqual(localFiles(), []);
});
test('[handler] شکست حذف فایل قدیمی: جایگزینی موفق است و مسیر قدیمی برای پاکسازی در صف می‌ماند', async () => {
  await post(10, 1, png()); const first = items[10].cover_image_path;
  const origRemove = coverStorage.remove; coverStorage.remove = async () => false;
  try {
    const r = await quiet(() => post(10, 1, { buffer: makeJpeg(), mimetype: 'image/jpeg' }));
    assert.equal(r.status, 200);
    assert.deepEqual(queue, [{ storage_path: first, reason: 'replaced' }]);
  } finally { coverStorage.remove = origRemove; }
});
test('[handler] شکست حذف فایل بعد از «حذف کاور»: اثر بدون کاور کار می‌کند و مسیر در صف پاکسازی ثبت می‌شود', async () => {
  await post(10, 1, png()); const first = items[10].cover_image_path;
  const origRemove = coverStorage.remove; coverStorage.remove = async () => false;
  try {
    const r = await quiet(() => del(10, 1));
    assert.equal(r.status, 200); assert.equal(items[10].cover_image_path, null);
    assert.deepEqual(queue, [{ storage_path: first, reason: 'removed' }]);
  } finally { coverStorage.remove = origRemove; }
});
test('[handler] حذف اثر، کاور آن را هم پاک می‌کند', async () => {
  await post(10, 1, png());
  const r = await mini.dispatch(itemsRouter, 'DELETE', '/10', { headers: as(1) });
  assert.equal(r.status, 200); assert.deepEqual(localFiles(), []);
});

// ---------- پخش عمومی و سازگاری ----------
test('[handler] GET /covers/:id بدون ورود: نوع از مسیر واقعی، هدرهای امنیتی و کش', async () => {
  await post(10, 1, { buffer: makeWebp(), mimetype: 'image/webp' });
  const r = await mini.dispatch(mediaRouter, 'GET', '/covers/10?v=abc');
  assert.equal(r.status, 200);
  assert.equal(r.headers['Content-Type'], 'image/webp');
  assert.equal(r.headers['X-Content-Type-Options'], 'nosniff');
  assert.match(r.headers['Content-Security-Policy'], /sandbox/);
  assert.match(r.headers['Cache-Control'], /immutable/);
  assert.ok(Buffer.isBuffer(r.body));
});
test('[handler] اثر بدون کاور، اثر ناموجود، شناسه‌ی غیرعددی و فایل گم‌شده ← ۴۰۴ بدون خطا (سازگاری با آثار قدیمی)', async () => {
  assert.equal((await mini.dispatch(mediaRouter, 'GET', '/covers/10')).status, 404);
  assert.equal((await mini.dispatch(mediaRouter, 'GET', '/covers/999')).status, 404);
  assert.equal((await mini.dispatch(mediaRouter, 'GET', '/covers/abc')).status, 404);
  items[10].cover_image_path = 'items/10/' + 'a'.repeat(32) + '.png'; // در دیتابیس هست ولی فایل پاک شده
  assert.equal((await mini.dispatch(mediaRouter, 'GET', '/covers/10')).status, 404);
});
test('serializeItem: اثر بدون کاور hasCover=false و coverUrl=null دارد؛ مسیر Storage هرگز در خروجی نیست', () => {
  const s = require('../utils/serializeItem');
  const out = s({ id: 5, title: 't', rating: 0, price: 0, cover_image_path: null });
  assert.equal(out.hasCover, false); assert.equal(out.coverUrl, null);
  const withCover = s({ id: 5, title: 't', rating: 0, price: 0, cover_image_path: 'items/5/' + 'b'.repeat(32) + '.jpg' });
  assert.ok(!JSON.stringify(withCover).includes('items/5/'));
});

// ---------- لایه‌ی Storage ----------
test('coverStorage: مسیرهای نامعتبر/path traversal رد می‌شوند و هیچ عملیاتی انجام نمی‌شود', async () => {
  for (const bad of ['../x.png', 'items/1/../../x.png', 'items/1/short.png', 'items/a/' + 'a'.repeat(32) + '.png', 'items/1/' + 'a'.repeat(32) + '.svg', '/etc/passwd', 'items/1/' + 'A'.repeat(32) + '.png', 'items/1/' + 'a'.repeat(32) + '.png/../x']) {
    assert.equal(coverStorage.isValidPath(bad), false, bad);
  }
  assert.equal(await quiet(() => coverStorage.remove('../../etc/passwd')), false);
  await assert.rejects(() => coverStorage.put('../x.png', Buffer.from('x'), 'image/png'));
  assert.equal(coverStorage.isValidPath('items/7/' + 'a'.repeat(32) + '.png', 8), false); // شناسه‌ی اثر باید با مسیر بخواند
});
test('coverStorage (Supabase ساختگی): آپلود بدون upsert در bucket جدا، هدر service-role فقط به Supabase، حذف ۴۰۴ بی‌خطر', async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.co/'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  const realFetch = global.fetch; const calls = [];
  global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: opts.method !== 'DELETE', status: opts.method === 'DELETE' ? 404 : 200, text: async () => '' }; };
  try {
    const p = 'items/10/' + 'c'.repeat(32) + '.png';
    await coverStorage.put(p, makePng(), 'image/png');
    assert.equal(calls[0].url, `https://proj.supabase.co/storage/v1/object/publication-covers/${p}`);
    assert.equal(calls[0].opts.headers['x-upsert'], 'false');
    assert.equal(await coverStorage.remove(p), true);
    assert.equal(calls[1].opts.method, 'DELETE');
    process.env.SUPABASE_COVERS_BUCKET = 'my-covers';
    await coverStorage.put(p, makePng(), 'image/png');
    assert.match(calls[2].url, /\/object\/my-covers\//);
  } finally { global.fetch = realFetch; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.SUPABASE_COVERS_BUCKET; }
});
test('خروجی لاگ/پاسخ شامل کلید service-role نیست', async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'SECRET-KEY-VALUE';
  const realFetch = global.fetch; global.fetch = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  const logs = []; const e = [console.error, console.warn]; console.error = console.warn = (...a) => logs.push(a.join(' '));
  try {
    const r = await post(10, 1, png());
    assert.equal(r.status, 502);
    assert.ok(!JSON.stringify(r.body).includes('SECRET-KEY-VALUE')); assert.ok(!logs.join('\n').includes('SECRET-KEY-VALUE'));
  } finally { [console.error, console.warn] = e; global.fetch = realFetch; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY; }
});

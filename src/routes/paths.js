// تمام مسیرهای سایت در یک جا. نام مسیرها انگلیسی و بدون کاراکتر خاص‌اند تا لینک مستقیم و رفرش درست کار کند.
export const PATHS = {
  home: '/',
  about: '/about',
  library: '/library',                        // → /library/books
  libraryCategory: (c) => `/library/${c}`,    // books | articles
  search: (q) => `/search?q=${encodeURIComponent(q)}`,
  publication: (id) => `/publications/${id}`,
  author: (id) => `/authors/${id}`,
  login: '/login',
  register: '/register',
  profile: '/profile',
  myOrders: '/my-orders',
  order: (id) => `/orders/${id}`,             // پیگیری سفارش
  pricing: '/pricing',
  track: '/track',                              // پیگیری عمومی سفارش
  trackCode: (code) => `/track/${encodeURIComponent(code)}`,
  adminOrders: '/admin/orders',
  adminOrder: (id) => `/admin/orders/${id}`,
  adminPricing: '/admin/pricing',               // فاز ۴: مدیریت انواع سفارش و قیمت‌ها
  admin: '/admin',
  dashboard: '/dashboard',
  publicationList: '/dashboard/publications',
  publicationNew: '/dashboard/publications/new',
  publicationEdit: (id) => `/dashboard/publications/${id}/edit`,
};

export const isAuthorRole = (user) => !!user && (user.role === 'author' || user.role === 'admin');
export const isAdminRole = (user) => !!user && user.role === 'admin';

// فقط مسیرهای داخلی سایت به‌عنوان مقصد بعد از ورود پذیرفته می‌شوند (جلوگیری از open-redirect)
export function safeInternalPath(p) {
  return typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : '/';
}

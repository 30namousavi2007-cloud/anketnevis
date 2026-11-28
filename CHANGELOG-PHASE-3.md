# CHANGELOG – Phase 3: Order tracking and order management

> **Verification status (read first).** This sandbox has no network, so dependencies could not be installed.
> - **Executed:** `node --check` on all new/changed backend files; plain-Node checks of the pure logic
>   (tracking-code generation/uniqueness/normalization/collision retry, status transition rules, postal-number normalization – all passed);
>   `npm run test:unit` (5/5 postal code).
> - **NOT executed:** backend `npm test` (including the new `test/order-tracking.test.js` and the 77 older tests – the new code touches
>   `payments.js`, `orders.js`, `server.js`, so a regression there is possible), frontend `npm test`, `npm run build`.
> - Backend tests use an in-memory fake pool: they are **not** real Supabase/PostgreSQL tests. The SQL and migration 002 have never run on a real database.
> - No real payment or mobile-browser test was done.

## Design
Three independent states: payment = existing `orders.status` (pending/paid/failed), fulfillment (pending → preparing → ready → completed, or cancelled),
shipping (not_applicable / awaiting / shipped / delivered / delivery_failed). Paid ≠ shipped ≠ delivered.
Transitions are validated in `backend/utils/orderStatus.js` (unpaid orders can only be cancelled; digital orders have no shipping; a print order cannot be "completed" before it is shipped).

## Backend
- `db/migrations/002_order_tracking.sql` (+ same block appended to `schema.sql`) – see DATABASE-MIGRATIONS-GUIDE.md.
- `utils/trackingCode.js` – `AN-` + 10 chars from a 31-char alphabet via `crypto.randomInt`; DB-unique index; collision (23505) retried with a new code; input normalization (Persian digits, case, spaces).
- `routes/tracking.js` – **public** `GET /api/tracking/:code`, rate-limited (30 requests / 10 min / IP). Returns only: order type, payment/fulfillment/shipping status, created date, shipped date, postal tracking number. Never address, phone, email, name, title, payment ref, notes. Bad format → 400, unknown → 404.
- `routes/myOrders.js` – `GET /api/my-orders`, `GET /api/my-orders/:id`: always filtered by `buyer_id` from the session; other users' ids → 404; no admin notes; legacy orders get a code lazily.
- `routes/adminOrders.js` (admin only, enforced server-side) – `GET /api/admin/orders` (search `q`, filters `payment|fulfillment|shipping`, paging), `GET /api/admin/orders/:id` (full detail + history), `POST /api/admin/orders/:id` (fulfillment/shipping status, manual postal tracking number, ship date, internal notes). Runs in a DB transaction with `FOR UPDATE`; every change is written to `order_status_history` with the admin id (note text itself is not copied to history). `POST` is used instead of `PATCH` because the existing CORS config does not allow PATCH.
- `payments.js` – after order insert a tracking code is generated; after verified payment the initial shipping/fulfillment status is set. Both steps are best-effort (errors only logged) so checkout/payment still work if migration 002 has not been run yet. Zarinpal logic unchanged.
- `orders.js` – the old author "shipped" button now also syncs `shipping_status`/`shipped_at` (best effort).
- `db/tx.js` – small transaction helper. `server.js` – mounts + rate limit.

## Frontend
New routes (Phase 2 route table extended): `/track`, `/track/:code` (public), `/my-orders`, `/orders/:id` (rewritten to use the ownership-checked API), `/admin/orders`, `/admin/orders/:id` (admin).
Pages: `PublicTrackingPage`, `MyOrdersPage`, `OrderTrackingPage` (details), `AdminOrdersPage`; `components/OrderTimeline`, `lib/orderStatus.js`. "پیگیری سفارش" added to the site menu; "مدیریت سفارش‌ها" button added to the admin panel. Persian RTL, existing styling.

## Postal shipping
No Iran Post integration exists. The admin types the postal tracking number; it is shown to customers and clearly distinguished from the Anketnevis code. **No link to the official postal tracker is included**, because its URL could not be verified in this environment; the page tells users to use the official Iran Post tracking service.

## Files
Added: `backend/db/migrations/002_order_tracking.sql`, `backend/db/tx.js`, `backend/utils/{trackingCode,orderStatus}.js`, `backend/routes/{tracking,myOrders,adminOrders}.js`, `backend/test/order-tracking.test.js`, `src/lib/orderStatus.js`, `src/components/OrderTimeline.jsx`, `src/pages/{PublicTrackingPage,MyOrdersPage,AdminOrdersPage}.jsx`, `src/test/orders.test.jsx`, `DATABASE-MIGRATIONS-GUIDE.md`, this file.
Modified: `backend/server.js`, `backend/db/schema.sql`, `backend/routes/{payments,orders}.js`, `src/App.jsx`, `src/routes/paths.js`, `src/components/SiteNav.jsx`, `src/pages/OrderTrackingPage.jsx`, `src/test/mockApi.js`. Nothing deleted (`renderMyOrdersPage` in App.jsx is now unused but kept).

## Limitations / to verify
- Run migration 002, then `cd backend && npm ci && npm test`, `npm ci && npm test && npm run build`.
- Tracking code is in the URL of `/track/:code` (it grants only the minimal public view).
- Rate limiter is in-memory (per server instance), as the existing ones.
- No customer notification e-mails on status change.
- Shipping date backfill for old orders is approximated by the payment date.

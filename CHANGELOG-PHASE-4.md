# CHANGELOG — Phase 4: Order Types & Pricing Management

Built on top of the completed Phase 3 project. Nothing was deployed, no production Supabase was touched, no migration was executed against any database.

## 0. Inspection findings (done before coding)
- Currency: **Toman**, INTEGER everywhere (`items.price`, `items.print_price`, `orders.amount`). Only `utils/zarinpal.js` multiplies by 10 (Rial). Kept as is.
- Existing order types: `digital` and `print` (`orders.kind` CHECK). No others exist, so none were invented.
- Prices were **per item**, set by the author (`items.price` = digital, `0` = free; `items.print_price`, `NULL` = no print edition). There was **no pricing table**. Hard-coded limits lived in `routes/items.js` (print min 1,000; max 100,000,000).
- The existing pricing page (`src/pages/PricingPage.jsx`, route `/pricing`, nav link) was a static explainer plus a list of item prices. It was **extended, not duplicated**.
- Checkout read the price from the DB (good) but had no transaction, no stored price breakdown and no admin control. Zarinpal verify already used the stored `orders.amount`.
- Admin auth: `requireAuth` + `requireAdmin` (role from DB). CORS allows GET/POST/PUT/DELETE only (so PUT is used, not PATCH).

## 1. Business model implemented
Base price stays the author's item price. Admins now manage, per order type:
1. **Active/inactive** status of `digital` and `print` (cannot create new types; `requires_shipping` is locked: print needs a postal code, digital does not).
2. **`flat_fee`** rule: fixed Toman amount added to every order of that type (e.g. shipping). None is seeded → amounts unchanged until an admin adds one.
3. **`price_limits`** rule: min/max an author may set (seeded = the old hard-coded limits).
At most one *active* rule per (order type, rule type) → the applied rule is never ambiguous. Rules are deactivated, not deleted.
Total = item price + active flat fee. The breakdown is stored on the order and never recalculated.

## 2. Features
- Admin page `/admin/pricing` (RTL, responsive, existing design): order-type cards (current item-price range, active fee, current customer total, limits, rename, activate/deactivate with confirmation), rule list (edit, activate/deactivate), add-rule form with client-side validation, "preview price for item" tool showing which rule applies.
- Public `GET /api/pricing` and `GET /api/pricing/quote`; customer sees a price breakdown (item price, fee lines, payable total) on the publication page before paying.
- Inactive order types: buy button hidden with a notice in the UI, rejected server-side (409 `ORDER_TYPE_INACTIVE`).
- Price-change protection: frontend sends `expectedAmount` for **comparison only**; mismatch → 409 `PRICE_CHANGED`, nothing is created, UI refreshes the quote.
- Admin order detail shows the pricing snapshot of the order (which rule/amount applied at purchase).
- Author price limits now come from the active `price_limits` rules (fail-closed on database errors; see the final review changelog).

## 3. Files created
- `backend/db/migrations/003_order_types_pricing.sql`
- `backend/utils/pricing.js`, `backend/utils/checkout.js`
- `backend/routes/pricing.js`, `backend/routes/adminPricing.js`
- `backend/test/pricing.test.js`, `backend/test/pricing-routes.test.js`
- `backend/test/helpers/fakePricingDb.js`, `backend/test/helpers/miniExpress.js`
- `src/pages/AdminPricingPage.jsx`, `src/components/PriceBreakdown.jsx` (also exports `useOrderQuotes`), `src/lib/pricing.js`
- `src/lib/pricing.test.js`, `src/test/pricing.test.jsx`
- `CHANGELOG-PHASE-4.md`

## 4. Files modified
- `backend/routes/payments.js` (checkout delegates to `utils/checkout.js`; callback refuses to verify an order whose breakdown does not sum to `amount`)
- `backend/utils/zarinpal.js` (`requestPayment` rejects non-integer / non-positive amounts; `Number.isSafeInteger` in verify)
- `backend/routes/items.js` (price limits from rules via `getPriceLimits`/`parseItemPrices`; old constants only when migration 003 is absent; database errors → 503, see CHANGELOG-PHASE-4-FINAL-REVIEW.md)
- `backend/routes/adminOrders.js` (serializer adds `baseAmount`, `feeAmount`, `pricing`)
- `backend/server.js` (mount routes, rate limit for `/api/pricing`)
- `backend/db/schema.sql`, `backend/db/supabase-rls.sql`, `backend/README.md`
- `src/App.jsx`, `src/pages/PricingPage.jsx`, `src/pages/AdminOrdersPage.jsx`, `src/lib/api.js` (error now carries `data`), `src/routes/paths.js`, `package.json` (`test:unit` script)
- `backend/test/postal-code.test.js`, `order-tracking.test.js`, `integration.test.js` (their fake DBs now answer the new pricing queries; postal test asserts the 13-parameter insert and `amount = base + fee`)
- `src/test/mockApi.js` (opt-in pricing endpoints; default behaviour unchanged)
- `DATABASE-MIGRATIONS-GUIDE.md`

## 5. Database changes (migration 003 — see guide for exact steps)
`order_types`, `pricing_rules` (+ partial unique index, CHECK constraints, seeds), `orders.base_amount/fee_amount/pricing_snapshot` (+ backfill `base_amount = amount`, two CHECKs), RLS enabled on both new tables with no policies.

## 6. API changes
| Method | Path | Access |
|---|---|---|
| GET | `/api/pricing` | public |
| GET | `/api/pricing/quote?itemId&kind` | public |
| GET | `/api/admin/pricing` | admin |
| PUT | `/api/admin/pricing/order-types/:code` | admin |
| POST | `/api/admin/pricing/rules` | admin |
| PUT | `/api/admin/pricing/rules/:id` | admin |
| POST | `/api/admin/pricing/rules/:id/activate`, `/deactivate` | admin |
| GET | `/api/admin/pricing/preview` | admin |
| POST | `/api/payments/checkout` | existing; new optional `expectedAmount`; new error codes `PRICE_CHANGED`, `ORDER_TYPE_INACTIVE`, `ORDER_TYPE_MISSING` … |

## 7. Security considerations
- Admin routes: `requireAuth` + `requireAdmin` on the whole router, server-side (tested: 401 anonymous, 403 reader/author/blocked admin, data unchanged).
- The price is never taken from the request. Extra body fields (`amount`, `price`, …) are ignored; `expectedAmount` is only compared.
- Integer-only validation (rejects negative, zero, fractional, scientific notation, NaN/Infinity, > caps) in the API, in the UI, and as DB CHECKs. Totals capped at 110,000,000 Toman (≪ INTEGER max and safe ×10).
- Race safety: item, order type and fee rule are read with `FOR SHARE` and the order is inserted in the **same transaction**; concurrent admin/author edits wait. Gateway call happens after COMMIT. Two simultaneous activations are stopped by the partial unique index (409).
- Fail closed: missing order-type row, ambiguous or invalid rules, invalid item price → no order, 4xx/503. Only a completely absent migration (tables don't exist) uses the legacy path.
- SQL: all values parameterised; dynamic `SET` columns come from fixed whitelists.
- Historical orders keep amount + snapshot; no recalculation anywhere. Zarinpal request/verify use the stored amount.
- RLS on new tables (no policies). `requiresShipping` cannot be modified, so postal-code rules from Phase 1 are untouched.

## 8. Tests — what was ACTUALLY executed here
Environment: Node 22.23.5. `npm ci` / `npm install` **failed** (`ENOTFOUND registry.npmjs.org`; no npm cache), so `express`, `pg`, `jsonwebtoken`, `bcryptjs`, `nodemailer`, `vite`, `vitest`, `jsdom`, `@testing-library/*`, `react-router-dom` were **not installed**. No PostgreSQL was available.

| Suite | Kind | Result |
|---|---|---|
| `backend/test/pricing.test.js` | unit + mock-DB (in-memory fake, not real Postgres), zarinpal with stubbed `fetch` | **31/31 passed** (updated in the final review) |
| `backend/test/pricing-items-failsafe.test.js` | handler tests of real `items.js` POST/PUT (added in the final review) | **6/6 passed** |
| `backend/test/pricing-routes.test.js` | handler tests with a stand-in for Express and a mock DB; real `requireAuth/requireAdmin`, stubbed `jsonwebtoken` | **14/14 passed** |
| `src/lib/postalCode.test.js` + `src/lib/pricing.test.js` (`npm run test:unit`) | unit (`node --test`) | **10/10 passed** |
| esbuild bundle of `src/main.jsx` + syntax parse of all test files | compile/import-resolution check only | OK |
| `node --check` on every backend file | syntax | OK |

Covered: pricing retrieval, create/update/activate/deactivate rules, unauthorized rejection, per-type price calculation, invalid price rejection, frontend price-manipulation, historical price preservation, Zarinpal amount (Toman×10, invalid amounts never reach the gateway), digital/print compatibility, postal-code rules, legacy (pre-migration) behaviour, rollback on failure, `FOR SHARE` usage.

**NOT executed (could not install dependencies) — written but unverified:**
- Frontend vitest suites: new `src/test/pricing.test.jsx` and all existing ones (`routing`, `navigation`, `orders`, `postalForm`). `vite build` was also **not run**; only the esbuild bundle check above.
- Existing backend suites: `integration`, `postal-code`, `order-tracking`, `payment-atomicity`, `unit`, `hardening`, `mailer`, `storage` all fail to start here with `Cannot find module 'express'|'jsonwebtoken'|'bcryptjs'|'nodemailer'`. I edited three of them (fake DBs) by reading the code; they need a real run.
- Nothing was run against a real PostgreSQL/Supabase, including migration 003 itself (SQL reviewed by hand only).
- No real HTTP/Express integration test for the new routes; the handler tests above substitute for it.

**Run before deploying:** `cd backend && npm ci && npm test`; `npm ci && npm test && npm run build` at the project root.

## 9. Known limitations
- Item prices outside newly tightened `price_limits` are not blocked at checkout (limits apply when authors save an item); the item stays purchasable.
- Only `flat_fee` and `price_limits` rules; no percentage, discount, per-item or time-windowed rules (no evidence for them in the current business model).
- Rules cannot be deleted (deactivate instead). No separate audit-log table for pricing changes (only `created_by/updated_by/updated_at`).
- Customer-facing order history/tracking pages still show the total only; the breakdown is shown at checkout and in admin order detail.
- Admin screen does not list items individually outside the preview tool.
- `rlsCheck.js` still probes only `order_status_history`.
- If the backend role cannot bypass RLS, checkout fails closed (503) rather than charging.

## 10. Manual steps before deployment
1. Install dependencies and run all test suites + `npm run build` (see §8).
2. Backup, then run migration 003 on **staging**, run the verification queries in `DATABASE-MIGRATIONS-GUIDE.md`, then production (owner action).
3. Confirm the backend DB role bypasses RLS (same requirement as migration 002).
4. Open `/admin/pricing` as admin; decide whether to create a shipping `flat_fee` (none exists by default).
5. Manually test: digital purchase, print purchase with postal code, inactive-type behaviour, and a sandbox Zarinpal payment.

# CHANGELOG — Phase 4 Final Review Fix

Scope: one fail-open behaviour in `getPriceLimits(db)`. No redesign, no Phase 5, no change to the business model, Toman/Rial conversion, order creation or payment logic. No migration was executed, nothing deployed, production Supabase untouched.

## 1. Original issue
`backend/utils/pricing.js → getPriceLimits(db)` wrapped everything in `try/catch` and, on **any** error, logged a warning and returned the hard-coded defaults. If the pricing tables existed but the read failed (permissions, outage), an author could save an item priced against the old defaults (e.g. 1 Toman) instead of the administrator's configured limits (e.g. minimum 5,000). Also, an active rule with invalid values was silently ignored in favour of defaults.

## 2. The fix
`getPriceLimits` now behaves as follows:
| Situation | Result |
|---|---|
| `to_regclass('public.pricing_rules')` succeeds and is `null` (migration 003 not applied) | legacy defaults (unchanged, documented) |
| Table exists, read succeeds | active `price_limits` rules; a type with no active rule (admin deactivated it on purpose) uses defaults |
| Any database error, **including the existence check itself** (so absence cannot be confirmed) | throws `PricingError` 503 `PRICE_LIMITS_UNAVAILABLE` |
| Active rule invalid (min < 1, min > max, above cap, null/fractional, unknown type) or two active rules of one type | throws `PricingError` 503 `INVALID_PRICE_LIMITS` |

Error safety: the thrown message is a fixed Persian text ("محدوده‌ی قیمت‌ها اکنون قابل بررسی نیست…"). The original database error message/SQL/connection string is never returned **or logged**; only the error code (e.g. `کد 57P03`) is logged.

Callers checked:
- `routes/items.js` POST and PUT: price parsing happens **before** any INSERT/UPDATE and inside `try/catch`; previously the error would have been a generic 500. Both now return the `PricingError` status/code/message (503). Nothing is written.
- `routes/pricing.js` (public `GET /api/pricing`): now returns the same safe 503 instead of 500.
- `routes/adminPricing.js` (GET and preview): already used `sendError`, which maps `PricingError` to its status.

Files changed: `backend/utils/pricing.js`, `backend/routes/items.js`, `backend/routes/pricing.js`; tests: `backend/test/pricing.test.js`, new `backend/test/pricing-items-failsafe.test.js`, `backend/test/helpers/miniExpress.js` (adds a `multer` stand-in so `items.js` can load); docs: `CHANGELOG-PHASE-4.md`, `DATABASE-MIGRATIONS-GUIDE.md`.

## 3. Tests executed (actual results, Node 22)
| Command | Result |
|---|---|
| `node --test test/pricing.test.js test/pricing-routes.test.js test/pricing-items-failsafe.test.js` (in `backend/`) | **51 / 51 passed** (31 + 14 + 6) |
| `node --test src/lib/postalCode.test.js src/lib/pricing.test.js` (project root) | **10 / 10 passed** |
| `node --check` on all backend source and test files | OK |

`pricing.test.js` changes: kept the "tables absent → legacy defaults" test; replaced the old "DB error → defaults" assertion with a rejection expectation; added: failure of the existence check, failure while reading active rules after the table is confirmed (also asserts no secret/SQL in the message or logs), invalid/ambiguous configured rules, and a bypass test (price 1 with minimum 5,000 is never accepted when the read fails). `pricing-items-failsafe.test.js` drives the real `items.js` POST/PUT handlers: healthy DB rejects price 1 and accepts 5,000; both failure modes give 503 with no INSERT/UPDATE and no leaked details; migration-absent still accepts (legacy); public `/api/pricing` gives a safe 503.

Mutation check: temporarily restoring the old fail-open `catch` made **6 of these tests fail**; with the fix restored all pass. (File restored; the delivered code is the fixed version.)

Type of tests: unit and mock-database/handler tests using an in-memory fake and stand-ins for Express, `multer` and `jsonwebtoken`. Not real Express, not real PostgreSQL/Supabase.

## 4. Tests that could NOT be executed, and why
`npm ci`/`npm install` cannot reach `registry.npmjs.org` (ENOTFOUND) and there is no npm cache, so `express`, `pg`, `jsonwebtoken`, `bcryptjs`, `nodemailer`, `vite`, `vitest`, `jsdom`, `@testing-library/*`, `react-router-dom` are absent. Therefore **not run**:
- All frontend vitest suites (including `src/test/pricing.test.jsx`) and `vite build` (the final-review change touches no frontend code).
- Existing backend suites `integration`, `postal-code`, `order-tracking`, `payment-atomicity`, `unit`, `hardening`, `mailer`, `storage` (fail at startup with `Cannot find module …`). `integration`, `postal-code` and `order-tracking` use fake databases that answer the pricing queries, so the item routes they exercise should keep working, but this is by reading, not by running.
- Anything against a real PostgreSQL/Supabase, including migration 003.

**Phase 4 is therefore not fully verified.** Before approval run `cd backend && npm ci && npm test`, then `npm ci && npm test && npm run build` at the root, and test migration 003 on staging.

## 5. Remaining limitations
- Unchanged from `CHANGELOG-PHASE-4.md` §9 (limits not enforced at checkout for existing items, only fixed-fee/limit rules, etc.).
- An admin who deliberately deactivates a `price_limits` rule gets the built-in defaults for that type (intended and shown in the admin UI; not a failure case).
- While the pricing tables are unreadable, authors cannot publish/edit items and the public pricing page returns 503; checkout was already fail-closed.

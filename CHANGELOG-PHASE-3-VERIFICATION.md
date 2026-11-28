# CHANGELOG – Phase 3 verification and repair

Scope: only the four repairs below. No Phase 4 (pricing) or Phase 5 (cover uploads) work, no Render changes, no database connection, no migration executed.

## Changes
1. **RLS** – `backend/db/supabase-rls.sql` now ends with `ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;` and creates **no policies**. The backend's privileged `postgres` connection bypasses RLS, so it keeps working. Documented in `DATABASE-MIGRATIONS-GUIDE.md` (new section, with verification queries).
2. **Shipment date consistency** (`backend/routes/adminOrders.js`, `backend/utils/orderStatus.js`, new `checkShippedAtChange`):
   - A shipment date is rejected unless the order is paid **and** the final shipping status is `shipped`, `delivered` or `delivery_failed`.
   - Evaluated against the final status when `shippingStatus` and `shippedAt` are sent together.
   - Clearing the date is rejected while the final status is `shipped`/`delivered`.
   - Moving back to `awaiting` clears the old shipment date (recorded in history).
   - Automatic date on `awaiting → shipped` is unchanged; an unchanged date no longer writes a history row. `shipped_at` is now set once per request.
3. **Combined status updates** – `checkFulfillmentChange(order, next, finalShipping)` and `checkShippingChange(order, next, finalFulfillment)` take the proposed final state (defaults = current state, so old call sites behave as before). Examples: `completed` + `shipped` in one request is now accepted; `cancelled` + `shipped` is rejected; non-string status values give 400. All previously valid transitions are unchanged.
4. **Admin orders pagination** (`src/pages/AdminOrdersPage.jsx` only, plus test mock): 20 per page via `limit`/`offset`, Previous/Next, "page X of Y", total count and visible range, filters and the applied search preserved across pages, filter/search change resets to page 1, stale responses ignored, stacked full-width buttons on mobile.

## Tests added (written, see status below)
- `backend/test/order-tracking.test.js`: shipment-date rules, combined updates, status helper functions, RLS file check.
- `src/test/orders.test.jsx`: pagination (page info, offsets, filter/search preservation, disabled buttons).
- `src/test/mockApi.js`: admin orders mock now honours `limit`, `offset`, `payment`, `q`.
- All backend route tests use an **in-memory mocked database**, not PostgreSQL. No real PostgreSQL integration test exists or was run.

## Verification status (honest)
The sandbox used for this repair has no network access (`registry.npmjs.org` → `ENOTFOUND`) and no npm cache.

| Command | Result |
|---|---|
| `npm ci` (root, backend) | **Not completed** – registry unreachable |
| `npm test`, `npm run test:unit`, `npm run build` (root) | **Not run** |
| `cd backend && npm test` | **Not run successfully** – dependencies missing (fails with `Cannot find module 'express'`) |
| `npm audit` | **Not run** |

What *was* executed: `node --check` on `adminOrders.js`, `orderStatus.js` and the edited backend test (all OK), and a direct Node script calling the dependency-free functions in `orderStatus.js` (9/9 expected outcomes). The new backend route tests, the pagination tests and the JSX were **not** executed. Please run all commands locally before merging.

## Security / Multer
Not changed. The lockfile pins `multer@1.4.5-lts.2`. The audit could not be run, so no upgrade was chosen or applied, and `npm audit fix --force` was not used. Recommended follow-up on a networked machine: `cd backend && npm audit`, then if needed a targeted upgrade to Multer 2.x (`npm install multer@^2 --save`), regenerate the lockfile, and re-test PDF/audio uploads, the storage tests and file-access checks.

## Not done
No Render settings touched, no deploy, no production Supabase connection, no migration executed.

# CHANGELOG – Phase 3 final security and verification repair

# UPDATE – Partial-migration safety fix (latest round)

New ZIP: `anketnevis-phase3-final-history-atomic-v2.zip` (previous ZIPs not overwritten). Scope: only `markOrderPaid()` ordering and its test. No deployment, no production DB, no migration run.

**Defect:** when the Phase 3 columns existed but the table `order_status_history` did not, `markOrderPaid()` updated `shipping_status` / `fulfillment_status` *before* checking for the table, so state changed with no history row.

**Fix (`backend/routes/payments.js`):** after the guarded paid UPDATE, the function (1) detects the Phase 3 columns – absent: previous backward-compatible behaviour (payment only, log, `historyRecorded: false`); (2) present: checks `to_regclass('public.order_status_history')` **before** any state change; table missing → keeps the payment transition, does **not** update shipping/fulfillment, inserts no history, logs a clear warning and returns `historyRecorded: false`; (3) table present → updates the initial state, inserts all history rows, commits atomically (unchanged).

**Tests (`backend/test/payment-atomicity.test.js`):** the test that accepted the old behaviour now covers print **and** digital orders and asserts: payment `paid`, shipping and fulfillment unchanged, no history rows, no state-UPDATE/history-INSERT statement issued, COMMIT reached, warning logged, `historyRecorded === false`. Total now 22 tests; all earlier tests (incl. concurrency, already-paid untouched, rollbacks, failed→paid) unchanged.

**Corrections to statements below:** the line in section B "columns exist but table missing → state is updated" and the same row in the previous test report are superseded by this behaviour (state is **not** updated).

Nothing else changed; no other file touched except the two docs.

---
# Previous round (unchanged below, except the correction above)

# UPDATE – Order history and payment atomicity repair (latest round)

Scope: narrow repair on top of `anketnevis-phase3-final.zip`. No architecture redesign, no Phase 4/5, no deployment, no production Supabase connection, no migration executed. The previous ZIP was not overwritten; this is a new ZIP (`anketnevis-phase3-final-history-atomic.zip`).

> **Verification status:** the project's own suites (`npm test` root/backend, `npm run build`) could **not** be run – no network, so `npm ci` fails. The new test file was executed only against a throw-away *express/jsonwebtoken stub* (not shipped). No real PostgreSQL/Supabase test exists or was run. Details: `PHASE-3-FINAL-TEST-REPORT.md`. **Phase 3 is not claimed to be fully verified.**

## A. What changed (files)
| File | Change |
|---|---|
| `backend/routes/payments.js` | Paid transition rewritten as one transaction (`markOrderPaid`, exported for tests); history rows written in the same transaction; email only after COMMIT and only for the request that performed the transition |
| `backend/test/payment-atomicity.test.js` | **New.** 21 tests, labelled `[MOCK-DB]` (in-memory mock with simulated BEGIN/COMMIT/ROLLBACK undo log and per-row `FOR UPDATE` locks) |
| `backend/test/integration.test.js` | Mock updated for the new SQL + `connect()`; 5 new `[MOCK-DB]` history tests (HTTP level); `newOrder` now has Phase 3 columns by default |
| `backend/test/order-tracking.test.js` | Mock updated for the new SQL; checkout/callback test now asserts history + admin view + no private data; 2 new tests |
| `src/pages/AdminOrdersPage.jsx` | Tiny UI addition: label «وضعیت پرداخت» for the new `payment_status` history field (otherwise the raw field name would show). Not executed/tested (frontend deps unavailable). |
| `DATABASE-MIGRATIONS-GUIDE.md` | Legacy `failed → paid` recovery documented as an owner-approval policy decision |
| `CHANGELOG-PHASE-3-FINAL.md`, `PHASE-3-FINAL-TEST-REPORT.md` | This documentation |

No other file was touched (no migration/schema change, `db/tx.js` reused as is).

## B. Behaviour after a verified Zarinpal payment
`GET /api/payments/callback` is unchanged up to verification (authority validation, always verify with Zarinpal, stored order amount, network failure / inconclusive / not-confirmed → order untouched, browser `Status` ignored). After a **confirmed** verification, a single transaction (`withTransaction`) does:
1. `SELECT * FROM orders WHERE id = $1 FOR UPDATE` – concurrent callbacks queue on the row lock. A request that finds `paid` returns `already_paid` and writes nothing.
2. Guarded `UPDATE … SET status='paid', ref_id, paid_at WHERE status IN ('pending','failed')` (kept as a second defence).
3. Initial state (only if migration 002 columns exist): print → `shipping_status` `not_applicable → awaiting`; digital → `fulfillment_status` `pending → completed`. A value is changed **only from its initial default**: if an admin already changed it (e.g. cancelled a legacy failed order) it is not overwritten (the old code overwrote unconditionally).
4. History rows in the same transaction: `payment_status` (`pending→paid`, or `failed→paid` for legacy recovery), plus `shipping_status` / `fulfillment_status` when they changed.
5. COMMIT → then, only if this request got `outcome: 'paid'` and the order is a print order, the notification email is started (not awaited by the redirect). Any error before COMMIT → ROLLBACK of payment + state + history, the user is redirected with `payment=error`, nothing is emailed, and a refresh re-verifies and retries safely.

### System actor
`order_status_history.changed_by` is `NULL` for these rows: it is the existing nullable FK to `users`, so no user id is invented and no foreign key can be violated. **Limitation:** the FK is `ON DELETE SET NULL`, so `NULL` is also what a deleted user's old rows show; the UI therefore does not label `NULL` as «system». If the owner wants an explicit actor marker, a small additive migration (e.g. `actor_type`) would be needed – deliberately not done (no schema change in this round).

### Privacy of history
Only field names and status values are stored (`payment_status`, `shipping_status`, `fulfillment_status`). `authority`, `ref_id`, e-mail, name, address, phone and postal code are never written (asserted by tests). Existing history rows are never modified.

### Without migration 002
Detected from the locked row (`shipping_status`/`fulfillment_status` columns absent) – a failing statement cannot be caught inside a PostgreSQL transaction, so no try/catch-and-continue is used. Payment is still marked paid, **no** shipping/fulfillment/history statement is issued, a log line says history was not written, and `markOrderPaid` returns `historyRecorded: false` (never claims history was written). If the columns exist but the table `order_status_history` does not (checked with `to_regclass`), **superseded in v2:** only payment is recorded; shipping/fulfillment are left unchanged and `historyRecorded: false`.

## C. Concurrency / idempotency
- Row lock + status re-check ⇒ exactly one transaction performs the paid transition and writes history; repeated or simultaneous callbacks write nothing more and send no second e-mail.
- Already-paid orders return early (no verify, no writes) exactly as before; existing paid orders are never modified.
- **Not proven on a real database.** The mock simulates the lock; real PostgreSQL behaviour (including `FOR UPDATE` through the Supabase pooler in transaction mode) must be checked on a test database.

## D. Legacy failed-order recovery – POLICY DECISION REQUIRING OWNER APPROVAL
Kept (not silently removed): a `failed` order that still has an `authority` is re-verified and becomes `paid` **only if Zarinpal independently confirms** payment for the stored amount; the history shows `payment_status: failed → paid`. It exists because an older version marked orders `failed` on a browser `Status=NOK`. **Before production rollout the owner must approve** this rule (money confirmed by the gateway wins) or ask for its removal; review candidate orders with the read-only query in `DATABASE-MIGRATIONS-GUIDE.md`. Orders that are already `paid` are never changed.

## E. Regression areas
Not modified: postal-code validation (Phase 1), navigation (Phase 2), tracking routes, admin pagination, RLS files, signed file links / private file access, legacy author shipping route, authentication/authorization, `utils/zarinpal.js`. Their existing tests were not run here (see test report) – "preserved" means "not edited", not "re-verified".

---
# Previous round (unchanged below)

Scope: only the items below. No Phase 4 / Phase 5 work, no deployment, no production Supabase connection, no migration executed, no environment variable of any real deployment touched. The earlier deliverables (`anketnevis-phase3.zip` upload, `anketnevis-phase3-verified.zip`) were not overwritten; this is a new ZIP.

> **Verification status: the full test suites could NOT be executed in this environment** (no network → `npm ci` cannot download dependencies; no PostgreSQL/Supabase). See `PHASE-3-FINAL-TEST-REPORT.md` for exactly what was and was not run.

## 1. Shipment date validation (fix)
- `backend/utils/orderStatus.js` – `checkShippedAtChange`: clearing `shipped_at` is now rejected for **`shipped`, `delivered` and `delivery_failed`** (it previously let `delivery_failed` through). Clearing is still allowed for `awaiting`/`not_applicable`. Recording a date still requires a paid order and a final status of `shipped`/`delivered`/`delivery_failed`.
- `backend/routes/adminOrders.js` – unchanged this round (it already validates against the final proposed state; verified by new tests).

## 2. Row Level Security
- `backend/db/migrations/002_order_tracking.sql` and `backend/db/schema.sql`: `ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;` right after the table is created. No policies, no `FORCE`.
- `backend/db/supabase-rls.sql`: unchanged from the previous round (already enables it, no policies).
- New `backend/db/rlsCheck.js` + startup hook in `backend/server.js`: read-only check of the connection role (superuser / `BYPASSRLS` / table owner). Logs a warning only; never prints the connection string; never blocks startup; does not assume `postgres`. (`backend/db/pool.js` itself is unchanged.)
- `DATABASE-MIGRATIONS-GUIDE.md`: how a DBA verifies the role, `BYPASSRLS`, ownership, policies and grants (read-only SQL), plus a note about old `failed` orders.

## 3. Zarinpal callback integrity (`backend/routes/payments.js`, `backend/utils/zarinpal.js`, `backend/server.js`)
- **Defect fixed:** `Status=NOK` from the browser no longer marks an order `failed`. The callback always verifies with Zarinpal (using the stored server-side `orders.amount`).
- Verify exception or a response without any code (`inconclusive`) → order untouched (`pending`), user sees the "error / try again" state.
- Provider says not paid (including mismatched amount) → order stays `pending`, user sees "failed"; a later successful payment with the same authority can still be verified.
- Atomic paid transition: `UPDATE … WHERE status IN ('pending','failed') RETURNING *`; only the request that gets the row sends the print-order email; losers re-read the status. A `failed` order that still has an authority (left by the old behaviour) is re-verified and becomes `paid` only if Zarinpal confirms. **This recovery rule needs owner approval** (see risks).
- Authority is validated (`^[A-Za-z0-9]{1,64}$`, single string) before any DB or provider call.
- `verifyPayment` refuses non-integer / non-positive amounts and reports `inconclusive`.
- New rate limit on `/api/payments/callback` (60 / 10 min / IP) because each call may hit the provider.
- No new Zarinpal API behaviour was invented: only codes 100/101 (already used) are treated as success; every other response is "not confirmed".

## 4. Private file access (`backend/utils/signedUrl.js`, `backend/routes/items.js`, `backend/.env.example`)
- Signed link now carries and signs the issuing user id (`uid`); format `v2`, so old links stop working (users just reopen the page; the frontend already refreshes links).
- Default lifetime reduced from 2 h to **30 min**; `FILE_URL_TTL_SECONDS` (clamped 60 s … 2 h).
- On every stream request the server re-loads the link's user (blocked/deleted → 403) and re-checks access (free / owner / admin / paid digital purchase). Valid signature without entitlement → 403; revoked purchase → 403.
- A session cookie that belongs to a *different* user is rejected. Missing/invalid cookie is accepted by default (cross-site `<audio>`/`<iframe>` often send none); `FILE_URL_REQUIRE_SESSION=true` makes the matching cookie mandatory (same-site deployments).
- Unchanged: private storage, Range/206 streaming, bucket privacy, no service-role key in frontend, paid-print purchases still give no file access.

## 4b. Frontend
- **No frontend files changed this round.** The admin pagination from the previous round was re-read; no defect found by inspection, but its tests could not be executed here.

## 5. Legacy author shipping endpoint (`backend/routes/orders.js`)
`POST /api/orders/:id/shipped` previously bypassed Phase 3 rules (no history, could un-ship delivered orders, could ship cancelled orders, non-atomic, fire-and-forget sync). Now: one transaction with `FOR UPDATE`; paid print orders only (seller or admin); transitions validated with `checkShippingChange`; cancelled orders cannot be shipped; delivered / delivery_failed / completed orders cannot be un-shipped (409, use the admin panel); `shipped_at` managed consistently; every change recorded in `order_status_history` with the acting user; idempotent; response shape `{ id, shipped }` unchanged. If migration 002 has not been applied (no `shipping_status` column) the old simple behaviour is kept.

## 6. Tests added / changed
- `backend/test/order-tracking.test.js`: shipment-date matrix (all five states × paid/unpaid/failed), clear-date regression for `delivery_failed`/`awaiting`/`shipped`/`delivered`, combined updates incl. history, legacy endpoint (ownership, cancelled, delivered, failed, completed, idempotency, history, pre-migration fallback), RLS role evaluation and SQL checks.
- `backend/test/integration.test.js`: the old test that *asserted* `NOK → failed` was replaced; new tests for NOK→success, NOK+confirmed, repeated callbacks (single verify/email), network failure and inconclusive replies, invalid authorities, stored-amount enforcement and `-50`, real `verifyPayment` with a fake `fetch`, concurrent callbacks, failed-order recovery; signed-link tests (user binding, TTL/env clamp, tampering, forged entitlement, owner/admin/buyer, Range, revoked purchase, blocked user, cross-user cookie, strict mode).
- `backend/test/unit.test.js`: signed-link unit test updated to the new API.
- All route tests use an **in-memory mocked database** and mocked Zarinpal/mailer. Static SQL-file checks are supplementary only.

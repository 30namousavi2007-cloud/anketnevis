# PHASE 3 FINAL – TEST REPORT

# UPDATE – Partial-migration safety fix (latest round) – actual results

Environment: still no network, no PostgreSQL/Supabase. Node v22.23.5.

| Check | Result |
|---|---|
| `backend/test/payment-atomicity.test.js` (22 tests, mocked DB, under throw-away express/jsonwebtoken stub, not shipped) | **22/22 pass, 3 consecutive runs** |
| Root `npm run test:unit` | **5/5 pass** (needs no packages) |
| `node --check` on all backend test files and `payments.js` | OK |
| `npm ci` root and backend | **Did not succeed** – no `node_modules` produced (cause in earlier round: registry ENOTFOUND; this round I did not capture the error text) |
| Root `npm test` (vitest) | **NOT RUN** – `vitest: not found` |
| Frontend tests | **NOT RUN** (same reason) |
| `npm run build` | **NOT RUN** – `vite: not found` |
| `cd backend && npm test` | **FAILED to start** – 15 failures, all `MODULE_NOT_FOUND` (environment, not test results) |
| `npm audit` | Not run (no network) |

Executed: only the new/updated payment-atomicity file (stubbed, mocked DB) and the root unit test. **Not executed:** integration.test.js, order-tracking.test.js, all other backend suites, all frontend tests, the production build. No real PostgreSQL/Supabase test exists or was run; Phase 3 is **not** claimed fully verified. Run the full command list with network access before relying on it.

Supersedes the earlier table row "columns exist but table missing": now expected behaviour is payment paid, shipping/fulfillment unchanged, no history, `historyRecorded=false` (print and digital tests).

---
# Previous round (unchanged below)

# UPDATE – Order history and payment atomicity repair (latest round)

## Environment (checked again in this round)
Sandbox **without network**: `registry.npmjs.org` → `ENOTFOUND`, `npm ci --offline` → `ENOTCACHED`. No PostgreSQL, no Supabase. Node v22.23.5, npm 10.9.9. Nothing was installed; the partial `node_modules` left by the failed `npm ci` was deleted and is not in the ZIP.

## Required commands – actual status
| Command | Actual result |
|---|---|
| `npm ci` (root) | **FAILED** – ENOTFOUND, npm crashed with "Exit handler never called" |
| `npm test` (root, vitest) | **NOT RUN** – `vitest: not found` (dependencies missing) |
| `npm run test:unit` (root) | **PASS 5/5** (`node --test src/lib/postalCode.test.js`; pure Node, needs no packages) |
| `npm run build` (root) | **NOT RUN** – `vite: not found` |
| `cd backend && npm ci` | **FAILED** – same network error |
| `cd backend && npm test` | **FAILED to start** – every test file stops with `MODULE_NOT_FOUND` (express/pg/jsonwebtoken/nodemailer absent). This is an environment failure, not a test result |
| `npm audit` (root and backend) | **NOT RUN** – "audit endpoint returned an error" (no network). `npm audit fix --force` was never used |

## What WAS executed against the new code
1. `node --check` on **every** `.js` file in `backend/` (including all test files) – all OK.
2. `backend/test/payment-atomicity.test.js` (new, 21 tests) executed with `NODE_PATH` pointing to a **throw-away stub** of `express` (only a recording `Router`) and `jsonwebtoken` (empty). The stub is **not shipped**. The tests call the real `routes/payments.js` callback handler and `markOrderPaid` directly (no HTTP server) with a **mocked database**, mocked Zarinpal and mocked mailer. Result: **21/21 pass, repeated 3 times (stable)**. This is partial evidence only: it is not the project's `npm test` with real dependencies.
   - One test initially failed because the mock executed whole transactions in a single event-loop tick (no real lock contention); the mock now yields per query and the test asserts that lock waits really occurred. A second failure was a leaked async e-mail between tests; fixed with `afterEach` draining.

## Written but NOT executed
- Edited `backend/test/integration.test.js` (5 new tests + mock changes) and `backend/test/order-tracking.test.js` (2 new tests + mock changes): need real `express`/`jsonwebtoken` (HTTP). Only syntax-checked; I verified by text comparison that the new mock regexes are identical to those that passed in `payment-atomicity.test.js`. They may still need small fixes once run.
- Frontend: the one-line `AdminOrdersPage.jsx` label addition has no test and was not built or rendered.
- All previously existing suites (hardening, mailer, storage, unit, postal-code backend, frontend vitest) – not run.

## Coverage of the requested proofs
| Requirement | Test (file) | Database type | Executed? |
|---|---|---|---|
| pending → paid recorded | `payment-atomicity` #1; `integration`; `order-tracking` | MOCK | atomicity file: yes (stub harness); others: no |
| legacy failed → paid recorded | `payment-atomicity` #3; `integration` | MOCK | same |
| print shipping initialization recorded | `payment-atomicity` #2; `order-tracking` checkout test | MOCK | same |
| digital fulfillment initialization recorded | `payment-atomicity` #1; `order-tracking` digital test | MOCK | same |
| failure rolls back payment + history | `payment-atomicity` (3 tests: history INSERT fails after 1 row, initial-state UPDATE fails, paid UPDATE fails) | MOCK with simulated undo-log rollback | yes (stub harness) |
| concurrent callbacks cannot duplicate history | `payment-atomicity` (callbacks ×5, `markOrderPaid` ×4 concurrently, lock contention asserted); `integration` | MOCK with simulated row lock | atomicity: yes |
| repeated callbacks → one e-mail | `payment-atomicity`; `integration` | MOCK | atomicity: yes |
| failed/inconclusive/network verification leaves order unchanged | `payment-atomicity`; `integration` | MOCK | atomicity: yes |
| backward compatibility without migration 002 | `payment-atomicity` (3 tests: no columns, columns but no history table, with migration → `historyRecorded` true/false); `integration` | MOCK | atomicity: yes |
| no private data / system actor NULL / existing history preserved | `payment-atomicity`; `order-tracking` | MOCK | atomicity: yes |

## Test types
| Type | Present | Executed |
|---|---|---|
| Mocked-database tests (labelled `[MOCK-DB]`) | yes | `payment-atomicity` only, under stub; the rest **no** |
| **Real PostgreSQL** integration | **none** | **no** |
| **Supabase** integration (real RLS/roles) | **none** | **no** |
| Pure unit (root `test:unit`) | yes | **yes, 5/5** |

**No PostgreSQL or Supabase integration test passed, because none was run.** A mock cannot prove real transaction isolation, `FOR UPDATE` semantics, `to_regclass`, FK behaviour or pooler behaviour.

## Remaining risks
1. The suites were not executed with real dependencies – run `npm ci && npm test && npm run test:unit && npm run build`, then `cd backend && npm ci && npm test`, and `npm audit` where network exists.
2. Real-PostgreSQL verification of the transaction (concurrent callbacks on a **test** database, rollback on forced failure) is still needed.
3. Legacy `failed → paid` recovery needs owner approval before production (see changelog §D).
4. `changed_by = NULL` cannot be told apart from a deleted user's rows (FK `ON DELETE SET NULL`); optional future migration if an explicit system marker is wanted.
5. Payment is committed before the e-mail; if the process dies right after COMMIT the print-order e-mail is lost (no outbox) – unchanged from the previous behaviour.
6. All risks listed under the previous round below still apply.

---
# Previous round (unchanged below)

## Environment
Sandbox with **no network access** (`registry.npmjs.org` → `ENOTFOUND`, no npm cache) and **no PostgreSQL / Supabase**. Node v22.23.5.

## Required commands – actual status
| Command | Status |
|---|---|
| `npm ci` (root) | **NOT executed successfully** – cannot download packages |
| `npm test` (root, vitest) | **NOT run** |
| `npm run test:unit` (root) | **NOT run** |
| `npm run build` (root) | **NOT run** |
| `cd backend && npm ci` | **NOT executed successfully** – same reason |
| `cd backend && npm test` | **NOT run** (needs express, pg, jsonwebtoken, …) |
| `npm audit` | **NOT run** |

So none of the project's own suites (backend node:test files, frontend vitest files, the production build) has been run against these changes. **Do not treat this delivery as test-verified until you run the commands above.**

## What WAS actually executed
1. `node --check` on every changed/added JS file and every backend test file – all OK.
2. A standalone Node script (`/tmp/direct.js`, not shipped; it exercises dependency-free modules directly) – **8/8 PASS**:
   - `signedUrl`: user-bound signature, wrong item/kind/uid/exp/sig rejected, expiry, 30-min default, env clamp, creation without user throws;
   - `orderStatus.checkShippedAtChange`: full matrix (5 shipping states × paid / pending / failed), including the fixed `delivery_failed` clearing case;
   - combined-state helper behaviour (`completed`+`shipped`, `cancelled`+`shipped`);
   - `rlsCheck.evaluateRlsAccess` / `checkRlsAccess` (with a fake `db`);
   - `zarinpal.verifyPayment` with a fake `fetch` (amount ×10, codes 100/101, `-50`, empty reply → inconclusive, invalid amounts rejected);
   - static SQL checks: RLS enable after `CREATE TABLE` in migration 002 and `schema.sql`; no policy / FORCE; `supabase-rls.sql` covers all tables.

## Written but NOT executed (need `npm ci` first)
- Backend route tests (mocked DB): `order-tracking.test.js` (shipment dates, combined updates, legacy shipping endpoint, RLS), `integration.test.js` (callback/payment scenarios, signed-link access control incl. cross-user and expiry), `unit.test.js`.
- Frontend: `src/test/orders.test.jsx` pagination tests (from the previous round) – also never executed.
Because they were not run, some may need small fixes (for example mock-SQL regexes or rate-limit counters in the long integration file).

## Test types
| Type | Present | Executed |
|---|---|---|
| Pure unit (Node, no deps) | yes | **yes (the 8 checks above)** |
| Mocked-database route tests | yes | **no** |
| Frontend (vitest/jsdom) | yes | **no** |
| Real PostgreSQL integration | **none exist** | no |
| Supabase integration (real RLS enforcement, roles, `BYPASSRLS`) | **none exist** | no |
No production database or payment gateway was contacted.

## Security review (by code inspection)
- **AuthN/Z:** all `/api/admin/*` routes use `requireAuth + requireAdmin`; legacy author route is author/admin only and now seller-scoped; customer order routes are scoped by `buyer_id`; session via httpOnly cookie. No problem found.
- **Public tracking:** returns a fixed minimal field set; codes are `AN-` + 10 chars from a 32-symbol alphabet (~50 bits, CSPRNG) with a 30 req / 10 min / IP limit.
- **SQL injection:** all values parameterized; the only interpolations are clamped integers (`LIMIT/OFFSET`) and whitelisted column names.
- **Payments:** fixed as described in the changelog. Remaining: only 100/101 are recognised; refunds unsupported.
- **Files:** improved; see risks.
- **Secrets:** none in the ZIP (`.env`, `.git`, `node_modules`, uploads excluded); logs added by this round print no credentials.

## Known remaining risks (honest)
1. **Nothing was executed against the new test files** – highest risk is simply unverified code.
2. **Signed file links remain bearer links when no session cookie is sent** (default, for cross-site playback compatibility). Mitigations: 30-min life, per-user binding, access re-check, cross-user cookie rejection, optional `FILE_URL_REQUIRE_SESSION=true`. Long audio sessions may need the player's existing auto-refresh after 30 minutes.
3. **Multer 1.x** (`1.4.5-lts.2`) was not audited or upgraded (no network). Run `cd backend && npm audit`; if needed upgrade Multer deliberately (never `--force`) and re-test uploads/storage.
4. **Failed→paid recovery** for old `failed` orders that still have an authority is a policy decision (provider-confirmed money should win) – needs owner approval.
5. In-memory rate limiter is per instance (documented earlier).
6. RLS behaviour with the real connection role is unverified; the DBA must run the verification SQL in `DATABASE-MIGRATIONS-GUIDE.md`.
7. Existing orders with inconsistent shipped state from before Phase 3 are not auto-corrected.

## Database / production actions that still require manual approval
- Run migration 002 (now includes RLS) and `supabase-rls.sql` on the real database; verify the backend connection role (`BYPASSRLS` / owner) **before** relying on RLS.
- Review old `failed` orders with an authority (read-only query in the guide).
- Optionally set `FILE_URL_TTL_SECONDS` / `FILE_URL_REQUIRE_SESSION`; deploying the backend changes the link format (old links stop working).
- Run `npm audit` and decide on Multer.

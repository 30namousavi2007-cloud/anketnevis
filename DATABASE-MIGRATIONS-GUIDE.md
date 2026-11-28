# DATABASE-MIGRATIONS-GUIDE (covers Phases 1–5)

> Nothing here was run against any database. The production Supabase has **not** been touched.
> Phase 4 appended migration 003. Phase 5 appended migration 004 (publication cover images; see its section below).
> Migration 003 was **not executed against any database** (no PostgreSQL was available to the developer); verify it on a staging copy first.

## Execution order (Supabase → SQL Editor, one file at a time, in this order)
| # | File | Phase | Backward-compatible | Prerequisite |
|---|------|-------|---------------------|--------------|
| 0 | `backend/db/schema.sql` (base schema) | original | yes, idempotent | none |
| 1 | `backend/db/migrations/001_orders_ship_postal_code.sql` | 1 | yes: adds nullable column `orders.ship_postal_code` | `orders` table |
| 2 | `backend/db/migrations/002_order_tracking.sql` | 3 | yes: only `ADD COLUMN IF NOT EXISTS` with defaults, one new table, backfill of default-valued rows | migration 001 not required technically, but run in order |
| 3 | `backend/db/migrations/003_order_types_pricing.sql` | 4 | yes: 2 new tables, 3 additive nullable/defaulted `orders` columns, backfill `base_amount = amount`, 2 CHECK constraints, RLS enabled (no policies) | `users` and `orders` tables (schema.sql); 001 and 002 applied first |
| 4 | `backend/db/migrations/004_publication_cover_images.sql` | 5 | yes: 2 nullable `items` columns, 1 CHECK on path format (existing rows are NULL so it always passes), 1 new table `cover_cleanup_queue`, RLS enabled (no policies) | `items` table (schema.sql); 001–003 applied first |

`schema.sql` already contains the SQL of all four migrations at its end, so `npm run migrate` (runs `schema.sql`) is an alternative to running files 1–4 separately. Do **one or the other**; running both is also safe (idempotent).

## Migration 002 – what it does
- `orders`: adds `tracking_code` (unique when not null), `fulfillment_status` (default `pending`), `shipping_status` (default `not_applicable`), `shipment_tracking_number`, `shipped_at`, `admin_notes`, `updated_at`; CHECK constraints on the two status columns.
- Backfill of existing rows (only rows still holding defaults): paid print orders → `shipping_status` `shipped`/`awaiting` from the old `shipped` flag; paid digital orders and shipped print orders → `fulfillment_status = 'completed'`; `shipped_at = paid_at` for already shipped orders (an approximation – the real ship date was never stored).
- New table `order_status_history` (audit trail) with Row Level Security enabled and no policies (see below).
- Existing orders keep `tracking_code = NULL`; the backend assigns a code the first time the owner or an admin views the order.
- Payment status stays in the existing `orders.status`; `refunded` is not supported by the current payment flow and was not added.

## Row Level Security for `order_status_history`
`order_status_history` is the admin audit trail and must never be readable through Supabase's public REST API.
- **Migration 002 itself now enables RLS** (`ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;`, placed right after the `CREATE TABLE`; the same statement is in `schema.sql`). So the table is protected as soon as the migration is applied, even if `supabase-rls.sql` is forgotten. It is idempotent and works on plain PostgreSQL too.
- `backend/db/supabase-rls.sql` also contains the statement (for the Supabase SQL Editor, `public.` qualified). Running both is safe.
- **No policies are created** (no public SELECT, INSERT, UPDATE or DELETE) and `FORCE ROW LEVEL SECURITY` must **not** be used. With RLS on and no policy, `anon` / `authenticated` see nothing.
- **The backend must connect with a role that bypasses RLS.** `DATABASE_URL` is *not* assumed to be the `postgres` superuser (it may be a pooler user or a custom role). A role works if at least one is true: it is a superuser, it has `BYPASSRLS`, or it owns the table (and `FORCE` is off). If not, inserts into and reads from `order_status_history` fail (admin order updates and order detail will return 500). **Do not fix that by adding permissive policies or disabling RLS**; give the backend role the privilege instead (see below).
- At startup `server.js` runs a read-only check (`backend/db/rlsCheck.js`) and logs a warning if the connected role cannot bypass RLS. It never prints the connection string or password and never blocks startup.

### How the DBA verifies the connection role (read-only; run as the same role the backend uses, or inspect it by name)
```sql
-- 1) which role is the backend using, and can it bypass RLS?
SELECT current_user AS role, r.rolsuper, r.rolbypassrls
  FROM pg_roles r WHERE r.rolname = current_user;

-- 2) does it own the table? (owner bypasses RLS unless FORCE is on)
SELECT pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
  FROM pg_class c WHERE c.oid = 'public.order_status_history'::regclass;

-- 3) there must be NO policies
SELECT count(*) AS policies FROM pg_policies WHERE tablename = 'order_status_history';   -- expect 0

-- 4) the public API roles must have no table privileges
SELECT grantee, privilege_type FROM information_schema.role_table_grants
 WHERE table_name = 'order_status_history' AND grantee IN ('anon', 'authenticated', 'PUBLIC');  -- expect 0 rows
```
Expected: query 1 shows `rolsuper` or `rolbypassrls` = true, **or** query 2's owner equals the backend role with `rls_forced` = false; `rls_enabled` = true; zero policies.
If the backend role has none of these, a DBA may (after review, manually) run `ALTER ROLE <backend_role> BYPASSRLS;` (requires a superuser; on Supabase the `postgres` role already has it). Never paste real credentials into tickets, logs or this repository.

## Migration 003 – Order types & pricing management (Phase 4)

**File:** `backend/db/migrations/003_order_types_pricing.sql` (same SQL is appended to `backend/db/schema.sql`; RLS statements also in `backend/db/supabase-rls.sql`).
**Currency:** all amounts stay in **Toman** (INTEGER), exactly like `items.price` and `orders.amount`. Only `utils/zarinpal.js` multiplies by 10 (Rial) when talking to the gateway. No conversion was introduced.

### What it does
- `order_types` (new): exactly the two existing types, `digital` and `print` (CHECK on `code`; no arbitrary new types). Columns: Persian name/description, `is_active`, `sort_order`. `requires_shipping` is locked to the code by a CHECK (`print` = postal code required, `digital` = not required), so the Phase 1 postal-code rule cannot be changed from the admin panel. Seeded idempotently.
- `pricing_rules` (new): `flat_fee` (fixed amount added to an order type, e.g. shipping) and `price_limits` (min/max an author may set for that type). CHECK constraints reject zero, negative or out-of-range values. A **partial unique index** (`idx_pricing_rules_one_active`) allows at most one *active* rule per (order type, rule type), so the applied rule is never ambiguous.
- Seeds two **active `price_limits` rules equal to the previous hard-coded limits** (digital 1–100,000,000; print 1,000–100,000,000). **No `flat_fee` is seeded**, so every order amount stays exactly as before until an admin creates a fee.
- `orders` gets `base_amount`, `fee_amount` (default 0) and `pricing_snapshot` (JSONB, no personal data). Existing orders are backfilled with `base_amount = amount` (copying the stored amount, never recalculating); their `pricing_snapshot` stays `NULL`. CHECK `orders_amount_breakdown_check` (`amount = base_amount + fee_amount` when `base_amount` is set) and `orders_amount_positive_check` (`amount > 0`, `NOT VALID` so old rows are not re-checked).
- Row Level Security is enabled on `order_types` and `pricing_rules` with **no policies**: `anon`/`authenticated` (Supabase public API) can neither read nor write them. Public prices are served only by the backend (`GET /api/pricing`).

### Execution order & exact steps for Supabase (staging first, then production – by the owner)
1. Confirm migrations 001 and 002 are already applied (see verification queries above).
2. Take a backup / snapshot of the database.
3. Supabase → **SQL Editor** → New query → paste the full content of `backend/db/migrations/003_order_types_pricing.sql` → **Run**. It is idempotent; re-running is safe.
4. Run the verification queries below.
5. Deploy the Phase 4 backend and frontend (order does not matter for safety, see compatibility).
6. Log in as admin → **پنل مدیریت → مدیریت انواع سفارش و قیمت‌ها** and confirm both order types are active and the two default limit rules are listed.

Alternative: `cd backend && npm run migrate` (runs `schema.sql`, which includes 003) – use either this or the SQL Editor, not required to do both.

### Backend role requirement (same as migration 002)
RLS with no policy means the backend must connect with a role that bypasses RLS (superuser, `BYPASSRLS`, or table owner without `FORCE`). If it does not, reads of `order_types`/`pricing_rules` return **zero rows**: checkout then fails **closed** with HTTP 503 (`ORDER_TYPE_MISSING`) instead of charging a wrong amount. Do not add permissive policies; fix the role. (`rlsCheck.js` still checks `order_status_history`; it uses the same role, so a warning there applies to the new tables as well.)

### Verification queries (read-only)
```sql
SELECT code, is_active, requires_shipping FROM order_types ORDER BY sort_order;       -- expect digital (false), print (true), both active
SELECT id, order_type, rule_type, is_active, min_price, max_price, fee_amount FROM pricing_rules ORDER BY id;  -- expect 2 price_limits rules, no flat_fee
SELECT indexname FROM pg_indexes WHERE indexname IN ('idx_pricing_rules_one_active','idx_pricing_rules_lookup');  -- expect 2 rows
SELECT conname FROM pg_constraint WHERE conname IN ('orders_amount_breakdown_check','orders_amount_positive_check','pricing_rules_shape','order_types_shipping_matches_code'); -- expect 4 rows
SELECT count(*) FROM orders WHERE base_amount IS NULL;                                -- expect 0 right after migration
SELECT count(*) FROM orders WHERE amount <> base_amount + fee_amount;                 -- expect 0
SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('order_types','pricing_rules'); -- expect true for both
SELECT count(*) FROM orders;                                                          -- must equal the count before the migration
```

### Compatibility / rollback
- **Backend deployed before the migration:** `GET /api/pricing` returns the built-in defaults, checkout uses the legacy insert (amount = item price), author price limits fall back to the old constants **only because the tables do not exist** (if the tables exist but cannot be read, saving an item fails safely with HTTP 503 instead of using defaults), and `GET /api/admin/pricing` answers 503 `MIGRATION_REQUIRED` with a clear message. Nothing breaks.
- **Migration applied, old backend running:** old code ignores the new tables/columns; new `orders` columns are nullable/defaulted.
- No automatic rollback is provided (changes are additive). To undo: deploy the previous backend; optionally `DROP TABLE pricing_rules, order_types;` and drop the three `orders` columns (this deletes admin pricing configuration and per-order pricing snapshots – never do this without a backup).
- Existing orders are never repriced. Changing a rule or an item's price affects only orders created afterwards.

## Required manual actions
0. Phase 5: run migration 004 (see its section) on staging, then production, and create the private `publication-covers` bucket (`SUPABASE-STORAGE-SETUP.md`). Not done by the developer.
0. Before relying on RLS, verify the backend connection role (queries above). **Not done by the developer; needs DBA approval and a real database.**
1. Run migration 002 **before or right after** deploying the new backend. If the backend is deployed first, checkout and payment keep working (tracking-code/status steps are best-effort and only log errors), but My Orders, tracking and admin order pages will return 500 until the columns exist.
2. Nothing to configure in Storage for Phases 1–4.
3. Phase 4: run migration 003 (see its section) on staging, then production, and open the admin pricing page once to confirm the configuration. Not done by the developer.

## Migration 004 – Publication cover images (Phase 5)

**File:** `backend/db/migrations/004_publication_cover_images.sql` (same SQL appended to `backend/db/schema.sql`; RLS statement also in `backend/db/supabase-rls.sql`).
**Not executed against any database** (no PostgreSQL was available to the developer). Run it on a staging copy first. Do not run it on production from this repository's tooling.

### What it does
- `items.cover_image_path VARCHAR(255)` – **nullable**. Stores the storage *object path* only (e.g. `items/12/<32 hex>.webp`), never a URL. `NULL` = no cover (every existing publication).
- `items.cover_updated_at TIMESTAMPTZ` – nullable; set whenever the cover changes.
- CHECK `items_cover_path_format_check`: path must be `NULL` or match `items/<id>/<32 lowercase hex>.(jpg|png|webp)` (blocks path traversal / arbitrary paths even if application code had a bug).
- `cover_cleanup_queue` (new): paths of storage objects that could not be deleted (failed delete after replace/remove/item deletion). Processed by `npm run covers:cleanup`. RLS enabled, **no policies** (same model as migrations 002/003).
- Idempotent (`IF NOT EXISTS`, guarded constraint). No data is changed or deleted; no publication is required to have a cover.

### Steps (Supabase, by the owner)
1. Confirm 001–003 are applied. 2. Back up. 3. SQL Editor → paste the file → Run. 4. Create the Storage bucket (see `SUPABASE-STORAGE-SETUP.md`). 5. Deploy backend, then frontend.
Deploy order is safe either way: an old backend ignores the new columns; a new backend run *before* the migration fails only on cover routes and on `DELETE /api/items/:id` (it selects `cover_image_path`) — so run the migration first.

### Verification (read-only)
```sql
SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'items' AND column_name IN ('cover_image_path','cover_updated_at');  -- 2 rows, both YES
SELECT conname FROM pg_constraint WHERE conname = 'items_cover_path_format_check';                                                                    -- 1 row
SELECT to_regclass('public.cover_cleanup_queue');                                                                                                      -- not null
SELECT relrowsecurity FROM pg_class WHERE relname = 'cover_cleanup_queue';                                                                             -- true
SELECT count(*) FILTER (WHERE cover_image_path IS NULL) AS without_cover, count(*) AS total FROM items;                                                -- all existing rows without cover
```

### Rollback considerations
- Application rollback is safe: the old backend ignores the new columns; covers simply stop showing.
- Schema rollback (only if really needed, destructive): `ALTER TABLE items DROP CONSTRAINT IF EXISTS items_cover_path_format_check; ALTER TABLE items DROP COLUMN IF EXISTS cover_image_path, DROP COLUMN IF EXISTS cover_updated_at; DROP TABLE IF EXISTS cover_cleanup_queue;`. This loses the cover references; the image files stay in the bucket as orphans (delete the bucket contents manually if wanted). Prefer leaving the columns in place.

## Verification queries
```sql
-- columns exist
SELECT column_name FROM information_schema.columns
 WHERE table_name='orders' AND column_name IN ('tracking_code','fulfillment_status','shipping_status','shipment_tracking_number','shipped_at','admin_notes','updated_at');  -- expect 7 rows
-- history table exists
SELECT to_regclass('public.order_status_history');                                     -- expect a non-null name
-- unique index exists
SELECT indexname FROM pg_indexes WHERE indexname='idx_orders_tracking_code';            -- expect 1 row
-- no existing order lost
SELECT count(*) FROM orders;                                                            -- compare with the count before
-- backfill sanity
SELECT kind, shipping_status, fulfillment_status, count(*) FROM orders WHERE status='paid' GROUP BY 1,2,3;
-- migration 001
SELECT column_name FROM information_schema.columns WHERE table_name='orders' AND column_name='ship_postal_code';
```
Rollback is not provided (the changes are additive); to undo, deploy the previous backend – it ignores the new columns.

## Policy decision (needs owner approval before production): legacy `failed` → `paid` recovery
The callback still re-verifies a `failed` order that has an `authority` and marks it `paid` **only if Zarinpal independently confirms** the payment for the stored amount. The change is recorded in `order_status_history` as `payment_status: failed → paid` (actor `NULL` = automated system), together with the initial shipping/fulfillment state. The owner must explicitly approve this rule before production rollout (or ask for it to be removed). Orders that are already `paid` are never modified, and a status an admin changed (e.g. `cancelled`) is not overwritten by the initial-state step.

History rows written by the payment callback have `changed_by = NULL` (no real user); they contain only status values, never authority, reference id, e-mail or address. If migration 002 is not applied, the payment still succeeds but no history is written (and the log says so).

## Data note: orders marked `failed` by the old callback
Earlier backend versions set an order to `failed` when the browser sent `Status=NOK`, even if the customer later paid with the same authority. The fixed callback never sets `failed` from the browser value, and a `failed` order that still has an `authority` is re-verified with Zarinpal on the next callback (it becomes `paid` only if Zarinpal confirms). No data is changed automatically and no migration is needed. If you want to review old cases manually: `SELECT id, buyer_id, amount, created_at FROM orders WHERE status = 'failed' AND authority IS NOT NULL;` (read-only; compare against the Zarinpal panel before acting).

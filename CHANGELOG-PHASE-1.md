# CHANGELOG – Phase 1: Routing architecture and postal code validation

> **Read this first – what was and was not verified.**
> The environment this phase was built in had **no network access**. Because of that:
> - `react-router-dom` could **not be installed**, so the routing code has **never been executed against the real library**.
> - `vite build` was **not run** (Vite's native Linux binaries were unavailable; the `node_modules` inside the uploaded zips were installed on Windows).
> - The Vitest/React-Testing-Library suites were **written but not executed**.
> - Backend: **fully tested** (77/77 passing). Frontend postal-code logic: tested (5/5).
>
> Before deploying, run the steps in **"What you must do before deploying"** below.
> No live Supabase, Render, Zarinpal or SMTP integration was tested. All backend tests use a mocked database and mocked payment gateway.

---

## 1. What you must do before deploying

1. **Install the new frontend dependencies and refresh the lockfile** (the lockfile was deliberately left untouched because it could not be regenerated offline):
   ```
   npm install          # adds react-router-dom, vitest, jsdom, testing-library
   ```
   Commit the updated `package-lock.json`. **If Render's build command uses `npm ci`, the build will fail until the lockfile is updated.**
2. Run `npm run build` and `npm test` locally (see §7). Fix anything that fails – these have not been run.
3. Run the database migration (§4) – one idempotent `ALTER TABLE`.
4. Add the Render SPA fallback rule (§5).
5. Deploy backend first, then frontend (the frontend sends `postalCode`; the backend now requires it for print orders).

---

## 2. Feature A – Routing and navigation

**Root cause:** the whole site was one component switching screens with boolean state (`showDashboard`, `selectedBook`, …) and never touched the URL, so the browser history had a single entry and Back left the site.

**Fix:** React Router (`BrowserRouter` in `main.jsx`). The current page is now derived from the URL. `App.jsx` keeps its structure; the old conditional chain became render functions mounted by `<Routes>`.

| URL | Page | Access |
|---|---|---|
| `/` | Home | public |
| `/about` | About | public |
| `/library` → `/library/books` | Library (redirect) | public |
| `/library/books`, `/library/articles` | Library category | public |
| `/search?q=…` | Search results | public |
| `/publications/:id` | Publication details | public |
| `/authors/:id` | Author profile | public |
| `/login`, `/register` | Auth dialog over Home | public |
| `/pricing` | Order types and pricing (**new page**) | public |
| `/profile` | User profile | logged in |
| `/my-orders` | My Orders | logged in |
| `/orders/:id` | Order tracking (**new page**) | logged in, own orders only |
| `/admin` | Admin dashboard | admin |
| `/dashboard` | Author dashboard | author/admin |
| `/dashboard/publications/new` | Create publication | author/admin |
| `/dashboard/publications/:id/edit` | Edit publication | owner only |
| `*` | 404 Not Found | – |

Behavior:
- **Back/Forward** walk the real history. There is no `popstate` handler and nothing in navigation calls logout. **Logout happens only in `handleLogout`** (the explicit Logout button), which also redirects to `/` with `replace`.
- **Refresh keeps the session.** Private routes wait for the session check (`RequireAuth` shows a spinner) instead of redirecting to login. The session check now retries (0 / 1.5 / 4 / 8 s) on network errors or 5xx – e.g. a sleeping Render free-tier backend – and treats only 401/403 as "not logged in". Previously any failure silently meant "logged out".
- **Direct URLs work.** `/publications/:id` falls back to `GET /api/items/:id` if the item isn't in the loaded list; unknown ids and unknown authors show the 404 page.
- **Private routes** redirect to `/login` carrying the target; after login the user returns there. Wrong role → redirected home. Only internal paths are accepted as post-login targets (`safeInternalPath`, prevents open redirects).
- Existing cookie/session behavior, the `?admin_setup=1` page, the payment-return query handling (`/?payment=…`, now cleaned via the router) and the Persian RTL design are preserved.
- Scroll resets to top on forward navigation, not on Back.

Design decisions you may want to revisit:
- **Create/Edit publication** reuse the existing dashboard view (it already contains the form) rather than a second page, to avoid duplicating UI. The URL decides the mode; editing someone else's item shows 404.
- **Login/Register** keep the existing dialog; it is now a route, so Back closes it.
- The OTP step inside the auth dialog is not its own URL; Back closes the dialog.
- The header logo still opens About (existing behavior). Home is reachable via "back to home" links and the new footer links.
- `/profile` is now available to every logged-in user; the "you are a reader" notice only shows for readers.
- Order Tracking and Pricing did not exist, so they are new minimal pages built only from data the backend already has. The pricing page lists real item prices and does not invent any tariff.

---

## 3. Feature B – Postal code

- **New separate "Postal Code" field** in the print-order form (not part of the address; the address placeholder no longer mentions it). Real-time Persian feedback: required, digits-only, exactly 10 digits, and a neutral "format is valid" message.
- **Normalization (frontend and backend, identical rules):** Persian (۰-۹) and Arabic-Indic (٠-٩) digits → English; spaces, ZWNJ, direction marks and hyphens are stripped; result must be exactly 10 ASCII digits; letters/symbols and wrong lengths are rejected; non-string input (numbers, arrays) is rejected. The stored value is always the normalized 10 digits.
- **Backend validation is authoritative** (`backend/utils/postalCode.js`, used by `POST /api/payments/checkout`). Print orders without a valid code → HTTP 400 with a Persian message and **no order is created**. Digital purchases ignore the field entirely (nothing required, nothing stored).
- **Display:** customer purchase list and new order-tracking page, plus the author/admin print-order list (`shipPostalCode`), and the print-order notification email (row added only when present).
- **Legacy orders:** `ship_postal_code` is NULL → API returns `null`; UI shows "ثبت نشده"; they remain valid and accessible.
- **Not official verification.** Only the 10-digit *format* is checked. The UI says so, and nothing claims the address is verified. No Iranian postal-database service is integrated. (Format-only is also why no stricter "real code" rules were added – they were not in the requirements and could reject valid codes.)

New backend endpoint (additive): `GET /api/payments/my/:id` – details of one of the caller's own paid orders (404 for others' orders or non-numeric ids).

---

## 4. Database changes and migration

One additive, nullable column – no data is changed, truncated or deleted:

```sql
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_postal_code VARCHAR(10);
```

- Appended to the end of `backend/db/schema.sql` (so `npm run migrate` applies it) **and** provided standalone as `backend/db/migrations/001_orders_ship_postal_code.sql` (e.g. for the Supabase SQL editor). Safe to run repeatedly.
- No CHECK constraint was added: I could not test SQL against a real PostgreSQL here, and a failing migration would block your deploy. Format is enforced in the backend before insert.
- Rollback (if ever needed): `ALTER TABLE orders DROP COLUMN ship_postal_code;` (loses only postal codes stored after this phase).

---

## 5. Render configuration changes

Frontend Static Site → **Redirects/Rewrites**. Keep the existing rule **first** and add one below it:

| Order | Source | Destination | Action |
|---|---|---|---|
| 1 (existing, unchanged) | `/api/*` | `https://anketnevis.onrender.com/api/*` | Rewrite |
| 2 (**new**) | `/*` | `/index.html` | Rewrite |

Per Render's documentation, rules are evaluated in list order and a rule is never applied to a path where a real static file exists – so assets/favicon are still served normally and `/api/*` takes precedence. (Documentation-based; not tested on your live service.) Afterwards open `https://anketnevis-1.onrender.com/pricing` directly, refresh it, and check `/api/health`.

No environment variables changed (`VITE_API_URL=/` stays). `public/_redirects` was added as an SPA fallback for Netlify/Cloudflare-style hosts; Render ignores it. `RENDER-SETUP.md` documents the new rule.

---

## 6. Files

**Modified – frontend:** `src/App.jsx`, `src/main.jsx`, `package.json`, `vite.config.js` (added a `test` block only), `RENDER-SETUP.md`
**New – frontend:** `src/lib/api.js` (apiRequest/formatToman moved out of App.jsx; thrown errors now carry `.status`), `src/lib/postalCode.js`, `src/lib/postalCode.test.js`, `src/routes/paths.js`, `src/routes/RequireAuth.jsx`, `src/routes/Lazy.jsx`, `src/pages/NotFoundPage.jsx`, `src/pages/PricingPage.jsx`, `src/pages/OrderTrackingPage.jsx`, `src/test/setup.js`, `src/test/mockApi.js`, `src/test/routing.test.jsx`, `src/test/postalForm.test.jsx`, `public/_redirects`, `CHANGELOG-PHASE-1.md`
**Modified – backend:** `routes/payments.js`, `routes/orders.js`, `utils/mailer.js`, `db/schema.sql`
**New – backend:** `utils/postalCode.js`, `db/migrations/001_orders_ship_postal_code.sql`, `test/postal-code.test.js`
**Unchanged but worth knowing:** `package-lock.json` (intentionally not touched – see §1). Nothing was deleted or renamed.

---

## 7. Tests – actual results

| Check | Result |
|---|---|
| Backend baseline (before changes) `npm test` | 64 / 64 pass |
| Backend after changes `npm test` | **77 / 77 pass** (64 existing, unchanged + 13 new in `test/postal-code.test.js`) |
| Frontend postal logic `node --test src/lib/postalCode.test.js` | **5 / 5 pass** |
| esbuild bundle of the frontend entry (syntax + local imports; `react-router-dom` marked external) | passes |
| TypeScript checker (JS mode) for undefined names / use-before-define | none found |
| Server-side first-paint render of all 20 URL patterns, using a throwaway stand-in router (not the real library) | no render-time errors (effects not run, so this is only a smoke test) |
| `vite build` | **NOT RUN** |
| `npm test` (Vitest: routing, Back, refresh, direct URL, auth persistence, logout, 404, postal form) | **NOT RUN** – files exist, they parse, they have never executed |
| Mobile Back | Not separately testable; it is the same history/`popstate` mechanism the Vitest routing tests exercise |
| Live Supabase / Render / Zarinpal / email | **NOT TESTED** |

New backend tests cover: valid 10 digits; short; long; letters/symbols; Persian and Arabic digits (stored normalized); non-string input; print order without/with invalid postal code (400, no order created); digital purchase without postal code (succeeds, nothing stored); postal code in the author/admin list and customer detail; legacy order → `null`; other user's order → 404.

---

## 8. Incomplete / known limitations

1. Routing and the Vitest suites are unexecuted against the real packages (see top). Expect to possibly fix small issues when you first run `npm test` / `npm run build`.
2. Lockfile not updated (§1).
3. Postal code is format-only; no postal-authority verification (by design, and stated in the UI).
4. No DB-level CHECK on the postal code (§4).
5. `App.jsx` is still one very large component (~2.7k lines). I kept it to protect existing behavior; splitting it would be a reasonable early step of Phase 2.
6. The sandbox's uploaded zips included Windows `node_modules`, `.git`, `dist` – all excluded from the delivery. Your frontend repo's git history tracks a `backend/` folder that was absent from the frontend zip's working tree; the delivery uses the layout *frontend at root + `backend/` inside*, matching `DEPLOY.md`.
7. Not covered: logout-from-another-tab sync, and a dedicated URL for the OTP step.

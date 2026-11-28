# CHANGELOG – Phase 2: Routing architecture and Back navigation

> **Verification status (read first).** The environment used for this phase had **no network access**, so
> `npm ci` could not complete (package folders were empty). Consequently:
> - **NOT executed:** frontend `npm test` (Vitest), backend `npm test`, `npm run build`.
> - **Executed and passing:** `npm run test:unit` (5/5 postal-code tests, pure Node).
> - All Phase 2 code and the new tests were written by reading the code; they have **never run**.
> Run `npm ci && npm test && npm run build` (and `cd backend && npm ci && npm test`) before relying on this.

## 1. Audit result (what Phase 1 already had)
React Router (`BrowserRouter`), URL-derived pages, `RequireAuth` (no redirect while the session is being checked),
session retry on network/5xx, explicit-only logout, 404 page, internal-only post-login redirects, `/pricing`, `/orders/:id`.
Root cause of the original Back problem (single-state SPA that never touched the URL) was already fixed in Phase 1.

## 2. Gaps found and fixed in Phase 2
| Gap | Fix |
|---|---|
| `navigate()` to the page you are already on pushed a duplicate history entry (e.g. clicking the same button twice), so Back appeared "stuck". | `src/routes/useSafeNavigate.js`: same path+search → `replace`. `App.jsx` now uses it instead of `useNavigate`. Numeric `navigate(-1)` and explicit options pass through unchanged. |
| No persistent site navigation: Home / Library / Pricing / About were only reachable through in-page links or the footer; on phones there was no menu. | `src/components/SiteNav.jsx`: desktop links + mobile hamburger menu. The mobile menu closes on route change (link click, Back, Forward), `Escape`, and outside tap. It adds no history entries and never touches the session. |
| Logo was a `div` with `onClick` (not a real link: no middle-click, poor accessibility) and opened About. | Logo is now a real `<Link>` to `/`. About is in the menu and footer. **Behavior change** from Phase 1 (logo used to open About). |
| No URL for the author's publication list. | New protected route `/dashboard/publications` (author/admin) → same dashboard view (no duplicate page). `PATHS.publicationList` added. |

No `pushState` hacks and no `popstate` interception were added or exist. Authentication was not changed.

## 3. Routes (all existing pages)
Public: `/`, `/about`, `/library/books|articles`, `/search?q=`, `/publications/:id`, `/authors/:id`, `/login`, `/register`, `/pricing`.
Logged in: `/profile`, `/my-orders`, `/orders/:id`. Author/admin: `/dashboard`, `/dashboard/publications`, `/dashboard/publications/new`, `/dashboard/publications/:id/edit`. Admin: `/admin`. Everything else → 404.

### Routes that belong to later phases (status update: Phase 3 added `/track`, `/track/:code`, `/admin/orders`, `/admin/orders/:id`; `/admin/pricing` still comes with Phase 4)
The brief forbids placeholder pages, so these routes are added **together with their real pages**:
public order tracking (Phase 3), admin order management (Phase 3), admin pricing management (Phase 4).
Phase 2 is therefore complete for every page that exists today, and the route table will be extended in Phases 3–4.

## 4. Render
Unchanged from Phase 1 (see `RENDER-SETUP.md` step 5): keep `/api/*` → backend **first**, then `/*` → `/index.html` (Rewrite).
Not tested against the live service; nothing was changed in Render.

## 5. Mobile
Android/iOS Back uses the same history mechanism as desktop Back and is exercised only through jsdom's History API.
**Needs a real-device check:** Back with the hamburger menu open (menu closes, page stays), Back after Logout, refresh on `/my-orders`.

## 6. Files
Modified: `src/App.jsx`, `src/routes/paths.js`. Added: `src/routes/useSafeNavigate.js`, `src/components/SiteNav.jsx`, `src/test/navigation.test.jsx`, this file.
Nothing deleted. Backend untouched in Phase 2.

## 7. Known limitations
- Logout in one browser tab does not sync to other tabs.
- The OTP step of the auth dialog has no own URL (Back closes the dialog).
- Tests unexecuted (see top); the `SiteNav`/dedupe tests rely on jsdom `history.length` behavior and may need small adjustments.

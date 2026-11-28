# PHASE 5 – TEST REPORT

**Environment:** Node v22, **no network**: `npm ci` could not download packages (registry unreachable), so `express`, `multer`, `jsonwebtoken`, `pg`, `nodemailer`, `bcryptjs`, React, Vite, Vitest, jsdom, Testing Library were **not available**. Everything below is exactly what was executed.

## Executed and PASSED
| Command | Result | Type |
|---|---|---|
| `cd backend && node --test test/cover-validator.test.js` | 10/10 pass | pure unit tests (synthetic JPEG/PNG/WebP built in code) |
| `cd backend && node --test test/cover-routes.test.js` | 24/24 pass | **mocked** integration: real handlers/middleware/services with an Express *stand-in* (`helpers/miniExpress.js`), in-memory fake DB, local-disk or fake-`fetch` Supabase. multer is stubbed (its 5 MB limit is simulated with an error code, not exercised) |
| `cd backend && node --test test/*.test.js` | 100 tests: **85 pass, 15 fail** | the 15 failures are pre-existing test files that `require` uninstalled packages (`express`, `jsonwebtoken`, `nodemailer`, `bcryptjs`): hardening, integration, order-tracking, payment-atomicity, postal-code, storage, unit, mailer. Baseline before my changes: 66 tests, 51 pass, 15 fail (same cause). **These suites (incl. all Phase 1–4 HTTP/integration tests) are therefore NOT verified in this environment.** |
| `node --test src/lib/postalCode.test.js src/lib/pricing.test.js src/lib/coverImage.test.js` | 14/14 pass | frontend pure-function tests (4 new) |
| `node --check` on all backend `.js` | no syntax errors | |
| esbuild parse of `App.jsx`, `CoverImage.jsx`, `CoverUploader.jsx`, `coverImage.js`, `vite.config.js`, `cover.test.jsx`, `mockApi.js` | all parse | syntax only (no type/import resolution) |
| Validator vs. real encoder output (ad-hoc, `sharp` from an external tool dir, not a project dependency, not committed): baseline JPEG, progressive JPEG, PNG, lossy WebP, lossless WebP | all accepted; all truncated variants rejected | manual sanity check |
| React `renderToStaticMarkup` of `CoverImage` with/without cover (ad-hoc) | correct markup (lazy `<img>` + alt / role=img placeholder) | manual smoke test |
| Mutation checks on the route tests: removing the owner check; removing new-file cleanup after DB failure | each made a test fail | confirms the tests are sensitive |

## NOT executed
- `npm test` (Vitest) in the frontend, including the new `src/test/cover.test.jsx` (written, syntax-parsed, **never run**).
- `npm run build` (Vite production build) – **not run**; `lucide-react@0.383` icon names used (`ImagePlus`, `RotateCcw`, `Trash2`) were not verified against the installed package.
- Real Express/multer HTTP tests, real PostgreSQL (migration 004 never executed), real Supabase Storage.

## Backend requirement coverage (what `cover-*.test.js` checks)
Valid JPEG/PNG/WebP; SVG; invalid/truncated content; > 5 MB (validator + simulated multer limit); spoofed MIME/extension; unauthenticated (401); non-owner / reader / admin-as-uploader (403); unauthorized delete (403, cover intact); owner and admin delete; replacement success; DB failure after upload → new file removed, old kept; storage failure → old kept; concurrent change → 409 and no overwrite; failed old-file deletion → queued; item deletion removes cover; missing-cover compatibility (serializer, media 404s); path-traversal rejection; no secret in responses/logs.

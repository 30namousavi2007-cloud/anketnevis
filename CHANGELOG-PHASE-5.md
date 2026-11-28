# CHANGELOG – Phase 5: Publication cover images

Base: Phase 4 final ZIP. "Publication" = row of table `items` (the code calls them items). No new npm dependency was added; `package.json`/lock files are unchanged except a new script.

## Findings before implementation
- No cover-image feature existed. `items.cover_gradient` + the text "کاور اثر" was the only "cover" (6 UI places).
- Storage: `utils/storage.js` already uses Supabase Storage (private bucket `books`, service-role key on the backend only) or local disk; files are served through the backend. Upload used `multer` disk storage + magic-byte checks (`utils/fileSignature.js`).
- Ownership/auth: `requireAuth` + `requireAuthor`, `item.owner_id === req.user.id`; admin may delete items.
- Frontend: single `App.jsx`; create/edit form uploads PDF/audio in a second request after saving the item – covers follow the same pattern. Production CSP allowed `img-src 'self' data: blob:` only.

## Architecture
- **Bucket:** separate **private** bucket `publication-covers` (`SUPABASE_COVERS_BUCKET`). **Serving:** public backend route `GET /media/covers/:id?v=…` (outside `/api` so image requests don't eat the API rate limit; own limiter 600/min/IP). Chosen because the project's model is "private bucket + backend streaming", covers must be visible to anonymous visitors, and it needs no storage policies.
- **DB:** migration 004 (`items.cover_image_path`, `items.cover_updated_at`, path-format CHECK, `cover_cleanup_queue`).
- **API (new):** `POST /api/items/:id/cover` (multipart field `cover`, owner only), `DELETE /api/items/:id/cover` (owner or admin), `GET /media/covers/:id`. `serializeItem` adds `hasCover` and `coverUrl` (relative URL with a version hash; the storage path is never exposed).

## Backend changes
- `utils/imageValidator.js` (new): real-content validation for JPEG/PNG/WebP – signature, dimensions (100–8000 px, ≤ 40 MP), JPEG markers + EOI, PNG chunk CRCs + IEND with no trailing data, WebP RIFF size/chunks; SVG/markup explicitly rejected; animated WebP rejected; 5 MB limit. Filename, MIME and client-claimed dimensions are never trusted.
- `utils/coverStorage.js` (new): Supabase/local storage, strict object-path regex (checked before every operation), unpredictable names (`crypto.randomBytes(16)`), no overwrite, delete never throws.
- `utils/coverService.js` (new): replace = validate → upload new → **compare-and-swap** `UPDATE … WHERE cover_image_path IS NOT DISTINCT FROM <old>` → only then delete old. DB failure/conflict → new object deleted, old cover untouched. Failed deletions are recorded in `cover_cleanup_queue`.
- `middleware/coverUpload.js` (new): multer memory storage, 5 MB, 1 file, field `cover`, no extra fields. Ownership is checked **before** the upload body is read.
- `routes/items.js`: new cover routes; `DELETE /api/items/:id` also removes the cover. `routes/media.js` (new). `server.js`: rate limits (30 / 10 min for upload/delete) and `/media` mount.
- `db/cleanupCovers.js` + `npm run covers:cleanup` (never deletes a file still referenced by an item).
- `serializeItem.js`, `.env.example` (`SUPABASE_COVERS_BUCKET`), `db/schema.sql`, `db/supabase-rls.sql`, `db/migrations/004_publication_cover_images.sql`.

## Frontend changes
- `components/CoverImage.jsx`: single display component (fixed-size box → no layout shift; `object-cover`; `loading="lazy"` (eager on detail page); meaningful Persian `alt`; falls back to the old gradient on missing/failed image – no broken-image icon). Used in: home cards, listing, search results, author profile cards, author dashboard rows, publication detail page, admin panel.
- `components/CoverUploader.jsx` + `lib/coverImage.js`: choose, preview (blob URL), replace, cancel selection, mark current cover for removal (with undo), 5 MB / JPEG-PNG-WebP / SVG messages in Persian, uploading indicator, disabled buttons while busy.
- `App.jsx`: cover field in the publication form; cover is sent after the item is saved. If the cover step fails, **the item data is already saved and the form keeps all fields and the chosen file** (on create, the form switches to edit mode of the new item so a retry cannot create a duplicate). Saving without touching the cover sends no cover request. Admin panel: new "کاور آثر" section (view, filter "no cover", remove).
- `vite.config.js`: CSP `img-src` now includes the API/files origin (otherwise production would block covers).
- "Related/recommended publications" do not exist in the app, so nothing was added there.

## Security measures
Server-side content validation; no trust in MIME/name/dimensions; random object names; strict path regex in app + DB CHECK; owner-only upload, owner/admin-only delete, checked before storage operations; service-role key backend only (never logged – covered by a test); private bucket; responses served with fixed detected `Content-Type`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`; memory-bounded uploads; rate limits; compare-and-swap against concurrent replacements.

## Compatibility with Phases 1–4
No order, payment, pricing, postal-code, routing or tracking code was modified. The only edits in shared files: `items.js` (new routes; item delete also removes cover), `serializeItem.js` (two new fields), `server.js` (new limiters/route), `App.jsx` (form + display), `mockApi.js` (additive), `miniExpress.js` (additive options). See `PHASE-5-TEST-REPORT.md` for what was and was not executed.

## Known limitations
See `SUPABASE-STORAGE-SETUP.md` (structural validation only, EXIF kept, no thumbnails, backend-streamed images). Also: frontend component tests and the production build could not be executed in the authoring environment (no network → no `node_modules`); the multer 5 MB limit and real HTTP/Express stack were not exercised; nothing was run against real Supabase/PostgreSQL.

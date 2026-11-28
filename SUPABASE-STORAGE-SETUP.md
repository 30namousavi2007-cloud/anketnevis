# SUPABASE-STORAGE-SETUP (Phase 5 – publication cover images)

Nothing here was applied to any Supabase project by the developer. Do these steps yourself, on **staging first**.

## Architecture (matches the existing project)
- The backend talks to Supabase Storage with the service-role key (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) – **backend only, never in the frontend or in `VITE_*` variables**.
- Covers live in their **own private bucket**, default name `publication-covers` (override with `SUPABASE_COVERS_BUCKET`). The existing `books` bucket (PDF/audio) is untouched.
- The bucket stays **private**. Browsers never get a Supabase URL: covers are served by the backend at `GET /media/covers/:itemId?v=…` (public, no login — same visibility as the publication list), read with the service key, with long-lived cache headers. No signed URLs are generated.
- Object path: `items/<itemId>/<32 random hex>.<jpg|png|webp>`. Uploads never overwrite (`x-upsert: false`). The original filename is never used.
- Without `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` the backend falls back to `UPLOAD_DIR/covers/` on local disk (only suitable with a persistent disk, same caveat as the other uploads).

## Manual steps
1. Supabase Dashboard → **Storage → New bucket**: name `publication-covers`, **Public bucket: OFF**.
   - Optional hardening in the bucket settings: file size limit `5 MB`, allowed MIME types `image/jpeg, image/png, image/webp`. (The backend enforces both anyway.)
2. **Policies:** add **none**. A private bucket with no policies denies `anon`/`authenticated` entirely; only the service-role key (backend) can read/write. Do not add a public SELECT policy.
3. Render → backend service → Environment: ensure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are already set (they are for Phase ≤4 uploads). Optionally add `SUPABASE_COVERS_BUCKET` (only if you used a different bucket name). **Render: no other change.**
4. Run migration 004 (`DATABASE-MIGRATIONS-GUIDE.md`).
5. Frontend build: the production CSP (`vite.config.js`) now allows `img-src` from the API/files origin (`VITE_API_URL` / `VITE_FILES_URL`). Rebuild the frontend after deploying; nothing new to configure.
6. Optional: schedule `npm run covers:cleanup` (in `backend/`) now and then to delete orphaned files listed in `cover_cleanup_queue`.

## Environment variables (names only)
| Name | Where | Required |
|---|---|---|
| `SUPABASE_URL` | backend | existing |
| `SUPABASE_SERVICE_ROLE_KEY` | backend (secret) | existing |
| `SUPABASE_COVERS_BUCKET` | backend | new, optional (default `publication-covers`) |
| `VITE_FILES_URL` / `VITE_API_URL` | frontend build | existing; used for cover image URLs and CSP |

## Verification (on staging)
1. Log in as an author, edit a publication, choose a JPEG/PNG/WebP < 5 MB, save → the image shows on the card, detail page and dashboard.
2. Supabase → Storage → `publication-covers` → `items/<id>/…` exists. Open the object's public URL pattern in a private window: it must **fail** (bucket private).
3. Replace the cover → the new object exists and the old one disappears. Remove it → object disappears; the publication still works.
4. Try as another author via curl/Postman: `POST /api/items/<not yours>/cover` → 403.
5. Upload an SVG renamed `.png` → rejected with a Persian message.
6. Check Render logs: no key, no signed URL, only safe warnings.

## Rollback
Stop using covers by deploying the previous version; files stay in the bucket. To clean up, delete the bucket contents manually. Migration rollback: see `DATABASE-MIGRATIONS-GUIDE.md`.

## Known limitations
- Validation is structural (signature, header, dimensions, chunk lengths/CRC, end markers); images are **not decoded or re-encoded**, so EXIF/metadata (e.g. GPS) of uploaded photos is kept. Advise authors accordingly, or add server-side re-encoding (e.g. `sharp`) later.
- No server-side thumbnails: lists load the original (≤ 5 MB, ≤ 8000 px) with `loading="lazy"`, fixed-size boxes and one-year immutable caching. Resizing needs an image-processing dependency, which was deliberately not added.
- Covers are streamed through the backend; on Render's free tier this consumes bandwidth/CPU. Browser/CDN caching mitigates it.

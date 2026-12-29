# CharityTrack

## What this is

Multi-user charitable donation tracker (`https://charitytrack.hughesplex.uk`) built with Preact + TypeScript + Tailwind CSS (Cloudflare Pages frontend) backed by a container-bound Google Apps Script API (`dist/Code.js`) attached to Brian's `Charitable Donations` Google Sheet (`16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`).

## Commands

- Unit + tripwire tests: `npm test` (Vitest)
- Focused test file: `npx vitest run tests/<file>.test.ts`
- Strict typecheck: `npm run typecheck`
- Full production build: `npm run build` (`dist/index.html`, `dist/Code.js`, `dist/appsscript.json`)
- FMV 2025 merge CLI: `npm run merge:fmv -- --dry-run` (or `--apply`)
- Legacy history seed CLI: `npm run seed:legacy -- --dry-run` (or `--apply`)
- AI comp refresh CLI: `GEMINI_API_KEY=... npm run refresh:valuations -- --category "<name>" --limit 25`
- Annual/restructure catalog audit CLI: `npm run audit:catalog -- [--mode annual|restructure] [--category "<name>"] [--validate diffs/<file>.json]`
- Backup-first catalog apply CLI: `npm run apply:catalog -- --plan diffs/<file>.json [--apply]`

## Architecture & Invariants

- **Strict multi-user isolation:** Every authenticated endpoint derives `userId` exclusively from the HMAC-SHA256 verified session token (`requireSession`). Never trust client-supplied `userId` or `email`.
- **Single-RPC bootstrap:** `appBootstrap(token, knownCatalogHash)` returns `me`, all years of the user's `charities` + `donations`, and `catalog` (omitted when `knownCatalogHash` matches) so year/tab switches are 0 ms in-memory.
- **Sheets concurrency & date safety:** All mutating sheet operations run under `withScriptLock` + `SpreadsheetApp.flush()`. All `donation_date` values read from Sheets are normalized through `formatDateYmd()` so JS `Date` objects never leak raw GMT strings into UI or `<input type="date">`.
- **Batched optimistic writes:** All client donation saves and deletes (single cash/item, basket checkout/edit, bulk upload, single & drop-off deletes) apply optimistically with ref-counted per-record locking and flow serially (`maxConcurrent = 1`) through `DonationWriteQueue` → `donationSaveBatch` (max 50/batch, 1 lock, 1 bulk write) with `expectedUpdatedAt` optimistic concurrency conflict detection and partial-chunk rollback.
- **Untouched legacy tabs:** `2022`, `2023`, `2025`, `2026`, and `Lookup` are read-only archive tabs never modified by the web app.
- **Apps Script V8 has no `URL` global & `DriveApp` rejects `drive.file`:** Never use `new URL(...)`, `new URLSearchParams(...)`, or `DriveApp` (while `appsscript.json` uses `drive.file` without full `drive`) in `src/server/` or `src/shared/` — enforced by `tests/appsScriptTripwire.test.ts`. Use pure anchored regexes for URLs and `createDriveRestService()` (Drive v3 REST via `UrlFetchApp` + `ScriptApp.getOAuthToken()`, tagging app-owned root/user folders with `appProperties`) for Drive receipts.
- **Drive receipt isolation & mobile PDF rendering:** Uploaded `drive:` receipts must be verified inside the app-owned `CharityTrack Receipts/<userId>` (`appProperties.charityTrackRoot === 'true'`) before streaming or trashing; linked Google Drive URL streaming (`drive.readonly`) is restricted to `user.role === 'admin'`. Mobile PDFs render inline to `<canvas>` via `PdfCanvasViewer` (on-demand PDF.js) because Android Chromium/Brave does not render `blob:` PDFs in `<iframe>`.

## UI & Style Rules (Pinned by `tests/styleTripwire.test.ts`)

- **Design tokens everywhere:** All cards, buttons, inputs, modals, and badges use shared classes from `src/client/ui.ts` and semantic CSS variables in `src/client/styles.css` supporting Light, Dark, and Follow System themes. Living guide: `docs/style-guide.md`.
- **No `backdrop-blur` on modals:** Causes GPU scroll-flashing over iframes and long lists; use solid translucent overlays (`ui.modalBackdrop`) + body scroll lock + `overscroll-contain`.
- **No `window.confirm` / `window.alert`:** Destructive actions must use the styled in-app `ConfirmDeleteModal`.
- **Switches, not checkboxes, for on/off settings:** Toggle settings use a real accessible switch control.
- **Standard SVG icons (`src/client/components/Icons.tsx`):** Never use raw Unicode glyphs (`✕`, `▾`, `▸`) for UI controls.

## Release Flow

- Non-trivial changes (50+ non-test lines, UI changes, or auth/data/concurrency paths) go on a feature branch, pass `npm test`, `npm run typecheck`, `npm run build`, and a fresh code review before merging to `main`.
- Pushing/merging to `main` triggers `.github/workflows/deploy.yml`, which runs tests, builds, pushes to the pinned Apps Script deployment, and deploys `dist-pages/` (`dist/index.html` + all `src/client/public/*` PWA assets: `manifest.webmanifest`, `icon-*.png`, `favicon.ico`) to Cloudflare Pages (`https://charitytrack.hughesplex.uk`). Keep `build.copyPublicDir: false` in `vite.config.ts` so non-Apps-Script public files never pollute `dist/` before `clasp push`. Always watch the Actions run until green.

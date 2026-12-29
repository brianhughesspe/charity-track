# CharityTrack — Session Handoff

**>> NEXT**
No open local branches, no open PRs, no pending fixes, and `200/200` Vitest tests green. Next session starts clean on `main` (`https://charitytrack.hughesplex.uk` live and verified through `e234445`):
- **Immediate / optional follow-ups:**
  1. Address any additional real-world user feedback from Brian's mom/sister using the updated Guide, Bulk Upload, optimistic deletes/saves, and receipt uploads.
  2. Optional housekeeping: prune the 11 already-merged remote `origin/feat/*` and `origin/fix/*` branches on GitHub (left untouched per policy until Brian asks).
  3. **Annual / future tooling:** Re-run `npm run audit:catalog -- --mode annual` once per tax year to refresh FMVs and catch stale items; test multi-user onboarding edge cases with another Google account if needed.
- Key files for context: `CLAUDE.md`, `src/client/writeQueue.ts`, `src/server/receipts.ts`, `src/shared/bulkMatcher.ts`, `docs/style-guide.md`.

---

## 2026-12-29 — Valuation Guide Restructure, Non-Tech UX Overhaul, Bulk Matcher Upgrades, Optimistic Write Queue & Drive v3 REST Receipts

### Shipped & Verified Live (`main` through `e234445`, PRs #1–#11)
- **Valuation Guide Restructure & Reusable Audit CLI (PR #1 `ad0cb73` + live Sheet restructure `audit-2026-12-29`):**
  - Added Col N `Display Category`, 3-level browse tree, and reusable annual/restructure catalog audit & backup-first apply CLIs (`npm run audit:catalog`, `npm run apply:catalog`).
  - Applied the 5-slice audited restructure to the live `Valuation Guide` tab (1,113 active rows, full `Valuation Guide Legacy` backup tab preserved).
- **Non-Tech-Friendly UX & Donations Flow (PR #2 `e28e3e0`, PR #3 `5ab209a`):**
  - Forgiving Valuation Guide search (possessives, plural/singular, word order, clear-search / back-to-categories affordance).
  - Removed the confusing Donations search bar in favor of filters + prominent top **+ Log Donation** button (`Donate Items`, `Donate Cash`, `Paste a List`), matching the extended `+ Donate` FAB; added direct basket Delete with confirmation and total-quantity preview parity.
- **Bulk Upload Matching, Basket Paste & Auto-Combine (PR #4 `4023888`, PR #5 `dbe3bc6`, PR #6 `619d211`, PR #7 `6116658`, `39465ec`, PR #9 `8dc7ea9`):**
  - Grouped match dropdown (`Best guess` / `Other guesses`), inline per-row `Search Guide` & `Browse categories`, empty Donations `Paste a List` CTA, and charity pre-selection only when exactly 1 active charity exists.
  - Upgraded matcher with bidirectional synonyms (`blouse`↔`shirt`, `robe`↔`bathrobe`, `henley`, `polo`, `fleece`, `cami`, etc.), demographic-only match guard (`"women's robe"` → `Bathrobe`), spelled-out leading quantities (`"three men's hoodies"`, `"two dozen mugs"`) with compound guards (`"three piece men's suit"`), `-ie`/`-ies` plurals, and slash-variant scoring (`Sweatshirt / Fleece Pullover` beats `Hoodie`).
  - Unified `+ Add Items` chooser (`Pick from Valuation Guide` vs `Paste a List`) inside `BasketCheckoutModal`, live merge pills (`Updates qty (2 → 5)` / `Combines (prev → next)`) with `> 10,000` overflow guard across both basket-paste and standalone Bulk Upload.
- **Inline Basket Item Changer & PDF Layout/Contrast (PR #8 `647e3d8`):**
  - Added inline **Change** item picker on every `BasketCheckoutModal` line (`replaceBasketLineCatalogItem` / `replaceBasketLineCustomName`).
  - Removed whitespace-causing outer charity `page-break-inside: avoid` in `pdfTemplate.ts` (added repeating `thead` + `tr` break guards) and upgraded title & Grand Total banners to high-contrast dark-on-light-mint.
- **Unified Optimistic Saves/Deletes & Serialized Write Queue (PR #10 `8bd92fc`):**
  - Routed all donation saves and deletes (single cash/item, basket checkout/edit, bulk upload, single & drop-off deletes) through one shared `runOptimisticDonationBatch` + serialized FIFO `DonationWriteQueue` (`maxConcurrent = 1`, 50-row chunking, edit isolation, partial-chunk `BatchWriteError` rollback, ref-counted per-record locks, deferred post-idle `CONFLICT`/`NOT_FOUND` refresh, `temp-charity-*` resolution, `beforeunload` & live-ref PDF export guards, and synchronous modal double-submit guards).
  - Removed duplicated single-save code and unused `api.donationSave`/`api.donationDelete` client wrappers.
- **Drive v3 REST Receipts Under `drive.file` Scope (PR #11 `e234445`):**
  - Replaced `DriveApp` in `src/server/receipts.ts` with `createDriveRestService()` (`UrlFetchApp.fetch` + `ScriptApp.getOAuthToken()`), fixing `DriveApp.createFolder` permission errors with zero scope widening and zero manual OAuth re-authorization.
  - Added `appProperties` folder tagging/verification (`charityTrackRoot` / `charityTrackUserFolder`), `PropertiesService` root-folder ID caching, binary `multipart/related` uploads, gated Workspace PDF exports, 15 MB pre-download size check, and a `DriveApp` scope tripwire in `tests/appsScriptTripwire.test.ts`.
  - Confirmed working live by Brian (`200/200` Vitest tests green, deploy run `52614591245` green).
- **Global rule saved:** Added *"Reuse existing functionality first — minimize slop"* to `C:\Users\Brian\.gemini\config\plugins\claude-skills\rules\claude.md`.

---

## 2026-12-28 — Donation Basket Storefront, 3-Layer Accordion, Multi-Receipts, Admin Promotion & Standalone PWA

### Shipped & Verified Live (`main` through `f820c1f`)
- **Apps Script V8 tripwire (`3f72e92`):** Added `tests/appsScriptTripwire.test.ts` forbidding `new URL(` and `new URLSearchParams(` in `src/server/` and `src/shared/`.
- **Unified Donation Basket & Guide Storefront (`d08fe03` → `e879781`):**
  - Replaced the "Add Goods" modal with the Valuation Guide Storefront: direct `+ High $X` / `+ Med $Y` pickers on every Guide row, inline `+ Custom` drawer, sticky Basket Bar (hiding `SpeedDialFab` on Guide when active), and unified `BasketCheckoutModal` for both creating new drop-offs and reopening/editing existing drop-offs under the same `batchId`.
  - Embedded `$` `CurrencyInput` (auto `.00` on blur), `High | Med` pills (no 3rd `Custom` button), and `0`-qty checkout state (stays dimmed with explicit Trash delete; drops/deletes on save).
  - Non-destructive Col 19 (`batch_id`) header upgrade, atomic `donationSaveBatch(token, inputs, deleteIds)` under one `ScriptLock`, `\n`-delimited multi-receipts (max 10) with indexed `receiptGetFile`, Drive receipt refcount guard across delete/save/batch, and comma-separated labels in annual PDFs.
  - 3-Layer Donations Accordion (`Charity Header + Donate` → `Expandable Goods Basket / Standalone Cash` → `Item Breakdown`), mobile Hero card gated to `Donations` tab, slim `DonationModal` (Cash add/edit + single-item Goods edit with live Valuation Guide typeahead & `Edit full basket →`), and 4-level cascading Admin Catalog Promotion (`Category → Sub1 → Sub2 → Sub3`).
- **Guide Scroll, Full Category Paths, Standalone PWA & DoorDash Picker (`5e4a04b` → `f820c1f`):**
  - Removed nested `max-h` scrolling on the full-page Valuation Guide and added bottom clearance above the sticky Basket Bar.
  - Saved full normalized `Category › Sub1 › …` paths in `donation.category`, displayed them across Checkout and Donations Layer 3 (with active-first, ambiguity-safe legacy lookup), and enriched Layer 2 collapsed previews with `(Subcategory)` via word-tokenized deduplication.
  - Added standalone PWA `manifest.webmanifest`, `192×192` / `512×512` / maskable PNG icons, dynamic `theme-color` matching `TopBar` (`#0f172a` dark / `#ffffff` light), and `viewport-fit=cover` + `env(safe-area-inset-*)` edge-to-edge header/footer/FAB/modal padding (`63bd7c3`).
  - Upgraded the Valuation Guide storefront picker (`f820c1f`) so High & Med FMV stay permanently visible beside DoorDash-style `+` / `− # +` steppers, each item card displays a live per-item quantity & dollar sum (`getGuideItemSummary`), and desktop (`lg+`) locks Sum (`124px`), High (`220px`), and Med (`220px`) columns to fixed widths with zero layout shift (`147/147` tests green).
  - Verified live by Brian on Android standalone PWA (header seamless, Option A picker confirmed good).

---

## 2026-12-28 — Initial Build, Live Launch & Mobile Polish

### Shipped & Verified Live (`main` through `20565de`)
- **Live URL:** https://charitytrack.hughesplex.uk (Cloudflare Pages custom domain on `hughesplex.uk`, zero Apps Script banner).
- **Bound Google Sheet (`Charitable Donations`):** `16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`
  - 2025 FMV merge applied to `Valuation Guide` (`Effective High`/`Effective Medium` via `=MAX`, 45 net-new items appended).
  - Legacy `2022`–`2026` pre-seeded into `Users`, `Charities`, `Donations`, `Catalog_Suggestions` (9 charities, 157 donations, 18 Drive Smart Chip receipt links backfilled); legacy tabs untouched.
- **Pinned Apps Script Web App Deployment ID:** `AKfycbxLyTUPD6hotIPjwdni_4dbmk6eaww5HQqcURdYwWsL1ndBf0EJPaL-OyAYZqUGA0jw`
- **CI/CD:** `.github/workflows/deploy.yml` auto-runs `npm test` (95/95 Vitest tests), `npm run typecheck`, `npm run build`, `clasp@3 push --force` + pinned deployment update, and Cloudflare Pages deploy on every push to `main`.
- **Core App Features:**
  - Direct same-tab Google OAuth 2.0 Code flow to `https://charitytrack.hughesplex.uk` + HMAC-SHA256 30-day session tokens + `ALLOW_SIGNUPS` admin kill-switch.
  - Single-RPC `appBootstrap` + `localStorage` caching + serialized `DonationWriteQueue` → `donationSaveBatch` (50/batch) + `expectedUpdatedAt` conflict detection.
  - Goods & Cash donations, Valuation Explorer + Search, ProPublica 501(c)(3) + EIN search, BLS CPI-U refresh, Custom Item Suggestions, Bulk Add auto-matcher, and annual HTML-table PDF receipt export.
- **Mobile & UX Polish (`5ba932b` → `20565de`):**
  - Option A mobile layout (emerald Hero card with clickable Goods/Cash filters, 3-tab bottom nav, expandable `SpeedDialFab`), Light/Dark/System theme toggle, centralized tokens (`src/client/ui.ts`), custom SVG icons (`Icons.tsx`), `Switch.tsx`, `ConfirmDeleteModal.tsx`, `BrandLogo` + `favicon.ico`.
  - Full-screen (`100dvh`) mobile modals with pinned header/footer + scrollable body, reordered Donations filter bar with A–Z `CharityMultiSelect`, **+ Donate** button on Charity cards, cleaner `<select>` chevrons app-wide, optimistic updates with targeted per-row rollback across all mutations, login spinner, and smooth indeterminate sweeping top sync bar.
  - Native inline mobile PDF receipt viewing via `PdfCanvasViewer` (on-demand PDF.js `<canvas>` rendering) + Apps Script `drive.readonly` streaming with strict multi-user folder isolation and pure-regex Drive URL parsing (no `new URL(` in Apps Script V8). Verified working live on Brian's Android phone (`20565de`).
- **Tooling:** Indexed in SpannerCG with `.git/hooks/post-commit` & `post-merge` auto-sync hooks.

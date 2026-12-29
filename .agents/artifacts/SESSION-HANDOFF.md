# CharityTrack — Session Handoff

**>> NEXT**
No open branches, no pending fixes, and no failing tests. Next session starts clean on `main` (`https://charitytrack.hughesplex.uk` live and verified):
- **Backlog — Valuation Guide Audit, Restructuring & AI Cleanup:**
  1. **Hierarchy flattening & display labels:** Separate browse/navigation taxonomy from display category/item labels so every item shows clean, meaningful context everywhere (e.g., `Men's Clothing › Dress Shirt`) without overly deep redundant levels.
  2. **Correctness & staleness audit:** Audit existing items for weird/ambiguous/outdated entries (e.g., `Automotive Accessories › Bra` — likely an old front-end car bra — and wildly outdated Digital Cameras).
  3. **AI-assisted catalog review:** Run an AI review pass across categories for cleanup, deduplication, modern item additions, and FMV sanity checks.
- **Other potential next steps:** Testing multi-user onboarding with a second Google account, or annual tax-season enhancements.
- Key files for context: `CLAUDE.md`, `docs/specs/2026-12-28-donation-basket-and-promotion-design.md`, `docs/style-guide.md`.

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

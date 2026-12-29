# CharityTrack — Session Handoff

**>> NEXT**
No open branches, no pending fixes, and no failing tests. Next session starts clean on `main` (`https://charitytrack.hughesplex.uk` live and verified):
- Start by asking Brian what feature or polish he wants to tackle next (e.g., testing multi-user onboarding with a second Google account, adding a tripwire test forbidding `new URL(` in `src/server` & `src/shared`, or annual tax-season enhancements).
- Key files for context: `CLAUDE.md`, `docs/specs/2026-12-28-charity-track-design.md`, `docs/style-guide.md`.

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

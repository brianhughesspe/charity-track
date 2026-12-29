# CharityTrack Living Style Guide

All UI surfaces, controls, and colors are centralized in `src/client/styles.css` (CSS variables) and `src/client/ui.ts` (shared Tailwind token classes).

## Theme Modes
- `light`, `dark`, and `system` (default), persisted in `localStorage` under `charitytrack_theme_v1`.
- Applied synchronously in `index.html` `<head>` before first paint to prevent light/dark flash.

## Core Token Surfaces
- **Canvas:** `bg-slate-50 dark:bg-slate-950`
- **Card / Panel:** `ui.card` (`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm`)
- **Subtle Surface:** `ui.surfaceSubtle` (`bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80`)
- **Modal Backdrop:** `ui.modalBackdrop` (`fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-0 sm:p-4` — no `backdrop-blur`)
- **Primary CTA:** `ui.btnPrimary` (`bg-emerald-600 hover:bg-emerald-700 text-white`)
- **Secondary Button:** `ui.btnSecondary` (`border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200`)
- **Danger Button:** `ui.btnDanger` (`bg-rose-600 hover:bg-rose-700 text-white`)

## Shared Interactive Components
- **`CurrencyInput` (`src/client/components/CurrencyInput.tsx`):** Embedded `$` prefix, `inputMode="decimal"`, right-aligned `tabular-nums`, sanitizes to max 2 fractional digits while typing, and auto-formats `.00` on blur. Used across all dollar fields (Basket FMV, Custom Item FMV, Cash Amount, Bulk Add FMV, Admin Promote FMV).
- **`ReceiptField` (`src/client/components/ReceiptField.tsx`):** Multi-receipt attachment component (up to 10 receipts per donation/basket; PDF/image upload with >2 MB JPEG compression + Drive URL/filename paste).
- **`BasketCheckoutModal` (`src/client/components/BasketCheckoutModal.tsx`):** Unified full-screen mobile / centered desktop modal powering both new Goods drop-off checkout and reopening existing drop-offs (`batchId` preserved). Keeps `0`-qty rows visible until Save with an explicit Trash remove button; uses 2-pill `High | Med` condition controls (no clickable `Custom` pill — custom prices highlight automatically).
- **`DonationModal` (`src/client/components/DonationModal.tsx`):** Slim modal for `Add Cash` and quick single-item `Edit` (Goods edits include live inline Valuation Guide typeahead + category-tree-only browse + `"Edit full basket →"` shortcut).

## Mobile & Responsive Layout
- Top bar: `BrandLogo` + `CharityTrack`, compact Year dropdown, **Export** button, Account Avatar.
- Single compact emerald **Hero Summary Card** on `< sm` rendered **only on the Donations tab** (`Charities` and `Guide` start directly below `TopBar`); 3-card KPI grid on `sm+` across all tabs.
- **Donations Tab:** 3-layer accordion (`Charity + Donate` → `Goods Drop-Off Basket / Cash Gift + Multi-Receipts + Edit Basket` → `Item Breakdown`). Auto-expands matching baskets during search.
- **Valuation Guide Tab:** Direct `+ High` / `+ Med` pickers on every row — stacked 2-column grid on `< sm`, single compact horizontal row with aligned `128px` pills on `sm+`. Sticky dark Basket Bar sits above mobile bottom nav and temporarily hides `SpeedDialFab` while non-empty.
- Fixed 3-tab bottom navigation (`Donations`, `Charities`, `Guide` with live basket count badge) on `< sm` + expandable Speed-Dial FAB (`Add Goods`, `Add Cash`, `Add Charity`, `Bulk Add`).

# CharityTrack Living Style Guide

All UI surfaces, controls, and colors are centralized in `src/client/styles.css` (CSS variables) and `src/client/ui.ts` (shared Tailwind token classes).

## Theme Modes
- `light`, `dark`, and `system` (default), persisted in `localStorage` under `charitytrack_theme_v1`.
- Applied synchronously in `index.html` `<head>` before first paint to prevent light/dark flash.

## Core Token Surfaces
- **Canvas:** `bg-slate-50 dark:bg-slate-950`
- **Card / Panel:** `ui.card` (`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm`)
- **Subtle Surface:** `ui.surfaceSubtle` (`bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80`)
- **Modal Backdrop:** `ui.modalBackdrop` (`fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4` — no `backdrop-blur`)
- **Primary CTA:** `ui.btnPrimary` (`bg-emerald-600 hover:bg-emerald-700 text-white`)
- **Secondary Button:** `ui.btnSecondary` (`border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200`)
- **Danger Button:** `ui.btnDanger` (`bg-rose-600 hover:bg-rose-700 text-white`)

## Mobile Layout (Approved Option A)
- Top bar: BrandLogo + `CharityTrack`, compact Year dropdown (`2026`), **Export** button (Export icon + label), Account Avatar.
- Single compact emerald **Hero Summary Card** on `< sm` (`Total Deductible` + `Goods`/`Cash` split chips); 3-card KPI grid on `sm:+`.
- Full-width Search input in Donations filter bar; collapsible charity headers with animated expand/collapse.
- Fixed 3-tab bottom navigation (`Donations`, `Charities`, `Guide`) on `< sm` + expandable Speed-Dial FAB (`+` → Add Donation, Add Charity, Bulk Add Donations).

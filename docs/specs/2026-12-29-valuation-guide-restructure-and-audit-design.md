# CharityTrack — Valuation Guide Restructuring, Display Labels & Reusable AI Audit Design

**Date:** 2026-12-29
**Owner:** Brian (`brian.hughesspe@gmail.com`)
**Repository:** `charity-track`

---

## 1. Purpose, Constraints & Success Criteria

### Purpose
Overhaul CharityTrack's legacy ItsDeductible-derived `Valuation Guide` (`1,937` active rows across `22` top-level categories and `546` leaf folders up to 4 levels deep) into a **pruned, modernized ~800–1,200-item catalog** that is fast to browse, unambiguous everywhere an item appears (Guide, Search, Basket Checkout, Donations accordion, Bulk Upload, and annual Tax PDFs), and backed by a **reusable annual AI review & audit CLI** for ongoing yearly maintenance.

### Constraints
- **Zero breaking changes to historical data:** Existing `Donations` rows (`126` legacy goods rows + any rows storing `›`-delimited paths) and untouched legacy archive tabs (`2022`, `2023`, `2025`, `2026`, `Lookup`) must continue loading, displaying, editing, and exporting to PDF without manual migration.
- **Additive sheet columns only (`A–M` untouched):** Columns `A–M` keep their exact indices so formulas (`=IF(AND(F2="",H2=""),"",MAX(F2,H2))`), `src/server/bls.ts`, `scripts/refresh-valuations.ts`, and in-flight deployments never break during rollout.
- **Backup before any sheet rewrite:** The one-time restructure must snapshot all `1,937` original rows verbatim to a read-only `Valuation Guide Legacy` tab and verify its row count before modifying `Valuation Guide`.
- **Apps Script V8 runtime compatibility:** Zero `new URL(` or `new URLSearchParams(` in `src/server/` or `src/shared/` (pinned by `tests/appsScriptTripwire.test.ts`).
- **UI & style invariants:** Shared tokens in `src/client/ui.ts`, Light/Dark/System theme parity, zero `backdrop-blur` on modals, zero `window.confirm`/`window.alert`, custom SVG icons in `Icons.tsx` (pinned by `tests/styleTripwire.test.ts`).
- **Strict admin authorization:** `adminReloadCatalogCache` and `adminResolveSuggestion` derive caller identity and admin role exclusively via `requireAdmin(token)`.

### Success Criteria
1. `Valuation Guide` adds **Col N (`Display Category`)**, read into `CatalogItem.displayCategory` with automatic fallback to `formatCatalogPath(item)` when blank (zero-downtime deploy before data migration).
2. Apps Script cache bumps to `catalog_v2_*` and `computeCatalogHash` (`v2:`) hashes item names, paths, `displayCategory`, prices, `active`, and `lastUpdated` so clients invalidate `localStorage` immediately after any catalog rename, restructure, or audit write.
3. Every UI surface separates **browse navigation** (`Category › Sub1 › Sub2`, max 3 levels for `Clothing & Accessories`, 1–2 levels everywhere else) from **display context** (`Display Category`, e.g., `Men's Clothing`, `Bedding & Linens`, `Automotive`):
   - Guide folder browsing displays clean `item.item` only.
   - Guide Search, `DonationModal` typeahead, `BasketCheckoutModal`, `DonationsTab` Layer 3, `BulkUploadModal`, and Tax PDFs display/save concise `Display Category`.
   - `DonationsTab` Layer 2 collapsed previews append `(<Display Category>)` **only** when the item name appears in multiple active display categories (e.g., `Dress Shirt (Men's Clothing)`), leaving unique items clean (`Fitted Sheet (Queen)`, `Blender`).
4. `AdminPanel` caps suggestion promotion at 3 browse levels (removes Level 4), writes blank cells instead of repeating parent names, includes an editable auto-suggested `Display Category` field, updates the default CPI-U exclude list to `Electronics, Computers & Office`, and adds a one-click **Reload Guide from Sheet** action (`adminReloadCatalogCache`).
5. `src/shared/catalogAudit.ts`, `scripts/audit-catalog.ts` (`npm run audit:catalog`), and `scripts/apply-catalog-audit.ts` (`npm run apply:catalog`) provide a deterministic, schema-validated audit & apply pipeline supporting both the one-time `--mode restructure` overhaul and reusable `--mode annual` yearly reviews.
6. After human approval of `diffs/catalog-audit-<date>.md`, applying the restructure produces a clean, sorted ~800–1,200-row `Valuation Guide` with zero duplicate `(Display Category, Item)` pairs, zero unqualified fragment names, zero obsolete 90s/00s clutter, modern everyday additions, verified formulas, and an intact `Valuation Guide Legacy` snapshot tab.

---

## 2. Phase 1: Sheet Schema, Caching & App Architecture

### 2.1 `Valuation Guide` Sheet Schema (Additive Col N)
Columns `A–M` remain in place; **Col N (col 14)** is added:

| Col | Header | Role |
|---|---|---|
| `A` (1) | `Category` | Browse level 1 (one of 18 target top-level categories) |
| `B` (2) | `Subcategory 1` | Browse level 2 (blank when category has direct items — never repeats `Category`) |
| `C` (3) | `Subcategory 2` | Browse level 3 (used only for `Clothing & Accessories`; blank elsewhere) |
| `D` (4) | `Subcategory 3` | Deprecated (blank on restructured/promoted rows; still read if present on legacy rows) |
| `E` (5) | `Item` | Clean, human-readable item name (e.g., `Flannel Shirt`, `Fitted Sheet (Queen)`) |
| `F`–`I` (6–9) | `High Value`, `Medium Value`, `2025 High`, `2025 Medium` | Unchanged historical/2025 FMV columns |
| `J`–`K` (10–11) | `Effective High`, `Effective Medium` | `=IF(AND(F{r}="",H{r}=""),"",MAX(F{r},H{r}))` / `MAX(G{r},I{r})` |
| `L` (12) | `Active` | Boolean (`TRUE` / `FALSE`) |
| `M` (13) | `Last Updated` | Tag (e.g., `audit-2026-12`, `promoted`, `cpi-2027`, `ai-comp-YYYY-MM-DD`) |
| `N` (14) | `Display Category` | Concise display category label (e.g., `Men's Clothing`, `Bedding & Linens`, `Automotive`) |

### 2.2 Data Types, Server Reading & Caching
- **`src/shared/types.ts` & `scripts/refresh-valuations.ts`:**
  - Add `displayCategory: string` to `CatalogItem`.
  - Add `displayCategory?: string` to `PromoteSuggestionPayload`.
  - Update `scripts/refresh-valuations.ts` to read Col N (`'Valuation Guide'!A1:N`) into `CatalogItem.displayCategory` so strict typecheck stays green.
- **`src/server/catalog.ts`:**
  - Widen `readCatalogFromSheet` column bound from `13` to `14`; parse `displayCategory = numCols >= 14 ? String(row[13] ?? '').trim() : ''`.
  - Extend `CompactCatalogRow` tuple with element 14 (`displayCategory: string`).
  - Bump Apps Script `CacheService` keys from `catalog_v1_meta` / `catalog_v1_chunk_` → `catalog_v2_meta` / `catalog_v2_chunk_` so old cached tuples never deserialize against the new schema.
- **`src/server/api.ts`:**
  - Upgrade `computeCatalogHash(items)` to `v2:` hashing all UI-visible fields (`rowIndex`, `category`, `sub1`, `sub2`, `sub3`, `displayCategory`, `item`, `effectiveHigh`, `effectiveMedium`, `active`, `lastUpdated`) using a deterministic 32-bit FNV-1a string/number accumulator.
  - Add `handleAdminReloadCatalogCache(token, deps)`: verifies `requireAdmin(token)`, calls `invalidateCatalogCache(deps.cache)`, reads fresh `getCatalogItems(true, ss, deps.cache)`, and returns `{ catalogHash, activeCount, totalCount }`. Expose as `adminReloadCatalogCache` in `src/server/index.ts` and `src/client/api.ts`.
  - Update `handleAdminResolveSuggestion` (`promote` action):
    - Ensure Col N header `'Display Category'` exists if missing (`vgSheet.getRange(1, 14, 1, 1)`).
    - Stop padding empty `sub1`/`sub2`/`sub3` with repeated parent labels; write clean `''` for unused levels (`sub3` always `''` on new promotions).
    - Compute `displayCategory = sanitizeSheetCell(payload?.displayCategory?.trim() || suggestDisplayCategory(category, sub1, sub2))`.
    - Append 14 columns: `[category, sub1, sub2, '', itemName, '', '', high, medium, high, medium, true, 'promoted', displayCategory]`.

### 2.3 Shared Display, Search & Matching Helpers (`src/shared/catalogTree.ts`, `src/client/donationGroups.ts`)
- **`formatCatalogDisplayCategory(item)` (`src/shared/catalogTree.ts`):**
  - Returns `item.displayCategory.trim()` if non-empty; otherwise falls back to `formatCatalogPath(item)`.
- **`suggestDisplayCategory(category, sub1, sub2)` (`src/shared/catalogTree.ts`):**
  - Deterministic helper used by Admin Promote and the audit validator to suggest a default `Display Category`:
    - `Clothing & Accessories` + `Men's` → `Men's Clothing` (same for `Women's`, `Boys'`, `Girls'`, `Baby & Toddler`, `Maternity`; `Footwear` → `Footwear`; `Accessories` → `Clothing Accessories`).
    - `Toys, Hobbies & Gaming` + `Video Gaming` → `Video Gaming`.
    - `Furniture & Home Decor` → `Furniture & Decor`.
    - Default → trimmed `category`.
- **`searchCatalogItems(items, query, limit)` (`src/shared/catalogTree.ts`):**
  - Include `item.displayCategory` in the searchable haystack alongside `item.item`, `item.category`, and `item.path`.
  - Rank exact/startsWith item matches first, followed by multi-token matches spanning `displayCategory + item` (so searching `"men's dress shirt"` or `"bedding queen"` ranks accurately).
- **`buildCatalogMatchIndex` & `findCatalogMatchForDonation` (`src/shared/catalogTree.ts`):**
  - Add `byDisplayCatAndName` (`${displayCategory.toLowerCase()}|${nameKey}`) as the first exact lookup layer (checked active-first, then inactive) before `byPathAndName` and `byCatAndName`, so saved donations with `category = "Men's Clothing"` resolve unambiguously back to their `CatalogItem` on basket reopen or single-item edit.
- **`buildDonationCatalogLookup` & `formatDonationPreviewLabel` (`src/client/donationGroups.ts`):**
  - `buildDonationCatalogLookup(catalog)` maps to `formatCatalogDisplayCategory(c)` (instead of raw 4-level `formatCatalogPath`) and builds `ambiguousItemNames: Set<string>` containing lowercased active item names that appear under **2 or more distinct `displayCategory` values** (e.g., `dress shirt`, `jeans`, `sneakers`, `pajama set`).
  - `formatDonationPreviewLabel(itemName, category, ambiguousItemNames?)`:
    - If `category` contains `›` (legacy saved multi-segment path): preserve existing word-tokenized deepest-segment behavior.
    - Otherwise, if `category` is non-empty **and** `ambiguousItemNames?.has(nameKey)` (and the category's key words aren't already in `itemName`): return `${name} (${category})` (e.g., `Dress Shirt (Men's Clothing)`).
    - Otherwise: return clean `name` (e.g., `Fitted Sheet (Queen)`, `Blender`, `Car Hood Bra`).

### 2.4 Client UI Updates
- **`CatalogExplorer.tsx`:** Browse mode shows `item.item` only; Search mode shows `item.item` with `formatCatalogDisplayCategory(item)` underneath.
- **`guideBasket.ts` & `BasketCheckoutModal.tsx`:** Save `formatCatalogDisplayCategory(catalogItem)` into `BasketItem.category` and `DonationInput.category`; Checkout displays clean `itemName` + `category`.
- **`DonationModal.tsx`:** Typeahead results, selected-item match banner, and saved `form.category` use `formatCatalogDisplayCategory(item)`.
- **`BulkUploadModal.tsx` & `src/shared/bulkMatcher.ts`:** Auto-matched bulk rows store `formatCatalogDisplayCategory(best.item)` and display it in the review table.
- **`DonationsTab.tsx`:** Passes `lookup.ambiguousItemNames` into `formatBasketPreview` for Layer 2; Layer 3 displays `resolveDonationCategoryPath(d, lookup)` (concise `Display Category`).
- **`AdminPanel.tsx` & `src/client/catalogPromote.ts`:**
  - Cap cascading pickers at 3 levels (`Category`, `Subcategory 1`, `Subcategory 2`); remove `+ Add Subcategory 3 (level 4)` and `sub3` UI state.
  - Add editable **Display Category** text input, auto-updated from `suggestDisplayCategory` until the admin manually edits it; warn (non-blocking or inline validation) if `(displayCategory, itemName)` already exists in active catalog.
  - Update default `excludeText` for CPI-U refresh to `'Electronics, Computers & Office'`.
  - Add a **Valuation Guide Cache** card/action with a **Reload Guide from Sheet** button calling `api.adminReloadCatalogCache(token)` and triggering `onCatalogMutated()`.

---

## 3. Target Taxonomy, Naming Standard & Cleanup Rules

### 3.1 Consolidated 18 Top-Level Categories & Browse Depth

| Depth | Top-Level Categories | Browse Structure |
|---|---|---|
| **3 levels max (1)** | `Clothing & Accessories` | `Men's`, `Women's`, `Boys'`, `Girls'`, `Baby & Toddler`, `Maternity` → `Shirts & Tops`, `Pants & Shorts`, `Outerwear`, `Dresses & Suits`, `Activewear & Sleepwear`; plus 2-level `Footwear` and `Accessories` |
| **2 levels (15)** | `Appliances & Housekeeping`, `Automotive`, `Baby & Kids Gear`, `Bedding & Linens`, `Books, Movies & Music`, `Computers & Office`, `Electronics`, `Furniture & Home Decor`, `Health & Beauty`, `Kitchen & Dining`, `Lawn, Garden & Patio`, `Pet Supplies`, `Sporting Goods`, `Tools & Hardware`, `Toys, Hobbies & Gaming` | 3–8 clean, well-sized subcategories per category (collapsing 30 tiny 1–3 item sports folders into ~8 groups: `Fitness & Weights`, `Cycling & Scooters`, `Camping & Outdoors`, `Golf`, `Team Sports`, `Racket & Court Sports`, `Water & Snow Sports`, `Yard & Rec Games`; folding 4 legacy electronics categories into `Electronics`: `TVs & Home Audio`, `Cameras & Photo`, `Headphones & Portable Audio`, `Phones & Mobile`, `Smart Home & Streaming`) |
| **1 level / direct (2)** | `Luggage & Bags`, `Musical Instruments` | Direct item lists (~10–20 items each, zero sub-folders) |

### 3.2 Naming & `Display Category` Rules
- **Self-contained item names:** No bare adjectives, sizes, or materials (`Queen`, `King`, `Flannel`, `Leather`, `Tank`, `Two-Piece`, `Small`, `Medium`, `Large`, `Bra`). Every item name must be immediately understandable when paired with its `Display Category` (e.g., `Fitted Sheet (Queen)`, `Flannel Shirt`, `Scuba Tank`, `Two-Piece Suit`, `Two-Piece Swimsuit`, `Leather Jacket`).
- **Concise `Display Category`:**
  - Clothing & Footwear: `Men's Clothing`, `Women's Clothing`, `Boys' Clothing`, `Girls' Clothing`, `Baby & Toddler Clothing`, `Maternity Clothing`, `Footwear`, `Clothing Accessories`.
  - Other categories: short domain label (`Bedding & Linens`, `Kitchen & Dining`, `Electronics`, `Computers & Office`, `Video Gaming`, `Furniture & Decor`, `Sporting Goods`, `Baby Gear`, `Tools & Hardware`, `Automotive`, `Appliances & Housekeeping`, `Books, Movies & Music`, `Health & Beauty`, `Lawn & Patio`, `Luggage & Bags`, `Musical Instruments`, `Pet Supplies`, `Toys & Hobbies`).
- **Uniqueness invariant:** Every active `(Display Category, Item)` pair is strictly unique (case-insensitive).

### 3.3 Retirement, Merge, Addition & FMV Sanity Criteria
- **Retire:** Obsolete 1990s/2000s hardware and relics — VCRs, Laserdisc/MiniDisc/Cassette players, Video Tape Rewinders, Slide Projectors, Caller ID boxes, Answering Machines, PDAs, legacy memory cards (`CompactFlash`, `SmartMedia`, `xD`, `Memory Stick` — 36 rows), 38 individual iPod SKU rows, 90s retro console AC power supplies, CRT TVs, car CD changers, car hood bras.
- **Merge:** Fold all 2025-merge orphan duplicates (`Movie` vs `Movies`, `Digital Camera` vs `Digital Cameras`, `Men's Suit`, `Women's Suit`, `Winter Scarf`, `Blanket`, `Washer`, `Bicycle Helmet`, `Barbie`, `Stroller`, `Bottle Sterilizer`) into their canonical groups, and collapse bloated hardware matrices (34 PC/Apple laptop & desktop variants, 32 TV variants) into 2–4 clean modern tiers.
- **Add (~40–60 high-frequency modern items):** Air Fryer, Instant Pot / Electric Pressure Cooker, Espresso Machine, Stand Mixer, Robot Vacuum, Cordless Stick Vacuum, Air Purifier, Smart Speaker / Smart Display, Streaming Device (Roku / Apple TV), Tablet / iPad, Smartwatch, E-Reader, Wireless Earbuds, Noise-Cancelling Headphones, Portable Bluetooth Speaker, Mesh Wi-Fi Router, Portable Power Bank, Standing Desk, Monitor Arm, Current/Prev-Gen Game Console & Controller, Pickleball Paddle, Paddleboard, Balance Bike, Booster Seat, Weighted Blanket, Cast Iron Dutch Oven, etc.
- **FMV sanity:** Used US thrift/resale FMV (Salvation Army / Goodwill / ItsDeductible-aligned — never new retail), `High >= Medium >= $0.50`, `High <= $5,000`. Preserve reasonable existing 2025-merged values; flag any FMV change `> 50%` or any item `> $250` for explicit human approval.

---

## 4. Phase 2: Reusable AI Audit Pipeline & Safe Sheet Apply Flow

### 4.1 Shared Audit Schema, Validator & Report Renderer (`src/shared/catalogAudit.ts`)
Pure TypeScript module (zero IO, Apps-Script-safe, fully unit-tested in `tests/catalogAudit.test.ts`):

```ts
export type CatalogAuditMode = 'restructure' | 'annual';

export type CatalogAuditAction =
  | {
      action: 'keep';
      sourceRowIndex: number;
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale?: string;
      approved?: boolean;
    }
  | {
      action: 'merge';
      sourceRowIndices: number[]; // >= 2 original rows collapsed into 1
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale: string;
      approved?: boolean;
    }
  | {
      action: 'retire';
      sourceRowIndex: number;
      reason: string;
      approved?: boolean;
    }
  | {
      action: 'add';
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale: string;
      approved?: boolean;
    };

export interface CatalogAuditPlan {
  version: 1;
  mode: CatalogAuditMode;
  generatedAt: string;
  sourceRowCount: number;
  sourceChecksum: string; // deterministic hash of live rowIndex + item + effectiveHigh
  actions: CatalogAuditAction[];
}
```

**Deterministic validation rules (`validateCatalogAuditPlan(sourceItems, plan)`):**
1. **Checksum & bounds:** Every referenced `sourceRowIndex` must exist in `sourceItems`.
2. **Accountability (`restructure` mode):** Every active row in `sourceItems` must appear in **exactly one** `keep`, `merge`, or `retire` action (errors on missing or duplicate source rows). In `annual` mode, untouched rows implicitly stay unchanged; duplicate references to the same source row still error.
3. **Taxonomy hygiene:** `category`, `displayCategory`, and `item` non-empty; `sub1` cannot equal `category` and `sub2` cannot equal `sub1` (case-insensitive); `sub2` cannot be non-empty when `sub1` is blank; max depth 3 (`sub3` not permitted); `sub2` allowed only under `Clothing & Accessories` (configurable allowlist).
4. **Uniqueness:** Resulting active catalog cannot contain duplicate `(displayCategory.toLowerCase(), item.toLowerCase())` pairs.
5. **Fragment anti-pattern check:** Flags unqualified single-word size/material/ambiguous item names (`Queen`, `King`, `Twin`, `Full`, `Small`, `Medium`, `Large`, `Flannel`, `Leather`, `Cotton`, `Two-Piece`, `Bra`, `Tank`, `Regular`, `Standard`, `Deluxe`) as validation warnings/flags.
6. **FMV bounds & flags:** Hard error if `mediumValue < 0.50`, `highValue < mediumValue`, or `highValue > 5000`. Marks `flagged = true` (requiring `approved: true` before `--apply`) when:
   - `highValue > 250`, OR
   - `keep`/`merge` shifts `highValue` by `> 50%` from the source row's (or merged rows' max) `effectiveHigh`.
7. **Markdown Report (`renderCatalogAuditReport`):** Emits summary statistics (before/after active count, kept/renamed/moved, merged, retired, added, flagged count) plus grouped category tables so the full plan is reviewable in a single file (`diffs/catalog-audit-<date>.md`).

### 4.2 Reusable Annual Audit CLI (`scripts/audit-catalog.ts`, `npm run audit:catalog`)
- **Flags:**
  - `--mode restructure | annual` (default `annual`)
  - `--category "<name>"` (optional single-category filter)
  - `--validate diffs/<plan>.json` (validates an existing/edited JSON plan against live `Valuation Guide` and regenerates its `.md` report without calling Gemini)
- **Gemini API generation (when `--validate` is omitted):**
  - Requires `GEMINI_API_KEY`; reads live `Valuation Guide` via `gsheets readonly read ... --json`; iterates category by category calling `@google/genai` (`gemini-2.5-flash` with Google Search grounding for FMV sanity checks and retry on malformed JSON), validates via `validateCatalogAuditPlan`, and writes `diffs/catalog-audit-<date>.json` and `diffs/catalog-audit-<date>.md`.
- **In-session one-time audit compatibility:** During Phase 2, we can audit all 22 categories in-session, write the structured `CatalogAuditPlan` JSON to `diffs/catalog-audit-2026-12-29.json`, and run `npm run audit:catalog -- --validate diffs/catalog-audit-2026-12-29.json` so the exact same validator and Markdown report pipeline governs both the one-time restructure and every future annual Gemini CLI run.

### 4.3 Safe Sheet Apply CLI (`scripts/apply-catalog-audit.ts`, `npm run apply:catalog`)
- **Flags:** `--plan diffs/<file>.json` (dry-run by default), `--apply` (actually mutates Sheet), `--backup-tab "<name>"` (optional override; default `'Valuation Guide Legacy'`).
- **Pre-flight safety gates (both modes):**
  1. Reads live `Valuation Guide` via `gsheets readonly read`.
  2. Verifies `computeSourceChecksum(liveItems) === plan.sourceChecksum` (aborts on drift so stale plans never clobber edits).
  3. Runs `validateCatalogAuditPlan(liveItems, plan)` — aborts on any hard error or any `flagged` entry missing `approved: true`.
- **`restructure` mode apply sequence:**
  1. Verifies backup tab name (`Valuation Guide Legacy`) does **not** already exist (`gsheets readonly list-sheets`); aborts if it does to prevent overwriting an existing snapshot.
  2. Creates `Valuation Guide Legacy` (`gsheets mutate add-sheet`) and writes all original live rows verbatim in chunked `gsheets mutate batch` calls (`~250` rows/chunk); reads back row count to confirm 100% snapshot integrity before touching `Valuation Guide`.
  3. Sorts the resulting active rows by `(category, sub1, sub2, item)` and writes header `A1:N1` + rows `A2:N<newLastRow>` to `Valuation Guide` in chunked batches, preserving `=IF(AND(F{r}="",H{r}=""),"",MAX(F{r},H{r}))` and `=IF(AND(G{r}="",I{r}=""),"",MAX(G{r},I{r}))` formulas. Audited High/Medium values are written to `H{r}`/`I{r}`; original `F{r}`/`G{r}` values are preserved on single-source `keep` rows **only** when `F{r} <= highValue` and `G{r} <= mediumValue` (otherwise left blank — originals remain verbatim in `Valuation Guide Legacy`) so `Effective High`/`Effective Medium` always evaluates exactly to the audited FMV.
  4. Clears trailing legacy rows `A<newLastRow+1>:N<oldLastRow>` only after all new rows succeed.
  5. Post-write verification readback: checks `Valuation Guide` row count, header `A1:N1`, and scans evaluated `Effective High`/`Effective Medium` cells for zero `#REF!`, `#NAME?`, `#ERROR!`, or `NaN` values.
- **`annual` mode apply sequence:**
  1. Applies targeted in-place `gsheets mutate batch` writes: sets `L{r} = FALSE` and `M{r} = audit-YYYY-MM-DD` for `retire`; updates `A:E`, `H:I`, `M`, `N` on modified `keep` rows (and clears `F{r}`/`G{r}` if they exceed the newly approved `highValue`/`mediumValue` so `=MAX` evaluates to the approved FMV); appends approved `add` rows with `J:K` formulas and Col N `Display Category`.
  2. Prints a concise summary reminding the admin to click **Reload Guide from Sheet** in `AdminPanel`.

---

## 5. Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation |
|---|---|---|
| Add Col N (`Display Category`) instead of shifting `A–M` | Legacy Col D (`Subcategory 3`) stays blank in the raw sheet | Zero breaking shifts for sheet formulas, `bls.ts`, `refresh-valuations.ts`, or mid-deploy clients; Admin Promote hides Level 4 cleanly |
| Save concise `Display Category` (`Men's Clothing`) in `donation.category` | Two identically named items in different sub-folders of the same `Display Category` would collide on lookup | Hard uniqueness invariant on active `(Display Category, Item)` enforced in `validateCatalogAuditPlan` + duplicate check in Admin Promote |
| Bump cache key to `catalog_v2_*` and hash full item content in `computeCatalogHash` (`v2:`) | First load after deploy forces a fresh catalog payload (~100 KB) for each client | One-time bootstrap cost (~300 ms); prevents stale labels/taxonomy from sticking in `localStorage` indefinitely |
| Smart Layer 2 disambiguation (append `(Display Category)` only when item name exists in 2+ display categories) | Slightly more logic than unconditional parentheticals | Pure, unit-tested function in `donationGroups.ts`; keeps unique items (`Fitted Sheet (Queen)`) clutter-free while disambiguating `Dress Shirt (Men's Clothing)` |
| Consolidate 22 categories → 18 and allow 3 levels only for `Clothing & Accessories` | Changes familiar browse paths and collapses granular hardware model matrices | Full category-by-category Markdown report reviewed by Brian before `--apply`; `Valuation Guide Legacy` preserves all 1,937 original rows intact |
| Rewrite `Valuation Guide` active-only in `restructure` mode + clear trailing rows | Partial failure mid-write could leave sheet half-updated | Snapshot & verify complete `Valuation Guide Legacy` tab *before* any write to `Valuation Guide`; write all new rows before clearing trailing rows; run post-write readback verification |
| Out-of-band CLI writes to Sheets don't trigger Apps Script `CacheService` invalidation | Changes could lag up to 6 hours behind Apps Script's cache TTL | Add `adminReloadCatalogCache` RPC + **Reload Guide from Sheet** button in `AdminPanel` for immediate cache refresh |
| Reusable annual Gemini API audit CLI (`npm run audit:catalog`) | LLM responses can occasionally return malformed JSON or retail-inflated prices | Per-category retry + strict `validateCatalogAuditPlan` bounds/flags (`>50%` swing or `>$250`) + mandatory human review of `diffs/catalog-audit-<date>.md` before `--apply` |

---

## 6. Testing & Verification Strategy

- **Unit & contract tests (Vitest, `npm test`):**
  - `tests/catalogTree.test.ts`: `formatCatalogDisplayCategory`, `suggestDisplayCategory`, `displayCategory` search matching/ranking, `findCatalogMatchForDonation` matching `displayCategory|itemName` active-first without breaking legacy `›` or blank rows.
  - `tests/donationGroups.test.ts`: `buildDonationCatalogLookup` returning `displayCategory` + `ambiguousItemNames`, `formatDonationPreviewLabel` disambiguating duplicate names (`Dress Shirt (Men's Clothing)`) while keeping unique items (`Fitted Sheet (Queen)`) clean, plus legacy `›` fallback.
  - `tests/catalogCache.test.ts` & `tests/api.test.ts`: 14-column `readCatalogFromSheet`, `catalog_v2` compact serialization round-trip, `computeCatalogHash` v2 detecting rename/`displayCategory` changes, `adminReloadCatalogCache` admin-only guard + cache invalidation, `adminResolveSuggestion` writing clean empty sub-levels + Col N `Display Category`.
  - `tests/catalogPromote.test.ts`: 3-level cap, auto-suggested & manually overridden `displayCategory`, duplicate `(displayCategory, item)` detection.
  - `tests/catalogAudit.test.ts`: all validation gates (source checksum, 100% accountability in `restructure` mode, duplicate `(displayCategory, item)` rejection, depth/adjacent-repeat rejection, fragment warnings, FMV bounds & `>50%`/`>$250` flagging, Markdown report rendering).
  - Existing tripwires: `tests/appsScriptTripwire.test.ts` (covers `src/shared/catalogAudit.ts` too) and `tests/styleTripwire.test.ts`.
- **Typecheck & build:** `npm run typecheck` and `npm run build` must pass cleanly.
- **Rollout verification:**
  1. Merge Phase 1 PR to `main` and watch `.github/workflows/deploy.yml` until green.
  2. Run Phase 2 audit, review `diffs/catalog-audit-2026-12-29.md` with Brian, apply with `--apply`, verify `Valuation Guide Legacy` (1,937 rows) and `Valuation Guide` readback, click **Reload Guide from Sheet**, and verify Guide browsing, Search, Checkout, Donations, and PDF export live on `https://charitytrack.hughesplex.uk`.

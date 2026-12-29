# Valuation Guide Restructuring, Display Labels & Reusable AI Audit Implementation Plan

> **For agentic workers:** Use inline-hybrid execution (recommended — controller implements coupled/UI tasks inline, delegates self-contained modules to fast subagents, runs fresh tiered review before merge) or `subagent-driven-development` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separate Valuation Guide browse taxonomy from concise display labels (`Display Category`, Col N), upgrade caching/hash invalidation and Admin tooling, and build a schema-validated reusable AI audit & safe Sheet apply pipeline for the one-time catalog restructure and future annual reviews.

**Architecture:** Additive Col N (`Display Category`) preserves `A–M` sheet compatibility for zero-downtime deploy ahead of data restructuring. Shared pure helpers in `src/shared/catalogTree.ts` and `src/shared/catalogAudit.ts` enforce display-label fallback, smart Layer 2 disambiguation, and 100% source-row accountability before any Sheet write.

**Tech Stack:** TypeScript, Preact, Tailwind CSS, Vitest, Google Apps Script V8 (`dist/Code.js`), `@google/genai`, `gsheets` CLI, `tsx`.

**Estimate:** 2–3 h for Phase 1 (code PR + tests + review + deploy), ~1–1.5 h for Phase 2 (22-category live audit + Brian review + `--apply` + live verification).

**Spec:** `docs/specs/2026-12-29-valuation-guide-restructure-and-audit-design.md`

**Facts:** `docs/plans/2026-12-29-valuation-guide-restructure-and-audit-facts.md`

---

## Global Constraints

- Zero breaking changes to existing `Donations` rows (`126` legacy blank-category rows and any `›`-path rows) or untouched legacy tabs (`2022`, `2023`, `2025`, `2026`, `Lookup`).
- Columns `A–M` of `Valuation Guide` keep exact indices; `Display Category` is additive Col N (col 14).
- Zero `new URL(` or `new URLSearchParams(` in `src/server/` or `src/shared/` (`tests/appsScriptTripwire.test.ts`).
- All Admin endpoints enforce `requireAdmin(token)` — never trust client-supplied role/identity.
- UI uses shared tokens from `src/client/ui.ts`, supports Light/Dark/System themes, zero `backdrop-blur`, zero `window.confirm`/`window.alert`, SVG icons only (`tests/styleTripwire.test.ts`).
- Sheet apply CLI is dry-run by default (`--apply` required), snapshots `Valuation Guide Legacy` before mutating `Valuation Guide` in `restructure` mode, and refuses to overwrite an existing backup tab.

---

## Review Focus

1. **First load after Phase 1 deploy (Col N absent in live Sheet):** `readCatalogFromSheet` receives 13 columns, sets `displayCategory: ''`, and `formatCatalogDisplayCategory` falls back cleanly to `formatCatalogPath(item)` with zero empty badges or broken lookups (pinned in Task 1 & Task 2).
2. **Stale `localStorage` catalog after Sheet rename/restructure without changing prices or row count:** `computeCatalogHash` v2 hashes `item`, `category`, `sub1`, `sub2`, `sub3`, and `displayCategory` so any label-only edit produces a distinct hash (pinned in Task 2).
3. **`=MAX(F,H)` overriding audited FMV reductions:** When an audit lowers an item's FMV below legacy `F{r}`/`G{r}`, `apply-catalog-audit.ts` clears `F{r}`/`G{r}` (originals stay verbatim in `Valuation Guide Legacy`) so `Effective High`/`Medium` evaluates strictly to the audited FMV (pinned in Task 5 & Task 6).
4. **Cleared or whitespace-only `Display Category` in Admin Promote:** Clearing the Display Category input in `AdminPanel` must not silently persist blank or whitespace; validation either rejects empty Display Category or explicitly auto-fills only before manual edit — cleared required field fails validation with an inline error (pinned in Task 4 & Task 2).
5. **Reopening a saved basket or editing a single donation whose `category` is concise `Display Category` (`Men's Clothing`) vs legacy `›` path (`Clothing › Men's › Shirts`) vs blank:** `findCatalogMatchForDonation` resolves `displayCategory|itemName` first without mis-matching ambiguous names across categories or hijacking custom items (pinned in Task 1 & Task 3).

---

## Entry Paths

| Entry path | Expected behavior | Pinning test |
|---|---|---|
| First bootstrap after Phase 1 deploy (Sheet has 13 cols, no Col N) | `readCatalogFromSheet` returns `displayCategory: ''`; UI falls back to `formatCatalogPath`; `catalogHash` starts with `v2:` | `tests/catalogCache.test.ts` (`readCatalogFromSheet_missingColN`), `tests/api.test.ts` (`computeCatalogHash_v2`) |
| Re-bootstrap after Sheet label/displayCategory edit (same row count & prices) | `catalogHash` changes → `appBootstrap` returns fresh `catalog` | `tests/api.test.ts` (`appBootstrap_invalidates_on_displayCategory_change`) |
| Admin clicks **Reload Guide from Sheet** in `AdminPanel` | `adminReloadCatalogCache` verifies admin (non-admin throws `FORBIDDEN`), clears `catalog_v2` cache, reloads from Sheet, triggers `onCatalogMutated` | `tests/api.test.ts` (`adminReloadCatalogCache_auth_and_reload`) |
| Admin promotes suggestion (auto-suggested vs edited vs cleared `Display Category`) | Writes 3-level clean empty sub-levels + Col N `Display Category`; warns on duplicate `(displayCategory, item)`; rejects cleared empty `Display Category` | `tests/catalogPromote.test.ts`, `tests/api.test.ts` (`adminResolveSuggestion_colN_and_clean_subs`) |
| User searches Guide / DonationModal typeahead / Bulk Upload | Matches tokens across `displayCategory` + `item`; displays `formatCatalogDisplayCategory(item)` | `tests/catalogTree.test.ts`, `tests/bulkMatcher.test.ts` |
| User adds Guide item to Basket → saves → reopens Basket or single-item Edit | Stores `displayCategory` in `donation.category`; reopen matches exact `CatalogItem` via `byDisplayCatAndName` | `tests/guideBasket.test.ts` |
| Donations Layer 2 collapsed preview & Layer 3 breakdown (new `displayCategory` + legacy `›` + legacy blank) | Layer 2 appends `(Men's Clothing)` for ambiguous `Dress Shirt`, omits for unique `Fitted Sheet (Queen)`; legacy `›` rows preserve existing behavior | `tests/donationGroups.test.ts` |
| CLI `npm run apply:catalog` (dry-run vs `--apply`, restructure vs annual) | Dry-run mutates nothing; `--apply` enforces checksum, validation, approved flags, and non-existent backup tab before any write | `tests/catalogAudit.test.ts` |

---

## Absence Matrix (External Sheet & Audit Plan Reads)

| Absent / partial condition | Ruling | Pinning test |
|---|---|---|
| Live Sheet missing Col N (`Display Category`) during read | Degraded run: `displayCategory = ''`, UI falls back to `formatCatalogPath` | `tests/catalogCache.test.ts` |
| Apps Script `catalog_v2` chunk missing/evicted | Hold cache, rebuild full catalog from Sheet | `tests/catalogCache.test.ts` |
| `apply-catalog-audit`: live `Valuation Guide` checksum differs from `plan.sourceChecksum` | **Hold (abort, zero writes)** — print drift message | `tests/catalogAudit.test.ts` (`verifyPlanAgainstLive_checksumMismatch`) |
| `apply-catalog-audit`: plan contains any validation error or unapproved `flagged` action | **Hold (abort, zero writes)** — list errors/flagged items | `tests/catalogAudit.test.ts` (`checkApplyReadiness_blocksFlagged`) |
| `apply-catalog-audit` (`restructure`): backup tab `Valuation Guide Legacy` already exists | **Hold (abort, zero writes)** — refuse to overwrite existing snapshot | `tests/catalogAudit.test.ts` (`planBackupSafety_refusesExistingTab`) |
| `apply-catalog-audit` (`restructure`): snapshot readback row count != original row count | **Hold (abort before touching `Valuation Guide`)** | `scripts/apply-catalog-audit.ts` + pure check in `tests/catalogAudit.test.ts` |
| `audit-catalog` (Gemini API): malformed JSON or missing source rows in category response | Retry batch once; never write partial unvalidated plan without marking error | `tests/catalogAudit.test.ts` (`validateCatalogAuditPlan_missingSourceRow`) |

---

## Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation | Task / Test |
|---|---|---|---|
| Additive Col N (`Display Category`) keeping `A–M` untouched | Col D (`Subcategory 3`) stays blank on new rows | Zero breaking formula/script shifts; Admin Promote removes Level 4 UI | Task 2, Task 4 |
| Save concise `Display Category` in `donation.category` | Same item name in two sub-folders of one `Display Category` would collide | Hard uniqueness error on `(displayCategory, item)` in `validateCatalogAuditPlan` + duplicate check in Admin Promote | Task 4, Task 5 (`tests/catalogAudit.test.ts`, `tests/catalogPromote.test.ts`) |
| Bump cache keys to `catalog_v2_*` + full-content `computeCatalogHash` (`v2:`) | One-time ~100 KB catalog re-fetch per client after deploy | Prevents stale taxonomy/labels in `localStorage` indefinitely | Task 2 (`tests/catalogCache.test.ts`, `tests/api.test.ts`) |
| Smart Layer 2 disambiguation via `ambiguousItemNames` | Slightly more lookup state in `DonationCatalogLookup` | Pure, unit-tested helper keeps unique items clean and disambiguates duplicates (`Dress Shirt (Men's Clothing)`) | Task 3 (`tests/donationGroups.test.ts`) |
| Clear legacy `F`/`G` when audited FMV is lower than legacy `F`/`G` | Loses old higher number in `Valuation Guide` cell | Originals preserved verbatim in `Valuation Guide Legacy`; `=MAX(F,H)` always evaluates strictly to audited FMV | Task 5, Task 6 (`tests/catalogAudit.test.ts`) |
| Add `adminReloadCatalogCache` + AdminPanel button | Extra RPC entry point | Gated by `requireAdmin(token)`; lets CLI/manual Sheet edits take effect immediately instead of waiting 6h TTL | Task 2, Task 4 (`tests/api.test.ts`) |
| Reusable `--mode annual` + `--validate` in `scripts/audit-catalog.ts` | Two CLI paths to keep aligned | Both modes share exact same `src/shared/catalogAudit.ts` schema, validator, and Markdown renderer | Task 5, Task 6 (`tests/catalogAudit.test.ts`) |

---

## Task Order

- **Task 1** (Sequential foundation): `src/shared/types.ts`, `src/shared/catalogTree.ts`, `scripts/refresh-valuations.ts`, and existing `CatalogItem` test fixtures. Produces `CatalogItem.displayCategory`, `formatCatalogDisplayCategory`, `suggestDisplayCategory`, updated `searchCatalogItems` & `findCatalogMatchForDonation`.
- **Parallel wave after Task 1:**
  - **Task 2** (Server Col N, `catalog_v2` cache, hash v2, `adminReloadCatalogCache`, clean 3-level Promote write): `src/server/catalog.ts`, `src/server/api.ts`, `src/server/index.ts`, `src/client/api.ts`.
  - **Task 3** (Client display labels & smart Layer 2 disambiguation): `src/client/donationGroups.ts`, `src/client/guideBasket.ts`, `src/shared/bulkMatcher.ts`, `src/client/components/{CatalogExplorer,BasketCheckoutModal,DonationModal,BulkUploadModal,DonationsTab}.tsx`.
  - **Task 5** (Pure Catalog Audit schema, validator, row-builder & Markdown report): `src/shared/catalogAudit.ts`, `tests/catalogAudit.test.ts`.
- **Sequential tail:**
  - **Task 4** (after Task 2): `src/client/catalogPromote.ts`, `src/client/components/AdminPanel.tsx` (consumes `api.adminReloadCatalogCache` + `suggestDisplayCategory`).
  - **Task 6** (after Task 5): `scripts/audit-catalog.ts`, `scripts/apply-catalog-audit.ts`, `package.json`, `CLAUDE.md`.
- **Final gate (Phase 1):** Full `npm test`, `npm run typecheck`, `npm run build`, code review on PR branch, merge to `main`, watch `.github/workflows/deploy.yml` until green.
- **Phase 2 (Post-deploy data execution):** Run 22-category audit → validate & render `diffs/catalog-audit-2026-12-29.md` → Brian review/sign-off → `npm run apply:catalog -- --plan diffs/catalog-audit-2026-12-29.json --apply` → click **Reload Guide from Sheet** → live verification.

---

### Task 1: Core `displayCategory` Types, Helpers, Search & Donation Matching

**Runs:** sequential first (foundation for Tasks 2, 3, 4, 5)

**Files:**
- Modify: `src/shared/types.ts:95-145`
- Modify: `src/shared/catalogTree.ts:33-294`
- Modify: `scripts/refresh-valuations.ts:82-126,173-176,215-218`
- Modify (test fixtures): `tests/aiRefresh.test.ts`, `tests/bulkMatcher.test.ts`, `tests/catalogPromote.test.ts`, `tests/catalogTree.test.ts`, `tests/clientState.test.ts`, `tests/cpi.test.ts`, `tests/donationGroups.test.ts`, `tests/guideBasket.test.ts`

**Interfaces:**
- Produces:
  - `CatalogItem.displayCategory: string`
  - `PromoteSuggestionPayload.displayCategory?: string`
  - `formatCatalogDisplayCategory(item: Pick<CatalogItem, 'category' | 'sub1' | 'sub2' | 'sub3' | 'path' | 'displayCategory'>): string`
  - `suggestDisplayCategory(category: string, sub1?: string, sub2?: string): string`
  - `CatalogMatchIndex` updated with `byDisplayCatAndName` exact active-first matching

- [ ] **Step 1: Write failing tests** in `tests/catalogTree.test.ts`:
  - `formatCatalogDisplayCategory_usesDisplayCategoryOrFallsBackToPath`: returns trimmed `displayCategory` when present; falls back to `formatCatalogPath(item)` when blank.
  - `suggestDisplayCategory_mapsClothingAndGeneralCategories`: maps `Clothing & Accessories` + `Men's` + `Shirts & Tops` → `"Men's Clothing"`, `Footwear` → `"Footwear"`, `Accessories` → `"Clothing Accessories"`, `Toys, Hobbies & Gaming` + `Video Gaming` → `"Video Gaming"`, `Furniture & Home Decor` → `"Furniture & Decor"`, and defaults other categories to trimmed `category`.
  - `searchCatalogItems_matchesDisplayCategoryTokens`: query `"men's dress shirt"` matches `{ item: 'Dress Shirt', displayCategory: "Men's Clothing", category: 'Clothing & Accessories', sub1: "Men's" }`.
  - `findCatalogMatchForDonation_matchesDisplayCategoryExactFirst`: donation `{ itemName: 'Dress Shirt', category: "Men's Clothing" }` matches the Men's row unambiguously even when `Boys' Clothing` also has `Dress Shirt`, and still resolves legacy `›` paths and blank categories without hijacking custom items.

- [ ] **Step 2: Run focused test to verify failure**
  Run: `npx vitest run tests/catalogTree.test.ts`
  Expected: FAIL (`formatCatalogDisplayCategory` / `suggestDisplayCategory` not exported).

- [ ] **Step 3: Implement minimal changes**
  - `src/shared/types.ts`: add `displayCategory: string;` to `CatalogItem` (after `path: string[];`) and `displayCategory?: string;` to `PromoteSuggestionPayload`.
  - `src/shared/catalogTree.ts`:
    - Export `formatCatalogDisplayCategory(item)` (returns `item.displayCategory?.trim() || formatCatalogPath(item)`).
    - Export `suggestDisplayCategory(category, sub1 = '', sub2 = '')` per spec §2.3.
    - Add `byDisplayCatAndName: Map<string, CatalogItem[]>` to `CatalogLookupLayer`, populate in `pushToLayer` using `formatCatalogDisplayCategory(item).toLowerCase()`, and check `byDisplayCatAndName` first in `findCatalogMatchForDonation` when `rawCatLower` is non-empty and has no `›`.
    - Include `item.displayCategory` in `searchCatalogItems` haystack and boost combined `displayCategory + ' ' + item.item` token matches above raw path-only matches.
  - `scripts/refresh-valuations.ts`: widen sheet read range `'Valuation Guide'!A1:M` → `'Valuation Guide'!A1:N` and populate `displayCategory: String(row[13] ?? '').trim()` in `buildCatalogItems`.
  - Update `CatalogItem` object literals across the 8 test files to include `displayCategory: ''` (or explicit label where appropriate).

- [ ] **Step 4: Run tests & typecheck**
  Run: `npx vitest run tests/catalogTree.test.ts; npm run typecheck`
  Expected: `tests/catalogTree.test.ts` PASS (Note: `src/server/catalog.ts` will temporarily need `displayCategory: ''` in Task 1 or Task 2 — add `displayCategory: ''` placeholder in `src/server/catalog.ts` `readCatalogFromSheet`/`fromCompact` if running typecheck at Task 1 boundary, or populate full Col N in Task 2 right after; to keep every commit strictly typecheck-green, add `displayCategory: ''` in `src/server/catalog.ts` lines 133/154 in Task 1 so `npm run typecheck` passes on Task 1's commit!).

- [ ] **Step 5: Commit**
  `git commit -m "feat(catalog): add displayCategory field, helpers, and display-aware matching"`

---

### Task 2: Server Col N Read, `catalog_v2` Cache, Content Hash v2 & Admin Reload/Promote RPCs

**Runs:** after Task 1 (parallel with Task 3 and Task 5)

**Files:**
- Modify: `src/server/catalog.ts:11-250`
- Modify: `src/server/api.ts:329-338,1045-1123` (and add `handleAdminReloadCatalogCache`)
- Modify: `src/server/index.ts:10-32,155-178,273-306`
- Modify: `src/client/api.ts:224-260`
- Test: `tests/catalogCache.test.ts`, `tests/api.test.ts`

**Interfaces:**
- Gate (`adminReloadCatalogCache`): only admin endpoint that invalidates and reloads catalog cache on demand; guarded by `requireAdmin(token, deps)` (sibling cache invalidators: `setCatalogItemActive` via `handleAdminToggleCatalogItemActive`, `handleAdminResolveSuggestion`, `handleAdminApplyCpiRefresh` — all already gated by `requireAdmin`).
- Consumes: `CatalogItem.displayCategory`, `suggestDisplayCategory` from Task 1.
- Produces:
  - `handleAdminReloadCatalogCache(token: string, deps?: ApiDeps): { catalogHash: string; activeCount: number; totalCount: number }`
  - `adminReloadCatalogCache(token: string)` Apps Script global + `RPC_DISPATCH` entry + `api.adminReloadCatalogCache(token)` client method.

- [ ] **Step 1: Write failing tests**
  - In `tests/catalogCache.test.ts`:
    - Update existing `catalog_v1_meta` / `catalog_v1_chunk_1` assertions to `catalog_v2_meta` / `catalog_v2_chunk_1`.
    - `readCatalogFromSheet_readsColNDisplayCategoryAndDefaultsEmptyWhenAbsent`: 14-column sheet populates `displayCategory`; 13-column sheet returns `displayCategory: ''`; round-trips through `catalog_v2` cache intact.
  - In `tests/api.test.ts`:
    - `appBootstrap_v2HashInvalidatesOnItemOrDisplayCategoryChange`: mutating only `Item` or `Display Category` (same rowCount, rowIndex, prices, lastUpdated) produces a different `v2:` `catalogHash` and returns fresh `catalog` on next `handleAppBootstrap`.
    - `adminReloadCatalogCache_requiresAdminAndRefreshesCache`: non-admin throws `FORBIDDEN`; admin invalidates cached catalog, reads updated sheet cells, and returns `{ catalogHash, activeCount, totalCount }`.
    - `adminResolveSuggestion_writesCleanSubLevelsAndColNDisplayCategory`: promoting `{ category: 'Clothing & Accessories', sub1: "Men's", sub2: 'Shirts & Tops', itemName: 'Oxford Shirt', highValue: 18, mediumValue: 12 }` writes `['Clothing & Accessories', "Men's", 'Shirts & Tops', '', 'Oxford Shirt', '', '', 18, 12, 18, 12, true, 'promoted', "Men's Clothing"]` and ensures Col N header `'Display Category'`; explicit `displayCategory` overrides default; explicit whitespace-only `displayCategory` throws `VALIDATION_ERROR`.

- [ ] **Step 2: Run focused tests to verify failure**
  Run: `npx vitest run tests/catalogCache.test.ts tests/api.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement minimal server & client RPC changes**
  - `src/server/catalog.ts`:
    - Change `CACHE_META_KEY = 'catalog_v2_meta'` and `CACHE_CHUNK_PREFIX = 'catalog_v2_chunk_'`.
    - Append `string // displayCategory` as element 14 of `CompactCatalogRow`, update `toCompact` & `fromCompact`.
    - Widen `readCatalogFromSheet` line 111 `Math.min(Math.max(sheet.getLastColumn(), 9), 14)` and read `displayCategory = numCols >= 14 ? String(row[13] ?? '').trim() : ''`.
  - `src/server/api.ts`:
    - Upgrade `computeCatalogHash` (lines 329–337) to FNV-1a (`2166136261`) over `rowIndex`, `category`, `sub1`, `sub2`, `sub3`, `displayCategory`, `item`, `effectiveHigh`, `effectiveMedium`, `active`, `lastUpdated`, returning `v2:${items.length}:${acc >>> 0}`.
    - In `handleAdminResolveSuggestion` (`promote` branch, lines 1049–1113): ensure Col N header `'Display Category'`; write clean `rawSub1`, `rawSub2`, `''` (no repeating parent strings); validate if `payload?.displayCategory !== undefined` and trimmed is empty → throw `VALIDATION_ERROR: Display category cannot be empty.`; default to `suggestDisplayCategory(category, rawSub1, rawSub2)`; append 14-column row.
    - Add `handleAdminReloadCatalogCache(token, deps)` calling `requireAdmin`, `invalidateCatalogCache(deps.cache)`, `getCatalogItems(true, ss, deps.cache)`, returning `{ catalogHash: computeCatalogHash(all), activeCount, totalCount }`.
  - `src/server/index.ts` & `src/client/api.ts`: wire `adminReloadCatalogCache` into `RPC_DISPATCH`, global wrapper, and `api`.

- [ ] **Step 4: Run focused tests + Apps Script tripwire**
  Run: `npx vitest run tests/catalogCache.test.ts tests/api.test.ts tests/appsScriptTripwire.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): support Col N displayCategory, catalog_v2 cache, content hash v2, and admin reload RPC"`

---

### Task 3: Client Display Labels & Smart Layer 2 Disambiguation

**Runs:** after Task 1 (parallel with Task 2 and Task 5)

**Files:**
- Modify: `src/client/donationGroups.ts:6-128,222-244`
- Modify: `src/client/guideBasket.ts:7-11,92-104,230-245`
- Modify: `src/shared/bulkMatcher.ts:1-5,232-267`
- Modify: `src/client/components/CatalogExplorer.tsx:3,167-172,214-219`
- Modify: `src/client/components/BasketCheckoutModal.tsx:3,345`
- Modify: `src/client/components/DonationModal.tsx:11,72-76,120-126,350,368`
- Modify: `src/client/components/BulkUploadModal.tsx:9,354,368`
- Modify: `src/client/components/DonationsTab.tsx:265-270`
- Test: `tests/donationGroups.test.ts`, `tests/guideBasket.test.ts`, `tests/bulkMatcher.test.ts`

**Interfaces:**
- Consumes: `formatCatalogDisplayCategory` from Task 1.
- Produces:
  - `DonationCatalogLookup.ambiguousItemNames: Set<string>`
  - `formatDonationPreviewLabel(itemName: string, categoryPath: string, ambiguousItemNames?: Set<string>): string`
  - `formatBasketPreview(items: DonationRecord[], resolveCategoryPath?: (d: DonationRecord) => string, ambiguousItemNames?: Set<string>): string`

- [ ] **Step 1: Write failing tests**
  - `tests/donationGroups.test.ts`:
    - `buildDonationCatalogLookup_usesDisplayCategoryAndTracksAmbiguousNames`: items with `displayCategory` populate lookup with concise display category; `ambiguousItemNames` contains `'dress shirt'` (present in `Men's Clothing` & `Boys' Clothing`) and excludes `'fitted sheet (queen)'` (only in `Bedding & Linens`).
    - `formatDonationPreviewLabel_smartDisambiguatesOnlyAmbiguousItems`: returns `"Dress Shirt (Men's Clothing)"` when `'dress shirt'` is in `ambiguousItemNames`, returns `"Fitted Sheet (Queen)"` without `(Bedding & Linens)` when unique, and preserves legacy `›`-path behavior when `categoryPath` contains `›`.
  - `tests/guideBasket.test.ts`:
    - `stepGuideCatalogTier_savesDisplayCategoryAndReopenMatches`: stepping a catalog item with `displayCategory: "Men's Clothing"` stores `"Men's Clothing"` in `BasketItem.category`, and `loadBasketFromExistingDropOff` resolves it back to the exact `CatalogItem`.
  - `tests/bulkMatcher.test.ts`:
    - `matchBulkLines_populatesDisplayCategory`: matched row sets `category` to `formatCatalogDisplayCategory(best.item)`.

- [ ] **Step 2: Run focused tests to verify failure**
  Run: `npx vitest run tests/donationGroups.test.ts tests/guideBasket.test.ts tests/bulkMatcher.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement display label & smart disambiguation updates**
  - `src/client/donationGroups.ts`: update `buildDonationCatalogLookup` to store `formatCatalogDisplayCategory(c)` and collect `ambiguousItemNames` (active item names seen in 2+ distinct lowercase display categories); update `formatDonationPreviewLabel` and `formatBasketPreview` to accept optional `ambiguousItemNames`.
  - `src/client/guideBasket.ts` (lines 98, 238), `src/shared/bulkMatcher.ts` (lines 244, 262), `src/client/components/CatalogExplorer.tsx` (lines 169, 216), `src/client/components/BasketCheckoutModal.tsx` (line 345), `src/client/components/DonationModal.tsx` (lines 73, 121, 350, 368), `src/client/components/BulkUploadModal.tsx` (lines 354, 368): switch display/saved category from `formatCatalogPath` to `formatCatalogDisplayCategory`.
  - `src/client/components/DonationsTab.tsx` (line 266): pass `catalogLookup.ambiguousItemNames` as 3rd argument to `formatBasketPreview`.

- [ ] **Step 4: Run focused tests + style tripwire**
  Run: `npx vitest run tests/donationGroups.test.ts tests/guideBasket.test.ts tests/bulkMatcher.test.ts tests/styleTripwire.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(ui): display concise Display Category across app and smart-disambiguate basket previews"`

---

### Task 4: Admin Panel 3-Level Promote, Display Category Input, CPI Defaults & Reload Guide

**Runs:** after Task 2 (consumes `api.adminReloadCatalogCache` and `suggestDisplayCategory`)

**Files:**
- Modify: `src/client/catalogPromote.ts:1-168`
- Modify: `src/client/components/AdminPanel.tsx:50-180,208-492,515-605`
- Test: `tests/catalogPromote.test.ts`

**Interfaces:**
- Consumes: `suggestDisplayCategory`, `formatCatalogDisplayCategory`, `api.adminReloadCatalogCache`.
- Produces:
  - Updated `CatalogPromoteDraft` (removes `sub3`/`newSub3`; adds `displayCategory: string`, `displayCategoryTouched: boolean`)
  - `hasActiveCatalogDuplicate(catalog: CatalogItem[], displayCategory: string, itemName: string): boolean`

- [ ] **Step 1: Write failing tests** in `tests/catalogPromote.test.ts`:
  - `inferDefaultCatalogPlacement_capsAtThreeLevelsAndSuggestsDisplayCategory`: infers `category`, `sub1`, `sub2` (never `sub3`) and populates `displayCategory` from `suggestDisplayCategory` (or matched item's `displayCategory`) with `displayCategoryTouched: false`.
  - `buildPromotePayload_validatesRequiredDisplayCategoryAndOmitsSub3`: emits `displayCategory` in payload, omits `sub3`, and returns `{ valid: false }` when `displayCategory` is cleared/whitespace-only.
  - `hasActiveCatalogDuplicate_detectsCaseInsensitiveCollision`: returns `true` for active item matching `(displayCategory, itemName)` case-insensitively and `false` for inactive or different `displayCategory`.

- [ ] **Step 2: Run focused test to verify failure**
  Run: `npx vitest run tests/catalogPromote.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement Admin Promote & Reload Guide updates**
  - `src/client/catalogPromote.ts`: remove `sub3`/`newSub3` from `CatalogPromoteDraft`, add `displayCategory` + `displayCategoryTouched`, export `hasActiveCatalogDuplicate`, validate non-empty `displayCategory` in `buildPromotePayload`.
  - `src/client/components/AdminPanel.tsx`:
    - Remove `showLevel4` state and Subcategory 3 JSX block (lines 51, 101, 116, 229–243, 397–443).
    - Add editable **Display Category \*** text input that auto-updates from `suggestDisplayCategory(resolvedCat, resolvedSub1, resolvedSub2)` whenever `!draft.displayCategoryTouched`, and shows an inline warning when `hasActiveCatalogDuplicate(catalog, draft.displayCategory, draft.itemName)` is true.
    - Update line 56 `excludeText` default to `'Electronics, Computers & Office'`.
    - Add **Valuation Guide Cache** section (styled with `ui.surfaceSubtle`, matching Access Control section) with a **Reload Guide from Sheet** button (`ui.btnSecondary`) calling `api.adminReloadCatalogCache(token)`, invoking `onCatalogMutated()`, and displaying `"Reloaded <activeCount> active Valuation Guide items from Sheet."` in `statusMsg`.

- [ ] **Step 4: Run focused tests + style tripwire + typecheck**
  Run: `npx vitest run tests/catalogPromote.test.ts tests/styleTripwire.test.ts; npm run typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(admin): 3-level promote with Display Category, Reload Guide cache button, and updated CPI defaults"`

---

### Task 5: Pure Catalog Audit Schema, Validator, Sheet Row Builder & Markdown Report

**Runs:** after Task 1 (parallel with Task 2 and Task 3)

**Files:**
- Create: `src/shared/catalogAudit.ts`
- Create: `tests/catalogAudit.test.ts`

**Interfaces:**
- Consumes: `CatalogItem` from Task 1.
- Produces:
  - Types: `CatalogAuditMode`, `CatalogAuditAction`, `CatalogAuditPlan`, `AuditIssue`, `FlaggedAuditEntry`, `CatalogAuditValidationResult`, `RestructuredSheetRow`
  - `TARGET_TOP_CATEGORIES: readonly string[]` (the 18 consolidated categories from spec §3.1)
  - `LEVEL3_ALLOWED_CATEGORIES: readonly string[]` (`['Clothing & Accessories']`)
  - `computeSourceChecksum(items: CatalogItem[]): string`
  - `validateCatalogAuditPlan(sourceItems: CatalogItem[], plan: CatalogAuditPlan): CatalogAuditValidationResult`
  - `checkApplyReadiness(sourceItems: CatalogItem[], plan: CatalogAuditPlan, existingSheetNames: string[], backupTabName?: string): { ok: boolean; blockers: string[]; validation: CatalogAuditValidationResult }`
  - `buildRestructuredSheetRows(sourceItems: CatalogItem[], plan: CatalogAuditPlan, tag: string): unknown[][]` (sorts by `(category, sub1, sub2, item)`, emits 14-col rows with `=IF(AND(F{r}="",H{r}=""),"",MAX(F{r},H{r}))` formulas, clears `F`/`G` whenever legacy `F`/`G` > audited `high`/`medium`)
  - `renderCatalogAuditReport(sourceItems: CatalogItem[], plan: CatalogAuditPlan, validation: CatalogAuditValidationResult): string`

- [ ] **Step 1: Write failing tests** in `tests/catalogAudit.test.ts`:
  - `computeSourceChecksum_detectsItemOrPriceChange`
  - `validateCatalogAuditPlan_restructureRequires100PctAccountability`: errors when any active source row is missing or referenced twice.
  - `validateCatalogAuditPlan_annualAllowsUntouchedRows`: passes when only a subset of rows have actions, still errors on duplicate source refs.
  - `validateCatalogAuditPlan_rejectsDuplicateDisplayCategoryAndItem`: errors on case-insensitive `(displayCategory, item)` collision across `keep`/`merge`/`add`.
  - `validateCatalogAuditPlan_enforcesDepthAndNoAdjacentRepeats`: errors on `sub2` under non-Clothing category, `sub2` with blank `sub1`, or `category === sub1`.
  - `validateCatalogAuditPlan_flagsFragmentsAndLargeFmvSwingsAndHighDollar`: flags bare `'Queen'`/`'Flannel'`/`'Bra'`, flags `>50%` FMV jump, flags `highValue > 250`, hard-errors on `high < medium` or `medium < 0.50` or `high > 5000`.
  - `checkApplyReadiness_blocksOnChecksumMismatchFlaggedOrExistingBackupTab`: covers every Absence Matrix hold row (checksum mismatch, unapproved flag, existing backup tab).
  - `buildRestructuredSheetRows_clearsLegacyFGWhenAuditedFmvLower`: verifies `F`/`G` preserved when `<= audited` and cleared when `> audited`, plus exact row-numbered `=MAX` formulas in `J`/`K` and Col N `Display Category`.
  - `renderCatalogAuditReport_outputsCategoryGroupedMarkdown`: verifies summary counts and sections (Renames/Moves, Merges, Retirements, Additions, Flagged FMVs).

- [ ] **Step 2: Run focused test to verify failure**
  Run: `npx vitest run tests/catalogAudit.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/shared/catalogAudit.ts`**
  Write clean, zero-dependency, Apps-Script-safe pure TypeScript implementing all exported functions and invariants above (no `new URL`).

- [ ] **Step 4: Run focused test + Apps Script tripwire**
  Run: `npx vitest run tests/catalogAudit.test.ts tests/appsScriptTripwire.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(audit): add pure catalog audit validator, sheet row builder, and Markdown report renderer"`

---

### Task 6: Reusable Audit & Safe Sheet Apply CLIs (`scripts/audit-catalog.ts`, `scripts/apply-catalog-audit.ts`)

**Runs:** after Task 5 (consumes `src/shared/catalogAudit.ts`)

**Files:**
- Create: `scripts/audit-catalog.ts`
- Create: `scripts/apply-catalog-audit.ts`
- Modify: `package.json:12-18` (add `audit:catalog` and `apply:catalog` scripts)
- Modify: `CLAUDE.md:7-16` (document new CLI commands)

**Interfaces:**
- Consumes: all exports from `src/shared/catalogAudit.ts`.
- Produces:
  - `npm run audit:catalog -- [--mode annual|restructure] [--category "<name>"] [--validate diffs/<file>.json]`
  - `npm run apply:catalog -- --plan diffs/<file>.json [--backup-tab "Valuation Guide Legacy"] [--apply]`

- [ ] **Step 1: Write CLI scripts**
  - `scripts/audit-catalog.ts`:
    - Reads live `Valuation Guide` (`'Valuation Guide'!A1:N`) via `gsheets readonly read ... --json` (mirroring `scripts/refresh-valuations.ts`).
    - In `--validate <path>` mode: loads plan JSON, runs `validateCatalogAuditPlan(liveItems, plan)`, writes sibling `.md` report via `renderCatalogAuditReport`, prints summary, exits non-zero on hard errors.
    - In Gemini API mode (no `--validate`): requires `GEMINI_API_KEY`, iterates active categories with `@google/genai` (`gemini-2.5-flash` + Google Search grounding + 1 retry on malformed JSON), builds `CatalogAuditPlan` with `sourceChecksum: computeSourceChecksum(liveItems)`, validates, writes `diffs/catalog-audit-<date>.json` and `.md`.
  - `scripts/apply-catalog-audit.ts`:
    - Dry-run by default; requires `--apply` to mutate.
    - Loads live `Valuation Guide` (`A1:N`) + sheet list (`gsheets readonly list-sheets`), calls `checkApplyReadiness(...)` — aborts with exit code 1 if not ok.
    - In `restructure` mode (`--apply`):
      1. Creates `backupTabName` (`gsheets mutate add-sheet`), reads original raw rows with `--value-render-option FORMULA --json` and writes them verbatim in 250-row `gsheets mutate batch` chunks, reads back row count and aborts before touching `Valuation Guide` if count mismatches.
      2. Writes `buildRestructuredSheetRows(...)` (`A1:N<newLastRow>`) in 250-row chunks.
      3. Clears trailing rows `A<newLastRow+1>:N<oldLastRow>` if `newLastRow < oldLastRow`.
      4. Post-write readback verification: reads evaluated `'Valuation Guide'!A1:N` and asserts exact row count, `'Display Category'` at `N1`, and zero `#REF!`/`#NAME?`/`#ERROR!`/`#VALUE!` formula errors in `J`/`K`.
    - In `annual` mode (`--apply`): builds targeted in-place `gsheets mutate batch` ops (`retire` → `L{r}=FALSE, M{r}=tag`; `keep` → update `A:E, H:I, M, N` + clear `F`/`G` if exceeding new FMV; `add` → append 14-col rows with `=MAX` formulas in `J`/`K`), and prints reminder to click **Reload Guide from Sheet**.
  - Add `"audit:catalog": "tsx scripts/audit-catalog.ts"` and `"apply:catalog": "tsx scripts/apply-catalog-audit.ts"` to `package.json`, and list both in `CLAUDE.md`.

- [ ] **Step 2: Smoke-test CLI validation & dry-run + typecheck**
  Run: `npm run typecheck; npm test; npm run build`
  Expected: All Vitest tests PASS, strict typecheck clean, production build clean.

- [ ] **Step 3: Commit**
  `git commit -m "feat(cli): add reusable catalog audit and safe backup-first sheet apply scripts"`

---

## Phase 1 Release Gate & Phase 2 Live Audit Execution

1. **Phase 1 PR & Deploy:**
   - Open PR on feature branch (Tier 2/3 review — touches server catalog/cache/admin RPCs + client display/basket paths), run fresh code review, fix any findings, run full `npm test && npm run typecheck && npm run build`, merge to `main`, and watch `.github/workflows/deploy.yml` until green.
2. **Phase 2 Live 22-Category Audit & Restructure:**
   - Run the structured 22-category audit over the live 1,937-row `Valuation Guide` producing `diffs/catalog-audit-2026-12-29.json`.
   - Validate and render via `npm run audit:catalog -- --validate diffs/catalog-audit-2026-12-29.json` (confirm 0 hard errors, 100% source accountability, ~800–1,200 active items).
   - Present `diffs/catalog-audit-2026-12-29.md` summary & flagged items to Brian for approval/tweaks.
   - Run dry-run (`npm run apply:catalog -- --plan diffs/catalog-audit-2026-12-29.json`), then on Brian's explicit go run `--apply`.
   - Verify `Valuation Guide Legacy` (`1,937` rows) + `Valuation Guide` readback, click **Reload Guide from Sheet** in Admin Panel, and verify live on `https://charitytrack.hughesplex.uk`.

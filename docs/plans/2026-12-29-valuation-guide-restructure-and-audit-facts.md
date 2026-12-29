# Valuation Guide Restructuring & AI Audit — Codebase Facts

**Date:** 2026-12-29
**Spec:** `docs/specs/2026-12-29-valuation-guide-restructure-and-audit-design.md`
**Commands:**
- Full test suite: `npm test` (Vitest)
- Focused test: `npx vitest run tests/<file>.test.ts`
- Typecheck: `npm run typecheck`
- Build: `npm run build`

---

## 1. Live Google Sheet Schema (`Charitable Donations`, ID `16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`)

- **Tab `Valuation Guide` (sheetId `806037371`):** Currently `1,937` active rows (`0` inactive), 13 columns (`A–M`):
  1. `A` (0): `Category`
  2. `B` (1): `Subcategory 1`
  3. `C` (2): `Subcategory 2`
  4. `D` (3): `Subcategory 3`
  5. `E` (4): `Item`
  6. `F` (5): `High Value`
  7. `G` (6): `Medium Value`
  8. `H` (7): `2025 High`
  9. `I` (8): `2025 Medium`
  10. `J` (9): `Effective High` — formula `=IF(AND(F2="",H2=""),"",MAX(F2,H2))`
  11. `K` (10): `Effective Medium` — formula `=IF(AND(G2="",I2=""),"",MAX(G2,I2))`
  12. `L` (11): `Active` — boolean (`TRUE`/`FALSE`)
  13. `M` (12): `Last Updated` — string (`2025-merge`, `promoted`, `cpi-YYYY`, `ai-comp-YYYY-MM-DD`, etc.)
  14. **New additive `N` (13):** `Display Category`
- **Tab `Donations` (sheetId `794574647`):** `157` total rows (`126` goods, all currently blank `category`). Never stores `rowIndex`.
- **Untouched tabs:** `2022`, `2023`, `2025`, `2026`, `Lookup`.

---

## 2. Exact Symbols, Signatures & Anchors

### `src/shared/types.ts`
- `CatalogItem` (lines 95–111):
  ```ts
  export interface CatalogItem {
    rowIndex: number; // 1-based sheet row in Valuation Guide
    category: string;
    sub1: string;
    sub2: string;
    sub3: string;
    path: string[]; // Deduplicated hierarchy path
    item: string;
    highValue: number | null;
    mediumValue: number | null;
    high2025: number | null;
    medium2025: number | null;
    effectiveHigh: number;
    effectiveMedium: number;
    active: boolean;
    lastUpdated: string;
  }
  ```
- `PromoteSuggestionPayload` (lines 136–144): `{ category?, sub1?, sub2?, sub3?, itemName?, highValue?, mediumValue? }`.

### `src/shared/catalogTree.ts`
- `normalizeCatalogPath(category, sub1, sub2, sub3): string[]` (lines 24–31)
- `formatCatalogPath(item): string` (lines 36–45)
- `stripFormulaEscape(value): string` (lines 47–49)
- `CatalogLookupLayer` (lines 51–55): `{ byPathAndName, byCatAndName, byName }`
- `buildCatalogMatchIndex(catalog: CatalogItem[]): CatalogMatchIndex` (lines 90–97)
- `findCatalogMatchForDonation(index, query): CatalogItem | null` (lines 119–169)
- `buildCatalogTree(items: CatalogItem[]): CatalogTreeNode` (lines 189–228)
- `searchCatalogItems(items: CatalogItem[], query: string, limit = 50): CatalogItem[]` (lines 251–294)

### `src/server/catalog.ts`
- Cache constants (lines 11–14):
  ```ts
  const CACHE_META_KEY = 'catalog_v1_meta';
  const CACHE_CHUNK_PREFIX = 'catalog_v1_chunk_';
  const CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
  const MAX_CHUNK_CHARS = 45_000;
  ```
- `CompactCatalogRow` (lines 34–49): 14-element tuple `[rowIndex, category, sub1, sub2, sub3, item, highValue, mediumValue, high2025, medium2025, effectiveHigh, effectiveMedium, activeNum, lastUpdated]`.
- `readCatalogFromSheet(ss)` (lines 106–158): line 111 `const numCols = Math.min(Math.max(sheet.getLastColumn(), 9), 13);`
- `getCatalogItems(includeInactive, ss, cache)` (lines 160–172)
- `invalidateCatalogCache(cache)` (lines 216–230)
- `setCatalogItemActive(rowIndex, active, ss, cache)` (lines 232–249)

### `src/server/api.ts` & `src/server/index.ts` & `src/client/api.ts`
- `computeCatalogHash(items: CatalogItem[]): string` (`src/server/api.ts:329-337`): currently hashes only `rowIndex`, `effectiveHigh`, `active`, and `items[items.length - 1].lastUpdated` with prefix `v1:`.
- `handleAdminResolveSuggestion` (`src/server/api.ts:1045-1114`):
  - Lines 1080–1085 currently pad `sub1 = rawSub1 || category; sub2 = rawSub2 || sub1; sub3 = rawSub3 || sub2;`
  - Lines 1098–1112 append 13 columns (`'promoted'`).
- `RPC_DISPATCH` (`src/server/index.ts:116-177`) and exported Apps Script global wrappers (`src/server/index.ts:273-306`).
- `api` client RPC map (`src/client/api.ts:187-260`).

### Client Consumers of `formatCatalogPath` / Display Labels
- `src/client/donationGroups.ts`:
  - `DonationCatalogLookup` (lines 6–12)
  - `buildDonationCatalogLookup(catalog)` (lines 19–49)
  - `resolveDonationCategoryPath(d, lookup)` (lines 55–83)
  - `formatDonationPreviewLabel(itemName, categoryPath)` (lines 113–128)
  - `formatBasketPreview(items, resolveCategoryPath)` (lines 222–244)
- `src/client/guideBasket.ts`:
  - Line 98: `category: matched ? formatCatalogPath(matched) : rawCat,`
  - Line 238: `category: formatCatalogPath(catalogItem),`
- `src/shared/bulkMatcher.ts`:
  - Line 244 & 262: `category: formatCatalogPath(best.item),`
- `src/client/components/CatalogExplorer.tsx`:
  - Lines 167–171 & 214–218: `{showPath && ... {formatCatalogPath(item)}}` (used only when `isSearching` is true, `renderItemRow(item, true)` at line 318; folder browse passes `showPath = false` at line 397).
- `src/client/components/BasketCheckoutModal.tsx`:
  - Line 345: `const displayPath = cat ? formatCatalogPath(cat) : item.category;`
- `src/client/components/DonationModal.tsx`:
  - Lines 73, 121, 350, 368: `formatCatalogPath(...)`
- `src/client/components/BulkUploadModal.tsx`:
  - Line 354: `category: formatCatalogPath(picked),`
  - Line 368: `{c.item.item} — {c.item.path.slice(-2).join(' › ')} ($${c.item.effectiveHigh.toFixed(2)})`
- `src/client/components/DonationsTab.tsx`:
  - Line 62: `const catalogLookup = useMemo(() => buildDonationCatalogLookup(catalog), [catalog]);`
  - Lines 266–268: `formatBasketPreview(entry.items, (item) => resolveDonationCategoryPath(item, catalogLookup))`
  - Line 306: `const itemPath = resolveDonationCategoryPath(item, catalogLookup);`
- `src/client/catalogPromote.ts`:
  - `CatalogPromoteDraft` (lines 17–29) — currently has `sub3`, `newSub3`, no `displayCategory`.
  - `inferDefaultCatalogPlacement(catalog, suggestion)` (lines 42–114)
  - `buildPromotePayload(draft)` (lines 120–168)
- `src/client/components/AdminPanel.tsx`:
  - Line 51: `const [showLevel4, setShowLevel4] = useState(false);`
  - Line 56: `const [excludeText, setExcludeText] = useState('Computers & Office, Electronics, Cameras & Equipment');`
  - Lines 397–443: Subcategory 3 picker & `+ Add Subcategory 3 (level 4)` button.
  - Lines 515–585: Access Control + Suggested Items sections (ideal spot above/below CPI section for Reload Valuation Guide cache button).

### Existing Scripts & Test Files Referencing `CatalogItem`
- `scripts/refresh-valuations.ts` (lines 82–126): constructs `CatalogItem` from `'Valuation Guide'!A1:M` (needs Col N `'Valuation Guide'!A1:N` and `displayCategory`).
- Test files constructing/importing `CatalogItem` (10 files):
  - `tests/aiRefresh.test.ts`
  - `tests/bulkMatcher.test.ts`
  - `tests/catalogCache.test.ts` (also asserts `'catalog_v1_meta'` and `'catalog_v1_chunk_1'` at lines 73, 87, 91, 100, 104)
  - `tests/catalogPromote.test.ts`
  - `tests/catalogTree.test.ts`
  - `tests/clientState.test.ts`
  - `tests/cpi.test.ts`
  - `tests/donationGroups.test.ts`
  - `tests/guideBasket.test.ts`
  - `tests/smoke.test.ts`
- `tests/appsScriptTripwire.test.ts`: enforces zero `new URL(` / `new URLSearchParams(` across `src/server/` and `src/shared/`.
- `tests/styleTripwire.test.ts`: enforces UI tokens, zero `backdrop-blur` on modals, zero `window.confirm`/`window.alert`, no raw Unicode icons.

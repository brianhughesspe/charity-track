# CharityTrack — Unified Donation Basket, Multi-Receipt 3-Layer History & Catalog Promotion Design

**Date:** 2026-12-28
**Owner:** Brian (`brian.hughesspe@gmail.com`)
**Repository:** `charity-track`
**Approved Visual Reference:** `docs/mockups/donation-basket-and-typeahead.html` (Option A unified into primary goods flow)

---

## 1. Purpose, Constraints & Success Criteria

### Purpose
Replace CharityTrack's fragmented single-item Goods modal + Valuation Guide flow with a single, e-commerce-style **Donation Basket & Checkout** workflow, elevate the Donations tab into a **3-layer accordion** (`Charity → Donation Basket / Cash Gift → Item Breakdown`) with **unique basket IDs** and **multi-receipt support**, reclaim mobile vertical space by restricting the emerald Hero card to the Donations tab, and fix **Admin Panel** custom-item promotion so promoted items are placed cleanly into existing or new Valuation Guide categories and subcategories.

### Constraints
- **Zero breaking changes to existing sheet data:** All 157 seeded legacy rows (`2022`–`2026`) and 18 existing single-receipt refs must load, render, edit, view, and export to PDF cleanly with zero manual migration.
- **Strict multi-user isolation:** Every RPC (`donationSaveBatch`, `receiptGetFile`, `adminResolveSuggestion`) derives `userId` exclusively from the HMAC-SHA256 verified session token (`requireSession` / `requireAdmin`).
- **Apps Script V8 runtime compatibility:** Zero `new URL(` or `new URLSearchParams(` in `src/server/` or `src/shared/` (pinned by `tests/appsScriptTripwire.test.ts`).
- **UI & style invariants:** Centralized tokens in `src/client/ui.ts`, Light/Dark/System theme parity, zero `backdrop-blur` on modals, zero `window.confirm`/`window.alert`, custom SVG icons in `Icons.tsx` (pinned by `tests/styleTripwire.test.ts`).
- **Single-batch persistence:** Basket checkout and basket-level receipt updates write through the existing `donationSaveBatch` endpoint (1 `ScriptLock`, 1 bulk write/update cycle).

### Success Criteria
1. All Goods donations (catalog and custom items) flow through one unified **Valuation Guide Storefront + Donation Basket Checkout** experience reachable from Donations charity headers (`+ Donate`), Charities cards (`+ Donate`), the Speed-Dial FAB (`Add Goods`), or the Guide tab directly.
2. Two separate drop-offs to the same charity on the same date get distinct `batchId` values, remain separate expandable rows under that charity, and carry their own independent receipt list(s) and totals.
3. Users can attach **one or more** receipts either during Basket Checkout or after the fact from any Goods Basket header or Cash row, view each receipt individually in `ReceiptViewerModal`, and delete a single item without trashing a Drive receipt still referenced by sibling items.
4. On mobile (`< sm`), the emerald KPI Hero card renders **only** on the `Donations` tab; `Charities` and `Guide` reclaim full vertical height.
5. `DonationModal` is slimmed strictly to **Add Cash** and **Edit Donation** (with inline live Item Description typeahead and a category-tree-only browser for Goods edits — no duplicate search input).
6. Admin Panel **Promote** expands cascading `Category → Sub1 → Sub2 → Sub3` pickers (with `+ New…` inputs and smart default inference) plus editable High/Med FMV and writes all 4 hierarchy levels to `Valuation Guide`.

---

## 2. Data Model, Schema & Wire Contracts

### 2.1 `Donations` Sheet Schema (`batch_id`, Col 19)
- Append `'batch_id'` as column 19 (`index 18`) in `TABLE_HEADERS[TAB_NAMES.DONATIONS]` (`src/server/sheets.ts`).
- **Non-destructive schema upgrade in `ensureSchema`:** When an existing sheet already has row 1 headers but fewer columns than `headers.length`, write only the missing trailing header cells (`sheet.getRange(1, existingCols + 1, 1, missing.length).setValues([missing])`). Never overwrite or reorder existing columns.
- **`DonationRecord` & `DonationInput` (`src/shared/types.ts`):**
  - `DonationRecord.batchId: string` (`''` for legacy rows where Col 19 is missing/empty).
  - `DonationInput.batchId?: string` (optional; trimmed & sanitized in `validateDonationInput`, max 64 chars, allowed pattern `/^[A-Za-z0-9_-]{1,64}$/` when non-empty).
- **Server persistence (`src/server/api.ts`):**
  - `rowToDonation` reads `String(row[18] ?? '').trim()` as `batchId`.
  - `donationToRow` writes `d.batchId || ''` at index 18 (19 columns total).
  - `handleDonationSave` preserves `existing.batchId` on edit unless explicitly updated, and stores `s.batchId || ''` on create.
  - `handleDonationSaveBatch` preserves `existing.batchId` when `s.batchId === undefined` on edit, updates `batchId` when explicitly provided (used when upgrading a legacy group to a stamped `batchId`), and stores `s.batchId || ''` on create.

### 2.2 Multi-Receipt Format (`src/shared/receiptRef.ts`)
- Multiple receipts are stored in the existing `receipt_ref` column separated by `\n` (newline). `formatDriveReceiptRef` already strips `\r\n` from filenames, so single-receipt values are 100% backward compatible.
- **Cap:** Maximum **10** receipts per donation/basket (`MAX_RECEIPTS_PER_DONATION = 10`).
- **New pure helpers in `src/shared/receiptRef.ts`:**
  - `parseReceiptRefs(raw: string | undefined | null): ParsedReceiptRef[]` — splits on `/\r?\n/`, trims, drops empty entries, parses each via `parseReceiptRef`, deduplicates identical `raw` strings while preserving order.
  - `formatReceiptRefs(refs: string[]): string` — trims, drops empty entries, deduplicates preserving order, caps at 10, joins with `'\n'`.
  - `normalizeReceiptRefsForSheet(raw: string | undefined | null): string` — splits, sanitizes each line through `sanitizeSheetCell`, deduplicates, enforces max 10, joins with `'\n'`.
  - Keep `parseReceiptRef(raw)` for single-entry parsing (when given a multi-line string, parses the first non-empty line for legacy callers).
- **Validation (`src/shared/validation.ts`):**
  - `validateDonationInput` splits `input.receiptRef` on `/\r?\n/`, trims non-empty lines, returns a validation error if count > 10, and sanitizes every line individually with `sanitizeSheetCell` before joining with `'\n'`.
- **Receipt streaming RPC (`api.receiptGetFile` & `handleReceiptGetFile`):**
  - Signature becomes `receiptGetFile(token: string, donationId: string, receiptIndex = 0)` (backward compatible: omitted `receiptIndex` defaults to `0`).
  - `handleReceiptGetFile` parses `const refs = parseReceiptRefs(existing.receiptRef)`, validates integer `0 <= idx < refs.length` (throwing `NOT_FOUND` if out of range), and calls `downloadReceiptFromDrive(refs[idx].raw, user, deps.drive)`.
  - `ReceiptViewerModal` accepts `receiptIndex?: number` (default `0`), resolves `parseReceiptRefs(donation.receiptRef)[receiptIndex]`, and displays the selected `drive` or `url` receipt's filename/URL/inline canvas PDF.
- **Annual Tax PDF (`src/shared/pdfTemplate.ts`):**
  - Display `parseReceiptRefs(d.receiptRef).map((r) => r.label).join(', ') || '—'` in both Cash and Goods tables.

### 2.3 Server Receipt Refcount Guard (`src/server/api.ts`)
- Add helper `collectRemovedDriveRefs(oldReceiptRef: string, newReceiptRef: string): string[]` returning every `drive:` entry present in `parseReceiptRefs(oldReceiptRef)` whose `fileId` is no longer present in `parseReceiptRefs(newReceiptRef)`.
- Add helper `isDriveFileReferencedInRows(rows: unknown[][], userId: string, fileId: string): boolean` scanning remaining `Donations` rows owned by `userId` (after the in-memory table update/delete/append) across all `parseReceiptRefs(row[12])`.
- Apply in **all three** mutation handlers before calling `trashDriveReceiptBestEffort`:
  1. `handleDonationDelete`: remove the deleted row from the snapshot, collect all `drive:` refs from `existing.receiptRef`, trash only those where `isDriveFileReferencedInRows === false`.
  2. `handleDonationSave`: update the row snapshot, collect removed refs via `collectRemovedDriveRefs`, trash only unreferenced ones.
  3. `handleDonationSaveBatch`: update/append all batch rows into the snapshot first, deduplicate candidate `drive:` refs by `fileId`, and trash only those where `isDriveFileReferencedInRows === false`.

### 2.4 Admin Suggestion Promotion Contract (`src/shared/types.ts`, `src/server/api.ts`, `src/server/index.ts`, `src/client/api.ts`)
- Export `PromoteSuggestionPayload` in `src/shared/types.ts`:
  ```ts
  export interface PromoteSuggestionPayload {
    category?: string;
    sub1?: string;
    sub2?: string;
    sub3?: string;
    itemName?: string;
    highValue?: number;
    mediumValue?: number;
  }
  ```
- `handleAdminResolveSuggestion` validates non-empty `category` (falling back to `existing.suggestedCategory || 'General'`) and positive finite `highValue`/`mediumValue`, sanitizes `category`, `sub1`, `sub2`, `sub3`, `itemName`, and resolves trailing empty sub-levels using the `Valuation Guide` sheet convention:
  - `s1 = sub1 || category`
  - `s2 = sub2 || s1`
  - `s3 = sub3 || s2`
  - Appends `[category, s1, s2, s3, itemName, '', '', high, medium, high, medium, true, 'promoted']` and calls `invalidateCatalogCache`.
  - `normalizeCatalogPath(category, s1, s2, s3)` collapses trailing duplicates cleanly into `[category]`, `[category, sub1]`, `[category, sub1, sub2]`, or `[category, sub1, sub2, sub3]`.

---

## 3. Client Architecture & User Flows

### 3.1 Mobile Hero & App Shell (`KpiStrip.tsx`, `SpeedDialFab.tsx`, `App.tsx`)
- **`KpiStrip.tsx`:** Change root `<section>` class to `isOnDonationsTab ? 'mb-5 sm:mb-6' : 'hidden sm:block sm:mb-6'`. On mobile (`< sm`), the emerald Hero renders exclusively on the `Donations` tab; desktop (`sm+`) renders the 3-card KPI strip on all tabs.
- **Mobile Bottom Nav (`App.tsx`):** Show `Guide (${basketItemCount})` (or a compact emerald badge pill) on the Guide tab button whenever `basketItemCount > 0` and `activeTab !== 'valuation'`.
- **`SpeedDialFab.tsx`:**
  - Actions: **Add Goods (Guide)**, **Add Cash**, **Bulk Add Donations**, **Add Charity**.
  - Hidden when `activeTab === 'valuation' && basketItemCount > 0` so it never collides with the sticky Basket Checkout bar.

### 3.2 Unified Donation Basket State (`src/client/guideBasket.ts`)
- Pure TypeScript state & reducer module (fully unit-tested):
  ```ts
  export interface BasketItem {
    key: string; // 'cat:<rowIndex>' or 'custom:<uuid>'
    catalogItem: CatalogItem | null;
    itemName: string;
    category: string;
    quality: GoodsQuality;
    quantity: number;
    unitFmv: number;
    isCustomItem: boolean;
    notes: string;
  }

  export interface BasketState {
    charityId: string;
    donationDate: string; // YYYY-MM-DD
    targetBatchId: string | null; // null = new basket; set when adding items to an existing basket
    upgradeLegacyDonationIds: string[]; // non-empty when adding items to a legacy batchId === '' group
    receiptRef: string; // '\n'-delimited refs
    items: BasketItem[];
  }
  ```
- Pure helpers:
  - `createEmptyBasket(date?)`
  - `addCatalogItemToBasket(state, item)` (increments qty if `cat:<rowIndex>` exists, else appends `qty = 1`, `quality = 'High'`, `unitFmv = item.effectiveHigh`)
  - `addCustomItemToBasket(state, { itemName, quantity, unitFmv, notes? })` (appends `custom:<id>`, `quality = 'Custom'`, `isCustomItem = true`)
  - `stepBasketItemQty(state, key, delta)` (removes item when qty reaches `<= 0`)
  - `updateBasketItem(state, key, patch)` (auto-syncs `unitFmv` when switching between `High` and `Medium` on a catalog item; flips `quality = 'Custom'` if user edits `unitFmv` directly to a non-catalog value)
  - `removeBasketItem(state, key)`
  - `computeBasketTotals(items)` → `{ lineCount, totalQuantity, totalValue }`
  - `buildBasketDonationInputs(state, batchId)` → `DonationInput[]` (stamps `batchId = state.targetBatchId || batchId`, `charityId`, `donationDate`, `receiptRef` onto every row)
  - `checkBasketCharityConflict(state, nextCharityId, nextBatchId)` → `'none' | 'conflict'` (returns `'conflict'` only when `state.items.length > 0` and either an existing `charityId` differs from `nextCharityId` or an existing `targetBatchId` differs from `nextBatchId`).
- State lives in `App.tsx` so switching tabs or creating `+ New Charity` preserves the in-progress basket. Cleared on sign-out and on successful checkout.

### 3.3 Unified `+ Donate` Routing & Conflict Dialog (`App.tsx`, `BasketSwitchModal.tsx`)
- Single handler `handleDonateForCharity(charity, opts?: { targetBatchId?: string; donationDate?: string; receiptRef?: string })`:
  1. Block if `charity.charityId` is an unresolved orphaned `temp-charity-` (same guard as today).
  2. If `!opts?.targetBatchId && charity.defaultType === 'cash'`: open slim `DonationModal` in `add-cash` mode prefilled with `charity.charityId`.
  3. Otherwise, run `checkBasketCharityConflict(basket, charity.charityId, opts?.targetBatchId ?? null)`:
     - `'none'`: update basket (`charityId`, optional `targetBatchId`, `donationDate`, `receiptRef`), switch `activeTab` to `'valuation'`.
     - `'conflict'`: open `BasketSwitchModal` (styled `ui.modalBackdropDialog` + `ui.modalPanelDialog`) with 3 choices:
       - **Switch basket to `<New Charity>`** (updates basket's charity/target; clears `targetBatchId` unless adding to a specific target batch, switches to `'valuation'`)
       - **Checkout `<Current Charity>` first** (switches to `'valuation'` and opens `BasketCheckoutModal`)
       - **Cancel**

### 3.4 Valuation Guide Storefront & Custom Items (`ValuationTab.tsx`, `CatalogExplorer.tsx`)
- **Clean Storefront Header (`ValuationTab.tsx`):**
  - Title + short subtitle (`Search or browse Fair Market Value items and tap + Add to build your donation basket.`).
  - When `basket.charityId` is set (or `basket.targetBatchId` is set), show a compact emerald pill:
    - New basket: `Donating to: <Charity Name>` + `×` (clears `charityId`) + subtle `Log Cash instead` link (opens slim Cash modal for that charity).
    - Adding to existing basket (`targetBatchId !== null`): `Adding to: <Charity Name> · <Formatted Date>` + `Start new basket` button (clears `targetBatchId` and `receiptRef` while keeping items if desired, or resets context).
- **Catalog Rows (`CatalogExplorer.tsx`):**
  - Add optional props: `basketQtyByRowIndex?: Map<number, number>`, `onStepBasketQty?: (item: CatalogItem, delta: number) => void`, `hideSearch?: boolean`, `onRequestCustomItem?: (prefillName: string) => void`.
  - In Guide Storefront mode (when `basketQtyByRowIndex` is provided):
    - Items not in basket show **`+ Add`** button (`onSelectItem(item)`).
    - Items in basket (`qty > 0`) show subtle emerald row highlight + inline **`− [qty] +`** stepper (`onStepBasketQty(item, -1 | +1)`).
  - **Custom Item Entry right inside Guide:**
    - Compact **`+ Custom Item`** button next to the search bar.
    - When `isSearching` and no catalog result has an exact case-insensitive match to `query.trim()`, render an inline **`+ Add "<query>" as custom item`** row at the top of the empty state (or bottom of matches).
    - Clicking either opens a compact inline panel inside `ValuationTab` with **Item Name** (prefilled from search query), **Quantity** (default `1`), **Unit FMV ($)**, and **Add to Basket** / **Cancel**. Submitting calls `addCustomItemToBasket`, clears the search query, and shows a brief toast.
- **Sticky Basket Bar (`ValuationTab.tsx`):**
  - Rendered fixed at `bottom-[60px] sm:bottom-5 left-3 right-3 sm:left-auto sm:right-6 sm:w-[400px] z-30` whenever `basket.items.length > 0`.
  - Shows basket icon + quantity badge, `N items · $Total`, active charity name (or `"Choose charity at checkout"`), and **`Checkout →`** button opening `BasketCheckoutModal`.

### 3.5 Basket Checkout Modal (`BasketCheckoutModal.tsx`)
- Uses `ui.modalBackdrop` + `ui.modalPanel max-w-2xl` (full-screen mobile, pinned header/footer, `useScrollLock(true)`).
- **Section 1 — Drop-Off Details:**
  - When `targetBatchId !== null`: shows a read-only info card (`Adding to <Charity> · <Date>`, plus any existing receipt pills, and a `"Make this a separate drop-off"` link that clears `targetBatchId` so you can pick a fresh charity/date/receipt).
  - When `targetBatchId === null`: editable **Charity** `<select>` + **`+ New Charity`** (reuses `CharityModal` + `temp-charity-*` reconciliation), **Donation Date** `<input type="date">`, and multi-receipt **`ReceiptField`**.
- **Section 2 — Basket Items:**
  - Header shows `Basket Items (N)` and **`Clear all`** (when >1 line, clicking `Clear all` toggles an inline `Confirm Clear | Cancel` confirmation to prevent accidental wipes — no `window.confirm`).
  - Each item card shows Item Name (`Custom` badge if `isCustomItem`), category path, live line total, **`− [qty] +`** stepper, **Condition (`High` / `Med` / `Custom`)** toggle (disabled/locked to `Custom` for custom items), editable **Unit FMV ($)**, optional note input, and **Remove** (`IconTrash`).
- **Pinned Footer:** `Basket Total` (`formatCurrency`), **`Keep Browsing`** (closes modal, preserves basket), and **`Complete Donation (N)`**.
- **Save behavior:** Validates Charity, Date, and every item via `validateDonationInput`; generates a UUID `batchId` (via `crypto.randomUUID?.()` with fallback) when `targetBatchId === null`; calls `handleSaveBulk(payload)`; only on success clears basket, closes modal, switches to `'donations'` tab, and shows toast.
  - **Adding items to an existing basket (`targetBatchId` / legacy upgrade):**
    - When `+ Add items to this drop-off` is tapped on a basket that already has a `batchId`, `BasketCheckoutModal` submits the new items with that `targetBatchId`, `charityId`, `donationDate`, and `receiptRef`.
    - When tapped on a **legacy** goods group (`batchId === ''`), the basket state records `upgradeLegacyDonationIds` (resolved from unfiltered `yearDonations`); on checkout, one fresh UUID `batchId` is generated and applied to both those existing legacy rows (preserving all their fields) and the newly added items in one `donationSaveBatch` call, upgrading the entire drop-off cleanly to a first-class basket.
  - **`BulkUploadModal.tsx` alignment:** `BulkUploadModal` also generates one fresh UUID `batchId` per bulk submit so bulk-added items appear as one cohesive expandable basket card in `DonationsTab`.

### 3.6 Shared Multi-Receipt Field & Attach Receipt Modal (`ReceiptField.tsx`, `AttachReceiptModal.tsx`)
- **`ReceiptField.tsx`:**
  - Extracted from `DonationModal.tsx` (retains image compression >2 MB to JPEG 2000px/0.82, 5 MB cap, allowed MIME validation, `api.receiptUpload`).
  - Props: `token`, `value` (`'\n'`-delimited string), `onChange(nextValue: string)`, `onError(msg: string)`, `maxReceipts = 10`.
  - Displays each attached receipt from `parseReceiptRefs(value)` as a compact chip/row with its label (`drive`, `url`, or `text`) and an individual **Remove** button.
  - Below existing receipts (when count < 10), provides **`Attach File (PDF/Image)`** upload button AND an inline **"Add Drive URL or filename"** input + **`Add`** button so users can combine uploaded photos and linked Drive URLs freely.
- **`AttachReceiptModal.tsx`:**
  - Compact dialog (`ui.modalBackdropDialog` + `ui.modalPanelDialog max-w-lg`) opened from any Layer 2 Goods Basket header or Cash donation row.
  - Title: `Receipts — <Charity Name> (<Formatted Date>)`, subtitle: `Applies to all N items in this drop-off` (for goods baskets) or `Applies to this cash donation`.
  - Contains `ReceiptField` prefilled with the basket/donation's `receiptRef`, plus **Cancel** and **Save Receipts**.
  - On save for a Goods Basket: resolves **all** unfiltered rows in that basket (stamping a new `batchId` if it was a legacy group with `batchId === ''`), updates their `receiptRef` optimistically, and persists them in one `handleSaveBulk` (`donationSaveBatch`) call with rollback on error.
  - Blocks editing if any row in the target group has a `temp-` ID still syncing.

### 3.7 3-Layer Donations Accordion (`src/client/donationGroups.ts`, `DonationsTab.tsx`)
- **Pure grouping module `src/client/donationGroups.ts`:**
  - Groups filtered donations into chronological **Donation Entries** (`GoodsBasketEntry | CashEntry`):
    - **Goods Basket key:** `d.batchId ? 'batch:' + d.batchId : 'legacy:' + d.charityId + '|' + normalizeYmdDate(d.donationDate) + '|' + d.receiptRef`.
    - **Cash Entry:** 1-to-1 per cash `DonationRecord`.
    - Sorting inside each Charity (and in Chronological mode): newest `donationDate` desc, tie-break by newest `createdAt` desc.
    - Builds concise collapsed preview text (e.g., `Winter Coat × 2` for 1-line, `3 items (5 qty) · Men's Dress Shirt, End Table +1` for multi-line).
  - Exposes `resolveUnfilteredBasketItems(allYearDonations, basketEntry)` so receipt edits and `+ Add items` always act on the full unfiltered basket even when a Donations search filter is active.
- **`DonationsTab.tsx` Rendering:**
  - **Layer 1 — Charity Header (in `By Charity` mode):** Flex row container (`ui.cardHeader`) with:
    - Left `<button>` (`flex-1`): chevron, Charity Name, EIN, basket/gift count, address, Charity Total.
    - Right sibling `<button>`: **`+ Donate`** (emerald subtle action button, hidden if charity is archived).
  - **Layer 2 — Goods Basket Header (collapsed by default; auto-expanded while `search.trim()` is non-empty):**
    - Flex container with:
      - Left `<button>` (`flex-1`): expand chevron + `Goods` badge + **Date** + item preview (`3 items (5 qty) · Dress Shirt, End Table +1`).
      - Right sibling controls:
        - Each receipt from `parseReceiptRefs(basket.receiptRef)` as a clickable pill (`View Receipt` / label) calling `onViewReceipt(firstItem, idx)`.
        - **`+ Receipt`** button (when 0 receipts) or compact receipt-edit button (when ≥1 receipts) calling `onEditReceipts(basket)`.
        - **Basket Total** (`formatCurrency(basket.total)`).
  - **Layer 2 — Cash Row:** Standalone row with `Cash` badge, Date, Payment Type, clickable receipt pill(s), **`+ Receipt`** (or edit-receipt button), Notes, Amount, **`Edit`**, **`Delete`**.
  - **Layer 3 — Expanded Goods Basket Breakdown:**
    - Indented rows (`bg-slate-50/60 dark:bg-slate-900/40`) listing each item (`itemName`, `quality · Qty N × $FMV`, notes, line total, **`Edit`**, **`Delete`**). Redundant per-item receipt badges are omitted here since all items in the basket share the Layer 2 receipt pills.
    - Compact footer bar inside Layer 3: **`+ Add items to this drop-off`** button launching the Guide targeting `(charityId, targetBatchId, donationDate, receiptRef)` (stamping a batchId on save if legacy).
  - **Chronological mode:** Renders the exact same Layer 2 expandable Goods Basket cards (with Charity Name displayed on the Layer 2 header) interleaved with Cash rows.
  - **Client reconciliation (`src/client/state.ts`):** Add pure `mergeSavedDonations(existing, saved)` updating matching `donationId`s in place and prepending only new rows, used by `handleSaveBulk` in `App.tsx`.

### 3.8 Slim `DonationModal.tsx` (`Add Cash` & `Edit Donation`)
- Props: `mode: 'add-cash' | 'edit'` (no more `'add-goods'` mode).
- **`add-cash` mode:** Title `Add Cash Donation`; hides `Goods | Cash` segmented toggle; Charity defaults to `""` when >1 active charity (or the sole active charity / prefilled charity); Date, Amount, Payment Type, `ReceiptField`, Notes; `Cancel`, `Save & Add Another`, `Save`.
- **`edit` mode:** Title `Edit Donation`; preserves existing `type` (Goods or Cash) and `batchId`; uses `ReceiptField`; hides `Save & Add Another`.
  - When editing a **Goods** row:
    - **Item Description** input performs live inline typeahead via `searchCatalogItems(catalog, form.itemName, 12)` whenever the user edits the field (`typeaheadOpen` starts `false` on initial open so opening an existing donation doesn't immediately pop a list, and flips `true` on input).
    - Inline scrollable match list (`max-h-56 overflow-y-auto overscroll-contain`) right below the input; tapping a match fills `itemName`, `category`, `quality`, `unitFmv`, sets `isCustomItem = false`, and closes the list.
    - Clear (`×`) button inside the input when non-empty.
    - **`Browse categories`** toggle opens `CatalogExplorer` with `hideSearch = true` (category tree only — zero second search input) and auto-closes on selection.

### 3.9 Admin Panel Category & Subcategory Promotion (`src/client/catalogPromote.ts`, `AdminPanel.tsx`)
- **Pure helper `src/client/catalogPromote.ts`:**
  - `inferDefaultCatalogPlacement(catalog, suggestion)` → `{ category, sub1, sub2, sub3 }` (checks if `suggestion.suggestedCategory` matches an existing top-level category, otherwise uses top token match from `searchCatalogItems(catalog, suggestion.itemName, 1)` if found, else `General`).
  - `getSubOptionsAtPath(tree, path)` → sorted child names at that depth.
  - `buildPromotePayload(draft)` → validates non-empty `category`, positive `highValue`/`mediumValue`, resolves any `__NEW__` sentinel selections from their paired text input, returns `PromoteSuggestionPayload` + preview path via `normalizeCatalogPath`.
- **`AdminPanel.tsx`:**
  - Receives `catalog: CatalogItem[]` from `App.tsx`.
  - Clicking **Promote** on a pending suggestion expands an inline placement form on that row (only one row expanded at a time):
    - **Item Name** input
    - **Category** `<select>` (all existing categories + `+ New category…` revealing text input)
    - **Subcategory 1** `<select>` (`(None)` + children of Category + `+ New subcategory…`)
    - **Subcategory 2** `<select>` (shown when Sub1 is non-empty; `(None)` + children + `+ New subcategory…`)
    - **Subcategory 3** `<select>` (shown when Sub2 is non-empty and either has children or user clicks `+ Add level 4`; `(None)` + children + `+ New subcategory…`)
    - **High FMV ($)** & **Medium FMV ($)** inputs
    - **Live path preview:** e.g. `Path: Clothing › Men's › Shirts`
    - **Cancel** | **Confirm & Promote** → sends `api.adminResolveSuggestion(token, s.suggestionId, 'promote', payload)` and reloads catalog.

---

## 4. Tap-Target Table

| Screen | Control | Behavior |
|---|---|---|
| **DonationsTab** | Charity header (left button) | Expands / collapses that charity's Layer 2 entries |
| **DonationsTab** | Charity header `+ Donate` | Opens Cash modal (`defaultType === 'cash'`) or routes to Guide basket for that charity (conflict modal if basket belongs to another charity) |
| **DonationsTab** | Goods Basket header (left button) | Expands / collapses Layer 3 item breakdown |
| **DonationsTab** | Basket / Cash receipt pill | Opens `ReceiptViewerModal` for that specific `receiptIndex` (or copies text ref) |
| **DonationsTab** | Basket / Cash `+ Receipt` or receipt edit icon | Opens `AttachReceiptModal` for all items in that basket (or that Cash row) |
| **DonationsTab** | Layer 3 `+ Add items to this drop-off` | Launches Guide linked to that basket's `batchId`, `charityId`, `donationDate`, `receiptRef` |
| **DonationsTab** | Layer 3 item `Edit` / `Delete` | Opens slim `DonationModal` (`edit`) / `ConfirmDeleteModal` |
| **DonationsTab** | Empty state `Browse Guide` / `Add Cash` | Jumps to Guide storefront / opens slim Cash modal |
| **CharitiesTab** | Charity card `+ Donate` | Same unified `handleDonateForCharity` handler |
| **SpeedDialFab** | `Add Goods`, `Add Cash`, `Bulk Add`, `Add Charity` | Switches to Guide / opens Cash modal / opens Bulk modal / opens Charity modal (FAB hides on Guide when basket has items) |
| **ValuationTab** | Active charity pill `×` / `Log Cash instead` | Clears active basket charity / opens slim Cash modal prefilled with that charity |
| **ValuationTab** | `+ Custom Item` / inline `"Add '<query>' as custom item"` | Expands inline custom-item form (Name, Qty, Unit FMV) → adds straight to basket |
| **CatalogExplorer** | Row `+ Add` / `− [qty] +` | Adds catalog item (`qty = 1`, `High`) to basket / decrements (removes at 0) or increments qty |
| **ValuationTab** | Sticky Basket Bar `Checkout →` | Opens `BasketCheckoutModal` |
| **BasketCheckoutModal** | Charity (`+ New`), Date, `ReceiptField`, item controls, `Clear all`, `Keep Browsing`, `Complete Donation (N)` | Edits drop-off metadata or items, clears basket (confirmed when >1 line), closes keeping basket, or batch-saves via `donationSaveBatch` |
| **BasketSwitchModal** | `Switch basket`, `Checkout first`, `Cancel` | Reassigns basket to new charity / opens checkout for current basket / cancels |
| **AttachReceiptModal** | `ReceiptField`, `Cancel`, `Save Receipts` | Uploads/adds/removes multiple receipts and batch-saves to all rows in that basket or Cash row |
| **DonationModal (Edit Goods)** | Item Description, `×`, live match row, `Browse categories` | Live-filters catalog inline, clears text, fills item/category/FMV, toggles category-tree-only browser (`hideSearch`) |
| **AdminPanel** | Suggestion `Promote` → `Confirm & Promote` / `Cancel` | Expands cascading Category/Sub1/Sub2/Sub3 + FMV form; writes full path to `Valuation Guide` & reloads catalog |

---

## 5. Entry Paths & Error Handling

- **Tab switching mid-basket:** Basket state persists in `App.tsx` across tab switches and `+ New Charity` modal creation (reconciling `temp-charity-*` via `pendingCharityIdsRef`).
- **Sign-out:** Resets basket state, checkout modal, attach-receipt modal, and switch modal cleanly.
- **Offline / RPC failure during Basket Checkout or Attach Receipts:** Basket / previous donation receipts remain intact (rolled back on optimistic update failure), error message renders inline inside the open modal, and `CONFLICT` triggers `refreshAll`.
- **Unresolved `temp-` donation rows:** Blocking guard prevents opening `AttachReceiptModal` or `Delete` until the background write reconciles a real `donationId`.
- **Legacy 18-column sheet on first write:** `ensureSchema` appends `'batch_id'` header cell cleanly; `rowToDonation` handles 18-column rows without throwing.

---

## 6. Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation |
|---|---|---|
| Add trailing `batch_id` column (Col 19) to `Donations` | Existing live sheet has 18 columns; naive header checks or row reads could fail | Upgrade `ensureSchema` to append missing trailing headers non-destructively; treat missing Col 19 as `""` in `rowToDonation`; unit-test 18→19 column compatibility in `tests/sheets.test.ts` & `tests/api.test.ts` |
| Store multiple receipts `\n`-delimited in `receipt_ref` | Line 2+ could carry a Sheets formula prefix (`=`, `+`, `-`, `@`) or unbounded entries | Sanitize every non-empty line via `sanitizeSheetCell`, enforce max 10 receipts in `validateDonationInput` & `formatReceiptRefs`, and test round-trips in `tests/receipts.test.ts` & `tests/validation.test.ts` |
| Server-side receipt trashing on edit/delete/batch | Removing 1 item or 1 receipt from a basket could trash a Drive file still used by sibling rows | Add `collectRemovedDriveRefs` + `isDriveFileReferencedInRows` across all 3 server handlers in `src/server/api.ts` + unit tests in `tests/api.test.ts` |
| Every `+ Donate` launches Guide basket for that charity | Tapping `+ Donate` on Charity B while basket has items for Charity A could silently reassign them | Show `BasketSwitchModal` (**Switch** / **Checkout first** / **Cancel**) whenever `checkBasketCharityConflict` detects a non-empty basket for a different charity/batch |
| `+ Donate` in Donations charity accordion header & receipt buttons in Layer 2 header | Nested `<button>` elements are invalid HTML and trigger collapse unintentionally | Use flex containers with sibling `<button>` elements (left collapse button, right action buttons) in both Layer 1 and Layer 2 headers |
| Removing "Add Goods" modal | Single off-guide item requires visiting Guide | Provide `+ Custom Item` button + inline `"Add '<query>' as custom item"` right in Guide search results so custom items drop directly into the basket |
| Updating existing rows via `handleSaveBulk` | Existing `handleSaveBulk` only prepends saved records, causing duplicate rows on receipt edits | Extract unit-tested `mergeSavedDonations(existing, saved)` in `src/client/state.ts` and use it in `handleSaveBulk` |
| Date/basket receipt edit while search filter is active | Updating only visible filtered rows would split a basket into mismatched receipts | Always resolve target rows from unfiltered `yearDonations` via `resolveUnfilteredBasketItems` and label `"Applies to all N items in this drop-off"` |
| Hide mobile Hero off Donations tab | Year total isn't visible at top of Charities/Guide on mobile | Keep Year selector in `TopBar` and desktop 3-card `KpiStrip`; Donations tab stays 1 tap away on mobile bottom nav |
| Sticky Basket Bar on mobile Guide tab | Could overlap `SpeedDialFab` above bottom nav | Anchor bar at `bottom-[60px] sm:bottom-5` and hide `SpeedDialFab` on Guide whenever basket has items |
| Inline Admin Promote placement editor | Adds 1 confirmation click vs instant Promote | Pre-fill FMV + infer closest Category/Subcategory path via `inferDefaultCatalogPlacement` so 1-click confirm works when the guess is right |

---

## 7. Scope & Implementation Structure

This design is cohesive and fits cleanly into **one** implementation plan with clear modular boundaries:
1. **Shared & Server foundation:** `batch_id` schema/column, multi-receipt parsing/validation/PDF/streaming, receipt refcount guard, and `PromoteSuggestionPayload` (`sub2`/`sub3`).
2. **Pure client logic modules (TDD):** `guideBasket.ts`, `donationGroups.ts`, `catalogPromote.ts`, and `mergeSavedDonations` in `state.ts`.
3. **Reusable UI primitives:** `ReceiptField.tsx`, `AttachReceiptModal.tsx`, `BasketSwitchModal.tsx`, `ReceiptViewerModal.tsx` (`receiptIndex`), and `CatalogExplorer.tsx` (basket stepper + `hideSearch` + custom item trigger).
4. **Screen & App wiring:** `KpiStrip.tsx`, `SpeedDialFab.tsx`, `ValuationTab.tsx`, `BasketCheckoutModal.tsx`, `DonationsTab.tsx` (3-layer accordion), `DonationModal.tsx` (slim Cash + Edit live typeahead), `AdminPanel.tsx`, `App.tsx`, and `docs/style-guide.md`.

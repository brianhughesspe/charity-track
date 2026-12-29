# CharityTrack — Unified Donation Basket, Multi-Receipt 3-Layer History & Catalog Promotion Design

**Date:** 2026-12-28
**Owner:** Brian (`brian.hughesspe@gmail.com`)
**Repository:** `charity-track`
**Approved Visual Reference:** `docs/mockups/donations-3layer-and-editing.html` (and `docs/mockups/donation-basket-and-typeahead.html`)

---

## 1. Purpose, Constraints & Success Criteria

### Purpose
Replace CharityTrack's fragmented single-item Goods modal + Valuation Guide flow with a single, e-commerce-style **Donation Basket & Checkout** workflow, elevate the Donations tab into a **3-layer accordion** (`Charity → Donation Basket / Cash Gift → Item Breakdown`) with **unique basket IDs** and **multi-receipt support**, add embedded `$` currency inputs with automatic 2-decimal formatting app-wide, reclaim mobile vertical space by restricting the emerald Hero card to the Donations tab, and fix **Admin Panel** custom-item promotion so promoted items are placed cleanly into existing or new Valuation Guide categories and subcategories.

### Constraints
- **Zero breaking changes to existing sheet data:** All 157 seeded legacy rows (`2022`–`2026`) and 18 existing single-receipt refs must load, render, edit, view, and export to PDF cleanly with zero manual migration.
- **Strict multi-user isolation:** Every RPC (`donationSaveBatch`, `receiptGetFile`, `adminResolveSuggestion`) derives `userId` exclusively from the HMAC-SHA256 verified session token (`requireSession` / `requireAdmin`).
- **Apps Script V8 runtime compatibility:** Zero `new URL(` or `new URLSearchParams(` in `src/server/` or `src/shared/` (pinned by `tests/appsScriptTripwire.test.ts`).
- **UI & style invariants:** Centralized tokens in `src/client/ui.ts`, Light/Dark/System theme parity, zero `backdrop-blur` on modals, zero `window.confirm`/`window.alert`, custom SVG icons in `Icons.tsx` (pinned by `tests/styleTripwire.test.ts`).
- **Atomic basket persistence:** Creating, editing, adding items to, or removing/zeroing items from a basket executes under **one** `ScriptLock` via `donationSaveBatch(token, inputs, deleteIds)`.

### Success Criteria
1. All Goods donations (catalog and custom items) flow through one unified **Valuation Guide Storefront + Donation Basket Checkout** experience reachable from Donations charity headers (`+ Donate`), Charities cards (`+ Donate`), the Speed-Dial FAB (`Add Goods`), or the Guide tab directly.
2. Users pick **`High`** or **`Med`** directly on each Valuation Guide row (stacked 2-column pills on mobile; single horizontal row with aligned `128px` pills on desktop `sm+`) without needing a header default toggle, and can also adjust `High | Med` or type a custom `$` price per item inside Basket Checkout (no confusing 3rd `Custom` button).
3. In Basket Checkout, stepping an item down to `0` keeps the row visible (dimmed, `$0.00`, marked *"dropped/removes on save"*), an explicit Trash button deletes immediately, and `0`-qty lines are automatically omitted/deleted on Save.
4. Every dollar input (`Unit FMV`, Cash `Amount`, Custom Item `Unit FMV`, Admin Promote FMV, `BulkUploadModal` FMV) uses a shared `$` `CurrencyInput` allowing free entry of dollars and cents and auto-formatting to 2 decimal places (`.00`) on blur or preset selection.
5. Two separate drop-offs to the same charity on the same date get distinct `batchId` values, remain separate expandable Layer 2 cards under that charity, and carry their own independent receipt list(s) and totals.
6. Tapping **Edit Basket** (or **`+ Receipt`**) on any Layer 2 Goods drop-off reopens the exact same **Basket Checkout** modal preloaded with that drop-off's `batchId`, Charity, Date, Receipts, and all items (with **`+ Add More Items`** back to the Guide and **Delete Entire Drop-Off**), saving changes under the original `batchId` without creating a duplicate basket. Layer 3 rows also keep a quick single-item **Edit Item** modal (with live Valuation Guide typeahead + `"Edit full basket →"` shortcut).
7. Users can attach **one or more** receipts per donation/basket, view each individually in `ReceiptViewerModal`, and delete a single item without trashing a Drive receipt still referenced by sibling items.
8. On mobile (`< sm`), the emerald KPI Hero card renders **only** on the `Donations` tab; `Charities` and `Guide` reclaim full vertical height.
9. Admin Panel **Promote** expands cascading `Category → Sub1 → Sub2 → Sub3` pickers (with `+ New…` inputs and smart default inference) plus `$` High/Med FMV inputs and writes all 4 hierarchy levels to `Valuation Guide`.

---

## 2. Data Model, Schema & Wire Contracts

### 2.1 `Donations` Sheet Schema (`batch_id`, Col 19)
- Append `'batch_id'` as column 19 (`index 18`) in `TABLE_HEADERS[TAB_NAMES.DONATIONS]` (`src/server/sheets.ts`).
- **Non-destructive schema upgrade in `ensureSchema`:** When an existing sheet already has row 1 headers but fewer columns than `headers.length`, write only the missing trailing header cells (`sheet.getRange(1, existingCols + 1, 1, missing.length).setValues([missing])`). Never overwrite or reorder existing columns.
- **`DonationRecord` & `DonationInput` (`src/shared/types.ts`):**
  - `DonationRecord.batchId: string` (`''` for legacy rows where Col 19 is missing/empty).
  - `DonationInput.batchId?: string` (optional; trimmed in `validateDonationInput`, validated against `/^[A-Za-z0-9_-]{1,64}$/` when non-empty).
- **Server persistence (`src/server/api.ts`):**
  - `rowToDonation` reads `String(row[18] ?? '').trim()` as `batchId`.
  - `donationToRow` writes `d.batchId || ''` at index 18 (19 columns total).
  - `handleDonationSave` preserves `existing.batchId` on edit unless explicitly updated, and stores `s.batchId || ''` on create.
  - `handleDonationSaveBatch(token, inputs, deleteIds?, deps?)`:
    - Accepts optional `deleteIds: string[]` (up to 50) alongside `inputs: DonationInput[]` (up to 50; allows `inputs.length === 0` when `deleteIds.length > 0`, e.g., deleting an entire drop-off!).
    - Runs under **one** `withScriptLock`: validates ownership of all updated/deleted `donationId`s (`existing.userId === user.userId`), checks `expectedUpdatedAt` optimistic concurrency on updates, applies updates, appends new rows in one bulk `setValues`, deletes `deleteIds` in **descending sheet row order** so row indices never shift mid-loop, runs custom-item suggestion logging, and finally runs the receipt refcount guard across the post-mutation row snapshot before trashing unreferenced Drive files.
    - Returns `{ saved: DonationRecord[]; deletedIds: string[] }` (backward-compatible extension of `DonationBatchSaveResult`).

### 2.2 Multi-Receipt Format (`src/shared/receiptRef.ts`)
- Multiple receipts are stored in the existing `receipt_ref` column separated by `\n`. `formatDriveReceiptRef` already strips `\r\n` from filenames, so existing single-receipt rows remain 100% compatible.
- **Cap:** Maximum **10** receipts per donation/basket (`MAX_RECEIPTS_PER_DONATION = 10`).
- **New pure helpers in `src/shared/receiptRef.ts`:**
  - `parseReceiptRefs(raw: string | undefined | null): ParsedReceiptRef[]` — splits on `/\r?\n/`, trims, drops empty lines, parses each via `parseReceiptRef`, deduplicates identical `raw` strings preserving order.
  - `formatReceiptRefs(refs: string[]): string` — trims, drops empty entries, deduplicates preserving order, caps at 10, joins with `'\n'`.
  - Keep `parseReceiptRef(raw)` for single-entry parsing (parses the first non-empty line if given a multi-line string).
- **Validation (`src/shared/validation.ts`):**
  - `validateDonationInput` splits `input.receiptRef` on `/\r?\n/`, trims non-empty lines, returns a validation error if count > 10, and sanitizes every line individually with `sanitizeSheetCell` before joining with `'\n'`.
- **Receipt streaming RPC (`api.receiptGetFile` & `handleReceiptGetFile`):**
  - Signature: `receiptGetFile(token: string, donationId: string, receiptIndex = 0)` (backward compatible: omitted `receiptIndex` defaults to `0`).
  - `handleReceiptGetFile` parses `const refs = parseReceiptRefs(existing.receiptRef)`, validates integer `0 <= idx < refs.length` (throwing `NOT_FOUND` if out of range), and calls `downloadReceiptFromDrive(refs[idx].raw, user, deps.drive)`.
  - `ReceiptViewerModal` accepts `receiptIndex?: number` (default `0`), resolves `parseReceiptRefs(donation.receiptRef)[receiptIndex]`, and displays the selected `drive` or `url` receipt's filename/URL/inline canvas PDF.
- **Annual Tax PDF (`src/shared/pdfTemplate.ts`):**
  - Display `parseReceiptRefs(d.receiptRef).map((r) => r.label).join(', ') || '—'` in both Cash and Goods tables.

### 2.3 Server Receipt Refcount Guard (`src/server/api.ts`)
- `collectRemovedDriveRefs(oldReceiptRef: string, newReceiptRef: string): string[]` returns every `drive:` entry in `parseReceiptRefs(oldReceiptRef)` whose `fileId` is absent from `parseReceiptRefs(newReceiptRef)`.
- `isDriveFileReferencedInRows(rows: unknown[][], userId: string, fileId: string): boolean` scans remaining `Donations` rows owned by `userId` (after in-memory updates, appends, and deletes) across all `parseReceiptRefs(row[12])`.
- Enforced across **all three** mutation handlers (`handleDonationDelete`, `handleDonationSave`, `handleDonationSaveBatch`) before `trashDriveReceiptBestEffort`, deduplicating candidate refs by `fileId`.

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
- `handleAdminResolveSuggestion` validates non-empty `category` (defaulting to `existing.suggestedCategory || 'General'`) and positive finite `highValue`/`mediumValue`, sanitizes all strings, and resolves trailing empty sub-levels using the `Valuation Guide` sheet convention (`s1 = sub1 || category`, `s2 = sub2 || s1`, `s3 = sub3 || s2`), appending `[category, s1, s2, s3, itemName, '', '', high, medium, high, medium, true, 'promoted']` and calling `invalidateCatalogCache`.

---

## 3. Client Architecture & User Flows

### 3.1 Mobile Hero & App Shell (`KpiStrip.tsx`, `SpeedDialFab.tsx`, `App.tsx`)
- **`KpiStrip.tsx`:** Root `<section>` uses `isOnDonationsTab ? 'mb-5 sm:mb-6' : 'hidden sm:block sm:mb-6'`. Mobile (`< sm`) renders the emerald Hero exclusively on `Donations`; desktop (`sm+`) keeps the 3-card KPI strip on all tabs.
- **Mobile Bottom Nav (`App.tsx`):** Displays `Guide (${basketTotalQty})` on the Guide tab whenever `basketTotalQty > 0` and `activeTab !== 'valuation'`.
- **`SpeedDialFab.tsx`:** Actions: **Add Goods (Guide)**, **Add Cash**, **Bulk Add Donations**, **Add Charity**. Hidden while `activeTab === 'valuation' && (basket.items.length > 0 || basket.editingBatchId !== null)` so it never overlaps the sticky Basket Checkout bar.

### 3.2 Reusable `$` Currency Input (`src/client/components/CurrencyInput.tsx`)
- Pure formatting helpers in `src/client/currency.ts` (unit-tested in `tests/currency.test.ts`):
  - `sanitizeCurrencyDraft(raw: string): string` — strips non-numeric chars except the first decimal point and caps fractional digits to 2.
  - `formatCurrencyDraftOnBlur(raw: string): string` — formats valid numbers to 2 fixed decimals (`12` → `12.00`, `12.5` → `12.50`, `.75` → `0.75`; empty stays `''`).
  - `formatCurrencyValue(n: number | null | undefined): string` — returns `n.toFixed(2)` when finite, else `''`.
- `CurrencyInput` renders an embedded `$` prefix inside a `relative` wrapper (`inputMode="decimal"`, `tabular-nums`, right-aligned or left-padded `pl-7`), allowing free entry of dollars and cents without fighting cursor position and auto-formatting to `.00` on blur.
- Used across `BasketCheckoutModal` (Unit FMV), `ValuationTab` (Custom Item Unit FMV), `DonationModal` (Goods Unit FMV & Cash Amount), `AdminPanel` (Promote High/Med FMV), and `BulkUploadModal` (Unit FMV).

### 3.3 Unified Donation Basket State (`src/client/guideBasket.ts`)
- One unified `BasketState` powers **both** creating new drop-offs and editing existing drop-offs:
  ```ts
  export interface BasketItem {
    lineId: string; // stable unique key (e.g. 'cat:42:High', 'existing:<donationId>', 'custom:<uuid>')
    donationId?: string; // present for existing saved rows when editing a drop-off
    expectedUpdatedAt?: string;
    catalogItem: CatalogItem | null;
    itemName: string;
    category: string;
    quality: GoodsQuality; // 'High' | 'Medium' | 'Custom'
    quantity: number; // >= 0 (0 stays visible in Checkout and is dropped/deleted on save)
    unitFmv: number;
    isCustomItem: boolean;
    notes: string;
  }

  export interface BasketState {
    editingBatchId: string | null; // null = new basket; non-null = reopening an existing drop-off
    originalDonationIds: string[]; // all saved donationIds originally in the edited drop-off
    charityId: string;
    donationDate: string; // YYYY-MM-DD
    receiptRef: string; // '\n'-delimited refs
    items: BasketItem[];
  }
  ```
- Pure helpers (unit-tested in `tests/guideBasket.test.ts`):
  - `createEmptyBasket(date?)`
  - `loadBasketFromExistingDropOff(rows, catalog, fallbackBatchId)` — maps existing `DonationRecord[]` into `BasketState` preserving `donationId`, `expectedUpdatedAt`, `editingBatchId`, `originalDonationIds`, matching `catalogItem` by name when present, and copying `charityId`, `donationDate`, `receiptRef`.
  - `stepGuideCatalogTier(state, catalogItem, tier: 'High' | 'Medium', delta: 1 | -1)`:
    - Matches an existing catalog line for `(catalogItem.rowIndex, tier)` (preferring lines matching that exact tier FMV).
    - On `+1`: increments qty if found, else appends a new line at `tier` (`effectiveHigh` or `effectiveMedium`).
    - On `-1`: decrements qty to `Math.max(0, qty - 1)`; removes the line on the Guide storefront ONLY if `qty === 0 && !line.donationId` (existing saved rows remain at `qty = 0` so Checkout shows *"removes on save"*).
  - `stepCheckoutItemQty(state, lineId, delta)` — clamps at `Math.max(0, qty + delta)` and **never** auto-removes the row (stays visible at `0` qty until Trash is clicked or Save drops/deletes it).
  - `removeBasketLine(state, lineId)` — explicit removal via Trash button.
  - `setBasketLineCondition(state, lineId, cond: 'High' | 'Medium')` — snaps `unitFmv` to catalog item's `effectiveHigh` or `effectiveMedium` and sets `quality = cond`.
  - `setBasketLineFmv(state, lineId, fmv: number)` — updates `unitFmv` and automatically derives `quality`: `'High'` if `fmv === catalogItem.effectiveHigh`, `'Medium'` if `fmv === catalogItem.effectiveMedium`, otherwise `'Custom'`.
  - `addCustomItemToBasket(state, { itemName, quantity, unitFmv, notes? })`
  - `computeBasketTotals(items)` → `{ activeLineCount, zeroLineCount, totalQuantity, totalValue }` (only `quantity > 0` counts toward `activeLineCount`, `totalQuantity`, `totalValue`).
  - `buildBasketSyncPayload(state, newBatchId)` → `{ inputs: DonationInput[]; deleteIds: string[]; batchId: string }`:
    - Uses `state.editingBatchId || newBatchId` so editing **never** creates a new `batchId`.
    - `inputs`: all items with `quantity > 0` (preserving `donationId` & `expectedUpdatedAt` on existing rows, stamping `batchId`, `charityId`, `donationDate`, `receiptRef` on every row).
    - `deleteIds`: any ID in `state.originalDonationIds` that was either removed via Trash or dropped to `quantity === 0`.
  - `hasBasketConflict(state, nextCharityId, nextEditingBatchId)` → `boolean` (true whenever `state.items.length > 0` and switching target charity or opening a different drop-off for edit would discard/reassign unsaved basket work).

### 3.4 Valuation Guide Storefront (`ValuationTab.tsx`, `CatalogExplorer.tsx`)
- **Responsive Direct High / Med Pickers on every Guide row (`CatalogExplorer.tsx`):**
  - **Mobile (`< sm`):** Stacked layout (`flex-col gap-1.5`): Item Name + Category Path on top, 2-column full-width **`+ High · $12.00`** / **`+ Med · $6.00`** buttons underneath.
  - **Desktop (`sm+`):** Single compact horizontal row (`sm:flex-row sm:items-center sm:justify-between sm:gap-3`): Item Name + Category Path on left (`min-w-0 flex-1`), two aligned `sm:w-[128px]` pills side-by-side on right (`sm:flex sm:items-center sm:gap-2 sm:shrink-0`).
  - Once tapped, each active tier pill morphs into an inline stepper (`High · 2` with `−` / `+`, or `Med · 1` with `−` / `+`), letting users add High, Med, or both tiers of the same item in one tap.
  - No `Default: High | Med` header toggle needed.
- **Active Context Banner (`ValuationTab.tsx`):**
  - When `editingBatchId !== null`: amber banner `Editing drop-off: <Charity> · <Date>` + **`Back to Basket`** button.
  - When `editingBatchId === null && basket.charityId`: emerald pill `Donating to: <Charity>` + `×` clear + subtle **`Log Cash instead`** link.
- **Custom Item Entry right in Guide:**
  - Compact **`+ Custom`** button beside the search bar + inline **`+ Add "<query>" as custom item`** row whenever search has no exact catalog match.
  - Inline drawer with Item Name, Qty, `$` `CurrencyInput` Unit FMV, and **Add to Basket** / **Cancel**.
- **Sticky Basket Bar (`ValuationTab.tsx`):**
  - Shown at `bottom-[60px] sm:bottom-5` whenever `basket.items.length > 0 || basket.editingBatchId !== null`.
  - Displays `N items · $Total`, charity/edit status, and **`Checkout →`** (or **`Review Edit →`** when editing).

### 3.5 Unified Basket Checkout & Edit Drop-Off Modal (`BasketCheckoutModal.tsx`)
- Powers **both** new drop-off checkout (`editingBatchId === null`) and editing an existing drop-off (`editingBatchId !== null`).
- Uses `ui.modalBackdrop` + `ui.modalPanel max-w-2xl` + `useScrollLock(true)`.
- **Section 1 — Drop-Off Details:**
  - **Charity** `<select>` + **`+ New Charity`** (reuses `CharityModal` + `temp-charity-*` reconciliation).
  - **Donation Date** `<input type="date">`.
  - **Receipts** via shared multi-receipt **`ReceiptField`**.
- **Section 2 — Items:**
  - Header with **`+ Add More Items`** button (closes modal and switches to Guide tab while keeping `basket` loaded so you can pick more items into the exact same basket!) and **`Clear all`** (only in new-basket mode, inline confirmed when >1 line).
  - Each item card displays:
    - Item Name, `Custom` badge (if off-guide) or `Custom price` badge (if catalog item's FMV differs from High & Med), `0 qty · dropped/removes on save` badge (when `quantity === 0`, card dimmed with dashed border), live line total, and explicit **Trash (`IconTrash`)** delete button.
    - Controls row (compact inline on desktop `sm+`): `− [qty] +` stepper (min `0`, never vanishes on `−`), 2-pill **`High | Med`** toggle (catalog items only — `sm:w-[120px]`), `$` **`CurrencyInput`** Unit FMV (`w-[96px]`), and optional item note input.
- **Section 3 — Delete Entire Drop-Off (edit mode only):**
  - Rose-tinted subtle bar with inline **`Delete`** → **`Confirm | Cancel`** (no `window.confirm`), calling `donationSaveBatch(token, [], originalDonationIds)` atomically.
- **Pinned Footer:** `Basket Total`, **`Keep Browsing`** (new) / **`Cancel`** (edit — discards unsaved edit draft cleanly), and **`Complete (N)`** / **`Save Changes (N)`** (disabled in new mode if `activeLineCount === 0`; in edit mode if `activeLineCount === 0`, prompts or routes through delete confirmation so the user doesn't unintentionally delete all rows).
- **Save behavior:** Executes `handleSyncBasket(inputs, deleteIds)`, reconciles via `mergeAndPruneDonations(existing, saved, deletedIds)`, clears basket, closes modal, and switches to `'donations'` tab only on success (preserving basket + showing inline error on failure).

### 3.6 Shared Multi-Receipt Field (`ReceiptField.tsx`)
- Extracted from `DonationModal.tsx` (image compression >2 MB to JPEG 2000px/0.82, 5 MB limit, MIME allow-list, `api.receiptUpload`).
- Supports 0–10 receipts: renders each entry from `parseReceiptRefs(value)` with its label and individual **Remove** button, plus **`Attach File (PDF/Image)`** upload button AND inline **"Paste Drive link or filename"** + **`Add`** input.
- Reused in `BasketCheckoutModal` and `DonationModal` (`add-cash` & `edit` Cash).

### 3.7 3-Layer Donations Accordion (`src/client/donationGroups.ts`, `DonationsTab.tsx`)
- **Pure grouping module `src/client/donationGroups.ts` (unit-tested in `tests/donationGroups.test.ts`):**
  - Goods grouping key: `d.batchId ? 'batch:' + d.batchId : 'legacy:' + d.charityId + '|' + normalizeYmdDate(d.donationDate) + '|' + d.receiptRef`.
  - Cash rows: standalone entries (never merged into goods baskets).
  - Sorted newest `donationDate` desc, tie-break `createdAt` desc.
  - Concise preview helper (`Winter Coat × 2` for 1 line; `3 items · Dress Shirt, End Table +1` for multi-line).
  - `resolveUnfilteredBasketRows(allYearDonations, basketEntry)` ensures reopening a basket for edit (even while a Donations search filter is active) ALWAYS loads every item in that basket.
- **`DonationsTab.tsx` Rendering:**
  - **Layer 1 — Charity Header (`By Charity` mode):** Flex container with left collapse `<button>` and right sibling **`+ Donate`** `<button>` (hidden if charity is archived).
  - **Layer 2 — Goods Basket Header (collapsed by default; auto-expanded while `search.trim()` is non-empty):**
    - Top row: left expand `<button>` (chevron, `Goods` badge, Date, item preview) + right **Basket Total**.
    - Actions row: clickable receipt pill(s) opening `ReceiptViewerModal(firstItem, receiptIndex)` (or copying text ref), **`+ Add Receipt`** / **`+ Receipt`** button (reopens that drop-off in `BasketCheckoutModal` focused on Receipts), and **`Edit Basket`** button (reopens that drop-off in `BasketCheckoutModal`).
  - **Layer 2 — Cash Row:** Standalone row with `Cash` badge, Date, Payment Type, clickable receipt pill(s), **`+ Add Receipt`** / **`+ Receipt`** (opens `DonationModal` edit-cash), Notes, Amount, **`Edit`**, **`Delete`**.
  - **Layer 3 — Expanded Goods Basket Breakdown:**
    - Indented rows listing each item (`itemName`, `Custom price` badge when `quality === 'Custom'`, `quality · Qty N × $FMV`, notes, line total, individual **`Edit`** opening `DonationModal` edit-goods, and **`Delete`** opening `ConfirmDeleteModal`).
  - **Chronological mode:** Same Layer 2 expandable Goods Basket cards (with Charity Name displayed on Layer 2) interleaved with Cash rows.
- **`BulkUploadModal.tsx` alignment:** Generates one fresh UUID `batchId` per bulk submit and uses `CurrencyInput` for Unit FMV so bulk uploads appear as one expandable basket card in `DonationsTab`.

### 3.8 Slim `DonationModal.tsx` (`Add Cash` & Quick Single-Item `Edit`)
- `mode: 'add-cash' | 'edit'` (no `'add-goods'` mode).
- **`add-cash` mode:** Title `Add Cash Donation`; hides `Goods | Cash` toggle; Charity defaults to `""` when >1 active charity (or sole active / prefilled charity); Date, `$` `CurrencyInput` Amount, Payment Type, multi-receipt `ReceiptField`, Notes; `Cancel`, `Save & Add Another`, `Save`.
- **`edit` mode (Cash):** Charity, Date, `$` `CurrencyInput` Amount, Payment Type, multi-receipt `ReceiptField`, Notes; `Cancel`, `Save`.
- **`edit` mode (Goods — Layer 3 quick single-item edit):**
  - Quiet read-only drop-off banner at top: `Drop-Off: <Charity> · <Date>` + **`Edit full basket →`** button (switches directly into `BasketCheckoutModal` for that drop-off!).
  - **Item Description** with inline live Valuation Guide typeahead (`searchCatalogItems(catalog, query, 12)`), clear `×` button, and category-tree-only **`Browse categories`** toggle (`CatalogExplorer` with `hideSearch = true`, zero duplicate search bar).
  - **Condition (`High | Med` only)** when matched to a catalog item (both unselected + subtle `Custom price` badge if FMV differs from guide values; omitted for off-guide custom items).
  - **Quantity** + `$` **`CurrencyInput`** Unit FMV + **Item Note**.
  - Preserves existing `batchId`, `charityId`, `donationDate`, and `receiptRef` cleanly.

### 3.9 Admin Panel Category & Subcategory Promotion (`src/client/catalogPromote.ts`, `AdminPanel.tsx`)
- Pure helper `src/client/catalogPromote.ts` (unit-tested in `tests/catalogPromote.test.ts`):
  - `inferDefaultCatalogPlacement(catalog, suggestion)` infers default `(category, sub1, sub2, sub3)` from `suggestedCategory` or top `searchCatalogItems` token match.
  - `getSubOptionsAtPath(tree, path)` lists sorted child category names.
  - `buildPromotePayload(draft)` validates non-empty `category`, positive High/Med FMV, resolves `+ New…` text fields, and returns `PromoteSuggestionPayload` + preview path via `normalizeCatalogPath`.
- `AdminPanel.tsx` receives `catalog: CatalogItem[]` from `App.tsx`; clicking **Promote** expands an inline form with Item Name, cascading **Category → Sub1 → Sub2 → Sub3** pickers (`+ New…`), `$` `CurrencyInput` High/Med FMV, live path preview, and **Cancel** | **Confirm & Promote**.

---

## 4. Tap-Target Table

| Screen | Control | Behavior |
|---|---|---|
| **DonationsTab** | Charity header (left button) / `+ Donate` | Expands/collapses charity / opens Cash modal (`defaultType === 'cash'`) or routes to Guide basket for that charity |
| **DonationsTab** | Goods Basket header (left button) | Expands/collapses Layer 3 item breakdown |
| **DonationsTab** | Basket / Cash receipt pill | Opens `ReceiptViewerModal` for that `receiptIndex` (or copies text ref) |
| **DonationsTab** | Goods Basket `+ Add Receipt` / `Edit Basket` | Reopens `BasketCheckoutModal` preloaded with all unfiltered items in that basket (conflict modal if an unsaved new basket has items) |
| **DonationsTab** | Layer 3 item `Edit` / `Delete` | Opens slim `DonationModal` (`edit` goods) / `ConfirmDeleteModal` |
| **DonationsTab** | Cash row `+ Add Receipt` / `Edit` / `Delete` | Opens slim `DonationModal` (`edit` cash) / `ConfirmDeleteModal` |
| **CharitiesTab** | Charity card `+ Donate` | Same unified `handleDonateForCharity` handler |
| **SpeedDialFab** | `Add Goods`, `Add Cash`, `Bulk Add`, `Add Charity` | Jumps to Guide / opens Cash modal / opens Bulk modal / opens Charity modal (FAB hides on Guide when basket active) |
| **ValuationTab** | Guide row `+ High $X` / `+ Med $Y` (or inline stepper) | Adds/increments/decrements that exact item tier directly in the basket |
| **ValuationTab** | `+ Custom` / inline `"Add '<query>' as custom item"` | Expands inline custom-item drawer (Name, Qty, `$` Unit FMV) → adds to basket |
| **ValuationTab** | Active charity pill `×` / `Log Cash instead` / `Back to Basket` | Clears basket charity / opens Cash modal for that charity / returns to `BasketCheckoutModal` |
| **ValuationTab** | Sticky Basket Bar `Checkout →` / `Review Edit →` | Opens `BasketCheckoutModal` |
| **BasketCheckoutModal** | Charity (`+ New`), Date, `ReceiptField`, `+ Add More Items`, item `−`/`+`/`High`/`Med`/`$`/Trash, `Delete Entire Drop-Off`, `Keep Browsing`/`Cancel`, `Complete`/`Save Changes` | Full drop-off creation or in-place basket editing under one `batchId` and one atomic `donationSaveBatch` call |
| **BasketSwitchModal** | `Switch / Continue`, `Review current basket first`, `Cancel` | Resolves switching charity or opening an existing basket when an unsaved basket already holds items |
| **DonationModal (Edit Goods)** | `Edit full basket →`, Item Description + live matches + `Browse categories`, `High \| Med`, Qty, `$` Unit FMV, Note | Quick single-item edit without duplicating drop-off metadata |
| **AdminPanel** | Suggestion `Promote` → `Confirm & Promote` / `Cancel` | Expands cascading Category/Sub1/Sub2/Sub3 + `$` FMV editor; writes full path to `Valuation Guide` & reloads catalog |

---

## 5. Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation |
|---|---|---|
| Add trailing `batch_id` column (Col 19) to `Donations` | Existing live sheet has 18 columns; naive header checks or row reads could fail | Upgrade `ensureSchema` to append missing trailing header cells non-destructively; treat missing Col 19 as `""` in `rowToDonation`; unit-test 18→19 column compatibility in `tests/sheets.test.ts` & `tests/api.test.ts` |
| Store multiple receipts `\n`-delimited in `receipt_ref` | Line 2+ could carry a Sheets formula prefix or unbounded entries | Sanitize every non-empty line via `sanitizeSheetCell`, enforce max 10 receipts in `validateDonationInput` & `formatReceiptRefs`, and test in `tests/receipts.test.ts` & `tests/validation.test.ts` |
| Reopening an existing basket can simultaneously edit, add, and delete rows | Splitting saves and deletes across 2 RPCs could leave a half-updated basket on error | Extend `donationSaveBatch(token, inputs, deleteIds)` to apply updates, bulk appends, and descending-row deletes under **one `ScriptLock`** with `isDriveFileReferencedInRows` checked afterward + unit tests in `tests/api.test.ts` |
| Direct `+ High` & `+ Med` buttons on every Guide row | Full-width stacked buttons look overly tall on desktop | Responsive layout: stacked 2-column pills on `< sm`, compact single horizontal row with aligned `128px` pills on `sm+` |
| Remove clickable `Custom` pill | Users might wonder whether Unit FMV is directly editable | Keep `$` `CurrencyInput` always enabled beside `High \| Med`, showing a subtle `"Custom price"` badge whenever FMV differs from guide values |
| Keep qty `0` rows visible inside Basket Checkout | Users might think a `0`-qty row will save as a `$0` donation | Dim `0`-qty cards with an explicit `"0 qty · dropped/removes on save"` pill and filter `quantity > 0` in `buildBasketSyncPayload` (unit-tested) |
| Embedded `$` `CurrencyInput` auto-formatting `.00` | Formatting on every keystroke fights cursor position while typing cents | Sanitize digits + single `.` (max 2 decimals) on input and format `.toFixed(2)` only on blur or `High`/`Med` click (unit-tested in `tests/currency.test.ts`) |
| Opening an existing basket or tapping `+ Donate` on Charity B while unsaved basket has items | Could silently discard or reassign unsaved items | Guard with `BasketSwitchModal` whenever `hasBasketConflict` is true |
| `+ Donate` in Donations charity header & receipt/edit buttons in Layer 2 header | Nested `<button>` elements break clicks & accessibility | Use flex rows with sibling `<button>` elements (left collapse toggle, right actions) |
| Hide mobile Hero off Donations tab & hide FAB when sticky Basket Bar shows | Year total / FAB temporarily off-screen on Guide | Keep Year selector in `TopBar`, desktop 3-card `KpiStrip`, Donations 1 tap away on bottom nav, and FAB returning immediately when basket is empty or tab changes |
| Inline Admin Promote placement editor | Adds 1 confirmation tap vs instant Promote | Pre-fill FMV + infer closest Category/Subcategory path via `inferDefaultCatalogPlacement` so 1-click confirm works when the guess is right |

# Unified Donation Basket, Multi-Receipt 3-Layer History & Catalog Promotion Implementation Plan

> **For agentic workers:** Use the `subagent-driven-development` skill or inline-hybrid execution to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify all Goods donation creation and drop-off editing into the Valuation Guide Storefront + Basket Checkout flow with unique `batchId`s, multi-receipt support, `$` currency inputs, a 3-layer Donations accordion, mobile-only-on-Donations Hero visibility, slim Cash/Edit modals with live typeahead, and cascading Admin Panel category/subcategory promotion.

**Architecture:** Extend `Donations` with a non-destructive trailing `batch_id` column (Col 19), newline-delimited multi-receipts (`receipt_ref`, max 10) with indexed Drive streaming and server-side Drive refcount protection, and atomic `donationSaveBatch(token, inputs, deleteIds)` under one `ScriptLock`. On the client, isolate all basket, grouping, currency, and catalog-promotion logic into pure unit-tested TypeScript modules consumed by modular Preact components (`CurrencyInput`, `ReceiptField`, `BasketCheckoutModal`, `BasketSwitchModal`, updated `CatalogExplorer`, `ValuationTab`, `DonationsTab`, `DonationModal`, `AdminPanel`, and `App`).

**Tech Stack:** Preact 10, TypeScript (strict), Tailwind CSS, Vite (`vite-plugin-singlefile`), Google Apps Script V8 (`esbuild`), Vitest.

**Estimate:** 2–3 hours (inline-hybrid: shared/server + pure client logic + UI components + full review & live CI/CD deploy).

**Spec:** `docs/specs/2026-12-28-donation-basket-and-promotion-design.md`

**Facts:** `docs/plans/2026-12-28-donation-basket-and-promotion-facts.md`

---

## Global Constraints
- Zero `new URL(` or `new URLSearchParams(` in `src/server/` or `src/shared/` (`tests/appsScriptTripwire.test.ts`).
- Zero `backdrop-blur` and zero `window.confirm` / `confirm(` in `src/client/` (`tests/styleTripwire.test.ts`).
- All cards, modals, buttons, inputs, and badges use `src/client/ui.ts` tokens supporting Light, Dark, and System themes.
- Strict multi-user isolation: every server RPC derives `userId` strictly from `requireSession` / `requireAdmin` — never trust client-supplied `userId`.
- Zero data loss on existing 18-column `Donations` rows (`batchId?: string` optional on `DonationRecord` so pre-existing `localStorage` caches render cleanly on first paint).
- Approved visual reference: `docs/mockups/donations-3layer-and-editing.html` (mobile stacked 2-col High/Med pills on `< sm`, desktop single horizontal row with aligned `128px` pills on `sm+`).

## Review Focus
1. **Numeric bounds & cleared/empty fields:** Quantity (`0..10000` inside basket draft, strictly integer `1..10000` on save; `0` dropped/deleted, never saved as `0`), Unit FMV (`0.01..100000`; cleared/empty field is invalid on save, never silently defaults to guide price), Cash Amount (`0.01..10000000`; cleared/empty is invalid), Admin Promote High/Med FMV (`> 0` finite numbers; empty or `<= 0` rejected), Receipts count (`0..10`; >10 rejected both client and server). Pinned in Tasks 1, 2, 3, 7.
2. **Multi-receipt formula injection & Drive refcount safety:** Line 2+ of a `\n`-delimited `receiptRef` starting with `=`, `+`, `-`, `@`, `\t`, or `\r` must be sanitized with `sanitizeSheetCell`; deleting 1 of N sibling rows or removing 1 of 2 receipts must never trash a Drive file still referenced by another row of the same user. Pinned in Tasks 1 & 2.
3. **Editing an existing basket with simultaneous edits, additions, and 0-qty/Trash removals:** `buildBasketSyncPayload` must preserve the exact `editingBatchId` (never generate a new `batchId`), send kept/updated/new rows in `inputs`, send removed/0-qty `originalDonationIds` in `deleteIds`, and `handleDonationSaveBatch` must delete rows in descending sheet row order so indices never shift mid-loop. Pinned in Tasks 2 & 3.
4. **Derived UI indicators after every mutation/reset:** Mobile bottom-nav Guide badge (`Guide (N)`), sticky Basket Bar visibility/totals, Speed-Dial FAB hide/show, `KpiStrip` totals, and `AdminPanel` pending suggestions count must all recompute immediately on basket add/step/remove/clear/checkout/edit/delete and sign-out. Pinned in Tasks 3, 5, 6, 8.
5. **Reopening a basket while a Donations search filter is active or while a `temp-` write is in flight:** Reopening must load all unfiltered sibling rows via `resolveUnfilteredBasketRows` (never a partial filtered slice) and refuse editing/deleting if any row in the basket has a `temp-` ID still syncing. Pinned in Tasks 3 & 8.

## Entry Paths
| Entry Path / Writer | Expected Behavior | Test / Verification |
|---|---|---|
| Primary create path: Guide `+ High` / `+ Med` → Sticky Bar → `BasketCheckoutModal` → `donationSaveBatch` | Stamps one fresh UUID `batchId`, saves all `qty > 0` rows in 1 batch, clears basket, switches to Donations | Task 2 (`api.test.ts`), Task 3 (`guideBasket.test.ts`), Task 5 & 8 |
| Primary edit path (drop-off): Donations Layer 2 `Edit Basket` or `+ Add Receipt` → `BasketCheckoutModal` → `donationSaveBatch(inputs, deleteIds)` | Loads all unfiltered rows for that basket, preserves original `batchId` (or stamps one shared `batchId` on legacy group), updates/adds/deletes atomically | Task 2 (`api.test.ts`), Task 3 (`guideBasket.test.ts`, `donationGroups.test.ts`), Task 5 & 8 |
| Secondary edit path (single item): Donations Layer 3 `Edit` → `DonationModal(mode='edit')` → `donationSave` | Edits single Goods item (live typeahead + `High\|Med` + `$` FMV), preserves existing `batchId`, `charityId`, `donationDate`, `receiptRef` | Task 2 (`api.test.ts`), Task 6 & 8 |
| Cash create & edit path: FAB `Add Cash`, cash-charity `+ Donate`, Guide `Log Cash instead`, Cash row `Edit`/`+ Add Receipt` → `DonationModal` → `donationSave` | Opens Cash-only modal (`""` charity default if >1 active charity, prefilled if launched from charity or 1 active), supports multi-receipts | Task 1 (`validation.test.ts`), Task 6 & 8 |
| Bulk upload writer: `BulkUploadModal` → `donationSaveBatch` | Stamps one fresh UUID `batchId` across all bulk rows and uses `$` `CurrencyInput` for FMV | Task 5 (`BulkUploadModal.tsx`) |
| Mid-basket charity creation: `+ New Charity` inside `BasketCheckoutModal` or `DonationModal` | Optimistically sets `temp-charity-*`, reconciles to real `charityId` via `pendingCharityIdsRef` before save and rolls back on failure | Task 8 (`App.tsx`) |
| Basket conflict entry: tapping `+ Donate` on Charity B or `Edit Basket` while an unsaved basket has items | Opens `BasketSwitchModal` (**Switch / Continue** vs **Review current basket first** vs **Cancel**) | Task 3 (`guideBasket.test.ts`), Task 4, Task 8 |
| First paint after deploy with pre-existing `localStorage` cache (missing `batchId` property) | `DonationRecord.batchId` is optional (`d.batchId \|\| ''`), legacy rows group cleanly by `(charityId, date, receiptRef)` until bootstrap completes | Task 1 (`types.ts`), Task 3 (`donationGroups.test.ts`) |
| First write against existing 18-column `Donations` Google Sheet | `ensureSchema` appends `'batch_id'` into Col 19 without disturbing cols 1–18; `rowToDonation` handles 18-col rows cleanly | Task 2 (`sheets.test.ts`, `api.test.ts`) |
| Multi-receipt streaming (`receiptGetFile(token, id, idx)`) | Validates ownership, parses `parseReceiptRefs`, bounds-checks `idx`, streams selected `drive` or admin `url` file | Task 2 (`receipts.test.ts`) |
| Sign-out / second checkout in same session | Resets `basket`, `checkoutOpen`, `switchPrompt`, `donationModal`, `viewerTarget` cleanly | Task 8 (`App.tsx`) |
| Client validation mirroring server `validateDonationInput` | `BasketCheckoutModal`, `DonationModal`, and `BulkUploadModal` call shared `validateDonationInput` directly (`src/shared/validation.ts`) | Task 1 (`validation.test.ts`) |

## Absence Matrix
| Absent / Partial Condition | Ruling | Owning Task & Test |
|---|---|---|
| Legacy 18-column `Donations` row (Col 19 missing / `undefined`) | Hold & default `batchId = ''`; never drop row; group by `(charityId, date, receiptRef)` | Task 2 (`sheets.test.ts`, `api.test.ts`), Task 3 (`donationGroups.test.ts`) |
| Cached `localStorage` `DonationRecord` with `batchId === undefined` | Treat as `''` in `groupDonationsForView` and `mergeAndPruneDonations` | Task 3 (`donationGroups.test.ts`, `clientState.test.ts`) |
| `receiptGetFile` called with out-of-range `receiptIndex` or empty `receiptRef` | Reject with `NOT_FOUND` (never trash or fall back to another user's file) | Task 2 (`receipts.test.ts`) |
| `donationSaveBatch` called with a `deleteIds` entry owned by another user or missing | Abort entire locked batch (`FORBIDDEN` / `NOT_FOUND`) before writing or deleting any row | Task 2 (`api.test.ts`) |
| `donationSaveBatch` fails mid-RPC (network / `CONFLICT` / `BUSY`) | Hold: keep client basket open & intact, roll back optimistic state, display inline error | Task 5 (`BasketCheckoutModal.tsx`), Task 8 (`App.tsx`) |
| `Catalog_Suggestions` row with empty or unknown `suggestedCategory` | Infer best matching catalog path or fall back to `'General'`; require non-empty category before Confirm | Task 3 (`catalogPromote.test.ts`), Task 7 (`AdminPanel.tsx`) |

## Decisions → Downsides → Mitigations
| Decision | Downside | Mitigation | Task / Test |
|---|---|---|---|
| Col 19 `batch_id` on `Donations` + optional `DonationRecord.batchId` | Existing 18-col sheets & cached `localStorage` objects lack `batch_id` | Non-destructive trailing-header append in `ensureSchema`; `rowToDonation` defaults missing Col 19 to `''`; `DonationRecord.batchId?: string` | Task 1, Task 2 (`sheets.test.ts`, `api.test.ts`), Task 3 (`donationGroups.test.ts`) |
| Multi-receipts stored `\n`-delimited in `receipt_ref` | Line 2+ formula injection or unbounded cell growth | Per-line `sanitizeSheetCell` + max 10 receipts enforced in `receiptRef.ts` and `validation.ts` | Task 1 (`receipts.test.ts`, `validation.test.ts`) |
| Atomic `donationSaveBatch(token, inputs, deleteIds)` | Row deletion shifts indices if deleted ascending; partial updates on auth error | Validate ALL ownership/conflicts upfront before any write; delete sheet rows in descending row index order; run refcount check post-mutation | Task 2 (`api.test.ts`) |
| Server receipt refcount guard across delete/save/batch | Deleting 1 sibling row could trash shared Drive receipt | `collectRemovedDriveRefs` + `isDriveFileReferencedInRows` across all 3 handlers before `trashDriveReceiptBestEffort` | Task 2 (`api.test.ts`, `receipts.test.ts`) |
| Direct `+ High` & `+ Med` buttons on Guide rows | Tall stretched buttons on desktop | Mobile stacked `grid-cols-2`, desktop `sm:flex-row` with aligned `sm:w-[128px]` pills | Task 5 (`CatalogExplorer.tsx`) |
| Keep `0`-qty rows visible in Checkout + explicit Trash | Could accidentally save `$0` rows | Dim with `"0 qty · dropped/removes on save"` badge; filter `quantity > 0` in `buildBasketSyncPayload` | Task 3 (`guideBasket.test.ts`), Task 5 (`BasketCheckoutModal.tsx`) |
| Shared `$` `CurrencyInput` formatting `.00` on blur | Fighting cursor if formatted mid-keystroke | Pure `sanitizeCurrencyDraft` on input + `formatCurrencyDraftOnBlur` on blur/preset | Task 3 (`currency.test.ts`), Task 4 (`CurrencyInput.tsx`) |
| Unified `BasketCheckoutModal` for new & edited drop-offs | Opening edit while unsaved new basket has items could lose work | `hasBasketConflict` + `BasketSwitchModal` guard | Task 3 (`guideBasket.test.ts`), Task 4 (`BasketSwitchModal.tsx`), Task 8 (`App.tsx`) |
| Sibling `<button>` layout for Donations Layer 1 & Layer 2 headers | Nested `<button>` invalid HTML & accidental collapse | Flex containers with left collapse `<button>` and right sibling action `<button>`s | Task 6 (`DonationsTab.tsx`) |
| Hide mobile Hero off Donations tab & FAB while Basket Bar active | Year total / FAB temporarily off-screen on Guide | Keep Year selector in `TopBar`, desktop 3-card `KpiStrip`, Donations 1 tap away | Task 6 (`KpiStrip.tsx`, `SpeedDialFab.tsx`), Task 8 (`App.tsx`) |
| Inline Admin Promote placement editor | Extra confirm tap vs 1-click Promote | Auto-infer closest existing Category/Subcategory via `inferDefaultCatalogPlacement` | Task 3 (`catalogPromote.test.ts`), Task 7 (`AdminPanel.tsx`) |

## Task Order
- **Task 1** (Sequential foundation): Shared types, multi-receipt helpers, validation, PDF export.
- **Task 2** (After Task 1; parallel with Task 3): Server schema (`batch_id`), atomic `donationSaveBatch(inputs, deleteIds)`, receipt refcount guard, indexed `receiptGetFile`, 4-level `adminResolveSuggestion`, RPC wiring (`server/index.ts`, `client/api.ts`).
- **Task 3** (After Task 1; parallel with Task 2): Pure client modules (`currency.ts`, `guideBasket.ts`, `donationGroups.ts`, `catalogPromote.ts`, `state.ts` `mergeAndPruneDonations`).
- **Task 4** (After Tasks 1 & 3; parallel with Task 2): Shared UI primitives (`CurrencyInput.tsx`, `ReceiptField.tsx`, `BasketSwitchModal.tsx`, `ReceiptViewerModal.tsx`, `Icons.tsx`).
- **Task 5** (After Tasks 3 & 4; parallel with Tasks 6 & 7): Guide Storefront & Basket Checkout (`CatalogExplorer.tsx`, `ValuationTab.tsx`, `BasketCheckoutModal.tsx`, `BulkUploadModal.tsx`).
- **Task 6** (After Tasks 3 & 4; parallel with Tasks 5 & 7): 3-Layer Donations Accordion, Slim `DonationModal`, Mobile Hero & FAB (`DonationsTab.tsx`, `DonationModal.tsx`, `KpiStrip.tsx`, `SpeedDialFab.tsx`).
- **Task 7** (After Tasks 2, 3 & 4; parallel with Tasks 5 & 6): Admin Panel cascading category/subcategory promotion (`AdminPanel.tsx`).
- **Task 8** (Sequential after Tasks 2, 5, 6, 7): `App.tsx` unified wiring, `docs/style-guide.md`, full `npm test` + `npm run typecheck` + `npm run build`.

---

### Task 1: Shared Types, Multi-Receipt Helpers, Validation & PDF Export

**Runs:** first (foundation for all downstream tasks)

**Files:**
- Modify: `src/shared/types.ts:49-91, 130-132`
- Modify: `src/shared/receiptRef.ts:1-44`
- Modify: `src/shared/validation.ts:96-198`
- Modify: `src/shared/pdfTemplate.ts:1-3, 103-114, 142-155`
- Test: `tests/receipts.test.ts`, `tests/validation.test.ts`, `tests/pdfTemplate.test.ts`

**Interfaces:**
- Produces:
  - `DonationRecord.batchId?: string`, `DonationInput.batchId?: string`, `DonationBatchSaveResult = { saved: DonationRecord[]; deletedIds?: string[] }`, `PromoteSuggestionPayload` in `src/shared/types.ts`.
  - `MAX_RECEIPTS_PER_DONATION = 10`, `parseReceiptRefs(raw: string | undefined | null): ParsedReceiptRef[]`, `formatReceiptRefs(refs: string[]): string` in `src/shared/receiptRef.ts`.
  - Updated `validateDonationInput` supporting multi-line sanitized `receiptRef` (max 10) and optional `batchId` (`/^[A-Za-z0-9_-]{1,64}$/`).

- [ ] **Step 1: Write failing tests**
  - In `tests/receipts.test.ts`:
    - `parseReceiptRefs splits newline-delimited refs, trims blanks, deduplicates, and preserves single-ref compatibility` (pins single `drive:...` returns 1 item; 2 newline-separated refs return 2 items in order; duplicate lines collapse).
    - `formatReceiptRefs trims, deduplicates, and caps at MAX_RECEIPTS_PER_DONATION (10)`.
    - `parseReceiptRef returns the first non-empty parsed ref when given multi-line input`.
  - In `tests/validation.test.ts`:
    - `validateDonationInput sanitizes formula prefixes on every line of multi-receipt receiptRef and rejects > 10 receipts`.
    - `validateDonationInput accepts valid batchId and rejects malformed or >64-char batchId`.
  - In `tests/pdfTemplate.test.ts`:
    - `buildAnnualReceiptHtml renders comma-separated labels for multi-receipt cash and goods donations`.

- [ ] **Step 2: Run focused tests to verify failure**
  - Run: `npx vitest run tests/receipts.test.ts tests/validation.test.ts tests/pdfTemplate.test.ts`
  - Expected: FAIL (missing `parseReceiptRefs`, `formatReceiptRefs`, `batchId`, multi-receipt validation).

- [ ] **Step 3: Implement shared changes**
  - `src/shared/types.ts`: add `batchId?: string` to `DonationRecord` (after `sourceKey`) and `DonationInput` (after `notes`); add `deletedIds?: string[]` to `DonationBatchSaveResult`; export `PromoteSuggestionPayload` after `CatalogSuggestion`.
  - `src/shared/receiptRef.ts`: export `MAX_RECEIPTS_PER_DONATION = 10`, `parseReceiptRefs`, and `formatReceiptRefs`; update `parseReceiptRef` to parse the first non-empty line if `\n` is present (pure string splitting, no `new URL(`).
  - `src/shared/validation.ts` (`validateDonationInput`, anchor line 115 `const receiptRef = sanitizeSheetCell(input.receiptRef ?? '');`): split `input.receiptRef` on `/\r?\n/`, trim/filter non-empty lines, push error if length > `MAX_RECEIPTS_PER_DONATION`, sanitize each line with `sanitizeSheetCell`, deduplicate, join with `'\n'`. Validate optional `input.batchId`: trim, if non-empty assert `/^[A-Za-z0-9_-]{1,64}$/`, include on `sanitized` when provided (`input.batchId !== undefined`).
  - `src/shared/pdfTemplate.ts`: import `parseReceiptRefs`; update lines 109 and 147 to join `parseReceiptRefs(d.receiptRef).map((r) => r.label).join(', ')`.

- [ ] **Step 4: Run tests + Apps Script tripwire**
  - Run: `npx vitest run tests/receipts.test.ts tests/validation.test.ts tests/pdfTemplate.test.ts tests/appsScriptTripwire.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/shared/types.ts src/shared/receiptRef.ts src/shared/validation.ts src/shared/pdfTemplate.ts tests/receipts.test.ts tests/validation.test.ts tests/pdfTemplate.test.ts`
  - `git commit -m "feat(shared): add batchId, multi-receipt helpers, validation, and PDF multi-receipt labels"`

---

### Task 2: Server Schema (`batch_id`), Atomic Basket Sync, Receipt Refcount Guard & 4-Level Catalog Promotion

**Runs:** after Task 1 (parallel with Task 3)

**Files:**
- Modify: `src/server/sheets.ts:56-76, 130-145`
- Modify: `src/server/api.ts:138-183, 430-646, 692-722, 864-881, 906-980`
- Modify: `src/server/index.ts:126-149, 218-275`
- Modify: `src/client/api.ts:180-224`
- Test: `tests/sheets.test.ts`, `tests/api.test.ts`, `tests/receipts.test.ts`

**Interfaces:**
- Gate: `trashDriveReceiptBestEffort` in `src/server/api.ts` — callers at line 451 (`handleDonationSave`), line 638 (`handleDonationSaveBatch`), and line 715 (`handleDonationDelete`) must ALL be gated by `collectRemovedDriveRefs` + `isDriveFileReferencedInRows` (0 ungated callers remaining).
- Consumes: `DonationRecord.batchId`, `DonationInput.batchId`, `DonationBatchSaveResult`, `PromoteSuggestionPayload`, `parseReceiptRefs` (Task 1).
- Produces:
  - `handleDonationSaveBatch(token, inputs, deleteIds?, deps?)` → `{ saved: DonationRecord[]; deletedIds: string[] }`
  - `handleReceiptGetFile(token, donationId, receiptIndex?, deps?)` → `ReceiptFileDownloadResult`
  - `handleAdminResolveSuggestion(token, suggestionId, action, payload?: PromoteSuggestionPayload | null, deps?)`
  - `api.donationSaveBatch(token, inputs, deleteIds?)`, `api.receiptGetFile(token, donationId, receiptIndex?)`, `api.adminResolveSuggestion(token, suggestionId, action, payload?)`.

- [ ] **Step 1: Write failing tests**
  - In `tests/sheets.test.ts`:
    - `ensureSchema appends missing trailing batch_id header to an existing 18-column Donations sheet without altering existing rows`.
  - In `tests/api.test.ts`:
    - `handleDonationSaveBatch persists batchId across items, reads legacy 18-column rows as batchId='', and supports atomic update + append + deleteIds in descending row order`.
    - `handleDonationSaveBatch aborts without modifying rows when deleteIds contains another user's donation or unknown ID`.
    - `receipt refcount guard keeps shared Drive file when 1 of 2 sibling rows is deleted or edited, and trashes it when the last reference is removed (across delete, save, and batch save)`.
    - `handleAdminResolveSuggestion writes category, sub1, sub2, sub3 using sheet convention and collapses trailing empty sub-levels`.
  - In `tests/receipts.test.ts`:
    - `handleReceiptGetFile streams the requested receiptIndex from a multi-receipt donation and throws NOT_FOUND for out-of-range index`.

- [ ] **Step 2: Run focused tests to verify failure**
  - Run: `npx vitest run tests/sheets.test.ts tests/api.test.ts tests/receipts.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Implement server & RPC contract updates**
  - `src/server/sheets.ts`:
    - Append `'batch_id'` to `TABLE_HEADERS[TAB_NAMES.DONATIONS]` (index 18).
    - In `ensureSchema` (anchor lines 135–143): when `sheet` exists and `sheet.getLastRow() > 0`, check `const existingCols = sheet.getLastColumn()`; if `existingCols < headers.length`, write `headers.slice(existingCols)` to `sheet.getRange(1, existingCols + 1, 1, headers.length - existingCols).setValues([missing])`.
  - `src/server/api.ts`:
    - Update `rowToDonation` (`batchId: String(row[18] ?? '').trim()`) and `donationToRow` (append `d.batchId || ''`).
    - Add `collectRemovedDriveRefs(oldReceiptRef, newReceiptRef)` and `isDriveFileReferencedInRows(rows, userId, fileId)` using `parseReceiptRefs`.
    - Gate `trashDriveReceiptBestEffort` in `handleDonationSave` (updating `rows[idx]` in memory first; preserving `existing.batchId` unless `s.batchId !== undefined`), `handleDonationDelete` (splicing `rows` in memory first), and `handleDonationSaveBatch`.
    - Extend `handleDonationSaveBatch(token, inputs, deleteIds = [], deps = {})`:
      - Validate `inputs.length <= 50`, `deleteIds.length <= 50`; return `{ saved: [], deletedIds: [] }` if both empty.
      - Validate ALL update ownership/conflicts AND ALL `deleteIds` existence/ownership (`existing.userId === user.userId`, rejecting overlap with `inputs` update IDs) BEFORE mutating any sheet rows!
      - Apply updates (preserving `existing.batchId` when `s.batchId === undefined`, stamping `s.batchId` when provided), append new rows in one `setValues`, then delete `deleteIds` in **descending sheet row index order** (updating in-memory `existingRows` snapshot in lockstep).
      - Deduplicate removed `drive:` refs by `fileId`, check `isDriveFileReferencedInRows` against remaining `existingRows` + `rowsToAppend`, and trash only unreferenced files.
      - Return `{ saved, deletedIds: validDeleteIds }`.
    - Update `handleReceiptGetFile(token, donationId, receiptIndex = 0, deps = {})`: parse `const refs = parseReceiptRefs(donation.receiptRef)`, validate integer `0 <= receiptIndex < refs.length` (else throw `NOT_FOUND`), pass `refs[receiptIndex].raw` to `downloadReceiptFromDrive`.
    - Update `handleAdminResolveSuggestion` to take `PromoteSuggestionPayload | null`: resolve `category`, `s1 = sub1 || category`, `s2 = sub2 || s1`, `s3 = sub3 || s2`, write `[category, s1, s2, s3, itemName, '', '', high, medium, high, medium, true, 'promoted']`.
  - `src/server/index.ts` & `src/client/api.ts`: pass through `deleteIds` on `donationSaveBatch`, `receiptIndex` on `receiptGetFile`, and `PromoteSuggestionPayload` on `adminResolveSuggestion`.

- [ ] **Step 4: Run tests + tripwire + typecheck**
  - Run: `npx vitest run tests/sheets.test.ts tests/api.test.ts tests/receipts.test.ts tests/appsScriptTripwire.test.ts; npm run typecheck`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/server/sheets.ts src/server/api.ts src/server/index.ts src/client/api.ts tests/sheets.test.ts tests/api.test.ts tests/receipts.test.ts`
  - `git commit -m "feat(server): add batch_id column, atomic batch deletes, receipt refcount guard, multi-receipt streaming, and 4-level catalog promotion"`

---

### Task 3: Pure Client Logic Modules (`currency`, `guideBasket`, `donationGroups`, `catalogPromote`, `state`)

**Runs:** after Task 1 (parallel with Task 2)

**Files:**
- Create: `src/client/currency.ts`
- Create: `src/client/guideBasket.ts`
- Create: `src/client/donationGroups.ts`
- Create: `src/client/catalogPromote.ts`
- Modify: `src/client/state.ts:12-28, 65-72`
- Test: `tests/currency.test.ts`, `tests/guideBasket.test.ts`, `tests/donationGroups.test.ts`, `tests/catalogPromote.test.ts`, `tests/clientState.test.ts`

**Interfaces:**
- Consumes: `CatalogItem`, `CharityRecord`, `DonationInput`, `DonationRecord`, `GoodsQuality`, `PromoteSuggestionPayload`, `CatalogSuggestion` (Task 1), `normalizeCatalogPath`, `buildCatalogTree`, `searchCatalogItems` (`src/shared/catalogTree.ts`).
- Produces:
  - `src/client/currency.ts`: `sanitizeCurrencyDraft(raw)`, `formatCurrencyDraftOnBlur(raw)`, `formatCurrencyValue(n)`, `parseCurrencyDraft(raw)`.
  - `src/client/guideBasket.ts`: `BasketItem`, `BasketState`, `createEmptyBasket`, `loadBasketFromExistingDropOff`, `stepGuideCatalogTier`, `stepCheckoutItemQty`, `removeBasketLine`, `setBasketLineCondition`, `setBasketLineFmv`, `setBasketLineNotes`, `addCustomItemToBasket`, `getGuideTierQuantity`, `computeBasketTotals`, `buildBasketSyncPayload`, `hasBasketConflict`, `generateClientBatchId`.
  - `src/client/donationGroups.ts`: `GoodsBasketEntry`, `CashDonationEntry`, `DonationTimelineEntry`, `groupDonationsForView`, `formatBasketPreview`, `resolveUnfilteredBasketRows`.
  - `src/client/catalogPromote.ts`: `CatalogPromoteDraft`, `NEW_OPTION_SENTINEL`, `inferDefaultCatalogPlacement`, `getSubOptionsAtPath`, `buildPromotePayload`.
  - `src/client/state.ts`: `mergeAndPruneDonations(existing, saved, deletedIds?)`, `DonationFormState.batchId?: string`.

- [ ] **Step 1: Write failing tests**
  - `tests/currency.test.ts`:
    - `sanitizeCurrencyDraft allows digits and one decimal with max 2 fractional digits (strips letters, $, extra dots)`.
    - `formatCurrencyDraftOnBlur formats 12 -> 12.00, 12.5 -> 12.50, .75 -> 0.75, empty -> ''`.
  - `tests/guideBasket.test.ts`:
    - `stepGuideCatalogTier adds High and Med separately for the same catalog item, increments, and removes unsaved row at 0 while keeping saved editing row at 0`.
    - `stepCheckoutItemQty clamps at 0 without removing the row; removeBasketLine removes it explicitly`.
    - `setBasketLineCondition snaps FMV to High/Med; setBasketLineFmv derives Custom when overridden and snaps back to High/Med if matching guide price`.
    - `buildBasketSyncPayload preserves editingBatchId, omits 0-qty new items, puts 0-qty and trashed originalDonationIds into deleteIds, and stamps new batchId on new baskets`.
    - `loadBasketFromExistingDropOff hydrates charity, date, receipts, matched catalogItem, and originalDonationIds`.
    - `hasBasketConflict returns true only when non-empty basket switches to a different charity or different editingBatchId`.
  - `tests/donationGroups.test.ts`:
    - `groupDonationsForView keeps two same-day baskets with distinct batchIds separate and merges items sharing a batchId`.
    - `groupDonationsForView groups legacy batchId==='' / undefined goods by (charityId, date, receiptRef) and keeps cash entries standalone`.
    - `formatBasketPreview formats 1-item and multi-item summaries cleanly`.
    - `resolveUnfilteredBasketRows returns all rows in the basket from the unfiltered year list even when filtered list only matched 1 item`.
  - `tests/catalogPromote.test.ts`:
    - `inferDefaultCatalogPlacement prefers matching existing suggestedCategory, falls back to closest catalog item match, else General`.
    - `getSubOptionsAtPath returns sorted children at each depth of the tree`.
    - `buildPromotePayload resolves NEW_OPTION_SENTINEL custom inputs, rejects empty category or <=0 FMV, and outputs normalized preview path`.
  - `tests/clientState.test.ts`:
    - `mergeAndPruneDonations updates matching donationIds in place, prepends new rows, removes deletedIds, and sorts newest date first`.

- [ ] **Step 2: Run focused tests to verify failure**
  - Run: `npx vitest run tests/currency.test.ts tests/guideBasket.test.ts tests/donationGroups.test.ts tests/catalogPromote.test.ts tests/clientState.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Implement all 5 client modules**
  - Create `src/client/currency.ts`, `src/client/guideBasket.ts`, `src/client/donationGroups.ts`, `src/client/catalogPromote.ts`, and add `mergeAndPruneDonations` + `DonationFormState.batchId` in `src/client/state.ts`.

- [ ] **Step 4: Run tests + style tripwire + typecheck**
  - Run: `npx vitest run tests/currency.test.ts tests/guideBasket.test.ts tests/donationGroups.test.ts tests/catalogPromote.test.ts tests/clientState.test.ts tests/styleTripwire.test.ts; npm run typecheck`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/client/currency.ts src/client/guideBasket.ts src/client/donationGroups.ts src/client/catalogPromote.ts src/client/state.ts tests/currency.test.ts tests/guideBasket.test.ts tests/donationGroups.test.ts tests/catalogPromote.test.ts tests/clientState.test.ts`
  - `git commit -m "feat(client): add pure currency, basket, 3-layer grouping, and catalog promotion modules"`

---

### Task 4: Shared UI Primitives (`CurrencyInput`, `ReceiptField`, `BasketSwitchModal`, `ReceiptViewerModal`, `Icons`)

**Runs:** after Tasks 1 & 3 (parallel with Task 2)

**Files:**
- Create: `src/client/components/CurrencyInput.tsx`
- Create: `src/client/components/ReceiptField.tsx`
- Create: `src/client/components/BasketSwitchModal.tsx`
- Modify: `src/client/components/ReceiptViewerModal.tsx:1-80`
- Modify: `src/client/components/Icons.tsx` (add `IconBasket` SVG icon — no Unicode cart emoji in production UI!)

**Interfaces:**
- Consumes: `sanitizeCurrencyDraft`, `formatCurrencyDraftOnBlur` (`src/client/currency.ts`), `parseReceiptRefs`, `formatReceiptRefs`, `MAX_RECEIPTS_PER_DONATION`, `ALLOWED_RECEIPT_MIMES`, `MAX_RECEIPT_BYTES` (`src/shared/receiptRef.ts`), `api.receiptUpload`, `api.receiptGetFile` (`src/client/api.ts`), `ui` (`src/client/ui.ts`).
- Produces:
  - `CurrencyInput`: `{ value: string; onValueChange: (next: string) => void; onBlurFormat?: (formatted: string) => void; placeholder?: string; ariaLabel?: string; class?: string; disabled?: boolean; id?: string }`.
  - `ReceiptField`: `{ token: string; value: string; onChange: (next: string) => void; onError: (msg: string) => void; label?: string; helperText?: string }`.
  - `BasketSwitchModal`: `{ currentSummary: string; nextTitle: string; switchLabel: string; onSwitch: () => void; onCheckoutCurrent: () => void; onCancel: () => void }`.
  - `ReceiptViewerModal`: adds optional `receiptIndex?: number` (default `0`).
  - `IconBasket` in `src/client/components/Icons.tsx`.

- [ ] **Step 1: Implement `IconBasket` and `CurrencyInput.tsx`**
  - Add clean stroke-based shopping basket SVG `IconBasket` in `src/client/components/Icons.tsx` (matching existing icon stroke weight/style — zero emoji glyphs).
  - Implement `CurrencyInput.tsx` with embedded `$` prefix (`pl-7 text-right tabular-nums`), `type="text"`, `inputMode="decimal"`, sanitizing via `sanitizeCurrencyDraft` on input and formatting `.toFixed(2)` via `formatCurrencyDraftOnBlur` on blur.

- [ ] **Step 2: Extract multi-receipt `ReceiptField.tsx`**
  - Move `fileToBase64`, `maybeCompressImage`, and upload validation from `DonationModal.tsx` preserving exact limits (2 MB / 2000px / 0.82 JPEG compression, 5 MB cap) and exact existing user-facing strings (`"Unsupported file type. Upload a PDF, JPG, PNG, or WebP receipt."`, `"Receipt file exceeds the 5 MB limit even after compression."`, `"Attach File (PDF/Image)"`, `"Uploading…"`, `"Remove"`).
  - Render all existing receipts via `parseReceiptRefs(value)` with per-item `Remove` button; when count < `MAX_RECEIPTS_PER_DONATION`, render **`Attach File (PDF/Image)`** upload button and inline **"Paste Drive link or filename"** + **`Add`** button; deduplicate and join via `formatReceiptRefs`.

- [ ] **Step 3: Implement `BasketSwitchModal.tsx` and update `ReceiptViewerModal.tsx`**
  - `BasketSwitchModal.tsx`: uses `ui.modalBackdropDialog` + `ui.modalPanelDialog max-w-md` + `useScrollLock(true)` (no `backdrop-blur`, no `window.confirm`), with 3 buttons: **Review Current Basket First**, **Switch (`switchLabel`)**, and **Cancel**.
  - `ReceiptViewerModal.tsx`: accept `receiptIndex = 0`; replace `parseReceiptRef(donation.receiptRef)` with `parseReceiptRefs(donation.receiptRef)[receiptIndex] ?? { kind: 'none', raw: '', label: '' }`; call `api.receiptGetFile(token, donation.donationId, receiptIndex)` and include `receiptIndex` in the `useEffect` dependency array.

- [ ] **Step 4: Run tripwires + typecheck**
  - Run: `npx vitest run tests/styleTripwire.test.ts tests/appsScriptTripwire.test.ts; npm run typecheck`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/client/components/Icons.tsx src/client/components/CurrencyInput.tsx src/client/components/ReceiptField.tsx src/client/components/BasketSwitchModal.tsx src/client/components/ReceiptViewerModal.tsx`
  - `git commit -m "feat(ui): add CurrencyInput, multi-receipt ReceiptField, BasketSwitchModal, and indexed ReceiptViewerModal"`

---

### Task 5: Valuation Guide Storefront, Unified `BasketCheckoutModal` & `BulkUploadModal` Alignment

**Runs:** after Tasks 3 & 4 (parallel with Tasks 6 & 7)

**Files:**
- Modify: `src/client/components/CatalogExplorer.tsx:1-232`
- Modify: `src/client/components/ValuationTab.tsx:1-47`
- Create: `src/client/components/BasketCheckoutModal.tsx`
- Modify: `src/client/components/BulkUploadModal.tsx:102-149, 376-389`

**Interfaces:**
- Consumes: `guideBasket.ts`, `CurrencyInput`, `ReceiptField`, `IconBasket`, `IconTrash`, `IconClose`, `IconPlus`, `validateDonationInput`.
- Produces:
  - `CatalogExplorer` with optional `mode?: 'storefront' | 'picker'`, `hideSearch?: boolean`, `basketItems?: BasketItem[]`, `onStepTier?: (item: CatalogItem, tier: 'High' | 'Medium', delta: 1 | -1) => void`, `onRequestCustomItem?: (prefill: string) => void`.
  - `ValuationTab` accepting `basket: BasketState`, `charities: CharityRecord[]`, `onStepTier`, `onAddCustomItem`, `onClearBasketCharity`, `onLogCashForCharity`, `onOpenCheckout`, `onToggleActive`.
  - `BasketCheckoutModal` accepting `token`, `basket`, `charities`, `onUpdateBasket`, `onClose`, `onKeepBrowsing`, `onRequestNewCharity`, `onSyncBasket: (inputs: DonationInput[], deleteIds: string[], batchId: string) => Promise<void>`.

- [ ] **Step 1: Upgrade `CatalogExplorer.tsx`**
  - Reference approved mockup `docs/mockups/donations-3layer-and-editing.html`:
    - When `hideSearch` is true (used in `DonationModal` category browser), omit the search bar and render the category tree directly.
    - When `mode === 'storefront'` (Valuation Guide): render responsive direct **`+ High · $X.XX`** / **`+ Med · $Y.YY`** tier buttons (stacked 2-col grid on `< sm`, single horizontal row with aligned `sm:w-[128px]` pills on `sm+`). When `getGuideTierQuantity(basketItems, item.rowIndex, tier) > 0`, morph that pill into an inline `High · N` / `Med · N` stepper (`−` / `+`).
    - When `onRequestCustomItem` is provided: show compact **`+ Custom`** button beside search, plus an inline **`+ Add "<query>" as custom item`** row whenever `isSearching` and no catalog result has an exact case-insensitive match.

- [ ] **Step 2: Upgrade `ValuationTab.tsx`**
  - Render active context banner: amber `Editing drop-off: <Charity> · <Date>` + `Back to Basket` when `basket.editingBatchId !== null`, or emerald `Donating to: <Charity>` + `×` + `Log Cash instead` when `basket.charityId` is set.
  - Render inline expandable Custom Item drawer (Item Name, Qty, `$` `CurrencyInput` Unit FMV, `Add to Basket` / `Cancel`).
  - Render sticky Basket Bar (`bottom-[60px] sm:bottom-5 left-3 right-3 sm:left-auto sm:right-6 sm:w-[410px] z-30`) whenever `basket.items.length > 0 || basket.editingBatchId !== null` using `IconBasket`, live totals from `computeBasketTotals`, active charity/edit label, and **`Checkout →`** / **`Review Edit →`**.

- [ ] **Step 3: Create `BasketCheckoutModal.tsx`**
  - Implement unified new-checkout & edit-drop-off modal matching `docs/mockups/donations-3layer-and-editing.html`:
    - Section 1: Charity (`+ New Charity`), Donation Date, multi-receipt `ReceiptField`.
    - Section 2: **`+ Add More Items`** button (calls `onKeepBrowsing` to jump back to Guide with basket intact), `Clear all` (new mode only, inline confirm when >1 line), and item cards with `0`-qty retention (dimmed dashed card + *"0 qty · dropped/removes on save"* badge), explicit Trash delete button, 2-pill **`High | Med`** toggle (`sm:w-[120px]`, omitted for off-guide custom items; `"Custom price"` badge when FMV differs from guide), `$` `CurrencyInput` FMV (`w-[96px]`), and optional note input.
    - Section 3 (edit mode only): **Delete Entire Drop-Off** bar with inline `Confirm | Cancel` calling `onSyncBasket([], basket.originalDonationIds, basket.editingBatchId!)`.
    - Pinned footer: Basket Total, `Keep Browsing` / `Cancel`, and `Complete (N)` / `Save Changes (N)` validating every active line via `validateDonationInput`, calling `buildBasketSyncPayload`, and handling save errors inline without clearing the basket. (In edit mode, if `activeLineCount === 0`, prompt inline to use Delete Entire Drop-Off or restore an item.)

- [ ] **Step 4: Align `BulkUploadModal.tsx`**
  - Stamp one `generateClientBatchId()` (`batchId`) onto every row in `handleSave` (lines 131–141) and swap the Unit FMV `<input type="number">` (lines 376–388) to `$` `CurrencyInput` (keeping `unitFmv` numeric state synced cleanly).

- [ ] **Step 5: Run tripwires + typecheck**
  - Run: `npx vitest run tests/styleTripwire.test.ts; npm run typecheck`
  - Expected: PASS.

- [ ] **Step 6: Commit**
  - `git add src/client/components/CatalogExplorer.tsx src/client/components/ValuationTab.tsx src/client/components/BasketCheckoutModal.tsx src/client/components/BulkUploadModal.tsx`
  - `git commit -m "feat(ui): build Valuation Guide direct High/Med storefront, unified BasketCheckoutModal, and BulkUploadModal batchId"`

---

### Task 6: 3-Layer `DonationsTab`, Slim `DonationModal`, Mobile Hero (`KpiStrip`) & `SpeedDialFab`

**Runs:** after Tasks 3 & 4 (parallel with Tasks 5 & 7)

**Files:**
- Modify: `src/client/components/KpiStrip.tsx:30-35`
- Modify: `src/client/components/SpeedDialFab.tsx:1-78`
- Modify: `src/client/components/DonationsTab.tsx:1-299`
- Modify: `src/client/components/DonationModal.tsx:1-533`

**Interfaces:**
- Consumes: `groupDonationsForView`, `formatBasketPreview`, `GoodsBasketEntry` (`src/client/donationGroups.ts`), `parseReceiptRefs` (`src/shared/receiptRef.ts`), `CurrencyInput`, `ReceiptField`, `CatalogExplorer` (`hideSearch`), `searchCatalogItems` (`src/shared/catalogTree.ts`).
- Produces:
  - `SpeedDialFab` props: `{ hidden?: boolean; onAddGoods: () => void; onAddCash: () => void; onAddCharity: () => void; onBulkAdd: () => void }`.
  - `DonationsTab` adds `onDonateCharity: (charity: CharityRecord) => void`, `onEditBasket: (basket: GoodsBasketEntry) => void`, updates `onViewReceipt: (donation: DonationRecord, receiptIndex: number) => void`, and `onAddFirstCash: () => void` / `onAddFirstGoods: () => void`.
  - `DonationModal` props: adds `mode: 'add-cash' | 'edit'`, `charityName?: string`, `onEditFullBasket?: () => void`.

- [ ] **Step 1: Update `KpiStrip.tsx` and `SpeedDialFab.tsx`**
  - `KpiStrip.tsx` (anchor line 31 `<section class="mb-5 sm:mb-6">`): change to `<section class={isOnDonationsTab ? 'mb-5 sm:mb-6' : 'hidden sm:block sm:mb-6'}>`.
  - `SpeedDialFab.tsx`: accept `hidden?: boolean` (return `null` when hidden), replace `onAddDonation` with `onAddGoods` (`Add Goods (Guide)`) and `onAddCash` (`Add Cash Gift`).

- [ ] **Step 2: Upgrade `DonationsTab.tsx` to the 3-Layer Accordion**
  - Use `groupDonationsForView(filtered)` inside each Charity group (Layer 1) and in Chronological mode.
  - **Layer 1 (Charity header):** Refactor lines 254–286 from a single `<button>` into a flex container with left collapse `<button>` and right sibling **`+ Donate`** `<button>` (hidden when `group.charity` is missing or `archived`).
  - **Layer 2 (Goods Basket header):** Collapsed by default (`expandedBasketKeys`), auto-expanded while `search.trim()` is non-empty. Flex layout with left expand `<button>` (chevron, `Goods` badge, formatted date, `formatBasketPreview(entry.items)`), right Basket Total, and sibling actions row: clickable multi-receipt pills (`onViewReceipt(firstItem, idx)` for `drive`/`url`, copy-to-clipboard for `text`), **`+ Add Receipt`** / **`+ Receipt`** button (`onEditBasket(entry)`), and **`Edit Basket`** button (`onEditBasket(entry)`).
  - **Layer 2 (Cash row):** Standalone row with `Cash` badge, Date, Payment Type, clickable multi-receipt pills, **`+ Add Receipt`** / **`+ Receipt`** (`onEdit(d)`), Notes, Amount, `Edit`, `Delete`.
  - **Layer 3 (Expanded Goods Basket):** Indented list of items with `Custom price` badge when `quality === 'Custom'`, `quality · Qty N × $FMV`, notes, line total, `Edit` (`onEdit(item)`), `Delete` (`onDelete(item)`).
  - Update empty state buttons to **Browse Valuation Guide** (`onAddFirstGoods`) and **Add Cash Gift** (`onAddFirstCash`).

- [ ] **Step 3: Slim `DonationModal.tsx` to `add-cash` & `edit` (with Live Typeahead)**
  - Remove inline `fileToBase64`/`maybeCompressImage`/`handleReceiptFileChange` (replace with shared `ReceiptField`), remove the `Goods | Cash` toggle, and use `$` `CurrencyInput` for Goods `Unit FMV` and Cash `Amount`.
  - In `mode === 'edit'` for a **Goods** row:
    - Render quiet drop-off header banner (`Drop-Off: <Charity> · <Date>` + **`Edit full basket →`** button when `onEditFullBasket` is provided), omitting duplicated Charity/Date/Receipt fields so drop-off metadata stays owned by `BasketCheckoutModal`.
    - Upgrade **Item Description** to live inline typeahead via `searchCatalogItems(catalog, form.itemName, 12)` (`typeaheadOpen` starts `false` on open and opens on edit; tapping a match fills item/category/FMV and closes), add clear `×` button, and keep **`Browse categories`** rendering `<CatalogExplorer hideSearch compact actionLabel="Select" ... />`.
    - Replace 3-button `High | Medium | Custom` with 2-pill **`High | Medium`** (catalog items only, with subtle `Custom price` tag when FMV differs from guide values; omitted for off-guide custom items), automatically deriving `quality: 'High' | 'Medium' | 'Custom'` from `unitFmv`.
  - In `mode === 'add-cash'` or `mode === 'edit'` Cash: Charity (`+ New Charity`), Date, `$` `CurrencyInput` Amount, Payment Type, multi-receipt `ReceiptField`, Notes.

- [ ] **Step 4: Run tripwires + typecheck**
  - Run: `npx vitest run tests/styleTripwire.test.ts; npm run typecheck`
  - Expected: PASS (note: `App.tsx` prop errors resolve in Task 8).

- [ ] **Step 5: Commit**
  - `git add src/client/components/KpiStrip.tsx src/client/components/SpeedDialFab.tsx src/client/components/DonationsTab.tsx src/client/components/DonationModal.tsx`
  - `git commit -m "feat(ui): add 3-layer Donations accordion, mobile-only-on-Donations Hero, and slim Cash/Edit modal with live typeahead"`

---

### Task 7: Admin Panel Cascading Category & Subcategory Promotion

**Runs:** after Tasks 2, 3 & 4 (parallel with Tasks 5 & 6)

**Files:**
- Modify: `src/client/components/AdminPanel.tsx:10-95, 159-202`

**Interfaces:**
- Consumes: `CatalogItem`, `PromoteSuggestionPayload`, `buildCatalogTree`, `inferDefaultCatalogPlacement`, `getSubOptionsAtPath`, `buildPromotePayload`, `NEW_OPTION_SENTINEL` (`src/client/catalogPromote.ts`), `CurrencyInput`, `formatCurrencyValue`.
- Produces: `AdminPanelProps` adds `catalog: CatalogItem[]`.

- [ ] **Step 1: Upgrade `AdminPanel.tsx` Suggested Custom Items section**
  - Add `catalog: CatalogItem[]` to `AdminPanelProps` and memoize `catalogTree = useMemo(() => buildCatalogTree(catalog), [catalog])`.
  - Add `promotingId: string | null` and `promoteDraft: CatalogPromoteDraft | null` state (plus `promoteError`).
  - Clicking **Promote** on a suggestion opens an inline placement form for that row initialized via `inferDefaultCatalogPlacement(catalog, s)` and `formatCurrencyValue(s.suggestedHigh)` / `formatCurrencyValue(s.suggestedMedium)`:
    - Editable **Item Name**
    - Cascading **Category** `<select>` (existing top-level categories + `+ New category…` input)
    - **Subcategory 1** `<select>` (`(None)` + children + `+ New subcategory…` input)
    - **Subcategory 2** `<select>` (shown when Sub1 is chosen; `(None)` + children + `+ New subcategory…` input)
    - **Subcategory 3** `<select>` (shown when Sub2 is chosen and has children or user clicks `+ Add level 4`; `(None)` + children + `+ New subcategory…` input)
    - `$` **`CurrencyInput`** for **High FMV** and **Medium FMV**
    - Live path preview (`Path: Clothing › Men's › Shirts`)
    - **Cancel** | **Confirm & Promote** → validates via `buildPromotePayload`, calls `api.adminResolveSuggestion(token, s.suggestionId, 'promote', payload)`, reloads catalog via `onCatalogMutated()`, and closes inline editor.

- [ ] **Step 2: Run tripwires + typecheck (component check)**
  - Run: `npx vitest run tests/styleTripwire.test.ts tests/catalogPromote.test.ts`
  - Expected: PASS.

- [ ] **Step 3: Commit**
  - `git add src/client/components/AdminPanel.tsx`
  - `git commit -m "feat(admin): add cascading category/subcategory and FMV editor when promoting custom items"`

---

### Task 8: `App.tsx` Unified Wiring, Style Guide Update & Full Verification

**Runs:** sequential after Tasks 2, 5, 6, 7

**Files:**
- Modify: `src/client/App.tsx`
- Modify: `docs/style-guide.md`

**Interfaces:**
- Consumes: All modules and components from Tasks 1–7.

- [ ] **Step 1: Wire unified Basket, Donations, Cash/Edit Modal, Receipt Viewer & AdminPanel in `App.tsx`**
  - Add `basket: BasketState` (initialized via `createEmptyBasket()`), `checkoutOpen: boolean`, `basketSwitchPrompt`, and `viewerTarget: { donation: DonationRecord; receiptIndex: number } | null`.
  - Update `openAddCash(prefillCharityId?)`: defaults to `''` when >1 active charity (or sole active charity / prefilled charity), opens `DonationModal` with `mode = 'add-cash'`.
  - Update `handleDonateForCharity(charity)`: guards orphaned `temp-charity-`; routes `defaultType === 'cash'` to `openAddCash(charity.charityId)`; otherwise checks `hasBasketConflict(basket, charity.charityId, null)` — opens `BasketSwitchModal` if conflict, else sets `basket.charityId` and switches `activeTab` to `'valuation'`.
  - Add `handleOpenEditBasket(basketEntry: GoodsBasketEntry)`: resolves all unfiltered rows via `resolveUnfilteredBasketRows(yearDonations, basketEntry)`, blocks with toast if any row has a `temp-` ID still syncing, checks `hasBasketConflict` against any unsaved new basket items, loads via `loadBasketFromExistingDropOff(rows, catalog, generateClientBatchId())`, and opens `BasketCheckoutModal`.
  - Add `handleSyncBasket(inputs, deleteIds, batchId)`: resolves `pendingCharityIdsRef` for `temp-charity-*`, calls `api.donationSaveBatch(token, inputs, deleteIds)` (handling both `inputs.length === 0 && deleteIds.length > 0` for Delete Entire Drop-Off and chunking if >50), updates workspace state via `mergeAndPruneDonations`, resets basket, closes checkout, switches to `'donations'` tab, and shows toast (on error, re-throws so `BasketCheckoutModal` displays error inline and keeps basket intact). Also preserve `batchId: d.batchId || ''` in `handleEditDonation` and pass `batchId` through `handleSubmitDonation`.
  - Update `handleSaveBulk` (used by `BulkUploadModal`) to also reconcile via `mergeAndPruneDonations`.
  - Update `handleSubmitCharity`: reconcile `temp-charity-*` to saved `charityId` (and rollback to `''` on failure) in `basket.charityId` alongside `donationModalForm` and `bulkCharityId`.
  - Update `handleSignOut`: reset `basket`, `checkoutOpen`, `basketSwitchPrompt`, `viewerTarget`, `donationModalForm`.
  - Pass `catalog` to `AdminPanel`, `receiptIndex` to `ReceiptViewerModal`, `hidden={activeTab === 'valuation' && (basket.items.length > 0 || basket.editingBatchId !== null)}` to `SpeedDialFab`, and Guide basket count badge (`Guide (N)`) on mobile bottom nav.

- [ ] **Step 2: Update `docs/style-guide.md`**
  - Document the new shared components (`CurrencyInput`, `ReceiptField`, `BasketCheckoutModal`), responsive Valuation Guide direct High/Med pills, 3-layer Donations accordion, and mobile-only-on-Donations Hero rule.

- [ ] **Step 3: Run full test suite, strict typecheck, and production build**
  - Run: `npm test; npm run typecheck; npm run build`
  - Expected: All Vitest suites PASS (0 failures), `tsc --noEmit` exits 0, `npm run build` produces `dist/index.html`, `dist/Code.js`, `dist/appsscript.json`, and `dist-pages/`.

- [ ] **Step 4: Commit**
  - `git add src/client/App.tsx docs/style-guide.md`
  - `git commit -m "feat: wire unified donation basket, 3-layer donations accordion, and admin catalog promotion"`

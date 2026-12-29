# Facts File — Donation Basket, Multi-Receipt 3-Layer History & Catalog Promotion

**Plan:** `docs/plans/2026-12-28-donation-basket-and-promotion.md`
**Spec:** `docs/specs/2026-12-28-donation-basket-and-promotion-design.md`
**Approved Mockup:** `docs/mockups/donations-3layer-and-editing.html`

---

## 1. Commands & Test Runners
- Unit + tripwire tests: `npm test` (Vitest v2.1.9)
- Focused test file: `npx vitest run tests/<file>.test.ts`
- Strict typecheck: `npm run typecheck` (`tsc --noEmit`)
- Production build: `npm run build` (Vite singlefile + esbuild Apps Script bundle)

## 2. Shared Types & Helpers

### `src/shared/types.ts`
- `DonationRecord` (lines 49–68): `donationId`, `userId`, `taxYear`, `charityId`, `donationDate`, `type`, `itemName`, `category`, `quality`, `quantity`, `unitFmv`, `paymentType`, `receiptRef`, `totalValue`, `notes`, `sourceKey`, `createdAt`, `updatedAt`. (Will add optional `batchId?: string` so cached `localStorage` workspaces and legacy fixtures remain valid.)
- `DonationInput` (lines 70–86): `donationId?`, `charityId`, `donationDate`, `type`, `itemName?`, `category?`, `quality?`, `quantity?`, `unitFmv?`, `paymentType?`, `receiptRef?`, `amount?`, `notes?`, `isCustomItem?`, `expectedUpdatedAt?`. (Will add `batchId?: string`.)
- `DonationBatchSaveResult` (lines 88–90): `{ saved: DonationRecord[] }`. (Will extend with optional `deletedIds?: string[]`.)
- `CatalogItem` (lines 92–108): `rowIndex`, `category`, `sub1`, `sub2`, `sub3`, `path`, `item`, `highValue`, `mediumValue`, `high2025`, `medium2025`, `effectiveHigh`, `effectiveMedium`, `active`, `lastUpdated`.
- `CatalogSuggestion` (lines 120–131): `suggestionId`, `normalizedName`, `itemName`, `suggestedCategory`, `suggestedHigh`, `suggestedMedium`, `timesDonated`, `status`, `submittedBy`, `createdAt`.
- `PromoteSuggestionPayload`: new exported interface `{ category?: string; sub1?: string; sub2?: string; sub3?: string; itemName?: string; highValue?: number; mediumValue?: number }`.

### `src/shared/receiptRef.ts`
- `DRIVE_RECEIPT_PREFIX = 'drive:'` (line 8), `MAX_RECEIPT_BYTES = 5 * 1024 * 1024` (line 9), `ALLOWED_RECEIPT_MIMES` (lines 10–15).
- `formatDriveReceiptRef(fileId, filename)` (lines 17–23): strips `[\r\n|]+` from filename and returns `drive:${fileId}|${cleanName}`.
- `parseReceiptRef(raw)` (lines 25–43): returns `ParsedReceiptRef` (`kind: 'none' | 'drive' | 'url' | 'text'`, `raw`, `fileId?`, `label`).
- `extractDriveFileIdFromUrl(url)` (lines 45–65) & `toDriveEmbedUrl(url)` (lines 67–70): pure regex (no `new URL(`).

### `src/shared/validation.ts`
- `sanitizeSheetCell(v: string): string` (lines 31–40): trims and prefixes `^[=+\-@\t\r]` with `'`.
- `round2(n: number): number` (lines 45–47).
- `validateDonationInput(input: DonationInput)` (lines 96–198):
  - `receiptRef` sanitized at line 115: `const receiptRef = sanitizeSheetCell(input.receiptRef ?? '');`
  - Quantity bounds: integer `1..10000` (line 137); Unit FMV bounds: `0.01..100000` (line 144); Cash amount bounds: `0.01..10000000` (line 155).
  - Returns `{ valid: true, taxYear, totalValue, sanitized }` or `{ valid: false, errors }`.

### `src/shared/catalogTree.ts`
- `normalizeCatalogPath(category, sub1, sub2, sub3): string[]` (lines 23–30): collapses consecutive case-insensitive duplicates.
- `buildCatalogTree(items: CatalogItem[]): CatalogTreeNode` (lines 50–89): excludes `active === false`, sorts alphabetically, computes `totalItemCount`.
- `searchCatalogItems(items: CatalogItem[], query: string, limit = 50): CatalogItem[]` (lines 112–155): multi-token case-insensitive search across item/category/path ranked exact(4) > startsWith(3) > includes(2) > allTokens(1) > path(0).

### `src/shared/pdfTemplate.ts`
- Cash receipt label (line 109): `escapeHtml(parseReceiptRef(d.receiptRef).label || '—')`.
- Goods receipt label (line 147): `escapeHtml(parseReceiptRef(d.receiptRef).label)`.

## 3. Server Files & Sheet Columns

### `src/server/sheets.ts`
- `TABLE_HEADERS[TAB_NAMES.DONATIONS]` (lines 56–75): 18 columns (`donation_id`..`updated_at`, index 0..17). Col 19 (`index 18`) will be `'batch_id'`.
- `ensureSchema(ss, adminEmail, nowIso)` (lines 130–162): lines 135–143 only write headers when `!sheet` or `sheet.getLastRow() === 0`; does not yet append missing trailing headers to existing sheets.
- `deleteTableRow(sheet, rowIndex1Based)` (lines 179–181).

### `src/server/api.ts`
- `rowToDonation(row)` (lines 138–160): reads indices `0..17`. Will read `batchId: String(row[18] ?? '').trim()`.
- `donationToRow(d)` (lines 162–183): returns 18-element array. Will append `d.batchId || ''` at index 18.
- `handleDonationSave` (lines 384–495):
  - Edit branch (lines 432–453): unconditionally calls `trashDriveReceiptBestEffort(existing.receiptRef, user.userId, deps.drive)` at line 451 when `existing.receiptRef && existing.receiptRef !== updated.receiptRef`.
  - Create branch (lines 456–490): sets `sourceKey: ''`, logs custom item suggestion if `s.isCustomItem`.
- `handleDonationSaveBatch` (lines 497–646):
  - Current signature: `(token: string, inputs: DonationInput[], deps: ApiDeps = {}): DonationBatchSaveResult`.
  - Reads `existingRows = readTableRows(donationsSheet)` at line 541, builds `existingIndexById` at lines 542–545, mutates `existingRows[idx]` on updates at line 588, appends `rowsToAppend` via single `setValues` at lines 627–632, and unconditionally trashes `receiptsToTrash` at lines 637–639.
- `handleDonationDelete` (lines 692–722): deletes row at line 713 and unconditionally calls `trashDriveReceiptBestEffort(existing.receiptRef, user.userId, deps.drive)` at line 715.
- `handleReceiptGetFile` (lines 864–881): current signature `(token: string, donationId: string, deps: ApiDeps = {})`; passes `donation.receiptRef` directly to `downloadReceiptFromDrive` at line 880.
- `handleAdminResolveSuggestion` (lines 906–980):
  - Current payload type (lines 910–916): `{ category?: string; sub1?: string; itemName?: string; highValue?: number; mediumValue?: number } | null`.
  - Lines 949–974 write `[category, sub1, sub1, sub1, itemName, '', '', high, medium, high, medium, true, 'promoted']` and call `invalidateCatalogCache(deps.cache)`.

### `src/server/index.ts` & `src/client/api.ts`
- `RPC_DISPATCH` (`src/server/index.ts:126–149`):
  - `donationSaveBatch: (token, inputs) => donationSaveBatch(...)` (lines 126–127) & global `donationSaveBatch` (lines 218–220) — extend with optional 3rd arg `deleteIds?: string[]`.
  - `receiptGetFile: (token, donationId) => receiptGetFile(...)` (lines 138–139) & global `receiptGetFile` (lines 250–252) — extend with optional 3rd arg `receiptIndex?: number`.
  - `adminResolveSuggestion` (lines 143–149 & 262–275) — use `PromoteSuggestionPayload`.
- `src/client/api.ts`:
  - `api.donationSaveBatch(token, inputs, deleteIds?)` (lines 180–181).
  - `api.receiptGetFile(token, donationId, receiptIndex?)` (lines 200–201).
  - `api.adminResolveSuggestion(token, suggestionId, action, payload?: PromoteSuggestionPayload)` (lines 206–224).

## 4. Client State, UI Tokens & Existing Components

### `src/client/ui.ts` & `src/client/styles.css`
- Design tokens: `ui.page`, `ui.card`, `ui.cardHeader`, `ui.surfaceSubtle`, `ui.divider`, `ui.label`, `ui.input`, `ui.select`, `ui.btnPrimary`, `ui.btnSecondary`, `ui.btnDanger`, `ui.btnGhost`, `ui.btnGhostDanger`, `ui.modalBackdrop`, `ui.modalBackdropNested`, `ui.modalBackdropDialog`, `ui.modalPanel`, `ui.modalPanelDialog`, `ui.modalHeader`, `ui.modalBody`, `ui.modalFooter`, `ui.badgeGoods`, `ui.badgeCash`, `ui.badgeReceipt`, `ui.alertError`, `ui.alertSuccess`.
- `tests/styleTripwire.test.ts` scans all `src/client/**/*.{ts,tsx}` and fails on `\bbackdrop-blur\b` or `(?:window\.)?\bconfirm\s*\(`.
- `tests/appsScriptTripwire.test.ts` scans all `src/server/**` and `src/shared/**` and fails on `\bnew\s+URL\s*\(` or `\bnew\s+URLSearchParams\s*\(`.

### `src/client/state.ts`
- `DonationFormState` (lines 12–28): add `batchId?: string`.
- `createInitialDonationForm(defaultCharityId, defaultDate)` (lines 44–63).
- `resetForSaveAndAddAnother(prev)` (lines 65–71).
- `computeClientSummary`, `sortCharitiesAlpha`, `todayIsoDate`, `findTreeNodeByPath`, `isHttpUrl`, `formatCurrency`, `normalizeYmdDate`, `formatDisplayDate`, `downloadBase64Pdf`.

### Key Component Line References
- `src/client/components/KpiStrip.tsx`: line 31 `<section class="mb-5 sm:mb-6">`; mobile Hero lines 33–82; desktop 3-card strip lines 85–148.
- `src/client/components/SpeedDialFab.tsx`: props lines 4–8 (`onAddDonation`, `onAddCharity`, `onBulkAdd`); actions lines 31–63.
- `src/client/components/CatalogExplorer.tsx`: props lines 9–16 (`items`, `actionLabel`, `compact`, `isAdmin`, `onSelectItem`, `onToggleActive`); search input lines 48–75; search results lines 78–131; category browser lines 133–228.
- `src/client/components/ValuationTab.tsx`: lines 5–47 (thin wrapper around `CatalogExplorer`).
- `src/client/components/DonationModal.tsx`: `fileToBase64` (lines 60–70), `maybeCompressImage` (lines 72–102), `handleReceiptFileChange` (lines 104–133), Goods/Cash switch (lines 239–254), Item Description + `showExplorer` (lines 302–346), Condition/Qty/FMV (lines 348–398), Receipt block (lines 442–483).
- `src/client/components/BulkUploadModal.tsx`: `handleSave` (lines 102–149), Unit FMV input (lines 376–388).
- `src/client/components/DonationsTab.tsx`: `grouped` (lines 67–83), `renderReceiptBadge` (lines 98–124), `renderRow` (lines 126–186), empty state (lines 236–247), charity accordion `<button>` header (lines 254–286).
- `src/client/components/ReceiptViewerModal.tsx`: props lines 15–19 (`token`, `donation`, `onClose`); `parseReceiptRef` line 23; `api.receiptGetFile` line 53; `useEffect` deps line 78.
- `src/client/components/AdminPanel.tsx`: props lines 10–17; `handleResolve` lines 66–92; suggestions list lines 159–201.
- `src/client/App.tsx`:
  - `openAddDonation` (lines 301–308) currently picks `sortedCharities.find((c) => !c.archived)?.charityId || ''`.
  - `handleEditDonation` (lines 310–328).
  - `handleSubmitDonation` (lines 330–426) — optimistic `DonationRecord` at lines 341–360.
  - `handleSaveBulk` (lines 437–476) — currently prepends `[...savedAll, ...cur.donations]` at line 462 without deduplicating updated `donationId`s.
  - `handleSubmitCharity` (lines 506–603) — reconciles `temp-charity-*` in `donationModalForm` and `bulkCharityId` (lines 538–543, 576–579, 592–595); must also reconcile `basket.charityId`.
  - `CharitiesTab` `onDonateCharity` (lines 731–743).
  - `ValuationTab` props (lines 804–848).
  - `SpeedDialFab` (lines 852–856) & mobile bottom nav (lines 859–882).
  - `AdminPanel` render (lines 926–952) & `ReceiptViewerModal` render (lines 954–960).

## 5. Existing Test Fixtures
- `tests/sheets.test.ts`: exports `FakeSheet` and `FakeSpreadsheet`.
- `tests/api.test.ts`: `setupTwoUsers()` (lines 48–89) sets up `FakeSpreadsheet`, `FakeProps`, `FakeCache`, `adminToken`, `userBToken`, and `deps: ApiDeps` (extendable with `drive: DriveServiceLike`).
- `tests/receipts.test.ts`: already defines fake `DriveServiceLike` (`makeFakeDrive`) for upload/download/trash tests.

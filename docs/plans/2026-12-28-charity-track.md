# CharityTrack Implementation Plan

> **For agentic workers:** Use the `subagent-driven-development` skill (recommended) or inline execution (the controller implements the tasks itself) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and auto-deploy **CharityTrack**, a modern multi-user Google Apps Script web app bound to Brian's `Charitable Donations` Google Sheet, with Google Sign-In isolation, 2025 FMV merge, pre-seeded 2022–2026 history, Category Explorer, ProPublica 501(c)(3) lookup, tax-ready PDF receipts, and CPI-U + AI comp valuation refresh tools.

**Architecture:** Preact + TypeScript + Tailwind CSS frontend bundled via Vite (`vite-plugin-singlefile`) into a single `dist/index.html`, paired with a TypeScript Apps Script backend (`dist/Code.js` via `esbuild`) sharing pure, unit-tested business logic in `src/shared/`. Automated testing and pinned deployment run via GitHub Actions + `clasp`.

**Tech Stack:** TypeScript, Preact, Tailwind CSS, Vite (`vite-plugin-singlefile`), esbuild, Vitest, Google Apps Script (`clasp`), `@google/genai` (local AI comp CLI), ProPublica Nonprofit Explorer API v2, BLS CPI-U API v1.

**Estimate:** 2.5–3.5 hours

**Spec:** `docs/specs/2026-12-28-charity-track-design.md`

**Facts:** `docs/plans/2026-12-28-charity-track-facts.md`

---

## Global Constraints

- Container-bound to `Charitable Donations` (`16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`); legacy tabs `2022`, `2023`, `2025`, `2026`, and `Lookup` are never modified by the web app.
- Deployed as `Execute as: Me (brian.hughesspe@gmail.com)` and `Who has access: Anyone` on a **pinned `APPS_SCRIPT_DEPLOYMENT_ID`** so `/exec` URL and OAuth Redirect URI never change.
- Strict multi-user isolation: every authenticated endpoint derives `user_id` exclusively from an HMAC-SHA256 verified session token; raw client emails or `user_id` parameters are never trusted.
- Zero secrets committed to GitHub (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `ALLOW_SIGNUPS` live in `ScriptProperties`; `CLASPRC_JSON`, `APPS_SCRIPT_ID`, `APPS_SCRIPT_DEPLOYMENT_ID` live in GitHub Secrets; `GEMINI_API_KEY` lives in local env).
- All mutating sheet operations acquire `LockService.getScriptLock().waitLock(10000)`.
- `Valuation Guide` uses `Effective High` (`=MAX(F,H)`) and `Effective Medium` (`=MAX(G,I)`) while preserving original `High Value` and `Medium Value` columns.

---

## Review Focus

1. **Numeric bounds & cleared required fields (Goods & Cash):**
   - `quantity`: integer `1..10000`; cleared/empty, `0`, negative, NaN, or `> 10000` is rejected with a validation error (never silently defaulted to `1`).
   - `unit_fmv` (Goods): number `0.01..100000`; cleared/empty, `<= 0`, negative, NaN, or `> 100000` is rejected.
   - `amount` (Cash): number `0.01..10000000`; cleared/empty, `<= 0`, negative, NaN, or `> 10000000` is rejected.
   - `tax_year`: derived strictly from valid `YYYY-MM-DD` `donation_date` (`1990..2100`); malformed dates rejected.
   - Pinned in **Task 2** (`tests/validation.test.ts`).
2. **Cross-user IDOR / privilege escalation:**
   - Editing or deleting a `donation_id` or `charity_id` owned by User A while authenticated as User B must throw `FORBIDDEN` without modifying any row.
   - Calling any `admin*` endpoint as a `role: "user"` session must throw `FORBIDDEN`.
   - Pinned in **Task 6** (`tests/api.test.ts`).
3. **Derived KPI & badge synchronization on every write path:**
   - Creating, editing (including changing `donation_date` to a different `tax_year`!), or deleting a donation must update: Total Deductible, Goods total + count, Cash total + count, per-charity totals, and `availableYears` dropdown.
   - Promoting or dismissing a `Catalog_Suggestions` item must decrement the Admin pending badge and immediately invalidate the `Valuation Guide` cache.
   - Pinned in **Task 6** (`tests/api.test.ts`) and **Task 7** (`tests/clientState.test.ts`).
4. **HTML/PDF XSS & CSV/Formula Injection:**
   - User-supplied charity names, item names, receipt refs, and notes are HTML-escaped in `pdfTemplate.ts` (so `<script>` or `</td>` cannot break PDF layout) and prefixed/sanitized against Sheets formula injection (`=`, `+`, `-`, `@`) when written to `Donations` / `Charities` / `Catalog_Suggestions`.
   - Pinned in **Task 2** (`tests/validation.test.ts`) and **Task 3** (`tests/pdfTemplate.test.ts`).
5. **Apps Script `CacheService` 100 KB per-key limit & EIN leading zeros:**
   - Chunked catalog cache splits payloads > 80 KB cleanly across numbered keys and falls back to sheet read if any chunk is missing/evicted.
   - ProPublica integer EINs like `41234567` left-pad to `04-1234567` (never `41-234567`).
   - Pinned in **Task 2** (`tests/ein.test.ts`) and **Task 5** (`tests/catalogCache.test.ts`).

---

## Entry Paths

| Entry Path | Expected Behavior | Owning Task & Test |
|---|---|---|
| Primary save (`donationSave` new goods/cash) | Validates input, acquires script lock, writes row scoped to `session.uid`, logs custom goods to `Catalog_Suggestions`, returns updated row | Task 6 (`tests/api.test.ts`: `creates goods and cash donations`) |
| Edit saved donation changing `donation_date` year or `quantity`/`unit_fmv` | Recomputes `tax_year` and `total_value` server-side; old year and new year totals reflect the move | Task 6 (`tests/api.test.ts`: `recomputes tax_year and total_value on edit`) |
| Legacy pre-seed writer (`seed-legacy-history.ts`) | Writes `Charities` + `Donations` with deterministic `source_key`; re-running skips existing `source_key`s with zero duplicates | Task 4 (`tests/legacyParser.test.ts`: `idempotent source_key dedup`) |
| First use after deploy (app tabs missing or `SESSION_SECRET` / `ALLOW_SIGNUPS` absent) | `ensureSchema()` creates missing tabs with headers + seeds admin user; `getConfig()` auto-generates `SESSION_SECRET` and defaults `ALLOW_SIGNUPS` to `"true"` | Task 5 (`tests/sheets.test.ts`: `initializes missing tabs and defaults`) |
| OAuth login via popup vs. blocked popup fallback | Popup posts signed session token via `postMessage` and closes; if `window.open` returns null, navigates top window to OAuth URL and consumes bootstrap token on load | Task 5 (`tests/auth.test.ts`: `oauth callback mints token`) & Task 7 (`tests/clientState.test.ts`: `popup fallback`) |
| Expired, tampered, or revoked (`status=disabled` / bumped `token_version`) session | Backend rejects with `UNAUTHORIZED`; client clears `localStorage` and shows Login screen | Task 3 (`tests/authToken.test.ts`) & Task 5 (`tests/auth.test.ts`) |
| Busy lock (`LockService` timeout) | Throws clean `BUSY` error without partial writes; UI displays retry toast while keeping modal form intact | Task 6 (`tests/api.test.ts`: `propagates lock timeout without partial write`) |
| Save & Add Another in Goods modal | Persists row, updates list/KPIs, clears item/qty/FMV/notes, preserves Charity + Date + Goods mode | Task 7 (`tests/clientState.test.ts`: `save and add another preserves charity and date`) |

---

## Absence Matrix

| External Read / Failure Mode | Ruling | Owning Task & Test |
|---|---|---|
| ProPublica API timeout (>5s), HTTP 5xx, or network error | Degraded run: return `{ ok: false, fallbackMessage }` so user can enter charity manually; never crash modal | Task 6 (`tests/propublica.test.ts`: `returns graceful fallback on network error`) |
| ProPublica `/search.json` returns empty list or non-501(c)(3) orgs only | Return empty array `[]` with hint to refine search or enter manually | Task 6 (`tests/propublica.test.ts`: `filters to subseccd 3 only`) |
| BLS CPI-U API v1 rate-limited (`REQUEST_NOT_PROCESSED`), 5xx, or missing target year | Hold (write nothing); return error prompting Admin to enter manual CPI % override | Task 6 (`tests/bls.test.ts`: `holds and requests manual pct on BLS error`) |
| `Itsdeductible_fmv_guide` row has no confident match in `Valuation Guide` | Hold (do not guess/overwrite existing row); log to unmatched review report | Task 4 (`tests/fmvMatcher.test.ts`: `holds unmatched rows without false merge`) |
| Legacy tab (`2022`–`2026`) row has blank date or shifted 5-col description (`2023` Goodwill) | Inherit prior date within charity block; detect shifted columns cleanly; flag any `qty * unit_fmv != Value` discrepancy | Task 3 (`tests/legacyParser.test.ts`: `handles blank dates and 2023 shifted columns`) |
| AI comp refresh (`refresh-valuations.ts`) returns malformed JSON or >50% jump | Hold row as `flagged` in diff output; `--apply` refuses unapproved flagged rows | Task 4 (`tests/aiRefresh.test.ts`: `flags jumps over 50 percent and blocks unapproved apply`) |
| `CacheService` misses one chunk of `Valuation Guide` | Discard partial cache and transparently reload full catalog from `Valuation Guide` sheet | Task 5 (`tests/catalogCache.test.ts`: `rebuilds on missing chunk`) |

---

## Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation | Task / Test |
|---|---|---|---|
| OAuth 2.0 Code flow via pinned `/exec` URL | Needs one-time Cloud Console OAuth Client ID + pinned `DEPLOYMENT_ID` | Setup guide in `README.md`; CI uses `clasp deploy -i $APPS_SCRIPT_DEPLOYMENT_ID` | Task 5 (`tests/auth.test.ts`), Task 8 (`.github/workflows/deploy.yml`, `README.md`) |
| Stateless 30-day HMAC session tokens | Can't revoke a user without server check | Verify cached `Users.status` + `token_version` on every request | Task 3 (`tests/authToken.test.ts`), Task 5 (`tests/auth.test.ts`) |
| Open sign-up + `ALLOW_SIGNUPS` kill-switch | Anyone with link can register while open | Admin toggle in UI + server enforcement before creating `Users` row | Task 5 (`tests/auth.test.ts`), Task 7 (`AdminPanel.tsx`) |
| Normalized tabs + untouched `2022`–`2026` | Legacy edits won't sync | Pre-seed Brian's 2022–2026 history with 100% total reconciliation | Task 3 (`tests/legacyParser.test.ts`), Task 4 & Task 8 (`seed-legacy-history.ts`) |
| Unified `Donations` tab | Sparse type-specific columns | Single sheet read per user/year + strict discriminated TypeScript validation | Task 2 (`tests/validation.test.ts`), Task 6 (`tests/api.test.ts`) |
| Chunked `CacheService` for `Valuation Guide` | 100 KB per-key limit | Split into ~75 KB chunks with meta key + full rebuild on miss | Task 5 (`tests/catalogCache.test.ts`) |
| Deduplicated Category Explorer tree | Repeated `Subcategory 1–3` names | Collapse consecutive duplicate segments in `buildCatalogTree()` | Task 2 (`tests/catalogTree.test.ts`) |
| ProPublica 501(c)(3) API proxy | Dropped leading zeros on EIN; API outages; HQ vs branch address | Left-pad EIN to 9 digits; 5s timeout + manual fallback; editable fields | Task 2 (`tests/ein.test.ts`), Task 6 (`tests/propublica.test.ts`) |
| HTML-table PDF via Apps Script `getAs('application/pdf')` | No CSS Grid/Flexbox support | Pure HTML table + inline print CSS + XSS escaping; base64 browser download | Task 3 (`tests/pdfTemplate.test.ts`), Task 6 (`tests/api.test.ts`) |
| 2025 FMV merge (`=MAX`) | Naming mismatches across 1,894 vs 1,760 rows | Multi-pass matcher + dry-run review report before sheet write | Task 4 (`tests/fmvMatcher.test.ts`), Task 8 |
| `Catalog_Suggestions` promotion queue | Raw user entries could pollute catalog | Admin review queue + 1-click Promote + `Active` archive flag | Task 6 (`tests/api.test.ts`), Task 7 (`AdminPanel.tsx`) |
| In-app BLS CPI-U refresh | BLS v1 25/day IP limit | 30-day cache + manual CPI % override + preview-before-apply | Task 2 (`tests/cpi.test.ts`), Task 6 (`tests/bls.test.ts`) |
| AI comp refresh CLI (`@google/genai`) | Hallucinated retail prices | Google Search grounding + >50% jump flagging + explicit `--apply` diff approval | Task 4 (`tests/aiRefresh.test.ts`) |
| Preact + Vite single-file + esbuild GAS bundle | Build step required; `clasp` token refresh | Automated GitHub Actions deploy on push to `main`; `README.md` refresh doc | Task 1, Task 8 (`.github/workflows/deploy.yml`) |

---

## Task Order

- **Task 1** (Sequential first): Project scaffold, build scripts, Vitest config, shared types (`src/shared/types.ts`).
- **Tasks 2, 3, 4** (Parallel after Task 1 — completely disjoint files, all consume only `src/shared/types.ts`):
  - **Task 2:** Shared validation, FMV math, Explorer tree builder, EIN formatter, CPI-U calculator.
  - **Task 3:** Auth token HMAC signing, legacy `2022`–`2026` tab parser, PDF HTML template builder.
  - **Task 4:** 2025 FMV matcher + local CLI scripts (`merge-fmv-2025.ts`, `seed-legacy-history.ts`, `refresh-valuations.ts`).
- **Task 5** (Sequential after Tasks 2 & 3): Apps Script core backend (`config.ts`, `sheets.ts`, `catalog.ts`, `auth.ts`).
- **Task 6** (Sequential after Task 5): Apps Script API handlers (`propublica.ts`, `bls.ts`, `api.ts`, `index.ts`).
- **Task 7** (Sequential after Task 6): Preact + Tailwind modern UI (`src/client/*`) + single-file build verification.
- **Task 8** (Sequential after Tasks 4 & 7): Run 2025 FMV merge & legacy `2022`–`2026` pre-seed (with dry-run verification), create GitHub repo `charity-track`, add `.github/workflows/deploy.yml` + `README.md`, run full test + build gate.

---

### Task 1: Project Scaffold, Build Pipeline & Shared Types

**Runs:** First (all other tasks consume `src/shared/types.ts` and `package.json`).

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `tailwind.config.js`, `postcss.config.js`, `appsscript.json`, `.gitignore`, `.clasp.json.example`
- Create: `src/shared/types.ts`, `scripts/build-server.mjs`
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Produces (`src/shared/types.ts`): `UserRole`, `UserStatus`, `UserRecord`, `SessionPayload`, `CharityRecord`, `CharityInput`, `DonationType`, `GoodsQuality`, `PaymentType`, `DonationRecord`, `DonationInput`, `CatalogItem`, `CatalogTreeNode`, `CatalogSuggestion`, `IrsCharitySummary`, `IrsCharityDetail`, `CpiPreviewItem`, `CpiPreviewResult`, `YearDonationsResponse`, `PdfReceiptResult`, `ApiErrorCode`.

- [ ] **Step 1:** Create `package.json` (Preact, Tailwind CSS, Vite, `vite-plugin-singlefile`, esbuild, TypeScript, Vitest, `@google/genai`, `tsx`), `tsconfig.json`, `vite.config.ts` (builds `src/client/index.html` into `dist/index.html` as single file), `vitest.config.ts`, `scripts/build-server.mjs` (bundles `src/server/index.ts` into GAS-compatible `dist/Code.js` preserving top-level GAS entry functions + copies `appsscript.json`), `appsscript.json` (OAuth scopes: `spreadsheets`, `script.external_request`), and `.gitignore`.
- [ ] **Step 2:** Create `src/shared/types.ts` defining all shared interfaces listed in `Produces`.
- [ ] **Step 3:** Create `tests/smoke.test.ts` verifying TypeScript compilation and type exports, install dependencies (`npm install`), and run `npm test` to confirm Vitest passes.
- [ ] **Step 4:** Commit scaffold (`feat: scaffold CharityTrack TypeScript, Vite, Vitest and Apps Script build`).

---

### Task 2: Shared Core Logic — Validation, FMV Math, Explorer Tree, EIN & CPI-U

**Runs:** Parallel with Tasks 3 & 4 (after Task 1).

**Files:**
- Create: `src/shared/validation.ts`, `src/shared/catalogTree.ts`, `src/shared/ein.ts`, `src/shared/cpi.ts`
- Test: `tests/validation.test.ts`, `tests/catalogTree.test.ts`, `tests/ein.test.ts`, `tests/cpi.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`
- Produces:
  - `src/shared/validation.ts`: `sanitizeSheetCell(v: string): string`, `round2(n: number): number`, `validateDonationInput(input: DonationInput): { valid: true; taxYear: number; totalValue: number; sanitized: DonationInput } | { valid: false; errors: string[] }`, `validateCharityInput(input: CharityInput): { valid: true; sanitized: CharityInput } | { valid: false; errors: string[] }`
  - `src/shared/catalogTree.ts`: `normalizeCatalogPath(category: string, sub1: string, sub2: string, sub3: string): string[]`, `buildCatalogTree(items: CatalogItem[]): CatalogTreeNode`, `searchCatalogItems(items: CatalogItem[], query: string, limit?: number): CatalogItem[]`
  - `src/shared/ein.ts`: `formatEin(raw: string | number | undefined): string`
  - `src/shared/cpi.ts`: `computeCpiRatio(series: Array<{ year: string; period: string; value: string }>, baseYear: number, targetYear: number): number`, `previewCpiUpdates(items: CatalogItem[], pctIncrease: number, excludeCategories: string[]): CpiPreviewItem[]`

- [ ] **Step 1:** Write failing unit tests:
  - `tests/validation.test.ts`: pins numeric bounds (`quantity` 1..10000, `unit_fmv` 0.01..100000, cash `amount` 0.01..10000000), cleared/empty required fields rejected (never defaulted), malformed dates rejected, `=SUM()`/`+cmd`/`@foo` formula injection prefixed with `'`, and `round2(quantity * unit_fmv)`.
  - `tests/catalogTree.test.ts`: pins consecutive duplicate segment collapse (`Accessories > Accessories > Accessories` → `Accessories`), inactive items excluded from Explorer, accurate recursive item counts, and multi-token case-insensitive fuzzy search.
  - `tests/ein.test.ts`: pins integer leading-zero padding (`41234567` → `04-1234567`), already-formatted pass-through (`92-0635616`), invalid/empty returns `""`.
  - `tests/cpi.test.ts`: pins annual average ratio from BLS `M01..M12` rows, upward-only `MAX` rounding to 2 decimals, category exclusion (e.g., Electronics), and throws on missing year data.
- [ ] **Step 2:** Run `npx vitest run tests/validation.test.ts tests/catalogTree.test.ts tests/ein.test.ts tests/cpi.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/shared/validation.ts`, `src/shared/catalogTree.ts`, `src/shared/ein.ts`, `src/shared/cpi.ts`.
- [ ] **Step 4:** Re-run Vitest — verify PASS.
- [ ] **Step 5:** Commit (`feat: add shared validation, explorer tree, EIN formatter and CPI-U math`).

---

### Task 3: Shared Auth Token Crypto, Legacy Tab Parser & PDF HTML Template

**Runs:** Parallel with Tasks 2 & 4 (after Task 1).

**Files:**
- Create: `src/shared/authToken.ts`, `src/shared/legacyParser.ts`, `src/shared/pdfTemplate.ts`
- Test: `tests/authToken.test.ts`, `tests/legacyParser.test.ts`, `tests/pdfTemplate.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`
- Produces:
  - `src/shared/authToken.ts`: `HmacSigner` interface (`(data: string, secret: string) => Uint8Array`), `signSessionToken(payload: SessionPayload, secret: string, hmac: HmacSigner): string`, `verifySessionToken(token: string, secret: string, nowMs: number, hmac: HmacSigner): { ok: true; payload: SessionPayload } | { ok: false; reason: 'malformed' | 'bad_sig' | 'expired' }`
  - `src/shared/legacyParser.ts`: `parseLegacyYearSheet(tabName: string, rows: unknown[][]): { charities: Array<{ name: string; address: string; ein: string }>; donations: Array<{ charityKey: string; donationDate: string; type: DonationType; itemName?: string; category?: string; quality?: GoodsQuality; quantity?: number; unitFmv?: number; paymentType?: PaymentType; receiptRef?: string; totalValue: number; sourceKey: string }>; discrepancies: string[]; reportedTotals: { goods: number; cash: number }; parsedTotals: { goods: number; cash: number } }`
  - `src/shared/pdfTemplate.ts`: `escapeHtml(s: string): string`, `buildAnnualReceiptHtml(input: { taxYear: number; donorName: string; donorEmail: string; generatedDate: string; charities: CharityRecord[]; donations: DonationRecord[] }): string`

- [ ] **Step 1:** Write failing unit tests:
  - `tests/authToken.test.ts`: pins valid round-trip sign/verify, tampered payload rejected (`bad_sig`), expired `exp` rejected (`expired`), malformed token rejected (`malformed`).
  - `tests/legacyParser.test.ts`: pins parsing realistic fixtures modeled on Brian's `2022`, `2023`, `2025`, and `2026` tabs — blank date inheritance (`2023`), 5-column shifted description (`2023` Goodwill), multi-line charity header (`2026` AOGF), embedded EIN (`2022` `3 Friends And Some Vans Inc. (92-0635616)`), lowercase `high` quality, discrepancy reporting (`12/17/2022`), and deterministic `sourceKey` deduplication.
  - `tests/pdfTemplate.test.ts`: pins HTML table layout (no `display: flex`/`display: grid`), XSS escaping on charity/item/notes (`<script>` escaped), per-charity Cash + Goods subtotals, Grand Total, and IRS $250 disclaimer text.
- [ ] **Step 2:** Run `npx vitest run tests/authToken.test.ts tests/legacyParser.test.ts tests/pdfTemplate.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/shared/authToken.ts`, `src/shared/legacyParser.ts`, `src/shared/pdfTemplate.ts`.
- [ ] **Step 4:** Re-run Vitest — verify PASS.
- [ ] **Step 5:** Commit (`feat: add auth token signing, legacy tab parser and PDF receipt template`).

---

### Task 4: 2025 FMV Matcher & Local Data/AI CLI Scripts

**Runs:** Parallel with Tasks 2 & 3 (after Task 1).

**Files:**
- Create: `src/shared/fmvMatcher.ts`, `src/shared/aiCompValidator.ts`, `scripts/merge-fmv-2025.ts`, `scripts/seed-legacy-history.ts`, `scripts/refresh-valuations.ts`
- Test: `tests/fmvMatcher.test.ts`, `tests/aiRefresh.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/legacyParser.ts` (in `seed-legacy-history.ts`)
- Produces:
  - `src/shared/fmvMatcher.ts`: `matchFmvGuides(valuationRows: unknown[][], guide2025Rows: unknown[][]): { matched: Array<{ rowIndex: number; high2025: number; medium2025: number; confidence: 'exact' | 'token'; sourceLabel: string }>; unmatchedValuation: number[]; netNew2025: Array<{ category: string; sub1: string; sub2: string; sub3: string; item: string; high2025: number; medium2025: number }> }`
  - `src/shared/aiCompValidator.ts`: `validateAiCompProposals(current: CatalogItem[], proposals: Array<{ rowIndex: number; proposedHigh: number; proposedMedium: number; rationale: string; sources: string[] }>): Array<{ rowIndex: number; item: string; currentHigh: number; proposedHigh: number; effectiveHigh: number; currentMedium: number; proposedMedium: number; effectiveMedium: number; flagged: boolean; flagReason?: string; approved: boolean }>`

- [ ] **Step 1:** Write failing unit tests:
  - `tests/fmvMatcher.test.ts`: pins exact category+item match, token-set match (`Car Audio / Receivers / AM/FM Receiver` ↔ `Automotive / Receiver / AM/FM`), holds unmatched rows without false overwrite, identifies net-new 2025 items, and verifies `MAX` logic.
  - `tests/aiRefresh.test.ts`: pins upward-only `MAX` effective calculation, flags jumps `> 50%` (`flagged: true, approved: false`), rejects negative/NaN/missing rationale proposals, and blocks `--apply` on any unapproved flagged row.
- [ ] **Step 2:** Run `npx vitest run tests/fmvMatcher.test.ts tests/aiRefresh.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/shared/fmvMatcher.ts`, `src/shared/aiCompValidator.ts`, and the three CLI scripts (`scripts/merge-fmv-2025.ts`, `scripts/seed-legacy-history.ts`, `scripts/refresh-valuations.ts` using `@google/genai` with Google Search grounding + `--apply <diff.json>` mode).
- [ ] **Step 4:** Re-run Vitest — verify PASS.
- [ ] **Step 5:** Commit (`feat: add 2025 FMV matcher, legacy seed CLI and AI comp refresh CLI`).

---

### Task 5: Apps Script Core Backend — Config, Sheet Schema, Chunked Cache & OAuth Auth

**Runs:** Sequential after Tasks 2 & 3.

**Files:**
- Create: `src/server/config.ts`, `src/server/sheets.ts`, `src/server/catalog.ts`, `src/server/auth.ts`
- Test: `tests/sheets.test.ts`, `tests/catalogCache.test.ts`, `tests/auth.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/authToken.ts`
- Produces:
  - `src/server/config.ts`: `getAppConfig()`, `setAllowSignups(enabled: boolean)`
  - `src/server/sheets.ts`: `ensureSchema(ss)`, `withScriptLock<T>(fn: () => T): T`, `readTableRows()`, `appendTableRow()`, `updateTableRow()`, `deleteTableRow()`
  - `src/server/catalog.ts`: `getActiveCatalogItems(ss, cache): CatalogItem[]`, `invalidateCatalogCache(cache): void`, `setCatalogItemActive(ss, cache, rowIndex, active): void`
  - `src/server/auth.ts`: `buildOAuthLoginUrl()`, `handleOAuthCallback(code, state)`, `requireSession(token): UserRecord`, `requireAdmin(token): UserRecord`

- [ ] **Step 1:** Write failing unit tests (with clean dependency-injected mocks for `SpreadsheetApp`, `PropertiesService`, `CacheService`, `LockService`, `Utilities`, `UrlFetchApp`):
  - `tests/sheets.test.ts`: pins auto-creation of `Users`, `Charities`, `Donations`, `Catalog_Suggestions` with exact headers + seeding Brian as `admin` on first run; idempotent on second run.
  - `tests/catalogCache.test.ts`: pins splitting 1,894-item catalog into `< 75 KB` chunks, round-trip read from cache, and automatic full reload from sheet when a single chunk is missing/evicted.
  - `tests/auth.test.ts`: pins CSRF `state` single-use verification, `ALLOW_SIGNUPS=false` blocking new users while allowing existing active users, `status=disabled` and `token_version` mismatch rejecting valid-signature tokens, and `requireAdmin` rejecting `role=user`.
- [ ] **Step 2:** Run `npx vitest run tests/sheets.test.ts tests/catalogCache.test.ts tests/auth.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/server/config.ts`, `src/server/sheets.ts`, `src/server/catalog.ts`, `src/server/auth.ts`.
- [ ] **Step 4:** Re-run Vitest — verify PASS.
- [ ] **Step 5:** Commit (`feat: add Apps Script config, sheet schema, chunked cache and OAuth auth`).

---

### Task 6: Apps Script API Handlers — Donations, Charities, ProPublica, BLS CPI-U, PDF & Admin

**Runs:** Sequential after Task 5.

**Files:**
- Create: `src/server/propublica.ts`, `src/server/bls.ts`, `src/server/api.ts`, `src/server/index.ts`
- Test: `tests/propublica.test.ts`, `tests/bls.test.ts`, `tests/api.test.ts`

**Interfaces:**
- Consumes: `src/server/config.ts`, `src/server/sheets.ts`, `src/server/catalog.ts`, `src/server/auth.ts`, `src/shared/*`
- Produces: Top-level Apps Script globals exported in `src/server/index.ts`: `doGet`, `authGetLoginUrl`, `authGetMe`, `catalogGetItems`, `donationsGetYear`, `donationSave`, `donationDelete`, `charitySave`, `charityArchive`, `charityLookupIrs`, `charityGetIrsDetail`, `receiptGeneratePdf`, `adminSetSignupsEnabled`, `adminListSuggestions`, `adminResolveSuggestion`, `adminToggleCatalogItemActive`, `adminPreviewCpiRefresh`, `adminApplyCpiRefresh`.

- [ ] **Step 1:** Write failing unit tests:
  - `tests/propublica.test.ts`: pins filtering to `subseccd === 3`, EIN zero-padding, 24h caching, and graceful `{ ok: false, fallbackMessage }` on timeout/5xx.
  - `tests/bls.test.ts`: pins BLS CPI-U parsing, 30-day caching, manual `%` override, and hold behavior on BLS error.
  - `tests/api.test.ts`: pins strict `user_id` scoping (User B cannot read/edit/delete User A's donations or charities), `donationSave` recomputing `tax_year` + `total_value` on edit, custom goods item creating/incrementing `Catalog_Suggestions`, `adminResolveSuggestion('promote')` appending to `Valuation Guide` and clearing cache, `receiptGeneratePdf` generating non-empty base64 PDF scoped to user+year, and lock-timeout error propagation without partial writes.
- [ ] **Step 2:** Run `npx vitest run tests/propublica.test.ts tests/bls.test.ts tests/api.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/server/propublica.ts`, `src/server/bls.ts`, `src/server/api.ts`, `src/server/index.ts`.
- [ ] **Step 4:** Re-run Vitest + run `npm run build:server` to verify clean `dist/Code.js` output with all top-level GAS functions preserved.
- [ ] **Step 5:** Commit (`feat: add Apps Script API handlers, ProPublica/BLS proxies and PDF export`).

---

### Task 7: Modern Preact + Tailwind UI & Single-File Client Build

**Runs:** Sequential after Task 6.

**Files:**
- Create: `src/client/index.html`, `src/client/main.tsx`, `src/client/styles.css`, `src/client/api.ts`, `src/client/state.ts`, `src/client/App.tsx`
- Create: `src/client/components/LoginView.tsx`, `src/client/components/TopBar.tsx`, `src/client/components/KpiStrip.tsx`, `src/client/components/DonationsTab.tsx`, `src/client/components/CharitiesTab.tsx`, `src/client/components/ValuationTab.tsx`, `src/client/components/CatalogExplorer.tsx`, `src/client/components/DonationModal.tsx`, `src/client/components/CharityModal.tsx`, `src/client/components/AdminPanel.tsx`
- Test: `tests/clientState.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/catalogTree.ts`, `src/shared/validation.ts`, and all server RPCs from Task 6 via `src/client/api.ts`.
- Produces: Self-contained single-file `dist/index.html` implementing every control in the Spec Section 5 Tap-Target Table.

- [ ] **Step 1:** Write failing unit tests in `tests/clientState.test.ts`: pins KPI recomputation on add/edit/delete/year-change, Save & Add Another state reset (preserves charity + date + goods mode, clears item/qty/FMV/notes), OAuth popup fallback detection, and Explorer breadcrumb navigation.
- [ ] **Step 2:** Run `npx vitest run tests/clientState.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `src/client/api.ts` (typed `google.script.run` wrapper + local dev mock), `src/client/state.ts`, and all UI components matching the visual direction and Tap-Target Table in the spec.
- [ ] **Step 4:** Run `npx vitest run tests/clientState.test.ts` AND `npm run build` — verify PASS and confirm `dist/index.html`, `dist/Code.js`, and `dist/appsscript.json` all build cleanly.
- [ ] **Step 5:** Commit (`feat: add CharityTrack Preact + Tailwind modern UI and single-file bundle`).

---

### Task 8: Data Execution (2025 FMV Merge + Legacy Seed), GitHub Repo & CI/CD Auto-Deploy

**Runs:** Sequential after Tasks 4 & 7.

**Files:**
- Create: `.github/workflows/deploy.yml`, `README.md`
- Mutates (after dry-run review & approval): `Charitable Donations` (`Valuation Guide` cols `H:M`, plus new `Users`, `Charities`, `Donations`, `Catalog_Suggestions` tabs)

- [ ] **Step 1:** Run `merge-fmv-2025.ts --dry-run` against `Valuation Guide` and `Itsdeductible_fmv_guide`; verify exact/token match counts and review unmatched items with Brian before applying `--apply`.
- [ ] **Step 2:** Run `seed-legacy-history.ts --dry-run` against `2022`, `2023`, `2025`, `2026`; verify per-year Cash, Goods, and Grand Totals match legacy tabs 100%, then apply `--apply` to pre-seed Brian's history.
- [ ] **Step 3:** Create `.github/workflows/deploy.yml` (runs `npm ci`, `npm test`, `npm run build`, `clasp push --force`, `clasp deploy -i $APPS_SCRIPT_DEPLOYMENT_ID` on push to `main`) and `README.md` (5-minute Google Cloud OAuth Client ID setup, `ScriptProperties` keys, `clasp` bind + GitHub Secrets setup, and AI comp refresh CLI usage).
- [ ] **Step 4:** Run full test suite (`npm test`) and full production build (`npm run build`).
- [ ] **Step 5:** Commit (`chore: add GitHub Actions clasp auto-deploy workflow and setup docs`), and—once Brian confirms—create the private `charity-track` GitHub repository and push `main`.

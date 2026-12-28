# It's Deductible — Design Specification

**Date:** 2026-12-28
**Owner:** Brian (`brian.hughesspe@gmail.com`)
**Target Spreadsheet:** `Charitable Donations` (`16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`)
**FMV Comparison Source:** `Itsdeductible_fmv_guide` (`1kYXYvYhDOg_UWzgy-QVq5aNtPVBaE2wA20aJ9vqkcoo`)
**Repository:** `its-deductible` (GitHub, private by default unless changed)

---

## 1. Purpose, Constraints & Success Criteria

### Purpose
Turn Brian's existing `Charitable Donations` Google Sheet into **It's Deductible**, a modern, responsive Google Apps Script web app bound directly to the same spreadsheet. The app tracks annual charitable donations (both itemized goods and cash) by charity, supports sharing with other users while strictly isolating each user's data, keeps the Fair Market Value (FMV) catalog fresh over time, and generates a clean, tax-ready annual PDF receipt.

### Constraints
- **Bound to existing spreadsheet:** Must run as a container-bound Apps Script web app attached to `16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`.
- **Zero data loss on legacy tabs:** Existing `2022`, `2023`, `2025`, `2026`, and `Lookup` tabs stay untouched as read-only historical archive.
- **Strict multi-user privacy:** Other users must never need access to—or be able to view—the underlying Google Sheet.
- **$0 hosting & auth:** Runs entirely on Google Apps Script + free Google Cloud OAuth 2.0 Web Client ID (basic `openid email profile` scopes only) + free public APIs (ProPublica Nonprofit Explorer API v2, BLS CPI-U API v1).
- **Automated deployment:** Every push to `main` on GitHub runs tests, builds, and deploys automatically to the pinned Apps Script web app deployment via `clasp`.

### Success Criteria
1. Brian signs in with Google on first launch and immediately sees his verified `2022`–`2026` cash and goods history matching his legacy tab totals 100%.
2. A second user signs in with their own Google account and sees a clean empty workspace—zero visibility into Brian's charities or donations.
3. Users can search or browse the `Valuation Guide` via an interactive Category Explorer, log goods or cash donations in seconds, look up US 501(c)(3) charities + EINs via ProPublica, and download an annual tax-ready PDF summary.
4. `Valuation Guide` has the 2025 FMV merge completed (`Effective High = MAX(original, 2025)`, `Effective Medium = MAX(original, 2025)`), supports user custom-item promotion + obsolete-item hiding, includes an in-app annual CPI-U refresh, and includes an AI/web-grounded thrift comp refresh CLI.
5. Pushing to `main` passes Vitest, builds the single-file UI and TypeScript backend, pushes via `clasp`, and updates the pinned deployment without changing the `/exec` URL.

---

## 2. Architecture Overview

- **Frontend:** Preact + TypeScript + Tailwind CSS, bundled via Vite + `vite-plugin-singlefile` into a single self-contained `dist/index.html` served by Apps Script `HtmlService`.
- **Backend:** TypeScript (`src/server/*.ts`) compiled into Apps Script-compatible JavaScript (`dist/Code.js`) and deployed with `appsscript.json` via `clasp`.
- **Shared Core (`src/shared/*.ts`):** Pure, runtime-agnostic TypeScript modules (validation, FMV math, catalog tree builder, EIN formatting, legacy tab parser, PDF HTML builder, CPI-U calculator) imported by both server/client builds and exercised directly by Vitest.
- **Data Store:** The bound `Charitable Donations` Google Sheet (`Valuation Guide` + normalized app tabs).
- **Local Tooling (`scripts/*.ts`):**
  - `scripts/merge-fmv-2025.ts`: One-time verified merge of `Itsdeductible_fmv_guide` into `Valuation Guide`.
  - `scripts/seed-legacy-history.ts`: One-time idempotent migration of Brian's `2022`–`2026` tabs into `Charities` and `Donations` with total verification.
  - `scripts/refresh-valuations.ts`: On-demand AI/web-grounded thrift comp refresh CLI using `@google/genai` with Google Search grounding + diff review before write.

---

## 3. Data Model & Spreadsheet Tabs

### Existing Tabs (Preserved)
- **`2022`, `2023`, `2025`, `2026`, `Lookup`:** Never modified by the web app.
- **`Valuation Guide`** (master catalog, ~1,894+ rows):
  - Existing columns `A:I`: `Category`, `Subcategory 1`, `Subcategory 2`, `Subcategory 3`, `Item`, `High Value`, `Medium Value`, `2025 High`, `2025 Medium`.
  - Added columns `J:M`:
    - `J`: `Effective High` — formula `=IF(AND(F2="",H2=""),"",MAX(F2,H2))` (or updated value after approved CPI/AI refresh)
    - `K`: `Effective Medium` — formula `=IF(AND(G2="",I2=""),"",MAX(G2,I2))`
    - `L`: `Active` — boolean (`TRUE` by default; `FALSE` hides obsolete items like `Cassette Deck` from Explorer/Search without breaking past donations)
    - `M`: `Last Updated` — ISO date / source tag (e.g., `2025-merge`, `cpi-2026`, `ai-comp-2026`, `promoted`)

### New Normalized App Tabs (Auto-initialized on first run if missing)

#### `Users`
| Column | Type | Notes |
|---|---|---|
| `user_id` | UUID string | Primary key |
| `email` | string (lowercase) | Unique index |
| `display_name` | string | From Google profile |
| `role` | `admin` \| `user` | `brian.hughesspe@gmail.com` seeded as `admin` |
| `status` | `active` \| `disabled` | Allows instant access revocation |
| `token_version` | integer | Increment to invalidate active sessions |
| `created_at` | ISO-8601 | First login timestamp |
| `last_login_at` | ISO-8601 | Updated on sign-in |

#### `Charities`
| Column | Type | Notes |
|---|---|---|
| `charity_id` | UUID string | Primary key |
| `user_id` | UUID string | Owner FK (`Users.user_id`) |
| `name` | string | Required |
| `address` | string | Street, city, state, ZIP |
| `ein` | string | Optional, normalized `XX-XXXXXXX` |
| `default_type` | `both` \| `cash` \| `goods` | UX hint |
| `archived` | boolean | Soft-delete; preserves historical receipts |
| `created_at` | ISO-8601 | Creation timestamp |

#### `Donations`
| Column | Type | Notes |
|---|---|---|
| `donation_id` | UUID string | Primary key |
| `user_id` | UUID string | Owner FK (`Users.user_id`) |
| `tax_year` | integer | Derived from `donation_date` (`YYYY`) |
| `charity_id` | UUID string | FK (`Charities.charity_id`, same `user_id`) |
| `donation_date` | string | `YYYY-MM-DD` |
| `type` | `goods` \| `cash` | Discriminator |
| `item_name` | string | Goods only |
| `category` | string | Goods only (optional, from Valuation Guide) |
| `quality` | `High` \| `Medium` \| `Custom` | Goods only |
| `quantity` | number | Goods only (`>= 1`) |
| `unit_fmv` | number | Goods only (`>= 0`) |
| `payment_type` | `Cash` \| `Card` \| `Check` \| `DAF` \| `Payroll` \| `Other` | Cash only |
| `receipt_ref` | string | Cash only (filename, confirmation #, or clickable URL) |
| `total_value` | number | Goods: `round2(quantity * unit_fmv)`; Cash: donation amount |
| `notes` | string | Optional |
| `source_key` | string | Blank for UI entries; `legacy:<tab>:<side>:<row>` for pre-seeded history |
| `created_at` | ISO-8601 | Creation timestamp |
| `updated_at` | ISO-8601 | Last modification timestamp |

#### `Catalog_Suggestions`
| Column | Type | Notes |
|---|---|---|
| `suggestion_id` | UUID string | Primary key |
| `normalized_name` | string | Lowercase trimmed key for deduplication |
| `item_name` | string | Display name entered by user |
| `suggested_category` | string | Optional category selected/guessed |
| `suggested_high` | number | Observed/suggested High FMV |
| `suggested_medium` | number | Observed/suggested Medium FMV (default `round2(high * 0.7)`) |
| `times_donated` | integer | Increments each time any user logs the same custom item |
| `status` | `pending` \| `promoted` \| `dismissed` | Admin review state |
| `submitted_by` | UUID string | First submitter `user_id` |
| `created_at` | ISO-8601 | First seen timestamp |

---

## 4. Auth Flow, Multi-User Security & API Contract

### Deployment Configuration
- **Execute as:** `Me (brian.hughesspe@gmail.com)`
- **Who has access:** `Anyone`
- **Pinned Deployment ID:** Stored in GitHub Actions secret `APPS_SCRIPT_DEPLOYMENT_ID` and updated via `clasp deploy -i $APPS_SCRIPT_DEPLOYMENT_ID` so the `/exec` URL and OAuth Redirect URI never change.
- **ScriptProperties (never committed to GitHub):**
  - `GOOGLE_CLIENT_ID`
  - `GOOGLE_CLIENT_SECRET`
  - `SESSION_SECRET` (256-bit random hex, auto-generated if missing on init)
  - `ALLOW_SIGNUPS` (`"true"` by default; toggled live by admin)
  - `APP_URL` (the pinned `/exec` URL, fallback `ScriptApp.getService().getUrl()`)

### Google OAuth 2.0 Authorization Code Flow
1. Unauthenticated client calls `authGetLoginUrl()`.
2. Server generates a random CSRF `state` nonce, stores `state -> "1"` in `CacheService` (10-min TTL), and returns the Google OAuth URL (`https://accounts.google.com/o/oauth2/v2/auth`) with `scope=openid email profile`, `response_type=code`, `redirect_uri=<APP_URL>`, `prompt=select_account`.
3. Client opens OAuth flow (popup with `postMessage` back to opener; automatic fallback to `window.top.location.href` if popup is blocked).
4. Google redirects to `<APP_URL>?code=...&state=...`. `doGet(e)` detects `code` & `state`:
   - Validates and deletes `state` from `CacheService` (single-use).
   - Exchanges `code` server-side at `https://oauth2.googleapis.com/token` via `UrlFetchApp`.
   - Fetches verified profile from `https://openidconnect.googleapis.com/v1/userinfo` (requires `email_verified === true`).
   - Looks up `email` in `Users`. If missing: checks `ALLOW_SIGNUPS === "true"`; if false, renders a clean "Sign-ups are currently paused" screen; if true, appends a new `Users` row under `LockService`. If existing user has `status === "disabled"`, rejects sign-in.
   - Mints HMAC-SHA256 signed session token: `base64url(payload).base64url(hmac)` where `payload = { uid, email, name, role, tv: token_version, exp: now + 30d }`.
   - Returns either a minimal `postMessage` completion page (popup flow) or boots `index.html` with the session token injected into a short-lived bootstrap script that saves it to `localStorage` and clears the query string.

### Authorization, Isolation & Concurrency
- Every authenticated `google.script.run` endpoint accepts `token` as parameter 1 and runs `requireSession(token)` (verifies HMAC, `exp`, and cached `Users` record's `status === "active"` and `token_version === tv`).
- Admin endpoints (`admin*`) additionally enforce `session.role === "admin"`.
- Every read/write on `Charities` and `Donations` filters strictly by `row.user_id === session.uid`. Cross-user `charity_id` or `donation_id` references throw `FORBIDDEN`.
- All mutating endpoints acquire `LockService.getScriptLock().waitLock(10000)` before reading/modifying sheet rows, releasing in `finally`.
- `Valuation Guide` is cached in compact chunked `CacheService` entries (`catalog_v1_meta`, `catalog_v1_0..N`, 6-hour TTL) to stay well under Apps Script's 100 KB per-key limit.

### Backend API Surface (`google.script.run`)
| Endpoint | Auth | Purpose |
|---|---|---|
| `authGetLoginUrl()` | Public | Returns Google OAuth URL with CSRF `state` |
| `authGetMe(token)` | User | Validates session; returns `{ user, allowSignups (admin only) }` |
| `catalogGetItems(token)` | User | Returns active `Valuation Guide` items (cached) |
| `donationsGetYear(token, taxYear)` | User | Returns `{ taxYear, availableYears, charities, donations, summary }` |
| `donationSave(token, input)` | User | Creates or updates a goods/cash donation; logs custom items to `Catalog_Suggestions` |
| `donationDelete(token, donationId)` | User | Deletes owned donation |
| `charitySave(token, input)` | User | Creates or updates owned charity |
| `charityArchive(token, charityId, archived)` | User | Archives/unarchives owned charity |
| `charityLookupIrs(token, query, state?)` | User | Proxies ProPublica `/search.json` (filtered to 501(c)(3), cached 24h) |
| `charityGetIrsDetail(token, ein)` | User | Proxies ProPublica `/organizations/{ein}.json` for street address + formatted EIN |
| `receiptGeneratePdf(token, taxYear)` | User | Builds tax-ready HTML table receipt → converts to PDF → returns `{ filename, base64Pdf }` |
| `adminSetSignupsEnabled(token, enabled)` | Admin | Flips `ALLOW_SIGNUPS` ScriptProperty |
| `adminListSuggestions(token)` | Admin | Lists pending `Catalog_Suggestions` |
| `adminResolveSuggestion(token, id, action, payload?)` | Admin | Promotes suggestion to `Valuation Guide` (and clears catalog cache) or dismisses |
| `adminToggleCatalogItemActive(token, rowIndex, active)` | Admin | Sets `Active` flag on a `Valuation Guide` row |
| `adminPreviewCpiRefresh(token, baseYear, targetYear, excludeCategories, manualPct?)` | Admin | Fetches BLS CPI-U (or uses manual %) and returns preview diff of upward-only `MAX` updates |
| `adminApplyCpiRefresh(token, payload)` | Admin | Applies approved CPI-U updates to `Valuation Guide`, records `Last Updated`, invalidates catalog cache |

---

## 5. Modern UI, Explorer & Tap-Target Map

### Visual Direction
- Calm, high-clarity personal finance / tax-prep aesthetic: warm off-white surface (`#F8FAFC`), crisp white cards with subtle borders, emerald accents (`#059669`) for deductible totals, slate typography, responsive layout from phone to desktop.

### Screens & Components
1. **Login Screen:** Brand mark, brief privacy note ("Your donations are private to your account"), single **"Sign in with Google"** button, clear error banner if sign-ups are paused.
2. **Top Navigation Bar:** Brand title (**It's Deductible**), **Tax Year** dropdown, **+ Add Donation** primary CTA, **Export PDF** button, **User Avatar** dropdown (email, Admin Panel link for admin, Sign Out).
3. **Summary Strip (3 KPI Cards):** Total Deductible (`$`), Goods Donated (`$` + item count), Cash Donated (`$` + gift count).
4. **Main Tabs:**
   - **Donations:** Filter bar (All / Goods / Cash pills, Charity selector, search box, Group by Charity vs. Chronological toggle) + itemized rows with Edit/Delete actions and clickable Receipt URLs.
   - **Charities:** Card/list view of user's charities (Name, Address, EIN, year total, count) + **+ Add Charity** modal featuring **Search IRS 501(c)(3)** (ProPublica autocomplete with State filter) plus full manual editing.
   - **Valuation Guide:** Combined **Instant Fuzzy Search** + **Category Explorer** (deduplicated breadcrumb tree `Category > Subcategory > Items` with item counts, showing `Effective High` and `Effective Medium` values and a one-click **Donate** button; Admin also sees an **Archive/Hide** toggle for obsolete items).
   - **Admin Panel (Admin only, via avatar menu):**
     - **Access Control:** Live toggle for `ALLOW_SIGNUPS`.
     - **Suggested Items Queue:** Pending custom items with count, editable Category/Subcategory/High/Medium, **Promote** & **Dismiss** buttons.
     - **Annual CPI-U Refresh:** Select baseline/target year (fetches BLS CPI-U or accepts manual %), toggle excluded categories (e.g., Electronics/Computers), **Preview Changes**, and **Apply Upward-Only Update**.
5. **Add / Edit Donation Modal:**
   - Segmented **Goods | Cash** switch.
   - **Goods:** Charity picker (+ inline **+ New Charity**), Date, **Item Picker** (toggle between Instant Search and Category Explorer, or type any custom item name), Quality pills (`High` / `Medium` / `Custom`), Quantity stepper, Unit FMV (auto-populated from `Effective High`/`Medium`, editable), live Total, Notes. Buttons: **Save** and **Save & Add Another** (keeps Charity + Date pre-filled).
   - **Cash:** Charity picker (+ inline **+ New Charity**), Date, Amount, Payment Type, Receipt Reference (text or URL), Notes.

### Tap-Target Table
| Control | Location | Exact Action |
|---|---|---|
| **Sign in with Google** | Login screen | Calls `authGetLoginUrl()`, completes OAuth popup/redirect, stores session token, loads dashboard |
| **Tax Year dropdown** | Top bar | Calls `donationsGetYear(year)` and updates KPIs, list, and PDF target year |
| **+ Add Donation** | Top bar | Opens Donation modal (defaults to Goods, today's date, last-used charity) |
| **Export PDF** | Top bar | Calls `receiptGeneratePdf(year)` and downloads `ItsDeductible_<Year>_<Name>.pdf` |
| **User Avatar** | Top bar | Opens menu: user email, Admin Panel (admin only), Sign Out (clears `localStorage`) |
| **Donations / Charities / Valuation Guide** | Tab bar | Switches active tab client-side |
| **All / Goods / Cash pills + Charity filter + Search** | Donations tab | Filters current year's donations client-side |
| **Group by Charity / List toggle** | Donations tab | Toggles grouped charity sections vs. flat chronological table |
| **Edit / Delete row icons** | Donation row | Opens pre-filled Edit modal / confirms and calls `donationDelete` |
| **Receipt badge** | Cash row | Opens URL in new tab if `http(s)://`, else copies filename to clipboard with toast |
| **+ Add Charity** | Charities tab & Donation modal | Opens Add Charity modal with ProPublica 501(c)(3) search + manual fields |
| **Search IRS 501(c)(3)** | Add Charity modal | Calls `charityLookupIrs`; clicking a result calls `charityGetIrsDetail` and populates Name, EIN, Address |
| **Edit / Archive charity** | Charities tab | Opens Edit Charity modal / toggles `archived` flag |
| **Explorer breadcrumb / folder tile** | Valuation Guide & Goods modal | Drills into or up the deduplicated Category → Subcategory hierarchy |
| **Donate button** | Valuation Guide item row | Opens Add Goods modal pre-filled with item, category, and `Effective High` FMV |
| **Hide / Restore item** | Valuation Guide row (Admin) | Calls `adminToggleCatalogItemActive` to hide/restore obsolete items |
| **Save / Save & Add Another** | Donation modal | Calls `donationSave`; "Save & Add Another" clears item/qty/value while keeping Charity + Date |
| **Allow New Sign-ups toggle** | Admin panel | Calls `adminSetSignupsEnabled` |
| **Promote / Dismiss** | Admin Suggestions | Calls `adminResolveSuggestion` |
| **Preview CPI-U / Apply Update** | Admin CPI-U Refresh | Calls `adminPreviewCpiRefresh` / `adminApplyCpiRefresh` |

---

## 6. Annual Tax-Ready PDF Receipt

- Generated server-side via `Utilities.newBlob(html, 'text/html').getAs('application/pdf')` from a pure TypeScript HTML builder (`src/shared/pdfTemplate.ts`) using HTML tables, inline styles, and `@page` print CSS (no CSS Grid/Flexbox).
- **Contents:**
  - Title banner: `Annual Charitable Donation Summary — Tax Year <YYYY>`, Donor Name, Email, Generated Date.
  - Executive Summary table: Total Cash Donations, Total Non-Cash (Goods) Donations, Combined Deductible Total, Charity Count, Entry Count.
  - Per-Charity sections (`page-break-inside: avoid` on headers/subtotals): Charity Name, Street Address, EIN (if present), Cash table (Date, Payment Type, Receipt Ref, Amount + Cash Subtotal), Goods table (Date, Item, Condition, Qty, Unit FMV, Total + Goods Subtotal), Charity Total.
  - Footer record-keeping note citing the IRS $250 written-acknowledgment rule.
- Returned as `{ filename, base64Pdf }` and downloaded directly in the browser via a temporary `Blob` URL (zero temporary Drive files created).

---

## 7. Valuation Catalog Merge, Seed & Evolution

1. **One-time 2025 FMV Merge (`scripts/merge-fmv-2025.ts`):**
   - Reads `Valuation Guide` (`16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`) and `Itsdeductible_fmv_guide` (`1kYXYvYhDOg_UWzgy-QVq5aNtPVBaE2wA20aJ9vqkcoo`).
   - Multi-pass deterministic matcher: (1) normalized exact Category+Item match, (2) normalized token-set match within Category, (3) cross-category high-confidence match.
   - Outputs a human-readable match report (exact matches, fuzzy matches, unmatched rows, net-new 2025 items) for review before writing `2025 High`, `2025 Medium`, `Effective High` (`=MAX`), `Effective Medium` (`=MAX`), `Active` (`TRUE`), and `Last Updated` to `Valuation Guide`.
2. **One-time Legacy History Pre-Seed (`scripts/seed-legacy-history.ts`):**
   - Parses `2022`, `2023`, `2025`, and `2026` tabs (both Item Donations left block and Cash Donations right block), creates Brian's `Users` admin row, deduplicated `Charities`, and `Donations` with deterministic `source_key`.
   - Verifies per-year Cash, Goods, and Grand Totals against the legacy tab totals before and after writing.
3. **Custom Item Promotion (`Catalog_Suggestions`):**
   - Any custom item logged in the app creates/increments a `pending` row in `Catalog_Suggestions`; admin promotes or dismisses from the Admin panel.
4. **In-App Annual CPI-U Refresh:**
   - Calls BLS Public Data API v1 (`CUUR0000SA0`, cached 30 days) with manual percentage fallback; previews upward-only `MAX` adjustments across selected categories; writes only on explicit admin confirmation.
5. **AI/Web-Grounded Thrift Comp Refresh CLI (`scripts/refresh-valuations.ts`):**
   - Uses `@google/genai` with Google Search grounding (`GEMINI_API_KEY` from local env) to research current Salvation Army / Goodwill / thrift FMVs for a chosen category or list of items.
   - Enforces a sanity-bound validator (flags >50% jumps for explicit review) and writes a reviewable JSON/Markdown diff file; a `--apply <diff.json>` flag applies only approved rows (upward-only `MAX` by default) to `Valuation Guide`.

---

## 8. Repository, Testing & CI/CD Auto-Deploy

### Repository Structure (`C:\Users\Brian\.gemini\antigravity\scratch\its-deductible`)
- `src/shared/` — Pure business logic (types, validation, catalog tree, EIN formatter, legacy parser, FMV matcher, CPI calculator, PDF HTML template, token signing helpers)
- `src/server/` — Apps Script entry points (`doGet`, auth, sheets repositories, API handlers, ProPublica proxy, BLS proxy, PDF service)
- `src/client/` — Preact + Tailwind UI components, Explorer, Modals, API wrapper (`google.script.run` promise bridge)
- `scripts/` — `merge-fmv-2025.ts`, `seed-legacy-history.ts`, `refresh-valuations.ts`
- `tests/` — Vitest unit tests covering all `src/shared/` modules and mocked server handlers
- `.github/workflows/deploy.yml` — Automated CI/CD on push to `main`

### Testing Strategy
- **Unit tests (Vitest):**
  - Token HMAC signing, expiration, `token_version` revocation, and tamper rejection
  - Multi-user row scoping (`user_id` isolation & cross-user write rejection)
  - FMV `MAX` math, rounding, and catalog path deduplication (Explorer tree builder)
  - ProPublica EIN zero-padding (`XX-XXXXXXX`) and fallback error handling
  - Legacy `2022`–`2026` tab parser against real snapshot fixtures
  - CPI-U upward-only adjustment calculation & category exclusions
  - PDF HTML template structure, escaping (XSS safety), and subtotal math
- **CI/CD Gate:** GitHub Actions runs `npm test` and `npm run build` before `clasp push --force` and `clasp deploy -i $APPS_SCRIPT_DEPLOYMENT_ID`. Failed tests block deployment.

---

## 9. Decisions → Downsides → Mitigations

| Decision | Downside | Mitigation |
|---|---|---|
| **Google OAuth 2.0 Code flow via stable `/exec` URL (`Execute as: Me`)** | Requires one-time free Google Cloud OAuth Client ID setup + `ScriptProperties` config; changing deployment ID breaks redirect URI | Provide 5-minute setup checklist; CI always updates the same pinned `APPS_SCRIPT_DEPLOYMENT_ID`; secrets stay only in `ScriptProperties` |
| **OAuth popup with `window.top` fallback** | Mobile browsers can block popups from iframes | Detect blocked popup and seamlessly fall back to top-level redirect |
| **Stateless 30-day HMAC session tokens** | Cannot revoke a compromised or blocked user without server state | Check cached `Users` `status` + `token_version` on each request |
| **Open sign-up with `ALLOW_SIGNUPS` kill-switch** | Anyone with link can register while open | Admin-only toggle right inside the app UI to pause sign-ups anytime |
| **Normalized tabs (`Users`, `Charities`, `Donations`) + untouched `2022`–`2026` tabs** | Manual edits to legacy tabs won't sync to the app | Pre-seed Brian's 2022–2026 history with 100% total verification and treat legacy tabs as read-only archive |
| **Unified `Donations` tab (Cash + Goods)** | Sparse columns for type-specific fields | Single sheet read per user/year keeps Apps Script fast; strict TypeScript validation enforces required fields per type |
| **Per-user `Charities` table** | Common charities (e.g., Salvation Army) are stored per user | Prevents cross-user data leakage; ProPublica lookup makes adding any charity take 2 seconds |
| **Chunked `CacheService` for 1,894-item `Valuation Guide`** | Apps Script caps `CacheService` at 100 KB per key | Serialize compact arrays across 3–4 chunk keys with automatic rebuild on cache miss |
| **Deduplicated Category Explorer tree** | Raw sheet repeats names across `Subcategory 1–3` | Collapse consecutive identical segments when building the Explorer tree |
| **ProPublica Nonprofit Explorer API v2** | Integer EINs drop leading zeros; external API could be slow/down; IRS addresses are HQ not local drop-off | Left-pad EIN to 9 digits (`XX-XXXXXXX`); 5s timeout + graceful manual fallback; all fields remain editable |
| **HTML-table PDF via Apps Script `getAs('application/pdf')`** | Renderer lacks modern CSS Grid/Flexbox | Use table-based print template with inline CSS and `@page` rules; return base64 directly (no temp Drive files) |
| **2025 FMV merge from `Itsdeductible_fmv_guide`** | Naming differences between 1,894-row and 1,760-row sheets | Multi-pass matcher + dry-run review report before writing; keep original columns intact with `=MAX` formulas |
| **Custom Item Suggestions queue (`Catalog_Suggestions`)** | Auto-promoting raw user input would pollute `Valuation Guide` | Queue custom items for 1-click admin review & promotion while saving the user's donation immediately |
| **In-app BLS CPI-U API v1 refresh** | BLS v1 caps 25 calls/day per IP and may throttle shared Apps Script IPs | Cache CPI-U data 30 days + allow manual CPI % override + preview before applying |
| **AI/Web-grounded comp refresh CLI (`@google/genai`)** | LLMs can overestimate using retail instead of thrift prices | Require web search grounding, flag >50% jumps, and require explicit human approval of diff JSON before `--apply` |
| **Preact + Vite single-file + TypeScript + `clasp` CI** | Cannot hand-edit minified bundle in Apps Script IDE; `clasp` token can expire | Push to `main` auto-tests and auto-deploys; `README.md` documents 1-command token refresh; Preact keeps bundle tiny |

# CharityTrack — Facts File

**Date:** 2026-12-28
**Workspace:** `C:\Users\Brian\.gemini\antigravity\scratch\charity-track`
**Spec:** `docs/specs/2026-12-28-charity-track-design.md`

---

## 1. Existing Google Spreadsheets (Verified via `gsheets` CLI)

### Primary Bound Spreadsheet: `Charitable Donations`
- **Spreadsheet ID:** `16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0`
- **URL:** `https://docs.google.com/spreadsheets/d/16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0/edit`
- **Owner account:** `brian.hughesspe@gmail.com`
- **Tabs (6):**
  | Sheet ID | Title | Dimensions (cols × rows) | Role |
  |---|---|---|---|
  | `821281682` | `2026` | 26 × 1034 | Legacy archive (pre-seed into `Donations` / `Charities`) |
  | `691354336` | `2025` | 26 × 1034 | Legacy archive (pre-seed) |
  | `738174711` | `2023` | 26 × 1044 | Legacy archive (pre-seed) |
  | `219404578` | `2022` | 23 × 1000 | Legacy archive (pre-seed) |
  | `152378370` | `Lookup` | 26 × 2381 | Untouched search helper |
  | `806037371` | `Valuation Guide` | 26 × 1894 | Master FMV catalog (updated in-place with cols `H:M`) |

### `Valuation Guide` Exact Column Layout (Row 1 headers)
- `A`: `Category`
- `B`: `Subcategory 1`
- `C`: `Subcategory 2`
- `D`: `Subcategory 3`
- `E`: `Item`
- `F`: `High Value` (original, numeric currency)
- `G`: `Medium Value` (original, numeric currency)
- `H`: `2025 High` (partially populated manually in top ~220+ rows; blank in lower rows such as rows 800–1894)
- `I`: `2025 Medium` (partially populated manually; blank in lower rows)
- **Observed quirk:** `Subcategory 1`, `Subcategory 2`, and `Subcategory 3` frequently repeat the same string (e.g., `Accessories | Accessories | Accessories`), which the Explorer tree builder must deduplicate consecutively.

### Secondary Comparison Spreadsheet: `Itsdeductible_fmv_guide`
- **Spreadsheet ID:** `1kYXYvYhDOg_UWzgy-QVq5aNtPVBaE2wA20aJ9vqkcoo`
- **Tabs (1):** `Itsdeductible_fmv_guide` (Sheet ID `617314027`, 11 × 1760)
- **Row 1 headers:**
  - `A`: `Item Category`
  - `B`: `Item Description` (plus sub-description tokens spread across `C`, `D`, `E` when present, e.g., `Automotive | CD Changer | 10 Disc`)
  - `F`: `High Quality Value` (2025 High)
  - `G`: `Medium Quality Value` (2025 Medium)
  - `H`: `Old High` (partial manual work)
  - `I`: `Old Medium` (partial manual work)
  - `J`: `High` (partial manual MAX)
  - `K`: `Medium` (partial manual MAX)

### Legacy Year Tabs (`2022`, `2023`, `2025`, `2026`) Observed Layout & Edge Cases
- **Standard side-by-side layout:**
  - Row 1: Col `A` = `Item Donations`, Col `H` = `Cash Donations`
  - Left side (Item Donations, standard cols `A:F`): Charity header row (`<Name> - <Address>`), then header row `Donation Date | Donated Items | Quality | # Items | Fair Market /Value | Value`, then item rows, then `Charity Total:` in col `E` + sum in col `F`.
  - Right side (Cash Donations, standard cols `H:K`): Charity header row (`<Name> - <Address>` or `<Name> (<EIN>)`), then header row `Donation Date | PaymentType | Receipt | Amount`, then cash rows, then `Charity Total:` in col `J` + sum in col `K`, ending with `Grand Total:` in col `J` + sum in col `K`.
- **Observed edge cases the legacy parser MUST handle:**
  1. **Blank date inheritance (`2023`):** Consecutive item rows under the same donation omit col `A` (`Donation Date`) and inherit the most recent non-empty date in that charity block.
  2. **Shifted item columns (`2023` Goodwill of North Georgia):** Item description spans 5 columns (`B:F`), shifting `Quality`, `# Items`, `Fair Market /Value`, `Value` to `G:J`! Parser must detect shifted rows (e.g., when col `C` is not a quality string and cols `G:J` match `[Quality, Qty, UnitFMV, Total]`).
  3. **Multi-line charity header (`2026` AOGF):** Charity header contains a newline (`American Online Giving Foundation, Inc ("AOGF") - 40 East Main Street Suite 887\nNewark, DE 19711`). Normalize newlines to `, `.
  4. **Embedded EIN in charity header (`2022`):** `3 Friends And Some Vans Inc. (92-0635616)` — extract `92-0635616` into `ein`.
  5. **Case-insensitive quality (`2022`):** `high` / `medium` lowercase → normalize to `High` / `Medium`.
  6. **Sheet value vs `qty * unit_fmv` discrepancy (`2022` 12/17/2022):** e.g., `Bath Mat`, qty `1`, FMV `$8.00`, Value `$56.00`. Parser preserves the sheet's `Value` (or flags discrepancies in the dry-run report) so totals reconcile 100% with the legacy tab.

---

## 2. External Public APIs (Verified)

### ProPublica Nonprofit Explorer API v2 (No API Key)
- **Search:** `GET https://projects.propublica.org/nonprofits/api/v2/search.json?q=<encoded>&state[id]=<ST>`
  - Response JSON: `{ organizations: [{ ein: number, name: string, city: string, state: string, subseccd: number, ntee_code: string }] }`
  - Filter to 501(c)(3): `subseccd === 3`.
  - **Quirk:** `ein` is an integer, so leading zeros are dropped (e.g., `41234567` → must left-pad to 9 digits `041234567` → format `04-1234567`).
- **Detail:** `GET https://projects.propublica.org/nonprofits/api/v2/organizations/<9-digit-ein-no-hyphen>.json`
  - Response JSON: `{ organization: { ein, name, address, city, state, zipcode, subseccd } }`

### BLS Public Data API v1 (No API Key)
- **CPI-U All Urban Consumers (US City Average, All Items):** `POST https://api.bls.gov/publicAPI/v1/timeseries/data/`
  - Body: `{ "seriesid": ["CUUR0000SA0"], "startyear": "<baseYear>", "endyear": "<targetYear>" }`
  - Compute annual average of monthly values (`M01`–`M12`) for each year; ratio = `avg(targetYear) / avg(baseYear)`.
  - Quota: 25 queries/day per IP; cache 30 days in `CacheService` / `ScriptProperties`, with manual `%` override fallback.

### Google OAuth 2.0 Endpoints (Web App Authorization Code Flow)
- **Authorize:** `https://accounts.google.com/o/oauth2/v2/auth` (`response_type=code`, `scope=openid email profile`, `redirect_uri=<APP_URL>`, `state=<nonce>`, `prompt=select_account`)
- **Token exchange:** `POST https://oauth2.googleapis.com/token`
- **Userinfo:** `GET https://openidconnect.googleapis.com/v1/userinfo` (`Authorization: Bearer <access_token>`)

---

## 3. Local Environment Facts
- **OS:** Windows, PowerShell 5.1
- **Node.js:** `v24.18.0`
- **npm:** `11.16.0`
- **Git:** `2.45.1.windows.1` (note: sandbox requires `-c safe.directory=C:/Users/Brian/.gemini/antigravity/scratch/charity-track` when running git commands)
- **GSheets CLI:** `gsheets` connected as `brian.hughesspe@gmail.com`
- **GitHub CLI:** `gh` installed (needs `BypassSandbox: true` for network/auth when creating/pushing repo)

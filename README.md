# CharityTrack

A modern, multi-user Google Apps Script web app bound directly to your **Charitable Donations** Google Sheet.

## Features
- **Strict Multi-User Privacy:** Runs as `Execute as: Me` with Google OAuth 2.0 Sign-In so shared users never need access to the underlying Google Sheet and only see their own charities and donations.
- **Goods & Cash Donations:** Instant fuzzy search + interactive **Category Explorer** over the ~1,894+ item Fair Market Value (`Valuation Guide`) catalog, custom item support, and **Save & Add Another** flow.
- **IRS 501(c)(3) Charity Lookup:** Built-in ProPublica Nonprofit Explorer API v2 search with automatic 9-digit EIN formatting (`XX-XXXXXXX`) and street address lookup (with manual override for local drop-off branches).
- **Annual Tax-Ready PDF Receipt:** Clean printable letter-format summary grouped by charity with Cash + Itemized Goods subtotals, Grand Totals, and IRS $250 acknowledgment reminder.
- **Living Valuation Catalog:**
  - `Effective High` / `Effective Medium` (`=MAX(original, 2025)`)
  - Custom Item Suggestions queue with 1-click Admin Promote + obsolete item Hide/Restore
  - In-app Annual **CPI-U Inflation Refresh** (BLS API v1 + manual % fallback)
  - Local **AI/Web-Grounded Thrift Comp Refresh CLI** (`npm run refresh:valuations`) using `@google/genai` with Google Search grounding and diff approval
- **Automated CI/CD:** GitHub Actions runs Vitest, TypeScript typecheck, builds the single-file Preact UI + Apps Script backend, and updates your pinned deployment via `clasp` on every push to `main`.

---

## One-Time Setup (~5 Minutes)

### 1. Google Cloud Console (Free, $0)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project (e.g., **CharityTrack**). No billing account is required.
2. Open **APIs & Services → OAuth consent screen**:
   - User Type: **External**
   - App name: `CharityTrack`, support email: your email
   - Scopes: add `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
   - Click **Publish App** (free & instant for basic sign-in scopes—no security audit required).
3. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Copy the **Client ID** and **Client Secret** (you'll add the Authorized Redirect URI in Step 2).

### 2. Bound Apps Script Project
1. Open your **Charitable Donations** Google Sheet → **Extensions → Apps Script**.
2. In **Project Settings**:
   - Copy the **Script ID**.
   - Under **Script Properties**, add:
     - `GOOGLE_CLIENT_ID` = `<your OAuth Client ID>`
     - `GOOGLE_CLIENT_SECRET` = `<your OAuth Client Secret>`
     - `ALLOW_SIGNUPS` = `true` (can also be toggled anytime from the in-app Admin Panel)
3. Push the initial build (either locally via `npx @google/clasp push --force` or via GitHub Actions below).
4. In Apps Script, click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
   - Click **Deploy**, authorize the spreadsheet + external request scopes, and copy the **Deployment ID** and the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
5. Paste that `/exec` URL into:
   - Apps Script **Project Settings → Script Properties → `APP_URL`**
   - Google Cloud Console → your OAuth Client → **Authorized redirect URIs** → Save.

### 3. GitHub Actions Auto-Deploy (`clasp`)
1. Run `npx @google/clasp login` once on your machine and sign in with your Google account.
2. Open `~/.clasprc.json` (on Windows: `C:\Users\<You>\.clasprc.json`) and copy its full JSON contents.
3. In your GitHub repo **Settings → Secrets and variables → Actions**, add 3 Repository Secrets:
   - `CLASPRC_JSON`: full contents of `~/.clasprc.json`
   - `APPS_SCRIPT_ID`: your bound Apps Script **Script ID**
   - `APPS_SCRIPT_DEPLOYMENT_ID`: your pinned Web App **Deployment ID** (keeps the `/exec` URL permanent on every deploy)

*(If your `clasp` OAuth token ever expires after 6+ months of inactivity, re-run `npx @google/clasp login` and update the `CLASPRC_JSON` GitHub secret.)*

---

## Local Commands

```bash
npm test                                               # Run Vitest unit suite
npm run typecheck                                      # TypeScript strict check
npm run build                                          # Build dist/index.html + dist/Code.js
npm run merge:fmv -- --dry-run                         # Preview 2025 FMV merge
npm run seed:legacy -- --dry-run                       # Preview 2022–2026 history pre-seed
GEMINI_API_KEY=... npm run refresh:valuations -- --category "Furniture" --limit 25
npm run refresh:valuations -- --apply diffs/ai-refresh-YYYY-MM-DD.json
```

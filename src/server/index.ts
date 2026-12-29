import type {
  CharityInput,
  CpiPreviewItem,
  DonationInput,
  PromoteSuggestionPayload,
  ReceiptFileUploadInput,
} from '../shared/types';
import { buildOAuthLoginUrl, handleOAuthCallback } from './auth';
import { getAppConfig } from './config';
import {
  handleAdminApplyCpiRefresh,
  handleAdminListSuggestions,
  handleAdminPreviewCpiRefresh,
  handleAdminReloadCatalogCache,
  handleAdminResolveSuggestion,
  handleAdminSetSignupsEnabled,
  handleAdminToggleCatalogItemActive,
  handleAppBootstrap,
  handleAuthGetMe,
  handleCatalogGetItems,
  handleCharityArchive,
  handleCharityGetIrsDetail,
  handleCharityLookupIrs,
  handleCharitySave,
  handleDonationDelete,
  handleDonationSave,
  handleDonationSaveBatch,
  handleDonationsGetYear,
  handleReceiptGeneratePdf,
  handleReceiptGetFile,
  handleReceiptUpload,
} from './api';

export function doGet(e?: GoogleAppsScript.Events.DoGet): GoogleAppsScript.HTML.HtmlOutput {
  const params = e?.parameter ?? {};
  const cfg = getAppConfig();

  if (params.error) {
    const errMsg =
      params.error === 'access_denied'
        ? 'Google Sign-In was cancelled.'
        : `Sign-in failed (${params.error}).`;
    return buildAuthCompletionPage(JSON.stringify({ error: errMsg }).replace(/</g, '\\u003c'), '');
  }

  if (params.code && params.state) {
    const result = handleOAuthCallback(params.code, params.state);
    const returnUrl = result.returnUrl || '';

    // If sign-in originated from our custom Cloudflare domain, bounce cleanly back with hash fragment
    if (returnUrl) {
      const hashParam =
        result.ok && result.token
          ? `token=${encodeURIComponent(result.token)}`
          : `error=${encodeURIComponent(result.errorMessage || 'Sign-in failed.')}`;
      const target = `${returnUrl}/#${hashParam}`;
      const safeTarget = JSON.stringify(target).replace(/</g, '\\u003c');
      const redirectHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>CharityTrack Sign-In</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc;color:#0f172a;">
  <div style="text-align:center;background:#fff;padding:32px;border-radius:16px;border:1px solid #e2e8f0;max-width:360px;">
    <p style="margin:0 0 16px;font-weight:600;">Signed in to CharityTrack</p>
    <a href="${target.replace(/"/g, '&quot;')}" target="_top" style="display:inline-block;background:#059669;color:#fff;text-decoration:none;font-weight:600;padding:10px 20px;border-radius:10px;">Continue to CharityTrack →</a>
  </div>
  <script>try { window.top.location.replace(${safeTarget}); } catch (e) {}</script>
</body>
</html>`;
      return HtmlService.createHtmlOutput(redirectHtml)
        .setTitle('CharityTrack Sign-In')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
    }

    const bootstrap =
      result.ok && result.token
        ? { token: result.token, nonce: result.nonce || '' }
        : { error: result.errorMessage || 'Sign-in failed.', nonce: result.nonce || '' };
    const payloadJson = JSON.stringify(bootstrap).replace(/</g, '\\u003c');
    return buildAuthCompletionPage(payloadJson, cfg.appUrl);
  }

  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('CharityTrack')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function buildAuthCompletionPage(
  payloadJson: string,
  _appUrl: string
): GoogleAppsScript.HTML.HtmlOutput {
  const baseHtml = HtmlService.createHtmlOutputFromFile('index').getContent();
  const bootstrapScript = `<script>
(function() {
  var data = ${payloadJson};
  window.__CHARITYTRACK_BOOTSTRAP__ = data;
  if (data.token) {
    try { localStorage.setItem('charitytrack_session_v1', data.token); } catch (e) {}
  }
  if (data.error) {
    try { sessionStorage.setItem('charitytrack_auth_error', data.error); } catch (e) {}
  }
})();
</script>`;

  const mergedHtml = baseHtml.includes('</head>')
    ? baseHtml.replace('</head>', `${bootstrapScript}\n</head>`)
    : `${bootstrapScript}\n${baseHtml}`;

  return HtmlService.createHtmlOutput(mergedHtml)
    .setTitle('CharityTrack')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// JSON-RPC bridge for custom-domain Cloudflare Pages frontend (uses text/plain to avoid CORS preflight)
const RPC_DISPATCH: Record<string, (...args: unknown[]) => unknown> = {
  authGetLoginUrl: (nonce, returnUrl) =>
    authGetLoginUrl(String(nonce || ''), String(returnUrl || '')),
  authExchangeCode: (code, state) =>
    authExchangeCode(String(code || ''), String(state || '')),
  authGetMe: (token) => authGetMe(String(token || '')),
  appBootstrap: (token, knownCatalogHash) =>
    appBootstrap(String(token || ''), String(knownCatalogHash || '')),
  catalogGetItems: (token) => catalogGetItems(String(token || '')),
  donationsGetYear: (token, year) => donationsGetYear(String(token || ''), Number(year)),
  donationSave: (token, input) => donationSave(String(token || ''), input as DonationInput),
  donationSaveBatch: (token, inputs, deleteIds) =>
    donationSaveBatch(
      String(token || ''),
      inputs as DonationInput[],
      Array.isArray(deleteIds) ? (deleteIds as string[]) : []
    ),
  donationDelete: (token, id) => donationDelete(String(token || ''), String(id || '')),
  charitySave: (token, input) => charitySave(String(token || ''), input as CharityInput),
  charityArchive: (token, id, archived) =>
    charityArchive(String(token || ''), String(id || ''), Boolean(archived)),
  charityLookupIrs: (token, q, st) =>
    charityLookupIrs(String(token || ''), String(q || ''), String(st || '')),
  charityGetIrsDetail: (token, ein) => charityGetIrsDetail(String(token || ''), String(ein || '')),
  receiptGeneratePdf: (token, year) => receiptGeneratePdf(String(token || ''), Number(year)),
  receiptUpload: (token, input) =>
    receiptUpload(String(token || ''), input as ReceiptFileUploadInput),
  receiptGetFile: (token, donationId, receiptIndex) =>
    receiptGetFile(
      String(token || ''),
      String(donationId || ''),
      receiptIndex === undefined || receiptIndex === null
        ? 0
        : typeof receiptIndex === 'number'
          ? receiptIndex
          : typeof receiptIndex === 'string' && receiptIndex.trim() !== ''
            ? Number(receiptIndex)
            : Number.NaN
    ),
  adminSetSignupsEnabled: (token, enabled) =>
    adminSetSignupsEnabled(String(token || ''), Boolean(enabled)),
  adminListSuggestions: (token) => adminListSuggestions(String(token || '')),
  adminResolveSuggestion: (token, id, action, payload) =>
    adminResolveSuggestion(
      String(token || ''),
      String(id || ''),
      action as 'promote' | 'dismiss',
      payload as Parameters<typeof adminResolveSuggestion>[3]
    ),
  adminToggleCatalogItemActive: (token, rowIndex, active) =>
    adminToggleCatalogItemActive(String(token || ''), Number(rowIndex), Boolean(active)),
  adminReloadCatalogCache: (token) => adminReloadCatalogCache(String(token || '')),
  adminPreviewCpiRefresh: (token, baseYear, targetYear, excludes, manualPct) =>
    adminPreviewCpiRefresh(
      String(token || ''),
      Number(baseYear),
      Number(targetYear),
      (excludes as string[]) || [],
      manualPct === null || manualPct === undefined ? null : Number(manualPct)
    ),
  adminApplyCpiRefresh: (token, items, targetYear) =>
    adminApplyCpiRefresh(String(token || ''), items as CpiPreviewItem[], Number(targetYear)),
};

export function doPost(
  e?: GoogleAppsScript.Events.DoPost
): GoogleAppsScript.Content.TextOutput {
  try {
    const raw = e?.postData?.contents || '{}';
    const body = JSON.parse(raw) as { fn?: string; args?: unknown[] };
    const fnName = String(body.fn || '');
    const handler = RPC_DISPATCH[fnName];
    if (!handler) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: `Unknown RPC method: ${fnName}` })
      ).setMimeType(ContentService.MimeType.JSON);
    }
    const args = Array.isArray(body.args) ? body.args : [];
    const result = handler(...args);
    return ContentService.createTextOutput(
      JSON.stringify({ ok: true, result })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'Server error');
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: msg })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

export function authGetLoginUrl(clientNonce?: string, returnUrl?: string) {
  return buildOAuthLoginUrl(clientNonce || '', {}, returnUrl || '');
}

export function authExchangeCode(code: string, state: string) {
  return handleOAuthCallback(code, state);
}

export function authGetMe(token: string) {
  return handleAuthGetMe(token);
}

export function appBootstrap(token: string, knownCatalogHash?: string) {
  return handleAppBootstrap(token, knownCatalogHash || '');
}

export function catalogGetItems(token: string) {
  return handleCatalogGetItems(token);
}

export function donationsGetYear(token: string, taxYear: number) {
  return handleDonationsGetYear(token, taxYear);
}

export function donationSave(token: string, input: DonationInput) {
  return handleDonationSave(token, input);
}

export function donationSaveBatch(
  token: string,
  inputs: DonationInput[],
  deleteIds?: string[]
) {
  return handleDonationSaveBatch(token, inputs, deleteIds ?? []);
}

export function donationDelete(token: string, donationId: string) {
  return handleDonationDelete(token, donationId);
}

export function charitySave(token: string, input: CharityInput) {
  return handleCharitySave(token, input);
}

export function charityArchive(token: string, charityId: string, archived: boolean) {
  return handleCharityArchive(token, charityId, archived);
}

export function charityLookupIrs(token: string, query: string, state?: string) {
  return handleCharityLookupIrs(token, query, state);
}

export function charityGetIrsDetail(token: string, ein: string) {
  return handleCharityGetIrsDetail(token, ein);
}

export function receiptGeneratePdf(token: string, taxYear: number) {
  return handleReceiptGeneratePdf(token, taxYear);
}

export function receiptUpload(token: string, input: ReceiptFileUploadInput) {
  return handleReceiptUpload(token, input);
}

export function receiptGetFile(token: string, donationId: string, receiptIndex = 0) {
  return handleReceiptGetFile(token, donationId, receiptIndex);
}

export function adminSetSignupsEnabled(token: string, enabled: boolean) {
  return handleAdminSetSignupsEnabled(token, enabled);
}

export function adminListSuggestions(token: string) {
  return handleAdminListSuggestions(token);
}

export function adminResolveSuggestion(
  token: string,
  suggestionId: string,
  action: 'promote' | 'dismiss',
  payload?: PromoteSuggestionPayload | null
) {
  return handleAdminResolveSuggestion(token, suggestionId, action, payload ?? undefined);
}

export function adminToggleCatalogItemActive(token: string, rowIndex: number, active: boolean) {
  return handleAdminToggleCatalogItemActive(token, rowIndex, active);
}

export function adminReloadCatalogCache(token: string) {
  return handleAdminReloadCatalogCache(token);
}

export function adminPreviewCpiRefresh(
  token: string,
  baseYear: number,
  targetYear: number,
  excludeCategories?: string[],
  manualPct?: number | null
) {
  return handleAdminPreviewCpiRefresh(token, baseYear, targetYear, excludeCategories, manualPct);
}

export function adminApplyCpiRefresh(token: string, items: CpiPreviewItem[], targetYear: number) {
  return handleAdminApplyCpiRefresh(token, items, targetYear);
}

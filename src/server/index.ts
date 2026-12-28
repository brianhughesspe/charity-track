import type {
  CharityInput,
  CpiPreviewItem,
  DonationInput,
  ReceiptFileUploadInput,
} from '../shared/types';
import { buildOAuthLoginUrl, handleOAuthCallback } from './auth';
import { getAppConfig } from './config';
import {
  handleAdminApplyCpiRefresh,
  handleAdminListSuggestions,
  handleAdminPreviewCpiRefresh,
  handleAdminResolveSuggestion,
  handleAdminSetSignupsEnabled,
  handleAdminToggleCatalogItemActive,
  handleAuthGetMe,
  handleCatalogGetItems,
  handleCharityArchive,
  handleCharityGetIrsDetail,
  handleCharityLookupIrs,
  handleCharitySave,
  handleDonationDelete,
  handleDonationSave,
  handleDonationsGetYear,
  handleReceiptGeneratePdf,
  handleReceiptGetFile,
  handleReceiptUpload,
} from './api';

export function doGet(e?: GoogleAppsScript.Events.DoGet): GoogleAppsScript.HTML.HtmlOutput {
  const params = e?.parameter ?? {};
  const cfg = getAppConfig();

  if (params.error) {
    const errPayload = JSON.stringify({
      error: params.error === 'access_denied' ? 'Google Sign-In was cancelled.' : `Sign-in failed (${params.error}).`,
    }).replace(/</g, '\\u003c');
    return buildAuthCompletionPage(errPayload, cfg.appUrl);
  }

  if (params.code && params.state) {
    const result = handleOAuthCallback(params.code, params.state);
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
  // Boot index.html directly in the same tab with the verified session token injected
  // into window.__CHARITYTRACK_BOOTSTRAP__ and persisted to localStorage (no popup).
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

export function authGetLoginUrl(clientNonce?: string) {
  return buildOAuthLoginUrl(clientNonce || '');
}

export function authGetMe(token: string) {
  return handleAuthGetMe(token);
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

export function receiptGetFile(token: string, donationId: string) {
  return handleReceiptGetFile(token, donationId);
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
  payload?: {
    category?: string;
    sub1?: string;
    itemName?: string;
    highValue?: number;
    mediumValue?: number;
  } | null
) {
  return handleAdminResolveSuggestion(token, suggestionId, action, payload ?? undefined);
}

export function adminToggleCatalogItemActive(token: string, rowIndex: number, active: boolean) {
  return handleAdminToggleCatalogItemActive(token, rowIndex, active);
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

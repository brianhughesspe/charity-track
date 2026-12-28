import type { CharityInput, CpiPreviewItem, DonationInput } from '../shared/types';
import { buildOAuthLoginUrl, handleOAuthCallback } from './auth';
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
} from './api';

export function doGet(e?: GoogleAppsScript.Events.DoGet): GoogleAppsScript.HTML.HtmlOutput {
  const params = e?.parameter ?? {};
  let bootstrap: { token?: string; error?: string } = {};

  if (params.code && params.state) {
    const result = handleOAuthCallback(params.code, params.state);
    if (result.ok && result.token) {
      bootstrap = { token: result.token };
    } else {
      bootstrap = { error: result.errorMessage || 'Sign-in failed.' };
    }

    // Return lightweight completion page that posts back to opener popup,
    // or reloads into the app if opened via top-level redirect.
    const payloadJson = JSON.stringify(bootstrap).replace(/</g, '\\u003c');
    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>CharityTrack Sign-In</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;color:#334155;">
  <p>Completing sign-in...</p>
  <script>
    (function() {
      var data = ${payloadJson};
      if (window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage({ type: 'CHARITYTRACK_AUTH', payload: data }, '*');
          window.close();
          return;
        } catch (e) {}
      }
      if (data.token) {
        try { localStorage.setItem('charitytrack_session_v1', data.token); } catch (e) {}
      }
      if (data.error) {
        try { sessionStorage.setItem('charitytrack_auth_error', data.error); } catch (e) {}
      }
      window.location.replace(window.location.origin + window.location.pathname);
    })();
  </script>
</body>
</html>`;
    return HtmlService.createHtmlOutput(html)
      .setTitle('CharityTrack Sign-In')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }

  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('CharityTrack')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

export function authGetLoginUrl() {
  return buildOAuthLoginUrl();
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
  }
) {
  return handleAdminResolveSuggestion(token, suggestionId, action, payload);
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

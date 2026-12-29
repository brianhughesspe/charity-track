import type {
  AppBootstrapResponse,
  AuthMeResponse,
  CatalogItem,
  CatalogSuggestion,
  CharityInput,
  CharityRecord,
  CpiPreviewItem,
  CpiPreviewResult,
  DonationBatchSaveResult,
  DonationInput,
  DonationRecord,
  IrsCharityDetail,
  IrsLookupResponse,
  PdfReceiptResult,
  PromoteSuggestionPayload,
  ReceiptFileDownloadResult,
  ReceiptFileUploadInput,
  ReceiptFileUploadResult,
  SuggestionStatus,
  YearDonationsResponse,
} from '../shared/types';

export const SESSION_STORAGE_KEY = 'charitytrack_session_v1';
export const AUTH_ERROR_STORAGE_KEY = 'charitytrack_auth_error';

const DEFAULT_GAS_API_URL =
  'https://script.google.com/macros/s/AKfycbxLyTUPD6hotIPjwdni_4dbmk6eaww5HQqcURdYwWsL1ndBf0EJPaL-OyAYZqUGA0jw/exec';

export interface BootstrapPayload {
  token?: string;
  error?: string;
  nonce?: string;
}

declare global {
  interface Window {
    __CHARITYTRACK_BOOTSTRAP__?: BootstrapPayload;
    google?: {
      script?: {
        run?: {
          withSuccessHandler<T>(cb: (res: T) => void): {
            withFailureHandler(err: (e: Error) => void): Record<string, (...args: unknown[]) => void>;
          };
        };
      };
    };
  }
}

export function isGasRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.google?.script?.run);
}

function getGasApiUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GAS_API_URL;
  return (envUrl || DEFAULT_GAS_API_URL).trim();
}

function consumeHashParams(): { token?: string; error?: string } {
  if (typeof window === 'undefined') return {};
  const hash = window.location.hash || '';
  if (!hash || hash.length < 2) return {};
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get('token') || undefined;
  const error = params.get('error') || undefined;
  if (token || error) {
    try {
      window.history.replaceState({}, '', window.location.pathname + window.location.search);
    } catch {
      // ignore
    }
  }
  return { token, error };
}

export function consumeOAuthQueryParams(): { code?: string; state?: string; error?: string } {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search || '');
  const code = params.get('code') || undefined;
  const state = params.get('state') || undefined;
  const error = params.get('error') || undefined;
  if (code || state || error) {
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // ignore
    }
  }
  return { code, state, error };
}

export const initialOAuthQuery = consumeOAuthQueryParams();

const initialHash = consumeHashParams();

export function getStoredToken(): string {
  try {
    if (initialHash.token) {
      localStorage.setItem(SESSION_STORAGE_KEY, initialHash.token);
      return initialHash.token;
    }
    const boot = window.__CHARITYTRACK_BOOTSTRAP__;
    if (boot?.token) {
      localStorage.setItem(SESSION_STORAGE_KEY, boot.token);
      return boot.token;
    }
    return localStorage.getItem(SESSION_STORAGE_KEY) || '';
  } catch {
    return initialHash.token || window.__CHARITYTRACK_BOOTSTRAP__?.token || '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) localStorage.setItem(SESSION_STORAGE_KEY, token);
    else localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function consumeAuthError(): string {
  try {
    if (initialHash.error) return initialHash.error;
    const bootErr = window.__CHARITYTRACK_BOOTSTRAP__?.error || '';
    if (bootErr) return bootErr;
    const err = sessionStorage.getItem(AUTH_ERROR_STORAGE_KEY) || '';
    if (err) sessionStorage.removeItem(AUTH_ERROR_STORAGE_KEY);
    return err;
  } catch {
    return initialHash.error || window.__CHARITYTRACK_BOOTSTRAP__?.error || '';
  }
}

async function runRpc<T>(fnName: string, ...args: unknown[]): Promise<T> {
  if (isGasRuntime()) {
    return new Promise<T>((resolve, reject) => {
      window.google!.script!.run!
        .withSuccessHandler<T>((result) => resolve(result))
        .withFailureHandler((err) => {
          const msg = err instanceof Error ? err.message : String(err || 'Request failed');
          reject(new Error(msg));
        })[fnName](...args);
    });
  }

  // External host (e.g., Cloudflare Pages at charitytrack.hughesplex.uk):
  // Send text/plain so browsers skip CORS OPTIONS preflight against Apps Script doPost.
  const res = await fetch(getGasApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ fn: fnName, args }),
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Server request failed (${res.status}).`);
  }
  const json = (await res.json()) as { ok?: boolean; result?: T; error?: string };
  if (!json.ok) {
    throw new Error(json.error || `Request failed (${fnName}).`);
  }
  return json.result as T;
}

export const api = {
  authGetLoginUrl: (clientNonce: string) => {
    const returnUrl = isGasRuntime() ? '' : window.location.origin;
    return runRpc<{ url: string; state: string }>('authGetLoginUrl', clientNonce, returnUrl);
  },
  authExchangeCode: (code: string, state: string) =>
    runRpc<{ ok: boolean; token?: string; errorMessage?: string }>('authExchangeCode', code, state),
  authGetMe: (token: string) => runRpc<AuthMeResponse>('authGetMe', token),
  appBootstrap: (token: string, knownCatalogHash = '') =>
    runRpc<AppBootstrapResponse>('appBootstrap', token, knownCatalogHash),
  catalogGetItems: (token: string) => runRpc<CatalogItem[]>('catalogGetItems', token),
  donationsGetYear: (token: string, taxYear: number) =>
    runRpc<YearDonationsResponse>('donationsGetYear', token, taxYear),
  donationSave: (token: string, input: DonationInput) =>
    runRpc<DonationRecord>('donationSave', token, input),
  donationSaveBatch: (token: string, inputs: DonationInput[], deleteIds: string[] = []) =>
    runRpc<DonationBatchSaveResult>('donationSaveBatch', token, inputs, deleteIds),
  donationDelete: (token: string, donationId: string) =>
    runRpc<{ deleted: boolean }>('donationDelete', token, donationId),
  charitySave: (token: string, input: CharityInput) =>
    runRpc<CharityRecord>('charitySave', token, input),
  charityArchive: (token: string, charityId: string, archived: boolean) =>
    runRpc<CharityRecord>('charityArchive', token, charityId, archived),
  charityLookupIrs: (token: string, query: string, state?: string) =>
    runRpc<IrsLookupResponse>('charityLookupIrs', token, query, state || ''),
  charityGetIrsDetail: (token: string, ein: string) =>
    runRpc<{ ok: boolean; detail?: IrsCharityDetail; fallbackMessage?: string }>(
      'charityGetIrsDetail',
      token,
      ein
    ),
  receiptGeneratePdf: (token: string, taxYear: number) =>
    runRpc<PdfReceiptResult>('receiptGeneratePdf', token, taxYear),
  receiptUpload: (token: string, input: ReceiptFileUploadInput) =>
    runRpc<ReceiptFileUploadResult>('receiptUpload', token, input),
  receiptGetFile: (token: string, donationId: string, receiptIndex = 0) =>
    runRpc<ReceiptFileDownloadResult>('receiptGetFile', token, donationId, receiptIndex),
  adminSetSignupsEnabled: (token: string, enabled: boolean) =>
    runRpc<{ allowSignups: boolean }>('adminSetSignupsEnabled', token, enabled),
  adminListSuggestions: (token: string) =>
    runRpc<CatalogSuggestion[]>('adminListSuggestions', token),
  adminResolveSuggestion: (
    token: string,
    suggestionId: string,
    action: 'promote' | 'dismiss',
    payload?: PromoteSuggestionPayload
  ) =>
    runRpc<{ status: SuggestionStatus }>(
      'adminResolveSuggestion',
      token,
      suggestionId,
      action,
      payload ?? null
    ),
  adminToggleCatalogItemActive: (token: string, rowIndex: number, active: boolean) =>
    runRpc<{ rowIndex: number; active: boolean }>('adminToggleCatalogItemActive', token, rowIndex, active),
  adminReloadCatalogCache: (token: string) =>
    runRpc<{ catalogHash: string; activeCount: number; totalCount: number }>(
      'adminReloadCatalogCache',
      token
    ),
  adminPreviewCpiRefresh: (
    token: string,
    baseYear: number,
    targetYear: number,
    excludeCategories: string[],
    manualPct?: number | null
  ) =>
    runRpc<CpiPreviewResult>(
      'adminPreviewCpiRefresh',
      token,
      baseYear,
      targetYear,
      excludeCategories,
      manualPct ?? null
    ),
  adminApplyCpiRefresh: (token: string, items: CpiPreviewItem[], targetYear: number) =>
    runRpc<{ updatedCount: number }>('adminApplyCpiRefresh', token, items, targetYear),
};

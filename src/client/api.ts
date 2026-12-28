import type {
  AuthMeResponse,
  CatalogItem,
  CatalogSuggestion,
  CharityInput,
  CharityRecord,
  CpiPreviewItem,
  CpiPreviewResult,
  DonationInput,
  DonationRecord,
  IrsCharityDetail,
  IrsLookupResponse,
  PdfReceiptResult,
  ReceiptFileDownloadResult,
  ReceiptFileUploadInput,
  ReceiptFileUploadResult,
  SuggestionStatus,
  YearDonationsResponse,
} from '../shared/types';

export const SESSION_STORAGE_KEY = 'charitytrack_session_v1';
export const AUTH_ERROR_STORAGE_KEY = 'charitytrack_auth_error';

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

export function getStoredToken(): string {
  try {
    const boot = window.__CHARITYTRACK_BOOTSTRAP__;
    if (boot?.token) {
      localStorage.setItem(SESSION_STORAGE_KEY, boot.token);
      return boot.token;
    }
    return localStorage.getItem(SESSION_STORAGE_KEY) || '';
  } catch {
    return window.__CHARITYTRACK_BOOTSTRAP__?.token || '';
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
    const bootErr = window.__CHARITYTRACK_BOOTSTRAP__?.error || '';
    if (bootErr) return bootErr;
    const err = sessionStorage.getItem(AUTH_ERROR_STORAGE_KEY) || '';
    if (err) sessionStorage.removeItem(AUTH_ERROR_STORAGE_KEY);
    return err;
  } catch {
    return window.__CHARITYTRACK_BOOTSTRAP__?.error || '';
  }
}

function runGas<T>(fnName: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const runner = window.google?.script?.run;
    if (!runner) {
      reject(new Error(`Apps Script runtime unavailable (${fnName}).`));
      return;
    }
    runner
      .withSuccessHandler<T>((result) => resolve(result))
      .withFailureHandler((err) => {
        const msg = err instanceof Error ? err.message : String(err || 'Request failed');
        reject(new Error(msg));
      })[fnName](...args);
  });
}

export const api = {
  authGetLoginUrl: (clientNonce: string) =>
    runGas<{ url: string; state: string }>('authGetLoginUrl', clientNonce),
  authGetMe: (token: string) => runGas<AuthMeResponse>('authGetMe', token),
  catalogGetItems: (token: string) => runGas<CatalogItem[]>('catalogGetItems', token),
  donationsGetYear: (token: string, taxYear: number) =>
    runGas<YearDonationsResponse>('donationsGetYear', token, taxYear),
  donationSave: (token: string, input: DonationInput) =>
    runGas<DonationRecord>('donationSave', token, input),
  donationDelete: (token: string, donationId: string) =>
    runGas<{ deleted: boolean }>('donationDelete', token, donationId),
  charitySave: (token: string, input: CharityInput) =>
    runGas<CharityRecord>('charitySave', token, input),
  charityArchive: (token: string, charityId: string, archived: boolean) =>
    runGas<CharityRecord>('charityArchive', token, charityId, archived),
  charityLookupIrs: (token: string, query: string, state?: string) =>
    runGas<IrsLookupResponse>('charityLookupIrs', token, query, state || ''),
  charityGetIrsDetail: (token: string, ein: string) =>
    runGas<{ ok: boolean; detail?: IrsCharityDetail; fallbackMessage?: string }>(
      'charityGetIrsDetail',
      token,
      ein
    ),
  receiptGeneratePdf: (token: string, taxYear: number) =>
    runGas<PdfReceiptResult>('receiptGeneratePdf', token, taxYear),
  receiptUpload: (token: string, input: ReceiptFileUploadInput) =>
    runGas<ReceiptFileUploadResult>('receiptUpload', token, input),
  receiptGetFile: (token: string, donationId: string) =>
    runGas<ReceiptFileDownloadResult>('receiptGetFile', token, donationId),
  adminSetSignupsEnabled: (token: string, enabled: boolean) =>
    runGas<{ allowSignups: boolean }>('adminSetSignupsEnabled', token, enabled),
  adminListSuggestions: (token: string) =>
    runGas<CatalogSuggestion[]>('adminListSuggestions', token),
  adminResolveSuggestion: (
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
  ) =>
    runGas<{ status: SuggestionStatus }>(
      'adminResolveSuggestion',
      token,
      suggestionId,
      action,
      payload ?? null
    ),
  adminToggleCatalogItemActive: (token: string, rowIndex: number, active: boolean) =>
    runGas<{ rowIndex: number; active: boolean }>('adminToggleCatalogItemActive', token, rowIndex, active),
  adminPreviewCpiRefresh: (
    token: string,
    baseYear: number,
    targetYear: number,
    excludeCategories: string[],
    manualPct?: number | null
  ) =>
    runGas<CpiPreviewResult>(
      'adminPreviewCpiRefresh',
      token,
      baseYear,
      targetYear,
      excludeCategories,
      manualPct ?? null
    ),
  adminApplyCpiRefresh: (token: string, items: CpiPreviewItem[], targetYear: number) =>
    runGas<{ updatedCount: number }>('adminApplyCpiRefresh', token, items, targetYear),
};

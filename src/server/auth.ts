import type { SessionPayload, UserRecord, UserRole, UserStatus } from '../shared/types';
import {
  signSessionToken,
  verifySessionToken,
  type HmacSigner,
} from '../shared/authToken';
import { sanitizeSheetCell } from '../shared/validation';
import { getAppConfig, SESSION_TTL_MS, type AppConfig, type PropertyStore } from './config';
import {
  TAB_NAMES,
  ensureSchema,
  generateUuid,
  getActiveSpreadsheet,
  readTableRows,
  updateTableRow,
  withScriptLock,
  type LockLike,
  type SpreadsheetLike,
} from './sheets';
import type { CacheLike } from './catalog';

export interface HttpResponseLike {
  getResponseCode(): number;
  getContentText(): string;
}

export interface HttpFetcher {
  fetch(url: string, params?: Record<string, unknown>): HttpResponseLike;
}

export interface AuthDeps {
  ss?: SpreadsheetLike;
  props?: PropertyStore;
  cache?: CacheLike;
  hmac?: HmacSigner;
  http?: HttpFetcher;
  getLock?: () => LockLike;
  nowMs?: () => number;
  getServiceUrl?: () => string;
}

const STATE_PREFIX = 'oauth_state_';
const STATE_TTL_SEC = 600; // 10 min
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function gasHmacSha256(data: string, secret: string): Uint8Array {
  const signed = Utilities.computeHmacSha256Signature(data, secret);
  return new Uint8Array(signed.map((b) => (b < 0 ? b + 256 : b)));
}

function defaultCache(): CacheLike {
  return CacheService.getScriptCache();
}

function defaultHttp(): HttpFetcher {
  return {
    fetch: (url, params) =>
      UrlFetchApp.fetch(url, params as GoogleAppsScript.URL_Fetch.URLFetchRequestOptions),
  };
}

function rowToUser(row: unknown[]): UserRecord {
  const parsedTv = Number(row[5]);
  return {
    userId: String(row[0] ?? ''),
    email: String(row[1] ?? '').trim().toLowerCase(),
    displayName: String(row[2] ?? ''),
    role: (String(row[3] ?? 'user') === 'admin' ? 'admin' : 'user') as UserRole,
    status: (String(row[4] ?? 'active') === 'disabled' ? 'disabled' : 'active') as UserStatus,
    tokenVersion: Number.isFinite(parsedTv) && parsedTv >= 0 ? parsedTv : 1,
    createdAt: String(row[6] ?? ''),
    lastLoginAt: String(row[7] ?? ''),
  };
}

function userToRow(u: UserRecord): unknown[] {
  return [
    u.userId,
    u.email,
    sanitizeSheetCell(u.displayName),
    u.role,
    u.status,
    u.tokenVersion,
    u.createdAt,
    u.lastLoginAt,
  ];
}

export function buildOAuthLoginUrl(
  clientNonce = '',
  deps: AuthDeps = {},
  returnUrl = ''
): { url: string; state: string } {
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  if (!cfg.googleClientId || !cfg.googleClientSecret || !cfg.appUrl) {
    throw new Error(
      'INTERNAL_ERROR: OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and APP_URL in Script Properties.'
    );
  }
  const cache = deps.cache ?? defaultCache();
  const state = generateUuid();
  const cleanNonce = String(clientNonce || '').trim().slice(0, 128);
  const normalizedReturn = String(returnUrl || '').trim().replace(/\/+$/, '');
  // Only allow redirect back to configured FRONTEND_URL (prevents open redirect)
  const safeReturnUrl =
    normalizedReturn && cfg.frontendUrl && normalizedReturn === cfg.frontendUrl
      ? normalizedReturn
      : '';
  const redirectUri = safeReturnUrl || cfg.appUrl;
  cache.put(
    `${STATE_PREFIX}${state}`,
    JSON.stringify({ nonce: cleanNonce, returnUrl: safeReturnUrl, redirectUri }),
    STATE_TTL_SEC
  );

  const params = [
    `client_id=${encodeURIComponent(cfg.googleClientId)}`,
    `redirect_uri=${encodeURIComponent(redirectUri)}`,
    `response_type=code`,
    `scope=${encodeURIComponent('openid email profile')}`,
    `state=${encodeURIComponent(state)}`,
    `prompt=select_account`,
  ].join('&');

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    state,
  };
}

export interface OAuthCallbackResult {
  ok: boolean;
  token?: string;
  nonce?: string;
  returnUrl?: string;
  user?: UserRecord;
  errorCode?: 'UNAUTHORIZED' | 'SIGNUPS_PAUSED' | 'FORBIDDEN';
  errorMessage?: string;
}

export function handleOAuthCallback(
  code: string,
  state: string,
  deps: AuthDeps = {}
): OAuthCallbackResult {
  if (!state || !UUID_RE.test(state)) {
    return {
      ok: false,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Sign-in link expired or invalid. Please try signing in again.',
    };
  }

  const cache = deps.cache ?? defaultCache();
  const stateKey = `${STATE_PREFIX}${state}`;
  let storedNonce = '';
  let storedReturnUrl = '';
  let storedRedirectUri = '';
  const stateValid = withScriptLock(
    () => {
      const raw = cache.get(stateKey);
      if (!raw) return false;
      cache.remove(stateKey); // Single-use CSRF nonce
      try {
        const parsed = JSON.parse(raw) as {
          nonce?: string;
          returnUrl?: string;
          redirectUri?: string;
        };
        storedNonce = String(parsed.nonce || '');
        storedReturnUrl = String(parsed.returnUrl || '');
        storedRedirectUri = String(parsed.redirectUri || '');
      } catch {
        storedNonce = '';
        storedReturnUrl = '';
        storedRedirectUri = '';
      }
      return true;
    },
    10000,
    deps.getLock
  );

  if (!stateValid) {
    return {
      ok: false,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Sign-in link expired or invalid. Please try signing in again.',
    };
  }

  const cfg: AppConfig = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  const http = deps.http ?? defaultHttp();

  let accessToken = '';
  try {
    const tokenRes = http.fetch('https://oauth2.googleapis.com/token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        code,
        client_id: cfg.googleClientId,
        client_secret: cfg.googleClientSecret,
        redirect_uri: storedRedirectUri || cfg.appUrl,
        grant_type: 'authorization_code',
      },
    });
    if (tokenRes.getResponseCode() !== 200) {
      return {
        ok: false,
        nonce: storedNonce,
        errorCode: 'UNAUTHORIZED',
        errorMessage: 'Google sign-in token exchange failed. Please try again.',
      };
    }
    const tokenJson = JSON.parse(tokenRes.getContentText()) as { access_token?: string };
    accessToken = tokenJson.access_token || '';
  } catch {
    return {
      ok: false,
      nonce: storedNonce,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Unable to reach Google sign-in service. Please try again.',
    };
  }

  if (!accessToken) {
    return {
      ok: false,
      nonce: storedNonce,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Missing access token from Google.',
    };
  }

  let profile: { email?: string; email_verified?: boolean; name?: string } = {};
  try {
    const userRes = http.fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      method: 'get',
      muteHttpExceptions: true,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (userRes.getResponseCode() !== 200) {
      return {
        ok: false,
        nonce: storedNonce,
        errorCode: 'UNAUTHORIZED',
        errorMessage: 'Unable to fetch Google profile.',
      };
    }
    profile = JSON.parse(userRes.getContentText()) as typeof profile;
  } catch {
    return {
      ok: false,
      nonce: storedNonce,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Unable to read Google profile.',
    };
  }

  const email = (profile.email || '').trim().toLowerCase();
  if (!email || profile.email_verified !== true) {
    return {
      ok: false,
      nonce: storedNonce,
      errorCode: 'UNAUTHORIZED',
      errorMessage: 'Google account email is not verified.',
    };
  }

  const ss = deps.ss ?? getActiveSpreadsheet();
  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const safeName = sanitizeSheetCell((profile.name || '').trim() || email.split('@')[0]);

  const userResult = withScriptLock(
    () => {
      ensureSchema(ss, cfg.adminEmail, nowIso);
      const usersSheet = ss.getSheetByName(TAB_NAMES.USERS)!;
      const rows = readTableRows(usersSheet);

      for (let i = 0; i < rows.length; i++) {
        const existing = rowToUser(rows[i]);
        if (existing.email === email) {
          if (existing.status !== 'active') {
            return {
              ok: false as const,
              errorCode: 'FORBIDDEN' as const,
              errorMessage: 'Your account has been disabled by the administrator.',
            };
          }
          const updated: UserRecord = {
            ...existing,
            displayName: safeName || existing.displayName || email,
            lastLoginAt: nowIso,
          };
          updateTableRow(usersSheet, i + 2, userToRow(updated));
          return { ok: true as const, user: updated };
        }
      }

      if (!cfg.allowSignups) {
        return {
          ok: false as const,
          errorCode: 'SIGNUPS_PAUSED' as const,
          errorMessage: 'New sign-ups are currently paused by the administrator.',
        };
      }

      const newUser: UserRecord = {
        userId: generateUuid(),
        email,
        displayName: safeName,
        role: email === cfg.adminEmail ? 'admin' : 'user',
        status: 'active',
        tokenVersion: 1,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };
      usersSheet.appendRow(userToRow(newUser));
      return { ok: true as const, user: newUser };
    },
    10000,
    deps.getLock
  );

  if (!userResult.ok) {
    return { ...userResult, nonce: storedNonce, returnUrl: storedReturnUrl };
  }

  const payload: SessionPayload = {
    uid: userResult.user.userId,
    email: userResult.user.email,
    name: userResult.user.displayName,
    role: userResult.user.role,
    tv: userResult.user.tokenVersion,
    exp: nowMs + SESSION_TTL_MS,
  };
  const token = signSessionToken(payload, cfg.sessionSecret, deps.hmac ?? gasHmacSha256);
  return { ok: true, token, nonce: storedNonce, returnUrl: storedReturnUrl, user: userResult.user };
}

export function requireSession(token: string, deps: AuthDeps = {}): UserRecord {
  if (!token || typeof token !== 'string') {
    throw new Error('UNAUTHORIZED: Missing session token.');
  }
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  const nowMs = (deps.nowMs ?? Date.now)();
  const verified = verifySessionToken(
    token,
    cfg.sessionSecret,
    nowMs,
    deps.hmac ?? gasHmacSha256
  );
  if (!verified.ok) {
    throw new Error(`UNAUTHORIZED: Invalid session (${verified.reason}).`);
  }

  const ss = deps.ss ?? getActiveSpreadsheet();
  const usersSheet = ss.getSheetByName(TAB_NAMES.USERS);
  if (!usersSheet) {
    throw new Error('UNAUTHORIZED: User store not initialized.');
  }
  const rows = readTableRows(usersSheet);
  for (const row of rows) {
    const user = rowToUser(row);
    if (user.userId === verified.payload.uid) {
      if (user.status !== 'active') {
        throw new Error('UNAUTHORIZED: Account disabled.');
      }
      if (user.tokenVersion !== verified.payload.tv) {
        throw new Error('UNAUTHORIZED: Session revoked.');
      }
      return user;
    }
  }
  throw new Error('UNAUTHORIZED: User not found.');
}

export function requireAdmin(token: string, deps: AuthDeps = {}): UserRecord {
  const user = requireSession(token, deps);
  if (user.role !== 'admin') {
    throw new Error('FORBIDDEN: Admin access required.');
  }
  return user;
}

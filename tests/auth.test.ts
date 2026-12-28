import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import {
  buildOAuthLoginUrl,
  handleOAuthCallback,
  requireAdmin,
  requireSession,
  type AuthDeps,
} from '../src/server/auth';
import { setAllowSignups, type PropertyStore } from '../src/server/config';
import { ensureSchema, TAB_NAMES } from '../src/server/sheets';
import type { CacheLike } from '../src/server/catalog';
import { FakeSpreadsheet } from './sheets.test';

class FakeProps implements PropertyStore {
  map = new Map<string, string>();
  getProperty(k: string) {
    return this.map.get(k) ?? null;
  }
  setProperty(k: string, v: string) {
    this.map.set(k, v);
  }
}

class FakeCache implements CacheLike {
  map = new Map<string, string>();
  get(k: string) {
    return this.map.get(k) ?? null;
  }
  put(k: string, v: string) {
    this.map.set(k, v);
  }
  remove(k: string) {
    this.map.delete(k);
  }
}

const nodeHmac = (data: string, secret: string) =>
  new Uint8Array(crypto.createHmac('sha256', secret).update(data).digest());

const fakeLock = () => ({
  waitLock: () => {},
  releaseLock: () => {},
});

function makeDeps(profile: { email: string; name: string; email_verified?: boolean }) {
  const ss = new FakeSpreadsheet();
  const props = new FakeProps();
  props.setProperty('GOOGLE_CLIENT_ID', 'test-client-id');
  props.setProperty('GOOGLE_CLIENT_SECRET', 'test-client-secret');
  props.setProperty('SESSION_SECRET', 'super-secret-key-32-chars-minimum');
  props.setProperty('APP_URL', 'https://script.google.com/macros/s/AKfycbTest/exec');
  const cache = new FakeCache();

  const deps: AuthDeps = {
    ss,
    props,
    cache,
    hmac: nodeHmac,
    getLock: fakeLock,
    nowMs: () => Date.parse('2026-12-28T16:00:00Z'),
    http: {
      fetch: (url: string) => {
        if (url.includes('oauth2.googleapis.com/token')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ access_token: 'mock-access' }),
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              email: profile.email,
              name: profile.name,
              email_verified: profile.email_verified ?? true,
            }),
        };
      },
    },
  };
  return { deps, ss, props, cache };
}

describe('OAuth auth & session enforcement', () => {
  it('completes OAuth callback, creates new user when ALLOW_SIGNUPS=true, and validates session', () => {
    const { deps } = makeDeps({ email: 'alice@example.com', name: 'Alice' });
    const { state } = buildOAuthLoginUrl('nonce-1', deps);

    const res = handleOAuthCallback('auth-code', state, deps);
    expect(res.ok).toBe(true);
    expect(res.token).toBeTruthy();
    expect(res.user?.email).toBe('alice@example.com');
    expect(res.user?.role).toBe('user');

    // Reusing the same state must fail (single-use CSRF nonce)
    const replay = handleOAuthCallback('auth-code', state, deps);
    expect(replay.ok).toBe(false);
    expect(replay.errorCode).toBe('UNAUTHORIZED');

    // Valid token resolves session, but fails requireAdmin
    const user = requireSession(res.token!, deps);
    expect(user.email).toBe('alice@example.com');
    expect(() => requireAdmin(res.token!, deps)).toThrow(/FORBIDDEN/);
  });

  it('blocks new signups when ALLOW_SIGNUPS=false while allowing existing admin', () => {
    const { deps, props, ss } = makeDeps({ email: 'newuser@example.com', name: 'New' });
    ensureSchema(ss);
    setAllowSignups(false, props);

    const { state } = buildOAuthLoginUrl('nonce-1', deps);
    const blocked = handleOAuthCallback('code', state, deps);
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('SIGNUPS_PAUSED');

    // Existing admin still signs in
    const adminDeps: AuthDeps = {
      ...deps,
      http: {
        fetch: (url: string) =>
          url.includes('token')
            ? { getResponseCode: () => 200, getContentText: () => '{"access_token":"ok"}' }
            : {
                getResponseCode: () => 200,
                getContentText: () =>
                  '{"email":"brian.hughesspe@gmail.com","name":"Brian","email_verified":true}',
              },
      },
    };
    const { state: s2 } = buildOAuthLoginUrl('nonce-admin', adminDeps);
    const adminRes = handleOAuthCallback('code2', s2, adminDeps);
    expect(adminRes.ok).toBe(true);
    expect(requireAdmin(adminRes.token!, adminDeps).role).toBe('admin');
  });

  it('rejects valid-signature tokens when user is disabled or token_version is bumped', () => {
    const { deps, ss } = makeDeps({ email: 'bob@example.com', name: 'Bob' });
    const { state } = buildOAuthLoginUrl('nonce-1', deps);
    const res = handleOAuthCallback('code', state, deps);
    expect(res.ok).toBe(true);

    // Bump token_version in sheet
    const usersSheet = ss.getSheetByName(TAB_NAMES.USERS)!;
    const bobRowIdx = usersSheet.rows.findIndex((r) => r[1] === 'bob@example.com');
    usersSheet.rows[bobRowIdx][5] = 2;
    expect(() => requireSession(res.token!, deps)).toThrow(/revoked/);

    // Restore token_version, set status = disabled
    usersSheet.rows[bobRowIdx][5] = 1;
    usersSheet.rows[bobRowIdx][4] = 'disabled';
    expect(() => requireSession(res.token!, deps)).toThrow(/disabled/);
  });
});

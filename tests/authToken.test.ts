import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import type { SessionPayload } from '../src/shared/types';
import {
  signSessionToken,
  verifySessionToken,
  type HmacSigner,
} from '../src/shared/authToken';

const nodeHmacSha256: HmacSigner = (data: string, secret: string) => {
  return new Uint8Array(createHmac('sha256', secret).update(data).digest());
};

const SECRET = 'super-secret-session-key-32-chars!!';

function makePayload(overrides: Partial<SessionPayload> = {}): SessionPayload {
  return {
    uid: 'user-123',
    email: 'brian@example.com',
    name: 'Brian Hughes',
    role: 'admin',
    tv: 1,
    exp: 1_800_000_000_000,
    ...overrides,
  };
}

describe('authToken', () => {
  it('signs and verifies a valid session token round-trip (including unicode name)', () => {
    const payload = makePayload({ name: 'José Álvarez — Charity ✨' });
    const token = signSessionToken(payload, SECRET, nodeHmacSha256);

    expect(token.split('.')).toHaveLength(2);
    expect(token).not.toContain('+');
    expect(token).not.toContain('/');
    expect(token).not.toContain('=');

    const result = verifySessionToken(token, SECRET, 1_700_000_000_000, nodeHmacSha256);
    expect(result).toEqual({ ok: true, payload });
  });

  it('rejects a token with a tampered payload as bad_sig', () => {
    const payload = makePayload({ role: 'user' });
    const token = signSessionToken(payload, SECRET, nodeHmacSha256);
    const [, sig] = token.split('.');

    // Forge payload with role: 'admin'
    const forgedToken = signSessionToken({ ...payload, role: 'admin' }, 'wrong-secret', nodeHmacSha256);
    const [forgedPayload] = forgedToken.split('.');

    const tampered = `${forgedPayload}.${sig}`;
    const result = verifySessionToken(tampered, SECRET, 1_700_000_000_000, nodeHmacSha256);
    expect(result).toEqual({ ok: false, reason: 'bad_sig' });
  });

  it('rejects a token signed with a different secret or tampered signature as bad_sig', () => {
    const payload = makePayload();
    const token = signSessionToken(payload, SECRET, nodeHmacSha256);
    const [encodedPayload, sig] = token.split('.');

    const wrongSecretRes = verifySessionToken(token, 'different-secret', 1_700_000_000_000, nodeHmacSha256);
    expect(wrongSecretRes).toEqual({ ok: false, reason: 'bad_sig' });

    const flippedChar = sig[0] === 'A' ? 'B' : 'A';
    const tamperedSigToken = `${encodedPayload}.${flippedChar}${sig.slice(1)}`;
    const tamperedSigRes = verifySessionToken(tamperedSigToken, SECRET, 1_700_000_000_000, nodeHmacSha256);
    expect(tamperedSigRes).toEqual({ ok: false, reason: 'bad_sig' });

    // Truncated signature (length mismatch)
    const shortSigToken = `${encodedPayload}.${sig.slice(0, 10)}`;
    expect(verifySessionToken(shortSigToken, SECRET, 1_700_000_000_000, nodeHmacSha256)).toEqual({
      ok: false,
      reason: 'bad_sig',
    });
  });

  it('rejects an expired token (exp <= nowMs) as expired', () => {
    const payload = makePayload({ exp: 1_700_000_000_000 });
    const token = signSessionToken(payload, SECRET, nodeHmacSha256);

    // Equal to nowMs is expired
    expect(verifySessionToken(token, SECRET, 1_700_000_000_000, nodeHmacSha256)).toEqual({
      ok: false,
      reason: 'expired',
    });

    // Greater than exp is expired
    expect(verifySessionToken(token, SECRET, 1_700_000_000_001, nodeHmacSha256)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('rejects malformed tokens as malformed', () => {
    const cases = [
      '',
      'not-a-token',
      'a.b.c',
      '.abc',
      'abc.',
      '!!!.@@@',
    ];

    for (const bad of cases) {
      expect(verifySessionToken(bad, SECRET, 1_700_000_000_000, nodeHmacSha256)).toEqual({
        ok: false,
        reason: 'malformed',
      });
    }

    // Valid signature over invalid JSON
    const badPayloadBytes = new TextEncoder().encode('{not-json');
    const badB64 = Buffer.from(badPayloadBytes).toString('base64url');
    const sig = Buffer.from(nodeHmacSha256(badB64, SECRET)).toString('base64url');
    expect(verifySessionToken(`${badB64}.${sig}`, SECRET, 1_700_000_000_000, nodeHmacSha256)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });
});

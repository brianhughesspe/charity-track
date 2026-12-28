import type { SessionPayload } from './types';

export type HmacSigner = (data: string, secret: string) => Uint8Array;

const B64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

function utf8ToBytes(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
        i++;
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function bytesToUtf8(bytes: Uint8Array): string | null {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i >= bytes.length) return null;
      const b1 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) {
        return null;
      }
      const cp =
        ((b0 & 0x07) << 18) |
        ((b1 & 0x3f) << 12) |
        ((b2 & 0x3f) << 6) |
        (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return null;
      const offset = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    } else {
      return null;
    }
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (hasB1) {
      out += B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (hasB2) {
      out += B64_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

function base64UrlToBytes(str: string): Uint8Array | null {
  if (!str || str.length % 4 === 1) return null;
  const outLen = Math.floor((str.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < str.length; i += 4) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = i + 2 < str.length ? str.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < str.length ? str.charCodeAt(i + 3) : -1;

    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    if (v0 < 0 || v1 < 0) return null;

    out[outIdx++] = (v0 << 2) | (v1 >> 4);

    if (c2 !== -1) {
      const v2 = B64_LOOKUP[c2];
      if (v2 < 0) return null;
      out[outIdx++] = ((v1 & 0x0f) << 4) | (v2 >> 2);

      if (c3 !== -1) {
        const v3 = B64_LOOKUP[c3];
        if (v3 < 0) return null;
        out[outIdx++] = ((v2 & 0x03) << 6) | v3;
      }
    }
  }

  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function isValidSessionPayload(obj: unknown): obj is SessionPayload {
  if (!obj || typeof obj !== 'object') return false;
  const rec = obj as Record<string, unknown>;
  return (
    typeof rec.uid === 'string' &&
    rec.uid.length > 0 &&
    typeof rec.email === 'string' &&
    typeof rec.name === 'string' &&
    (rec.role === 'admin' || rec.role === 'user') &&
    typeof rec.tv === 'number' &&
    Number.isFinite(rec.tv) &&
    typeof rec.exp === 'number' &&
    Number.isFinite(rec.exp)
  );
}

export function signSessionToken(
  payload: SessionPayload,
  secret: string,
  hmac: HmacSigner,
): string {
  const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  const sig = hmac(encodedPayload, secret);
  return `${encodedPayload}.${bytesToBase64Url(sig)}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowMs: number,
  hmac: HmacSigner,
):
  | { ok: true; payload: SessionPayload }
  | { ok: false; reason: 'malformed' | 'bad_sig' | 'expired' } {
  if (typeof token !== 'string' || !token) {
    return { ok: false, reason: 'malformed' };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, reason: 'malformed' };
  }

  const [encodedPayload, encodedSig] = parts;
  const payloadBytes = base64UrlToBytes(encodedPayload);
  const sigBytes = base64UrlToBytes(encodedSig);
  if (!payloadBytes || !sigBytes) {
    return { ok: false, reason: 'malformed' };
  }

  const expectedSig = hmac(encodedPayload, secret);
  if (!constantTimeEqual(sigBytes, expectedSig)) {
    return { ok: false, reason: 'bad_sig' };
  }

  const jsonStr = bytesToUtf8(payloadBytes);
  if (jsonStr === null) {
    return { ok: false, reason: 'malformed' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (!isValidSessionPayload(parsed)) {
    return { ok: false, reason: 'malformed' };
  }

  if (parsed.exp <= nowMs) {
    return { ok: false, reason: 'expired' };
  }

  return { ok: true, payload: parsed };
}

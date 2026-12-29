export interface ParsedReceiptRef {
  kind: 'none' | 'drive' | 'url' | 'text';
  raw: string;
  fileId?: string;
  label: string;
}

export const DRIVE_RECEIPT_PREFIX = 'drive:';
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_RECEIPTS_PER_DONATION = 10;
export const ALLOWED_RECEIPT_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export function formatDriveReceiptRef(fileId: string, filename: string): string {
  const cleanName = String(filename || 'receipt')
    .replace(/[\r\n|]+/g, '_')
    .trim()
    .slice(0, 140);
  return `${DRIVE_RECEIPT_PREFIX}${fileId.trim()}|${cleanName || 'receipt'}`;
}

function parseSingleReceiptRef(trimmed: string): ParsedReceiptRef {
  if (!trimmed) {
    return { kind: 'none', raw: '', label: '' };
  }
  if (trimmed.startsWith(DRIVE_RECEIPT_PREFIX)) {
    const rest = trimmed.slice(DRIVE_RECEIPT_PREFIX.length);
    const sepIdx = rest.indexOf('|');
    const fileId = (sepIdx >= 0 ? rest.slice(0, sepIdx) : rest).trim();
    const label = (sepIdx >= 0 ? rest.slice(sepIdx + 1) : 'Receipt').trim() || 'Receipt';
    if (fileId) {
      return { kind: 'drive', raw: trimmed, fileId, label };
    }
  }
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return { kind: 'url', raw: trimmed, label: 'Receipt Link' };
  }
  return { kind: 'text', raw: trimmed, label: trimmed };
}

export function parseReceiptRefs(raw: string | undefined | null): ParsedReceiptRef[] {
  const str = String(raw || '');
  if (!str.trim()) return [];
  const lines = str.split(/\r\n|\r|\n/);
  const seen = new Set<string>();
  const out: ParsedReceiptRef[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    const parsed = parseSingleReceiptRef(trimmed);
    if (parsed.kind !== 'none') out.push(parsed);
  }
  return out;
}

export function formatReceiptRefs(refs: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of refs) {
    const parts = String(r || '').split(/\r\n|\r|\n/);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      if (out.length >= MAX_RECEIPTS_PER_DONATION) {
        return out.join('\n');
      }
    }
  }
  return out.join('\n');
}

export function parseReceiptRef(raw: string | undefined | null): ParsedReceiptRef {
  const refs = parseReceiptRefs(raw);
  return refs[0] ?? { kind: 'none', raw: '', label: '' };
}

export function extractDriveFileIdFromUrl(url: string): string | null {
  const trimmed = String(url || '').trim();
  // Pure anchored regex (Google Apps Script V8 has no global WHATWG URL constructor)
  const m1 = /^https?:\/\/(?:www\.)?drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)(?:[/?#]|$)/i.exec(
    trimmed
  );
  if (m1) return m1[1];

  const m2 = /^https?:\/\/(?:www\.)?drive\.google\.com\/(?:open|uc)\?([^#]+)/i.exec(trimmed);
  if (m2) {
    const parts = m2[1].split('&');
    for (const part of parts) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const k = part.slice(0, eq);
      const v = part.slice(eq + 1);
      if (k === 'id' && /^[a-zA-Z0-9_-]+$/.test(v)) return v;
    }
  }
  return null;
}

export function toDriveEmbedUrl(url: string): string | null {
  const id = extractDriveFileIdFromUrl(url);
  return id ? `https://drive.google.com/file/d/${id}/preview` : null;
}

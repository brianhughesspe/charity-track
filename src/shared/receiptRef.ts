export interface ParsedReceiptRef {
  kind: 'none' | 'drive' | 'url' | 'text';
  raw: string;
  fileId?: string;
  label: string;
}

export const DRIVE_RECEIPT_PREFIX = 'drive:';
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB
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

export function parseReceiptRef(raw: string | undefined | null): ParsedReceiptRef {
  const trimmed = String(raw || '').trim();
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

export function extractDriveFileIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'www.drive.google.com') return null;

    const m1 = /^\/file\/d\/([a-zA-Z0-9_-]+)/.exec(parsed.pathname);
    if (m1) return m1[1];

    if (parsed.pathname === '/open' || parsed.pathname === '/uc') {
      const id = parsed.searchParams.get('id');
      if (id && /^[a-zA-Z0-9_-]+$/.test(id)) return id;
    }
    return null;
  } catch {
    return null;
  }
}

export function toDriveEmbedUrl(url: string): string | null {
  const id = extractDriveFileIdFromUrl(url);
  return id ? `https://drive.google.com/file/d/${id}/preview` : null;
}

/**
 * Pure currency input formatting helpers used by CurrencyInput across all dollar fields.
 * Keeps typing smooth (digits + single decimal, max 2 decimal places) and formats .00 on blur.
 */

export function sanitizeCurrencyDraft(raw: string): string {
  const cleaned = String(raw ?? '').replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx === -1) return cleaned;
  const intPart = cleaned.slice(0, dotIdx);
  const decPart = cleaned.slice(dotIdx + 1).replace(/\./g, '').slice(0, 2);
  return `${intPart}.${decPart}`;
}

export function parseCurrencyDraft(raw: string): number | null {
  const clean = sanitizeCurrencyDraft(raw).trim();
  if (!clean || clean === '.') return null;
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export function formatCurrencyDraftOnBlur(raw: string): string {
  const num = parseCurrencyDraft(raw);
  if (num === null) return '';
  return num.toFixed(2);
}

export function formatCurrencyValue(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  return n.toFixed(2);
}

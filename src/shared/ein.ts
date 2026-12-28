/**
 * Normalizes and formats a U.S. Employer Identification Number (EIN) to `XX-XXXXXXX`.
 * Left-pads 1-9 digit inputs with `'0'` (e.g. ProPublica integer EINs that drop leading zeros).
 */
export function formatEin(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) {
    return '';
  }
  if (typeof raw === 'number' && (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw))) {
    return '';
  }
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 0 || digits.length > 9) {
    return '';
  }
  const padded = digits.padStart(9, '0');
  return `${padded.slice(0, 2)}-${padded.slice(2)}`;
}

import type {
  CharityDefaultType,
  CharityInput,
  DonationInput,
  GoodsQuality,
  PaymentType,
} from './types';
import { formatEin } from './ein';
import { MAX_RECEIPTS_PER_DONATION } from './receiptRef';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const BATCH_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const VALID_QUALITIES: ReadonlySet<string> = new Set<GoodsQuality>(['High', 'Medium', 'Custom']);
const VALID_PAYMENT_TYPES: ReadonlySet<string> = new Set<PaymentType>([
  'Cash',
  'Card',
  'Check',
  'DAF',
  'Payroll',
  'Other',
]);
const VALID_DEFAULT_TYPES: ReadonlySet<string> = new Set<CharityDefaultType>([
  'both',
  'cash',
  'goods',
]);

/**
 * Trims a string and prefixes leading formula-trigger characters (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * with a single quote to prevent Google Sheets formula injection.
 */
export function sanitizeSheetCell(v: string): string {
  if (typeof v !== 'string') {
    return '';
  }
  const trimmed = v.trim();
  if (FORMULA_PREFIX_RE.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

/**
 * Rounds a number to 2 decimal places using half-up epsilon adjustment.
 */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseStrictNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseValidDate(raw: unknown): { dateStr: string; taxYear: number } | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const match = DATE_RE.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { dateStr: trimmed, taxYear: year };
}

/**
 * Validates and sanitizes a goods or cash donation payload before persistence.
 */
export function validateDonationInput(
  input: DonationInput
):
  | { valid: true; taxYear: number; totalValue: number; sanitized: DonationInput }
  | { valid: false; errors: string[] } {
  const errors: string[] = [];

  const charityId = typeof input.charityId === 'string' ? input.charityId.trim() : '';
  if (!charityId) {
    errors.push('Charity is required.');
  }

  const parsedDate = parseValidDate(input.donationDate);
  if (!parsedDate) {
    errors.push('Donation date must be a valid YYYY-MM-DD date between 1990 and 2100.');
  }

  const itemName = sanitizeSheetCell(input.itemName ?? '');
  const category = sanitizeSheetCell(input.category ?? '');
  const notes = sanitizeSheetCell(input.notes ?? '');

  // Multi-receipt: sanitize each non-empty line independently, deduplicate, and enforce cap
  const rawReceiptLines = String(input.receiptRef ?? '')
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const uniqueSanitizedReceipts: string[] = [];
  const seenReceipts = new Set<string>();
  for (const line of rawReceiptLines) {
    const clean = sanitizeSheetCell(line);
    if (clean && !seenReceipts.has(clean)) {
      seenReceipts.add(clean);
      uniqueSanitizedReceipts.push(clean);
    }
  }
  if (uniqueSanitizedReceipts.length > MAX_RECEIPTS_PER_DONATION) {
    errors.push(`At most ${MAX_RECEIPTS_PER_DONATION} receipts may be attached to one donation.`);
  }
  const receiptRef = uniqueSanitizedReceipts.join('\n');

  let sanitizedBatchId: string | undefined;
  if (input.batchId !== undefined && input.batchId !== null) {
    if (typeof input.batchId !== 'string') {
      errors.push('Batch ID must be a string.');
    } else {
      const trimmedBatch = input.batchId.trim();
      if (trimmedBatch !== '' && !BATCH_ID_RE.test(trimmedBatch)) {
        errors.push(
          'Batch ID must start with a letter, digit, or underscore and be 1–64 letters, digits, hyphens, or underscores.'
        );
      } else {
        sanitizedBatchId = trimmedBatch;
      }
    }
  }

  let totalValue = 0;
  let sanitizedQuantity: number | null = null;
  let sanitizedUnitFmv: number | null = null;
  let sanitizedAmount: number | null = null;
  let sanitizedQuality: GoodsQuality | undefined;
  let sanitizedPaymentType: PaymentType | undefined;

  if (input.type === 'goods') {
    if (typeof input.itemName !== 'string' || input.itemName.trim().length === 0) {
      errors.push('Item name is required for goods donations.');
    }

    if (!input.quality || !VALID_QUALITIES.has(input.quality)) {
      errors.push('Quality must be High, Medium, or Custom.');
    } else {
      sanitizedQuality = input.quality;
    }

    const qty = parseStrictNumber(input.quantity);
    if (qty === null || !Number.isInteger(qty) || qty < 1 || qty > 10000) {
      errors.push('Quantity must be a whole number between 1 and 10,000.');
    } else {
      sanitizedQuantity = qty;
    }

    const fmv = parseStrictNumber(input.unitFmv);
    if (fmv === null || fmv < 0.01 || fmv > 100000) {
      errors.push('Unit FMV must be a number between $0.01 and $100,000.');
    } else {
      sanitizedUnitFmv = fmv;
    }

    if (sanitizedQuantity !== null && sanitizedUnitFmv !== null) {
      totalValue = round2(sanitizedQuantity * sanitizedUnitFmv);
    }
  } else if (input.type === 'cash') {
    const amount = parseStrictNumber(input.amount);
    if (amount === null || amount < 0.01 || amount > 10000000) {
      errors.push('Cash amount must be a number between $0.01 and $10,000,000.');
    } else {
      sanitizedAmount = amount;
      totalValue = round2(amount);
    }

    if (!input.paymentType || !VALID_PAYMENT_TYPES.has(input.paymentType)) {
      errors.push('Payment type must be Cash, Card, Check, DAF, Payroll, or Other.');
    } else {
      sanitizedPaymentType = input.paymentType;
    }
  } else {
    errors.push('Donation type must be goods or cash.');
  }

  if (errors.length > 0 || !parsedDate) {
    return { valid: false, errors };
  }

  const sanitized: DonationInput = {
    ...(input.donationId ? { donationId: input.donationId.trim() } : {}),
    charityId,
    donationDate: parsedDate.dateStr,
    type: input.type,
    itemName,
    category,
    quality: sanitizedQuality,
    quantity: sanitizedQuantity,
    unitFmv: sanitizedUnitFmv,
    paymentType: sanitizedPaymentType,
    receiptRef,
    amount: sanitizedAmount,
    notes,
    ...(sanitizedBatchId !== undefined ? { batchId: sanitizedBatchId } : {}),
    ...(typeof input.isCustomItem === 'boolean' ? { isCustomItem: input.isCustomItem } : {}),
  };

  return {
    valid: true,
    taxYear: parsedDate.taxYear,
    totalValue,
    sanitized,
  };
}

/**
 * Validates and sanitizes a charity input payload.
 */
export function validateCharityInput(
  input: CharityInput
): { valid: true; sanitized: CharityInput } | { valid: false; errors: string[] } {
  const errors: string[] = [];

  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    errors.push('Charity name is required.');
  }

  const rawEin = typeof input.ein === 'string' ? input.ein.trim() : '';
  let formattedEin = '';
  if (rawEin !== '') {
    const digits = rawEin.replace(/\D/g, '');
    if (digits.length !== 9) {
      errors.push('EIN must contain exactly 9 digits (XX-XXXXXXX).');
    } else {
      formattedEin = formatEin(digits);
    }
  }

  let defaultType: CharityDefaultType = 'both';
  if (input.defaultType !== undefined) {
    if (!VALID_DEFAULT_TYPES.has(input.defaultType)) {
      errors.push('Default donation type must be both, cash, or goods.');
    } else {
      defaultType = input.defaultType;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const sanitized: CharityInput = {
    ...(input.charityId ? { charityId: input.charityId.trim() } : {}),
    name: sanitizeSheetCell(input.name),
    address: sanitizeSheetCell(input.address ?? ''),
    ein: formattedEin,
    defaultType,
  };

  return { valid: true, sanitized };
}

import type { DonationType, GoodsQuality, PaymentType } from './types';

export interface ParsedLegacyCharity {
  key: string;
  name: string;
  address: string;
  ein: string;
}

export interface ParsedLegacyDonation {
  charityKey: string;
  donationDate: string;
  type: DonationType;
  itemName?: string;
  category?: string;
  quality?: GoodsQuality;
  quantity?: number;
  unitFmv?: number;
  paymentType?: PaymentType;
  receiptRef?: string;
  totalValue: number;
  sourceKey: string;
}

export interface LegacyParseResult {
  charities: ParsedLegacyCharity[];
  donations: ParsedLegacyDonation[];
  discrepancies: string[];
  reportedTotals: { goods: number; cash: number };
  parsedTotals: { goods: number; cash: number };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function cellStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function isEmpty(val: unknown): boolean {
  return cellStr(val) === '';
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Parses M/D/YYYY, YYYY-MM-DD, Date objects, or Excel serial dates (1990..2100) into YYYY-MM-DD.
 * Returns null if the value is not a recognized date.
 */
function parseLegacyDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;

  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const useUtc =
      val.getUTCHours() === 0 &&
      val.getUTCMinutes() === 0 &&
      val.getUTCSeconds() === 0;
    const y = useUtc ? val.getUTCFullYear() : val.getFullYear();
    const m = (useUtc ? val.getUTCMonth() : val.getMonth()) + 1;
    const d = useUtc ? val.getUTCDate() : val.getDate();
    if (y < 1990 || y > 2100) return null;
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 32874 || val > 73050) return null;
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86_400_000;
    const dt = new Date(utcMs);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  const s = cellStr(val);
  if (!s) return null;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  const usMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
  if (usMatch) {
    const m = Number(usMatch[1]);
    const d = Number(usMatch[2]);
    let y = Number(usMatch[3]);
    if (y < 100) y += 2000;
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  return null;
}

function parseCurrencyOrNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? round2(val) : null;
  }
  const s = cellStr(val);
  if (!s) return null;

  let negative = false;
  let cleaned = s;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return round2(negative ? -num : num);
}

function isQualityToken(val: unknown): boolean {
  const s = cellStr(val).toLowerCase();
  return s === 'high' || s === 'medium' || s === 'med' || s === 'custom';
}

function normalizeQuality(val: unknown): GoodsQuality {
  const s = cellStr(val).toLowerCase();
  if (s === 'high') return 'High';
  if (s === 'medium' || s === 'med') return 'Medium';
  return 'Custom';
}

function normalizePaymentType(val: unknown): PaymentType {
  const s = cellStr(val).toLowerCase();
  if (s === 'cash') return 'Cash';
  if (s === 'card' || s === 'credit card' || s === 'credit' || s === 'debit') return 'Card';
  if (s === 'check' || s === 'cheque') return 'Check';
  if (s === 'daf' || s.includes('donor advised')) return 'DAF';
  if (s === 'payroll') return 'Payroll';
  return 'Other';
}

function makeCharityKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseCharityHeader(raw: string): Omit<ParsedLegacyCharity, 'key'> & { key: string } {
  const singleLine = raw
    .replace(/\r?\n+/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,+/g, ',')
    .trim();

  let ein = '';
  let withoutEin = singleLine;
  const einMatch = /\(\s*(\d{2}-?\d{7})\s*\)/.exec(singleLine);
  if (einMatch) {
    const digits = einMatch[1].replace(/-/g, '');
    ein = `${digits.slice(0, 2)}-${digits.slice(2)}`;
    withoutEin = singleLine
      .replace(einMatch[0], '')
      .replace(/\s+/g, ' ')
      .replace(/\s+-\s*$/, '')
      .trim();
  }

  const sepIdx = withoutEin.indexOf(' - ');
  let name: string;
  let address: string;
  if (sepIdx !== -1) {
    name = withoutEin.slice(0, sepIdx).trim();
    address = withoutEin.slice(sepIdx + 3).trim();
  } else {
    name = withoutEin;
    address = '';
  }

  return {
    key: makeCharityKey(name),
    name,
    address,
    ein,
  };
}

function detectCashStartCol(rows: unknown[][]): number {
  const scanRows = Math.min(rows.length, 3);
  for (let r = 0; r < scanRows; r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      if (cellStr(row[c]).toLowerCase() === 'cash donations') {
        return c;
      }
    }
  }
  return 7;
}

function isTotalLabel(s: string): 'charity' | 'grand' | null {
  const lower = s.toLowerCase();
  if (lower.includes('charity total')) return 'charity';
  if (lower.includes('grand total')) return 'grand';
  return null;
}

export function parseLegacyYearSheet(tabName: string, rows: unknown[][]): LegacyParseResult {
  const charityMap = new Map<string, ParsedLegacyCharity>();
  const charities: ParsedLegacyCharity[] = [];
  const donations: ParsedLegacyDonation[] = [];
  const discrepancies: string[] = [];

  function registerCharity(rawHeader: string): ParsedLegacyCharity {
    const parsed = parseCharityHeader(rawHeader);
    const existing = charityMap.get(parsed.key);
    if (existing) {
      if (!existing.address && parsed.address) existing.address = parsed.address;
      if (!existing.ein && parsed.ein) existing.ein = parsed.ein;
      return existing;
    }
    const record: ParsedLegacyCharity = {
      key: parsed.key,
      name: parsed.name,
      address: parsed.address,
      ein: parsed.ein,
    };
    charityMap.set(record.key, record);
    charities.push(record);
    return record;
  }

  const cashStartCol = detectCashStartCol(rows);
  const leftTotalMaxCol = Math.max(5, cashStartCol + 1); // Allows shifted col I (8) when cash starts at H (7)

  let currentLeftCharity: ParsedLegacyCharity | null = null;
  let lastLeftDate = '';
  let leftBlockShifted = false;
  let goodsCharityTotalSum = 0;
  let goodsGrandTotal: number | null = null;

  let currentCashCharity: ParsedLegacyCharity | null = null;
  let lastCashDate = '';
  let inCashTable = false;
  let cashCharityTotalSum = 0;
  let cashGrandTotal: number | null = null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    const rowNum = r + 1;

    // --- LEFT SIDE: ITEM (GOODS) DONATIONS ---
    const col0 = cellStr(row[0]);
    const col0Lower = col0.toLowerCase();

    if (r === 0 && col0Lower === 'item donations') {
      // Banner row on left; still fall through to check right banner if needed
    } else {
      // Check for Left Charity Total / Grand Total rows across 0..leftTotalMaxCol
      let leftTotalKind: 'charity' | 'grand' | null = null;
      let leftTotalVal: number | null = null;
      for (let c = 0; c <= leftTotalMaxCol && c < row.length; c++) {
        const kind = isTotalLabel(cellStr(row[c]));
        if (kind) {
          // Ensure this isn't actually the Cash side's total label at cashStartCol + 2
          if (c >= cashStartCol + 2) continue;
          let val = parseCurrencyOrNumber(row[c + 1]);
          if (val === null && isEmpty(row[c + 1])) {
            for (let vc = c + 2; vc <= leftTotalMaxCol + 1 && vc < row.length; vc++) {
              if (!isEmpty(row[vc])) {
                val = parseCurrencyOrNumber(row[vc]);
                break;
              }
            }
          }
          if (val !== null) {
            leftTotalKind = kind;
            leftTotalVal = val;
            break;
          }
        }
      }

      if (leftTotalKind && leftTotalVal !== null) {
        if (leftTotalKind === 'charity') {
          goodsCharityTotalSum = round2(goodsCharityTotalSum + leftTotalVal);
        } else {
          goodsGrandTotal = leftTotalVal;
        }
      } else if (
        col0Lower.includes('donation date') &&
        cellStr(row[1]).toLowerCase().includes('donated item')
      ) {
        // Table column header row for active left charity
        leftBlockShifted = cellStr(row[6]).toLowerCase() === 'quality';
      } else if (
        col0 &&
        !parseLegacyDate(row[0]) &&
        isEmpty(row[1]) &&
        isEmpty(row[2]) &&
        isEmpty(row[3]) &&
        isEmpty(row[4]) &&
        isEmpty(row[5])
      ) {
        // Charity header row on left side
        currentLeftCharity = registerCharity(col0);
        lastLeftDate = '';
        leftBlockShifted = false;
      } else if (currentLeftCharity) {
        // Possible item donation row
        const standardHasNumbers =
          parseCurrencyOrNumber(row[3]) !== null && parseCurrencyOrNumber(row[5]) !== null;
        const standardValid = isQualityToken(row[2]) || standardHasNumbers;
        const shiftedDetected =
          !standardValid &&
          (leftBlockShifted || isQualityToken(row[6])) &&
          parseCurrencyOrNumber(row[9]) !== null;

        const descParts: string[] = [];
        if (shiftedDetected) {
          for (let c = 1; c <= 5; c++) {
            const part = cellStr(row[c]);
            if (part) descParts.push(part);
          }
        } else {
          const itemCell = cellStr(row[1]);
          if (itemCell) descParts.push(itemCell);
        }
        const itemName = descParts.join(' ').trim();

        const qualCol = shiftedDetected ? 6 : 2;
        const qtyCol = shiftedDetected ? 7 : 3;
        const fmvCol = shiftedDetected ? 8 : 4;
        const valCol = shiftedDetected ? 9 : 5;

        const sheetVal = parseCurrencyOrNumber(row[valCol]);

        if (itemName && sheetVal !== null) {
          const rawDate = parseLegacyDate(row[0]);
          const donationDate = rawDate || lastLeftDate;
          if (rawDate) {
            lastLeftDate = rawDate;
          }

          if (!donationDate) {
            discrepancies.push(
              `[${tabName} row ${rowNum}] "${itemName}": missing donation date with no prior date in charity block`,
            );
          }

          const quality = normalizeQuality(row[qualCol]);
          const parsedQty = parseCurrencyOrNumber(row[qtyCol]);
          const parsedFmv = parseCurrencyOrNumber(row[fmvCol]);

          if (parsedQty !== null && parsedFmv !== null) {
            const expected = round2(parsedQty * parsedFmv);
            if (Math.abs(expected - sheetVal) > 0.02) {
              discrepancies.push(
                `[${tabName} row ${rowNum}] "${itemName}": qty (${parsedQty}) * unitFmv ($${parsedFmv.toFixed(
                  2,
                )}) = $${expected.toFixed(2)}, sheet Value = $${sheetVal.toFixed(
                  2,
                )} (preserved sheet Value)`,
              );
            }
          }

          donations.push({
            charityKey: currentLeftCharity.key,
            donationDate,
            type: 'goods',
            itemName,
            quality,
            quantity: parsedQty ?? undefined,
            unitFmv: parsedFmv ?? undefined,
            totalValue: sheetVal,
            sourceKey: `legacy:${tabName}:goods:${rowNum}`,
          });
        }
      }
    }

    // --- RIGHT SIDE: CASH DONATIONS ---
    const c0 = cellStr(row[cashStartCol]);
    const c0Lower = c0.toLowerCase();
    const c1 = cellStr(row[cashStartCol + 1]);
    const c2 = cellStr(row[cashStartCol + 2]);
    const c3 = row[cashStartCol + 3];

    if (r === 0 && c0Lower === 'cash donations') {
      continue;
    }

    const cashLabelKind = isTotalLabel(c2) || isTotalLabel(c0) || isTotalLabel(c1);
    const cashTotalVal = parseCurrencyOrNumber(c3);
    if (cashLabelKind && cashTotalVal !== null) {
      if (cashLabelKind === 'charity') {
        cashCharityTotalSum = round2(cashCharityTotalSum + cashTotalVal);
      } else {
        cashGrandTotal = cashTotalVal;
      }
      inCashTable = false;
      continue;
    }

    if (c0Lower.includes('donation date') && c1.toLowerCase().includes('payment')) {
      inCashTable = true;
      continue;
    }

    if (c0 && !parseLegacyDate(row[cashStartCol]) && !c1 && !c2 && isEmpty(c3)) {
      currentCashCharity = registerCharity(c0);
      lastCashDate = '';
      inCashTable = false;
      continue;
    }

    if (currentCashCharity && (inCashTable || parseLegacyDate(row[cashStartCol]) !== null)) {
      const cashAmount = parseCurrencyOrNumber(c3);
      const rawCashDate = parseLegacyDate(row[cashStartCol]);
      const cashDate = rawCashDate || (inCashTable ? lastCashDate : '');

      // Avoid misreading shifted Goods rows where col cashStartCol has an integer qty
      const hasValidCashRow =
        cashAmount !== null && (rawCashDate !== null || (inCashTable && !c0 && cashDate !== ''));

      if (hasValidCashRow) {
        if (rawCashDate) {
          lastCashDate = rawCashDate;
        }
        donations.push({
          charityKey: currentCashCharity.key,
          donationDate: cashDate,
          type: 'cash',
          paymentType: normalizePaymentType(c1),
          receiptRef: c2 || undefined,
          totalValue: cashAmount,
          sourceKey: `legacy:${tabName}:cash:${rowNum}`,
        });
      }
    }
  }

  let parsedGoods = 0;
  let parsedCash = 0;
  for (const d of donations) {
    if (d.type === 'goods') parsedGoods += d.totalValue;
    else parsedCash += d.totalValue;
  }

  const reportedGoods = goodsGrandTotal !== null ? goodsGrandTotal : round2(goodsCharityTotalSum);

  let reportedCash: number;
  if (cashGrandTotal !== null) {
    // If Grand Total equals Goods + Cash combined, report Cash-only total via cashCharityTotalSum
    if (
      cashCharityTotalSum > 0 &&
      reportedGoods > 0 &&
      Math.abs(cashGrandTotal - (reportedGoods + cashCharityTotalSum)) <= 0.02 &&
      Math.abs(cashGrandTotal - cashCharityTotalSum) > 0.02
    ) {
      reportedCash = round2(cashCharityTotalSum);
    } else {
      reportedCash = cashGrandTotal;
    }
  } else {
    reportedCash = round2(cashCharityTotalSum);
  }

  return {
    charities,
    donations,
    discrepancies,
    reportedTotals: {
      goods: round2(reportedGoods),
      cash: round2(reportedCash),
    },
    parsedTotals: {
      goods: round2(parsedGoods),
      cash: round2(parsedCash),
    },
  };
}

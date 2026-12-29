import type {
  CatalogTreeNode,
  CharityRecord,
  DonationRecord,
  DonationType,
  GoodsQuality,
  PaymentType,
  YearSummary,
} from '../shared/types';
import { round2 } from '../shared/validation';

export interface DonationFormState {
  donationId?: string;
  expectedUpdatedAt?: string;
  type: DonationType;
  charityId: string;
  donationDate: string;
  itemName: string;
  category: string;
  quality: GoodsQuality;
  quantity: string;
  unitFmv: string;
  isCustomItem: boolean;
  paymentType: PaymentType;
  amount: string;
  receiptRef: string;
  notes: string;
  batchId?: string;
}

export function sortCharitiesAlpha(charities: CharityRecord[]): CharityRecord[] {
  return [...charities].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createInitialDonationForm(
  defaultCharityId = '',
  defaultDate = todayIsoDate()
): DonationFormState {
  return {
    type: 'goods',
    charityId: defaultCharityId,
    donationDate: defaultDate,
    itemName: '',
    category: '',
    quality: 'High',
    quantity: '1',
    unitFmv: '',
    isCustomItem: true,
    paymentType: 'Cash',
    amount: '',
    receiptRef: '',
    notes: '',
  };
}

export function resetForSaveAndAddAnother(prev: DonationFormState): DonationFormState {
  return {
    ...createInitialDonationForm(prev.charityId, prev.donationDate),
    type: prev.type,
    paymentType: prev.paymentType,
  };
}

export function mergeAndPruneDonations(
  existing: DonationRecord[],
  saved: DonationRecord[],
  deletedIds: string[] = []
): DonationRecord[] {
  const deletedSet = new Set(deletedIds);
  const savedById = new Map<string, DonationRecord>();
  for (const s of saved) {
    savedById.set(s.donationId, s);
  }

  const merged: DonationRecord[] = [];
  const seen = new Set<string>();
  for (const d of existing) {
    if (deletedSet.has(d.donationId) || seen.has(d.donationId)) continue;
    const replacement = savedById.get(d.donationId);
    if (replacement) {
      merged.push(replacement);
      seen.add(replacement.donationId);
    } else {
      merged.push(d);
      seen.add(d.donationId);
    }
  }
  for (const s of saved) {
    if (!seen.has(s.donationId) && !deletedSet.has(s.donationId)) {
      merged.push(s);
      seen.add(s.donationId);
    }
  }
  merged.sort((a, b) => {
    const da = normalizeYmdDate(a.donationDate);
    const db = normalizeYmdDate(b.donationDate);
    if (da !== db) return da < db ? 1 : -1;
    const ca = a.createdAt || '';
    const cb = b.createdAt || '';
    if (ca !== cb) return ca < cb ? 1 : -1;
    return 0;
  });
  return merged;
}

export function computeClientSummary(donations: DonationRecord[]): YearSummary {
  let goodsTotal = 0;
  let goodsItemCount = 0;
  let goodsEntryCount = 0;
  let cashTotal = 0;
  let cashEntryCount = 0;

  for (const d of donations) {
    if (d.type === 'goods') {
      goodsTotal += d.totalValue;
      goodsItemCount += d.quantity ?? 1;
      goodsEntryCount++;
    } else {
      cashTotal += d.totalValue;
      cashEntryCount++;
    }
  }

  return {
    totalDeductible: round2(goodsTotal + cashTotal),
    goodsTotal: round2(goodsTotal),
    goodsItemCount,
    goodsEntryCount,
    cashTotal: round2(cashTotal),
    cashEntryCount,
  };
}

export function findTreeNodeByPath(root: CatalogTreeNode, path: string[]): CatalogTreeNode {
  let current = root;
  for (const segment of path) {
    const next = current.children.find((c) => c.name === segment);
    if (!next) break;
    current = next;
  }
  return current;
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test((value || '').trim());
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function normalizeYmdDate(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(s);
  if (isoPrefix) return isoPrefix[1];
  // Parse verbose JS Date strings ("Tue Feb 17 2026 00:00:00 GMT-0600...") without TZ shift
  const verbose = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})\b/i.exec(s);
  if (verbose) {
    const mm = MONTH_MAP[verbose[1].toLowerCase()];
    const dd = verbose[2].padStart(2, '0');
    return `${verbose[3]}-${mm}-${dd}`;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function formatDisplayDate(raw: string): string {
  const ymd = normalizeYmdDate(raw);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return raw || '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dt);
}

export function launchOAuthFlow(
  authUrl: string,
  openPopup: (url: string) => Window | null = (u) =>
    window.open(u, 'charitytrack_oauth', 'width=520,height=640,menubar=no,toolbar=no'),
  navigateTop: (url: string) => void = (u) => {
    try {
      if (window.top) window.top.location.href = u;
      else window.location.href = u;
    } catch {
      window.location.href = u;
    }
  }
): 'popup' | 'redirect' {
  const popup = openPopup(authUrl);
  if (popup && !popup.closed) {
    return 'popup';
  }
  navigateTop(authUrl);
  return 'redirect';
}

export function downloadBase64Pdf(filename: string, base64Pdf: string): void {
  const binary = atob(base64Pdf);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

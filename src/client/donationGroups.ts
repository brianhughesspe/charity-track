import type { DonationRecord } from '../shared/types';
import { round2 } from '../shared/validation';
import { normalizeYmdDate } from './state';

export interface GoodsBasketEntry {
  kind: 'basket';
  key: string;
  batchId: string; // '' if legacy unbatched rows
  charityId: string;
  donationDate: string; // normalized YYYY-MM-DD
  receiptRef: string;
  items: DonationRecord[];
  total: number;
  totalQty: number;
  sortCreatedAt: string;
}

export interface CashDonationEntry {
  kind: 'cash';
  key: string;
  charityId: string;
  donationDate: string;
  item: DonationRecord;
  total: number;
  sortCreatedAt: string;
}

export type DonationTimelineEntry = GoodsBasketEntry | CashDonationEntry;

export function getGoodsBasketKey(d: DonationRecord): string {
  const bid = (d.batchId || '').trim();
  if (bid) return `batch:${bid}`;
  const normRef = (d.receiptRef || '').trim().replace(/\r\n|\r/g, '\n');
  return `legacy:${d.charityId}|${normalizeYmdDate(d.donationDate)}|${normRef}`;
}

export function groupDonationsForView(donations: DonationRecord[]): DonationTimelineEntry[] {
  const basketMap = new Map<string, GoodsBasketEntry>();
  const entries: DonationTimelineEntry[] = [];

  for (const d of donations) {
    const ymd = normalizeYmdDate(d.donationDate);
    if (d.type === 'cash') {
      entries.push({
        kind: 'cash',
        key: `cash:${d.donationId}`,
        charityId: d.charityId,
        donationDate: ymd,
        item: d,
        total: d.totalValue,
        sortCreatedAt: d.createdAt || '',
      });
    } else {
      const key = getGoodsBasketKey(d);
      let basket = basketMap.get(key);
      if (!basket) {
        basket = {
          kind: 'basket',
          key,
          batchId: (d.batchId || '').trim(),
          charityId: d.charityId,
          donationDate: ymd,
          receiptRef: d.receiptRef || '',
          items: [],
          total: 0,
          totalQty: 0,
          sortCreatedAt: d.createdAt || '',
        };
        basketMap.set(key, basket);
        entries.push(basket);
      }
      basket.items.push(d);
      basket.total = round2(basket.total + d.totalValue);
      basket.totalQty += d.quantity ?? 1;
      if (!basket.receiptRef.trim() && (d.receiptRef || '').trim()) {
        basket.receiptRef = d.receiptRef;
      }
      if ((d.createdAt || '') > basket.sortCreatedAt) {
        basket.sortCreatedAt = d.createdAt || '';
      }
    }
  }

  entries.sort((a, b) => {
    if (a.donationDate !== b.donationDate) {
      return a.donationDate < b.donationDate ? 1 : -1;
    }
    if (a.sortCreatedAt !== b.sortCreatedAt) {
      return a.sortCreatedAt < b.sortCreatedAt ? 1 : -1;
    }
    return 0;
  });

  return entries;
}

export function formatBasketPreview(items: DonationRecord[]): string {
  if (items.length === 0) return '0 items';
  if (items.length === 1) {
    const first = items[0];
    const qty = first.quantity ?? 1;
    return qty > 1 ? `${first.itemName} × ${qty}` : first.itemName;
  }
  const names = items
    .slice(0, 2)
    .map((i) => i.itemName)
    .filter(Boolean)
    .join(', ');
  const extra = items.length > 2 ? ` +${items.length - 2}` : '';
  return `${items.length} items · ${names}${extra}`;
}

export function resolveUnfilteredBasketRows(
  allYearDonations: DonationRecord[],
  basket: GoodsBasketEntry
): DonationRecord[] {
  return allYearDonations.filter(
    (d) => d.type === 'goods' && getGoodsBasketKey(d) === basket.key
  );
}

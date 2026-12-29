import type { CatalogItem, DonationRecord } from '../shared/types';
import { formatCatalogPath } from '../shared/catalogTree';
import { round2 } from '../shared/validation';
import { normalizeYmdDate } from './state';

export interface DonationCatalogLookup {
  /** Maps "<topCategoryLower>|<itemNameLower>" -> unique full path, or null when ambiguous. */
  byCatAndName: Map<string, string | null>;
  /** Maps "<itemNameLower>" -> unique full path, or null when ambiguous. */
  byName: Map<string, string | null>;
}

/**
 * Builds an ambiguity-safe lookup from catalog items so older donation rows that only stored a
 * top-level category (e.g. "Housekeeping") can display their full path ("Housekeeping › Fans")
 * whenever the match is unambiguous.
 */
export function buildDonationCatalogLookup(catalog: CatalogItem[]): DonationCatalogLookup {
  const byCatAndName = new Map<string, string | null>();
  const byName = new Map<string, string | null>();

  const setUnique = (map: Map<string, string | null>, key: string, fullPath: string) => {
    if (!map.has(key)) {
      map.set(key, fullPath);
    } else if (map.get(key) !== fullPath) {
      map.set(key, null);
    }
  };

  for (const c of catalog) {
    const nameKey = c.item.trim().toLowerCase();
    if (!nameKey) continue;
    const fullPath = formatCatalogPath(c);
    if (!fullPath) continue;
    const catKey = `${c.category.trim().toLowerCase()}|${nameKey}`;
    setUnique(byCatAndName, catKey, fullPath);
    setUnique(byName, nameKey, fullPath);
  }

  return { byCatAndName, byName };
}

/**
 * Resolves the display category path for a donation row. If the row already stores a multi-segment
 * path (contains "›"), returns it as-is; otherwise enriches legacy rows via unambiguous catalog match.
 */
export function resolveDonationCategoryPath(
  d: Pick<DonationRecord, 'itemName' | 'category'>,
  lookup?: DonationCatalogLookup
): string {
  const rawCat = (d.category || '').trim();
  if (rawCat.includes('›')) return rawCat;
  if (lookup) {
    const nameKey = (d.itemName || '').trim().toLowerCase();
    if (nameKey) {
      if (rawCat) {
        const catHit = lookup.byCatAndName.get(`${rawCat.toLowerCase()}|${nameKey}`);
        if (catHit) return catHit;
      } else {
        const nameHit = lookup.byName.get(nameKey);
        if (nameHit) return nameHit;
      }
    }
  }
  return rawCat;
}

function singularizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower.length > 4 && lower.endsWith('ies')) return `${lower.slice(0, -3)}y`;
  if (lower.length > 3 && /(?:sh|ch|x|s|z)es$/.test(lower)) return lower.slice(0, -2);
  if (lower.length > 3 && lower.endsWith('s') && !lower.endsWith('ss')) return lower.slice(0, -1);
  return lower;
}

export function formatDonationPreviewLabel(itemName: string, categoryPath: string): string {
  const name = (itemName || '').trim();
  if (!name) return '';
  const segments = (categoryPath || '')
    .split('›')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length < 2) return name;

  const deepestSub = segments[segments.length - 1];
  const nameLower = name.toLowerCase();
  const subTokens = deepestSub
    .split(/[\s/&,-]+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 3);

  const alreadyMentioned =
    subTokens.length > 0 &&
    subTokens.some((tok) => {
      const stem = singularizeToken(tok);
      return stem.length >= 3 && nameLower.includes(stem);
    });

  return alreadyMentioned ? name : `${name} (${deepestSub})`;
}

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

export function formatBasketPreview(
  items: DonationRecord[],
  resolveCategoryPath?: (d: DonationRecord) => string
): string {
  if (items.length === 0) return '0 items';
  const labelFor = (d: DonationRecord) => {
    const path = resolveCategoryPath ? resolveCategoryPath(d) : d.category || '';
    return formatDonationPreviewLabel(d.itemName, path);
  };
  if (items.length === 1) {
    const first = items[0];
    const label = labelFor(first);
    const qty = first.quantity ?? 1;
    return qty > 1 ? `${label} × ${qty}` : label;
  }
  const names = items
    .slice(0, 2)
    .map((i) => labelFor(i))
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

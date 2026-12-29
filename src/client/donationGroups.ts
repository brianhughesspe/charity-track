import type { CatalogItem, DonationRecord } from '../shared/types';
import { formatCatalogDisplayCategory, stripFormulaEscape } from '../shared/catalogTree';
import { round2 } from '../shared/validation';
import { normalizeYmdDate } from './state';

export interface DonationCatalogLookup {
  /** Active-item maps checked first; inactive maps only consulted when active has no entry. */
  activeByCatAndName: Map<string, string | null>;
  activeByName: Map<string, string | null>;
  inactiveByCatAndName: Map<string, string | null>;
  inactiveByName: Map<string, string | null>;
  /** Lowercased active item names that appear under 2+ distinct Display Categories. */
  ambiguousItemNames: Set<string>;
}

/**
 * Builds an active-first, ambiguity-safe lookup from catalog items so older donation rows that only
 * stored a top-level category (e.g. "Housekeeping") can display their concise display category or
 * full path whenever the match is unambiguous.
 */
export function buildDonationCatalogLookup(catalog: CatalogItem[]): DonationCatalogLookup {
  const activeByCatAndName = new Map<string, string | null>();
  const activeByName = new Map<string, string | null>();
  const inactiveByCatAndName = new Map<string, string | null>();
  const inactiveByName = new Map<string, string | null>();
  const activeDisplayCatsByName = new Map<string, Set<string>>();

  const setUnique = (map: Map<string, string | null>, key: string, displayLabel: string) => {
    if (!map.has(key)) {
      map.set(key, displayLabel);
    } else if (map.get(key) !== displayLabel) {
      map.set(key, null);
    }
  };

  for (const c of catalog) {
    const nameKey = c.item.trim().toLowerCase();
    if (!nameKey) continue;
    const displayLabel = formatCatalogDisplayCategory(c);
    if (!displayLabel) continue;
    const catKey = `${c.category.trim().toLowerCase()}|${nameKey}`;
    if (c.active === false) {
      setUnique(inactiveByCatAndName, catKey, displayLabel);
      setUnique(inactiveByName, nameKey, displayLabel);
    } else {
      setUnique(activeByCatAndName, catKey, displayLabel);
      setUnique(activeByName, nameKey, displayLabel);
      let cats = activeDisplayCatsByName.get(nameKey);
      if (!cats) {
        cats = new Set();
        activeDisplayCatsByName.set(nameKey, cats);
      }
      cats.add(displayLabel.toLowerCase());
    }
  }

  const ambiguousItemNames = new Set<string>();
  for (const [nameKey, cats] of activeDisplayCatsByName) {
    if (cats.size > 1) ambiguousItemNames.add(nameKey);
  }

  return {
    activeByCatAndName,
    activeByName,
    inactiveByCatAndName,
    inactiveByName,
    ambiguousItemNames,
  };
}

/**
 * Resolves the display category path for a donation row. If the row already stores a multi-segment
 * path (contains "›"), returns it as-is; otherwise enriches legacy rows via unambiguous catalog match.
 */
export function resolveDonationCategoryPath(
  d: Pick<DonationRecord, 'itemName' | 'category'> &
    Partial<Pick<DonationRecord, 'quality' | 'sourceKey'>>,
  lookup?: DonationCatalogLookup
): string {
  const rawCat = (d.category || '').trim();
  if (rawCat.includes('›')) return rawCat;
  if (lookup) {
    const nameKey = stripFormulaEscape(d.itemName || '').toLowerCase();
    const cleanCat = stripFormulaEscape(rawCat).toLowerCase();
    if (nameKey) {
      if (cleanCat) {
        const key = `${cleanCat}|${nameKey}`;
        if (lookup.activeByCatAndName.has(key)) {
          return lookup.activeByCatAndName.get(key) || rawCat;
        }
        const inactiveHit = lookup.inactiveByCatAndName.get(key);
        if (inactiveHit) return inactiveHit;
      } else if (d.quality !== 'Custom' || Boolean(d.sourceKey)) {
        if (lookup.activeByName.has(nameKey)) {
          return lookup.activeByName.get(nameKey) || rawCat;
        }
        const inactiveHit = lookup.inactiveByName.get(nameKey);
        if (inactiveHit) return inactiveHit;
      }
    }
  }
  return rawCat;
}

const PREVIEW_STOP_WORDS = new Set(['and', 'for', 'the', 'with', 'misc', 'other', 'etc', 'all']);

function normalizePreviewWord(raw: string): string {
  const stripped = raw
    .toLowerCase()
    .replace(/['’]s$/i, '')
    .replace(/^['’]+|['’]+$/g, '');
  if (stripped.length > 4 && stripped.endsWith('ies')) return `${stripped.slice(0, -3)}y`;
  if (stripped.length > 3 && /(?:sh|ch|x|z|ss)es$/.test(stripped)) return stripped.slice(0, -2);
  if (
    stripped.length >= 3 &&
    stripped.endsWith('s') &&
    !stripped.endsWith('ss') &&
    !stripped.endsWith('us') &&
    !stripped.endsWith('is')
  ) {
    return stripped.slice(0, -1);
  }
  return stripped;
}

function tokenizePreviewWords(text: string): string[] {
  return text
    .split(/[\s/&,+()-]+/)
    .map(normalizePreviewWord)
    .filter((w) => w.length >= 2 && !PREVIEW_STOP_WORDS.has(w));
}

export function formatDonationPreviewLabel(
  itemName: string,
  categoryPath: string,
  ambiguousItemNames?: Set<string>
): string {
  const name = (itemName || '').trim();
  if (!name) return '';
  const rawCategory = (categoryPath || '').trim();
  if (!rawCategory) return name;

  const segments = rawCategory
    .split('›')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length >= 2) {
    const deepestSub = segments[segments.length - 1];
    const nameTokens = new Set(tokenizePreviewWords(name));
    const subTokens = tokenizePreviewWords(deepestSub);
    const alreadyMentioned = subTokens.length > 0 && subTokens.some((tok) => nameTokens.has(tok));
    return alreadyMentioned ? name : `${name} (${deepestSub})`;
  }

  // Concise single-segment Display Category: append context only when itemName exists in 2+ display categories
  const nameKey = stripFormulaEscape(name).toLowerCase();
  if (ambiguousItemNames && ambiguousItemNames.has(nameKey)) {
    const nameTokens = new Set(tokenizePreviewWords(name));
    const catTokens = tokenizePreviewWords(rawCategory);
    const alreadyMentioned = catTokens.length > 0 && catTokens.every((tok) => nameTokens.has(tok));
    return alreadyMentioned ? name : `${name} (${rawCategory})`;
  }
  return name;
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
  resolveCategoryPath?: (d: DonationRecord) => string,
  ambiguousItemNames?: Set<string>
): string {
  if (items.length === 0) return '0 items';
  const labelFor = (d: DonationRecord) => {
    const path = resolveCategoryPath ? resolveCategoryPath(d) : d.category || '';
    return formatDonationPreviewLabel(d.itemName, path, ambiguousItemNames);
  };
  if (items.length === 1) {
    const first = items[0];
    const label = labelFor(first);
    const qty = first.quantity ?? 1;
    return qty > 1 ? `${label} × ${qty}` : label;
  }
  const totalQty = items.reduce((sum, i) => sum + (i.quantity ?? 1), 0);
  const shown = items.slice(0, 2);
  const shownQty = shown.reduce((sum, i) => sum + (i.quantity ?? 1), 0);
  const remainingQty = Math.max(0, totalQty - shownQty);
  const names = shown
    .map((i) => {
      const label = labelFor(i);
      if (!label) return '';
      const qty = i.quantity ?? 1;
      return qty > 1 ? `${label} × ${qty}` : label;
    })
    .filter(Boolean)
    .join(', ');
  const detailParts = [names, remainingQty > 0 ? `+${remainingQty} more` : ''].filter(Boolean);
  const prefix = `${totalQty} item${totalQty === 1 ? '' : 's'}`;
  return detailParts.length > 0 ? `${prefix} · ${detailParts.join(', ')}` : prefix;
}

export function resolveUnfilteredBasketRows(
  allYearDonations: DonationRecord[],
  basket: GoodsBasketEntry
): DonationRecord[] {
  return allYearDonations.filter(
    (d) => d.type === 'goods' && getGoodsBasketKey(d) === basket.key
  );
}

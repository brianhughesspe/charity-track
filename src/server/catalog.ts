import type { CatalogItem } from '../shared/types';
import { normalizeCatalogPath } from '../shared/catalogTree';
import { TAB_NAMES, type SpreadsheetLike, getActiveSpreadsheet } from './sheets';

export interface CacheLike {
  get(key: string): string | null;
  put(key: string, value: string, expirationInSeconds: number): void;
  remove(key: string): void;
}

const CACHE_META_KEY = 'catalog_v2_meta';
const CACHE_CHUNK_PREFIX = 'catalog_v2_chunk_';
const CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const MAX_CHUNK_CHARS = 45_000; // Safe margin under Apps Script 100 KB UTF-8 byte cap

function defaultCache(): CacheLike {
  return CacheService.getScriptCache();
}

function parseCurrency(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseBooleanDefaultTrue(raw: unknown): boolean {
  if (raw === false || String(raw).trim().toLowerCase() === 'false') return false;
  return true;
}

type CompactCatalogRow = [
  number, // rowIndex
  string, // category
  string, // sub1
  string, // sub2
  string, // sub3
  string, // item
  number | null, // highValue
  number | null, // mediumValue
  number | null, // high2025
  number | null, // medium2025
  number, // effectiveHigh
  number, // effectiveMedium
  number, // active (1 | 0)
  string, // lastUpdated
  string // displayCategory
];

function toCompact(item: CatalogItem): CompactCatalogRow {
  return [
    item.rowIndex,
    item.category,
    item.sub1,
    item.sub2,
    item.sub3,
    item.item,
    item.highValue,
    item.mediumValue,
    item.high2025,
    item.medium2025,
    item.effectiveHigh,
    item.effectiveMedium,
    item.active ? 1 : 0,
    item.lastUpdated,
    item.displayCategory,
  ];
}

function fromCompact(row: CompactCatalogRow): CatalogItem {
  const [
    rowIndex,
    category,
    sub1,
    sub2,
    sub3,
    item,
    highValue,
    mediumValue,
    high2025,
    medium2025,
    effectiveHigh,
    effectiveMedium,
    activeNum,
    lastUpdated,
    displayCategory,
  ] = row;
  return {
    rowIndex,
    category,
    sub1,
    sub2,
    sub3,
    path: normalizeCatalogPath(category, sub1, sub2, sub3),
    displayCategory: typeof displayCategory === 'string' ? displayCategory : '',
    item,
    highValue,
    mediumValue,
    high2025,
    medium2025,
    effectiveHigh,
    effectiveMedium,
    active: activeNum !== 0,
    lastUpdated,
  };
}

export function readCatalogFromSheet(ss: SpreadsheetLike = getActiveSpreadsheet()): CatalogItem[] {
  const sheet = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const numCols = Math.min(Math.max(sheet.getLastColumn(), 9), 14);
  const values = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();

  const items: CatalogItem[] = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const category = String(row[0] ?? '').trim();
    const itemName = String(row[4] ?? '').trim();
    if (!category && !itemName) continue;

    const sub1 = String(row[1] ?? '').trim();
    const sub2 = String(row[2] ?? '').trim();
    const sub3 = String(row[3] ?? '').trim();
    const highValue = parseCurrency(row[5]);
    const mediumValue = parseCurrency(row[6]);
    const high2025 = parseCurrency(row[7]);
    const medium2025 = parseCurrency(row[8]);

    const colEffectiveHigh = parseCurrency(row[9]);
    const colEffectiveMedium = parseCurrency(row[10]);
    const effectiveHigh =
      colEffectiveHigh ?? Math.max(highValue ?? 0, high2025 ?? 0);
    const effectiveMedium =
      colEffectiveMedium ?? Math.max(mediumValue ?? 0, medium2025 ?? 0);

    const active = numCols >= 12 ? parseBooleanDefaultTrue(row[11]) : true;
    const lastUpdated = numCols >= 13 ? String(row[12] ?? '').trim() : '';
    const displayCategory = numCols >= 14 ? String(row[13] ?? '').trim() : '';

    items.push({
      rowIndex: i + 2,
      category,
      sub1,
      sub2,
      sub3,
      path: normalizeCatalogPath(category, sub1, sub2, sub3),
      displayCategory,
      item: itemName,
      highValue,
      mediumValue,
      high2025,
      medium2025,
      effectiveHigh,
      effectiveMedium,
      active,
      lastUpdated,
    });
  }
  return items;
}

export function getCatalogItems(
  includeInactive = false,
  ss: SpreadsheetLike = getActiveSpreadsheet(),
  cache: CacheLike = defaultCache()
): CatalogItem[] {
  const cached = tryReadCatalogCache(cache);
  if (cached) {
    return includeInactive ? cached : cached.filter((i) => i.active);
  }
  const fresh = readCatalogFromSheet(ss);
  writeCatalogCache(fresh, cache);
  return includeInactive ? fresh : fresh.filter((i) => i.active);
}

function tryReadCatalogCache(cache: CacheLike): CatalogItem[] | null {
  const metaRaw = cache.get(CACHE_META_KEY);
  if (!metaRaw) return null;
  let meta: { chunks: number };
  try {
    meta = JSON.parse(metaRaw);
  } catch {
    return null;
  }
  if (!meta || typeof meta.chunks !== 'number' || meta.chunks <= 0) return null;

  let joined = '';
  for (let i = 0; i < meta.chunks; i++) {
    const part = cache.get(`${CACHE_CHUNK_PREFIX}${i}`);
    if (part === null) {
      return null; // Evicted/missing chunk — force full rebuild
    }
    joined += part;
  }

  try {
    const parsed = JSON.parse(joined) as CompactCatalogRow[];
    return parsed.map(fromCompact);
  } catch {
    return null;
  }
}

function writeCatalogCache(items: CatalogItem[], cache: CacheLike): void {
  const serialized = JSON.stringify(items.map(toCompact));
  const chunks: string[] = [];
  for (let i = 0; i < serialized.length; i += MAX_CHUNK_CHARS) {
    chunks.push(serialized.slice(i, i + MAX_CHUNK_CHARS));
  }
  if (chunks.length === 0) chunks.push('[]');

  for (let i = 0; i < chunks.length; i++) {
    cache.put(`${CACHE_CHUNK_PREFIX}${i}`, chunks[i], CACHE_TTL_SEC);
  }
  cache.put(CACHE_META_KEY, JSON.stringify({ chunks: chunks.length }), CACHE_TTL_SEC);
}

export function invalidateCatalogCache(cache: CacheLike = defaultCache()): void {
  const metaRaw = cache.get(CACHE_META_KEY);
  if (metaRaw) {
    try {
      const meta = JSON.parse(metaRaw) as { chunks?: number };
      const count = meta.chunks ?? 0;
      for (let i = 0; i < count; i++) {
        cache.remove(`${CACHE_CHUNK_PREFIX}${i}`);
      }
    } catch {
      // ignore
    }
  }
  cache.remove(CACHE_META_KEY);
}

export function setCatalogItemActive(
  rowIndex: number,
  active: boolean,
  ss: SpreadsheetLike = getActiveSpreadsheet(),
  cache: CacheLike = defaultCache()
): void {
  const sheet = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE);
  if (!sheet) throw new Error('NOT_FOUND: Valuation Guide tab not found.');
  if (!Number.isInteger(rowIndex) || rowIndex < 2 || rowIndex > sheet.getLastRow()) {
    throw new Error('NOT_FOUND: Invalid catalog row index.');
  }
  // Ensure header exists for col L
  if (!sheet.getRange(1, 12, 1, 1).getValues()[0][0]) {
    sheet.getRange(1, 12, 1, 1).setValues([['Active']]);
  }
  sheet.getRange(rowIndex, 12, 1, 1).setValues([[active]]);
  invalidateCatalogCache(cache);
}

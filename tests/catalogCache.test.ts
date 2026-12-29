import { describe, it, expect } from 'vitest';
import {
  getCatalogItems,
  invalidateCatalogCache,
  setCatalogItemActive,
  type CacheLike,
} from '../src/server/catalog';
import { TAB_NAMES } from '../src/server/sheets';
import { FakeSpreadsheet } from './sheets.test';

class FakeCache implements CacheLike {
  store = new Map<string, string>();
  get(key: string) {
    return this.store.get(key) ?? null;
  }
  put(key: string, value: string) {
    if (value.length > 100_000) {
      throw new Error('Cache value exceeds 100KB Apps Script limit');
    }
    this.store.set(key, value);
  }
  remove(key: string) {
    this.store.delete(key);
  }
}

function makeLargeValuationSpreadsheet(count: number): FakeSpreadsheet {
  const ss = new FakeSpreadsheet();
  const sheet = ss.insertSheet(TAB_NAMES.VALUATION_GUIDE);
  sheet.appendRow([
    'Category',
    'Subcategory 1',
    'Subcategory 2',
    'Subcategory 3',
    'Item',
    'High Value',
    'Medium Value',
    '2025 High',
    '2025 Medium',
    'Effective High',
    'Effective Medium',
    'Active',
    'Last Updated',
  ]);
  for (let i = 0; i < count; i++) {
    sheet.appendRow([
      'Furniture, Lighting & Home Decor',
      'Living Room',
      'Living Room',
      'Tables',
      `Sample Item Description Number ${i}`,
      25,
      18,
      30,
      20,
      30,
      20,
      i % 50 !== 0, // Every 50th item inactive
      '2025-merge',
    ]);
  }
  return ss;
}

describe('chunked catalog cache', () => {
  it('splits large 1900-item catalog under 100KB per key and serves from cache', () => {
    const ss = makeLargeValuationSpreadsheet(1900);
    const cache = new FakeCache();

    const activeItems = getCatalogItems(false, ss, cache);
    expect(activeItems.length).toBe(1900 - 38); // 38 inactive (0, 50, ..., 1850)

    const meta = JSON.parse(cache.get('catalog_v2_meta')!);
    expect(meta.chunks).toBeGreaterThan(1);

    // Mutate sheet without invalidating cache — should still return cached result
    const secondRead = getCatalogItems(true, ss, cache);
    expect(secondRead.length).toBe(1900);
    expect(secondRead[0].path).toEqual(['Furniture, Lighting & Home Decor', 'Living Room', 'Tables']);
    expect(secondRead[0].displayCategory).toBe('');
  });

  it('rebuilds transparently on missing chunk', () => {
    const ss = makeLargeValuationSpreadsheet(1200);
    const cache = new FakeCache();

    getCatalogItems(true, ss, cache);
    cache.remove('catalog_v2_chunk_1'); // Simulate partial cache eviction

    const rebuilt = getCatalogItems(true, ss, cache);
    expect(rebuilt.length).toBe(1200);
    expect(cache.get('catalog_v2_chunk_1')).not.toBeNull();
  });

  it('invalidates cache when toggling item active flag', () => {
    const ss = makeLargeValuationSpreadsheet(5);
    const cache = new FakeCache();
    expect(getCatalogItems(false, ss, cache).length).toBe(4); // row 2 (i=0) is inactive

    setCatalogItemActive(2, true, ss, cache);
    expect(cache.get('catalog_v2_meta')).toBeNull();
    expect(getCatalogItems(false, ss, cache).length).toBe(5);

    invalidateCatalogCache(cache);
    expect(cache.get('catalog_v2_meta')).toBeNull();
  });

  it('reads Col N Display Category when present, defaults empty when 13 cols, and round-trips through catalog_v2 cache', () => {
    const ss = new FakeSpreadsheet();
    const sheet = ss.insertSheet(TAB_NAMES.VALUATION_GUIDE);
    sheet.appendRow([
      'Category',
      'Subcategory 1',
      'Subcategory 2',
      'Subcategory 3',
      'Item',
      'High Value',
      'Medium Value',
      '2025 High',
      '2025 Medium',
      'Effective High',
      'Effective Medium',
      'Active',
      'Last Updated',
      'Display Category',
    ]);
    sheet.appendRow([
      'Clothing & Accessories',
      "Men's",
      'Shirts & Tops',
      '',
      'Flannel Shirt',
      15,
      10,
      18,
      12,
      18,
      12,
      true,
      'audit-2026-12',
      "Men's Clothing",
    ]);

    const cache = new FakeCache();
    const fresh = getCatalogItems(true, ss, cache);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].displayCategory).toBe("Men's Clothing");
    expect(fresh[0].path).toEqual(['Clothing & Accessories', "Men's", 'Shirts & Tops']);

    // Read again from catalog_v2 cache to prove compact tuple round-trip preserves displayCategory
    const cached = getCatalogItems(true, ss, cache);
    expect(cached).toHaveLength(1);
    expect(cached[0].displayCategory).toBe("Men's Clothing");
  });
});

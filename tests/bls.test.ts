import { describe, it, expect } from 'vitest';
import { applyCpiRefresh, previewCpiRefresh } from '../src/server/bls';
import { TAB_NAMES } from '../src/server/sheets';
import type { CacheLike } from '../src/server/catalog';
import { FakeSpreadsheet } from './sheets.test';

class FakeCache implements CacheLike {
  map = new Map<string, string>();
  get(k: string) {
    return this.map.get(k) ?? null;
  }
  put(k: string, v: string) {
    this.map.set(k, v);
  }
  remove(k: string) {
    this.map.delete(k);
  }
}

function makeCatalogSheet() {
  const ss = new FakeSpreadsheet();
  const vg = ss.insertSheet(TAB_NAMES.VALUATION_GUIDE);
  vg.appendRow([
    'Category', 'Subcategory 1', 'Subcategory 2', 'Subcategory 3', 'Item',
    'High Value', 'Medium Value', '2025 High', '2025 Medium',
    'Effective High', 'Effective Medium', 'Active', 'Last Updated',
  ]);
  vg.appendRow(['Furniture', 'Living', 'Living', 'Living', 'End Table', 25, 18, 25, 18, 25, 18, true, '2025-merge']);
  vg.appendRow(['Electronics', 'Audio', 'Audio', 'Audio', 'Speaker', 50, 35, 50, 35, 50, 35, true, '2025-merge']);
  return ss;
}

describe('BLS CPI-U refresh', () => {
  it('holds and requests manual pct on BLS API error', () => {
    const ss = makeCatalogSheet();
    const cache = new FakeCache();
    const res = previewCpiRefresh(2025, 2026, ['Electronics'], null, {
      ss,
      cache,
      http: {
        fetch: () => ({
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ status: 'REQUEST_NOT_PROCESSED' }),
        }),
      },
    });
    expect(res.ok).toBe(false);
    expect(res.items).toEqual([]);
    expect(res.errorMessage).toMatch(/manual CPI %/i);
  });

  it('previews and applies manual CPI % while excluding chosen categories', () => {
    const ss = makeCatalogSheet();
    const cache = new FakeCache();
    const preview = previewCpiRefresh(2025, 2026, ['Electronics'], 4, { ss, cache });
    expect(preview.ok).toBe(true);
    expect(preview.affectedCount).toBe(1);
    expect(preview.items[0].item).toBe('End Table');
    expect(preview.items[0].proposedHigh).toBe(26);

    const applied = applyCpiRefresh(preview.items, 2026, {
      ss,
      cache,
      getLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    });
    expect(applied.updatedCount).toBe(1);
    const vg = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE)!;
    expect(vg.rows[1][9]).toBe(26);
    expect(vg.rows[1][12]).toBe('cpi-2026');
    expect(vg.rows[2][9]).toBe(50); // Electronics untouched
  });
});

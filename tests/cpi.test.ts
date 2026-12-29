import { describe, it, expect } from 'vitest';
import { computeCpiRatio, previewCpiUpdates } from '../src/shared/cpi';
import type { CatalogItem } from '../src/shared/types';

function makeCatalogItem(overrides: Partial<CatalogItem>): CatalogItem {
  return {
    rowIndex: overrides.rowIndex ?? 2,
    category: overrides.category ?? 'Clothing',
    sub1: '',
    sub2: '',
    sub3: '',
    path: [overrides.category ?? 'Clothing'],
    displayCategory: overrides.displayCategory ?? '',
    item: overrides.item ?? 'Sweater',
    highValue: 15,
    mediumValue: 8,
    high2025: 15,
    medium2025: 8,
    effectiveHigh: overrides.effectiveHigh ?? 15,
    effectiveMedium: overrides.effectiveMedium ?? 8,
    active: overrides.active ?? true,
    lastUpdated: '2026-01-01',
    ...overrides,
  };
}

describe('computeCpiRatio', () => {
  it('computes annual average ratio from M01-M12 monthly values and ignores non-monthly rows', () => {
    const series = [
      { year: '2025', period: 'M01', value: '300.0' },
      { year: '2025', period: 'M02', value: '302.0' },
      { year: '2025', period: 'M13', value: '999.0' }, // annual summary row must be ignored
      { year: '2026', period: 'M01', value: '315.0' },
      { year: '2026', period: 'M02', value: '317.1' },
    ];
    // 2025 avg = 301.0, 2026 avg = 316.05 -> ratio = 316.05 / 301.0 = 1.05
    expect(computeCpiRatio(series, 2025, 2026)).toBeCloseTo(1.05, 6);
  });

  it('throws clear errors when baseYear or targetYear has no monthly values or baseAvg <= 0', () => {
    const series = [{ year: '2025', period: 'M01', value: '300.0' }];
    expect(() => computeCpiRatio(series, 2025, 2026)).toThrow(/2026/);
    expect(() => computeCpiRatio(series, 2024, 2025)).toThrow(/2024/);
    expect(() =>
      computeCpiRatio(
        [
          { year: '2025', period: 'M01', value: '0' },
          { year: '2026', period: 'M01', value: '300' },
        ],
        2025,
        2026
      )
    ).toThrow(/base/i);
  });
});

describe('previewCpiUpdates', () => {
  it('computes upward-only rounded updates, skips inactive items and excluded categories', () => {
    const items: CatalogItem[] = [
      makeCatalogItem({
        rowIndex: 2,
        category: 'Clothing',
        item: 'Coat',
        effectiveHigh: 40,
        effectiveMedium: 20,
      }),
      makeCatalogItem({
        rowIndex: 3,
        category: 'Electronics',
        item: 'Laptop',
        effectiveHigh: 500,
        effectiveMedium: 250,
      }),
      makeCatalogItem({
        rowIndex: 4,
        category: 'Clothing',
        item: 'Archived',
        effectiveHigh: 20,
        effectiveMedium: 10,
        active: false,
      }),
      makeCatalogItem({
        rowIndex: 5,
        category: 'Household',
        item: 'Cheap Pen',
        effectiveHigh: 0.1,
        effectiveMedium: 0.05,
      }),
    ];

    // 3.5% increase:
    // Coat: 40 * 1.035 = 41.4, 20 * 1.035 = 20.7 -> included
    // Laptop: excluded category -> skipped
    // Archived: inactive -> skipped
    // Cheap Pen: 0.1 * 1.035 = 0.1035 -> round2 = 0.10 (unchanged), 0.05 * 1.035 = 0.05175 -> round2 = 0.05 (unchanged) -> skipped
    const preview = previewCpiUpdates(items, 3.5, ['electronics']);
    expect(preview).toEqual([
      {
        rowIndex: 2,
        category: 'Clothing',
        item: 'Coat',
        currentHigh: 40,
        proposedHigh: 41.4,
        currentMedium: 20,
        proposedMedium: 20.7,
      },
    ]);
  });

  it('never proposes downward adjustments on negative pctIncrease', () => {
    const items = [
      makeCatalogItem({
        rowIndex: 2,
        effectiveHigh: 40,
        effectiveMedium: 20,
      }),
    ];
    expect(previewCpiUpdates(items, -5, [])).toEqual([]);
  });
});

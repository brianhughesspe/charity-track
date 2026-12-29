import { describe, it, expect } from 'vitest';
import { matchBulkListToCatalog, parseBulkLines } from '../src/shared/bulkMatcher';
import type { CatalogItem } from '../src/shared/types';

const SAMPLE_CATALOG: CatalogItem[] = [
  {
    rowIndex: 2,
    category: 'Clothing, Footwear & Accessories',
    sub1: "Men's Clothing",
    sub2: 'Shirts',
    sub3: 'Shirts',
    path: ['Clothing, Footwear & Accessories', "Men's Clothing", 'Shirts'],
    displayCategory: '',
    item: 'Dress Shirt',
    highValue: 16,
    mediumValue: 10,
    high2025: 18,
    medium2025: 12,
    effectiveHigh: 18,
    effectiveMedium: 12,
    active: true,
    lastUpdated: '2025-merge',
  },
  {
    rowIndex: 3,
    category: 'Furniture, Lighting & Home Decor',
    sub1: 'Furniture',
    sub2: 'Living Room',
    sub3: 'Living Room',
    path: ['Furniture, Lighting & Home Decor', 'Furniture', 'Living Room'],
    displayCategory: '',
    item: 'End Table',
    highValue: 25,
    mediumValue: 18,
    high2025: 25,
    medium2025: 18,
    effectiveHigh: 25,
    effectiveMedium: 18,
    active: true,
    lastUpdated: '2025-merge',
  },
  {
    rowIndex: 4,
    category: 'Books, Movies & Music',
    sub1: 'Books',
    sub2: 'Books',
    sub3: 'Books',
    path: ['Books, Movies & Music', 'Books'],
    displayCategory: '',
    item: 'Hardcover',
    highValue: 10,
    mediumValue: 6,
    high2025: 11.34,
    medium2025: 7.94,
    effectiveHigh: 11.34,
    effectiveMedium: 7.94,
    active: true,
    lastUpdated: '2025-merge',
  },
];

describe('bulkMatcher', () => {
  it('parses freeform quantities, bullets, CSV rows, and quality overrides', () => {
    const parsed = parseBulkLines(`Item, Qty, Quality
- 3 men's dress shirts
End Table x2 (medium)
4 hardcover books
Vintage Synthesizer`);

    expect(parsed).toEqual([
      { rawLine: "- 3 men's dress shirts", itemQuery: "men's dress shirts", quantity: 3, qualityOverride: undefined },
      { rawLine: 'End Table x2 (medium)', itemQuery: 'End Table', quantity: 2, qualityOverride: 'Medium' },
      { rawLine: '4 hardcover books', itemQuery: 'hardcover books', quantity: 4, qualityOverride: undefined },
      { rawLine: 'Vintage Synthesizer', itemQuery: 'Vintage Synthesizer', quantity: 1, qualityOverride: undefined },
    ]);
  });

  it('auto-matches items against Valuation Guide and flags unknown items as custom', () => {
    const rows = matchBulkListToCatalog(
      "3 men's dress shirts\nEnd Table x2 (medium)\n4 hardcover books\nVintage Synthesizer",
      SAMPLE_CATALOG,
      'High'
    );

    expect(rows[0].selectedItem?.item).toBe('Dress Shirt');
    expect(rows[0].category).toBe("Clothing, Footwear & Accessories › Men's Clothing › Shirts");
    expect(rows[0].quantity).toBe(3);
    expect(rows[0].unitFmv).toBe(18);
    expect(rows[0].confidence).toBe('matched');

    expect(rows[1].selectedItem?.item).toBe('End Table');
    expect(rows[1].quantity).toBe(2);
    expect(rows[1].quality).toBe('Medium');
    expect(rows[1].unitFmv).toBe(18);

    expect(rows[2].selectedItem?.item).toBe('Hardcover');
    expect(rows[2].quantity).toBe(4);
    expect(rows[2].unitFmv).toBe(11.34);

    expect(rows[3].confidence).toBe('custom');
    expect(rows[3].selectedItem).toBeNull();
    expect(rows[3].itemName).toBe('Vintage Synthesizer');
  });

  it('populates matched category with concise displayCategory and matches displayCategory tokens', () => {
    const withDisplay = SAMPLE_CATALOG.map((item) =>
      item.rowIndex === 2
        ? {
            ...item,
            category: 'Home',
            sub1: 'Kitchen',
            sub2: '',
            sub3: '',
            path: ['Home', 'Kitchen'],
            displayCategory: 'Small Appliances',
            item: 'Air Fryer',
          }
        : item
    );
    const rows = matchBulkListToCatalog('Small Appliances Air Fryer', withDisplay, 'High');
    expect(rows[0].selectedItem?.rowIndex).toBe(2);
    expect(rows[0].category).toBe('Small Appliances');
    expect(rows[0].confidence).toBe('matched');
  });
});

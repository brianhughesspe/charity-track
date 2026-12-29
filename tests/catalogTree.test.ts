import { describe, it, expect } from 'vitest';
import {
  formatCatalogPath,
  normalizeCatalogPath,
  buildCatalogTree,
  searchCatalogItems,
} from '../src/shared/catalogTree';
import type { CatalogItem } from '../src/shared/types';

function makeItem(overrides: Partial<CatalogItem>): CatalogItem {
  const category = overrides.category ?? 'Clothing';
  const sub1 = overrides.sub1 ?? '';
  const sub2 = overrides.sub2 ?? '';
  const sub3 = overrides.sub3 ?? '';
  return {
    rowIndex: overrides.rowIndex ?? 2,
    category,
    sub1,
    sub2,
    sub3,
    path: overrides.path ?? normalizeCatalogPath(category, sub1, sub2, sub3),
    item: overrides.item ?? 'Shirt',
    highValue: 10,
    mediumValue: 5,
    high2025: 12,
    medium2025: 6,
    effectiveHigh: 12,
    effectiveMedium: 6,
    active: overrides.active ?? true,
    lastUpdated: '2026-01-01',
    ...overrides,
  };
}

describe('normalizeCatalogPath', () => {
  it('trims non-empty segments and collapses consecutive duplicates case-insensitively', () => {
    expect(
      normalizeCatalogPath('Clothing', 'Accessories', 'Accessories', 'Accessories')
    ).toEqual(['Clothing', 'Accessories']);

    expect(
      normalizeCatalogPath('  Home  ', 'kitchen', 'KITCHEN', '  ')
    ).toEqual(['Home', 'kitchen']);
  });

  it('keeps non-consecutive identical segments', () => {
    expect(normalizeCatalogPath('Home', 'Kitchen', 'Home', '')).toEqual([
      'Home',
      'Kitchen',
      'Home',
    ]);
  });

  it('formatCatalogPath joins normalized segments with " › " and falls back when path is empty or blank', () => {
    expect(
      formatCatalogPath(
        makeItem({
          category: 'Housekeeping',
          sub1: 'Fans',
          sub2: 'Fans',
          sub3: 'Fans',
          item: 'Ceiling',
        })
      )
    ).toBe('Housekeeping › Fans');
    expect(
      formatCatalogPath(
        makeItem({
          category: 'Books',
          sub1: '',
          sub2: '',
          sub3: '',
          path: ['', '   '],
          item: 'Hardcover',
        })
      )
    ).toBe('Books');
    expect(
      formatCatalogPath(
        makeItem({
          category: 'Clothing',
          sub1: "Men's",
          sub2: "Men's",
          path: ['Clothing', "Men's", "MEN'S"],
          item: 'Shirt',
        })
      )
    ).toBe("Clothing › Men's");
  });
});

describe('buildCatalogTree', () => {
  it('excludes inactive items, sorts alphabetically, and computes recursive totalItemCount', () => {
    const items: CatalogItem[] = [
      makeItem({ rowIndex: 2, category: 'Home', sub1: 'Kitchen', item: 'Toaster' }),
      makeItem({ rowIndex: 3, category: 'Clothing', sub1: 'Men', item: 'Jacket' }),
      makeItem({ rowIndex: 4, category: 'Clothing', sub1: 'Men', item: 'Coat' }),
      makeItem({ rowIndex: 5, category: 'Clothing', sub1: 'Accessories', sub2: 'Accessories', item: 'Belt' }),
      makeItem({ rowIndex: 6, category: 'Clothing', sub1: 'Men', item: 'Archived Hat', active: false }),
    ];

    const tree = buildCatalogTree(items);
    expect(tree.name).toBe('All Categories');
    expect(tree.path).toEqual([]);
    expect(tree.totalItemCount).toBe(4);
    expect(tree.children.map((c) => c.name)).toEqual(['Clothing', 'Home']);

    const clothing = tree.children[0];
    expect(clothing.totalItemCount).toBe(3);
    expect(clothing.children.map((c) => c.name)).toEqual(['Accessories', 'Men']);
    expect(clothing.children[1].items.map((i) => i.item)).toEqual(['Coat', 'Jacket']);
  });
});

describe('searchCatalogItems', () => {
  const items: CatalogItem[] = [
    makeItem({ rowIndex: 2, category: 'Clothing', sub1: 'Men', item: 'Coat' }),
    makeItem({ rowIndex: 3, category: 'Home', sub1: 'Entryway', item: 'Coat Rack' }),
    makeItem({ rowIndex: 4, category: 'Clothing', sub1: 'Women', item: 'Winter Coat' }),
    makeItem({ rowIndex: 5, category: 'Clothing', sub1: 'Coats', item: 'Hanger' }),
    makeItem({ rowIndex: 6, category: 'Clothing', sub1: 'Men', item: 'Inactive Coat', active: false }),
  ];

  it('excludes inactive items and supports multi-token case-insensitive matching across item, category, and path', () => {
    const res = searchCatalogItems(items, 'clothing winter');
    expect(res.map((i) => i.item)).toEqual(['Winter Coat']);
  });

  it('ranks exact and startsWith item matches above substring and path matches', () => {
    const res = searchCatalogItems(items, 'coat');
    expect(res.map((i) => i.item)).toEqual(['Coat', 'Coat Rack', 'Winter Coat', 'Hanger']);
  });

  it('respects the limit parameter and defaults to 50', () => {
    const many = Array.from({ length: 70 }, (_, idx) =>
      makeItem({ rowIndex: idx + 2, item: `Shirt ${idx}` })
    );
    expect(searchCatalogItems(many, 'shirt')).toHaveLength(50);
    expect(searchCatalogItems(many, 'shirt', 10)).toHaveLength(10);
  });
});

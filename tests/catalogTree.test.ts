import { describe, it, expect } from 'vitest';
import {
  buildCatalogMatchIndex,
  findCatalogMatchForDonation,
  formatCatalogDisplayCategory,
  formatCatalogPath,
  normalizeCatalogPath,
  buildCatalogTree,
  searchCatalogItems,
  suggestDisplayCategory,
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
    displayCategory: overrides.displayCategory ?? '',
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

  it('matches multi-token queries spanning displayCategory and item name', () => {
    const withDisplay: CatalogItem[] = [
      makeItem({
        rowIndex: 10,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        displayCategory: "Men's Clothing",
        item: 'Dress Shirt',
      }),
      makeItem({
        rowIndex: 11,
        category: 'Clothing & Accessories',
        sub1: "Boys'",
        sub2: 'Shirts & Tops',
        displayCategory: "Boys' Clothing",
        item: 'Dress Shirt',
      }),
      makeItem({
        rowIndex: 12,
        category: 'Bedding & Linens',
        sub1: 'Sheets & Pillowcases',
        displayCategory: 'Bedding & Linens',
        item: 'Fitted Sheet (Queen)',
      }),
    ];
    const res = searchCatalogItems(withDisplay, "men's dress shirt");
    expect(res.map((i) => i.rowIndex)).toEqual([10]);

    const bedding = searchCatalogItems(withDisplay, 'bedding queen');
    expect(bedding.map((i) => i.rowIndex)).toEqual([12]);
  });

  it('normalizes curly/straight apostrophes, missing apostrophes, plurals, hyphens, and whole-token synonyms without false substring hits', () => {
    const catalog: CatalogItem[] = [
      makeItem({
        rowIndex: 30,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        displayCategory: "Women's Clothing",
        item: 'Blouse / Dress Shirt',
      }),
      makeItem({
        rowIndex: 31,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        displayCategory: "Women's Clothing",
        item: 'T-Shirt',
      }),
      makeItem({
        rowIndex: 32,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Pants & Shorts',
        displayCategory: "Men's Clothing",
        item: 'Jeans',
      }),
      makeItem({
        rowIndex: 33,
        category: 'Furniture & Home Decor',
        sub1: 'Living & Dining Furniture',
        displayCategory: 'Furniture & Decor',
        item: 'Sofa / Loveseat',
      }),
      makeItem({
        rowIndex: 34,
        category: 'Computers & Office',
        sub1: 'Computers & Tablets',
        displayCategory: 'Computers & Office',
        item: 'Laptop (Standard)',
      }),
      makeItem({
        rowIndex: 35,
        category: 'Clothing & Accessories',
        sub1: "Boys'",
        sub2: 'Outerwear',
        displayCategory: "Boys' Clothing",
        item: 'Winter Coat',
      }),
    ];

    // Curly smart apostrophe from iOS/Android keyboard
    expect(searchCatalogItems(catalog, 'women\u2019s shirt').map((i) => i.rowIndex)).toEqual([30, 31]);
    // Missing apostrophe + plural
    expect(searchCatalogItems(catalog, 'womens shirts').map((i) => i.rowIndex)).toEqual([30, 31]);
    // Singular woman's
    expect(searchCatalogItems(catalog, "woman's shirt").map((i) => i.rowIndex)).toEqual([30, 31]);
    // Everyday synonym: ladies -> women (direct Blouse ranks ahead of synonym T-Shirt)
    expect(searchCatalogItems(catalog, 'ladies blouse').map((i) => i.rowIndex)).toEqual([30, 31]);
    // Hyphenless tshirt (direct T-Shirt ranks ahead of synonym Dress Shirt)
    expect(searchCatalogItems(catalog, 'womens tshirt').map((i) => i.rowIndex)).toEqual([31, 30]);
    // Missing apostrophe mens jeans
    expect(searchCatalogItems(catalog, 'mens jeans').map((i) => i.rowIndex)).toEqual([32]);
    // Synonym couch -> sofa
    expect(searchCatalogItems(catalog, 'couch').map((i) => i.rowIndex)).toEqual([33]);
    // Synonym kids -> boys/girls/baby/toddler
    expect(searchCatalogItems(catalog, 'kids coat').map((i) => i.rowIndex)).toEqual([35]);
    // Whole-token synonym safety: "top" MUST NOT match "Laptop (Standard)"
    expect(searchCatalogItems(catalog, 'top').map((i) => i.rowIndex)).not.toContain(34);

    // Hyphenated queries against space-separated and joined items, singular/plural & short plurals, punctuation-only
    const edgeCatalog: CatalogItem[] = [
      makeItem({ rowIndex: 40, category: 'Clothing & Accessories', sub1: "Men's", displayCategory: "Men's Clothing", item: 'Long Sleeve Shirt' }),
      makeItem({ rowIndex: 41, category: 'Furniture & Home Decor', displayCategory: 'Furniture & Decor', item: 'End Table' }),
      makeItem({ rowIndex: 42, category: 'Luggage & Bags', displayCategory: 'Luggage & Bags', item: 'Backpack' }),
      makeItem({ rowIndex: 43, category: 'Kitchen & Dining', displayCategory: 'Kitchen & Dining', item: 'Wine Glass' }),
      makeItem({ rowIndex: 44, category: 'Electronics', displayCategory: 'Electronics', item: 'Flat-Screen TV (55"+)' }),
      makeItem({ rowIndex: 45, category: 'Baby & Kids Gear', displayCategory: 'Baby Gear', item: 'Child Car Seat' }),
      makeItem({ rowIndex: 46, category: 'Clothing & Accessories', sub1: 'Accessories', displayCategory: 'Clothing Accessories', item: 'Belt' }),
    ];
    expect(searchCatalogItems(edgeCatalog, 'long-sleeve').map((i) => i.rowIndex)).toEqual([40]);
    expect(searchCatalogItems(edgeCatalog, 'end-table').map((i) => i.rowIndex)).toEqual([41]);
    expect(searchCatalogItems(edgeCatalog, 'back-pack').map((i) => i.rowIndex)).toEqual([42]);
    expect(searchCatalogItems(edgeCatalog, 'wine glasses').map((i) => i.rowIndex)).toEqual([43]);
    expect(searchCatalogItems(edgeCatalog, 'tvs').map((i) => i.rowIndex)).toEqual([44]);
    expect(searchCatalogItems(edgeCatalog, 'kids car seat').map((i) => i.rowIndex)).toEqual([45]);
    expect(searchCatalogItems(edgeCatalog, 'accessory')[0]?.rowIndex).toBe(46);
    expect(searchCatalogItems(edgeCatalog, '---')).toEqual([]);
    expect(searchCatalogItems(edgeCatalog, '???')).toEqual([]);
  });

  it('supports bidirectional everyday clothing and household synonyms (e.g., blouse <-> shirt)', () => {
    const catalog: CatalogItem[] = [
      makeItem({
        rowIndex: 50,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        displayCategory: "Women's Clothing",
        item: 'Dress Shirt',
      }),
      makeItem({
        rowIndex: 51,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Outerwear',
        displayCategory: "Women's Clothing",
        item: 'Winter Coat',
      }),
      makeItem({
        rowIndex: 52,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Pants & Shorts',
        displayCategory: "Men's Clothing",
        item: 'Dress Pants',
      }),
      makeItem({
        rowIndex: 53,
        category: 'Clothing & Accessories',
        sub1: "Boys'",
        sub2: 'Sweaters & Sweatshirts',
        displayCategory: "Boys' Clothing",
        item: 'Sweatshirt',
      }),
      makeItem({
        rowIndex: 54,
        category: 'Clothing & Accessories',
        sub1: 'Baby & Toddler',
        sub2: 'Sleepwear',
        displayCategory: 'Baby & Toddler Clothing',
        item: 'Baby Sleeper',
      }),
    ];

    expect(searchCatalogItems(catalog, "women's blouses").map((i) => i.rowIndex)).toEqual([50]);
    expect(searchCatalogItems(catalog, 'womens jacket').map((i) => i.rowIndex)).toEqual([51]);
    expect(searchCatalogItems(catalog, 'mens slacks').map((i) => i.rowIndex)).toEqual([52]);
    expect(searchCatalogItems(catalog, 'mens trousers').map((i) => i.rowIndex)).toEqual([52]);
    expect(searchCatalogItems(catalog, 'kids hoodie').map((i) => i.rowIndex)).toEqual([53]);
    expect(searchCatalogItems(catalog, 'infant sleeper').map((i) => i.rowIndex)).toEqual([54]);

    // Direct item token beats synonym even when alphabetically later ("Silk Blouse" beats "Dress Shirt")
    const withDirectBlouse = [
      ...catalog,
      makeItem({
        rowIndex: 55,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        displayCategory: "Women's Clothing",
        item: 'Silk Blouse',
      }),
    ];
    expect(searchCatalogItems(withDirectBlouse, 'ladies blouse').map((i) => i.rowIndex)).toEqual([55, 50]);

    // Direct full-path match beats synonym displayCategory match even when displayCategory omits sub1
    const directVsSynDisplay: CatalogItem[] = [
      makeItem({
        rowIndex: 60,
        category: 'Clothing',
        sub1: "Women's",
        displayCategory: 'Clothing',
        item: 'Winter Coat',
      }),
      makeItem({
        rowIndex: 61,
        category: 'Clothing',
        sub1: "Women's",
        displayCategory: "Women's Clothing",
        item: 'Rain Jacket',
      }),
    ];
    expect(searchCatalogItems(directVsSynDisplay, "women's coat").map((i) => i.rowIndex)).toEqual([60, 61]);
    expect(searchCatalogItems(directVsSynDisplay, '', 0)).toEqual([]);
    expect(searchCatalogItems(directVsSynDisplay, '   ', 1).map((i) => i.rowIndex)).toEqual([60]);

    // Compound everyday synonyms: robe <-> bathrobe, bookcase <-> bookshelf, luggage <-> suitcase, pjs -> pajamas
    const compoundCatalog: CatalogItem[] = [
      makeItem({
        rowIndex: 70,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Activewear & Sleepwear',
        displayCategory: "Women's Clothing",
        item: 'Bathrobe',
      }),
      makeItem({
        rowIndex: 71,
        category: 'Furniture & Home Decor',
        sub1: 'Storage',
        displayCategory: 'Furniture & Decor',
        item: 'Bookshelf',
      }),
      makeItem({
        rowIndex: 72,
        category: 'Luggage & Bags',
        displayCategory: 'Luggage & Bags',
        item: 'Carry-On Spinner Suitcase',
      }),
      makeItem({
        rowIndex: 73,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Activewear & Sleepwear',
        displayCategory: "Women's Clothing",
        item: 'Pajamas',
      }),
    ];
    expect(searchCatalogItems(compoundCatalog, "women's robe").map((i) => i.rowIndex)).toEqual([70]);
    expect(searchCatalogItems(compoundCatalog, 'bookcase').map((i) => i.rowIndex)).toEqual([71]);
    expect(searchCatalogItems(compoundCatalog, 'luggage').map((i) => i.rowIndex)).toEqual([72]);
    expect(searchCatalogItems(compoundCatalog, 'womens pjs').map((i) => i.rowIndex)).toEqual([73]);

    // -ie / -ies plural stemming preserves mid-typing prefixes and matches singular -ie catalog items
    const ieCatalog: CatalogItem[] = [
      makeItem({ rowIndex: 80, category: 'Clothing & Accessories', sub1: "Men's", displayCategory: "Men's Clothing", item: 'Hoodie' }),
      makeItem({ rowIndex: 81, category: 'Clothing & Accessories', sub1: 'Baby & Toddler', displayCategory: 'Baby & Toddler Clothing', item: 'Infant Onesie / Bodysuit' }),
      makeItem({ rowIndex: 82, category: 'Clothing & Accessories', sub1: 'Accessories', displayCategory: 'Clothing Accessories', item: 'Beanie' }),
      makeItem({ rowIndex: 83, category: 'Clothing & Accessories', sub1: "Men's", displayCategory: "Men's Clothing", item: 'Necktie' }),
      makeItem({ rowIndex: 84, category: 'Books, Movies & Music', sub1: 'Movies', displayCategory: 'Books, Movies & Music', item: 'Movie (DVD)' }),
    ];
    expect(searchCatalogItems(ieCatalog, "men's hoodies").map((i) => i.rowIndex)).toEqual([80]);
    expect(searchCatalogItems(ieCatalog, 'hoody').map((i) => i.rowIndex)).toEqual([80]);
    expect(searchCatalogItems(ieCatalog, 'hoodi').map((i) => i.rowIndex)).toEqual([80]);
    expect(searchCatalogItems(ieCatalog, 'onesies').map((i) => i.rowIndex)).toEqual([81]);
    expect(searchCatalogItems(ieCatalog, 'beanies').map((i) => i.rowIndex)).toEqual([82]);
    expect(searchCatalogItems(ieCatalog, 'neckties').map((i) => i.rowIndex)).toEqual([83]);
    expect(searchCatalogItems(ieCatalog, 'movies').map((i) => i.rowIndex)).toEqual([84]);
  });
});

describe('displayCategory helpers and matching', () => {
  it('formatCatalogDisplayCategory prefers explicit displayCategory and falls back to normalized path', () => {
    expect(
      formatCatalogDisplayCategory(
        makeItem({
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Flannel Shirt',
        })
      )
    ).toBe("Men's Clothing");

    expect(
      formatCatalogDisplayCategory(
        makeItem({
          category: 'Housekeeping',
          sub1: 'Fans',
          displayCategory: '   ',
          item: 'Box Fan',
        })
      )
    ).toBe('Housekeeping › Fans');
  });

  it('suggestDisplayCategory maps clothing, gaming, decor, and default categories cleanly', () => {
    expect(suggestDisplayCategory('Clothing & Accessories', "Men's", 'Shirts & Tops')).toBe(
      "Men's Clothing"
    );
    expect(suggestDisplayCategory('Clothing & Accessories', "Women's", 'Outerwear')).toBe(
      "Women's Clothing"
    );
    expect(suggestDisplayCategory('Clothing & Accessories', "Boys'", 'Pants & Shorts')).toBe(
      "Boys' Clothing"
    );
    expect(suggestDisplayCategory('Clothing & Accessories', "Girls'")).toBe("Girls' Clothing");
    expect(suggestDisplayCategory('Clothing & Accessories', 'Baby & Toddler')).toBe(
      'Baby & Toddler Clothing'
    );
    expect(suggestDisplayCategory('Clothing & Accessories', 'Maternity')).toBe(
      'Maternity Clothing'
    );
    expect(suggestDisplayCategory('Clothing & Accessories', 'Footwear')).toBe('Footwear');
    expect(suggestDisplayCategory('Clothing & Accessories', 'Accessories')).toBe(
      'Clothing Accessories'
    );
    expect(suggestDisplayCategory('Toys, Hobbies & Gaming', 'Video Gaming')).toBe('Video Gaming');
    expect(suggestDisplayCategory('Furniture & Home Decor', 'Lighting')).toBe('Furniture & Decor');
    expect(suggestDisplayCategory('Baby & Kids Gear', 'Strollers')).toBe('Baby Gear');
    expect(suggestDisplayCategory('Lawn, Garden & Patio', 'Grills')).toBe('Lawn & Patio');
    expect(suggestDisplayCategory('Toys, Hobbies & Gaming', 'Board Games')).toBe('Toys & Hobbies');
    expect(suggestDisplayCategory('Kitchen & Dining', 'Small Appliances')).toBe('Kitchen & Dining');
  });

  it('findCatalogMatchForDonation matches displayCategory|itemName active-first without ambiguity', () => {
    const mens = makeItem({
      rowIndex: 20,
      category: 'Clothing & Accessories',
      sub1: "Men's",
      sub2: 'Shirts & Tops',
      displayCategory: "Men's Clothing",
      item: 'Dress Shirt',
      effectiveHigh: 18,
    });
    const boys = makeItem({
      rowIndex: 21,
      category: 'Clothing & Accessories',
      sub1: "Boys'",
      sub2: 'Shirts & Tops',
      displayCategory: "Boys' Clothing",
      item: 'Dress Shirt',
      effectiveHigh: 10,
    });
    const inactiveMens = makeItem({
      rowIndex: 22,
      category: 'Clothing',
      sub1: "Men's",
      displayCategory: "Men's Clothing",
      item: 'Dress Shirt',
      active: false,
      effectiveHigh: 15,
    });

    const index = buildCatalogMatchIndex([inactiveMens, mens, boys]);

    expect(
      findCatalogMatchForDonation(index, {
        itemName: 'Dress Shirt',
        category: "Men's Clothing",
      })?.rowIndex
    ).toBe(20);

    expect(
      findCatalogMatchForDonation(index, {
        itemName: 'Dress Shirt',
        category: "Boys' Clothing",
      })?.rowIndex
    ).toBe(21);

    // Ambiguous top-level category without FMV still returns null
    expect(
      findCatalogMatchForDonation(index, {
        itemName: 'Dress Shirt',
        category: 'Clothing & Accessories',
      })
    ).toBeNull();

    // Custom blank-category item is not hijacked
    expect(
      findCatalogMatchForDonation(index, {
        itemName: 'Dress Shirt',
        category: '',
        isCustom: true,
      })
    ).toBeNull();
  });
});

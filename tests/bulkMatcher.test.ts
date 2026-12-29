import { describe, it, expect } from 'vitest';
import {
  matchBulkListToCatalog,
  parseBulkLines,
  stripBulkStopWords,
} from '../src/shared/bulkMatcher';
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

  it('matches curly apostrophes, missing apostrophes, hyphenated forms, and bidirectional synonyms like womens blouses', () => {
    const richCatalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 10,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Casual Shirt',
        effectiveHigh: 12,
        effectiveMedium: 8,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 11,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'T-Shirt',
        effectiveHigh: 8,
        effectiveMedium: 5,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 12,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Sweaters',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Sweaters'],
        displayCategory: "Women's Clothing",
        item: 'Sweater',
        effectiveHigh: 15,
        effectiveMedium: 10,
      },
      {
        ...SAMPLE_CATALOG[1],
        rowIndex: 13,
        category: 'Furniture & Home Decor',
        sub1: 'Living Room',
        sub2: '',
        sub3: '',
        path: ['Furniture & Home Decor', 'Living Room'],
        displayCategory: 'Furniture & Decor',
        item: 'Sofa',
        effectiveHigh: 200,
        effectiveMedium: 120,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 14,
        category: 'Electronics',
        sub1: 'TV & Video',
        sub2: '',
        sub3: '',
        path: ['Electronics', 'TV & Video'],
        displayCategory: 'Electronics',
        item: 'Flat-Screen TV (55"+)',
        effectiveHigh: 180,
        effectiveMedium: 125,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 15,
        category: 'Clothing & Accessories',
        sub1: "Boys'",
        sub2: 'Outerwear',
        sub3: '',
        path: ['Clothing & Accessories', "Boys'", 'Outerwear'],
        displayCategory: "Boys' Clothing",
        item: 'Winter Coat',
        effectiveHigh: 22,
        effectiveMedium: 14,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 16,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'Long Sleeve Shirt',
        effectiveHigh: 14,
        effectiveMedium: 9,
      },
    ];

    const rows = matchBulkListToCatalog(
      [
        '3 women\u2019s blouses',
        'couch',
        'ladies cardigan',
        '2 tvs',
        'kids jacket',
        'long-sleeve shirt',
        'womens t-shirts x2',
      ].join('\n'),
      richCatalog,
      'High'
    );

    // "women's blouses" matches Women's Shirt items (not custom!) and lists alternate women's shirts
    expect(rows[0].selectedItem).not.toBeNull();
    expect(rows[0].selectedItem?.displayCategory).toBe("Women's Clothing");
    expect(rows[0].candidates.map((c) => c.item.rowIndex)).toContain(10);
    expect(rows[0].quantity).toBe(3);

    // "couch" -> Sofa
    expect(rows[1].selectedItem?.rowIndex).toBe(13);
    expect(rows[1].confidence).toBe('matched');

    // "ladies cardigan" -> Women's Sweater
    expect(rows[2].selectedItem?.rowIndex).toBe(12);

    // "2 tvs" -> Flat-Screen TV
    expect(rows[3].selectedItem?.rowIndex).toBe(14);
    expect(rows[3].quantity).toBe(2);

    // "kids jacket" -> Boys' Winter Coat
    expect(rows[4].selectedItem?.rowIndex).toBe(15);

    // "long-sleeve shirt" -> Long Sleeve Shirt
    expect(rows[5].selectedItem?.rowIndex).toBe(16);

    // "womens t-shirts x2" -> Women's T-Shirt
    expect(rows[6].selectedItem?.rowIndex).toBe(11);
    expect(rows[6].quantity).toBe(2);
  });

  it('ranks direct matches ahead of synonym matches and preserves weak alternate guesses without auto-selecting below 0.40', () => {
    const catalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 20,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Blouse',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 21,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Shirt',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 22,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'Formal Tuxedo Dress Shirt',
      },
    ];

    const directVsSyn = matchBulkListToCatalog("women's blouses", catalog, 'High');
    expect(directVsSyn[0].selectedItem?.rowIndex).toBe(20);
    expect(directVsSyn[0].candidates.map((c) => c.item.rowIndex)).toContain(21);
    // Ensure candidates are deduplicated by rowIndex
    const uniqueIds = new Set(directVsSyn[0].candidates.map((c) => c.item.rowIndex));
    expect(uniqueIds.size).toBe(directVsSyn[0].candidates.length);

    // Weak partial match (1 of 5 query tokens) stays Custom by default, yet still surfaces the weak candidate as an option
    const weak = matchBulkListToCatalog('antique brass pocket watch formal', catalog, 'High');
    expect(weak[0].confidence).toBe('custom');
    expect(weak[0].selectedItem).toBeNull();
    expect(weak[0].candidates.map((c) => c.item.rowIndex)).toContain(22);
  });

  it('guards against wrong-qualifier inflation, prefers multi-word direct over short synonym, and handles stop-words/inactive/hyphens/backfill', () => {
    const catalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 30,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Shirt',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 31,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Silk Blouse',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 32,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'T-Shirt',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 33,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'Long-Sleeve',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 34,
        category: 'Computers & Office',
        sub1: 'Computers',
        sub2: '',
        sub3: '',
        path: ['Computers & Office', 'Computers'],
        displayCategory: 'Computers & Office',
        item: 'Laptop (Standard)',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 35,
        category: 'Kitchen & Dining',
        sub1: 'Appliances',
        sub2: '',
        sub3: '',
        path: ['Kitchen & Dining', 'Appliances'],
        displayCategory: 'Small Appliances',
        item: 'Coffeemaker',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 36,
        category: 'Kitchen & Dining',
        sub1: 'Appliances',
        sub2: '',
        sub3: '',
        path: ['Kitchen & Dining', 'Appliances'],
        displayCategory: 'Small Appliances',
        item: 'Hidden Espresso Maker',
        active: false,
      },
    ];

    // Multi-word direct ("Silk Blouse") outranks shorter synonym ("Shirt")
    const blouse = matchBulkListToCatalog("women's blouses", catalog, 'High');
    expect(blouse[0].selectedItem?.rowIndex).toBe(31);
    expect(blouse[0].candidates.map((c) => c.item.rowIndex)).toContain(30);

    // Wrong-qualifier partial match ("men's shirt" vs Women's "Shirt") must NOT inflate >= 0.72; Men's T-Shirt wins
    const mensShirt = matchBulkListToCatalog("men's shirt", catalog, 'High');
    const womensShirtCand = mensShirt[0].candidates.find((c) => c.item.rowIndex === 30);
    expect(womensShirtCand ? womensShirtCand.score : 0).toBeLessThan(0.72);

    // Joined vs split hyphenated forms ("longsleeve" -> "Long-Sleeve", "men's t shirt" -> "T-Shirt")
    const hyphenRows = matchBulkListToCatalog("longsleeve\nmen's t shirt", catalog, 'High');
    expect(hyphenRows[0].selectedItem?.rowIndex).toBe(33);
    expect(hyphenRows[0].confidence).toBe('matched');
    expect(hyphenRows[1].selectedItem?.rowIndex).toBe(32);
    expect(hyphenRows[1].confidence).toBe('matched');

    // Whole-token safety: "top" does not match "Laptop (Standard)"
    const topRow = matchBulkListToCatalog('top', catalog, 'High');
    expect(topRow[0].candidates.map((c) => c.item.rowIndex)).not.toContain(34);

    // Stop-word-only and punctuation-only lines stay Custom with 0 candidates (no bogus backfill)
    const junkRows = matchBulkListToCatalog('a\nthe\n---\npair of', catalog, 'High');
    for (const r of junkRows) {
      expect(r.confidence).toBe('custom');
      expect(r.selectedItem).toBeNull();
      expect(r.candidates).toEqual([]);
    }

    // Prefix backfill ("coffee" -> "Coffeemaker") surfaces as possible match while inactive rows stay excluded
    const backfill = matchBulkListToCatalog('coffee\nHidden Espresso Maker', catalog, 'High');
    expect(backfill[0].candidates.map((c) => c.item.rowIndex)).toContain(35);
    expect(backfill[0].confidence).toBe('custom');
    expect(backfill[1].candidates).toEqual([]);

    // Candidates are strictly descending by score
    for (const r of [blouse[0], mensShirt[0], topRow[0], backfill[0]]) {
      for (let i = 1; i < r.candidates.length; i++) {
        expect(r.candidates[i - 1].score).toBeGreaterThanOrEqual(r.candidates[i].score);
      }
    }

    // stripBulkStopWords cleans inline search seed while falling back safely
    expect(stripBulkStopWords("pairs of women's blouses")).toBe("women's blouses");
    expect(stripBulkStopWords('a toaster')).toBe('toaster');
    expect(stripBulkStopWords('pair of')).toBe('pair of');
  });

  it('matches womens robe to Bathrobe (not Womens Purse) and rejects demographic-only false hits', () => {
    const catalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 279,
        category: 'Clothing & Accessories',
        sub1: 'Accessories',
        sub2: '',
        sub3: '',
        path: ['Clothing & Accessories', 'Accessories'],
        displayCategory: 'Clothing Accessories',
        item: "Women's Purse / Handbag",
        effectiveHigh: 17.23,
        effectiveMedium: 12.06,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 625,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Activewear & Sleepwear',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Activewear & Sleepwear'],
        displayCategory: "Women's Clothing",
        item: 'Bathrobe',
        effectiveHigh: 14.86,
        effectiveMedium: 10.4,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 505,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Activewear & Sleepwear',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Activewear & Sleepwear'],
        displayCategory: "Men's Clothing",
        item: 'Bathrobe',
        effectiveHigh: 17,
        effectiveMedium: 12,
      },
    ];

    // "women's robe" MUST pick Women's Bathrobe #1, include Men's Bathrobe as an alternate, and NEVER suggest Purse
    const robe = matchBulkListToCatalog("women's robe", catalog, 'High');
    expect(robe[0].selectedItem?.rowIndex).toBe(625);
    expect(robe[0].confidence).toBe('matched');
    expect(robe[0].candidates.map((c) => c.item.rowIndex)).toEqual([625, 505]);

    // Unknown noun with demographic qualifier ("women's kimono") must stay Custom with 0 Purse false hits
    const unknown = matchBulkListToCatalog("women's kimono", catalog, 'High');
    expect(unknown[0].confidence).toBe('custom');
    expect(unknown[0].selectedItem).toBeNull();
    expect(unknown[0].candidates).toEqual([]);

    // Actual "women's purse" still matches Women's Purse / Handbag cleanly
    const purse = matchBulkListToCatalog("women's purse", catalog, 'High');
    expect(purse[0].selectedItem?.rowIndex).toBe(279);
    expect(purse[0].confidence).toBe('matched');

    // Bare demographic headers ("women's", "Women's:", "baby") and hyphenated demographic qualifiers stay Custom with 0 candidates
    const bareAndHyphen = matchBulkListToCatalog(
      "women's\nWomen's:\nbaby\nbaby-toddler kimono",
      [
        ...catalog,
        {
          ...SAMPLE_CATALOG[0],
          rowIndex: 700,
          category: 'Clothing & Accessories',
          sub1: 'Baby & Toddler',
          sub2: 'Sleepwear',
          sub3: '',
          path: ['Clothing & Accessories', 'Baby & Toddler', 'Sleepwear'],
          displayCategory: 'Baby & Toddler Clothing',
          item: 'Baby Bathrobe',
        },
      ],
      'High'
    );
    for (const r of bareAndHyphen) {
      expect(r.confidence).toBe('custom');
      expect(r.selectedItem).toBeNull();
      expect(r.candidates).toEqual([]);
    }

    // Unqualified plural noun prefers plain "Sweater" over "Boys' Sweater"
    const sweaters = matchBulkListToCatalog(
      'sweaters',
      [
        {
          ...SAMPLE_CATALOG[0],
          rowIndex: 710,
          category: 'Clothing & Accessories',
          sub1: "Boys'",
          sub2: 'Sweaters',
          sub3: '',
          path: ['Clothing & Accessories', "Boys'", 'Sweaters'],
          displayCategory: "Boys' Clothing",
          item: "Boys' Sweater",
        },
        {
          ...SAMPLE_CATALOG[0],
          rowIndex: 711,
          category: 'Clothing & Accessories',
          sub1: "Women's",
          sub2: 'Sweaters',
          sub3: '',
          path: ['Clothing & Accessories', "Women's", 'Sweaters'],
          displayCategory: "Women's Clothing",
          item: 'Sweater',
        },
      ],
      'High'
    );
    expect(sweaters[0].selectedItem?.rowIndex).toBe(711);

    // Compound everyday synonyms in bulk matching (bookcase, luggage, singular pajama, joggers)
    const compoundBulk = matchBulkListToCatalog(
      "bookcase\nluggage\nwomens pajama\njoggers",
      [
        {
          ...SAMPLE_CATALOG[1],
          rowIndex: 720,
          displayCategory: 'Furniture & Decor',
          item: 'Bookshelf',
        },
        {
          ...SAMPLE_CATALOG[1],
          rowIndex: 721,
          displayCategory: 'Luggage & Bags',
          item: 'Suitcase',
        },
        {
          ...SAMPLE_CATALOG[0],
          rowIndex: 722,
          sub1: "Women's",
          path: ['Clothing & Accessories', "Women's", 'Sleepwear'],
          displayCategory: "Women's Clothing",
          item: 'Pajamas',
        },
        {
          ...SAMPLE_CATALOG[0],
          rowIndex: 723,
          sub1: "Men's",
          path: ['Clothing & Accessories', "Men's", 'Activewear'],
          displayCategory: "Men's Clothing",
          item: 'Sweatpants',
        },
      ],
      'High'
    );
    expect(compoundBulk.map((r) => r.selectedItem?.rowIndex)).toEqual([720, 721, 722, 723]);
  });

  it('parses spelled-out leading quantities without breaking compound product names and matches -ies plurals like hoodies', () => {
    const parsed = parseBulkLines(
      [
        "three men's hoodies",
        'a dozen coffee mugs',
        'dozen plates',
        'two end tables',
        "three piece men's suit",
        'three-piece suit',
        'two piece swimsuit',
        'four slice toaster',
        '4 slice toaster',
        'two person tent',
        'five drawer dresser',
      ].join('\n')
    );

    expect(parsed.map((p) => [p.quantity, p.itemQuery])).toEqual([
      [3, "men's hoodies"],
      [12, 'coffee mugs'],
      [12, 'plates'],
      [2, 'end tables'],
      [1, "three piece men's suit"],
      [1, 'three-piece suit'],
      [1, 'two piece swimsuit'],
      [1, 'four slice toaster'],
      [1, '4 slice toaster'],
      [1, 'two person tent'],
      [1, 'five drawer dresser'],
    ]);

    const hoodieCatalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 801,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Sweaters & Sweatshirts',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Sweaters & Sweatshirts'],
        displayCategory: "Men's Clothing",
        item: 'Hoodie',
        effectiveHigh: 18,
        effectiveMedium: 12,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 802,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Sweaters & Sweatshirts',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Sweaters & Sweatshirts'],
        displayCategory: "Men's Clothing",
        item: 'Sweatshirt / Fleece Pullover',
        effectiveHigh: 22,
        effectiveMedium: 15,
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 803,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Suits',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Suits'],
        displayCategory: "Men's Clothing",
        item: 'Three-Piece Suit',
        effectiveHigh: 48.94,
        effectiveMedium: 34.26,
      },
    ];

    const matched = matchBulkListToCatalog(
      "three men's hoodies\nthree piece men's suit\nthree-piece suit",
      hoodieCatalog,
      'High'
    );
    expect(matched[0].quantity).toBe(3);
    expect(matched[0].selectedItem?.rowIndex).toBe(801);
    expect(matched[0].confidence).toBe('matched');
    expect(matched[0].candidates.map((c) => c.item.rowIndex)).toContain(802);

    expect(matched[1].quantity).toBe(1);
    expect(matched[1].selectedItem?.rowIndex).toBe(803);
    expect(matched[2].quantity).toBe(1);
    expect(matched[2].selectedItem?.rowIndex).toBe(803);

    // Henley matches Men's "Polo / Henley / Rugby Shirt" directly and Women's "Polo / Rugby Shirt" via synonym
    const henleyCatalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 810,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'Polo / Henley / Rugby Shirt',
      },
      {
        ...SAMPLE_CATALOG[0],
        rowIndex: 811,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Women's", 'Shirts & Tops'],
        displayCategory: "Women's Clothing",
        item: 'Polo / Rugby Shirt',
      },
    ];
    const henleyRows = matchBulkListToCatalog(
      "henley\nthree men's henleys\nwomen's henley",
      henleyCatalog,
      'High'
    );
    expect(henleyRows[0].selectedItem?.rowIndex).toBe(810);
    expect(henleyRows[1].quantity).toBe(3);
    expect(henleyRows[1].selectedItem?.rowIndex).toBe(810);
    expect(henleyRows[1].confidence).toBe('matched');
    expect(henleyRows[2].selectedItem?.rowIndex).toBe(811);

    // Sweatshirt ("sweatshirt", "men's sweatshirt", "gray sweatshirt") MUST prefer "Sweatshirt / Fleece Pullover" over "Hoodie"
    const sweatshirtRows = matchBulkListToCatalog(
      "sweatshirt\nmen's sweatshirt\ngray sweatshirt",
      hoodieCatalog,
      'High'
    );
    expect(sweatshirtRows[0].selectedItem?.rowIndex).toBe(802);
    expect(sweatshirtRows[0].confidence).toBe('matched');
    expect(sweatshirtRows[1].selectedItem?.rowIndex).toBe(802);
    expect(sweatshirtRows[1].confidence).toBe('matched');
    expect(sweatshirtRows[2].selectedItem?.rowIndex).toBe(802);

    // Review regressions: digit-prefixed specs, plural countable nouns, dozen multipliers, tens+ones, and safe slash splitting
    const extraParsed = parseBulkLines(
      [
        'two 42-inch TVs',
        'two 3-piece suits',
        '3 16oz mugs',
        'three cups',
        'two packs of socks',
        'four shelves',
        'two dozen mugs',
        '2 dozen plates',
        'twenty five shirts',
      ].join('\n')
    );
    expect(extraParsed.map((p) => [p.quantity, p.itemQuery])).toEqual([
      [2, '42-inch TVs'],
      [2, '3-piece suits'],
      [3, '16oz mugs'],
      [3, 'cups'],
      [2, 'packs of socks'],
      [4, 'shelves'],
      [24, 'mugs'],
      [24, 'plates'],
      [25, 'shirts'],
    ]);

    const slashEdgeCatalog: CatalogItem[] = [
      {
        ...SAMPLE_CATALOG[1],
        rowIndex: 820,
        displayCategory: 'Toys & Hobbies',
        item: 'Doll Furniture (Bassinet / Cradle / Highchair)',
      },
      {
        ...SAMPLE_CATALOG[1],
        rowIndex: 821,
        displayCategory: 'Small Appliances',
        item: 'Window A/C',
      },
    ];
    const slashEdgeRows = matchBulkListToCatalog('highchair\nc', slashEdgeCatalog, 'High');
    expect(slashEdgeRows[0].selectedItem?.rowIndex).toBe(820);
    expect(slashEdgeRows[0].confidence).toBe('matched');
    expect(slashEdgeRows[0].candidates[0].score).toBe(0.98);
    expect(slashEdgeRows[1].candidates[0]?.score ?? 0).toBeLessThan(0.98);
  });
});

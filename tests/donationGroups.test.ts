import { describe, it, expect } from 'vitest';
import type { CatalogItem, DonationRecord } from '../src/shared/types';
import {
  buildDonationCatalogLookup,
  formatBasketPreview,
  formatDonationPreviewLabel,
  groupDonationsForView,
  resolveDonationCategoryPath,
  resolveUnfilteredBasketRows,
} from '../src/client/donationGroups';

function makeDon(overrides: Partial<DonationRecord>): DonationRecord {
  return {
    donationId: 'd1',
    userId: 'u1',
    taxYear: 2026,
    charityId: 'c1',
    donationDate: '2026-12-28',
    type: 'goods',
    itemName: 'Shirt',
    category: 'Clothing',
    quality: 'High',
    quantity: 1,
    unitFmv: 12,
    paymentType: '',
    receiptRef: '',
    totalValue: 12,
    notes: '',
    sourceKey: '',
    batchId: '',
    createdAt: '2026-12-28T10:00:00Z',
    updatedAt: '2026-12-28T10:00:00Z',
    ...overrides,
  };
}

describe('donationGroups 3-layer grouping', () => {
  it('keeps two same-day baskets with distinct batchIds separate and merges items sharing a batchId', () => {
    const rows = [
      makeDon({ donationId: 'd1', batchId: 'b-am', itemName: 'Shirt', quantity: 2, totalValue: 24, createdAt: '2026-12-28T09:00:00Z' }),
      makeDon({ donationId: 'd2', batchId: 'b-am', itemName: 'Table', quantity: 1, totalValue: 50, createdAt: '2026-12-28T09:00:00Z' }),
      makeDon({ donationId: 'd3', batchId: 'b-pm', itemName: 'Coat', quantity: 1, totalValue: 40, createdAt: '2026-12-28T15:00:00Z' }),
    ];

    const entries = groupDonationsForView(rows);
    expect(entries).toHaveLength(2);
    expect(entries[0].kind).toBe('basket');
    if (entries[0].kind === 'basket' && entries[1].kind === 'basket') {
      expect(entries[0].batchId).toBe('b-pm'); // newer createdAt first
      expect(entries[0].total).toBe(40);
      expect(entries[1].batchId).toBe('b-am');
      expect(entries[1].items).toHaveLength(2);
      expect(entries[1].total).toBe(74);
    }
  });

  it('groups legacy batchId=="" or undefined goods by (charityId, date, receiptRef) and keeps cash standalone', () => {
    const rows = [
      makeDon({ donationId: 'l1', batchId: undefined, receiptRef: 'r1.pdf', itemName: 'Shirt', totalValue: 12 }),
      makeDon({ donationId: 'l2', batchId: '', receiptRef: 'r1.pdf', itemName: 'Jeans', totalValue: 15 }),
      makeDon({ donationId: 'l3', batchId: '', receiptRef: 'r2.pdf', itemName: 'Lamp', totalValue: 16 }),
      makeDon({ donationId: 'c1', type: 'cash', itemName: '', paymentType: 'Card', totalValue: 100, receiptRef: 'r1.pdf' }),
    ];

    const entries = groupDonationsForView(rows);
    const baskets = entries.filter((e) => e.kind === 'basket');
    const cash = entries.filter((e) => e.kind === 'cash');
    expect(baskets).toHaveLength(2);
    expect(cash).toHaveLength(1);
    expect(baskets.find((b) => b.receiptRef === 'r1.pdf')?.items).toHaveLength(2);
    expect(baskets.find((b) => b.receiptRef === 'r2.pdf')?.items).toHaveLength(1);
  });

  it('formatBasketPreview formats single and multi-item previews cleanly', () => {
    expect(formatBasketPreview([makeDon({ itemName: 'Winter Coat', quantity: 2 })])).toBe('Winter Coat × 2');
    expect(formatBasketPreview([makeDon({ itemName: 'End Table', quantity: 1 })])).toBe('End Table');
    expect(
      formatBasketPreview([
        makeDon({ itemName: 'Shirt' }),
        makeDon({ itemName: 'Table' }),
        makeDon({ itemName: 'Lamp' }),
      ])
    ).toBe('3 items · Shirt, Table, +1 more');
  });

  it('resolveUnfilteredBasketRows returns all rows in the basket from the unfiltered year list', () => {
    const allYear = [
      makeDon({ donationId: 'd1', batchId: 'b1', itemName: 'Shirt' }),
      makeDon({ donationId: 'd2', batchId: 'b1', itemName: 'Table' }),
      makeDon({ donationId: 'd3', batchId: 'b2', itemName: 'Coat' }),
    ];
    // Simulate a search filter that only matched d1
    const filteredEntries = groupDonationsForView([allYear[0]]);
    expect(filteredEntries[0].kind).toBe('basket');
    if (filteredEntries[0].kind === 'basket') {
      const full = resolveUnfilteredBasketRows(allYear, filteredEntries[0]);
      expect(full.map((r) => r.donationId)).toEqual(['d1', 'd2']);
    }
  });

  it('resolveUnfilteredBasketRows resolves legacy baskets and keeps same-day legacy rows separate across charities', () => {
    const allYear = [
      makeDon({ donationId: 'l1', charityId: 'c1', batchId: '', donationDate: '2026-12-28T06:00:00.000Z', receiptRef: ' r1.pdf\n', itemName: 'Shirt' }),
      makeDon({ donationId: 'l2', charityId: 'c1', batchId: '', donationDate: '2026-12-28', receiptRef: 'r1.pdf', itemName: 'Jeans' }),
      makeDon({ donationId: 'l3', charityId: 'c2', batchId: '', donationDate: '2026-12-28', receiptRef: 'r1.pdf', itemName: 'Coat' }),
    ];
    const filteredEntries = groupDonationsForView([allYear[0]]);
    expect(filteredEntries[0].kind).toBe('basket');
    if (filteredEntries[0].kind === 'basket') {
      const full = resolveUnfilteredBasketRows(allYear, filteredEntries[0]);
      expect(full.map((r) => r.donationId)).toEqual(['l1', 'l2']);
    }

    const allEntries = groupDonationsForView(allYear);
    expect(allEntries.filter((e) => e.kind === 'basket')).toHaveLength(2);
  });

  it('resolves legacy top-level categories via unambiguous catalog lookup and enriches Layer 2 preview labels without duplicating words', () => {
    const catalog: CatalogItem[] = [
      {
        rowIndex: 2, category: 'Housekeeping', sub1: 'Fans', sub2: 'Fans', sub3: 'Fans',
        path: ['Housekeeping', 'Fans'], displayCategory: '', item: 'Ceiling',
        highValue: 24.53, mediumValue: 13.44, high2025: 24.53, medium2025: 13.44,
        effectiveHigh: 24.53, effectiveMedium: 13.44, active: true, lastUpdated: '2026',
      },
      {
        rowIndex: 3, category: 'Housekeeping', sub1: 'Fans', sub2: 'Fans', sub3: 'Fans',
        path: ['Housekeeping', 'Fans'], displayCategory: '', item: 'Oscillating',
        highValue: 20, mediumValue: 13.44, high2025: 20, medium2025: 13.44,
        effectiveHigh: 20, effectiveMedium: 13.44, active: true, lastUpdated: '2026',
      },
      {
        rowIndex: 4, category: 'Clothing', sub1: "Men's", sub2: 'Shirts', sub3: 'Shirts',
        path: ['Clothing', "Men's", 'Shirts'], displayCategory: '', item: 'Dress Shirt',
        highValue: 18, mediumValue: 12, high2025: 18, medium2025: 12,
        effectiveHigh: 18, effectiveMedium: 12, active: true, lastUpdated: '2026',
      },
      {
        rowIndex: 5, category: 'Clothing', sub1: "Women's", sub2: 'Shirts', sub3: 'Shirts',
        path: ['Clothing', "Women's", 'Shirts'], displayCategory: '', item: 'Dress Shirt',
        highValue: 18, mediumValue: 12, high2025: 18, medium2025: 12,
        effectiveHigh: 18, effectiveMedium: 12, active: true, lastUpdated: '2026',
      },
    ];
    const lookup = buildDonationCatalogLookup(catalog);

    // Unambiguous legacy row gets enriched from "Housekeeping" -> "Housekeeping › Fans"
    expect(resolveDonationCategoryPath({ itemName: 'Ceiling', category: 'Housekeeping' }, lookup)).toBe(
      'Housekeeping › Fans'
    );
    // Already-qualified row keeps its exact saved path even when two subcategories share leaf name
    expect(
      resolveDonationCategoryPath(
        { itemName: 'Dress Shirt', category: "Clothing › Men's › Shirts" },
        lookup
      )
    ).toBe("Clothing › Men's › Shirts");
    // Ambiguous legacy row ("Clothing" + "Dress Shirt" matches Men's & Women's) does NOT guess
    expect(resolveDonationCategoryPath({ itemName: 'Dress Shirt', category: 'Clothing' }, lookup)).toBe(
      'Clothing'
    );
    // Inactive archived duplicate does NOT poison active lookup for admins
    const lookupWithInactive = buildDonationCatalogLookup([
      ...catalog,
      {
        rowIndex: 99, category: 'Housekeeping', sub1: 'Old Fans', sub2: '', sub3: '',
        path: ['Housekeeping', 'Old Fans'], displayCategory: '', item: 'Ceiling',
        highValue: 10, mediumValue: 5, high2025: 10, medium2025: 5,
        effectiveHigh: 10, effectiveMedium: 5, active: false, lastUpdated: '2024',
      },
    ]);
    expect(
      resolveDonationCategoryPath({ itemName: 'Ceiling', category: 'Housekeeping' }, lookupWithInactive)
    ).toBe('Housekeeping › Fans');
    // Custom item with empty category is NOT hijacked by catalog byName match
    expect(
      resolveDonationCategoryPath(
        { itemName: 'Ceiling', category: '', quality: 'Custom', sourceKey: '' },
        lookup
      )
    ).toBe('');
    // Legacy imported row with empty category DOES enrich when unambiguous
    expect(
      resolveDonationCategoryPath(
        { itemName: 'Ceiling', category: '', quality: 'High', sourceKey: 'legacy-2025-1' },
        lookup
      )
    ).toBe('Housekeeping › Fans');

    // Preview labels handle stop words, short acronyms, possessives, word boundaries, and -se/-ies/-es plurals
    expect(formatDonationPreviewLabel('Ceiling', 'Housekeeping › Fans')).toBe('Ceiling (Fans)');
    expect(formatDonationPreviewLabel('Infant Blanket', 'Housekeeping › Fans')).toBe('Infant Blanket (Fans)');
    expect(formatDonationPreviewLabel('Stand', 'Hobbies › Arts and Crafts')).toBe('Stand (Arts and Crafts)');
    expect(formatDonationPreviewLabel('42 inch TV', 'Electronics › TVs')).toBe('42 inch TV');
    expect(formatDonationPreviewLabel('CD Player', 'Electronics › CD')).toBe('CD Player');
    expect(formatDonationPreviewLabel("Men's Shirt", "Clothing › Men's")).toBe("Men's Shirt");
    expect(formatDonationPreviewLabel('Casual Jacket', 'Accessories › Cases')).toBe('Casual Jacket (Cases)');
    expect(formatDonationPreviewLabel('Phone Case', 'Accessories › Cases')).toBe('Phone Case');
    expect(formatDonationPreviewLabel('Battery Pack', 'Electronics › Batteries')).toBe('Battery Pack');
    expect(formatDonationPreviewLabel('Serving Dish', 'Kitchen › Dishes')).toBe('Serving Dish');
    expect(formatDonationPreviewLabel('Wine Glass', 'Kitchen › Glasses')).toBe('Wine Glass');
    expect(formatDonationPreviewLabel('Box Fan', 'Housekeeping › Fans')).toBe('Box Fan');
    expect(formatDonationPreviewLabel('Dress Shirt', "Clothing › Men's › Shirts")).toBe('Dress Shirt');
    expect(formatDonationPreviewLabel('Hardcover', 'Books')).toBe('Hardcover');

    const fanRows = [
      makeDon({ donationId: 'f1', itemName: 'Ceiling', category: 'Housekeeping' }),
      makeDon({ donationId: 'f2', itemName: 'Oscillating', category: 'Housekeeping' }),
      makeDon({ donationId: 'f3', itemName: 'Personal/Desk', category: 'Housekeeping › Fans' }),
    ];
    expect(
      formatBasketPreview(fanRows, (d) => resolveDonationCategoryPath(d, lookup))
    ).toBe('3 items · Ceiling (Fans), Oscillating (Fans), +1 more');
  });

  it('uses concise displayCategory and smart-disambiguates Layer 2 previews only for ambiguous item names', () => {
    const modernCatalog: CatalogItem[] = [
      {
        rowIndex: 10,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
        displayCategory: "Men's Clothing",
        item: 'Dress Shirt',
        highValue: 18,
        mediumValue: 12,
        high2025: 18,
        medium2025: 12,
        effectiveHigh: 18,
        effectiveMedium: 12,
        active: true,
        lastUpdated: 'audit-2026-12',
      },
      {
        rowIndex: 11,
        category: 'Clothing & Accessories',
        sub1: "Boys'",
        sub2: 'Shirts & Tops',
        sub3: '',
        path: ['Clothing & Accessories', "Boys'", 'Shirts & Tops'],
        displayCategory: "Boys' Clothing",
        item: 'Dress Shirt',
        highValue: 10,
        mediumValue: 6,
        high2025: 10,
        medium2025: 6,
        effectiveHigh: 10,
        effectiveMedium: 6,
        active: true,
        lastUpdated: 'audit-2026-12',
      },
      {
        rowIndex: 12,
        category: 'Bedding & Linens',
        sub1: 'Sheets & Pillowcases',
        sub2: '',
        sub3: '',
        path: ['Bedding & Linens', 'Sheets & Pillowcases'],
        displayCategory: 'Bedding & Linens',
        item: 'Fitted Sheet (Queen)',
        highValue: 20,
        mediumValue: 12,
        high2025: 20,
        medium2025: 12,
        effectiveHigh: 20,
        effectiveMedium: 12,
        active: true,
        lastUpdated: 'audit-2026-12',
      },
    ];

    const lookup = buildDonationCatalogLookup(modernCatalog);
    expect(lookup.ambiguousItemNames.has('dress shirt')).toBe(true);
    expect(lookup.ambiguousItemNames.has('fitted sheet (queen)')).toBe(false);

    // Ambiguous item gets concise Display Category parenthetical; unique item stays clean
    expect(
      formatDonationPreviewLabel('Dress Shirt', "Men's Clothing", lookup.ambiguousItemNames)
    ).toBe("Dress Shirt (Men's Clothing)");
    expect(
      formatDonationPreviewLabel('Fitted Sheet (Queen)', 'Bedding & Linens', lookup.ambiguousItemNames)
    ).toBe('Fitted Sheet (Queen)');

    const basketRows = [
      makeDon({ donationId: 'm1', itemName: 'Dress Shirt', category: "Men's Clothing" }),
      makeDon({ donationId: 'm2', itemName: 'Fitted Sheet (Queen)', category: 'Bedding & Linens' }),
    ];
    expect(
      formatBasketPreview(
        basketRows,
        (d) => resolveDonationCategoryPath(d, lookup),
        lookup.ambiguousItemNames
      )
    ).toBe("2 items · Dress Shirt (Men's Clothing), Fitted Sheet (Queen)");

    // Total quantity matches Hero Goods count when items have quantity > 1
    const multiQtyRows = [
      makeDon({ donationId: 'q1', itemName: 'Dress Shirt', category: "Men's Clothing", quantity: 3 }),
      makeDon({ donationId: 'q2', itemName: 'Fitted Sheet (Queen)', category: 'Bedding & Linens', quantity: 2 }),
      makeDon({ donationId: 'q3', itemName: 'Blender', category: 'Kitchen & Dining', quantity: 4 }),
      makeDon({ donationId: 'q4', itemName: 'Coffee Maker', category: 'Kitchen & Dining', quantity: 1 }),
    ];
    expect(
      formatBasketPreview(
        multiQtyRows,
        (d) => resolveDonationCategoryPath(d, lookup),
        lookup.ambiguousItemNames
      )
    ).toBe("10 items · Dress Shirt (Men's Clothing) × 3, Fitted Sheet (Queen) × 2, +5 more");

    // Blank item names never produce dangling punctuation
    const blankRows = [
      makeDon({ donationId: 'b1', itemName: '', quantity: 2 }),
      makeDon({ donationId: 'b2', itemName: '', quantity: 1 }),
      makeDon({ donationId: 'b3', itemName: 'Lamp', quantity: 3 }),
    ];
    expect(formatBasketPreview(blankRows)).toBe('6 items · +3 more');
  });
});

import { describe, it, expect } from 'vitest';
import type { CatalogItem, DonationRecord } from '../src/shared/types';
import {
  addCustomItemToBasket,
  appendBulkRowsToBasket,
  buildBasketSyncPayload,
  computeBasketTotals,
  createEmptyBasket,
  getGuideItemSummary,
  getGuideTierQuantity,
  hasBasketConflict,
  loadBasketFromExistingDropOff,
  previewBulkRowsForBasket,
  removeBasketLine,
  replaceBasketLineCatalogItem,
  replaceBasketLineCustomName,
  setBasketLineCondition,
  setBasketLineFmv,
  setBasketLineNotes,
  stepCheckoutItemQty,
  stepGuideCatalogTier,
} from '../src/client/guideBasket';

const SHIRT: CatalogItem = {
  rowIndex: 10,
  category: 'Clothing',
  sub1: "Men's",
  sub2: "Men's",
  sub3: "Men's",
  path: ['Clothing', "Men's"],
  displayCategory: '',
  item: "Men's Dress Shirt",
  highValue: 12,
  mediumValue: 6,
  high2025: 12,
  medium2025: 6,
  effectiveHigh: 12,
  effectiveMedium: 6,
  active: true,
  lastUpdated: '2025',
};

const TABLE: CatalogItem = {
  rowIndex: 20,
  category: 'Furniture',
  sub1: 'Living Room',
  sub2: 'Living Room',
  sub3: 'Living Room',
  path: ['Furniture', 'Living Room'],
  displayCategory: '',
  item: 'End Table',
  highValue: 50,
  mediumValue: 25,
  high2025: 50,
  medium2025: 25,
  effectiveHigh: 50,
  effectiveMedium: 25,
  active: true,
  lastUpdated: '2025',
};

describe('guideBasket state logic', () => {
  it('stepGuideCatalogTier adds High and Medium separately for the same catalog item and removes unsaved line at 0', () => {
    let b = createEmptyBasket('2026-12-28');
    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    b = stepGuideCatalogTier(b, SHIRT, 'Medium', 1);

    expect(b.items).toHaveLength(2);
    expect(getGuideTierQuantity(b.items, SHIRT.rowIndex, 'High')).toBe(2);
    expect(getGuideTierQuantity(b.items, SHIRT.rowIndex, 'Medium')).toBe(1);
    expect(computeBasketTotals(b.items)).toEqual({
      activeLineCount: 2,
      zeroLineCount: 0,
      totalQuantity: 3,
      totalValue: 30,
    });

    // Dropping unsaved Medium line from 1 -> 0 on the Guide removes it
    b = stepGuideCatalogTier(b, SHIRT, 'Medium', -1);
    expect(b.items).toHaveLength(1);
    expect(getGuideTierQuantity(b.items, SHIRT.rowIndex, 'Medium')).toBe(0);
  });

  it('stepCheckoutItemQty clamps at 0 without removing the row, while removeBasketLine deletes explicitly', () => {
    let b = createEmptyBasket('2026-12-28');
    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    const lineId = b.items[0].lineId;

    b = stepCheckoutItemQty(b, lineId, -1);
    expect(b.items).toHaveLength(1);
    expect(b.items[0].quantity).toBe(0);
    expect(computeBasketTotals(b.items)).toEqual({
      activeLineCount: 0,
      zeroLineCount: 1,
      totalQuantity: 0,
      totalValue: 0,
    });

    // Stepping below 0 stays 0
    b = stepCheckoutItemQty(b, lineId, -1);
    expect(b.items[0].quantity).toBe(0);

    // Stepping back up restores it
    b = stepCheckoutItemQty(b, lineId, 1);
    expect(b.items[0].quantity).toBe(1);

    // Explicit trash deletes it
    b = removeBasketLine(b, lineId);
    expect(b.items).toHaveLength(0);
  });

  it('setBasketLineCondition snaps FMV to High/Med and setBasketLineFmv derives Custom when overridden', () => {
    let b = createEmptyBasket('2026-12-28');
    b = stepGuideCatalogTier(b, TABLE, 'High', 1);
    const lineId = b.items[0].lineId;

    b = setBasketLineCondition(b, lineId, 'Medium');
    expect(b.items[0].quality).toBe('Medium');
    expect(b.items[0].unitFmv).toBe(25);

    b = setBasketLineFmv(b, lineId, 33.5);
    expect(b.items[0].quality).toBe('Custom');
    expect(b.items[0].unitFmv).toBe(33.5);

    // Typing exact High price snaps quality back to High
    b = setBasketLineFmv(b, lineId, 50);
    expect(b.items[0].quality).toBe('High');
  });

  it('reopens an existing drop-off, preserves editingBatchId, omits 0-qty new items, and puts 0-qty/removed saved rows into deleteIds', () => {
    const existingRows: DonationRecord[] = [
      {
        donationId: 'd1', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: "Men's Dress Shirt", category: 'Clothing',
        quality: 'High', quantity: 2, unitFmv: 12, paymentType: '',
        receiptRef: 'drive:f1|p1.jpg', totalValue: 24, notes: 'Clean', sourceKey: '',
        batchId: 'batch-existing', createdAt: '2026-12-28T10:00:00Z', updatedAt: '2026-12-28T10:00:00Z',
      },
      {
        donationId: 'd2', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: 'End Table', category: 'Furniture',
        quality: 'Medium', quantity: 1, unitFmv: 25, paymentType: '',
        receiptRef: 'drive:f1|p1.jpg', totalValue: 25, notes: '', sourceKey: '',
        batchId: 'batch-existing', createdAt: '2026-12-28T10:00:00Z', updatedAt: '2026-12-28T10:00:00Z',
      },
    ];

    let b = loadBasketFromExistingDropOff(existingRows, [SHIRT, TABLE], 'fallback-batch');
    expect(b.editingBatchId).toBe('batch-existing');
    expect(b.originalDonationIds).toEqual(['d1', 'd2']);
    expect(b.items[0].catalogItem?.rowIndex).toBe(SHIRT.rowIndex);

    // Drop d2 to 0 qty inside Checkout, add a custom item, and add a 0-qty new item
    b = stepCheckoutItemQty(b, b.items[1].lineId, -1);
    b = addCustomItemToBasket(b, { itemName: 'Desk Lamp', quantity: 1, unitFmv: 18.5 });
    b = stepGuideCatalogTier(b, TABLE, 'High', 1);
    const newTableLine = b.items[b.items.length - 1].lineId;
    b = stepCheckoutItemQty(b, newTableLine, -1); // 0 qty new item -> should be dropped silently

    const sync = buildBasketSyncPayload(b, 'should-not-use-this');
    expect(sync.batchId).toBe('batch-existing');
    expect(sync.deleteIds).toEqual(['d2']);
    expect(sync.inputs).toHaveLength(2);
    expect(sync.inputs[0].donationId).toBe('d1');
    expect(sync.inputs[0].batchId).toBe('batch-existing');
    expect(sync.inputs[1].itemName).toBe('Desk Lamp');
    expect(sync.inputs[1].isCustomItem).toBe(true);
    expect(sync.inputs[1].batchId).toBe('batch-existing');
  });

  it('hasBasketConflict triggers only when a non-empty basket switches to a different charity or edit target', () => {
    const empty = createEmptyBasket('2026-12-28');
    expect(hasBasketConflict(empty, 'c1', null)).toBe(false);

    let active = stepGuideCatalogTier({ ...empty, charityId: 'c1' }, SHIRT, 'High', 1);
    expect(hasBasketConflict(active, 'c1', null)).toBe(false);
    expect(hasBasketConflict(active, 'c2', null)).toBe(true);
    expect(hasBasketConflict(active, 'c1', 'batch-other')).toBe(true);

    // Unassigned basket (charityId === '') adopts first chosen charity without conflict
    const unassigned = stepGuideCatalogTier(empty, SHIRT, 'High', 1);
    expect(hasBasketConflict(unassigned, 'c1', null)).toBe(false);
    // Opening an existing basket for edit while unassigned new basket has items IS a conflict
    expect(hasBasketConflict(unassigned, 'c1', 'batch-1')).toBe(true);
  });

  it('keeps saved row at qty=0 when stepped down from Guide, reuses donationId on +1, and decrements active line when a 0-qty line precedes it', () => {
    const existingRows: DonationRecord[] = [
      {
        donationId: 'd-saved', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: "Men's Dress Shirt", category: 'Clothing',
        quality: 'High', quantity: 1, unitFmv: 12, paymentType: '',
        receiptRef: '', totalValue: 12, notes: '', sourceKey: '',
        batchId: '', createdAt: '2026-12-28T10:00:00Z', updatedAt: '2026-12-28T10:00:00Z',
      },
    ];
    let b = loadBasketFromExistingDropOff(existingRows, [SHIRT, TABLE], 'generated-batch', 'legacy:c1|2026-12-28|');
    // Reopening same legacy basket via editingSourceKey has no conflict
    expect(hasBasketConflict(b, 'c1', 'legacy:c1|2026-12-28|')).toBe(false);

    // Stepping down saved row on Guide keeps it at qty 0 with donationId intact
    b = stepGuideCatalogTier(b, SHIRT, 'High', -1);
    expect(b.items).toHaveLength(1);
    expect(b.items[0].quantity).toBe(0);
    expect(b.items[0].donationId).toBe('d-saved');

    // Stepping back up reuses the same donationId instead of creating a duplicate
    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    expect(b.items).toHaveLength(1);
    expect(b.items[0].quantity).toBe(1);
    expect(b.items[0].donationId).toBe('d-saved');

    // If a 0-qty saved line precedes an active line for the same (rowIndex, tier), stepping -1 decrements the active line
    const withZeroFirst: typeof b = {
      ...b,
      items: [
        { ...b.items[0], quantity: 0 },
        { ...b.items[0], lineId: 'second-active', donationId: undefined, quantity: 2 },
      ],
    };
    const decremented = stepGuideCatalogTier(withZeroFirst, SHIRT, 'High', -1);
    expect(decremented.items[0].quantity).toBe(0);
    expect(decremented.items[1].quantity).toBe(1);
  });

  it('handles deleting all lines, setBasketLineNotes, custom items, and category-disambiguated catalog matches', () => {
    const tableKitchen: CatalogItem = {
      ...TABLE,
      rowIndex: 21,
      category: 'Kitchen',
      effectiveHigh: 90,
      effectiveMedium: 45,
    };
    const existingRows: DonationRecord[] = [
      {
        donationId: 'd-k', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: 'End Table', category: 'Kitchen',
        quality: 'High', quantity: 1, unitFmv: 90, paymentType: '',
        receiptRef: '', totalValue: 90, notes: '', sourceKey: '',
        batchId: 'b-cat', createdAt: '', updatedAt: '',
      },
      {
        donationId: 'd-custom', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: 'Vintage Ukulele', category: '',
        quality: 'High', quantity: 1, unitFmv: 35, paymentType: '',
        receiptRef: 'r1.pdf', totalValue: 35, notes: '', sourceKey: '',
        batchId: 'b-cat', createdAt: '', updatedAt: '',
      },
    ];
    let b = loadBasketFromExistingDropOff(existingRows, [TABLE, tableKitchen], 'fb');
    expect(b.items[0].catalogItem?.rowIndex).toBe(21);
    expect(b.items[0].quality).toBe('High');
    expect(b.items[1].catalogItem).toBeNull();
    expect(b.items[1].isCustomItem).toBe(true);
    expect(b.items[1].quality).toBe('Custom');
    expect(b.receiptRef).toBe('r1.pdf');

    b = setBasketLineNotes(b, b.items[0].lineId, 'Minor scratch');
    expect(b.items[0].notes).toBe('Minor scratch');

    // Removing all lines yields empty inputs and all originalDonationIds in deleteIds
    b = removeBasketLine(b, b.items[0].lineId);
    b = removeBasketLine(b, b.items[0].lineId);
    const sync = buildBasketSyncPayload(b, 'unused');
    expect(sync.inputs).toEqual([]);
    expect(sync.deleteIds).toEqual(['d-k', 'd-custom']);
  });

  it('stores full normalized catalog path in basket items and disambiguates subcategories sharing leaf item names on reopen', () => {
    const mensDress: CatalogItem = {
      ...SHIRT,
      rowIndex: 31,
      category: 'Clothing',
      sub1: "Men's",
      sub2: 'Shirts',
      sub3: 'Shirts',
      path: ['Clothing', "Men's", 'Shirts'],
      displayCategory: '',
      item: 'Dress Shirt',
      effectiveHigh: 18,
      effectiveMedium: 12,
    };
    const womensDress: CatalogItem = {
      ...SHIRT,
      rowIndex: 32,
      category: 'Clothing',
      sub1: "Women's",
      sub2: 'Shirts',
      sub3: 'Shirts',
      path: ['Clothing', "Women's", 'Shirts'],
      displayCategory: '',
      item: 'Dress Shirt',
      effectiveHigh: 15,
      effectiveMedium: 9,
    };

    let b = createEmptyBasket('2026-12-28');
    b = stepGuideCatalogTier(b, womensDress, 'High', 1);
    expect(b.items[0].category).toBe("Clothing › Women's › Shirts");

    const reopened = loadBasketFromExistingDropOff(
      [
        {
          donationId: 'd-w', userId: 'u1', taxYear: 2026, charityId: 'c1',
          donationDate: '2026-12-28', type: 'goods', itemName: 'Dress Shirt',
          category: "Clothing › Women's › Shirts", quality: 'High', quantity: 1, unitFmv: 15,
          paymentType: '', receiptRef: '', totalValue: 15, notes: '', sourceKey: '',
          batchId: 'b-w', createdAt: '', updatedAt: '',
        },
      ],
      [mensDress, womensDress],
      'fb'
    );
    expect(reopened.items[0].catalogItem?.rowIndex).toBe(32);
    expect(reopened.items[0].category).toBe("Clothing › Women's › Shirts");

    // Ambiguous legacy row (same category + name, non-unique FMV) does NOT guess or overwrite category
    const ambiguous = loadBasketFromExistingDropOff(
      [
        {
          donationId: 'd-amb', userId: 'u1', taxYear: 2026, charityId: 'c1',
          donationDate: '2026-12-28', type: 'goods', itemName: 'Dress Shirt',
          category: 'Clothing', quality: 'Custom', quantity: 1, unitFmv: 22,
          paymentType: '', receiptRef: '', totalValue: 22, notes: '', sourceKey: '',
          batchId: 'b-amb', createdAt: '', updatedAt: '',
        },
      ],
      [mensDress, womensDress],
      'fb'
    );
    expect(ambiguous.items[0].catalogItem).toBeNull();
    expect(ambiguous.items[0].category).toBe('Clothing');

    // Ambiguous legacy row with unique FMV ($15 matches Women's only) resolves accurately to Women's
    const fmvDisambiguated = loadBasketFromExistingDropOff(
      [
        {
          donationId: 'd-fmv', userId: 'u1', taxYear: 2026, charityId: 'c1',
          donationDate: '2026-12-28', type: 'goods', itemName: 'Dress Shirt',
          category: 'Clothing', quality: 'High', quantity: 1, unitFmv: 15,
          paymentType: '', receiptRef: '', totalValue: 15, notes: '', sourceKey: '',
          batchId: 'b-fmv', createdAt: '', updatedAt: '',
        },
      ],
      [mensDress, womensDress],
      'fb'
    );
    expect(fmvDisambiguated.items[0].catalogItem?.rowIndex).toBe(32);
    expect(fmvDisambiguated.items[0].category).toBe("Clothing › Women's › Shirts");

    // Removed/renamed qualified path is preserved rather than overwritten by another subcategory
    const staleQualified = loadBasketFromExistingDropOff(
      [
        {
          donationId: 'd-kids', userId: 'u1', taxYear: 2026, charityId: 'c1',
          donationDate: '2026-12-28', type: 'goods', itemName: 'Dress Shirt',
          category: 'Clothing › Kids › Shirts', quality: 'High', quantity: 1, unitFmv: 15,
          paymentType: '', receiptRef: '', totalValue: 15, notes: '', sourceKey: '',
          batchId: 'b-kids', createdAt: '', updatedAt: '',
        },
      ],
      [mensDress, womensDress],
      'fb'
    );
    expect(staleQualified.items[0].catalogItem).toBeNull();
    expect(staleQualified.items[0].category).toBe('Clothing › Kids › Shirts');

    // Inactive catalog row preceding an active row does NOT win over the active row
    const inactiveEarlier: CatalogItem = { ...mensDress, rowIndex: 1, active: false };
    const activeWins = loadBasketFromExistingDropOff(
      [
        {
          donationId: 'd-act', userId: 'u1', taxYear: 2026, charityId: 'c1',
          donationDate: '2026-12-28', type: 'goods', itemName: 'Dress Shirt',
          category: "Clothing › Men's › Shirts", quality: 'High', quantity: 1, unitFmv: 18,
          paymentType: '', receiptRef: '', totalValue: 18, notes: '', sourceKey: '',
          batchId: 'b-act', createdAt: '', updatedAt: '',
        },
      ],
      [inactiveEarlier, mensDress],
      'fb'
    );
    expect(activeWins.items[0].catalogItem?.rowIndex).toBe(31);
  });

  it('getGuideItemSummary sums quantity and totalValue across High, Med, and custom-price lines while ignoring 0-qty lines', () => {
    let b = createEmptyBasket('2026-12-28');
    expect(getGuideItemSummary(b.items, SHIRT.rowIndex)).toEqual({
      totalQuantity: 0,
      totalValue: 0,
    });

    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    b = stepGuideCatalogTier(b, SHIRT, 'High', 1);
    b = stepGuideCatalogTier(b, SHIRT, 'Medium', 1);
    b = stepGuideCatalogTier(b, TABLE, 'High', 1);

    // 2 * $12 + 1 * $6 = $30 for SHIRT; TABLE ($50) is separate
    expect(getGuideItemSummary(b.items, SHIRT.rowIndex)).toEqual({
      totalQuantity: 3,
      totalValue: 30,
    });
    expect(getGuideItemSummary(b.items, TABLE.rowIndex)).toEqual({
      totalQuantity: 1,
      totalValue: 50,
    });

    // Overriding one line to a custom FMV still rolls into the item summary; 0-qty lines excluded
    const medLineId = b.items.find((i) => i.catalogItem?.rowIndex === SHIRT.rowIndex && i.quality === 'Medium')!.lineId;
    b = setBasketLineFmv(b, medLineId, 9.5);
    expect(getGuideItemSummary(b.items, SHIRT.rowIndex)).toEqual({
      totalQuantity: 3,
      totalValue: 33.5,
    });

    b = stepCheckoutItemQty(b, medLineId, -1); // qty -> 0
    expect(getGuideItemSummary(b.items, SHIRT.rowIndex)).toEqual({
      totalQuantity: 2,
      totalValue: 24,
    });

    // Ignores standalone custom items (catalogItem: null) and treats non-finite/negative FMVs as 0
    const withEdgeLines = [
      ...b.items,
      {
        lineId: 'custom-1',
        catalogItem: null,
        itemName: 'Vintage Lamp',
        category: '',
        quality: 'Custom' as const,
        quantity: 2,
        unitFmv: 40,
        isCustomItem: true,
        notes: '',
      },
      {
        lineId: 'bad-fmv-1',
        catalogItem: SHIRT,
        itemName: SHIRT.item,
        category: SHIRT.category,
        quality: 'Custom' as const,
        quantity: 1,
        unitFmv: Number.NaN,
        isCustomItem: false,
        notes: '',
      },
      {
        lineId: 'neg-fmv-1',
        catalogItem: SHIRT,
        itemName: SHIRT.item,
        category: SHIRT.category,
        quality: 'Custom' as const,
        quantity: 1,
        unitFmv: -5,
        isCustomItem: false,
        notes: '',
      },
    ];
    expect(getGuideItemSummary(withEdgeLines, SHIRT.rowIndex)).toEqual({
      totalQuantity: 4,
      totalValue: 24,
    });
  });

  it('stores concise displayCategory when stepping catalog items and matches back on reopen', () => {
    const mensFlannel: CatalogItem = {
      rowIndex: 51,
      category: 'Clothing & Accessories',
      sub1: "Men's",
      sub2: 'Shirts & Tops',
      sub3: '',
      path: ['Clothing & Accessories', "Men's", 'Shirts & Tops'],
      displayCategory: "Men's Clothing",
      item: 'Flannel Shirt',
      highValue: 18,
      mediumValue: 12,
      high2025: 18,
      medium2025: 12,
      effectiveHigh: 18,
      effectiveMedium: 12,
      active: true,
      lastUpdated: 'audit-2026-12',
    };
    const boysFlannel: CatalogItem = {
      ...mensFlannel,
      rowIndex: 52,
      sub1: "Boys'",
      path: ['Clothing & Accessories', "Boys'", 'Shirts & Tops'],
      displayCategory: "Boys' Clothing",
      effectiveHigh: 10,
      effectiveMedium: 6,
    };

    const stepped = stepGuideCatalogTier(createEmptyBasket('2026-12-29'), mensFlannel, 'High', 1);
    expect(stepped.items[0].category).toBe("Men's Clothing");

    const savedRow: DonationRecord = {
      donationId: 'don-flannel-1',
      userId: 'u1',
      taxYear: 2026,
      charityId: 'c1',
      donationDate: '2026-12-29',
      type: 'goods',
      itemName: 'Flannel Shirt',
      category: "Men's Clothing",
      quality: 'High',
      quantity: 1,
      unitFmv: 18,
      paymentType: '',
      receiptRef: '',
      totalValue: 18,
      notes: '',
      sourceKey: '',
      batchId: 'batch-flannel',
      createdAt: '2026-12-29T00:00:00Z',
      updatedAt: '2026-12-29T00:00:00Z',
    };

    const reopened = loadBasketFromExistingDropOff(
      [savedRow],
      [mensFlannel, boysFlannel],
      'fallback'
    );
    expect(reopened.items[0].catalogItem?.rowIndex).toBe(51);
    expect(reopened.items[0].category).toBe("Men's Clothing");
  });

  it('previews and merges bulk rows into an existing edit basket while preserving batchId, donationIds, and notes', () => {
    const existingRows: DonationRecord[] = [
      {
        donationId: 'd-shirt', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: SHIRT.item, category: 'Clothing',
        quality: 'High', quantity: 2, unitFmv: SHIRT.effectiveHigh, paymentType: '',
        receiptRef: 'receipt-1.pdf', totalValue: SHIRT.effectiveHigh * 2, notes: 'Blue collars', sourceKey: '',
        batchId: 'batch-existing-99', createdAt: '', updatedAt: '2026-12-28T10:00:00Z',
      },
      {
        donationId: 'd-custom', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: 'Vintage Lamp', category: '',
        quality: 'Custom', quantity: 1, unitFmv: 25, paymentType: '',
        receiptRef: 'receipt-1.pdf', totalValue: 25, notes: 'Brass', sourceKey: '',
        batchId: 'batch-existing-99', createdAt: '', updatedAt: '2026-12-28T10:00:00Z',
      },
    ];
    let b = loadBasketFromExistingDropOff(existingRows, [SHIRT, TABLE], 'fallback');
    b = stepCheckoutItemQty(b, b.items[1].lineId, -1);
    expect(b.items[1].quantity).toBe(0);

    const bulkRows = [
      {
        id: 'bulk-0',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High' as const,
        quantity: 3,
        unitFmv: SHIRT.effectiveHigh,
      },
      {
        id: 'bulk-1',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'Medium' as const,
        quantity: 1,
        unitFmv: SHIRT.effectiveMedium,
      },
      {
        id: 'bulk-2',
        selectedItem: null,
        itemName: 'vintage lamp',
        category: '',
        quality: 'Custom' as const,
        quantity: 2,
        unitFmv: 25,
      },
      {
        id: 'bulk-3',
        selectedItem: TABLE,
        itemName: TABLE.item,
        category: 'Furniture',
        quality: 'High' as const,
        quantity: 1,
        unitFmv: TABLE.effectiveHigh,
      },
      {
        id: 'bulk-4',
        selectedItem: TABLE,
        itemName: TABLE.item,
        category: 'Furniture',
        quality: 'High' as const,
        quantity: 2,
        unitFmv: TABLE.effectiveHigh,
      },
    ];

    const preview = previewBulkRowsForBasket(b.items, bulkRows);
    expect(preview['bulk-0']).toEqual({
      kind: 'update',
      targetLineId: 'existing:d-shirt',
      previousQty: 2,
      nextQty: 5,
      unclampedNextQty: 5,
      restoredFromZero: false,
    });
    expect(preview['bulk-1']).toEqual({
      kind: 'new',
      previousQty: 0,
      nextQty: 1,
      unclampedNextQty: 1,
      mergedWithEarlierBulkRow: false,
    });
    expect(preview['bulk-2']).toEqual({
      kind: 'update',
      targetLineId: 'existing:d-custom',
      previousQty: 0,
      nextQty: 2,
      unclampedNextQty: 2,
      restoredFromZero: true,
    });
    expect(preview['bulk-3']).toEqual({
      kind: 'new',
      previousQty: 0,
      nextQty: 1,
      unclampedNextQty: 1,
      mergedWithEarlierBulkRow: false,
    });
    expect(preview['bulk-4']).toEqual({
      kind: 'new',
      previousQty: 1,
      nextQty: 3,
      unclampedNextQty: 3,
      mergedWithEarlierBulkRow: true,
    });

    const applied = appendBulkRowsToBasket(b, bulkRows);
    expect(applied.updatedLines).toBe(2);
    expect(applied.addedLines).toBe(2);
    expect(applied.basket.editingBatchId).toBe('batch-existing-99');
    expect(applied.basket.originalDonationIds).toEqual(['d-shirt', 'd-custom']);
    expect(applied.basket.items).toHaveLength(4);

    expect(applied.basket.items[0].donationId).toBe('d-shirt');
    expect(applied.basket.items[0].quantity).toBe(5);
    expect(applied.basket.items[0].notes).toBe('Blue collars');
    expect(applied.basket.items[1].donationId).toBe('d-custom');
    expect(applied.basket.items[1].quantity).toBe(2);
    expect(applied.basket.items[1].notes).toBe('Brass');

    expect(applied.basket.items[2].quality).toBe('Medium');
    expect(applied.basket.items[2].quantity).toBe(1);
    expect(applied.basket.items[3].itemName).toBe(TABLE.item);
    expect(applied.basket.items[3].quantity).toBe(3);

    const sync = buildBasketSyncPayload(applied.basket, 'unused-batch');
    expect(sync.batchId).toBe('batch-existing-99');
    expect(sync.deleteIds).toEqual([]);
    expect(sync.inputs).toHaveLength(4);
    expect(sync.inputs.every((inp) => inp.batchId === 'batch-existing-99')).toBe(true);
    expect(sync.inputs.every((inp) => inp.receiptRef === 'receipt-1.pdf')).toBe(true);
  });

  it('maintains preview/apply parity for 0-qty, blank names, negative FMV, overflow, active-over-zero preference, and empty baskets', () => {
    // Empty basket append
    const emptyRes = appendBulkRowsToBasket(createEmptyBasket('2026-12-29'), [
      {
        id: 'e-0',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High',
        quantity: 2,
        unitFmv: SHIRT.effectiveHigh + 0.004, // rounds to same 2 decimals
      },
    ]);
    expect(emptyRes.addedLines).toBe(1);
    expect(emptyRes.updatedLines).toBe(0);
    expect(emptyRes.basket.items[0].unitFmv).toBe(SHIRT.effectiveHigh);

    // Duplicate existing lines: 0-qty saved line precedes active >0-qty line -> prefer active line
    const dupState = {
      ...createEmptyBasket('2026-12-29'),
      items: [
        { ...emptyRes.basket.items[0], lineId: 'zero-line', quantity: 0 },
        { ...emptyRes.basket.items[0], lineId: 'active-line', quantity: 6000 },
      ],
    };
    const edgeRows = [
      // Cleared qty 0 and blank name must be omitted from preview & skipped on apply
      {
        id: 'skip-zero',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High' as const,
        quantity: 0,
        unitFmv: SHIRT.effectiveHigh,
      },
      {
        id: 'skip-blank',
        selectedItem: null,
        itemName: '   ',
        category: '',
        quality: 'Custom' as const,
        quantity: 2,
        unitFmv: 10,
      },
      // Overflow (> 10000) reports unclampedNextQty: 11000 and clamped nextQty: 10000
      {
        id: 'overflow',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High' as const,
        quantity: 5000,
        unitFmv: SHIRT.effectiveHigh,
      },
      // Negative FMV normalizes to 0 in both preview and apply
      {
        id: 'neg-fmv',
        selectedItem: null,
        itemName: 'Odd Item',
        category: '',
        quality: 'Custom' as const,
        quantity: 1,
        unitFmv: -5,
      },
    ];

    const preview = previewBulkRowsForBasket(dupState.items, edgeRows);
    expect(preview['skip-zero']).toBeUndefined();
    expect(preview['skip-blank']).toBeUndefined();
    expect(preview['overflow']).toEqual({
      kind: 'update',
      targetLineId: 'active-line',
      previousQty: 6000,
      nextQty: 10000,
      unclampedNextQty: 11000,
      restoredFromZero: false,
    });
    expect(preview['neg-fmv']).toEqual({
      kind: 'new',
      previousQty: 0,
      nextQty: 1,
      unclampedNextQty: 1,
      mergedWithEarlierBulkRow: false,
    });

    const applied = appendBulkRowsToBasket(dupState, edgeRows);
    expect(applied.updatedLines).toBe(1);
    expect(applied.addedLines).toBe(1);
    expect(applied.basket.items[0].quantity).toBe(0);
    expect(applied.basket.items[1].quantity).toBe(10000);
    expect(applied.basket.items[2].unitFmv).toBe(0);
  });

  it('replaces a basket line with a different catalog item or custom name while preserving donationId, qty, and notes', () => {
    const existingRows: DonationRecord[] = [
      {
        donationId: 'd-edit-1', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-12-28', type: 'goods', itemName: SHIRT.item, category: 'Clothing',
        quality: 'Medium', quantity: 3, unitFmv: SHIRT.effectiveMedium, paymentType: '',
        receiptRef: '', totalValue: SHIRT.effectiveMedium * 3, notes: 'Bag #2', sourceKey: '',
        batchId: 'b-edit', createdAt: '', updatedAt: '2026-12-28T10:00:00Z',
      },
    ];
    const b = loadBasketFromExistingDropOff(existingRows, [SHIRT, TABLE], 'fallback');
    const lineId = b.items[0].lineId;

    // Replace Medium SHIRT with TABLE -> keeps Medium tier, donationId, expectedUpdatedAt, qty, notes
    const replaced = replaceBasketLineCatalogItem(b, lineId, TABLE);
    expect(replaced.items[0].lineId).toBe(lineId);
    expect(replaced.items[0].donationId).toBe('d-edit-1');
    expect(replaced.items[0].expectedUpdatedAt).toBe('2026-12-28T10:00:00Z');
    expect(replaced.items[0].quantity).toBe(3);
    expect(replaced.items[0].notes).toBe('Bag #2');
    expect(replaced.items[0].catalogItem?.rowIndex).toBe(TABLE.rowIndex);
    expect(replaced.items[0].itemName).toBe(TABLE.item);
    expect(replaced.items[0].quality).toBe('Medium');
    expect(replaced.items[0].unitFmv).toBe(TABLE.effectiveMedium);
    expect(replaced.items[0].isCustomItem).toBe(false);

    // Switch to custom name -> keeps unitFmv, qty, donationId, notes; clears catalogItem & category
    const asCustom = replaceBasketLineCustomName(replaced, lineId, '  Handcrafted Oak Table  ');
    expect(asCustom.items[0].catalogItem).toBeNull();
    expect(asCustom.items[0].isCustomItem).toBe(true);
    expect(asCustom.items[0].quality).toBe('Custom');
    expect(asCustom.items[0].itemName).toBe('Handcrafted Oak Table');
    expect(asCustom.items[0].category).toBe('');
    expect(asCustom.items[0].unitFmv).toBe(TABLE.effectiveMedium);
    expect(asCustom.items[0].donationId).toBe('d-edit-1');
    expect(asCustom.items[0].quantity).toBe(3);
    expect(asCustom.items[0].notes).toBe('Bag #2');

    // Blank custom name is a no-op
    expect(replaceBasketLineCustomName(asCustom, lineId, '   ')).toBe(asCustom);

    // Replacing a Custom line with a catalog item defaults to High FMV and preserves donationId on sync
    const backToCatalog = replaceBasketLineCatalogItem(asCustom, lineId, SHIRT);
    expect(backToCatalog.items[0].quality).toBe('High');
    expect(backToCatalog.items[0].unitFmv).toBe(SHIRT.effectiveHigh);
    expect(backToCatalog.items[0].isCustomItem).toBe(false);
    const sync = buildBasketSyncPayload(backToCatalog, 'unused');
    expect(sync.deleteIds).toEqual([]);
    expect(sync.inputs[0].donationId).toBe('d-edit-1');
    expect(sync.inputs[0].itemName).toBe(SHIRT.item);
  });

  it('previews and combines duplicate pasted rows in standalone mode (empty basket) while keeping different FMVs separate', () => {
    const standaloneRows = [
      {
        id: 'bulk-0',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High' as const,
        quantity: 2,
        unitFmv: SHIRT.effectiveHigh,
      },
      {
        id: 'bulk-1',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'High' as const,
        quantity: 3,
        unitFmv: SHIRT.effectiveHigh,
      },
      {
        id: 'bulk-2',
        selectedItem: SHIRT,
        itemName: SHIRT.item,
        category: 'Clothing',
        quality: 'Medium' as const,
        quantity: 1,
        unitFmv: SHIRT.effectiveMedium,
      },
    ];

    const preview = previewBulkRowsForBasket([], standaloneRows);
    expect(preview['bulk-0']).toEqual({
      kind: 'new',
      previousQty: 0,
      nextQty: 2,
      unclampedNextQty: 2,
      mergedWithEarlierBulkRow: false,
    });
    expect(preview['bulk-1']).toEqual({
      kind: 'new',
      previousQty: 2,
      nextQty: 5,
      unclampedNextQty: 5,
      mergedWithEarlierBulkRow: true,
    });
    expect(preview['bulk-2']).toEqual({
      kind: 'new',
      previousQty: 0,
      nextQty: 1,
      unclampedNextQty: 1,
      mergedWithEarlierBulkRow: false,
    });

    const combined = appendBulkRowsToBasket(createEmptyBasket('2026-12-29'), standaloneRows);
    expect(combined.addedLines).toBe(2);
    expect(combined.updatedLines).toBe(0);
    expect(combined.basket.items).toHaveLength(2);
    expect(combined.basket.items[0].quantity).toBe(5);
    expect(combined.basket.items[0].quality).toBe('High');
    expect(combined.basket.items[1].quantity).toBe(1);
    expect(combined.basket.items[1].quality).toBe('Medium');
  });
});

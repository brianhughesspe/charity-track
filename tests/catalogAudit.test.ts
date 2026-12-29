import { describe, it, expect } from 'vitest';
import type { CatalogItem } from '../src/shared/types';
import { normalizeCatalogPath } from '../src/shared/catalogTree';
import {
  TARGET_TOP_CATEGORIES,
  LEVEL3_ALLOWED_CATEGORIES,
  computeSourceChecksum,
  validateCatalogAuditPlan,
  checkApplyReadiness,
  buildRestructuredSheetRows,
  renderCatalogAuditReport,
  type CatalogAuditPlan,
} from '../src/shared/catalogAudit';

function makeItem(overrides: Partial<CatalogItem>): CatalogItem {
  const category = overrides.category ?? 'Clothing & Accessories';
  const sub1 = overrides.sub1 ?? "Men's";
  const sub2 = overrides.sub2 ?? 'Shirts & Tops';
  const sub3 = overrides.sub3 ?? '';
  return {
    rowIndex: overrides.rowIndex ?? 2,
    category,
    sub1,
    sub2,
    sub3,
    path: overrides.path ?? normalizeCatalogPath(category, sub1, sub2, sub3),
    displayCategory: overrides.displayCategory ?? "Men's Clothing",
    item: overrides.item ?? 'Dress Shirt',
    highValue: overrides.highValue !== undefined ? overrides.highValue : 12,
    mediumValue: overrides.mediumValue !== undefined ? overrides.mediumValue : 6,
    high2025: overrides.high2025 !== undefined ? overrides.high2025 : 15,
    medium2025: overrides.medium2025 !== undefined ? overrides.medium2025 : 8,
    effectiveHigh: overrides.effectiveHigh ?? 15,
    effectiveMedium: overrides.effectiveMedium ?? 8,
    active: overrides.active ?? true,
    lastUpdated: overrides.lastUpdated ?? '2025-merge',
  };
}

function makePlan(
  sourceItems: CatalogItem[],
  overrides: Partial<CatalogAuditPlan> = {}
): CatalogAuditPlan {
  return {
    version: 1,
    mode: overrides.mode ?? 'restructure',
    generatedAt: overrides.generatedAt ?? '2026-12-29T00:00:00Z',
    sourceRowCount: overrides.sourceRowCount ?? sourceItems.length,
    sourceChecksum: overrides.sourceChecksum ?? computeSourceChecksum(sourceItems),
    actions: overrides.actions ?? [],
  };
}

describe('catalogAudit constants', () => {
  it('exposes the 18 target top-level categories and Clothing & Accessories level-3 allowlist', () => {
    expect(TARGET_TOP_CATEGORIES).toHaveLength(18);
    expect(TARGET_TOP_CATEGORIES).toContain('Clothing & Accessories');
    expect(TARGET_TOP_CATEGORIES).toContain('Electronics');
    expect(TARGET_TOP_CATEGORIES).toContain('Toys, Hobbies & Gaming');
    expect(LEVEL3_ALLOWED_CATEGORIES).toEqual(['Clothing & Accessories']);
  });
});

describe('computeSourceChecksum', () => {
  it('computeSourceChecksum_detectsItemOrPriceChange', () => {
    const base = [
      makeItem({ rowIndex: 2, item: 'Dress Shirt', effectiveHigh: 15 }),
      makeItem({ rowIndex: 3, item: 'Jeans', effectiveHigh: 20 }),
    ];
    const sum1 = computeSourceChecksum(base);
    const sumReordered = computeSourceChecksum([base[1], base[0]]);
    expect(sum1).toBe(sumReordered);

    const renamed = [
      makeItem({ rowIndex: 2, item: 'Oxford Shirt', effectiveHigh: 15 }),
      base[1],
    ];
    expect(computeSourceChecksum(renamed)).not.toBe(sum1);

    const repriced = [
      makeItem({ rowIndex: 2, item: 'Dress Shirt', effectiveHigh: 18 }),
      base[1],
    ];
    expect(computeSourceChecksum(repriced)).not.toBe(sum1);
  });
});

describe('validateCatalogAuditPlan', () => {
  it('validateCatalogAuditPlan_restructureRequires100PctAccountability', () => {
    const source = [
      makeItem({ rowIndex: 2, item: 'Dress Shirt' }),
      makeItem({ rowIndex: 3, item: 'Polo Shirt' }),
      makeItem({ rowIndex: 4, item: 'Legacy Item', active: false }),
    ];

    // Missing active row 3
    const missingPlan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Dress Shirt',
          highValue: 15,
          mediumValue: 8,
        },
      ],
    });
    const missingRes = validateCatalogAuditPlan(source, missingPlan);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.errors.some((e) => e.sourceRowIndex === 3)).toBe(true);

    // Duplicate reference to row 2
    const dupPlan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Dress Shirt',
          highValue: 15,
          mediumValue: 8,
        },
        {
          action: 'retire',
          sourceRowIndex: 2,
          reason: 'Duplicate ref',
        },
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Polo Shirt',
          highValue: 12,
          mediumValue: 6,
        },
      ],
    });
    const dupRes = validateCatalogAuditPlan(source, dupPlan);
    expect(dupRes.ok).toBe(false);
    expect(dupRes.errors.some((e) => e.sourceRowIndex === 2)).toBe(true);

    // Valid 100% active accountability (inactive row 4 omitted safely)
    const validPlan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Dress Shirt',
          highValue: 15,
          mediumValue: 8,
        },
        {
          action: 'retire',
          sourceRowIndex: 3,
          reason: 'Consolidated',
        },
      ],
    });
    const validRes = validateCatalogAuditPlan(source, validPlan);
    expect(validRes.ok).toBe(true);
    expect(validRes.errors).toEqual([]);
  });

  it('validateCatalogAuditPlan_annualAllowsUntouchedRows', () => {
    const source = [
      makeItem({ rowIndex: 2, item: 'Dress Shirt' }),
      makeItem({ rowIndex: 3, item: 'Polo Shirt' }),
    ];

    const annualOk = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'add',
          category: 'Electronics',
          sub1: 'Smart Home & Streaming',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Smart Speaker',
          highValue: 35,
          mediumValue: 20,
          rationale: 'Modern household staple',
        },
      ],
    });
    expect(validateCatalogAuditPlan(source, annualOk).ok).toBe(true);

    // Duplicate source reference still errors in annual mode
    const annualDup = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Dress Shirt',
          highValue: 15,
          mediumValue: 8,
        },
        {
          action: 'retire',
          sourceRowIndex: 2,
          reason: 'Duplicate',
        },
      ],
    });
    expect(validateCatalogAuditPlan(source, annualDup).ok).toBe(false);
  });

  it('validateCatalogAuditPlan_rejectsDuplicateDisplayCategoryAndItem', () => {
    const source = [
      makeItem({ rowIndex: 2, item: 'Dress Shirt' }),
      makeItem({ rowIndex: 3, item: 'Oxford Shirt' }),
    ];

    const plan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Dress Shirt',
          highValue: 15,
          mediumValue: 8,
        },
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Dresses & Suits',
          displayCategory: "men's clothing",
          item: 'dress shirt',
          highValue: 16,
          mediumValue: 9,
        },
      ],
    });

    const res = validateCatalogAuditPlan(source, plan);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.message.toLowerCase().includes('duplicate'))).toBe(true);

    // In annual mode, adding an item colliding with an untouched active source row also errors
    const annualCollision = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'add',
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Activewear & Sleepwear',
          displayCategory: "Men's Clothing",
          item: 'polo shirt'.replace('polo', 'dress'),
          highValue: 15,
          mediumValue: 8,
          rationale: 'Should collide with untouched row 2',
        },
      ],
    });
    expect(validateCatalogAuditPlan(source, annualCollision).ok).toBe(false);
  });

  it('validateCatalogAuditPlan_enforcesDepthAndNoAdjacentRepeats', () => {
    const source = [
      makeItem({ rowIndex: 2, category: 'Electronics', sub1: 'Audio', sub2: '', item: 'Radio', displayCategory: 'Electronics' }),
      makeItem({ rowIndex: 3, category: 'Luggage & Bags', sub1: '', sub2: '', item: 'Suitcase', displayCategory: 'Luggage & Bags' }),
      makeItem({ rowIndex: 4, category: 'Clothing & Accessories', sub1: "Men's", sub2: 'Shirts & Tops', item: 'Tee', displayCategory: "Men's Clothing" }),
    ];

    const badPlan = makePlan(source, {
      actions: [
        // sub2 under non-Clothing category
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Electronics',
          sub1: 'Audio',
          sub2: 'Vintage',
          displayCategory: 'Electronics',
          item: 'Radio',
          highValue: 20,
          mediumValue: 10,
        },
        // category === sub1 (case-insensitive)
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Luggage & Bags',
          sub1: 'luggage & bags',
          sub2: '',
          displayCategory: 'Luggage & Bags',
          item: 'Suitcase',
          highValue: 30,
          mediumValue: 15,
        },
        // sub2 with blank sub1
        {
          action: 'keep',
          sourceRowIndex: 4,
          category: 'Clothing & Accessories',
          sub1: '',
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Tee',
          highValue: 8,
          mediumValue: 4,
        },
      ],
    });

    const res = validateCatalogAuditPlan(source, badPlan);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);

    // merge with < 2 sourceRowIndices must fail
    const shortMergePlan = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'merge',
          sourceRowIndices: [2],
          category: 'Electronics',
          sub1: 'Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Radio',
          highValue: 20,
          mediumValue: 10,
          rationale: 'Too few sources',
        },
      ],
    });
    expect(validateCatalogAuditPlan(source, shortMergePlan).ok).toBe(false);
  });

  it('validateCatalogAuditPlan_flagsFragmentsAndLargeFmvSwingsAndHighDollar', () => {
    const source = [
      makeItem({
        rowIndex: 2,
        category: 'Bedding & Linens',
        sub1: 'Sheets',
        sub2: '',
        displayCategory: 'Bedding & Linens',
        item: 'Queen',
        effectiveHigh: 12,
        effectiveMedium: 6,
      }),
      makeItem({
        rowIndex: 3,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        displayCategory: "Men's Clothing",
        item: 'Flannel',
        effectiveHigh: 10,
        effectiveMedium: 5,
      }),
      makeItem({
        rowIndex: 4,
        category: 'Clothing & Accessories',
        sub1: "Women's",
        sub2: 'Activewear & Sleepwear',
        displayCategory: "Women's Clothing",
        item: 'Bra',
        effectiveHigh: 10,
        effectiveMedium: 5,
      }),
      makeItem({
        rowIndex: 5,
        category: 'Electronics',
        sub1: 'TVs & Home Audio',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'OLED TV (65-inch)',
        effectiveHigh: 300,
        effectiveMedium: 180,
      }),
    ];

    const plan = makePlan(source, {
      actions: [
        // Fragment 'Queen' + >50% swing (12 -> 25)
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Bedding & Linens',
          sub1: 'Sheets',
          sub2: '',
          displayCategory: 'Bedding & Linens',
          item: 'Queen',
          highValue: 25,
          mediumValue: 12,
        },
        // Fragment 'Flannel'
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Flannel',
          highValue: 12,
          mediumValue: 6,
        },
        // Fragment 'Bra'
        {
          action: 'keep',
          sourceRowIndex: 4,
          category: 'Clothing & Accessories',
          sub1: "Women's",
          sub2: 'Activewear & Sleepwear',
          displayCategory: "Women's Clothing",
          item: 'Bra',
          highValue: 10,
          mediumValue: 5,
        },
        // High dollar > 250 (approved)
        {
          action: 'keep',
          sourceRowIndex: 5,
          category: 'Electronics',
          sub1: 'TVs & Home Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'OLED TV (65-inch)',
          highValue: 320,
          mediumValue: 200,
          approved: true,
        },
      ],
    });

    const res = validateCatalogAuditPlan(source, plan);
    expect(res.ok).toBe(true);
    expect(res.flaggedEntries).toHaveLength(4);
    expect(res.flaggedEntries.filter((f) => !f.approved)).toHaveLength(3);
    expect(res.stats.unapprovedFlaggedCount).toBe(3);

    // Hard FMV errors: high < medium, medium < 0.50, high > 5000
    const badFmvPlan = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'add',
          category: 'Electronics',
          sub1: 'Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Bad Low',
          highValue: 1,
          mediumValue: 0.25,
          rationale: 'Too low',
        },
        {
          action: 'add',
          category: 'Electronics',
          sub1: 'Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Inverted',
          highValue: 10,
          mediumValue: 15,
          rationale: 'High < Med',
        },
        {
          action: 'add',
          category: 'Electronics',
          sub1: 'Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Too High',
          highValue: 5001,
          mediumValue: 2000,
          rationale: 'Over cap',
        },
      ],
    });
    const badFmvRes = validateCatalogAuditPlan(source, badFmvPlan);
    expect(badFmvRes.ok).toBe(false);
    expect(badFmvRes.errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('checkApplyReadiness', () => {
  it('checkApplyReadiness_blocksOnChecksumMismatchFlaggedOrExistingBackupTab', () => {
    const source = [
      makeItem({
        rowIndex: 2,
        category: 'Electronics',
        sub1: 'TVs & Home Audio',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'Smart TV (55-inch)',
        effectiveHigh: 200,
        effectiveMedium: 120,
      }),
    ];

    const unapprovedFlagPlan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Electronics',
          sub1: 'TVs & Home Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Smart TV (55-inch)',
          highValue: 300,
          mediumValue: 180,
          approved: false,
        },
      ],
    });

    // Blocked by unapproved flag + existing backup tab
    const blocked1 = checkApplyReadiness(source, unapprovedFlagPlan, [
      'Valuation Guide',
      'valuation guide legacy',
    ]);
    expect(blocked1.ok).toBe(false);
    expect(blocked1.blockers.length).toBeGreaterThanOrEqual(2);

    // Blocked by checksum mismatch
    const driftedSource = [makeItem({ ...source[0], effectiveHigh: 220 })];
    const approvedPlan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Electronics',
          sub1: 'TVs & Home Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Smart TV (55-inch)',
          highValue: 300,
          mediumValue: 180,
          approved: true,
        },
      ],
    });
    const blockedChecksum = checkApplyReadiness(driftedSource, approvedPlan, ['Valuation Guide']);
    expect(blockedChecksum.ok).toBe(false);
    expect(blockedChecksum.blockers.some((b) => b.toLowerCase().includes('checksum'))).toBe(true);

    // Passes when checksum matches, flags approved, and backup tab absent
    const ready = checkApplyReadiness(source, approvedPlan, ['Valuation Guide', 'Donations']);
    expect(ready.ok).toBe(true);
    expect(ready.blockers).toEqual([]);
  });
});

describe('buildRestructuredSheetRows', () => {
  it('buildRestructuredSheetRows_clearsLegacyFGWhenAuditedFmvLower', () => {
    const source = [
      // Row 2: original F=10, G=5 <= audited H=15, I=8 -> preserve F/G
      makeItem({
        rowIndex: 2,
        category: 'Luggage & Bags',
        sub1: '',
        sub2: '',
        displayCategory: 'Luggage & Bags',
        item: 'Carry-On Suitcase',
        highValue: 10,
        mediumValue: 5,
        effectiveHigh: 12,
        effectiveMedium: 6,
      }),
      // Row 3: original F=30 > audited H=20 -> clear BOTH F and G
      makeItem({
        rowIndex: 3,
        category: 'Electronics',
        sub1: 'Audio',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'Bluetooth Speaker',
        highValue: 30,
        mediumValue: 10,
        effectiveHigh: 30,
        effectiveMedium: 10,
      }),
      // Rows 4 & 5: merged -> F and G must be ''
      makeItem({
        rowIndex: 4,
        category: 'Appliances & Housekeeping',
        sub1: 'Vacuums',
        sub2: '',
        displayCategory: 'Appliances & Housekeeping',
        item: 'Upright Vacuum',
        highValue: 40,
        mediumValue: 20,
        effectiveHigh: 40,
        effectiveMedium: 20,
      }),
      makeItem({
        rowIndex: 5,
        category: 'Appliances & Housekeeping',
        sub1: 'Vacuums',
        sub2: '',
        displayCategory: 'Appliances & Housekeeping',
        item: 'Bagless Vacuum',
        highValue: 45,
        mediumValue: 22,
        effectiveHigh: 45,
        effectiveMedium: 22,
      }),
    ];

    const plan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Luggage & Bags',
          sub1: '',
          sub2: '',
          displayCategory: 'Luggage & Bags',
          item: 'Carry-On Suitcase',
          highValue: 15,
          mediumValue: 8,
        },
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Electronics',
          sub1: 'Audio',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Bluetooth Speaker',
          highValue: 20,
          mediumValue: 12,
        },
        {
          action: 'merge',
          sourceRowIndices: [4, 5],
          category: 'Appliances & Housekeeping',
          sub1: 'Vacuums',
          sub2: '',
          displayCategory: 'Appliances & Housekeeping',
          item: 'Upright Vacuum',
          highValue: 45,
          mediumValue: 25,
          rationale: 'Collapse duplicate vacuum rows',
        },
        {
          action: 'add',
          category: 'Kitchen & Dining',
          sub1: 'Small Appliances',
          sub2: '',
          displayCategory: 'Kitchen & Dining',
          item: 'Air Fryer',
          highValue: 40,
          mediumValue: 22,
          rationale: 'Modern appliance',
        },
      ],
    });

    const rows = buildRestructuredSheetRows(source, plan, 'audit-2026-12');
    expect(rows).toHaveLength(5); // header + 4 active rows

    // Header check (14 cols)
    expect(rows[0]).toEqual([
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

    // Sorted order: Appliances & Housekeeping (row 2), Electronics (row 3), Kitchen & Dining (row 4), Luggage & Bags (row 5)
    // Row 2: merge -> F='' G='', H=45, I=25, formulas reference row 2
    expect(rows[1][0]).toBe('Appliances & Housekeeping');
    expect(rows[1][5]).toBe('');
    expect(rows[1][6]).toBe('');
    expect(rows[1][7]).toBe(45);
    expect(rows[1][8]).toBe(25);
    expect(rows[1][9]).toBe('=IF(AND(F2="",H2=""),"",MAX(F2,H2))');
    expect(rows[1][10]).toBe('=IF(AND(G2="",I2=""),"",MAX(G2,I2))');
    expect(rows[1][11]).toBe(true);
    expect(rows[1][12]).toBe('audit-2026-12');
    expect(rows[1][13]).toBe('Appliances & Housekeeping');

    // Row 3: keep with orig F=30 > audited H=20 -> F='' G=''
    expect(rows[2][0]).toBe('Electronics');
    expect(rows[2][5]).toBe('');
    expect(rows[2][6]).toBe('');
    expect(rows[2][7]).toBe(20);
    expect(rows[2][8]).toBe(12);
    expect(rows[2][9]).toBe('=IF(AND(F3="",H3=""),"",MAX(F3,H3))');
    expect(rows[2][10]).toBe('=IF(AND(G3="",I3=""),"",MAX(G3,I3))');

    // Row 4: add -> F='' G=''
    expect(rows[3][0]).toBe('Kitchen & Dining');
    expect(rows[3][5]).toBe('');
    expect(rows[3][6]).toBe('');
    expect(rows[3][9]).toBe('=IF(AND(F4="",H4=""),"",MAX(F4,H4))');

    // Row 5: keep with orig F=10<=15, G=5<=8 -> F=10, G=5 preserved
    expect(rows[4][0]).toBe('Luggage & Bags');
    expect(rows[4][5]).toBe(10);
    expect(rows[4][6]).toBe(5);
    expect(rows[4][7]).toBe(15);
    expect(rows[4][8]).toBe(8);
    expect(rows[4][9]).toBe('=IF(AND(F5="",H5=""),"",MAX(F5,H5))');
    expect(rows[4][10]).toBe('=IF(AND(G5="",I5=""),"",MAX(G5,I5))');
    expect(rows[4][13]).toBe('Luggage & Bags');
  });

  it('sanitizes text cells against formula injection while leaving J/K formulas intact', () => {
    const source = [
      makeItem({
        rowIndex: 2,
        category: 'Electronics',
        sub1: '',
        sub2: '',
        displayCategory: '=HYPERLINK("bad")',
        item: '+cmd|calc',
        highValue: 10,
        mediumValue: 5,
      }),
    ];
    const plan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Electronics',
          sub1: '-sub',
          sub2: '',
          displayCategory: '=HYPERLINK("bad")',
          item: '+cmd|calc',
          highValue: 10,
          mediumValue: 5,
        },
      ],
    });
    const rows = buildRestructuredSheetRows(source, plan, '@tag');
    expect(rows[1][1]).toBe("'-sub");
    expect(rows[1][4]).toBe("'+cmd|calc");
    expect(rows[1][12]).toBe("'@tag");
    expect(rows[1][13]).toBe('\'=HYPERLINK("bad")');
    expect(rows[1][9]).toBe('=IF(AND(F2="",H2=""),"",MAX(F2,H2))');
  });
});

describe('renderCatalogAuditReport', () => {
  it('renderCatalogAuditReport_outputsCategoryGroupedMarkdown', () => {
    const source = [
      makeItem({
        rowIndex: 2,
        category: 'Clothing & Accessories',
        sub1: "Men's",
        sub2: 'Shirts & Tops',
        displayCategory: "Men's Clothing",
        item: 'Flannel',
        effectiveHigh: 12,
        effectiveMedium: 6,
      }),
      makeItem({
        rowIndex: 3,
        category: 'Electronics',
        sub1: 'Video',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'VCR',
        effectiveHigh: 15,
        effectiveMedium: 8,
      }),
      makeItem({
        rowIndex: 4,
        category: 'Electronics',
        sub1: 'Cameras',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'Digital Camera',
        effectiveHigh: 40,
        effectiveMedium: 20,
      }),
      makeItem({
        rowIndex: 5,
        category: 'Electronics',
        sub1: 'Cameras',
        sub2: '',
        displayCategory: 'Electronics',
        item: 'Digital Cameras',
        effectiveHigh: 45,
        effectiveMedium: 22,
      }),
    ];

    const plan = makePlan(source, {
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Clothing & Accessories',
          sub1: "Men's",
          sub2: 'Shirts & Tops',
          displayCategory: "Men's Clothing",
          item: 'Flannel Shirt',
          highValue: 14,
          mediumValue: 7,
          rationale: 'Qualify fragment name',
        },
        {
          action: 'retire',
          sourceRowIndex: 3,
          reason: 'Obsolete 1990s hardware',
        },
        {
          action: 'merge',
          sourceRowIndices: [4, 5],
          category: 'Electronics',
          sub1: 'Cameras & Photo',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Digital Camera',
          highValue: 45,
          mediumValue: 25,
          rationale: 'Deduplicate singular/plural',
        },
        {
          action: 'add',
          category: 'Electronics',
          sub1: 'Smart Home & Streaming',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Smart Speaker',
          highValue: 350,
          mediumValue: 200,
          rationale: 'High-value studio monitor',
        },
      ],
    });

    const validation = validateCatalogAuditPlan(source, plan);
    const md = renderCatalogAuditReport(source, plan, validation);

    expect(md).toContain('Summary');
    expect(md).toContain('Renames');
    expect(md).toContain('Merges');
    expect(md).toContain('Retirements');
    expect(md).toContain('Additions');
    expect(md).toContain('Flagged');
    expect(md).toContain('Flannel Shirt');
    expect(md).toContain('VCR');
    expect(md).toContain('Digital Camera');
    expect(md).toContain('Smart Speaker');
    expect(md).toContain('Clothing & Accessories');
    expect(md).toContain('Electronics');
  });

  it('blocks annual mode plans that contain merge actions during preflight readiness', () => {
    const source = [
      makeItem({ rowIndex: 2, category: 'Electronics', item: 'Item A', effectiveHigh: 20 }),
      makeItem({ rowIndex: 3, category: 'Electronics', item: 'Item B', effectiveHigh: 25 }),
    ];
    const plan = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'merge',
          sourceRowIndices: [2, 3],
          category: 'Electronics',
          sub1: '',
          sub2: '',
          displayCategory: 'Electronics',
          item: 'Combined Item',
          highValue: 25,
          mediumValue: 15,
          rationale: 'dedupe',
        },
      ],
    });
    const res = checkApplyReadiness(source, plan, ['Valuation Guide']);
    expect(res.ok).toBe(false);
    expect(res.validation.errors.some((e) => e.code === 'MERGE_NOT_SUPPORTED_IN_ANNUAL')).toBe(true);
    expect(res.blockers.some((b) => /merge actions/i.test(b))).toBe(true);
  });

  it('rejects targeting inactive source rows, handles missing optional fields without crashing, and renders collapsed sub3 Old Path', () => {
    const source = [
      makeItem({
        rowIndex: 2,
        category: 'Bedding & Linens',
        sub1: 'Bedroom',
        sub2: 'Sheets (Individual)',
        sub3: 'Fitted',
        path: ['Bedding & Linens', 'Bedroom', 'Sheets (Individual)', 'Fitted'],
        item: 'Queen',
        effectiveHigh: 20,
        effectiveMedium: 12,
        active: true,
      }),
      makeItem({
        rowIndex: 3,
        category: 'Electronics',
        item: 'Hidden VCR',
        effectiveHigh: 10,
        effectiveMedium: 5,
        active: false,
      }),
    ];

    const planWithInactiveAndMissingFields = makePlan(source, {
      mode: 'annual',
      actions: [
        {
          action: 'keep',
          sourceRowIndex: 2,
          category: 'Bedding & Linens',
          sub1: 'Sheets & Pillowcases',
          sub2: undefined as unknown as string,
          displayCategory: 'Bedding & Linens',
          item: 'Fitted Sheet (Queen)',
          highValue: 20,
          mediumValue: 12,
        },
        {
          action: 'keep',
          sourceRowIndex: 3,
          category: 'Electronics',
          sub1: '',
          sub2: '',
          displayCategory: undefined as unknown as string,
          item: 'Hidden VCR',
          highValue: 10,
          mediumValue: 5,
        },
      ],
    });

    const validation = validateCatalogAuditPlan(source, planWithInactiveAndMissingFields);
    expect(validation.errors.some((e) => e.code === 'INACTIVE_SOURCE_ROW')).toBe(true);
    expect(validation.errors.some((e) => e.code === 'MISSING_DISPLAY_CATEGORY')).toBe(true);
    expect(validation.stats.renamedOrMovedCount).toBeGreaterThanOrEqual(1);

    const md = renderCatalogAuditReport(source, planWithInactiveAndMissingFields, validation);
    expect(md).toContain('Bedding & Linens › Bedroom › Sheets (Individual) › Fitted › Queen');
  });
});

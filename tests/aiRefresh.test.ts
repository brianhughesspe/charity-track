import { describe, it, expect } from 'vitest';
import type { CatalogItem } from '../src/shared/types';
import {
  validateAiCompProposals,
  canApplyComp,
  filterApprovableComps,
  type AiCompProposal,
} from '../src/shared/aiCompValidator';

function makeCatalogItem(overrides: Partial<CatalogItem> = {}): CatalogItem {
  return {
    rowIndex: 2,
    category: 'Furniture',
    sub1: 'Living Room',
    sub2: 'Living Room',
    sub3: 'Living Room',
    path: ['Furniture', 'Living Room'],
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
    ...overrides,
  };
}

describe('aiCompValidator', () => {
  it('computes upward-only MAX effective values and leaves valid non-flagged entries unapproved by default', () => {
    const catalog = [
      makeCatalogItem({ rowIndex: 2, item: 'End Table', effectiveHigh: 25, effectiveMedium: 18 }),
      makeCatalogItem({ rowIndex: 3, item: 'Coffee Table', effectiveHigh: 60, effectiveMedium: 40 }),
    ];
    const proposals: AiCompProposal[] = [
      {
        rowIndex: 2,
        proposedHigh: 30,
        proposedMedium: 21,
        rationale: 'Goodwill/Salvation Army comps average $21-$30.',
        sources: ['https://satruck.org/donation-value-guide'],
      },
      {
        rowIndex: 3,
        proposedHigh: 50,
        proposedMedium: 35,
        rationale: 'Thrift comps slightly lower than existing catalog.',
        sources: ['https://goodwill.org'],
      },
    ];

    const validated = validateAiCompProposals(catalog, proposals);
    expect(validated).toHaveLength(2);

    // Row 2: 20% increase -> not flagged, effective = proposed, approved = false until human reviews
    expect(validated[0]).toMatchObject({
      rowIndex: 2,
      item: 'End Table',
      currentHigh: 25,
      proposedHigh: 30,
      effectiveHigh: 30,
      currentMedium: 18,
      proposedMedium: 21,
      effectiveMedium: 21,
      flagged: false,
      approved: false,
    });

    // Row 3: proposed < current -> upward-only MAX preserves current values
    expect(validated[1]).toMatchObject({
      rowIndex: 3,
      currentHigh: 60,
      proposedHigh: 50,
      effectiveHigh: 60,
      currentMedium: 40,
      proposedMedium: 35,
      effectiveMedium: 40,
      flagged: false,
      approved: false,
    });
  });

  it('flags jumps over 50 percent and blocks unapproved apply', () => {
    const catalog = [
      makeCatalogItem({ rowIndex: 10, item: 'Sofa', effectiveHigh: 100, effectiveMedium: 70 }),
      makeCatalogItem({ rowIndex: 11, item: 'Lamp', effectiveHigh: 20, effectiveMedium: 14 }),
    ];
    const proposals: AiCompProposal[] = [
      {
        rowIndex: 10,
        proposedHigh: 160, // +60% (> 50%)
        proposedMedium: 100,
        rationale: 'Large sectional thrift pricing.',
        sources: ['https://satruck.org'],
      },
      {
        rowIndex: 11,
        proposedHigh: 25, // +25% (<= 50%)
        proposedMedium: 25, // +78.6% (> 50%)
        rationale: 'Designer thrift lamp.',
        sources: ['https://goodwill.org'],
      },
    ];

    const validated = validateAiCompProposals(catalog, proposals);
    expect(validated).toHaveLength(2);
    expect(validated[0].flagged).toBe(true);
    expect(validated[0].approved).toBe(false);
    expect(validated[0].flagReason).toBe('Jump exceeds 50% threshold');
    expect(validated[1].flagged).toBe(true);
    expect(validated[1].approved).toBe(false);

    const { toApply, blocked } = filterApprovableComps(validated);
    expect(toApply).toEqual([]);
    expect(blocked).toHaveLength(2);
  });

  it('rejects negative, zero, NaN, and missing rationale proposals', () => {
    const catalog = [
      makeCatalogItem({ rowIndex: 2, item: 'End Table', effectiveHigh: 25, effectiveMedium: 18 }),
      makeCatalogItem({ rowIndex: 3, item: 'Chair', effectiveHigh: 30, effectiveMedium: 20 }),
      makeCatalogItem({ rowIndex: 4, item: 'Desk', effectiveHigh: 50, effectiveMedium: 35 }),
      makeCatalogItem({ rowIndex: 5, item: 'Shelf', effectiveHigh: 40, effectiveMedium: 28 }),
    ];
    const proposals: AiCompProposal[] = [
      { rowIndex: 2, proposedHigh: -10, proposedMedium: 18, rationale: 'Negative high', sources: [] },
      { rowIndex: 3, proposedHigh: 35, proposedMedium: 0, rationale: 'Zero medium', sources: [] },
      { rowIndex: 4, proposedHigh: Number.NaN, proposedMedium: 35, rationale: 'NaN high', sources: [] },
      { rowIndex: 5, proposedHigh: 45, proposedMedium: 30, rationale: '   ', sources: [] },
    ];

    const validated = validateAiCompProposals(catalog, proposals);
    expect(validated).toEqual([]);
  });

  it('allows apply only when explicitly approved and valid', () => {
    const catalog = [
      makeCatalogItem({ rowIndex: 2, item: 'End Table', effectiveHigh: 25, effectiveMedium: 18 }),
      makeCatalogItem({ rowIndex: 3, item: 'Sofa', effectiveHigh: 100, effectiveMedium: 70 }),
    ];
    const validated = validateAiCompProposals(catalog, [
      { rowIndex: 2, proposedHigh: 30, proposedMedium: 21, rationale: 'Valid comp', sources: ['https://satruck.org'] },
      { rowIndex: 3, proposedHigh: 200, proposedMedium: 140, rationale: 'Big jump', sources: ['https://satruck.org'] },
    ]);

    // Human approves row 2, leaves row 3 unapproved
    validated[0].approved = true;

    expect(canApplyComp(validated[0])).toBe(true);
    expect(canApplyComp(validated[1])).toBe(false);

    const { toApply, blocked } = filterApprovableComps(validated);
    expect(toApply).toHaveLength(1);
    expect(toApply[0].rowIndex).toBe(2);
    expect(blocked).toHaveLength(1);
    expect(blocked[0].rowIndex).toBe(3);
  });
});

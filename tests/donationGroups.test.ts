import { describe, it, expect } from 'vitest';
import type { DonationRecord } from '../src/shared/types';
import {
  formatBasketPreview,
  groupDonationsForView,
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
    ).toBe('3 items · Shirt, Table +1');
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
});

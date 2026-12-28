import { describe, it, expect } from 'vitest';
import type { DonationInput, CatalogItem } from '../src/shared/types';

describe('scaffold smoke test', () => {
  it('compiles shared types cleanly', () => {
    const sample: DonationInput = {
      charityId: 'c1',
      donationDate: '2026-02-17',
      type: 'cash',
      amount: 150,
      paymentType: 'Cash',
    };
    const item: Pick<CatalogItem, 'item' | 'effectiveHigh'> = {
      item: 'End Table',
      effectiveHigh: 25,
    };
    expect(sample.type).toBe('cash');
    expect(item.effectiveHigh).toBe(25);
  });
});

import { describe, it, expect } from 'vitest';
import { DonationWriteQueue } from '../src/client/writeQueue';
import type { DonationInput, DonationRecord } from '../src/shared/types';

function makeRecord(id: string, input: DonationInput): DonationRecord {
  return {
    donationId: id,
    userId: 'u1',
    taxYear: 2026,
    charityId: input.charityId,
    donationDate: input.donationDate,
    type: input.type,
    itemName: input.itemName || '',
    category: input.category || '',
    quality: input.quality || '',
    quantity: input.type === 'goods' ? Number(input.quantity) : null,
    unitFmv: input.type === 'goods' ? Number(input.unitFmv) : null,
    paymentType: input.paymentType || '',
    receiptRef: input.receiptRef || '',
    totalValue: 50,
    notes: '',
    sourceKey: '',
    createdAt: '2026-12-28T00:00:00Z',
    updatedAt: '2026-12-28T00:00:00Z',
  };
}

describe('DonationWriteQueue', () => {
  it('batches rapid enqueues into a single RPC and never overlaps concurrent flushes', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;
    const batchSizes: number[] = [];

    const queue = new DonationWriteQueue(async (inputs) => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      batchSizes.push(inputs.length);
      await new Promise((r) => setTimeout(r, 25));
      activeCalls--;
      return inputs.map((inp, idx) => makeRecord(`id-${batchSizes.length}-${idx}`, inp));
    }, 10);

    const sample = (n: number): DonationInput => ({
      charityId: 'c1',
      donationDate: '2026-06-01',
      type: 'goods',
      itemName: `Item ${n}`,
      quality: 'High',
      quantity: 1,
      unitFmv: 50,
    });

    // Enqueue 3 rapid items within the debounce window -> batched into 1 call
    const p1 = queue.enqueue(sample(1));
    const p2 = queue.enqueue(sample(2));
    const p3 = queue.enqueue(sample(3));

    // Wait until first batch is in flight, then enqueue a 4th -> must wait, never overlap
    await new Promise((r) => setTimeout(r, 15));
    const p4 = queue.enqueue(sample(4));

    const results = await Promise.all([p1, p2, p3, p4]);
    expect(results.map((r) => r.itemName)).toEqual(['Item 1', 'Item 2', 'Item 3', 'Item 4']);
    expect(maxConcurrent).toBe(1);
    expect(batchSizes).toEqual([3, 1]);
  });

  it('propagates server errors cleanly to all callers in the failed batch', async () => {
    const queue = new DonationWriteQueue(async () => {
      throw new Error('CONFLICT: Modified elsewhere');
    }, 5);

    const p1 = queue.enqueue({
      charityId: 'c1',
      donationDate: '2026-06-01',
      type: 'cash',
      amount: 100,
      paymentType: 'Cash',
    });
    await expect(p1).rejects.toThrow(/CONFLICT/);
  });
});

import { describe, it, expect } from 'vitest';
import { BatchWriteError, DonationWriteQueue } from '../src/client/writeQueue';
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

    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      batchSizes.push(inputs.length);
      await new Promise((r) => setTimeout(r, 25));
      activeCalls--;
      return {
        saved: inputs.map((inp, idx) => makeRecord(`id-${batchSizes.length}-${idx}`, inp)),
        deletedIds: deleteIds,
      };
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

  it('serializes mixed enqueue and enqueueBatch (saves + deletes) strictly FIFO with maxConcurrent = 1', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;
    const callLog: string[] = [];
    const pendingCounts: number[] = [];

    const queue = new DonationWriteQueue(
      async (inputs, deleteIds) => {
        activeCalls++;
        maxConcurrent = Math.max(maxConcurrent, activeCalls);
        callLog.push(`save:${inputs.length},del:${deleteIds.length}`);
        await new Promise((r) => setTimeout(r, 15));
        activeCalls--;
        return {
          saved: inputs.map((inp, idx) => makeRecord(`s-${callLog.length}-${idx}`, inp)),
          deletedIds: deleteIds,
        };
      },
      5,
      (count) => pendingCounts.push(count)
    );

    const pSave = queue.enqueue({
      charityId: 'c1',
      donationDate: '2026-12-29',
      type: 'cash',
      amount: 25,
      paymentType: 'Cash',
    });
    const pDelete = queue.enqueueBatch({ deleteIds: ['d1', 'd2'] });
    const pBasket = queue.enqueueBatch({
      inputs: [
        { charityId: 'c1', donationDate: '2026-12-29', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 2, unitFmv: 10 },
      ],
      deleteIds: ['d3'],
    });

    const [savedSingle, delRes, basketRes] = await Promise.all([pSave, pDelete, pBasket]);
    expect(maxConcurrent).toBe(1);
    expect(callLog).toEqual(['save:1,del:0', 'save:0,del:2', 'save:1,del:1']);
    expect(savedSingle.donationId).toBe('s-1-0');
    expect(delRes.deletedIds).toEqual(['d1', 'd2']);
    expect(basketRes.saved).toHaveLength(1);
    expect(basketRes.deletedIds).toEqual(['d3']);
    expect(pendingCounts[pendingCounts.length - 1]).toBe(0);
  });

  it('chunks batches > 50 and reports savedSoFar/deletedSoFar in BatchWriteError on partial chunk failure', async () => {
    let callIdx = 0;
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      callIdx++;
      if (callIdx === 2) {
        throw new Error('Network dropped on chunk 2');
      }
      return {
        saved: inputs.map((inp, i) => makeRecord(`ok-${callIdx}-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 5);

    const deleteIds = Array.from({ length: 75 }, (_, i) => `del-${i}`);
    let caught: unknown;
    try {
      await queue.enqueueBatch({ deleteIds });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BatchWriteError);
    const bwe = caught as BatchWriteError;
    expect(bwe.message).toMatch(/Network dropped on chunk 2/);
    expect(bwe.deletedSoFar).toHaveLength(50);
    expect(bwe.savedSoFar).toEqual([]);
  });

  it('clears queued not-yet-flushed jobs on clear() without executing them', async () => {
    let executed = 0;
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      executed++;
      return {
        saved: inputs.map((inp, i) => makeRecord(`id-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 50);

    const p1 = queue.enqueueBatch({ deleteIds: ['d1'] });
    queue.clear();
    await expect(p1).rejects.toThrow(/cleared/i);
    await new Promise((r) => setTimeout(r, 70));
    expect(executed).toBe(0);
    expect(queue.pendingCount).toBe(0);
  });
});

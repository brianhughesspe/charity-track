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

function sampleGoods(n: number, overrides: Partial<DonationInput> = {}): DonationInput {
  return {
    charityId: 'c1',
    donationDate: '2026-06-01',
    type: 'goods',
    itemName: `Item ${n}`,
    quality: 'High',
    quantity: 1,
    unitFmv: 50,
    ...overrides,
  };
}

describe('DonationWriteQueue', () => {
  it('batches rapid new creates for the same charity into a single RPC and never overlaps concurrent flushes', async () => {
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

    // Enqueue 3 rapid items within the debounce window -> batched into 1 call
    const p1 = queue.enqueue(sampleGoods(1));
    const p2 = queue.enqueue(sampleGoods(2));
    const p3 = queue.enqueue(sampleGoods(3));

    // Wait until first batch is in flight, then enqueue a 4th -> must wait, never overlap
    await new Promise((r) => setTimeout(r, 15));
    const p4 = queue.enqueue(sampleGoods(4));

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
      inputs: [sampleGoods(1, { itemName: 'Shirt', quantity: 2, unitFmv: 10 })],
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

  it('preserves FIFO barrier around enqueueBatch between single enqueue bursts', async () => {
    const callLog: string[] = [];
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      callLog.push(`save:${inputs.length},del:${deleteIds.length}`);
      return {
        saved: inputs.map((inp, idx) => makeRecord(`r-${callLog.length}-${idx}`, inp)),
        deletedIds: deleteIds,
      };
    }, 10);

    const p1 = queue.enqueue(sampleGoods(1));
    const p2 = queue.enqueue(sampleGoods(2));
    const pBatch = queue.enqueueBatch({ inputs: [sampleGoods(3)], deleteIds: ['d1'] });
    const p4 = queue.enqueue(sampleGoods(4));
    const p5 = queue.enqueue(sampleGoods(5));

    await Promise.all([p1, p2, pBatch, p4, p5]);
    expect(callLog).toEqual(['save:2,del:0', 'save:1,del:1', 'save:2,del:0']);
  });

  it('isolates single edits from creates and separates creates with different charityIds', async () => {
    const batches: Array<{ ids: Array<string | undefined>; charities: string[] }> = [];
    const queue = new DonationWriteQueue(async (inputs) => {
      batches.push({
        ids: inputs.map((i) => i.donationId),
        charities: inputs.map((i) => i.charityId),
      });
      if (inputs[0]?.donationId === 'edit-1') {
        throw new Error('CONFLICT: stale edit');
      }
      return {
        saved: inputs.map((inp, idx) => makeRecord(`ok-${batches.length}-${idx}`, inp)),
        deletedIds: [],
      };
    }, 10);

    const pEdit = queue.enqueue(sampleGoods(1, { donationId: 'edit-1', charityId: 'c1' }));
    const pCreate1 = queue.enqueue(sampleGoods(2, { charityId: 'c1' }));
    const pCreate2 = queue.enqueue(sampleGoods(3, { charityId: 'c1' }));
    const pOtherCharity = queue.enqueue(sampleGoods(4, { charityId: 'c2' }));

    await expect(pEdit).rejects.toThrow(/CONFLICT/);
    const [r1, r2, r3] = await Promise.all([pCreate1, pCreate2, pOtherCharity]);
    expect(r1.itemName).toBe('Item 2');
    expect(r2.itemName).toBe('Item 3');
    expect(r3.itemName).toBe('Item 4');
    expect(batches).toEqual([
      { ids: ['edit-1'], charities: ['c1'] },
      { ids: [undefined, undefined], charities: ['c1', 'c1'] },
      { ids: [undefined], charities: ['c2'] },
    ]);
  });

  it('splits > 50 rapid single enqueues into 50-row chunks', async () => {
    const sizes: number[] = [];
    const queue = new DonationWriteQueue(async (inputs) => {
      sizes.push(inputs.length);
      return {
        saved: inputs.map((inp, idx) => makeRecord(`id-${sizes.length}-${idx}`, inp)),
        deletedIds: [],
      };
    }, 10);

    const promises = Array.from({ length: 65 }, (_, i) => queue.enqueue(sampleGoods(i)));
    const results = await Promise.all(promises);
    expect(results).toHaveLength(65);
    expect(sizes).toEqual([50, 15]);
  });

  it('sends exact 50 inputs + 50 deletes in one combined RPC without splitting', async () => {
    const calls: Array<{ saves: number; deletes: number }> = [];
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      calls.push({ saves: inputs.length, deletes: deleteIds.length });
      return {
        saved: inputs.map((inp, i) => makeRecord(`s-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 5);

    const res = await queue.enqueueBatch({
      inputs: Array.from({ length: 50 }, (_, i) => sampleGoods(i)),
      deleteIds: Array.from({ length: 50 }, (_, i) => `d-${i}`),
    });
    expect(calls).toEqual([{ saves: 50, deletes: 50 }]);
    expect(res.saved).toHaveLength(50);
    expect(res.deletedIds).toHaveLength(50);
  });

  it('chunks deleteIds > 50 and reports savedSoFar/deletedSoFar in BatchWriteError on partial failure', async () => {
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

  it('chunks mixed inputs > 50 and deleteIds > 50 and preserves partial progress on later failure', async () => {
    const calls: Array<{ saves: number; deletes: number }> = [];
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      calls.push({ saves: inputs.length, deletes: deleteIds.length });
      if (calls.length === 3) {
        throw new Error('Delete chunk 1 failed');
      }
      return {
        saved: inputs.map((inp, i) => makeRecord(`s-${calls.length}-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 5);

    let caught: unknown;
    try {
      await queue.enqueueBatch({
        inputs: Array.from({ length: 60 }, (_, i) => sampleGoods(i)),
        deleteIds: Array.from({ length: 60 }, (_, i) => `del-${i}`),
      });
    } catch (err) {
      caught = err;
    }
    expect(calls).toEqual([
      { saves: 50, deletes: 0 },
      { saves: 10, deletes: 0 },
      { saves: 0, deletes: 50 },
    ]);
    expect(caught).toBeInstanceOf(BatchWriteError);
    const bwe = caught as BatchWriteError;
    expect(bwe.savedSoFar).toHaveLength(60);
    expect(bwe.deletedSoFar).toEqual([]);
  });

  it('rejects with BatchWriteError when server returns fewer saved records, fewer deletedIds, or empty response', async () => {
    const shortSaveQueue = new DonationWriteQueue(async (inputs, deleteIds) => {
      return {
        saved: inputs.slice(0, 1).map((inp, i) => makeRecord(`partial-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 5);

    let caught: unknown;
    try {
      await shortSaveQueue.enqueueBatch({
        inputs: [sampleGoods(1), sampleGoods(2)],
        deleteIds: ['d1'],
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BatchWriteError);
    const bwe = caught as BatchWriteError;
    expect(bwe.message).toMatch(/returned 1 of 2/i);
    expect(bwe.savedSoFar).toHaveLength(1);
    expect(bwe.deletedSoFar).toEqual(['d1']);

    const shortDeleteQueue = new DonationWriteQueue(async () => {
      return { saved: [], deletedIds: ['d1'] };
    }, 5);
    let delCaught: unknown;
    try {
      await shortDeleteQueue.enqueueBatch({ deleteIds: ['d1', 'd2'] });
    } catch (err) {
      delCaught = err;
    }
    expect(delCaught).toBeInstanceOf(BatchWriteError);
    expect((delCaught as BatchWriteError).message).toMatch(/returned 1 of 2 deleted/i);
    expect((delCaught as BatchWriteError).deletedSoFar).toEqual(['d1']);

    const emptyResQueue = new DonationWriteQueue(
      async () => undefined as unknown as { saved: DonationRecord[]; deletedIds?: string[] },
      5
    );
    await expect(emptyResQueue.enqueueBatch({ deleteIds: ['d1'] })).rejects.toThrow(
      /empty response/i
    );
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

  it('aborts remaining chunks on clear() mid-flight and preserves maxConcurrent = 1 for post-clear writes', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;
    const calls: string[] = [];
    let releaseFirstChunk: (() => void) | null = null;

    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      const tag = `s:${inputs.length},d:${deleteIds.length}`;
      calls.push(tag);
      if (calls.length === 1) {
        await new Promise<void>((r) => {
          releaseFirstChunk = r;
        });
      } else {
        await new Promise((r) => setTimeout(r, 10));
      }
      activeCalls--;
      return {
        saved: inputs.map((inp, i) => makeRecord(`ok-${calls.length}-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 5);

    const pBig = queue.enqueueBatch({
      inputs: Array.from({ length: 75 }, (_, i) => sampleGoods(i)),
    });

    // Wait for chunk 1 to enter sendBatch
    await new Promise((r) => setTimeout(r, 15));
    expect(calls).toEqual(['s:50,d:0']);
    expect(queue.pendingCount).toBe(1);

    // Clear while chunk 1 is in flight -> immediately rejects and sets pendingCount to 0
    queue.clear();
    expect(queue.pendingCount).toBe(0);
    await expect(pBig).rejects.toThrow(/cleared/i);

    // Enqueue 2 rapid items BEFORE chunk 1 finishes -> must wait for transport (maxConcurrent = 1)
    // and coalesce via debounce once transport frees
    const pAfter1 = queue.enqueue(sampleGoods(99));
    const pAfter2 = queue.enqueue(sampleGoods(100));
    expect(queue.pendingCount).toBe(2);
    expect(calls).toEqual(['s:50,d:0']);

    // Release chunk 1 -> chunk 2 of pBig MUST NOT run; pAfter1 & pAfter2 coalesce into 1 RPC
    releaseFirstChunk!();
    const [afterRes1, afterRes2] = await Promise.all([pAfter1, pAfter2]);
    expect(afterRes1.itemName).toBe('Item 99');
    expect(afterRes2.itemName).toBe('Item 100');
    expect(maxConcurrent).toBe(1);
    expect(calls).toEqual(['s:50,d:0', 's:2,d:0']);
    expect(queue.pendingCount).toBe(0);
  });

  it('immediately rejects an in-flight single enqueue on clear() without hanging', async () => {
    let releaseSingle: (() => void) | null = null;
    const queue = new DonationWriteQueue(async (inputs) => {
      await new Promise<void>((r) => {
        releaseSingle = r;
      });
      return {
        saved: inputs.map((inp, i) => makeRecord(`s-${i}`, inp)),
        deletedIds: [],
      };
    }, 5);

    const pSingle = queue.enqueue(sampleGoods(1));
    await new Promise((r) => setTimeout(r, 15));
    expect(queue.pendingCount).toBe(1);

    queue.clear();
    expect(queue.pendingCount).toBe(0);
    await expect(pSingle).rejects.toThrow(/cleared/i);
    releaseSingle!();
  });

  it('wraps non-Error throws and recovers cleanly for subsequent jobs', async () => {
    let call = 0;
    const queue = new DonationWriteQueue(async (inputs) => {
      call++;
      if (call === 1) throw 'raw string failure';
      return {
        saved: inputs.map((inp, i) => makeRecord(`ok-${i}`, inp)),
        deletedIds: [],
      };
    }, 5);

    await expect(queue.enqueue(sampleGoods(1))).rejects.toThrow(/raw string failure/);
    const ok = await queue.enqueue(sampleGoods(2));
    expect(ok.itemName).toBe('Item 2');
    expect(queue.pendingCount).toBe(0);
  });

  it('defensively copies caller inputs/arrays and resolves empty batches immediately', async () => {
    const receivedNames: string[] = [];
    const receivedDeletes: string[][] = [];
    const queue = new DonationWriteQueue(async (inputs, deleteIds) => {
      receivedNames.push(...inputs.map((i) => i.itemName || ''));
      receivedDeletes.push([...deleteIds]);
      return {
        saved: inputs.map((inp, i) => makeRecord(`id-${i}`, inp)),
        deletedIds: deleteIds,
      };
    }, 15);

    const empty = await queue.enqueueBatch({ inputs: [], deleteIds: [] });
    expect(empty).toEqual({ saved: [], deletedIds: [] });
    expect(receivedNames).toEqual([]);

    const mutableInput = sampleGoods(1, { itemName: 'Original' });
    const mutableDeletes = ['d1'];
    const p = queue.enqueueBatch({ inputs: [mutableInput], deleteIds: mutableDeletes });
    mutableInput.itemName = 'Mutated';
    mutableDeletes.push('d2');

    await p;
    expect(receivedNames).toEqual(['Original']);
    expect(receivedDeletes).toEqual([['d1']]);
  });
});

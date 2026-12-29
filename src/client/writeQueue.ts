import type { DonationInput, DonationRecord } from '../shared/types';

export interface BatchWriteResult {
  saved: DonationRecord[];
  deletedIds: string[];
}

export class BatchWriteError extends Error {
  constructor(
    message: string,
    public readonly savedSoFar: DonationRecord[],
    public readonly deletedSoFar: string[]
  ) {
    super(message);
    this.name = 'BatchWriteError';
  }
}

interface QueuedSingle {
  kind: 'single';
  input: DonationInput;
  resolve: (record: DonationRecord) => void;
  reject: (err: Error) => void;
}

interface QueuedBatch {
  kind: 'batch';
  inputs: DonationInput[];
  deleteIds: string[];
  resolve: (result: BatchWriteResult) => void;
  reject: (err: Error) => void;
}

type QueueEntry = QueuedSingle | QueuedBatch;

const MAX_CHUNK = 50;

/**
 * Serialized FIFO write queue for all donation saves and deletes. Rapid single-item
 * saves batch automatically into one `donationSaveBatch` RPC, and multi-item basket,
 * bulk, and delete operations run strictly in order (maxConcurrent = 1) with automatic
 * 50-row chunking so Google Sheets never sees overlapping concurrent writes from one tab.
 */
export class DonationWriteQueue {
  private pending: QueueEntry[] = [];
  private flushing = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sendBatch: (
      inputs: DonationInput[],
      deleteIds: string[]
    ) => Promise<{ saved: DonationRecord[]; deletedIds?: string[] }>,
    private readonly debounceMs = 40,
    private readonly onPendingChange?: (count: number) => void
  ) {}

  get pendingCount(): number {
    return this.pending.length + (this.flushing ? 1 : 0);
  }

  enqueue(input: DonationInput): Promise<DonationRecord> {
    return new Promise<DonationRecord>((resolve, reject) => {
      this.pending.push({ kind: 'single', input, resolve, reject });
      this.notify();
      this.scheduleFlush();
    });
  }

  enqueueBatch(job: {
    inputs?: DonationInput[];
    deleteIds?: string[];
  }): Promise<BatchWriteResult> {
    const inputs = job.inputs ? [...job.inputs] : [];
    const deleteIds = job.deleteIds ? [...job.deleteIds] : [];
    if (inputs.length === 0 && deleteIds.length === 0) {
      return Promise.resolve({ saved: [], deletedIds: [] });
    }
    return new Promise<BatchWriteResult>((resolve, reject) => {
      this.pending.push({ kind: 'batch', inputs, deleteIds, resolve, reject });
      this.notify();
      this.scheduleFlush();
    });
  }

  clear(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pending.length > 0) {
      const dropped = this.pending.splice(0, this.pending.length);
      const err = new Error('Write queue cleared');
      for (const entry of dropped) {
        entry.reject(err);
      }
    }
    this.notify();
  }

  private notify(): void {
    this.onPendingChange?.(this.pendingCount);
  }

  private scheduleFlush(): void {
    if (this.flushing) return;
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, this.debounceMs);
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.pending.length === 0) return;
    this.flushing = true;

    const head = this.pending[0];
    if (head.kind === 'single') {
      let count = 0;
      while (
        count < MAX_CHUNK &&
        count < this.pending.length &&
        this.pending[count].kind === 'single'
      ) {
        count++;
      }
      const batch = this.pending.splice(0, count) as QueuedSingle[];
      this.notify();

      try {
        const res = await this.sendBatch(
          batch.map((b) => b.input),
          []
        );
        for (let i = 0; i < batch.length; i++) {
          if (res.saved[i]) {
            batch[i].resolve(res.saved[i]);
          } else {
            batch[i].reject(new Error('Server did not return saved donation record.'));
          }
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err || 'Batch save failed'));
        for (const item of batch) {
          item.reject(error);
        }
      } finally {
        this.finishFlush();
      }
      return;
    }

    const job = this.pending.shift() as QueuedBatch;
    this.notify();

    const savedSoFar: DonationRecord[] = [];
    const deletedSoFar: string[] = [];
    try {
      if (job.inputs.length <= MAX_CHUNK && job.deleteIds.length <= MAX_CHUNK) {
        const res = await this.sendBatch(job.inputs, job.deleteIds);
        savedSoFar.push(...res.saved);
        deletedSoFar.push(...(res.deletedIds ?? job.deleteIds));
      } else {
        for (let i = 0; i < job.inputs.length; i += MAX_CHUNK) {
          const chunk = job.inputs.slice(i, i + MAX_CHUNK);
          const res = await this.sendBatch(chunk, []);
          savedSoFar.push(...res.saved);
        }
        for (let i = 0; i < job.deleteIds.length; i += MAX_CHUNK) {
          const chunk = job.deleteIds.slice(i, i + MAX_CHUNK);
          const res = await this.sendBatch([], chunk);
          deletedSoFar.push(...(res.deletedIds ?? chunk));
        }
      }
      job.resolve({ saved: savedSoFar, deletedIds: deletedSoFar });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Batch save failed');
      job.reject(new BatchWriteError(msg, savedSoFar, deletedSoFar));
    } finally {
      this.finishFlush();
    }
  }

  private finishFlush(): void {
    this.flushing = false;
    this.notify();
    if (this.pending.length > 0) {
      void this.flush();
    }
  }
}

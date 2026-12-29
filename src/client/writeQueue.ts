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
 * Serialized FIFO write queue for all donation saves and deletes. Rapid new single-item
 * saves for the same charity batch automatically into one `donationSaveBatch` RPC, edits
 * stay isolated so a CONFLICT cannot fail unrelated creates, and multi-item basket, bulk,
 * and delete operations run strictly in order (maxConcurrent = 1) with automatic 50-row
 * chunking so Google Sheets never sees overlapping concurrent writes from one tab.
 */
export class DonationWriteQueue {
  private pending: QueueEntry[] = [];
  private transportBusy = false;
  private inFlightVisible = false;
  private inFlightRejects: Array<(err: Error) => void> = [];
  private generation = 0;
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
    return this.pending.length + (this.inFlightVisible ? 1 : 0);
  }

  enqueue(input: DonationInput): Promise<DonationRecord> {
    const clonedInput: DonationInput = { ...input };
    return new Promise<DonationRecord>((resolve, reject) => {
      this.pending.push({ kind: 'single', input: clonedInput, resolve, reject });
      this.notify();
      this.scheduleFlush();
    });
  }

  enqueueBatch(job: {
    inputs?: DonationInput[];
    deleteIds?: string[];
  }): Promise<BatchWriteResult> {
    const inputs = job.inputs ? job.inputs.map((inp) => ({ ...inp })) : [];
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
    this.generation += 1;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.inFlightVisible = false;
    const err = new Error('Write queue cleared');
    if (this.inFlightRejects.length > 0) {
      const rejects = this.inFlightRejects.splice(0, this.inFlightRejects.length);
      for (const reject of rejects) {
        reject(err);
      }
    }
    if (this.pending.length > 0) {
      const dropped = this.pending.splice(0, this.pending.length);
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
    if (this.transportBusy) return;
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, this.debounceMs);
  }

  private async flush(): Promise<void> {
    if (this.transportBusy || this.pending.length === 0) return;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    const gen = this.generation;
    this.transportBusy = true;
    this.inFlightVisible = true;

    const head = this.pending[0];
    if (head.kind === 'single') {
      let count = 1;
      // Never coalesce an edit (donationId set) with other entries so a CONFLICT on an
      // update cannot blast unrelated creates; only coalesce new creates sharing a charity.
      if (!head.input.donationId) {
        const headCharityId = head.input.charityId;
        while (count < MAX_CHUNK && count < this.pending.length) {
          const next = this.pending[count];
          if (
            next.kind !== 'single' ||
            Boolean(next.input.donationId) ||
            next.input.charityId !== headCharityId
          ) {
            break;
          }
          count++;
        }
      }

      const batch = this.pending.splice(0, count) as QueuedSingle[];
      this.inFlightRejects = batch.map((b) => b.reject);
      this.notify();

      try {
        const res = await this.sendBatch(
          batch.map((b) => ({ ...b.input })),
          []
        );
        if (gen !== this.generation) return;
        this.inFlightRejects = [];
        const savedList = Array.isArray(res?.saved) ? res.saved : [];
        for (let i = 0; i < batch.length; i++) {
          if (savedList[i]) {
            batch[i].resolve(savedList[i]);
          } else {
            batch[i].reject(new Error('Server did not return saved donation record.'));
          }
        }
      } catch (err) {
        if (gen !== this.generation) return;
        this.inFlightRejects = [];
        const error = err instanceof Error ? err : new Error(String(err || 'Batch save failed'));
        for (const item of batch) {
          item.reject(error);
        }
      } finally {
        this.finishFlush(gen);
      }
      return;
    }

    const job = this.pending.shift() as QueuedBatch;
    this.inFlightRejects = [job.reject];
    this.notify();

    const savedSoFar: DonationRecord[] = [];
    const deletedSoFar: string[] = [];

    const recordChunkResult = (
      res: { saved: DonationRecord[]; deletedIds?: string[] } | undefined,
      expectedInputs: number,
      chunkDeletes: string[]
    ) => {
      if (!res || typeof res !== 'object') {
        throw new Error('Server returned an empty response.');
      }
      const returnedSaved = Array.isArray(res.saved) ? res.saved : [];
      if (returnedSaved.length > 0) savedSoFar.push(...returnedSaved);
      const hasExplicitDeletes = res.deletedIds !== undefined;
      const returnedDeletes = hasExplicitDeletes
        ? Array.isArray(res.deletedIds)
          ? res.deletedIds
          : []
        : chunkDeletes;
      if (returnedDeletes.length > 0) deletedSoFar.push(...returnedDeletes);

      if (returnedSaved.length !== expectedInputs) {
        throw new Error(
          `Server returned ${returnedSaved.length} of ${expectedInputs} saved donation records.`
        );
      }
      if (hasExplicitDeletes && returnedDeletes.length !== chunkDeletes.length) {
        throw new Error(
          `Server returned ${returnedDeletes.length} of ${chunkDeletes.length} deleted donation IDs.`
        );
      }
    };

    try {
      if (job.inputs.length <= MAX_CHUNK && job.deleteIds.length <= MAX_CHUNK) {
        const res = await this.sendBatch(
          job.inputs.map((inp) => ({ ...inp })),
          [...job.deleteIds]
        );
        if (gen !== this.generation) return;
        recordChunkResult(res, job.inputs.length, job.deleteIds);
      } else {
        for (let i = 0; i < job.inputs.length; i += MAX_CHUNK) {
          if (gen !== this.generation) return;
          const chunk = job.inputs.slice(i, i + MAX_CHUNK).map((inp) => ({ ...inp }));
          const res = await this.sendBatch(chunk, []);
          if (gen !== this.generation) return;
          recordChunkResult(res, chunk.length, []);
        }
        for (let i = 0; i < job.deleteIds.length; i += MAX_CHUNK) {
          if (gen !== this.generation) return;
          const chunk = job.deleteIds.slice(i, i + MAX_CHUNK);
          const res = await this.sendBatch([], [...chunk]);
          if (gen !== this.generation) return;
          recordChunkResult(res, 0, chunk);
        }
      }
      if (gen !== this.generation) return;
      this.inFlightRejects = [];
      job.resolve({ saved: savedSoFar, deletedIds: deletedSoFar });
    } catch (err) {
      if (gen !== this.generation) return;
      this.inFlightRejects = [];
      const msg = err instanceof Error ? err.message : String(err || 'Batch save failed');
      job.reject(new BatchWriteError(msg, savedSoFar, deletedSoFar));
    } finally {
      this.finishFlush(gen);
    }
  }

  private finishFlush(gen: number): void {
    this.transportBusy = false;
    if (gen === this.generation) {
      this.inFlightVisible = false;
      this.inFlightRejects = [];
      this.notify();
      if (this.pending.length > 0) {
        if (this.flushTimer !== null) {
          clearTimeout(this.flushTimer);
          this.flushTimer = null;
        }
        void this.flush();
      }
    } else if (this.pending.length > 0) {
      this.scheduleFlush();
    }
  }
}

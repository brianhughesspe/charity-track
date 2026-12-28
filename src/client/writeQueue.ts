import type { DonationInput, DonationRecord } from '../shared/types';

interface QueuedSave {
  input: DonationInput;
  resolve: (record: DonationRecord) => void;
  reject: (err: Error) => void;
}

/**
 * Serialized FIFO write queue that automatically batches concurrent/rapid donation
 * saves into a single `donationSaveBatch` RPC so Google Sheets never sees overlapping
 * concurrent writes from the same client.
 */
export class DonationWriteQueue {
  private pending: QueuedSave[] = [];
  private flushing = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sendBatch: (inputs: DonationInput[]) => Promise<DonationRecord[]>,
    private readonly debounceMs = 40,
    private readonly onPendingChange?: (count: number) => void
  ) {}

  get pendingCount(): number {
    return this.pending.length + (this.flushing ? 1 : 0);
  }

  enqueue(input: DonationInput): Promise<DonationRecord> {
    return new Promise<DonationRecord>((resolve, reject) => {
      this.pending.push({ input, resolve, reject });
      this.notify();
      this.scheduleFlush();
    });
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
    const batch = this.pending.splice(0, 50);
    this.notify();

    try {
      const saved = await this.sendBatch(batch.map((b) => b.input));
      for (let i = 0; i < batch.length; i++) {
        if (saved[i]) {
          batch[i].resolve(saved[i]);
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
      this.flushing = false;
      this.notify();
      if (this.pending.length > 0) {
        void this.flush();
      }
    }
  }
}

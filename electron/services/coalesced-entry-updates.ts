import type { NormalizedEntry } from '@shared/normalized-message-v2';

/** Keep only the newest snapshot of each streaming entry between database writes. */
export class CoalescedEntryUpdates {
  private readonly pending = new Map<string, NormalizedEntry>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: {
      delayMs: number;
      persist: (entry: NormalizedEntry) => Promise<void>;
      onError: (error: unknown) => void;
    },
  ) {}

  schedule(entry: NormalizedEntry): void {
    this.pending.set(entry.id, entry);
    if (this.timer !== null) return;

    this.timer = setTimeout(() => {
      void this.flush();
    }, this.options.delayMs);
  }

  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pending.size === 0) return this.writes;

    const batch = [...this.pending.values()];
    this.pending.clear();
    this.writes = this.writes.then(async () => {
      for (const entry of batch) {
        try {
          await this.options.persist(entry);
        } catch (error) {
          this.options.onError(error);
        }
      }
    });
    return this.writes;
  }

  async drain(): Promise<void> {
    await this.flush();
  }
}

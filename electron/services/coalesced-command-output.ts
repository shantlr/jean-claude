/** Buffer command deltas and emit one ordered batch per entry per interval. */
export class CoalescedCommandOutput {
  private readonly pending = new Map<string, string[]>();
  private readonly queued: Array<readonly [string, string]> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: {
      delayMs: number;
      onBatch: (entryId: string, content: string) => Promise<void>;
      onError: (error: unknown) => void;
    },
  ) {}

  schedule(entryId: string, delta: string): void {
    const chunks = this.pending.get(entryId) ?? [];
    chunks.push(delta);
    this.pending.set(entryId, chunks);
    if (this.timer !== null) return;
    this.timer = setTimeout(() => { void this.flush(); }, this.options.delayMs);
  }

  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pending.size === 0 && this.queued.length === 0) return this.writes;
    const batch = [...this.pending].map(([entryId, chunks]) => [entryId, chunks.join('')] as const);
    this.pending.clear();
    this.queued.push(...batch);
    this.writes = this.writes.then(async () => {
      while (this.queued.length > 0) {
        const [entryId, content] = this.queued[0];
        try {
          await this.options.onBatch(entryId, content);
          this.queued.shift();
        } catch (error) {
          this.options.onError(error);
          break;
        }
      }
    });
    return this.writes;
  }

  async drain(): Promise<void> {
    await this.flush();
    if (this.queued.length > 0) await this.flush();
    if (this.queued.length > 0) {
      throw new Error('Failed to persist command output after retry');
    }
  }

  /** A persisted final result supersedes any failed batches for this entry. */
  discard(entryId: string): void {
    this.pending.delete(entryId);
    for (let i = this.queued.length - 1; i >= 0; i--) {
      if (this.queued[i][0] === entryId) this.queued.splice(i, 1);
    }
  }
}

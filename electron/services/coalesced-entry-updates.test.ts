import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedEntry } from '@shared/normalized-message-v2';

import { CoalescedEntryUpdates } from './coalesced-entry-updates';

function entry(id: string, value: string) {
  return {
    id,
    date: '2026-11-12T08:30:00.000Z',
    type: 'assistant-message' as const,
    value,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('CoalescedEntryUpdates', () => {
  it('persists only the latest snapshot per entry during each interval', async () => {
    vi.useFakeTimers();
    const persist = vi.fn(async (_saved: NormalizedEntry) => {});
    const writer = new CoalescedEntryUpdates({
      delayMs: 250,
      persist,
      onError: vi.fn(),
    });

    writer.schedule(entry('command-1', 'first'));
    writer.schedule(entry('command-1', 'latest'));
    writer.schedule(entry('command-2', 'other'));
    await vi.advanceTimersByTimeAsync(249);
    expect(persist).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(persist.mock.calls.map(([saved]) => saved)).toEqual([
      entry('command-1', 'latest'),
      entry('command-2', 'other'),
    ]);

    writer.schedule(entry('command-1', 'final'));
    await writer.drain();
    expect(persist).toHaveBeenLastCalledWith(entry('command-1', 'final'));
  });

  it('waits for an older write before saving a newer snapshot', async () => {
    let releaseFirst!: () => void;
    const firstWrite = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const persisted: string[] = [];
    const writer = new CoalescedEntryUpdates({
      delayMs: 250,
      persist: async (saved) => {
        if (saved.id === 'command-1') await firstWrite;
        persisted.push(saved.id);
      },
      onError: vi.fn(),
    });

    writer.schedule(entry('command-1', 'first'));
    const firstFlush = writer.flush();
    writer.schedule(entry('command-2', 'second'));
    const secondFlush = writer.flush();
    expect(persisted).toEqual([]);

    releaseFirst();
    await Promise.all([firstFlush, secondFlush]);
    expect(persisted).toEqual(['command-1', 'command-2']);
  });

  it('reports a failed write and continues with later updates', async () => {
    const onError = vi.fn();
    const persist = vi.fn()
      .mockRejectedValueOnce(new Error('database busy'))
      .mockResolvedValueOnce(undefined);
    const writer = new CoalescedEntryUpdates({
      delayMs: 250,
      persist,
      onError,
    });

    writer.schedule(entry('command-1', 'first'));
    await writer.flush();
    writer.schedule(entry('command-1', 'final'));
    await writer.drain();

    expect(onError).toHaveBeenCalledOnce();
    expect(persist).toHaveBeenLastCalledWith(entry('command-1', 'final'));
  });
});

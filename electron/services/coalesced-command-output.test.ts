import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoalescedCommandOutput } from './coalesced-command-output';

afterEach(() => vi.useRealTimers());

describe('CoalescedCommandOutput', () => {
  it('emits ordered deltas once per second and flushes the final batch', async () => {
    vi.useFakeTimers();
    const batches: Array<[string, string]> = [];
    const output = new CoalescedCommandOutput({
      delayMs: 1000,
      onBatch: async (id, content) => { batches.push([id, content]); },
      onError: vi.fn(),
    });
    output.schedule('one', 'a');
    output.schedule('one', 'b');
    output.schedule('two', 'x');
    await vi.advanceTimersByTimeAsync(999);
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(batches).toEqual([['one', 'ab'], ['two', 'x']]);
    output.schedule('one', 'c');
    await output.drain();
    expect(batches).toEqual([['one', 'ab'], ['two', 'x'], ['one', 'c']]);
  });

  it('retries a failed append before later output during interruption', async () => {
    const batches: string[] = [];
    const onError = vi.fn();
    let failOnce = true;
    const output = new CoalescedCommandOutput({
      delayMs: 1000,
      onBatch: async (_id, content) => {
        if (failOnce) {
          failOnce = false;
          throw new Error('busy');
        }
        batches.push(content);
      },
      onError,
    });
    output.schedule('one', 'first');
    await output.flush();
    output.schedule('one', 'second');
    await output.drain();
    expect(batches).toEqual(['first', 'second']);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('does not retry a failed batch after the final result is saved', async () => {
    const onBatch = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined);
    const output = new CoalescedCommandOutput({
      delayMs: 1000, onBatch, onError: vi.fn(),
    });
    output.schedule('one', 'streamed');
    await output.flush();
    output.discard('one');
    await output.drain();
    expect(onBatch).toHaveBeenCalledOnce();
  });
});

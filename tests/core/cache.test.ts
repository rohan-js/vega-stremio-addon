import { afterEach, describe, expect, it, vi } from 'vitest';
import { AsyncTtlCache } from '../../src/core/cache.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('AsyncTtlCache', () => {
  it('stores, retrieves, deletes, and clears entries', () => {
    const cache = new AsyncTtlCache<string>(10);
    expect(cache.size).toBe(0);
    expect(cache.get('missing')).toBeUndefined();

    cache.set('a', 'alpha', 60);
    cache.set('b', 'beta', 60);
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe('alpha');

    cache.delete('a');
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(1);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('b')).toBeUndefined();
  });

  it('ignores non-positive TTL values on set', () => {
    const cache = new AsyncTtlCache<string>(10);
    cache.set('zero', 'value', 0);
    cache.set('negative', 'value', -10);
    expect(cache.size).toBe(0);
    expect(cache.get('zero')).toBeUndefined();
    expect(cache.get('negative')).toBeUndefined();
  });

  it('expires entries strictly once TTL elapses', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
    const cache = new AsyncTtlCache<number>(10);

    cache.set('k', 42, 5);
    vi.advanceTimersByTime(4999);
    expect(cache.get('k')).toBe(42);

    vi.advanceTimersByTime(1);
    expect(cache.get('k')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('evicts the least-recently-used entry when maxEntries is exceeded', () => {
    const cache = new AsyncTtlCache<string>(2);
    cache.set('a', '1', 60);
    cache.set('b', '2', 60);
    // Touch 'a' so 'b' becomes the least recently used entry.
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3', 60);

    expect(cache.size).toBe(2);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
  });

  it('coalesces concurrent getOrLoad calls and caches the resolved value', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
    const cache = new AsyncTtlCache<string>(10);

    let resolveLoader!: (value: string) => void;
    const loader = vi.fn(
      () =>
        new Promise<string>(resolve => {
          resolveLoader = resolve;
        }),
    );

    const p1 = cache.getOrLoad('shared', 30, loader);
    const p2 = cache.getOrLoad('shared', 30, loader);
    const p3 = cache.getOrLoad('shared', 30, loader);

    expect(loader).toHaveBeenCalledTimes(1);
    resolveLoader('loaded-value');

    await expect(Promise.all([p1, p2, p3])).resolves.toEqual(['loaded-value', 'loaded-value', 'loaded-value']);

    // Subsequent call hits the cache without re-running loader.
    await expect(cache.getOrLoad('shared', 30, loader)).resolves.toBe('loaded-value');
    expect(loader).toHaveBeenCalledTimes(1);

    // After TTL expires, loader is invoked again.
    vi.advanceTimersByTime(30_000);
    const freshLoader = vi.fn(async () => 'reloaded');
    await expect(cache.getOrLoad('shared', 30, freshLoader)).resolves.toBe('reloaded');
    expect(freshLoader).toHaveBeenCalledTimes(1);
  });

  it('does not keep rejected promises in cache or inFlight so retries succeed', async () => {
    const cache = new AsyncTtlCache<string>(10);
    const error = new Error('transient upstream failure');

    let rejectFirst!: (reason?: unknown) => void;
    const failingLoader = vi.fn(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );

    const p1 = cache.getOrLoad('flaky', 60, failingLoader);
    const p2 = cache.getOrLoad('flaky', 60, failingLoader);
    expect(failingLoader).toHaveBeenCalledTimes(1);

    rejectFirst(error);
    await expect(p1).rejects.toBe(error);
    await expect(p2).rejects.toBe(error);
    expect(cache.get('flaky')).toBeUndefined();
    expect(cache.size).toBe(0);

    const recoveryLoader = vi.fn(async () => 'recovered');
    await expect(cache.getOrLoad('flaky', 60, recoveryLoader)).resolves.toBe('recovered');
    expect(recoveryLoader).toHaveBeenCalledTimes(1);
    expect(cache.get('flaky')).toBe('recovered');
  });
});

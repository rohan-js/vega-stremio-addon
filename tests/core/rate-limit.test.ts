import { describe, expect, it } from 'vitest';
import { TokenBucketLimiter } from '../../src/core/rate-limit.js';

describe('TokenBucketLimiter', () => {
  it('allows up to burst capacity and denies subsequent requests until refilled', () => {
    const limiter = new TokenBucketLimiter(60, 3); // 1 token/sec, burst 3
    const t0 = 1_000_000;

    expect(limiter.consume('ip1', t0)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 2 });
    expect(limiter.consume('ip1', t0)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 1 });
    expect(limiter.consume('ip1', t0)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 0 });
    expect(limiter.consume('ip1', t0)).toEqual({ allowed: false, retryAfterSeconds: 1, remaining: 0 });
  });

  it('refills tokens over time and computes retryAfterSeconds accurately', () => {
    const limiter = new TokenBucketLimiter(30, 2); // 0.5 tokens/sec (1 token every 2000ms)
    const t0 = 2_000_000;

    expect(limiter.consume('ip1', t0).allowed).toBe(true);
    expect(limiter.consume('ip1', t0).allowed).toBe(true);

    // 500ms later: 0.25 tokens -> still denied, need 0.75 tokens = 1500ms -> ceil 2s.
    expect(limiter.consume('ip1', t0 + 500)).toEqual({ allowed: false, retryAfterSeconds: 2, remaining: 0 });

    // 1000ms later (total 1500ms): 0.75 tokens -> still denied, need 0.25 tokens = 500ms -> ceil 1s.
    expect(limiter.consume('ip1', t0 + 1500)).toEqual({ allowed: false, retryAfterSeconds: 1, remaining: 0 });

    // 2000ms after empty: exactly 1 token refilled -> allowed.
    expect(limiter.consume('ip1', t0 + 2000)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 0 });

    // Long idle caps at burst capacity (2), leaving 1 after consuming 1.
    expect(limiter.consume('ip1', t0 + 600_000)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 1 });
  });

  it('prunes stale buckets explicitly and opportunistically on consume', () => {
    const limiter = new TokenBucketLimiter(60, 2); // staleAfterMs = 2000ms
    const t0 = 3_000_000;

    limiter.consume('a', t0);
    limiter.consume('b', t0 + 1000);
    expect(limiter.prune(t0 + 2000)).toBe(1); // only 'a' is stale

    // Trigger opportunistic prune via consume after max(60_000, staleAfterMs).
    limiter.consume('c', t0 + 70_000);
    // 'b' was pruned and recreated fresh with full burst (2 -> remaining 1).
    expect(limiter.consume('b', t0 + 70_000)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 1 });
  });

  it('evicts the least-recently-used key when maxKeys is reached', () => {
    const limiter = new TokenBucketLimiter(1, 2, 2); // slow refill so entries are not stale
    const t0 = 4_000_000;

    // Fill 'a' to 1 remaining, 'b' to 1 remaining.
    expect(limiter.consume('a', t0).remaining).toBe(1);
    expect(limiter.consume('b', t0).remaining).toBe(1);

    // Touch 'a' so it becomes most-recently-used (remaining 0).
    expect(limiter.consume('a', t0 + 10).remaining).toBe(0);

    // Insert 'c': must evict 'b' (LRU), keeping 'a'.
    expect(limiter.consume('c', t0 + 20).remaining).toBe(1);

    // 'a' should still be present and denied.
    expect(limiter.consume('a', t0 + 30).allowed).toBe(false);

    // 'b' was evicted; inserting it again gets fresh burst (remaining 1) and evicts 'c' (now LRU).
    expect(limiter.consume('b', t0 + 40)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 1 });
    expect(limiter.consume('c', t0 + 50)).toEqual({ allowed: true, retryAfterSeconds: 0, remaining: 1 });
  });
});

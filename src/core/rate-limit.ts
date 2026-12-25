interface Bucket {
  tokens: number;
  updatedAt: number;
}

/** Small bounded token-bucket limiter keyed by client identity. */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly staleAfterMs: number;
  private lastPruneAt = 0;

  constructor(perMinute: number, burst: number, private readonly maxKeys = 20_000) {
    this.capacity = Math.max(1, burst);
    this.refillPerMs = Math.max(1, perMinute) / 60_000;
    this.staleAfterMs = Math.ceil(this.capacity / this.refillPerMs);
  }

  prune(now = Date.now()): number {
    let removed = 0;
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.updatedAt >= this.staleAfterMs) {
        this.buckets.delete(key);
        removed += 1;
      }
    }
    this.lastPruneAt = now;
    return removed;
  }

  consume(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    if (this.buckets.size > 0 && now - this.lastPruneAt >= Math.max(60_000, this.staleAfterMs)) {
      this.prune(now);
    }
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) {
        this.prune(now);
      }
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      bucket = { tokens: this.capacity, updatedAt: now };
      this.buckets.set(key, bucket);
    } else {
      // Refresh insertion order so fallback eviction drops the least-recently-used key.
      this.buckets.delete(key);
      this.buckets.set(key, bucket);
    }
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
    bucket.updatedAt = now;
    if (bucket.tokens < 1) {
      return { allowed: false, retryAfterSeconds: Math.ceil((1 - bucket.tokens) / this.refillPerMs / 1000), remaining: 0 };
    }
    bucket.tokens -= 1;
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.floor(bucket.tokens) };
  }
}

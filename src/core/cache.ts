import { LRUCache } from 'lru-cache';

export class AsyncTtlCache<T> {
  private readonly cache: LRUCache<string, { value: T; expiresAt: number }>;
  private readonly inFlight = new Map<string, Promise<T | undefined>>();

  constructor(maxEntries: number) {
    this.cache = new LRUCache({ max: maxEntries });
  }

  get(key: string): T | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T, ttlSeconds: number): void {
    if (ttlSeconds <= 0) return;
    this.cache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  get size(): number {
    return this.cache.size;
  }

  /** Coalesce concurrent identical requests and avoid caching rejected promises. */
  async getOrLoad(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const existing = this.inFlight.get(key);
    if (existing) return (await existing) as T;
    const promise = loader()
      .then(value => {
        this.set(key, value, ttlSeconds);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}

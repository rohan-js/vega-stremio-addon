import type { AppConfig } from '../config.js';
import type {
  HealthRecord, InstallConfig, MediaMetadata, MediaRequest, Provider, ProviderDescriptor, ProviderStream, ResolvedStream,
} from '../types.js';
import { AsyncTtlCache } from './cache.js';
import { HealthRegistry } from './health.js';
import { SafeHttpClient } from './http.js';
import { MetadataService } from './metadata.js';
import { canonicalStreamKey, normalizeProviderStreams, sortStreams } from './quality.js';
import { isSfwMetadata } from './text.js';

export interface RuntimeOptions {
  config: AppConfig;
  providers: Provider[];
  http?: SafeHttpClient;
  health?: HealthRegistry;
  metadata?: MetadataService;
  defaultEnabledIds?: Set<string>;
  requireHealthForDefault?: boolean;
  env?: Record<string, string | undefined>;
}

export interface ResolveOutcome {
  streams: ResolvedStream[];
  metadata: MediaMetadata | null;
  queriedProviderIds: string[];
  failedProviderIds: string[];
  durationMs: number;
  sfwBlocked: boolean;
}

function providerTimeout(ms: number, parent: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Provider timeout')), ms);
  timer.unref();
  const onAbort = () => controller.abort(parent.reason);
  if (parent.aborted) controller.abort(parent.reason);
  else parent.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', onAbort);
    },
  };
}

export class ProviderRuntime {
  readonly config: AppConfig;
  readonly http: SafeHttpClient;
  readonly proxyHttp: SafeHttpClient;
  readonly health: HealthRegistry;
  readonly metadata: MetadataService;
  private readonly providers: Provider[];
  private readonly defaultEnabled: Set<string>;
  private readonly requireHealthForDefault: boolean;
  private readonly env: Record<string, string | undefined>;
  private readonly streamCache: AsyncTtlCache<ProviderStream[]>;
  private readonly metaCache: AsyncTtlCache<MediaMetadata>;
  private readonly runningHealthChecks = new Set<string>();
  private healthTimer: NodeJS.Timeout | undefined;

  constructor(options: RuntimeOptions) {
    this.config = options.config;
    this.http = options.http ?? new SafeHttpClient({ timeoutMs: options.config.providerStageTimeoutMs });
    this.proxyHttp = options.http ?? new SafeHttpClient({ timeoutMs: 120_000 });
    this.health = options.health ?? new HealthRegistry(options.config.healthRegion);
    this.metadata = options.metadata ?? new MetadataService(options.config.metaTtlSeconds, options.config.cacheMaxEntries);
    this.providers = options.providers;
    this.defaultEnabled = options.defaultEnabledIds ?? new Set(options.providers.filter(p => p.descriptor.sfw.approved).map(p => p.descriptor.id));
    this.requireHealthForDefault = options.requireHealthForDefault ?? false;
    this.env = options.env ?? process.env;
    this.streamCache = new AsyncTtlCache(options.config.cacheMaxEntries);
    this.metaCache = new AsyncTtlCache(options.config.cacheMaxEntries);
    for (const provider of this.providers) this.health.register(provider.descriptor);
  }

  async initialize(): Promise<void> {
    await this.health.load();
  }

  getProviders(): Provider[] {
    return this.providers;
  }

  getProvider(id: string): Provider | undefined {
    return this.providers.find(p => p.descriptor.id === id);
  }

  private isEligible(descriptor: ProviderDescriptor): boolean {
    if (!descriptor.sfw.reviewed || !descriptor.sfw.approved) return false;
    if (descriptor.privateOnly) return false;
    if (descriptor.requiresEnv?.some(key => !this.env[key])) return false;
    if (!this.defaultEnabled.has(descriptor.id)) return false;
    return true;
  }

  isAvailable(descriptor: ProviderDescriptor): boolean {
    if (!this.isEligible(descriptor)) return false;
    if (this.requireHealthForDefault && this.health.get(descriptor.id)?.state !== 'healthy') return false;
    return true;
  }

  availableProviderIds(): Set<string> {
    return new Set(this.providers.filter(p => this.isAvailable(p.descriptor)).map(p => p.descriptor.id));
  }

  providerSummaries(): Array<ProviderDescriptor & {
    available: boolean;
    admission: { eligible: boolean; defaultEnabled: boolean; healthRequired: boolean };
    health: HealthRecord;
  }> {
    return this.providers.map(p => {
      const eligible = this.isEligible(p.descriptor);
      const available = eligible && (!this.requireHealthForDefault || this.health.get(p.descriptor.id)?.state === 'healthy');
      return {
        ...p.descriptor,
        available,
        admission: {
          eligible,
          defaultEnabled: this.defaultEnabled.has(p.descriptor.id),
          healthRequired: this.requireHealthForDefault,
        },
        health: this.health.get(p.descriptor.id) ?? this.health.register(p.descriptor),
      };
    });
  }

  async resolveMedia(request: MediaRequest, options: InstallConfig, signal?: AbortSignal): Promise<ResolveOutcome> {
    const started = Date.now();
    let metadata: MediaMetadata;
    try {
      metadata = await this.metadata.resolve(request, this.http);
    } catch {
      return { streams: [], metadata: null, queriedProviderIds: [], failedProviderIds: [], durationMs: Date.now() - started, sfwBlocked: false };
    }
    if (!isSfwMetadata(metadata)) {
      return { streams: [], metadata, queriedProviderIds: [], failedProviderIds: [], durationMs: Date.now() - started, sfwBlocked: true };
    }
    const mergedRequest: MediaRequest = { ...request, title: metadata.title || request.title, year: metadata.year, tmdbId: metadata.tmdbId };
    const mergedMetadata: MediaMetadata = { ...metadata, season: request.season, episode: request.episode };
    const available = this.providers.filter(p => this.isAvailable(p.descriptor));
    const explicitlySelected = Array.isArray(options.providers) ? new Set(options.providers) : null;
    let selected = available.filter(p => p.descriptor.mediaTypes.includes(request.type) && (!explicitlySelected || explicitlySelected.has(p.descriptor.id)));
    // Health-first ordering; every eligible provider remains schedulable and fairness comes from rotating tied scores.
    selected = [...selected].sort((a, b) => {
      const ha = this.health.get(a.descriptor.id);
      const hb = this.health.get(b.descriptor.id);
      return (hb?.score ?? 60) - (ha?.score ?? 60) || a.descriptor.id.localeCompare(b.descriptor.id);
    });
    if (options.mode === 'fast') selected = selected.slice(0, Math.min(selected.length, Math.max(12, this.config.maxConcurrentProviders * 2)));
    if (options.mode === 'balanced') selected = selected.slice(0, Math.min(selected.length, Math.max(40, this.config.maxConcurrentProviders * 4)));

    const deadline = AbortSignal.timeout(Math.max(1500, this.config.requestDeadlineMs - 250));
    const outerSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const queried: string[] = [];
    const failed: string[] = [];
    const collected: Array<{ provider: Provider; streams: ProviderStream[] }> = [];
    let cursor = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(this.config.maxConcurrentProviders, selected.length)) }, async () => {
      while (true) {
        if (outerSignal.aborted) return;
        const index = cursor;
        cursor += 1;
        if (index >= selected.length) return;
        const provider = selected[index]!;
        const id = provider.descriptor.id;
        if (!this.health.canAttempt(id)) continue;
        queried.push(id);
        const cacheKey = `${id}:${request.type}:${request.imdbId}:${request.season ?? ''}:${request.episode ?? ''}`;
        const cached = this.streamCache.get(cacheKey);
        if (cached) {
          collected.push({ provider, streams: cached });
          continue;
        }
        const startedProvider = Date.now();
        const timeout = providerTimeout(Math.min(this.config.providerStageTimeoutMs, Math.max(500, this.config.requestDeadlineMs - 500)), outerSignal);
        let onTimeoutAbort: (() => void) | undefined;
        try {
          const abortPromise = new Promise<never>((_, reject) => {
            onTimeoutAbort = () => reject(new Error('Provider timeout'));
            if (timeout.signal.aborted) onTimeoutAbort();
            else timeout.signal.addEventListener('abort', onTimeoutAbort, { once: true });
          });
          const result = await Promise.race([
            provider.resolve({ request: mergedRequest, metadata: mergedMetadata, signal: timeout.signal, http: this.http, env: this.env, config: this.config }),
            abortPromise,
          ]);
          if (!Array.isArray(result)) throw new Error('Provider returned an invalid result');
          const clean = result.filter(s => s && typeof s.url === 'string').slice(0, 100);
          this.streamCache.set(cacheKey, clean, clean.length ? this.config.streamTtlSeconds : this.config.negativeTtlSeconds);
          if (clean.length > 0) this.health.recordSuccess(id, Date.now() - startedProvider);
          else this.health.recordEmpty(id);
          collected.push({ provider, streams: clean });
        } catch (error) {
          failed.push(id);
          this.health.recordFailure(id, error);
        } finally {
          if (onTimeoutAbort) timeout.signal.removeEventListener('abort', onTimeoutAbort);
          timeout.cleanup();
        }
      }
    });
    await Promise.allSettled(workers);

    const resolved: ResolvedStream[] = [];
    const seen = new Set<string>();
    for (const { provider, streams } of collected) {
      const normalized = normalizeProviderStreams(
        { id: provider.descriptor.id, name: provider.descriptor.name, healthScore: this.health.get(provider.descriptor.id)?.score ?? 62 },
        streams,
        options.qualities,
        options.preferLanguages,
        provider.descriptor.sfw.approved,
      );
      for (const stream of normalized) {
        if (!options.qualities.includes(stream.quality) && stream.quality !== 'auto') continue;
        const dedupeKey = canonicalStreamKey(stream.url);
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        resolved.push(stream);
      }
    }
    return {
      streams: sortStreams(resolved, options.sort).slice(0, Math.min(options.maxResults, this.config.maxResults)),
      metadata,
      queriedProviderIds: queried,
      failedProviderIds: failed,
      durationMs: Date.now() - started,
      sfwBlocked: false,
    };
  }

  async probeStream(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<boolean> {
    try {
      const finalUrl = new URL(url);
      const response = await this.http.follow(finalUrl, { headers: { ...headers, range: 'bytes=0-2047' }, signal, timeoutMs: Math.min(6000, this.config.providerStageTimeoutMs) });
      const status = response.response.status;
      if (status !== 200 && status !== 206) {
        await response.response.body?.cancel();
        return false;
      }
      const contentType = response.response.headers.get('content-type') ?? '';
      const reader = response.response.body?.getReader();
      if (!reader) return false;
      let bytes = 0;
      let prefix = '';
      try {
        while (bytes < 2048) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            bytes += value.byteLength;
            if (prefix.length < 512) prefix += Buffer.from(value.subarray(0, 512)).toString('utf8');
          }
          if (bytes >= 2048) break;
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
      if (bytes === 0) return false;
      if (/mpegurl|m3u8/i.test(contentType) || finalUrl.pathname.endsWith('.m3u8') || prefix.trimStart().startsWith('#EXTM3U')) {
        return prefix.includes('#EXTM3U');
      }
      if (/text\/html/i.test(contentType)) return false;
      return true;
    } catch {
      return false;
    }
  }

  async checkProvider(providerId: string): Promise<HealthRecord | undefined> {
    const provider = this.getProvider(providerId);
    if (!provider || !this.isEligible(provider.descriptor) || this.runningHealthChecks.has(providerId)) return this.health.get(providerId);
    this.runningHealthChecks.add(providerId);
    const started = Date.now();
    try {
      const probes = provider.descriptor.probeTitles?.length ? provider.descriptor.probeTitles : [{ title: 'Inception', year: 2010, imdbId: 'tt1375666', type: 'movie' as const }];
      for (const probe of probes) {
        const type = probe.type ?? 'movie';
        const baseRequest: MediaRequest = { type, id: probe.imdbId ?? 'tt1375666', imdbId: probe.imdbId ?? 'tt1375666', title: probe.title, year: probe.year };
        let metadata: MediaMetadata = { imdbId: baseRequest.imdbId, title: probe.title, year: probe.year, type, genres: [], tags: [] };
        if (probe.imdbId) {
          try {
            const resolved = await this.metadata.resolve(baseRequest, this.http);
            metadata = {
              ...metadata,
              ...resolved,
              title: resolved.title || probe.title,
              year: resolved.year ?? probe.year,
            };
          } catch {
            // Fall back to basic probe metadata if Cinemeta lookup fails.
          }
        }
        const request: MediaRequest = { ...baseRequest, title: metadata.title || baseRequest.title, year: metadata.year, tmdbId: metadata.tmdbId };
        const timeout = providerTimeout(Math.min(this.config.providerStageTimeoutMs, 12_000), AbortSignal.timeout(13_000));
        let streams: ProviderStream[] = [];
        try {
          streams = await provider.resolve({ request, metadata, signal: timeout.signal, http: this.http, env: this.env, config: this.config });
        } finally {
          timeout.cleanup();
        }
        const normalized = normalizeProviderStreams({ id: providerId, name: provider.descriptor.name, healthScore: 70 }, streams, ['1080p', '720p', '480p', '360p', '2160p', 'auto'], ['en'], true);
        for (const candidate of normalized.slice(0, 8)) {
          if (await this.probeStream(candidate.url, candidate.headers, AbortSignal.timeout(8000))) {
            this.health.recordSuccess(providerId, Date.now() - started);
            this.health.markChecked(providerId, 'healthy');
            return this.health.get(providerId);
          }
        }
      }
      this.health.recordFailure(providerId, new Error('No playable stream passed range/playlist verification'));
      this.health.markChecked(providerId, 'degraded');
    } catch (error) {
      this.health.recordFailure(providerId, error);
      this.health.markChecked(providerId, 'degraded');
    } finally {
      this.runningHealthChecks.delete(providerId);
    }
    return this.health.get(providerId);
  }

  async runHealthChecks(): Promise<HealthRecord[]> {
    const eligible = this.providers.filter(p => this.isEligible(p.descriptor));
    const concurrency = Math.max(1, Math.min(4, eligible.length));
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= eligible.length) return;
        await this.checkProvider(eligible[index]!.descriptor.id);
      }
    });
    await Promise.allSettled(workers);
    await this.health.save();
    return this.health.all();
  }

  startActiveHealth(): void {
    if (!this.config.enableActiveHealth || this.healthTimer) return;
    void this.runHealthChecks();
    this.healthTimer = setInterval(() => void this.runHealthChecks(), this.config.healthIntervalSeconds * 1000);
    this.healthTimer.unref();
  }

  stopActiveHealth(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = undefined;
  }

  clearCaches(): void {
    this.streamCache.clear();
    this.metaCache.clear();
    this.metadata.clear();
  }

  async close(): Promise<void> {
    this.stopActiveHealth();
    await this.http.close?.();
    if (this.proxyHttp !== this.http) {
      await this.proxyHttp.close?.();
    }
    this.health.dispose();
    await this.health.save();
  }
}

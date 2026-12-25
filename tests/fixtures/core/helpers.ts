import type { AppConfig } from '../../../src/config.js';
import type {
  InstallConfig,
  MediaMetadata,
  MediaRequest,
  Provider,
  ProviderDescriptor,
  ProviderStream,
  QualityLabel,
  ResolvedStream,
  StreamTransport,
} from '../../../src/types.js';
import { defaultInstallConfig } from '../../../src/core/tokens.js';

export const TEST_SECRET = 'core-qa-secret-that-is-long-enough-for-tests-0123456789';

export function makeAppConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    logLevel: 'silent',
    trustProxy: false,
    appSecret: TEST_SECRET,
    ephemeralSecret: false,
    requestDeadlineMs: 2_000,
    providerStageTimeoutMs: 1_000,
    maxResults: 40,
    maxConcurrentProviders: 4,
    rateLimitPerMinute: 120,
    rateLimitBurst: 40,
    enableMediaProxy: true,
    mediaTokenTtlSeconds: 1_800,
    cacheMaxEntries: 100,
    metaTtlSeconds: 60,
    streamTtlSeconds: 60,
    negativeTtlSeconds: 10,
    healthIntervalSeconds: 3_600,
    healthRegion: 'test-region',
    enableActiveHealth: false,
    federationEnabledIds: [],
    ...overrides,
  };
}

export function makeInstallConfig(overrides: Partial<InstallConfig> = {}): InstallConfig {
  return { ...defaultInstallConfig(), ...overrides };
}

export function makeDescriptor(id = 'alpha', overrides: Partial<ProviderDescriptor> = {}): ProviderDescriptor {
  return {
    id,
    name: `Provider ${id}`,
    description: 'Fixture provider',
    ecosystems: ['native'],
    languages: ['en'],
    regions: ['global'],
    capabilities: ['movie', 'series'],
    mediaTypes: ['movie', 'series'],
    provenance: { repository: `https://example.invalid/${id}`, license: 'MIT', adapter: 'native' },
    sfw: { reviewed: true, approved: true, reviewedAt: '2026-01-01T00:00:00.000Z', notes: 'fixture' },
    ...overrides,
  };
}

export function makeProvider(
  id = 'alpha',
  resolve?: Provider['resolve'],
  overrides: Partial<ProviderDescriptor> = {},
): Provider {
  return {
    descriptor: makeDescriptor(id, overrides),
    resolve: resolve ?? (async () => []),
  };
}

export function makeRequest(overrides: Partial<MediaRequest> = {}): MediaRequest {
  return { type: 'movie', id: 'tt0133093', imdbId: 'tt0133093', ...overrides };
}

export function makeMetadata(overrides: Partial<MediaMetadata> = {}): MediaMetadata {
  return {
    imdbId: 'tt0133093',
    title: 'The Matrix',
    year: 1999,
    type: 'movie',
    genres: ['Action', 'Sci-Fi'],
    tags: [],
    description: 'A computer hacker learns the truth about his reality.',
    ...overrides,
  };
}

export function makeStream(overrides: Partial<ProviderStream> = {}): ProviderStream {
  return { url: 'https://cdn.example.com/video/1080p.mp4', ...overrides };
}

export function makeResolved(overrides: Partial<ResolvedStream> = {}): ResolvedStream {
  const url = overrides.url ?? overrides.playbackUrl ?? 'https://cdn.example.com/video/1080p.mp4';
  return {
    id: 'alpha:mp4:1080p:https://cdn.example.com/video/1080p.mp4',
    providerId: 'alpha',
    providerName: 'Provider Alpha',
    url,
    playbackUrl: url,
    quality: '1080p' as QualityLabel,
    transport: 'mp4' as StreamTransport,
    score: 20,
    proxied: false,
    ...overrides,
  };
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function streamJson(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });
}

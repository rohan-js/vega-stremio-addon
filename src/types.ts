import type { SafeHttpClient } from './core/http.js';
import type { AppConfig } from './config.js';

export type MediaType = 'movie' | 'series';
export type ProviderEcosystem = 'native' | 'nuvio' | 'miru' | 'mangayomi' | 'federation';
export type ProviderCapability = 'movie' | 'series' | 'anime' | 'live' | 'catalog';
export type ProviderLicense = 'GPL-3.0-or-later' | 'GPL-3.0-only' | 'MIT' | 'Apache-2.0' | 'ISC' | 'AGPL-3.0-only' | 'unlicensed' | 'unknown';
export type ProviderHealthState = 'unknown' | 'healthy' | 'degraded' | 'disabled';
export type ProviderStatus = 'integrated-native' | 'integrated-sandbox' | 'integrated-federation' | 'degraded-health' | 'excluded-adult' | 'excluded-no-license' | 'excluded-obfuscated' | 'excluded-compiled-runtime' | 'excluded-unavailable' | 'excluded-credentials' | 'excluded-unmoderated' | 'excluded-out-of-scope' | 'excluded-unverified';

export interface ProviderDescriptor {
  /** Stable, namespaced identifier. Never contains user-controlled data. */
  id: string;
  name: string;
  description: string;
  ecosystems: ProviderEcosystem[];
  languages: string[];
  regions: string[];
  capabilities: ProviderCapability[];
  mediaTypes: MediaType[];
  provenance: {
    repository: string;
    commit?: string;
    paths?: string[];
    license: ProviderLicense;
    adapter: 'native' | 'quickjs' | 'federation';
  };
  sfw: {
    reviewed: true;
    approved: boolean;
    reviewedAt: string;
    notes: string;
  };
  /** Optional operator-supplied environment variable required by this provider. */
  requiresEnv?: string[];
  /** Providers requiring user-specific private servers are never started by default. */
  privateOnly?: boolean;
  /** Native probes can be overridden by descriptor. */
  probeTitles?: Array<{ title: string; year?: number; imdbId?: string; type?: MediaType }>;
}

export interface MediaRequest {
  type: MediaType;
  /** Full Stremio id, e.g. tt1234567:2:5 for series. */
  id: string;
  imdbId: string;
  season?: number;
  episode?: number;
  tmdbId?: string;
  title?: string;
  year?: number;
}

export interface MediaMetadata {
  imdbId: string;
  tmdbId?: string;
  title: string;
  originalTitle?: string;
  year?: number;
  type: MediaType;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  genres: string[];
  tags: string[];
  description?: string;
  poster?: string;
  background?: string;
  isAnime?: boolean;
}

export interface ProviderContext {
  request: MediaRequest;
  metadata: MediaMetadata;
  signal: AbortSignal;
  http: SafeHttpClient;
  env: Record<string, string | undefined>;
  config: AppConfig;
}

export interface ProviderSubtitle {
  language: string;
  url: string;
  label?: string;
  format?: 'srt' | 'vtt' | 'ass' | 'unknown';
}

export type StreamTransport = 'hls' | 'dash' | 'mp4' | 'mkv' | 'webm' | 'embed' | 'unknown';
export type QualityLabel = '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p' | '240p' | 'auto';

export interface ProviderStream {
  url: string;
  server?: string;
  /** Free-form quality emitted by the source; normalized later. */
  quality?: string;
  transport?: StreamTransport;
  language?: string;
  languages?: string[];
  headers?: Record<string, string>;
  subtitles?: ProviderSubtitle[];
  sizeBytes?: number;
  filename?: string;
  /** Optional source-specific hint used only for ranking. */
  confidence?: number;
  /** Embed URLs are returned only if they directly resolve to a playable media URL or manifest. */
  embed?: boolean;
}

export type ProviderFetch = (ctx: ProviderContext) => Promise<ProviderStream[]>;

export interface Provider {
  descriptor: ProviderDescriptor;
  resolve(ctx: ProviderContext): Promise<ProviderStream[]>;
}

export interface ResolvedStream extends ProviderStream {
  id: string;
  providerId: string;
  providerName: string;
  quality: QualityLabel;
  transport: StreamTransport;
  score: number;
  proxied: boolean;
  /** Never serialized directly to a client; present only inside server-side formatter. */
  playbackUrl: string;
}

export interface InstallOptions {
  providers?: string[];
  mode?: 'fast' | 'balanced' | 'deep';
  maxResults?: number;
  qualities?: QualityLabel[];
  preferLanguages?: string[];
  subtitles?: boolean;
  proxy?: boolean;
  sort?: 'quality' | 'reliability' | 'provider';
}

export interface InstallConfig {
  version: 1;
  providers: 'all' | string[];
  mode: 'fast' | 'balanced' | 'deep';
  maxResults: number;
  qualities: QualityLabel[];
  preferLanguages: string[];
  subtitles: boolean;
  proxy: boolean;
  sort: 'quality' | 'reliability' | 'provider';
}

export interface StreamBuildContext {
  config: InstallConfig;
  configToken: string;
  publicUrl: string;
  signMediaUrl: (stream: ResolvedStream) => string;
}

export interface HealthRecord {
  providerId: string;
  state: ProviderHealthState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastCheckedAt?: string;
  lastError?: string;
  latencyMs?: number;
  score: number;
  region: string;
}

export interface CoverageEntry {
  repository: string;
  ecosystem: string;
  license: string;
  status: ProviderStatus;
  providerIds?: string[];
  reason?: string;
  checkedAt: string;
  sourcePins?: Record<string, string>;
}

export interface AppRegistration {
  provider: Provider;
  defaultEnabled: boolean;
  health: HealthRecord;
}

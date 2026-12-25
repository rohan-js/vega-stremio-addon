import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const booleanString = (fallback = false) =>
  z
    .string()
    .optional()
    .transform(value => {
      if (value === undefined || value.trim() === '') return fallback;
      return value.trim().toLowerCase() === 'true';
    });

const positiveInt = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .optional()
    .transform(value => {
      if (value === undefined || value.trim() === '') return fallback;
      const n = Number(value);
      const floored = Math.floor(n);
      return Number.isFinite(n) && floored > 0 ? Math.min(floored, max) : fallback;
    });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: positiveInt(7000, 65535),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: booleanString(false),
  APP_SECRET: z.string().optional(),
  ADMIN_TOKEN: z.string().optional(),
  PUBLIC_URL: z.string().optional(),
  REQUEST_DEADLINE_MS: positiveInt(16000, 55000),
  PROVIDER_STAGE_TIMEOUT_MS: positiveInt(10000, 50000),
  MAX_RESULTS: positiveInt(40, 100),
  MAX_CONCURRENT_PROVIDERS: positiveInt(12, 64),
  RATE_LIMIT_PER_MINUTE: positiveInt(120, 100000),
  RATE_LIMIT_BURST: positiveInt(40, 10000),
  ENABLE_MEDIA_PROXY: booleanString(true),
  MEDIA_TOKEN_TTL_SECONDS: positiveInt(1800, 86400),
  CACHE_MAX_ENTRIES: positiveInt(5000, 200000),
  META_TTL_SECONDS: positiveInt(21600, 604800),
  STREAM_TTL_SECONDS: positiveInt(300, 86400),
  NEGATIVE_TTL_SECONDS: positiveInt(45, 3600),
  HEALTH_INTERVAL_SECONDS: positiveInt(3600, 86400),
  HEALTH_REGION: z.string().default('global'),
  ENABLE_ACTIVE_HEALTH: booleanString(true),
  TMDB_API_KEY: z.string().optional(),
  OPENSUBTITLES_API_KEY: z.string().optional(),
  FEDERATION_ENABLED_IDS: z.string().optional(),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  trustProxy: boolean;
  appSecret: string;
  ephemeralSecret: boolean;
  adminToken?: string;
  publicUrl?: string;
  requestDeadlineMs: number;
  providerStageTimeoutMs: number;
  maxResults: number;
  maxConcurrentProviders: number;
  rateLimitPerMinute: number;
  rateLimitBurst: number;
  enableMediaProxy: boolean;
  mediaTokenTtlSeconds: number;
  cacheMaxEntries: number;
  metaTtlSeconds: number;
  streamTtlSeconds: number;
  negativeTtlSeconds: number;
  healthIntervalSeconds: number;
  healthRegion: string;
  enableActiveHealth: boolean;
  tmdbApiKey?: string;
  openSubtitlesApiKey?: string;
  federationEnabledIds: string[];
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  let appSecret = parsed.APP_SECRET?.trim();
  let ephemeralSecret = false;
  if (!appSecret) {
    if (parsed.NODE_ENV === 'production') {
      throw new Error('APP_SECRET is required in production (minimum 32 characters)');
    }
    appSecret = randomBytes(32).toString('hex');
    ephemeralSecret = true;
  }
  if (parsed.NODE_ENV === 'production' && appSecret.length < 32) {
    throw new Error('APP_SECRET must contain at least 32 characters in production');
  }
  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    trustProxy: parsed.TRUST_PROXY,
    appSecret,
    ephemeralSecret,
    adminToken: parsed.ADMIN_TOKEN?.trim() || undefined,
    publicUrl: parsed.PUBLIC_URL?.trim().replace(/\/+$/, '') || undefined,
    requestDeadlineMs: parsed.REQUEST_DEADLINE_MS,
    providerStageTimeoutMs: parsed.PROVIDER_STAGE_TIMEOUT_MS,
    maxResults: parsed.MAX_RESULTS,
    maxConcurrentProviders: parsed.MAX_CONCURRENT_PROVIDERS,
    rateLimitPerMinute: parsed.RATE_LIMIT_PER_MINUTE,
    rateLimitBurst: parsed.RATE_LIMIT_BURST,
    enableMediaProxy: parsed.ENABLE_MEDIA_PROXY,
    mediaTokenTtlSeconds: parsed.MEDIA_TOKEN_TTL_SECONDS,
    cacheMaxEntries: parsed.CACHE_MAX_ENTRIES,
    metaTtlSeconds: parsed.META_TTL_SECONDS,
    streamTtlSeconds: parsed.STREAM_TTL_SECONDS,
    negativeTtlSeconds: parsed.NEGATIVE_TTL_SECONDS,
    healthIntervalSeconds: parsed.HEALTH_INTERVAL_SECONDS,
    healthRegion: parsed.HEALTH_REGION,
    enableActiveHealth: parsed.ENABLE_ACTIVE_HEALTH,
    tmdbApiKey: parsed.TMDB_API_KEY?.trim() || undefined,
    openSubtitlesApiKey: parsed.OPENSUBTITLES_API_KEY?.trim() || undefined,
    federationEnabledIds: (parsed.FEDERATION_ENABLED_IDS ?? '')
      .split(',')
      .map(v => v.trim())
      .filter(Boolean),
  };
}

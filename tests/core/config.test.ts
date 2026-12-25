import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

const validProdSecret = 'a'.repeat(32);

describe('loadConfig defaults', () => {
  it('applies documented defaults in development when env is empty', () => {
    const config = loadConfig({});
    expect(config.nodeEnv).toBe('development');
    expect(config.host).toBe('0.0.0.0');
    expect(config.port).toBe(7000);
    expect(config.logLevel).toBe('info');
    expect(config.trustProxy).toBe(false);
    expect(config.ephemeralSecret).toBe(true);
    expect(config.appSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(config.adminToken).toBeUndefined();
    expect(config.publicUrl).toBeUndefined();
    expect(config.requestDeadlineMs).toBe(16000);
    expect(config.providerStageTimeoutMs).toBe(10000);
    expect(config.maxResults).toBe(40);
    expect(config.maxConcurrentProviders).toBe(12);
    expect(config.rateLimitPerMinute).toBe(120);
    expect(config.rateLimitBurst).toBe(40);
    expect(config.enableMediaProxy).toBe(true);
    expect(config.mediaTokenTtlSeconds).toBe(1800);
    expect(config.cacheMaxEntries).toBe(5000);
    expect(config.metaTtlSeconds).toBe(21600);
    expect(config.streamTtlSeconds).toBe(300);
    expect(config.negativeTtlSeconds).toBe(45);
    expect(config.healthIntervalSeconds).toBe(3600);
    expect(config.healthRegion).toBe('global');
    expect(config.enableActiveHealth).toBe(true);
    expect(config.tmdbApiKey).toBeUndefined();
    expect(config.openSubtitlesApiKey).toBeUndefined();
    expect(config.federationEnabledIds).toEqual([]);
  });

  it('rejects invalid NODE_ENV and LOG_LEVEL values', () => {
    expect(() => loadConfig({ NODE_ENV: 'staging' })).toThrow();
    expect(() => loadConfig({ LOG_LEVEL: 'verbose' })).toThrow();
  });
});

describe('loadConfig boolean and positiveInt parsing', () => {
  it('parses boolean strings strictly against "true" (case-insensitive, trimmed)', () => {
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '  TRUE  ' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'yes' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: '   ' }).trustProxy).toBe(false);

    expect(loadConfig({ ENABLE_MEDIA_PROXY: '' }).enableMediaProxy).toBe(true);
    expect(loadConfig({ ENABLE_MEDIA_PROXY: 'false' }).enableMediaProxy).toBe(false);
    expect(loadConfig({ ENABLE_ACTIVE_HEALTH: 'no' }).enableActiveHealth).toBe(false);
    expect(loadConfig({ ENABLE_ACTIVE_HEALTH: 'True' }).enableActiveHealth).toBe(true);
  });

  it('parses positive integers, clamps to max, and falls back on invalid/non-positive values', () => {
    const config = loadConfig({
      PORT: '8080',
      REQUEST_DEADLINE_MS: '999999',
      PROVIDER_STAGE_TIMEOUT_MS: '1234.9',
      MAX_RESULTS: '0',
      MAX_CONCURRENT_PROVIDERS: '-4',
      RATE_LIMIT_PER_MINUTE: 'abc',
      RATE_LIMIT_BURST: '   ',
      MEDIA_TOKEN_TTL_SECONDS: 'Infinity',
      CACHE_MAX_ENTRIES: '250000',
      META_TTL_SECONDS: 'NaN',
      STREAM_TTL_SECONDS: '600',
      NEGATIVE_TTL_SECONDS: '5000',
      HEALTH_INTERVAL_SECONDS: '7200',
    });

    expect(config.port).toBe(8080);
    expect(config.requestDeadlineMs).toBe(55000);
    expect(config.providerStageTimeoutMs).toBe(1234);
    expect(config.maxResults).toBe(40);
    expect(config.maxConcurrentProviders).toBe(12);
    expect(config.rateLimitPerMinute).toBe(120);
    expect(config.rateLimitBurst).toBe(40);
    expect(config.mediaTokenTtlSeconds).toBe(1800);
    expect(config.cacheMaxEntries).toBe(200000);
    expect(config.metaTtlSeconds).toBe(21600);
    expect(config.streamTtlSeconds).toBe(600);
    expect(config.negativeTtlSeconds).toBe(3600);
    expect(config.healthIntervalSeconds).toBe(7200);
  });

  it('falls back when a fractional value floors to zero', () => {
    expect(loadConfig({ PORT: '0.5' }).port).toBe(7000);
  });
});

describe('loadConfig APP_SECRET enforcement', () => {
  it('generates distinct ephemeral secrets in development and test when missing', () => {
    const devA = loadConfig({ NODE_ENV: 'development' });
    const devB = loadConfig({ NODE_ENV: 'test', APP_SECRET: '   ' });
    expect(devA.ephemeralSecret).toBe(true);
    expect(devB.ephemeralSecret).toBe(true);
    expect(devA.appSecret).toHaveLength(64);
    expect(devB.appSecret).toHaveLength(64);
    expect(devA.appSecret).not.toBe(devB.appSecret);
  });

  it('accepts a short explicit secret in development and test without marking ephemeral', () => {
    const config = loadConfig({ NODE_ENV: 'test', APP_SECRET: '  short-secret  ' });
    expect(config.appSecret).toBe('short-secret');
    expect(config.ephemeralSecret).toBe(false);
  });

  it('throws in production when APP_SECRET is missing or whitespace-only', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/APP_SECRET is required in production/);
    expect(() => loadConfig({ NODE_ENV: 'production', APP_SECRET: '   ' })).toThrow(/APP_SECRET is required in production/);
  });

  it('throws in production when trimmed APP_SECRET is shorter than 32 characters', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', APP_SECRET: 'a'.repeat(31) })).toThrow(/at least 32 characters/);
    expect(() => loadConfig({ NODE_ENV: 'production', APP_SECRET: `  ${'a'.repeat(31)}  ` })).toThrow(/at least 32 characters/);
  });

  it('accepts a 32-character trimmed secret in production', () => {
    const config = loadConfig({ NODE_ENV: 'production', APP_SECRET: `  ${validProdSecret}  ` });
    expect(config.appSecret).toBe(validProdSecret);
    expect(config.ephemeralSecret).toBe(false);
  });
});

describe('loadConfig string trimming and FEDERATION_ENABLED_IDS', () => {
  it('trims optional secrets and strips trailing slashes from PUBLIC_URL', () => {
    const config = loadConfig({
      ADMIN_TOKEN: '  admin-tok  ',
      PUBLIC_URL: '  https://addon.example.test///  ',
      TMDB_API_KEY: '  tmdb-key  ',
      OPENSUBTITLES_API_KEY: '   ',
      HEALTH_REGION: 'eu-west',
    });
    expect(config.adminToken).toBe('admin-tok');
    expect(config.publicUrl).toBe('https://addon.example.test');
    expect(config.tmdbApiKey).toBe('tmdb-key');
    expect(config.openSubtitlesApiKey).toBeUndefined();
    expect(config.healthRegion).toBe('eu-west');
  });

  it('splits, trims, and filters FEDERATION_ENABLED_IDS', () => {
    expect(loadConfig({ FEDERATION_ENABLED_IDS: '' }).federationEnabledIds).toEqual([]);
    expect(loadConfig({ FEDERATION_ENABLED_IDS: ' , , ' }).federationEnabledIds).toEqual([]);
    expect(loadConfig({ FEDERATION_ENABLED_IDS: ' fed.alpha, fed.beta , ,fed.gamma ' }).federationEnabledIds).toEqual([
      'fed.alpha',
      'fed.beta',
      'fed.gamma',
    ]);
  });
});

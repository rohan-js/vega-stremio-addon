import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import type { HttpResponse, SafeHttpClient } from '../../src/core/http.js';
import {
  FederationError,
  PINNED_FEDERATION_TARGETS,
  buildFederationProviders,
  createCuratedFederationProvider,
  federationConfig,
  federationProviders,
  federationTargets,
  isFederationTargetEnabled,
  parseFederationConfig,
  type FederationTarget,
  type PinnedFederationTarget,
} from '../../src/providers/federation/index.js';
import type { MediaMetadata, MediaRequest, ProviderContext } from '../../src/types.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const VALID_TARGET: FederationTarget = {
  id: 'example-public-addon',
  name: 'Example Public Addon',
  manifestUrl: 'https://addon.example.org/manifest.json',
  baseUrl: 'https://addon.example.org',
  enabledByDefault: false,
  license: 'MIT',
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25T00:00:00Z',
    notes: 'Mock reviewed public SFW test target.',
  },
};

const VALID_PIN: PinnedFederationTarget = {
  id: 'example-public-addon',
  manifestUrl: 'https://addon.example.org/manifest.json',
  baseUrl: 'https://addon.example.org',
  repository: 'https://github.com/example/public-addon',
  license: 'MIT',
};

function jsonResponse(url: string, payload: unknown, status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Buffer.from(JSON.stringify(payload), 'utf8'),
  };
}

function makeCtx(options: {
  httpRequest: (url: string) => Promise<HttpResponse>;
  env?: Record<string, string | undefined>;
  federationEnabledIds?: string[];
  signal?: AbortSignal;
  request?: Partial<MediaRequest>;
}): ProviderContext {
  const baseConfig = loadConfig({ NODE_ENV: 'test', APP_SECRET: 'y'.repeat(32) });
  const request: MediaRequest = {
    type: 'movie',
    id: 'tt0032599',
    imdbId: 'tt0032599',
    title: 'His Girl Friday',
    year: 1940,
    ...options.request,
  };
  const metadata: MediaMetadata = {
    imdbId: request.imdbId,
    title: request.title ?? 'His Girl Friday',
    year: request.year,
    type: request.type,
    genres: ['Comedy'],
    tags: [],
  };
  return {
    request,
    metadata,
    signal: options.signal ?? new AbortController().signal,
    http: { request: vi.fn(options.httpRequest) } as unknown as SafeHttpClient,
    env: options.env ?? {},
    config: { ...baseConfig, federationEnabledIds: options.federationEnabledIds ?? [] },
  };
}

describe('shipped federation defaults', () => {
  it('keeps PINNED_FEDERATION_TARGETS and config/federation.json intentionally empty', () => {
    expect(PINNED_FEDERATION_TARGETS).toEqual([]);
    expect(Object.isFrozen(PINNED_FEDERATION_TARGETS)).toBe(true);
    expect(federationConfig).toEqual({ version: 1, targets: [] });
    expect(federationTargets).toEqual([]);
    expect(federationProviders).toEqual([]);

    const onDisk = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'config/federation.json'), 'utf8'));
    expect(onDisk).toEqual({ version: 1, targets: [] });
  });
});

describe('federation config schema validation', () => {
  it('parses a valid reviewed config', () => {
    const parsed = parseFederationConfig({ version: 1, targets: [VALID_TARGET] });
    expect(parsed.targets).toHaveLength(1);
    expect(parsed.targets[0]?.id).toBe(VALID_TARGET.id);
  });

  it('rejects wrong version, extra fields, duplicate IDs, bad license, and bad timestamps', () => {
    expect(() => parseFederationConfig({ version: 2, targets: [] })).toThrow();
    expect(() => parseFederationConfig({ version: 1, targets: [], extra: true })).toThrow();
    expect(() => parseFederationConfig({ version: 1, targets: [{ ...VALID_TARGET, extra: 1 }] })).toThrow();
    expect(() => parseFederationConfig({ version: 1, targets: [VALID_TARGET, VALID_TARGET] })).toThrow(/Duplicate/);
    expect(() => parseFederationConfig({ version: 1, targets: [{ ...VALID_TARGET, id: 'Invalid_ID' }] })).toThrow();
    expect(() => parseFederationConfig({ version: 1, targets: [{ ...VALID_TARGET, license: 'BSD-3-Clause' }] })).toThrow();
    expect(() =>
      parseFederationConfig({
        version: 1,
        targets: [{ ...VALID_TARGET, sfw: { ...VALID_TARGET.sfw, reviewedAt: 'not-a-date' } }],
      }),
    ).toThrow();
  });

  it.each([
    'http://addon.example.org/manifest.json',
    'ftp://addon.example.org/manifest.json',
    'https://user:pass@addon.example.org/manifest.json',
    'https://localhost/manifest.json',
    'https://127.0.0.1/manifest.json',
    'https://10.0.0.5/manifest.json',
    'https://172.16.0.1/manifest.json',
    'https://192.168.1.10/manifest.json',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/manifest.json',
    'https://metadata.google.internal/manifest.json',
    'https://service.local/manifest.json',
    'https://2130706433/manifest.json',
  ])('rejects non-https, credentialed, or private manifest/base URL: %s', badUrl => {
    expect(() => parseFederationConfig({ version: 1, targets: [{ ...VALID_TARGET, manifestUrl: badUrl }] })).toThrow();
    expect(() => parseFederationConfig({ version: 1, targets: [{ ...VALID_TARGET, baseUrl: badUrl }] })).toThrow();
  });

  it('rejects baseUrl with query string', () => {
    expect(() =>
      parseFederationConfig({
        version: 1,
        targets: [{ ...VALID_TARGET, baseUrl: 'https://addon.example.org/?token=1' }],
      }),
    ).toThrow();
  });
});

describe('pinning and approval enforcement', () => {
  it('rejects unpinned targets using the default empty pin allowlist', () => {
    expect(() => createCuratedFederationProvider(VALID_TARGET)).toThrowError(FederationError);
    try {
      createCuratedFederationProvider(VALID_TARGET);
    } catch (error) {
      expect(error).toBeInstanceOf(FederationError);
      expect((error as FederationError).code).toBe('UNPINNED_TARGET');
    }
    expect(buildFederationProviders({ version: 1, targets: [VALID_TARGET] })).toEqual([]);
  });

  it('rejects targets whose manifestUrl, baseUrl, or license do not match the pin', () => {
    expect(() =>
      createCuratedFederationProvider({ ...VALID_TARGET, manifestUrl: 'https://evil.example.org/manifest.json' }, [VALID_PIN]),
    ).toThrow(/does not match/);
    expect(() =>
      createCuratedFederationProvider({ ...VALID_TARGET, baseUrl: 'https://evil.example.org' }, [VALID_PIN]),
    ).toThrow(/does not match/);
    expect(() =>
      createCuratedFederationProvider({ ...VALID_TARGET, license: 'Apache-2.0' }, [VALID_PIN]),
    ).toThrow(/does not match/);
    expect(
      buildFederationProviders({ version: 1, targets: [{ ...VALID_TARGET, license: 'Apache-2.0' }] }, [VALID_PIN]),
    ).toEqual([]);
  });

  it('rejects unreviewed or NSFW-named targets', () => {
    expect(() =>
      createCuratedFederationProvider({ ...VALID_TARGET, sfw: { ...VALID_TARGET.sfw, reviewed: false } }, [VALID_PIN]),
    ).toThrow(/SFW review/);
    expect(
      buildFederationProviders(
        { version: 1, targets: [{ ...VALID_TARGET, sfw: { ...VALID_TARGET.sfw, reviewed: false } }] },
        [VALID_PIN],
      ),
    ).toEqual([]);
    expect(() =>
      createCuratedFederationProvider({ ...VALID_TARGET, name: 'Adult Movies XXX' }, [VALID_PIN]),
    ).toThrow(/SFW name review/);
  });

  it('requires reviewed && approved and explicit opt-in unless enabledByDefault', () => {
    expect(isFederationTargetEnabled({ id: 'a', enabledByDefault: true, sfw: { ...VALID_TARGET.sfw, reviewed: false } }, { env: {}, config: { federationEnabledIds: [] } as any })).toBe(false);
    expect(isFederationTargetEnabled({ id: 'a', enabledByDefault: true, sfw: { ...VALID_TARGET.sfw, approved: false } }, { env: {}, config: { federationEnabledIds: [] } as any })).toBe(false);
    expect(isFederationTargetEnabled({ id: 'a', enabledByDefault: false, sfw: VALID_TARGET.sfw }, { env: {}, config: { federationEnabledIds: [] } as any })).toBe(false);
    expect(isFederationTargetEnabled({ id: 'a', enabledByDefault: false, sfw: VALID_TARGET.sfw }, { env: { FEDERATION_ENABLED_IDS: 'federation.a' }, config: { federationEnabledIds: [] } as any })).toBe(true);
    expect(isFederationTargetEnabled({ id: 'a', enabledByDefault: false, sfw: VALID_TARGET.sfw }, { env: {}, config: { federationEnabledIds: ['A'] } as any })).toBe(true);
  });
});

describe('curated provider resolve contract (mocked pin)', () => {
  it('returns [] when target is not opted in and calls zero endpoints', async () => {
    const provider = createCuratedFederationProvider(VALID_TARGET, [VALID_PIN]);
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    const streams = await provider.resolve(makeCtx({ httpRequest }));
    expect(streams).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('converts valid direct HTTP(S) streams, filters unsafe/torrent/embed/NSFW items, and sanitizes headers', async () => {
    const provider = createCuratedFederationProvider(VALID_TARGET, [VALID_PIN]);
    const httpRequest = vi.fn(async (url: string) => {
      if (url === 'https://addon.example.org/manifest.json') {
        return jsonResponse(url, {
          id: 'org.example.addon',
          version: '1.0.0',
          name: 'Example Public Addon',
          types: ['movie'],
          resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['tt'] }],
        });
      }
      if (url === 'https://addon.example.org/stream/movie/tt0032599.json') {
        return jsonResponse(url, {
          streams: [
            {
              name: 'CDN 1080p',
              title: 'His Girl Friday 1080p',
              url: 'https://cdn.example.org/videos/his-girl-friday.mp4',
              behaviorHints: {
                filename: 'His.Girl.Friday.1080p.mp4',
                proxyHeaders: {
                  request: {
                    Referer: 'https://cdn.example.org/',
                    Host: 'evil.example.org',
                    Connection: 'keep-alive',
                    'X-Bad\r\nHeader': 'nope',
                    'X-Ctrl': 'bad\u0000value',
                  },
                },
              },
            },
            { name: 'Torrent', infoHash: '0123456789abcdef0123456789abcdef01234567', url: 'https://cdn.example.org/a.mp4' },
            { name: 'YouTube', ytId: 'dQw4w9WgXcQ', url: 'https://cdn.example.org/b.mp4' },
            { name: 'Embed', title: 'iframe player', url: 'https://cdn.example.org/embed' },
            { name: 'External', externalUrl: 'https://other.example.org', url: 'https://cdn.example.org/c.mp4' },
            { name: 'NSFW XXX', title: 'Blocked', url: 'https://cdn.example.org/d.mp4' },
            { name: 'Private IP', url: 'https://127.0.0.1/secret.mp4' },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await provider.resolve(
      makeCtx({ httpRequest, federationEnabledIds: [VALID_TARGET.id] }),
    );
    expect(streams).toHaveLength(1);
    expect(streams[0]).toEqual({
      url: 'https://cdn.example.org/videos/his-girl-friday.mp4',
      transport: 'mp4',
      confidence: 0.4,
      server: 'CDN 1080p',
      quality: 'CDN 1080p His Girl Friday 1080p',
      filename: 'His.Girl.Friday.1080p.mp4',
      headers: { Referer: 'https://cdn.example.org/' },
    });
  });

  it('rejects invalid manifests and handles pre-aborted signals', async () => {
    const provider = createCuratedFederationProvider(VALID_TARGET, [VALID_PIN]);
    await expect(
      provider.resolve(
        makeCtx({
          federationEnabledIds: [VALID_TARGET.id],
          httpRequest: async url => jsonResponse(url, { broken: true }),
        }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    const controller = new AbortController();
    controller.abort();
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    await expect(
      provider.resolve(
        makeCtx({
          federationEnabledIds: [VALID_TARGET.id],
          signal: controller.signal,
          httpRequest,
        }),
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(httpRequest).not.toHaveBeenCalled();
  });
});

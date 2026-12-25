import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import type { HttpResponse, SafeHttpClient } from '../../src/core/http.js';
import {
  internetArchiveProvider,
  nasaImagesProvider,
  officialProviders,
} from '../../src/providers/native/f_official.js';
import type { MediaMetadata, MediaRequest, ProviderContext } from '../../src/types.js';

function jsonResponse(url: string, payload: unknown, status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Buffer.from(JSON.stringify(payload), 'utf8'),
  };
}

function rawResponse(url: string, text: string, status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Buffer.from(text, 'utf8'),
  };
}

function makeCtx(options: {
  request?: Partial<MediaRequest>;
  metadata?: Partial<MediaMetadata>;
  httpRequest: (url: string, init?: { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> }) => Promise<HttpResponse>;
  signal?: AbortSignal;
  providerStageTimeoutMs?: number;
}): ProviderContext {
  const type = options.request?.type ?? 'movie';
  const request: MediaRequest = {
    type,
    id: type === 'series' ? 'tt0032599:1:1' : 'tt0032599',
    imdbId: 'tt0032599',
    title: 'His Girl Friday',
    year: 1940,
    ...(type === 'series' ? { season: 1, episode: 1 } : {}),
    ...options.request,
  };
  const metadata: MediaMetadata = {
    imdbId: request.imdbId,
    title: request.title ?? 'His Girl Friday',
    year: request.year,
    type,
    genres: ['Comedy'],
    tags: [],
    description: 'Classic public domain newspaper comedy.',
    ...options.metadata,
  };
  const baseConfig = loadConfig({ NODE_ENV: 'test', APP_SECRET: 'x'.repeat(32) });
  const config =
    options.providerStageTimeoutMs !== undefined
      ? { ...baseConfig, providerStageTimeoutMs: options.providerStageTimeoutMs }
      : baseConfig;
  const http = { request: vi.fn(options.httpRequest) } as unknown as SafeHttpClient;
  return {
    request,
    metadata,
    signal: options.signal ?? new AbortController().signal,
    http,
    env: {},
    config,
  };
}

describe('officialProviders descriptors', () => {
  it('exports both providers with reviewed, approved, GPL-3.0-or-later native descriptors', () => {
    expect(officialProviders).toEqual([internetArchiveProvider, nasaImagesProvider]);
    for (const provider of officialProviders) {
      const { descriptor } = provider;
      expect(descriptor.sfw.reviewed).toBe(true);
      expect(descriptor.sfw.approved).toBe(true);
      expect(descriptor.provenance.license).toBe('GPL-3.0-or-later');
      expect(descriptor.provenance.adapter).toBe('native');
      expect(descriptor.ecosystems).toEqual(['native']);
      expect(descriptor.mediaTypes).toEqual(['movie']);
      expect(descriptor.id).toMatch(/^native\./);
    }
  });
});

describe('internetArchiveProvider', () => {
  it('resolves valid Public Domain Mark and CC0 movie streams with clean MP4 URLs and quality sorting', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.startsWith('https://archive.org/advancedsearch.php?')) {
        return jsonResponse(url, {
          response: {
            docs: [
              {
                identifier: 'his_girl_friday_1940',
                title: 'His Girl Friday (1940)',
                year: '1940',
                licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
              },
              {
                identifier: 'his_girl_friday_cc0',
                title: 'Public Domain Movie: His Girl Friday',
                year: 1940,
                licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
              },
            ],
          },
        });
      }
      if (url.includes('/metadata/his_girl_friday_1940')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'his_girl_friday_1940',
            mediatype: 'movies',
            title: 'His Girl Friday (1940)',
            year: '1940',
            licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
            description: 'Classic screwball comedy film.',
            subject: ['comedy', 'public domain'],
            collection: ['feature_films'],
          },
          files: [
            { name: 'HisGirlFriday_480p.mp4', format: 'MPEG4', height: '480', source: 'derivative' },
            { name: 'HisGirlFriday_1080p.mp4', format: 'H.264', height: '1080', source: 'original' },
            { name: 'HisGirlFriday_trailer.mp4', format: 'h.264', height: '1080', source: 'original' },
            { name: 'HisGirlFriday_sample.mp4', format: 'h.264', height: '720', source: 'original' },
            { name: 'private_copy.mp4', format: 'h.264', height: '1080', source: 'original', private: true },
            { name: '../secret.mp4', format: 'h.264', height: '2160', source: 'original' },
            { name: 'sub/../../escape.mp4', format: 'h.264', height: '2160', source: 'original' },
            { name: '%2e%2e/encoded.mp4', format: 'h.264', height: '2160', source: 'original' },
            { name: 'bad\\path.mp4', format: 'h.264', height: '2160', source: 'original' },
            { name: 'movie.mkv', format: 'Matroska', height: '1080', source: 'original' },
          ],
        });
      }
      if (url.includes('/metadata/his_girl_friday_cc0')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'his_girl_friday_cc0',
            mediatype: 'movies',
            title: 'His Girl Friday',
            date: '1940-01-18',
            licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
          },
          files: [{ name: 'hd dir/His Girl Friday 720p.mp4', format: 'h.264', height: 720, source: 'original' }],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await internetArchiveProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toHaveLength(3);
    expect(streams[0]).toMatchObject({
      url: 'https://archive.org/download/his_girl_friday_1940/HisGirlFriday_1080p.mp4',
      server: 'Internet Archive · Public Domain',
      transport: 'mp4',
      quality: '1080p',
      filename: 'HisGirlFriday_1080p.mp4',
    });
    expect(streams[1]).toMatchObject({
      url: 'https://archive.org/download/his_girl_friday_1940/HisGirlFriday_480p.mp4',
      transport: 'mp4',
      quality: '480p',
    });
    expect(streams[2]).toMatchObject({
      url: 'https://archive.org/download/his_girl_friday_cc0/hd%20dir/His%20Girl%20Friday%20720p.mp4',
      transport: 'mp4',
      quality: '720p',
    });
    expect(streams.every(s => !s.url.includes('trailer') && !s.url.includes('sample') && !s.url.includes('secret'))).toBe(true);
  });

  it('rejects non-public-domain licenses in both search results and item metadata', async () => {
    const requestedUrls: string[] = [];
    const httpRequest = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes('advancedsearch.php')) {
        return jsonResponse(url, {
          response: {
            docs: [
              {
                identifier: 'cc_by_search',
                title: 'His Girl Friday',
                year: 1940,
                licenseurl: 'https://creativecommons.org/licenses/by/4.0/',
              },
              {
                identifier: 'missing_license_in_search',
                title: 'His Girl Friday',
                year: 1940,
              },
              {
                identifier: 'fake_pd_in_metadata',
                title: 'His Girl Friday',
                year: 1940,
                licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/',
              },
            ],
          },
        });
      }
      if (url.includes('/metadata/missing_license_in_search')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'missing_license_in_search',
            title: 'His Girl Friday',
            year: 1940,
            licenseurl: 'https://creativecommons.org/licenses/by-nc/4.0/',
          },
          files: [{ name: 'movie.mp4', format: 'h.264', height: 720, source: 'original' }],
        });
      }
      return jsonResponse(url, {
        metadata: {
          identifier: 'fake_pd_in_metadata',
          title: 'His Girl Friday',
          year: 1940,
          licenseurl: 'https://evil.example/publicdomain/mark/1.0/',
        },
        files: [{ name: 'movie.mp4', format: 'h.264', height: 720, source: 'original' }],
      });
    });

    const streams = await internetArchiveProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toEqual([]);
    expect(requestedUrls.some(u => u.includes('cc_by_search'))).toBe(false);
  });

  it('rejects NSFW titles, descriptions, subjects, collections, and NSFW request metadata', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.includes('advancedsearch.php')) {
        return jsonResponse(url, {
          response: {
            docs: [
              { identifier: 'nsfw_search_title', title: 'His Girl Friday XXX', year: 1940 },
              { identifier: 'nsfw_meta_subject', title: 'His Girl Friday', year: 1940 },
              { identifier: 'nsfw_meta_desc', title: 'His Girl Friday', year: 1940 },
              { identifier: 'trailer_doc', title: 'His Girl Friday Official Trailers', year: 1940 },
            ],
          },
        });
      }
      if (url.includes('nsfw_meta_subject')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'nsfw_meta_subject',
            title: 'His Girl Friday',
            year: 1940,
            licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
            subject: ['nsfw', 'adult'],
          },
          files: [{ name: 'movie.mp4', format: 'h.264', height: 720, source: 'original' }],
        });
      }
      return jsonResponse(url, {
        metadata: {
          identifier: 'nsfw_meta_desc',
          title: 'His Girl Friday',
          year: 1940,
          licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
          description: 'Explicit adult release',
        },
        files: [{ name: 'movie.mp4', format: 'h.264', height: 720, source: 'original' }],
      });
    });

    expect(await internetArchiveProvider.resolve(makeCtx({ httpRequest }))).toEqual([]);

    const adultCtxHttp = vi.fn(async (url: string) => jsonResponse(url, {}));
    const adultRes = await internetArchiveProvider.resolve(
      makeCtx({ metadata: { genres: ['Adult'] }, httpRequest: adultCtxHttp }),
    );
    expect(adultRes).toEqual([]);
    expect(adultCtxHttp).not.toHaveBeenCalled();
  });

  it('rejects dark, restricted, non-movie, wrong-identifier, and wrong-year metadata items', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.includes('advancedsearch.php')) {
        return jsonResponse(url, {
          response: {
            docs: [
              { identifier: 'dark_item', title: 'His Girl Friday', year: 1940 },
              { identifier: 'restricted_item', title: 'His Girl Friday', year: 1940 },
              { identifier: 'audio_item', title: 'His Girl Friday', year: 1940 },
              { identifier: 'wrong_id_item', title: 'His Girl Friday', year: 1940 },
            ],
          },
        });
      }
      if (url.includes('dark_item')) {
        return jsonResponse(url, {
          is_dark: true,
          metadata: { identifier: 'dark_item', title: 'His Girl Friday', year: 1940, licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
          files: [{ name: 'movie.mp4', format: 'h.264' }],
        });
      }
      if (url.includes('restricted_item')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'restricted_item',
            title: 'His Girl Friday',
            year: 1940,
            'access-restricted-item': 'true',
            licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
          },
          files: [{ name: 'movie.mp4', format: 'h.264' }],
        });
      }
      if (url.includes('audio_item')) {
        return jsonResponse(url, {
          metadata: {
            identifier: 'audio_item',
            mediatype: 'audio',
            title: 'His Girl Friday',
            year: 1940,
            licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
          },
          files: [{ name: 'movie.mp4', format: 'h.264' }],
        });
      }
      return jsonResponse(url, {
        metadata: {
          identifier: 'different_identifier',
          title: 'His Girl Friday',
          year: 1940,
          licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        },
        files: [{ name: 'movie.mp4', format: 'h.264' }],
      });
    });

    expect(await internetArchiveProvider.resolve(makeCtx({ httpRequest }))).toEqual([]);
  });

  it('rejects path traversal and encoded separators in Archive MP4 filenames', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.includes('advancedsearch.php')) {
        return jsonResponse(url, {
          response: { docs: [{ identifier: 'safe_item_1940', title: 'His Girl Friday', year: 1940 }] },
        });
      }
      return jsonResponse(url, {
        metadata: {
          identifier: 'safe_item_1940',
          title: 'His Girl Friday',
          year: 1940,
          licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/',
        },
        files: [
          { name: '../evil.mp4', format: 'h.264' },
          { name: 'a/b/%2e%2e/evil.mp4', format: 'h.264' },
          { name: 'a%2fb.mp4', format: 'h.264' },
          { name: 'a\\b.mp4', format: 'h.264' },
          { name: 'bad\u0000name.mp4', format: 'h.264' },
          { name: '/leading-slash.mp4', format: 'h.264' },
          { name: 'good_film.mp4', format: 'h.264' },
        ],
      });
    });

    const streams = await internetArchiveProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toHaveLength(1);
    expect(streams[0]?.url).toBe('https://archive.org/download/safe_item_1940/good_film.mp4');
  });

  it('returns [] for series requests without making HTTP calls', async () => {
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    const streams = await internetArchiveProvider.resolve(makeCtx({ request: { type: 'series' }, httpRequest }));
    expect(streams).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('throws on malformed JSON and handles pre-aborted signals', async () => {
    await expect(
      internetArchiveProvider.resolve(makeCtx({ httpRequest: async url => rawResponse(url, '{not json') })),
    ).rejects.toThrow(/invalid JSON/i);

    const controller = new AbortController();
    controller.abort(new Error('cancelled by caller'));
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    await expect(
      internetArchiveProvider.resolve(makeCtx({ signal: controller.signal, httpRequest })),
    ).rejects.toThrow(/cancelled by caller/i);
    expect(httpRequest).not.toHaveBeenCalled();
  });
});

describe('nasaImagesProvider', () => {
  const nasaCtx = (
    httpRequest: Parameters<typeof makeCtx>[0]['httpRequest'],
    extra: Omit<Parameters<typeof makeCtx>[0], 'httpRequest'> = {},
  ) =>
    makeCtx({
      request: { type: 'movie', id: 'tt0000001', imdbId: 'tt0000001', title: 'We Are Going', year: 2019, ...extra.request },
      metadata: { title: 'We Are Going', year: 2019, genres: ['Documentary'], ...extra.metadata },
      httpRequest,
      signal: extra.signal,
      providerStageTimeoutMs: extra.providerStageTimeoutMs,
    });

  it('resolves valid NASA videos, upgrades http:// to https://, sorts variants, and skips non-NASA/trailer/mobile assets', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.startsWith('https://images-api.nasa.gov/search?')) {
        return jsonResponse(url, {
          collection: {
            items: [
              {
                data: [
                  {
                    nasa_id: 'artemis_we_are_going',
                    media_type: 'video',
                    title: 'We Are Going',
                    description: 'NASA Artemis announcement video.',
                    keywords: ['NASA', 'Artemis'],
                    date_created: '2019-05-14T00:00:00Z',
                  },
                ],
              },
              {
                data: [
                  {
                    nasa_id: '../traversal',
                    media_type: 'video',
                    title: 'We Are Going',
                    date_created: '2019-05-14T00:00:00Z',
                  },
                ],
              },
            ],
          },
        });
      }
      if (url === 'https://images-api.nasa.gov/asset/artemis_we_are_going') {
        return jsonResponse(url, {
          collection: {
            items: [
              { href: 'http://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~small.mp4' },
              { href: 'http://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~orig.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~large.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~medium.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~mobile.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~preview.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_trailer.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_sample.mp4' },
              { href: 'https://evil.example.com/video/artemis.mp4' },
              { href: 'https://images-assets.nasa.gov.evil.com/video/artemis.mp4' },
              { href: 'https://images-assets.nasa.gov:8443/video/artemis.mp4' },
              { href: 'https://user:pass@images-assets.nasa.gov/video/artemis.mp4' },
              { href: 'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_thumb.jpg' },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await nasaImagesProvider.resolve(nasaCtx(httpRequest));
    expect(streams).toHaveLength(3);
    expect(streams.map(s => s.url)).toEqual([
      'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~orig.mp4',
      'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~large.mp4',
      'https://images-assets.nasa.gov/video/artemis_we_are_going/artemis_we_are_going~medium.mp4',
    ]);
    expect(streams.every(s => s.transport === 'mp4' && s.url.startsWith('https://images-assets.nasa.gov/'))).toBe(true);
    expect(streams[0]?.server).toBe('NASA Images · We Are Going');
  });

  it('rejects NSFW items and NSFW request metadata without making network calls', async () => {
    const httpRequest = vi.fn(async (url: string) => {
      if (url.includes('/search?')) {
        return jsonResponse(url, {
          collection: {
            items: [
              {
                data: [
                  {
                    nasa_id: 'bad_kw',
                    media_type: 'video',
                    title: 'We Are Going',
                    keywords: ['nsfw'],
                    date_created: '2019-05-14T00:00:00Z',
                  },
                ],
              },
              {
                data: [
                  {
                    nasa_id: 'bad_desc',
                    media_type: 'video',
                    title: 'We Are Going',
                    description: 'explicit adult content',
                    date_created: '2019-05-14T00:00:00Z',
                  },
                ],
              },
            ],
          },
        });
      }
      throw new Error(`Asset endpoint should not be called for NSFW item: ${url}`);
    });
    expect(await nasaImagesProvider.resolve(nasaCtx(httpRequest))).toEqual([]);

    const blockedHttp = vi.fn(async (url: string) => jsonResponse(url, {}));
    expect(await nasaImagesProvider.resolve(nasaCtx(blockedHttp, { metadata: { tags: ['hentai'] } }))).toEqual([]);
    expect(blockedHttp).not.toHaveBeenCalled();
  });

  it('returns [] for series requests without making HTTP calls', async () => {
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    const streams = await nasaImagesProvider.resolve(nasaCtx(httpRequest, { request: { type: 'series' } }));
    expect(streams).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('throws on malformed JSON, malformed schema, HTTP errors, and respects abort signal', async () => {
    await expect(
      nasaImagesProvider.resolve(nasaCtx(async url => rawResponse(url, 'not-json'))),
    ).rejects.toThrow(/invalid JSON/i);

    await expect(
      nasaImagesProvider.resolve(nasaCtx(async url => jsonResponse(url, { unexpected: true }))),
    ).rejects.toThrow(/malformed/i);

    await expect(
      nasaImagesProvider.resolve(nasaCtx(async url => jsonResponse(url, {}, 503))),
    ).rejects.toThrow(/HTTP 503/);

    const controller = new AbortController();
    controller.abort(new Error('timeout aborted'));
    const httpRequest = vi.fn(async (url: string) => jsonResponse(url, {}));
    await expect(nasaImagesProvider.resolve(nasaCtx(httpRequest, { signal: controller.signal }))).rejects.toThrow(
      /timeout aborted/i,
    );
    expect(httpRequest).not.toHaveBeenCalled();
  });
});

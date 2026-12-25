import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import type { HttpResponse, SafeHttpClient, SafeRequestInit } from '../../src/core/http.js';
import { MAX_GUEST_MODULE_BYTES, SandboxError } from '../../src/core/quickjs-sandbox.js';
import {
  MAX_ADAPTER_STREAMS,
  QuickJsAdapterError,
  createQuickJsProvider,
} from '../../src/providers/adapters/quickjs-adapter.js';
import type { MediaMetadata, MediaRequest, ProviderContext, ProviderDescriptor } from '../../src/types.js';

function makeDescriptor(overrides: Partial<ProviderDescriptor> = {}): ProviderDescriptor {
  return {
    id: 'test-quickjs-vod',
    name: 'Test QuickJS VOD',
    description: 'Unit test sandboxed VOD provider',
    ecosystems: ['nuvio'],
    languages: ['en'],
    regions: ['global'],
    capabilities: ['movie', 'series'],
    mediaTypes: ['movie', 'series'],
    provenance: {
      repository: 'https://example.test/provider',
      commit: '0000000000000000000000000000000000000000',
      license: 'GPL-3.0-or-later',
      adapter: 'quickjs',
    },
    sfw: {
      reviewed: true,
      approved: true,
      reviewedAt: '2026-12-25',
      notes: 'Synthetic test module.',
    },
    ...overrides,
  };
}

function makeResponse(
  body: string | Buffer,
  options: { status?: number; url?: string; headers?: Record<string, string> } = {},
): HttpResponse {
  const status = options.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    url: options.url ?? 'https://upstream.example.test/api',
    headers: new Headers(options.headers ?? { 'content-type': 'application/json' }),
    body: Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'),
  };
}

function makeCtx(options: {
  request?: Partial<MediaRequest>;
  metadata?: Partial<MediaMetadata>;
  httpRequest?: (url: string | URL, init?: SafeRequestInit & { maxBytes?: number }) => Promise<HttpResponse>;
  signal?: AbortSignal;
  providerStageTimeoutMs?: number;
} = {}): { ctx: ProviderContext; httpRequestMock: ReturnType<typeof vi.fn> } {
  const type = options.request?.type ?? 'movie';
  const request: MediaRequest = {
    type,
    id: type === 'series' ? 'tt0903747:1:2' : 'tt0133093',
    imdbId: type === 'series' ? 'tt0903747' : 'tt0133093',
    title: type === 'series' ? 'Breaking Bad' : 'The Matrix',
    year: type === 'series' ? 2008 : 1999,
    ...(type === 'series' ? { season: 1, episode: 2 } : {}),
    ...options.request,
  };
  const metadata: MediaMetadata = {
    imdbId: request.imdbId,
    tmdbId: type === 'series' ? '1396' : '603',
    title: request.title ?? (type === 'series' ? 'Breaking Bad' : 'The Matrix'),
    year: request.year,
    type,
    ...(type === 'series' ? { season: request.season, episode: request.episode } : {}),
    genres: ['Sci-Fi'],
    tags: [],
    description: 'General audience feature.',
    ...options.metadata,
  };
  const baseConfig = loadConfig({ NODE_ENV: 'test', APP_SECRET: 'x'.repeat(32) });
  const config = options.providerStageTimeoutMs !== undefined
    ? { ...baseConfig, providerStageTimeoutMs: options.providerStageTimeoutMs }
    : baseConfig;
  const httpRequestMock = vi.fn(
    options.httpRequest ?? (async () => makeResponse(JSON.stringify({ ok: true }))),
  );
  const http = { request: httpRequestMock } as unknown as SafeHttpClient;
  return {
    ctx: {
      request,
      metadata,
      signal: options.signal ?? new AbortController().signal,
      http,
      env: {},
      config,
    },
    httpRequestMock,
  };
}

describe('createQuickJsProvider', { timeout: 30_000 }, () => {
  it('runs a guest module with mock SafeHttpClient and maps stream fields safely', async () => {
    const provider = createQuickJsProvider({
      descriptor: makeDescriptor(),
      moduleSource: `
        module.exports = {
          getStreams: async function (args) {
            const res = await fetch('https://upstream.example.test/streams?id=' + encodeURIComponent(args.imdbId));
            const data = await res.json();
            return data.results;
          },
        };
      `,
    });

    const { ctx, httpRequestMock } = makeCtx({
      httpRequest: async () => makeResponse(JSON.stringify({
        results: [
          {
            url: 'https://cdn.example.test/video/master.m3u8',
            quality: '1080p',
            name: 'Primary HLS',
            language: 'English',
            languages: ['en', 'Turkish'],
            size: '1.5 GB',
            filename: 'The.Matrix.1999.1080p.m3u8',
            headers: {
              Referer: 'https://player.example.test/',
              Origin: 'https://player.example.test',
              'User-Agent': 'VegaTest/1.0',
              Host: 'evil.example.test',
              Cookie: 'session=secret',
              'Set-Cookie': 'a=b',
              'Content-Length': '999',
              'Proxy-Authorization': 'Basic abc',
            },
            subtitles: [
              { language: 'Turkish', url: 'https://subs.example.test/tr.vtt', label: 'TR' },
              { language: 'English', url: 'http://127.0.0.1/blocked.srt', label: 'Local' },
            ],
          },
          {
            url: 'https://cdn.example.test/movie.mp4',
            title: 'Fallback MP4',
            quality: '720p',
          },
        ],
      })),
    });

    const streams = await provider.resolve(ctx);
    expect(httpRequestMock).toHaveBeenCalledTimes(1);
    expect(streams).toHaveLength(2);

    expect(streams[0]).toEqual({
      url: 'https://cdn.example.test/video/master.m3u8',
      transport: 'hls',
      server: 'Primary HLS',
      quality: '1080p',
      language: 'en',
      languages: ['en', 'tr'],
      sizeBytes: Math.round(1.5 * 1024 ** 3),
      filename: 'The.Matrix.1999.1080p.m3u8',
      headers: {
        referer: 'https://player.example.test/',
        origin: 'https://player.example.test',
        'user-agent': 'VegaTest/1.0',
      },
      subtitles: [
        {
          language: 'tr',
          url: 'https://subs.example.test/tr.vtt',
          label: 'TR',
          format: 'vtt',
        },
      ],
    });

    expect(streams[1]).toEqual({
      url: 'https://cdn.example.test/movie.mp4',
      transport: 'mp4',
      server: 'Fallback MP4',
      quality: '720p',
    });
  });

  it('accepts { streams: [...] } object return shape and clean empty values', async () => {
    const wrapped = createQuickJsProvider({
      descriptor: makeDescriptor({ id: 'wrapped-streams' }),
      moduleSource: `
        module.exports.getStreams = async function () {
          return { streams: [{ url: 'https://cdn.example.test/a.mp4', server: 'Mirror 1' }] };
        };
      `,
    });
    const empty = createQuickJsProvider({
      descriptor: makeDescriptor({ id: 'empty-streams' }),
      moduleSource: `module.exports.getStreams = async function () { return null; };`,
    });

    const { ctx } = makeCtx();
    expect(await wrapped.resolve(ctx)).toEqual([
      { url: 'https://cdn.example.test/a.mp4', transport: 'mp4', server: 'Mirror 1' },
    ]);
    expect(await empty.resolve(ctx)).toEqual([]);
  });

  it('refuses to run when descriptor is not SFW approved', async () => {
    const unapproved = createQuickJsProvider({
      descriptor: makeDescriptor({
        sfw: { reviewed: true, approved: false, reviewedAt: '2026-12-25', notes: 'Rejected.' },
      }),
      moduleSource: `
        module.exports.getStreams = async function () {
          await fetch('https://upstream.example.test/should-not-run');
          return [{ url: 'https://cdn.example.test/x.mp4' }];
        };
      `,
    });
    const { ctx, httpRequestMock } = makeCtx();
    expect(await unapproved.resolve(ctx)).toEqual([]);
    expect(httpRequestMock).not.toHaveBeenCalled();
  });

  it('blocks NSFW metadata before launching guest JS', async () => {
    const provider = createQuickJsProvider({
      descriptor: makeDescriptor(),
      moduleSource: `
        module.exports.getStreams = async function () {
          await fetch('https://upstream.example.test/should-not-run');
          return [{ url: 'https://cdn.example.test/x.mp4' }];
        };
      `,
    });
    const { ctx, httpRequestMock } = makeCtx({
      metadata: { title: 'Example Adult Film', genres: ['Adult'] },
    });
    expect(await provider.resolve(ctx)).toEqual([]);
    expect(httpRequestMock).not.toHaveBeenCalled();
  });

  it('returns [] when media type is unsupported by descriptor', async () => {
    const provider = createQuickJsProvider({
      descriptor: makeDescriptor({ mediaTypes: ['movie'] }),
      moduleSource: `module.exports.getStreams = async function () { throw new Error('should not run'); };`,
    });
    const { ctx } = makeCtx({ request: { type: 'series', id: 'tt0903747:1:1', imdbId: 'tt0903747', season: 1, episode: 1 } });
    expect(await provider.resolve(ctx)).toEqual([]);
  });

  it('filters out NSFW URLs, NSFW labels, and SSRF targets', async () => {
    const provider = createQuickJsProvider({
      descriptor: makeDescriptor(),
      moduleSource: `
        module.exports.getStreams = async function () {
          return [
            { url: 'http://127.0.0.1:8080/internal.m3u8', server: 'Loopback' },
            { url: 'http://localhost/secret.mp4', server: 'Localhost' },
            { url: 'http://169.254.169.254/latest/meta-data/', server: 'Metadata' },
            { url: 'http://2130706433/decimal.mp4', server: 'Decimal IP' },
            { url: 'https://user:pass@cdn.example.test/cred.mp4', server: 'Creds' },
            { url: 'file:///etc/passwd', server: 'File' },
            { url: 'https://pornhub.com/video.mp4', server: 'Bad Domain' },
            { url: 'https://cdn.example.test/ok.mp4', server: 'XXX Adult Mirror' },
            { url: 'https://cdn.example.test/clean.m3u8', server: 'Clean Mirror', quality: '1080p' },
          ];
        };
      `,
    });
    const { ctx } = makeCtx();
    const streams = await provider.resolve(ctx);
    expect(streams).toEqual([
      {
        url: 'https://cdn.example.test/clean.m3u8',
        transport: 'hls',
        server: 'Clean Mirror',
        quality: '1080p',
      },
    ]);
  });

  it('caps returned stream count at 40 (and honors smaller maxStreams)', async () => {
    const manySource = `
      module.exports.getStreams = async function () {
        var out = [];
        for (var i = 0; i < 60; i++) {
          out.push({ url: 'https://cdn.example.test/s/' + i + '.m3u8', server: 'S' + i });
        }
        return out;
      };
    `;
    const defaultCap = createQuickJsProvider({ descriptor: makeDescriptor(), moduleSource: manySource });
    const smallCap = createQuickJsProvider({ descriptor: makeDescriptor(), moduleSource: manySource, maxStreams: 5 });
    const { ctx } = makeCtx();

    expect(await defaultCap.resolve(ctx)).toHaveLength(MAX_ADAPTER_STREAMS);
    expect(await smallCap.resolve(ctx)).toHaveLength(5);
  });

  it('rejects oversized guest module source immediately', () => {
    expect(() =>
      createQuickJsProvider({
        descriptor: makeDescriptor(),
        moduleSource: 'a'.repeat(MAX_GUEST_MODULE_BYTES + 1),
      }),
    ).toThrow(SandboxError);
  });

  it('throws sanitized QuickJsAdapterError on timeout and execution errors', async () => {
    const looper = createQuickJsProvider({
      descriptor: makeDescriptor({ id: 'timeout-provider' }),
      moduleSource: `
        module.exports.getStreams = function () {
          while (true) {}
        };
      `,
      limits: { timeoutMs: 120 },
    });

    const failing = createQuickJsProvider({
      descriptor: makeDescriptor({ id: 'error-provider' }),
      moduleSource: `
        module.exports.getStreams = async function () {
          throw new Error('Failed with token=supersecretvalue123');
        };
      `,
    });

    const { ctx } = makeCtx();
    await expect(looper.resolve(ctx)).rejects.toMatchObject({
      name: 'QuickJsAdapterError',
      providerId: 'timeout-provider',
      code: 'SANDBOX_TIMEOUT',
    });

    try {
      await failing.resolve(ctx);
      expect.unreachable('Expected QuickJsAdapterError');
    } catch (error) {
      expect(error).toBeInstanceOf(QuickJsAdapterError);
      const err = error as QuickJsAdapterError;
      expect(err.code).toBe('SANDBOX_EXECUTION');
      expect(err.message).not.toContain('supersecretvalue123');
      expect(err.message).toContain('[REDACTED]');
    }
  });
});

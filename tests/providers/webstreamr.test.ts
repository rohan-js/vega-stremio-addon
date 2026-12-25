import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import type { HttpResponse, SafeHttpClient } from '../../src/core/http.js';
import {
  WEBSTREAMR_PROVIDER_LIMITS,
  rgShowsProvider,
  vixSrcProvider,
  webstreamrProviders,
} from '../../src/providers/native/webstreamr.js';
import type { MediaMetadata, MediaRequest, ProviderContext } from '../../src/types.js';

function textResponse(url: string, body: string, contentType = 'text/plain', status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers({ 'content-type': contentType }),
    body: Buffer.from(body, 'utf8'),
  };
}

function jsonResponse(url: string, payload: unknown, status = 200): HttpResponse {
  return textResponse(url, JSON.stringify(payload), 'application/json', status);
}

type MockHttpHandler = (
  url: string,
  init?: { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> },
) => Promise<HttpResponse>;

function makeCtx(options: {
  request?: Partial<MediaRequest>;
  metadata?: Partial<MediaMetadata>;
  httpRequest: MockHttpHandler;
  signal?: AbortSignal;
  providerStageTimeoutMs?: number;
}): ProviderContext {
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

const SAMPLE_VIXSRC_HTML = `
<html><body><script>
window.masterPlaylist = {
  params: {
    'token': 'abc123token',
    'expires': '1800000000'
  },
  url: 'https://vixsrc.to/playlist/603?b=1'
};
</script></body></html>
`;

const SAMPLE_HLS_PLAYLIST = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Italian",LANGUAGE="ita",AUTOSELECT=YES
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="eng",DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
1080p/index.m3u8
`;

describe('webstreamrProviders descriptors', () => {
  it('exports both providers with exact webstreamr MIT provenance and reviewed SFW metadata', () => {
    expect(webstreamrProviders).toEqual([vixSrcProvider, rgShowsProvider]);
    for (const provider of webstreamrProviders) {
      const { descriptor } = provider;
      expect(descriptor.id).toMatch(/^native\./);
      expect(descriptor.ecosystems).toEqual(['native']);
      expect(descriptor.mediaTypes).toEqual(['movie', 'series']);
      expect(descriptor.capabilities).toEqual(['movie', 'series']);
      expect(descriptor.provenance.repository).toBe('https://github.com/webstreamr/webstreamr');
      expect(descriptor.provenance.commit).toBe('720c9bb651a7a06a62f5f3636099b5cfb7506bcb');
      expect(descriptor.provenance.license).toBe('MIT');
      expect(descriptor.provenance.adapter).toBe('native');
      expect(descriptor.provenance.paths?.length).toBe(2);
      expect(descriptor.sfw.reviewed).toBe(true);
      expect(descriptor.sfw.approved).toBe(true);
      expect(descriptor.sfw.reviewedAt).toBe('2026-12-25');
      expect(descriptor.sfw.notes.length).toBeGreaterThan(20);
    }
    expect(vixSrcProvider.descriptor.id).toBe('native.vixsrc');
    expect(vixSrcProvider.descriptor.provenance.paths).toEqual(['src/source/VixSrc.ts', 'src/extractor/VixSrc.ts']);
    expect(rgShowsProvider.descriptor.id).toBe('native.rgshows');
    expect(rgShowsProvider.descriptor.provenance.paths).toEqual(['src/source/RgShows.ts', 'src/extractor/RgShows.ts']);
  });
});

describe('vixSrcProvider', () => {
  it('resolves a movie HLS playlist with Referer header, quality, and audio languages', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async (url, init) => {
      if (url === 'https://vixsrc.to/movie/603') {
        expect(init?.maxBytes).toBe(WEBSTREAMR_PROVIDER_LIMITS.htmlMaxBytes);
        return textResponse(url, SAMPLE_VIXSRC_HTML, 'text/html');
      }
      if (url.startsWith('https://vixsrc.to/playlist/603.m3u8?')) {
        expect(init?.maxBytes).toBe(WEBSTREAMR_PROVIDER_LIMITS.playlistMaxBytes);
        expect(init?.headers?.referer).toBe('https://vixsrc.to/movie/603');
        return textResponse(url, SAMPLE_HLS_PLAYLIST, 'application/vnd.apple.mpegurl');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await vixSrcProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toHaveLength(1);
    const stream = streams[0]!;
    const parsed = new URL(stream.url);
    expect(parsed.origin + parsed.pathname).toBe('https://vixsrc.to/playlist/603.m3u8');
    expect(parsed.searchParams.get('b')).toBe('1');
    expect(parsed.searchParams.get('token')).toBe('abc123token');
    expect(parsed.searchParams.get('expires')).toBe('1800000000');
    expect(parsed.searchParams.get('h')).toBe('1');
    expect(stream.server).toBe('VixSrc');
    expect(stream.transport).toBe('hls');
    expect(stream.quality).toBe('1080p');
    expect(stream.language).toBe('it');
    expect(stream.languages).toEqual(['it', 'en']);
    expect(stream.headers).toEqual({ referer: 'https://vixsrc.to/movie/603' });
  });

  it('resolves a series episode using ctx.request.tmdbId fallback and avoids double .m3u8', async () => {
    const html = `<script>{ "token": "epTok", "expires": "1800001234", url: "https://cdn.vixsrc.to/tv/1396/1/2.m3u8" }</script>`;
    const httpRequest = vi.fn<MockHttpHandler>(async url => {
      if (url === 'https://vixsrc.to/tv/1396/1/2') return textResponse(url, html, 'text/html');
      if (url.startsWith('https://cdn.vixsrc.to/tv/1396/1/2.m3u8?')) {
        return textResponse(url, 'unavailable', 'text/plain', 502);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await vixSrcProvider.resolve(
      makeCtx({
        request: { type: 'series', tmdbId: '1396', season: 1, episode: 2 },
        metadata: { tmdbId: undefined },
        httpRequest,
      }),
    );
    expect(streams).toHaveLength(1);
    expect(streams[0]?.url).toBe('https://cdn.vixsrc.to/tv/1396/1/2.m3u8?token=epTok&expires=1800001234&h=1');
    expect(streams[0]?.transport).toBe('hls');
    expect(streams[0]?.headers).toEqual({ referer: 'https://vixsrc.to/tv/1396/1/2' });
  });

  it('returns [] when tmdbId is missing or invalid, or when series season/episode are invalid', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, ''));
    expect(
      await vixSrcProvider.resolve(
        makeCtx({ request: { tmdbId: undefined }, metadata: { tmdbId: undefined }, httpRequest }),
      ),
    ).toEqual([]);
    expect(
      await vixSrcProvider.resolve(
        makeCtx({ request: { tmdbId: '603/../../evil' }, metadata: { tmdbId: '603/../../evil' }, httpRequest }),
      ),
    ).toEqual([]);
    expect(
      await vixSrcProvider.resolve(
        makeCtx({ request: { type: 'series', season: 0, episode: 1 }, metadata: { season: 0, episode: 1 }, httpRequest }),
      ),
    ).toEqual([]);
    expect(
      await vixSrcProvider.resolve(
        makeCtx({ request: { type: 'series', season: 1.5, episode: 1 }, metadata: { season: 1.5, episode: 1 }, httpRequest }),
      ),
    ).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('returns [] without HTTP calls for NSFW metadata', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, SAMPLE_VIXSRC_HTML));
    expect(await vixSrcProvider.resolve(makeCtx({ metadata: { genres: ['Adult'] }, httpRequest }))).toEqual([]);
    expect(await vixSrcProvider.resolve(makeCtx({ metadata: { title: 'Explicit XXX Movie' }, httpRequest }))).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('rejects pre-aborted signals without issuing HTTP requests', async () => {
    const controller = new AbortController();
    controller.abort(new Error('caller cancelled'));
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, SAMPLE_VIXSRC_HTML));
    await expect(vixSrcProvider.resolve(makeCtx({ signal: controller.signal, httpRequest }))).rejects.toThrow(
      /caller cancelled/i,
    );
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('returns [] for malformed HTML, 404, non-numeric expires, SSRF/private URLs, and NSFW URLs', async () => {
    const badPayloads = [
      '<html>no script</html>',
      `<script>{ 'token': 'abc', 'expires': 'not-digits', url: 'https://vixsrc.to/playlist/603' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'http://127.0.0.1:8080/internal' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'http://169.254.169.254/latest/meta-data' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'http://localhost/video' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'javascript:alert(1)' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'https://user:pass@vixsrc.to/playlist/603' }</script>`,
      `<script>{ 'token': 'abc', 'expires': '1800000000', url: 'https://pornhub.com/playlist/603' }</script>`,
    ];
    for (const html of badPayloads) {
      const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, html, 'text/html'));
      expect(await vixSrcProvider.resolve(makeCtx({ httpRequest }))).toEqual([]);
      expect(httpRequest).toHaveBeenCalledTimes(1);
    }

    const notFoundHttp = vi.fn<MockHttpHandler>(async url => textResponse(url, 'Not Found', 'text/plain', 404));
    expect(await vixSrcProvider.resolve(makeCtx({ httpRequest: notFoundHttp }))).toEqual([]);
  });

  it('throws on upstream 5xx HTTP errors', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, 'boom', 'text/plain', 503));
    await expect(vixSrcProvider.resolve(makeCtx({ httpRequest }))).rejects.toThrow(/HTTP 503/);
  });
});

describe('rgShowsProvider', () => {
  it('resolves a movie MP4 stream with Referer and Origin headers', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async (url, init) => {
      expect(url).toBe('https://api.rgshows.ru/main/movie/603');
      expect(init?.maxBytes).toBe(WEBSTREAMR_PROVIDER_LIMITS.jsonMaxBytes);
      expect(init?.headers?.referer).toBe('https://www.rgshows.ru/');
      expect(init?.headers?.origin).toBe('https://www.rgshows.ru');
      return jsonResponse(url, { stream: { url: 'https://cdn.example.com/movies/matrix.mp4?sig=1' } });
    });

    const streams = await rgShowsProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toEqual([
      {
        url: 'https://cdn.example.com/movies/matrix.mp4?sig=1',
        server: 'RgShows',
        transport: 'mp4',
        headers: {
          referer: 'https://www.rgshows.ru/',
          origin: 'https://www.rgshows.ru',
        },
        confidence: 0.55,
      },
    ]);
    expect(httpRequest).toHaveBeenCalledTimes(1);
  });

  it('resolves a series HLS stream (.m3u8 and .txt) and parses playlist quality', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async (url, init) => {
      if (url === 'https://api.rgshows.ru/main/tv/1396/1/2') {
        return jsonResponse(url, { stream: { url: 'https://cdn.example.com/hls/ep2.m3u8' } });
      }
      if (url === 'https://cdn.example.com/hls/ep2.m3u8') {
        expect(init?.headers?.referer).toBe('https://www.rgshows.ru/');
        expect(init?.headers?.origin).toBe('https://www.rgshows.ru');
        return textResponse(url, SAMPLE_HLS_PLAYLIST, 'application/vnd.apple.mpegurl');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const streams = await rgShowsProvider.resolve(makeCtx({ request: { type: 'series' }, httpRequest }));
    expect(streams).toHaveLength(1);
    expect(streams[0]).toMatchObject({
      url: 'https://cdn.example.com/hls/ep2.m3u8',
      server: 'RgShows',
      transport: 'hls',
      quality: '1080p',
      headers: {
        referer: 'https://www.rgshows.ru/',
        origin: 'https://www.rgshows.ru',
      },
    });

    const txtHttp = vi.fn<MockHttpHandler>(async url => {
      if (url.startsWith('https://api.rgshows.ru/')) {
        return jsonResponse(url, { stream: { url: 'https://cdn.example.com/hls/master.txt' } });
      }
      return textResponse(url, 'not m3u8', 'text/plain');
    });
    const txtStreams = await rgShowsProvider.resolve(makeCtx({ request: { type: 'series' }, httpRequest: txtHttp }));
    expect(txtStreams[0]?.transport).toBe('hls');
  });

  it('rejects vidzee hosts cleanly', async () => {
    const vidzeeUrls = [
      'https://vidzee.wtf/stream/movie.m3u8',
      'https://cdn.vidzee.ru/video.mp4',
      'https://sub.myvidzee.example/play.m3u8',
    ];
    for (const badUrl of vidzeeUrls) {
      const httpRequest = vi.fn<MockHttpHandler>(async url => jsonResponse(url, { stream: { url: badUrl } }));
      expect(await rgShowsProvider.resolve(makeCtx({ httpRequest }))).toEqual([]);
    }
  });

  it('rejects private/SSRF URLs, credentials, non-http schemes, and NSFW URLs', async () => {
    const unsafeUrls = [
      'http://127.0.0.1/video.mp4',
      'http://10.0.0.5/video.m3u8',
      'http://[::1]/video.mp4',
      'http://0x7f000001/video.mp4',
      'http://169.254.169.254/latest/meta-data',
      'file:///etc/passwd',
      'https://user:pass@cdn.example.com/video.mp4',
      'https://xhamster.com/video.mp4',
    ];
    for (const badUrl of unsafeUrls) {
      const httpRequest = vi.fn<MockHttpHandler>(async url => jsonResponse(url, { stream: { url: badUrl } }));
      expect(await rgShowsProvider.resolve(makeCtx({ httpRequest }))).toEqual([]);
    }
  });

  it('returns [] for missing tmdbId, NSFW metadata, 404, and malformed stream schema', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => jsonResponse(url, {}));
    expect(
      await rgShowsProvider.resolve(
        makeCtx({ request: { tmdbId: undefined }, metadata: { tmdbId: undefined }, httpRequest }),
      ),
    ).toEqual([]);
    expect(await rgShowsProvider.resolve(makeCtx({ metadata: { tags: ['hentai'] }, httpRequest }))).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();

    const notFoundHttp = vi.fn<MockHttpHandler>(async url => textResponse(url, 'missing', 'text/plain', 404));
    expect(await rgShowsProvider.resolve(makeCtx({ httpRequest: notFoundHttp }))).toEqual([]);

    for (const payload of [{}, { stream: null }, { stream: {} }, { stream: { url: 123 } }, 'str']) {
      const schemaHttp = vi.fn<MockHttpHandler>(async url => jsonResponse(url, payload));
      expect(await rgShowsProvider.resolve(makeCtx({ httpRequest: schemaHttp }))).toEqual([]);
    }
  });

  it('throws on invalid JSON, upstream 5xx HTTP errors, and pre-aborted signals', async () => {
    await expect(
      rgShowsProvider.resolve(makeCtx({ httpRequest: async url => textResponse(url, '{invalid-json', 'application/json') })),
    ).rejects.toThrow(/invalid JSON/i);

    await expect(
      rgShowsProvider.resolve(makeCtx({ httpRequest: async url => textResponse(url, 'error', 'text/plain', 502) })),
    ).rejects.toThrow(/HTTP 502/);

    const controller = new AbortController();
    controller.abort(new Error('aborted early'));
    const httpRequest = vi.fn<MockHttpHandler>(async url => jsonResponse(url, {}));
    await expect(rgShowsProvider.resolve(makeCtx({ signal: controller.signal, httpRequest }))).rejects.toThrow(
      /aborted early/i,
    );
    expect(httpRequest).not.toHaveBeenCalled();
  });
});

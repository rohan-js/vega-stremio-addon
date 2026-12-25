import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import type { HttpResponse, SafeHttpClient } from '../../src/core/http.js';
import {
  MULTISCRAPER_PROVIDER_LIMITS,
  dahmerMoviesProvider,
  multiscraperProviders,
} from '../../src/providers/native/multiscraper.js';
import type { MediaMetadata, MediaRequest, ProviderContext } from '../../src/types.js';

function textResponse(url: string, body: string, contentType = 'text/html', status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers({ 'content-type': contentType }),
    body: Buffer.from(body, 'utf8'),
  };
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
  const config = loadConfig({ NODE_ENV: 'test', APP_SECRET: 'x'.repeat(32) });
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

const SAMPLE_MOVIE_TABLE_HTML = `
<html><body><table>
  <tr><td><a href="../">../</a></td><td>-</td></tr>
  <tr><td><a href="The.Matrix.1999.720p.BluRay.mkv">The.Matrix.1999.720p.BluRay.mkv</a></td><td data-sort="4000000000">4000000000</td></tr>
  <tr><td><a href="The.Matrix.1999.1080p.BluRay.REMUX.mkv">The.Matrix.1999.1080p.BluRay.REMUX.mkv</a></td><td data-sort="28000000000">28000000000</td></tr>
  <tr><td><a href="The.Matrix.1999.2160p.UHD.DV.HDR10+.REMUX.mkv">The.Matrix.1999.2160p.UHD.DV.HDR10+.REMUX.mkv</a></td><td data-sort="65000000000">65000000000</td></tr>
  <tr><td><a href="The.Matrix.1999.1080p.nfo">The.Matrix.1999.1080p.nfo</a></td><td>12 KB</td></tr>
  <tr><td><a href="http://127.0.0.1/The.Matrix.1999.1080p.mkv">The.Matrix.1999.1080p.mkv</a></td><td>5 GB</td></tr>
  <tr><td><a href="https://pornhub.com/The.Matrix.1999.1080p.mkv">The.Matrix.1999.1080p.mkv</a></td><td>5 GB</td></tr>
</table></body></html>
`;

const SAMPLE_SERIES_TABLE_HTML = `
<html><body><table>
  <tr><td><a href="Breaking.Bad.S01E01.1080p.mkv">Breaking.Bad.S01E01.1080p.mkv</a></td><td class="filesize">2.1 GB</td></tr>
  <tr><td><a href="Breaking.Bad.S01E02.1080p.HDR.mp4">Breaking.Bad.S01E02.1080p.HDR.mp4</a></td><td class="filesize">2.5 GB</td></tr>
  <tr><td><a href="Breaking.Bad.S01E020.1080p.mp4">Breaking.Bad.S01E020.1080p.mp4</a></td><td class="filesize">1.9 GB</td></tr>
  <tr><td><a href="Breaking.Bad.S01E02.720p.WEB-DL.mkv">Breaking.Bad.S01E02.720p.WEB-DL.mkv</a></td><td class="filesize">900 MB</td></tr>
</table></body></html>
`;

describe('multiscraperProviders descriptors', () => {
  it('exports clean GPL-3.0 providers with exact upstream provenance and reviewed SFW metadata', () => {
    expect(multiscraperProviders).toEqual([dahmerMoviesProvider]);
    for (const provider of multiscraperProviders) {
      const { descriptor } = provider;
      expect(descriptor.id).toMatch(/^native\.ms-[a-z0-9-]+$/);
      expect(descriptor.ecosystems).toEqual(['native']);
      expect(descriptor.provenance.repository).toBe('https://github.com/sagarchaulagai/multiscraper');
      expect(descriptor.provenance.commit).toBe('85ca4b032492b721ca6f09c4d6fe18e457c7b976');
      expect(descriptor.provenance.license).toBe('GPL-3.0-only');
      expect(descriptor.provenance.adapter).toBe('native');
      expect(descriptor.sfw.reviewed).toBe(true);
      expect(descriptor.sfw.approved).toBe(true);
      expect(descriptor.sfw.reviewedAt).toBe('2026-12-25');
    }
    expect(dahmerMoviesProvider.descriptor.id).toBe('native.ms-dahmermovies');
    expect(dahmerMoviesProvider.descriptor.provenance.paths).toEqual(['src/scrapers/dahmermovies.js']);
  });
});

describe('dahmerMoviesProvider', () => {
  it('resolves 1080p/2160p movie links sorted by quality, parses sizeBytes, and drops unsafe/non-video links', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async (url, init) => {
      expect(url).toBe('https://a.111477.xyz/movies/The%20Matrix%20(1999)/');
      expect(init?.maxBytes).toBe(MULTISCRAPER_PROVIDER_LIMITS.htmlMaxBytes);
      return textResponse(url, SAMPLE_MOVIE_TABLE_HTML);
    });

    const streams = await dahmerMoviesProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toHaveLength(2);
    expect(streams[0]).toMatchObject({
      url: 'https://a.111477.xyz/movies/The%20Matrix%20(1999)/The.Matrix.1999.2160p.UHD.DV.HDR10+.REMUX.mkv',
      quality: '2160p',
      transport: 'mkv',
      sizeBytes: 65_000_000_000,
      server: 'DahmerMovies · DV · HDR10+ · REMUX',
    });
    expect(streams[1]).toMatchObject({
      url: 'https://a.111477.xyz/movies/The%20Matrix%20(1999)/The.Matrix.1999.1080p.BluRay.REMUX.mkv',
      quality: '1080p',
      transport: 'mkv',
      sizeBytes: 28_000_000_000,
      server: 'DahmerMovies · REMUX',
    });
  });

  it('resolves series episodes with exact SxxEyy boundary matching and colon normalization', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => {
      expect(url).toBe('https://a.111477.xyz/tvs/Breaking%20Bad%20-%20Extra/Season%201/');
      return textResponse(url, SAMPLE_SERIES_TABLE_HTML);
    });

    const streams = await dahmerMoviesProvider.resolve(
      makeCtx({
        request: { type: 'series', title: 'Breaking Bad: Extra', season: 1, episode: 2 },
        metadata: { title: 'Breaking Bad: Extra', season: 1, episode: 2 },
        httpRequest,
      }),
    );
    expect(streams).toHaveLength(2);
    expect(streams[0]).toMatchObject({
      url: 'https://a.111477.xyz/tvs/Breaking%20Bad%20-%20Extra/Season%201/Breaking.Bad.S01E02.1080p.HDR.mp4',
      quality: '1080p',
      transport: 'mp4',
      server: 'DahmerMovies · HDR',
    });
    expect(streams[1]).toMatchObject({
      url: 'https://a.111477.xyz/tvs/Breaking%20Bad%20-%20Extra/Season%201/Breaking.Bad.S01E02.720p.WEB-DL.mkv',
      quality: '720p',
      transport: 'mkv',
      server: 'DahmerMovies',
    });
  });

  it('falls back to plain anchor scanning when no table rows exist', async () => {
    const html = `<html><body><a href="Movie.1999.1080p.mp4">Movie.1999.1080p.mp4</a></body></html>`;
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, html));
    const streams = await dahmerMoviesProvider.resolve(makeCtx({ httpRequest }));
    expect(streams).toHaveLength(1);
    expect(streams[0]?.transport).toBe('mp4');
    expect(streams[0]?.quality).toBe('1080p');
  });

  it('returns [] without HTTP requests when metadata is missing, invalid, or NSFW', async () => {
    const httpRequest = vi.fn<MockHttpHandler>(async url => textResponse(url, SAMPLE_MOVIE_TABLE_HTML));
    expect(await dahmerMoviesProvider.resolve(makeCtx({ request: { title: '' }, metadata: { title: '' }, httpRequest }))).toEqual([]);
    expect(await dahmerMoviesProvider.resolve(makeCtx({ request: { year: undefined }, metadata: { year: undefined }, httpRequest }))).toEqual([]);
    expect(
      await dahmerMoviesProvider.resolve(
        makeCtx({ request: { type: 'series', season: 0, episode: 1 }, metadata: { season: 0, episode: 1 }, httpRequest }),
      ),
    ).toEqual([]);
    expect(await dahmerMoviesProvider.resolve(makeCtx({ metadata: { genres: ['Adult'] }, httpRequest }))).toEqual([]);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('returns [] on 404 and throws on upstream 5xx or pre-aborted signals', async () => {
    const notFoundHttp = vi.fn<MockHttpHandler>(async url => textResponse(url, 'Not Found', 'text/plain', 404));
    expect(await dahmerMoviesProvider.resolve(makeCtx({ httpRequest: notFoundHttp }))).toEqual([]);

    const errorHttp = vi.fn<MockHttpHandler>(async url => textResponse(url, 'error', 'text/plain', 502));
    await expect(dahmerMoviesProvider.resolve(makeCtx({ httpRequest: errorHttp }))).rejects.toThrow(/HTTP 502/);

    const controller = new AbortController();
    controller.abort(new Error('caller cancelled'));
    const abortedHttp = vi.fn<MockHttpHandler>(async url => textResponse(url, SAMPLE_MOVIE_TABLE_HTML));
    await expect(dahmerMoviesProvider.resolve(makeCtx({ signal: controller.signal, httpRequest: abortedHttp }))).rejects.toThrow(
      /caller cancelled/i,
    );
    expect(abortedHttp).not.toHaveBeenCalled();
  });
});

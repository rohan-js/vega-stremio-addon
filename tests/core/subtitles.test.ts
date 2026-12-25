import { describe, expect, it, vi } from 'vitest';
import { fetchOpenSubtitles, normalizeSubtitles } from '../../src/addon/subtitles.js';
import type { SafeHttpClient } from '../../src/core/http.js';
import { makeAppConfig, makeRequest } from '../fixtures/core/helpers.js';

function jsonHttpResponse(body: unknown, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    url: 'https://api.opensubtitles.com/api/v1/download',
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Buffer.from(JSON.stringify(body), 'utf8'),
  };
}

describe('normalizeSubtitles', () => {
  it('deduplicates, enforces http(s), normalizes languages, and caps at 40', () => {
    const out = normalizeSubtitles([
      { url: 'https://subs.example.com/1.srt', language: 'English' },
      { url: 'https://subs.example.com/1.srt', language: 'en' }, // duplicate URL
      { url: 'http://subs.example.com/2.vtt', language: 'spa' },
      { url: 'https://subs.example.com/3.srt', language: 'fr-FR' },
      { url: 'https://subs.example.com/4.srt', language: 'unknown-language' },
      { url: 'ftp://subs.example.com/bad.srt', language: 'en' },
      { url: 'javascript:alert(1)', language: 'en' },
      { url: 'data:text/plain,hi', language: 'en' },
      { url: undefined as unknown as string, language: 'en' },
    ]);

    expect(out).toEqual([
      { id: 'embedded-0', url: 'https://subs.example.com/1.srt', lang: 'en' },
      { id: 'embedded-1', url: 'http://subs.example.com/2.vtt', lang: 'es' },
      { id: 'embedded-2', url: 'https://subs.example.com/3.srt', lang: 'fr' },
      { id: 'embedded-3', url: 'https://subs.example.com/4.srt', lang: 'eng' },
    ]);

    const many = Array.from({ length: 50 }, (_, i) => ({
      url: `https://subs.example.com/${i}.srt`,
      language: 'en',
    }));
    expect(normalizeSubtitles(many)).toHaveLength(40);
  });
});

describe('fetchOpenSubtitles', () => {
  it('returns [] immediately when openSubtitlesApiKey is absent', async () => {
    const http = { getJson: vi.fn(), request: vi.fn() };
    const result = await fetchOpenSubtitles(
      makeRequest(),
      { imdbId: 'tt0133093' },
      http as unknown as SafeHttpClient,
      makeAppConfig({ openSubtitlesApiKey: undefined }),
    );
    expect(result).toEqual([]);
    expect(http.getJson).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it('performs two-step /subtitles -> /download, caps at 3 downloads, and dedupes file_id', async () => {
    const getJson = vi.fn(async (_url: string, _init?: { headers?: Record<string, string> }) => ({
      data: [
        { id: 's1', attributes: { language: 'English', files: [{ file_id: 101 }] } },
        { id: 's1-dup', attributes: { language: 'en', files: [{ file_id: 101 }] } },
        { id: 's2', attributes: { language: 'spa', files: [{ file_id: 202 }] } },
        { id: 's3', attributes: { language: 'invalid', files: [{ file_id: 303 }] } },
        { id: 's4', attributes: { language: 'en', files: [{ file_id: 404 }] } },
      ],
    }));
    const request = vi.fn(async (_url: string, init?: { body?: string }) => {
      const { file_id } = JSON.parse(init?.body ?? '{}') as { file_id: number };
      return jsonHttpResponse({ link: `https://dl.opensubtitles.com/file/${file_id}.srt` });
    });

    const result = await fetchOpenSubtitles(
      makeRequest({ type: 'series', id: 'tt0944947:1:2', imdbId: 'tt0944947', season: 1, episode: 2 }),
      { tmdbId: '1399', imdbId: 'tt0944947', season: 1, episode: 2 },
      { getJson, request } as unknown as SafeHttpClient,
      makeAppConfig({ openSubtitlesApiKey: 'test-api-key' }),
    );

    expect(getJson).toHaveBeenCalledTimes(1);
    const searchUrl = String(getJson.mock.calls[0]![0]);
    expect(searchUrl).toContain('https://api.opensubtitles.com/api/v1/subtitles?');
    expect(searchUrl).toContain('tmdb_id=1399');
    expect(searchUrl).toContain('season_number=1');
    expect(searchUrl).toContain('episode_number=2');
    expect(getJson.mock.calls[0]![1]?.headers?.['Api-Key']).toBe('test-api-key');

    expect(request).toHaveBeenCalledTimes(3);
    expect(result).toEqual([
      { id: 'opensubtitles-s1', url: 'https://dl.opensubtitles.com/file/101.srt', lang: 'en' },
      { id: 'opensubtitles-s2', url: 'https://dl.opensubtitles.com/file/202.srt', lang: 'es' },
      { id: 'opensubtitles-s3', url: 'https://dl.opensubtitles.com/file/303.srt', lang: 'eng' },
    ]);
  });

  it('uses imdb_id fallback without tt prefix and stops cleanly on 429', async () => {
    const getJson = vi.fn(async (_url: string) => ({
      data: [
        { id: 'a', attributes: { language: 'en', files: [{ file_id: 1 }] } },
        { id: 'b', attributes: { language: 'en', files: [{ file_id: 2 }] } },
        { id: 'c', attributes: { language: 'en', files: [{ file_id: 3 }] } },
      ],
    }));
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonHttpResponse({ link: 'https://dl.opensubtitles.com/1.srt' }))
      .mockResolvedValueOnce(jsonHttpResponse({ error: 'rate limit' }, 429))
      .mockResolvedValueOnce(jsonHttpResponse({ link: 'https://dl.opensubtitles.com/3.srt' }));

    const result = await fetchOpenSubtitles(
      makeRequest({ imdbId: 'tt0133093' }),
      { imdbId: 'tt0133093' },
      { getJson, request } as unknown as SafeHttpClient,
      makeAppConfig({ openSubtitlesApiKey: 'test-api-key' }),
    );

    expect(String(getJson.mock.calls[0]![0])).toContain('imdb_id=0133093');
    expect(request).toHaveBeenCalledTimes(2);
    expect(result).toEqual([
      { id: 'opensubtitles-a', url: 'https://dl.opensubtitles.com/1.srt', lang: 'en' },
    ]);
  });

  it('returns [] on search error and skips non-https or non-ok individual downloads', async () => {
    const failingHttp = {
      getJson: vi.fn(async () => {
        throw new Error('network down');
      }),
      request: vi.fn(),
    };
    const errResult = await fetchOpenSubtitles(
      makeRequest(),
      { imdbId: 'tt0133093' },
      failingHttp as unknown as SafeHttpClient,
      makeAppConfig({ openSubtitlesApiKey: 'test-api-key' }),
    );
    expect(errResult).toEqual([]);

    const partialHttp = {
      getJson: vi.fn(async () => ({
        data: [
          { id: 'ok', attributes: { language: 'en', files: [{ file_id: 1 }] } },
          { id: 'bad-scheme', attributes: { language: 'en', files: [{ file_id: 2 }] } },
          { id: 'bad-status', attributes: { language: 'en', files: [{ file_id: 3 }] } },
        ],
      })),
      request: vi
        .fn()
        .mockResolvedValueOnce(jsonHttpResponse({ link: 'https://dl.opensubtitles.com/1.srt' }))
        .mockResolvedValueOnce(jsonHttpResponse({ link: 'http://insecure.example.com/2.srt' }))
        .mockResolvedValueOnce(jsonHttpResponse({ error: 'gone' }, 404)),
    };
    const partialResult = await fetchOpenSubtitles(
      makeRequest(),
      { imdbId: 'tt0133093' },
      partialHttp as unknown as SafeHttpClient,
      makeAppConfig({ openSubtitlesApiKey: 'test-api-key' }),
    );
    expect(partialResult).toEqual([
      { id: 'opensubtitles-ok', url: 'https://dl.opensubtitles.com/1.srt', lang: 'en' },
    ]);
  });
});

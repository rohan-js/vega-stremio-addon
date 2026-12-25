import { describe, expect, it, vi } from 'vitest';
import movieFixture from '../fixtures/core/cinemeta-movie.json' with { type: 'json' };
import seriesFixture from '../fixtures/core/cinemeta-series.json' with { type: 'json' };
import { HttpError, type SafeHttpClient } from '../../src/core/http.js';
import { MetadataService, requestFromParsed } from '../../src/core/metadata.js';

function mockHttp(getJson: SafeHttpClient['getJson']): SafeHttpClient {
  return { getJson } as unknown as SafeHttpClient;
}

describe('MetadataService', () => {
  it('resolves and caches movie metadata from Cinemeta', async () => {
    const getJson = vi.fn().mockResolvedValue(movieFixture);
    const service = new MetadataService(60, 10);
    const controller = new AbortController();
    const req = requestFromParsed('tt0133093', 'movie')!;

    const first = await service.resolve(req, mockHttp(getJson), controller.signal);
    const second = await service.resolve(req, mockHttp(getJson), controller.signal);

    expect(getJson).toHaveBeenCalledTimes(1);
    expect(getJson).toHaveBeenCalledWith(
      'https://v3-cinemeta.strem.io/meta/movie/tt0133093.json',
      { signal: controller.signal, timeoutMs: 10_000, maxBytes: 5 * 1024 * 1024 },
    );
    expect(first).toEqual(second);
    expect(first.title).toBe('The Matrix');
    expect(first.year).toBe(1999);
    expect(first.tmdbId).toBe('603');

    service.clear();
    await service.resolve(req, mockHttp(getJson), controller.signal);
    expect(getJson).toHaveBeenCalledTimes(2);
  });

  it('resolves series metadata including episode title', async () => {
    const getJson = vi.fn().mockResolvedValue(seriesFixture);
    const service = new MetadataService(60, 10);
    const req = requestFromParsed('tt0903747:2:1', 'series')!;

    const meta = await service.resolve(req, mockHttp(getJson));
    expect(getJson).toHaveBeenCalledWith(
      'https://v3-cinemeta.strem.io/meta/series/tt0903747.json',
      { signal: undefined, timeoutMs: 10_000, maxBytes: 5 * 1024 * 1024 },
    );
    expect(meta.title).toBe('Breaking Bad');
    expect(meta.season).toBe(2);
    expect(meta.episode).toBe(1);
    expect(meta.episodeTitle).toBe('Seven Thirty-Seven');
  });

  it('keeps distinct season/episode fields when resolving multiple episodes of a cached series', async () => {
    const getJson = vi.fn().mockResolvedValue(seriesFixture);
    const service = new MetadataService(60, 10);

    const ep1 = await service.resolve(requestFromParsed('tt0903747:1:1', 'series')!, mockHttp(getJson));
    const ep2 = await service.resolve(requestFromParsed('tt0903747:1:2', 'series')!, mockHttp(getJson));

    expect(ep1.episodeTitle).toBe('Pilot');
    expect(ep2.season).toBe(1);
    expect(ep2.episode).toBe(2);
    expect(ep2.episodeTitle).toBe("Cat's in the Bag...");
  });

  it('formats HttpError failures and rethrows non-HttpError errors', async () => {
    const service = new MetadataService(60, 10);
    const req = requestFromParsed('tt0133093', 'movie')!;

    await expect(
      service.resolve(req, mockHttp(vi.fn().mockRejectedValue(new HttpError('not found', { status: 404 })))),
    ).rejects.toThrow('Metadata lookup failed (404)');

    await expect(
      service.resolve(req, mockHttp(vi.fn().mockRejectedValue(new HttpError('blocked', { code: 'EGRESS_BLOCKED' })))),
    ).rejects.toThrow('Metadata lookup failed (EGRESS_BLOCKED)');

    await expect(
      service.resolve(req, mockHttp(vi.fn().mockRejectedValue(new HttpError('down')))),
    ).rejects.toThrow('Metadata lookup failed (network)');

    const rawError = new TypeError('unexpected failure');
    await expect(service.resolve(req, mockHttp(vi.fn().mockRejectedValue(rawError)))).rejects.toBe(rawError);
  });

  it('throws when Cinemeta payload is missing or lacks a meta object', async () => {
    const service = new MetadataService(60, 10);
    const req = requestFromParsed('tt0133093', 'movie')!;

    await expect(service.resolve(req, mockHttp(vi.fn().mockResolvedValue(null)))).rejects.toThrow(
      'Title metadata was not found',
    );
    await expect(service.resolve(req, mockHttp(vi.fn().mockResolvedValue({})))).rejects.toThrow(
      'Title metadata was not found',
    );
    await expect(service.resolve(req, mockHttp(vi.fn().mockResolvedValue({ meta: 'invalid' })))).rejects.toThrow(
      'Title metadata was not found',
    );
  });

  it('resolveSafe returns null on errors, empty title, or NSFW metadata and returns SFW metadata otherwise', async () => {
    const service = new MetadataService(60, 10);
    const req = requestFromParsed('tt0133093', 'movie')!;

    expect(await service.resolveSafe(req, mockHttp(vi.fn().mockResolvedValue(movieFixture)))).toMatchObject({
      title: 'The Matrix',
    });

    service.clear();
    expect(await service.resolveSafe(req, mockHttp(vi.fn().mockRejectedValue(new Error('boom'))))).toBeNull();
    expect(await service.resolveSafe(req, mockHttp(vi.fn().mockResolvedValue({ meta: { name: '  ', genres: [] } })))).toBeNull();
    expect(
      await service.resolveSafe(req, mockHttp(vi.fn().mockResolvedValue({ meta: { name: 'Explicit Movie', genres: ['Adult'] } }))),
    ).toBeNull();
  });

  it('requestFromParsed delegates to parseStremioId', () => {
    expect(requestFromParsed('tt0133093', 'movie')).toEqual({
      type: 'movie',
      id: 'tt0133093',
      imdbId: 'tt0133093',
      season: undefined,
      episode: undefined,
    });
    expect(requestFromParsed('invalid', 'movie')).toBeNull();
  });
});

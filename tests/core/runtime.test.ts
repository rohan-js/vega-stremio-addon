import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SafeHttpClient } from '../../src/core/http.js';
import type { MetadataService } from '../../src/core/metadata.js';
import { ProviderRuntime } from '../../src/core/runtime.js';
import type { ProviderContext, ProviderDescriptor } from '../../src/types.js';
import {
  deferred,
  makeAppConfig,
  makeInstallConfig,
  makeMetadata,
  makeProvider,
  makeRequest,
  makeStream,
} from '../fixtures/core/helpers.js';

function makeMockHttp(followImpl?: SafeHttpClient['follow'], closeImpl?: () => Promise<void>) {
  return {
    follow: vi.fn(
      followImpl ??
        (async (url: string | URL) => ({
          url: new URL(String(url)),
          response: new Response('#EXTM3U\n#EXTINF:10,\nseg0.ts\n', {
            status: 200,
            headers: { 'content-type': 'application/vnd.apple.mpegurl' },
          }),
        })),
    ),
    close: vi.fn(closeImpl ?? (async () => {})),
  };
}

function makeMockMetadata(impl?: MetadataService['resolve']) {
  return {
    resolve: vi.fn(impl ?? (async () => makeMetadata())),
    clear: vi.fn(),
  } as unknown as MetadataService;
}

const runtimes: ProviderRuntime[] = [];
function track(runtime: ProviderRuntime): ProviderRuntime {
  runtimes.push(runtime);
  return runtime;
}

afterEach(async () => {
  vi.useRealTimers();
  while (runtimes.length > 0) {
    await runtimes.pop()!.close();
  }
});

describe('ProviderRuntime eligibility and availability', () => {
  it('enforces SFW gate, privateOnly, injected env, defaultEnabledIds, and requireHealthForDefault', () => {
    const pOk = makeProvider('ok');
    const pUnreviewed = makeProvider('unreviewed', undefined, {
      sfw: {
        reviewed: false,
        approved: true,
        reviewedAt: '2026-01-01T00:00:00.000Z',
        notes: 'fixture',
      } as unknown as ProviderDescriptor['sfw'],
    });
    const pDisapproved = makeProvider('disapproved', undefined, {
      sfw: {
        reviewed: true,
        approved: false,
        reviewedAt: '2026-01-01T00:00:00.000Z',
        notes: 'fixture',
      },
    });
    const pPrivate = makeProvider('private', undefined, { privateOnly: true });
    const pEnv = makeProvider('needs-env', undefined, { requiresEnv: ['MY_TOKEN'] });
    const pExcluded = makeProvider('excluded');

    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [pOk, pUnreviewed, pDisapproved, pPrivate, pEnv, pExcluded],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
        defaultEnabledIds: new Set(['ok', 'unreviewed', 'disapproved', 'private', 'needs-env']),
        env: {},
      }),
    );

    expect([...runtime.availableProviderIds()]).toEqual(['ok']);

    const withEnv = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [pOk, pEnv],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
        env: { MY_TOKEN: 'present' },
      }),
    );
    expect([...withEnv.availableProviderIds()].sort()).toEqual(['needs-env', 'ok']);

    const healthGated = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [pOk, pEnv],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
        env: { MY_TOKEN: 'present' },
        requireHealthForDefault: true,
      }),
    );
    expect(healthGated.availableProviderIds().size).toBe(0);
    healthGated.health.recordSuccess('ok', 50);
    expect([...healthGated.availableProviderIds()]).toEqual(['ok']);
    const summary = healthGated.providerSummaries().find(s => s.id === 'needs-env')!;
    expect(summary.admission.eligible).toBe(true);
    expect(summary.admission.healthRequired).toBe(true);
    expect(summary.available).toBe(false);
  });
});

describe('ProviderRuntime.resolveMedia', () => {
  it('sorts providers health-first and respects fast/balanced/deep mode slices', async () => {
    const called: string[] = [];
    const providers = Array.from({ length: 45 }, (_, i) => {
      const id = `p${String(i).padStart(2, '0')}`;
      return makeProvider(id, async () => {
        called.push(id);
        return [makeStream({ url: `https://cdn.example.com/${id}/1080p.mp4` })];
      });
    });

    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig({ maxConcurrentProviders: 1, maxResults: 100 }),
        providers,
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );

    // Give p44 highest health score and p43 second highest.
    runtime.health.get('p44')!.score = 99;
    runtime.health.get('p43')!.score = 95;
    runtime.health.get('p00')!.score = 10;

    const fast = await runtime.resolveMedia(makeRequest(), makeInstallConfig({ mode: 'fast', maxResults: 100 }));
    expect(fast.queriedProviderIds).toHaveLength(12); // max(12, 1*2)
    expect(fast.queriedProviderIds.slice(0, 2)).toEqual(['p44', 'p43']);
    expect(fast.queriedProviderIds).not.toContain('p00');

    const balanced = await runtime.resolveMedia(makeRequest(), makeInstallConfig({ mode: 'balanced', maxResults: 100 }));
    expect(balanced.queriedProviderIds).toHaveLength(40); // max(40, 1*4)

    const deep = await runtime.resolveMedia(makeRequest(), makeInstallConfig({ mode: 'deep', maxResults: 100 }));
    expect(deep.queriedProviderIds).toHaveLength(45);
    expect(deep.queriedProviderIds.at(-1)).toBe('p00');
  });

  it('fails closed on NSFW metadata and returns empty on metadata error', async () => {
    const spy = vi.fn(async () => [makeStream()]);
    const nsfwRuntime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [makeProvider('alpha', spy)],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(async () => makeMetadata({ genres: ['Adult'] })),
      }),
    );

    const blocked = await nsfwRuntime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(blocked.sfwBlocked).toBe(true);
    expect(blocked.streams).toEqual([]);
    expect(blocked.queriedProviderIds).toEqual([]);
    expect(spy).not.toHaveBeenCalled();

    const errRuntime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [makeProvider('alpha', spy)],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(async () => {
          throw new Error('cinemeta down');
        }),
      }),
    );
    const failed = await errRuntime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(failed.sfwBlocked).toBe(false);
    expect(failed.metadata).toBeNull();
    expect(failed.streams).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('caches provider results and deduplicates identical canonical URLs across providers', async () => {
    const sharedUrl = 'https://cdn.example.com/shared/movie.mp4?utm_source=abc';
    const resolveA = vi.fn(async () => [makeStream({ url: sharedUrl })]);
    const resolveB = vi.fn(async () => [makeStream({ url: 'https://cdn.example.com/shared/movie.mp4' })]);

    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [makeProvider('alpha', resolveA), makeProvider('beta', resolveB)],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );

    const first = await runtime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(first.streams).toHaveLength(1);
    expect(resolveA).toHaveBeenCalledTimes(1);
    expect(resolveB).toHaveBeenCalledTimes(1);

    const second = await runtime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(second.streams).toHaveLength(1);
    // Served from stream cache without calling providers again.
    expect(resolveA).toHaveBeenCalledTimes(1);
    expect(resolveB).toHaveBeenCalledTimes(1);

    runtime.clearCaches();
    await runtime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(resolveA).toHaveBeenCalledTimes(2);
  });

  it('stops querying when aborted and records timeout failures', async () => {
    const controller = new AbortController();
    const secondResolve = vi.fn(async () => [makeStream()]);
    const gate = deferred<void>();

    const abortRuntime = track(
      new ProviderRuntime({
        config: makeAppConfig({ maxConcurrentProviders: 1, providerStageTimeoutMs: 5000, requestDeadlineMs: 5000 }),
        providers: [
          makeProvider('alpha', async ({ signal }) => {
            controller.abort(new Error('client gone'));
            gate.resolve();
            await new Promise<void>((_, reject) => {
              signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
            });
            return [];
          }),
          makeProvider('beta', secondResolve),
        ],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );

    const outcome = await abortRuntime.resolveMedia(makeRequest(), makeInstallConfig(), controller.signal);
    await gate.promise;
    expect(outcome.failedProviderIds).toContain('alpha');
    expect(secondResolve).not.toHaveBeenCalled();

    const timeoutRuntime = track(
      new ProviderRuntime({
        config: makeAppConfig({ providerStageTimeoutMs: 60, requestDeadlineMs: 1500 }),
        providers: [
          makeProvider('slow', () => new Promise(() => {})),
        ],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );
    const timedOut = await timeoutRuntime.resolveMedia(makeRequest(), makeInstallConfig());
    expect(timedOut.failedProviderIds).toEqual(['slow']);
    expect(timeoutRuntime.health.get('slow')?.state).toBe('degraded');
  });
});

describe('ProviderRuntime.probeStream', () => {
  it('accepts 200/206 HLS #EXTM3U and rejects invalid HLS, HTML, empty, and 404 responses', async () => {
    const follow = vi.fn<SafeHttpClient['follow']>();
    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [],
        http: makeMockHttp(follow) as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/master.m3u8'),
      response: new Response('#EXTM3U\n#EXT-X-VERSION:3\n', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/master.m3u8')).toBe(true);

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/master.m3u8'),
      response: new Response('#EXTM3U\n#EXTINF:6,\nchunk.ts\n', {
        status: 206,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/master.m3u8')).toBe(true);

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/bad.m3u8'),
      response: new Response('not a playlist', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/bad.m3u8')).toBe(false);

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/video.mp4'),
      response: new Response('<html>blocked</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/video.mp4')).toBe(false);

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/empty.mp4'),
      response: new Response('', {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/empty.mp4')).toBe(false);

    follow.mockResolvedValueOnce({
      url: new URL('https://cdn.example.com/missing.mp4'),
      response: new Response('not found', { status: 404 }),
    });
    expect(await runtime.probeStream('https://cdn.example.com/missing.mp4')).toBe(false);
  });
});

describe('ProviderRuntime health checks and close()', () => {
  it('bounds concurrency to 4 in runHealthChecks and preserves disabled state on failure', async () => {
    let active = 0;
    let peak = 0;
    const providers = Array.from({ length: 8 }, (_, i) => {
      const id = `p${i}`;
      return makeProvider(id, async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 15));
        active -= 1;
        if (id === 'p0') return [];
        return [makeStream({ url: `https://cdn.example.com/${id}/master.m3u8` })];
      });
    });

    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers,
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: makeMockMetadata(),
      }),
    );

    // Put p0 in disabled state before health checks run.
    runtime.health.recordFailure('p0', new Error('1'));
    runtime.health.recordFailure('p0', new Error('2'));
    runtime.health.recordFailure('p0', new Error('3'));
    expect(runtime.health.get('p0')?.state).toBe('disabled');

    const results = await runtime.runHealthChecks();
    expect(results).toHaveLength(8);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(runtime.health.get('p0')?.state).toBe('disabled');
    expect(runtime.health.get('p1')?.state).toBe('healthy');
  });

  it('resolves metadata including tmdbId in checkProvider when probe has imdbId and falls back on error', async () => {
    const resolveSpy = vi.fn(async (_ctx: ProviderContext) => [makeStream({ url: 'https://cdn.example.com/tmdb/master.m3u8' })]);
    const provider = makeProvider('tmdb-provider', resolveSpy, {
      probeTitles: [{ title: 'Inception', year: 2010, imdbId: 'tt1375666', type: 'movie' }],
    });
    const metadata = makeMockMetadata(async () =>
      makeMetadata({ imdbId: 'tt1375666', tmdbId: '27205', title: 'Inception', year: 2010 }),
    );
    const runtime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [provider],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata,
      }),
    );

    const record = await runtime.checkProvider('tmdb-provider');
    expect(record?.state).toBe('healthy');
    expect(metadata.resolve).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    const callArg = resolveSpy.mock.calls[0]![0];
    expect(callArg.request.tmdbId).toBe('27205');
    expect(callArg.metadata.tmdbId).toBe('27205');

    const fallbackSpy = vi.fn(async (_ctx: ProviderContext) => [makeStream({ url: 'https://cdn.example.com/fallback/master.m3u8' })]);
    const fallbackProvider = makeProvider('fallback-provider', fallbackSpy, {
      probeTitles: [{ title: 'Inception', year: 2010, imdbId: 'tt1375666', type: 'movie' }],
    });
    const failingMetadata = makeMockMetadata(async () => {
      throw new Error('cinemeta unavailable');
    });
    const fallbackRuntime = track(
      new ProviderRuntime({
        config: makeAppConfig(),
        providers: [fallbackProvider],
        http: makeMockHttp() as unknown as SafeHttpClient,
        metadata: failingMetadata,
      }),
    );

    const fallbackRecord = await fallbackRuntime.checkProvider('fallback-provider');
    expect(fallbackRecord?.state).toBe('healthy');
    expect(failingMetadata.resolve).toHaveBeenCalledTimes(1);
    expect(fallbackSpy).toHaveBeenCalledTimes(1);
    const fallbackArg = fallbackSpy.mock.calls[0]![0];
    expect(fallbackArg.request.title).toBe('Inception');
    expect(fallbackArg.request.tmdbId).toBeUndefined();
    expect(fallbackArg.metadata.imdbId).toBe('tt1375666');
  });

  it('close() stops timers and closes http client safely without errors', async () => {
    const mockHttp = makeMockHttp();
    const runtime = new ProviderRuntime({
      config: makeAppConfig(),
      providers: [makeProvider('alpha')],
      http: mockHttp as unknown as SafeHttpClient,
      metadata: makeMockMetadata(),
    });

    await runtime.close();
    expect(mockHttp.close).toHaveBeenCalledTimes(1);

    // Safe to call when close() is omitted on custom http stub.
    const runtimeNoClose = new ProviderRuntime({
      config: makeAppConfig(),
      providers: [],
      http: { follow: vi.fn() } as unknown as SafeHttpClient,
      metadata: makeMockMetadata(),
    });
    await expect(runtimeNoClose.close()).resolves.toBeUndefined();
  });
});

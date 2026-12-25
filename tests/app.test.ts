import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { ProviderRuntime } from '../src/core/runtime.js';
import { AsyncTtlCache } from '../src/core/cache.js';
import { openMediaToken } from '../src/core/tokens.js';
import type { MediaMetadata, MediaRequest, Provider } from '../src/types.js';

const secret = 'test-secret-that-is-long-enough-for-signing-123456';
const config = loadConfig({ NODE_ENV: 'test', APP_SECRET: secret, PUBLIC_URL: 'https://addon.example.test', ENABLE_ACTIVE_HEALTH: 'false', HEALTH_REGION: 'test' });

function makeProvider(id = 'native.demo'): Provider {
  return {
    descriptor: {
      id, name: 'Demo Source', description: 'Synthetic provider used only by tests', ecosystems: ['native'], languages: ['en'], regions: ['global'], capabilities: ['movie', 'series'], mediaTypes: ['movie', 'series'],
      provenance: { repository: 'local/test', license: 'GPL-3.0-or-later', adapter: 'native' },
      sfw: { reviewed: true, approved: true, reviewedAt: '2026-12-25', notes: 'test only' },
    },
    async resolve(ctx: { metadata: MediaMetadata; request: MediaRequest }) {
      if (ctx.metadata.title === 'SFW Movie') {
        return [
          { url: 'https://cdn.example.test/movie-1080.m3u8', server: 'Primary', quality: '1080p', transport: 'hls', headers: { Referer: 'https://provider.example.test/', Cookie: 'session=super-secret-cookie' }, subtitles: [{ language: 'en', url: 'https://cdn.example.test/en.vtt' }] },
          { url: 'https://cdn.example.test/movie-720.mp4', server: 'Backup', quality: '720p', transport: 'mp4' },
          { url: 'https://cdn.example.test/movie-720.mp4', server: 'Duplicate', quality: '720p' },
          { url: 'javascript:alert(1)', server: 'Bad' },
          { url: 'https://pornhub.com/private/stream', server: 'Bad' },
        ];
      }
      return [];
    },
  };
}

function makeMetadata(overrides: Partial<MediaMetadata> = {}) {
  return {
    async resolve(request: MediaRequest): Promise<MediaMetadata> {
      return { imdbId: request.imdbId, title: 'SFW Movie', year: 2024, type: request.type, genres: ['Action'], tags: [], tmdbId: '123', ...overrides };
    },
    clear() {},
  };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function createApp(providers: Provider[] = [makeProvider()], metadata: any = makeMetadata()) {
  const runtime = new ProviderRuntime({ config, providers, metadata, health: new (await import('../src/core/health.js')).HealthRegistry('test') });
  const app = await buildApp({ runtime, config });
  apps.push(app);
  return { app, runtime };
}

async function configToken(app: FastifyInstance, body: Record<string, unknown> = {}) {
  const res = await app.inject({ method: 'POST', url: '/api/config', payload: body });
  expect(res.statusCode).toBe(200);
  return res.json() as { token: string; manifestUrl: string; webUrl: string; stremioUrl: string };
}

describe('Stremio protocol and install links', () => {
  it('publishes a valid manifest and readiness state', async () => {
    const { app } = await createApp();
    const manifest = (await app.inject({ url: '/manifest.json' })).json();
    expect(manifest.id).toBe('org.vega.stremio.addon');
    expect(manifest.version).toBe('2.0.0');
    expect(manifest.resources).toEqual(['stream', 'subtitles']);
    expect(manifest.types).toEqual(['movie', 'series']);
    expect(manifest.behaviorHints.configurable).toBe(true);
    expect(manifest.logo).toMatch(/^https:\/\/addon\.example\.test\/assets\//);
    const ready = await app.inject({ url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ status: 'ready', providers: 1 });
  });

  it('creates signed per-install configuration URL and validates it', async () => {
    const { app } = await createApp();
    const created = await configToken(app, { providers: ['native.demo'], mode: 'deep', maxResults: 5, qualities: ['1080p', '720p'], preferLanguages: ['en'], subtitles: true, proxy: true, sort: 'quality' });
    expect(created.manifestUrl).toBe(`https://addon.example.test/${created.token}/manifest.json`);
    expect(created.stremioUrl).toMatch(/^stremio:\/\//);
    expect(created.webUrl).toContain(encodeURIComponent(created.manifestUrl));
    const configured = await app.inject({ url: `/${created.token}/manifest.json` });
    expect(configured.statusCode).toBe(200);
    const tampered = `${created.token.slice(0, -1)}${created.token.endsWith('A') ? 'B' : 'A'}`;
    expect((await app.inject({ url: `/${tampered}/manifest.json` })).statusCode).toBe(403);
    // A different app secret must reject the token.
    const runtime2 = new ProviderRuntime({ config: { ...config, appSecret: secret + '-other' }, providers: [makeProvider()], metadata: makeMetadata() as any });
    const app2 = await buildApp({ runtime: runtime2, config: { ...config, appSecret: secret + '-other' } });
    apps.push(app2);
    expect((await app2.inject({ url: `/${created.token}/manifest.json` })).statusCode).toBe(403);
  });

  it('rejects invalid or unauthorized provider selections', async () => {
    const { app } = await createApp();
    const res = await app.inject({ method: 'POST', url: '/api/config', payload: { providers: ['pornhub'] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_configuration');
    const malformed = await app.inject({ method: 'POST', url: '/api/config', payload: { mode: 'ultra' } });
    expect(malformed.statusCode).toBe(400);
  });

  it('returns normalized, deduplicated, SFW streams and hides header secrets behind an encrypted proxy token', async () => {
    const { app } = await createApp();
    const { token } = await configToken(app);
    const res = await app.inject({ url: `/${token}/stream/movie/tt1234567.json` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.streams).toHaveLength(2);
    const hls = body.streams[0];
    expect(hls.name).toBe('Vega | Demo Source');
    expect(hls.title).toContain('1080p');
    expect(hls.title).toContain('HLS');
    expect(hls.url).toMatch(/^https:\/\/addon\.example\.test\/proxy\/v1\/.+\/__base__$/);
    expect(hls.url).not.toContain('super-secret-cookie');
    expect(hls.url).not.toContain('cdn.example.test');
    expect(hls.behaviorHints.proxyHeaders).toBeUndefined();
    expect(hls.behaviorHints.bingeGroup).toContain('native.demo');
    expect(hls.subtitles).toEqual([{ id: 'native.demo-0', url: 'https://cdn.example.test/en.vtt', lang: 'en' }]);
    const sealed = hls.url.match(/\/proxy\/v1\/([^/]+)\//)[1];
    const decoded = openMediaToken(sealed, secret);
    expect(decoded.u).toBe('https://cdn.example.test/movie-1080.m3u8');
    expect(decoded.h.Cookie).toBe('session=super-secret-cookie');
    expect(JSON.stringify(body)).not.toContain('super-secret-cookie');
    expect(body.streams[1].url).toBe('https://cdn.example.test/movie-720.mp4');
    expect(body.streams).toHaveLength(2);
  });

  it('does not return any stream when metadata is NSFW or unknown', async () => {
    const { app } = await createApp([makeProvider()], makeMetadata({ title: 'Hentai XXX', genres: ['Hentai'] }));
    const { token } = await configToken(app);
    const res = await app.inject({ url: `/${token}/stream/movie/tt1234567.json` });
    expect(res.statusCode).toBe(200);
    expect(res.json().streams).toEqual([]);
  });

  it('fails closed for malformed IDs, unsupported types and invalid configs', async () => {
    const { app } = await createApp();
    const { token } = await configToken(app);
    expect((await app.inject({ url: `/${token}/stream/movie/not-an-id.json` })).json().streams).toEqual([]);
    expect((await app.inject({ url: `/${token}/stream/series/tt1234567.json` })).json().streams).toEqual([]);
    expect((await app.inject({ url: `/${token}/stream/tv/tt1234567.json` })).json().streams).toEqual([]);
    expect((await app.inject({ url: `/bad.token/manifest.json` })).statusCode).toBe(403);
  });

  it('serves embedded subtitles only when enabled', async () => {
    const { app } = await createApp();
    const { token } = await configToken(app);
    const res = await app.inject({ url: `/${token}/subtitles/movie/tt1234567.json` });
    expect(res.json().subtitles[0]).toMatchObject({ url: 'https://cdn.example.test/en.vtt', lang: 'en' });
    const off = await configToken(app, { subtitles: false });
    expect((await app.inject({ url: `/${off.token}/subtitles/movie/tt1234567.json` })).json().subtitles).toEqual([]);
  });

  it('exposes sanitized provider status without source secrets', async () => {
    const { app } = await createApp();
    const res = await app.inject({ url: '/api/providers' });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.providers[0]).toMatchObject({ id: 'native.demo', name: 'Demo Source', available: true });
    expect(json.stats).toMatchObject({ total: 1, available: 1 });
    expect(JSON.stringify(json)).not.toContain('Cookie');
    expect((await app.inject({ url: '/metrics' })).statusCode).toBe(404);
  });
});

describe('caches', () => {
  it('coalesces concurrent loads and expires entries', async () => {
    const cache = new AsyncTtlCache<number>(10);
    let calls = 0;
    const loader = async () => { calls += 1; await new Promise(r => setTimeout(r, 10)); return 42; };
    const [a, b] = await Promise.all([cache.getOrLoad('x', 60, loader), cache.getOrLoad('x', 60, loader)]);
    expect([a, b]).toEqual([42, 42]);
    expect(calls).toBe(1);
    cache.set('short', 1, 0.01);
    expect(cache.get('short')).toBe(1);
    await new Promise(r => setTimeout(r, 20));
    expect(cache.get('short')).toBeUndefined();
  });
});

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SafeHttpClient } from '../../src/core/http.js';
import { handleMediaProxy, rewriteHlsPlaylist } from '../../src/core/media-proxy.js';
import type { MetadataService } from '../../src/core/metadata.js';
import { ProviderRuntime } from '../../src/core/runtime.js';
import { sealMediaToken } from '../../src/core/tokens.js';
import { makeAppConfig, makeMetadata, TEST_SECRET } from '../fixtures/core/helpers.js';

const apps: FastifyInstance[] = [];
const runtimes: ProviderRuntime[] = [];

function createMockRuntime(overrides: Parameters<typeof makeAppConfig>[0] = {}) {
  const follow = vi.fn<SafeHttpClient['follow']>();
  const mockHttp = { follow, close: vi.fn(async () => {}) };
  const runtime = new ProviderRuntime({
    config: makeAppConfig({ publicUrl: 'https://proxy.example.com', ...overrides }),
    providers: [],
    http: mockHttp as unknown as SafeHttpClient,
    metadata: { resolve: vi.fn(async () => makeMetadata()), clear: vi.fn() } as unknown as MetadataService,
  });
  runtimes.push(runtime);
  return { runtime, follow };
}

async function createApp(runtime: ProviderRuntime): Promise<FastifyInstance> {
  const app = Fastify({ routerOptions: { maxParamLength: 6000 } });
  app.all<{ Params: { token: string; '*': string } }>('/proxy/v1/:token/*', (req, reply) =>
    handleMediaProxy(runtime, req, reply),
  );
  app.all<{ Params: { token: string } }>('/proxy/v1/:token', (req, reply) =>
    handleMediaProxy(runtime, { ...req, params: { token: req.params.token, '*': '' } } as any, reply),
  );
  await app.ready();
  apps.push(app);
  return app;
}

function decodeProxiedTarget(url: string): string {
  const prefix = 'https://proxy.example.com/proxy/v1/';
  const marker = '/__url__/';
  expect(url.startsWith(prefix)).toBe(true);
  const idx = url.indexOf(marker);
  expect(idx).toBeGreaterThan(-1);
  return Buffer.from(url.slice(idx + marker.length), 'base64url').toString('utf8');
}

afterEach(async () => {
  while (apps.length > 0) await apps.pop()!.close();
  while (runtimes.length > 0) await runtimes.pop()!.close();
});

describe('rewriteHlsPlaylist', () => {
  it('rewrites relative/absolute URIs and URI="..." attributes while leaving data:, skd:, and non-http(s) untouched', () => {
    const playlistUrl = new URL('https://origin.example.com/streams/master.m3u8');
    const playlist = [
      '#EXTM3U',
      '#EXT-X-VERSION:6',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/k.bin"',
      '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay.example.com/key"',
      '#EXT-X-KEY:METHOD=AES-128,URI="data:application/octet-stream;base64,AAAA"',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-MEDIA:TYPE=AUDIO,URI="ftp://bad.example.com/audio.m3u8"',
      '',
      'seg-001.ts',
      'https://cdn2.example.com/video/seg-002.ts?sig=abc',
      'data:text/plain,inline',
      'skd://ignored',
      'javascript:alert(1)',
    ].join('\n');

    const rewritten = rewriteHlsPlaylist(playlist, playlistUrl, 'https://proxy.example.com', 'tok123');
    const lines = rewritten.split('\n');

    const keyMatch = lines[2]!.match(/URI="([^"]+)"/);
    expect(decodeProxiedTarget(keyMatch![1]!)).toBe('https://keys.example.com/k.bin');
    expect(lines[3]).toBe('#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay.example.com/key"');
    expect(lines[4]).toBe('#EXT-X-KEY:METHOD=AES-128,URI="data:application/octet-stream;base64,AAAA"');

    const mapMatch = lines[5]!.match(/URI="([^"]+)"/);
    expect(decodeProxiedTarget(mapMatch![1]!)).toBe('https://origin.example.com/streams/init.mp4');
    expect(lines[6]).toBe('#EXT-X-MEDIA:TYPE=AUDIO,URI="ftp://bad.example.com/audio.m3u8"');

    expect(lines[7]).toBe('');
    expect(decodeProxiedTarget(lines[8]!)).toBe('https://origin.example.com/streams/seg-001.ts');
    expect(decodeProxiedTarget(lines[9]!)).toBe('https://cdn2.example.com/video/seg-002.ts?sig=abc');
    expect(lines[10]).toBe('data:text/plain,inline');
    expect(lines[11]).toBe('skd://ignored');
    expect(lines[12]).toBe('javascript:alert(1)');
  });
});

describe('handleMediaProxy', () => {
  it('returns 405 on POST, 404 when disabled, 403 on bad/expired token, and 400 on invalid target', async () => {
    const { runtime, follow } = createMockRuntime();
    const app = await createApp(runtime);
    const validToken = sealMediaToken({ url: 'https://origin.example.com/v.mp4', providerId: 'alpha' }, TEST_SECRET, 60);

    const postRes = await app.inject({ method: 'POST', url: `/proxy/v1/${validToken}/__base__` });
    expect(postRes.statusCode).toBe(405);
    expect(postRes.headers.allow).toBe('GET, HEAD');

    const badTokenRes = await app.inject({ method: 'GET', url: '/proxy/v1/not-a-valid-token/__base__' });
    expect(badTokenRes.statusCode).toBe(403);

    const expiredToken = sealMediaToken({ url: 'https://origin.example.com/v.mp4', providerId: 'alpha' }, TEST_SECRET, -10);
    const expiredRes = await app.inject({ method: 'GET', url: `/proxy/v1/${expiredToken}/__base__` });
    expect(expiredRes.statusCode).toBe(403);
    expect(expiredRes.json()).toMatchObject({ error: 'invalid_or_expired_stream', detail: 'Media token expired' });

    const ssrfTarget = Buffer.from('http://127.0.0.1/secret', 'utf8').toString('base64url');
    const badTargetRes = await app.inject({ method: 'GET', url: `/proxy/v1/${validToken}/__url__/${ssrfTarget}` });
    expect(badTargetRes.statusCode).toBe(400);
    expect(badTargetRes.json()).toEqual({ error: 'invalid_target' });
    expect(follow).not.toHaveBeenCalled();

    const { runtime: disabledRuntime } = createMockRuntime({ enableMediaProxy: false });
    const disabledApp = await createApp(disabledRuntime);
    const disabledRes = await disabledApp.inject({ method: 'GET', url: `/proxy/v1/${validToken}/__base__` });
    expect(disabledRes.statusCode).toBe(404);
    expect(disabledRes.json()).toEqual({ error: 'proxy_disabled' });
  });

  it('strips content-encoding and mismatched content-length, forwards Range, and strips headers cross-origin', async () => {
    const { runtime, follow } = createMockRuntime();
    const app = await createApp(runtime);
    const token = sealMediaToken(
      {
        url: 'https://origin.example.com/video.mp4',
        headers: { referer: 'https://origin.example.com/', 'x-custom': 'keep-same-origin' },
        providerId: 'alpha',
      },
      TEST_SECRET,
      60,
    );

    // Same-origin forwards payload headers and Range; strips content-encoding & content-length when gzip encoded.
    follow.mockResolvedValueOnce({
      url: new URL('https://origin.example.com/video.mp4'),
      response: new Response('decoded-body', {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-encoding': 'gzip',
          'content-length': '9999',
          'content-range': 'bytes 0-11/100',
          'accept-ranges': 'bytes',
        },
      }),
    });

    const sameOriginRes = await app.inject({
      method: 'GET',
      url: `/proxy/v1/${token}/__base__`,
      headers: { range: 'bytes=0-11' },
    });
    expect(sameOriginRes.statusCode).toBe(206);
    expect(sameOriginRes.body).toBe('decoded-body');
    expect(sameOriginRes.headers['content-encoding']).toBeUndefined();
    expect(sameOriginRes.headers['content-length']).toBeUndefined();
    expect(sameOriginRes.headers['content-range']).toBe('bytes 0-11/100');
    expect(follow.mock.calls[0]![1]?.headers).toEqual({
      referer: 'https://origin.example.com/',
      'x-custom': 'keep-same-origin',
      range: 'bytes=0-11',
    });

    // Cross-origin strips payload headers but still forwards valid Range.
    const crossTarget = Buffer.from('https://other-cdn.example.net/part.mp4', 'utf8').toString('base64url');
    follow.mockResolvedValueOnce({
      url: new URL('https://other-cdn.example.net/part.mp4'),
      response: new Response('bytes', {
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-length': '5' },
      }),
    });
    const crossRes = await app.inject({
      method: 'GET',
      url: `/proxy/v1/${token}/__url__/${crossTarget}`,
      headers: { range: 'bytes=0-4' },
    });
    expect(crossRes.statusCode).toBe(200);
    expect(crossRes.headers['content-length']).toBe('5');
    expect(follow.mock.calls[1]![1]?.headers).toEqual({ range: 'bytes=0-4' });
  });

  it('rewrites HLS on GET, handles HLS HEAD without parsing empty body, and rejects non-#EXTM3U HLS', async () => {
    const { runtime, follow } = createMockRuntime();
    const app = await createApp(runtime);
    const token = sealMediaToken({ url: 'https://origin.example.com/hls/master.m3u8', providerId: 'alpha' }, TEST_SECRET, 60);

    follow.mockResolvedValueOnce({
      url: new URL('https://origin.example.com/hls/master.m3u8'),
      response: new Response('#EXTM3U\nchunk0.ts\n', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    });
    const getRes = await app.inject({ method: 'GET', url: `/proxy/v1/${token}/__base__` });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.headers['content-type']).toBe('application/vnd.apple.mpegurl; charset=utf-8');
    const lines = getRes.body.split('\n');
    expect(lines[0]).toBe('#EXTM3U');
    expect(decodeProxiedTarget(lines[1]!)).toBe('https://origin.example.com/hls/chunk0.ts');

    follow.mockResolvedValueOnce({
      url: new URL('https://origin.example.com/hls/master.m3u8'),
      response: new Response(null, {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    });
    const headRes = await app.inject({ method: 'HEAD', url: `/proxy/v1/${token}/__base__` });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.headers['content-type']).toBe('application/vnd.apple.mpegurl; charset=utf-8');
    expect(headRes.body).toBe('');

    follow.mockResolvedValueOnce({
      url: new URL('https://origin.example.com/hls/master.m3u8'),
      response: new Response('<html>oops</html>', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    });
    const invalidRes = await app.inject({ method: 'GET', url: `/proxy/v1/${token}/__base__` });
    expect(invalidRes.statusCode).toBe(502);
    expect(invalidRes.json()).toEqual({ error: 'invalid_hls_playlist' });
  });
});

import { describe, expect, it } from 'vitest';
import { buildStremioStream, filterAndFormatStreams, inferTransportFromUrl, languageName } from '../../src/addon/formatter.js';
import { defaultInstallConfig } from '../../src/core/tokens.js';
import type { ResolvedStream } from '../../src/types.js';

const PROXY_BASE = 'https://addon.example.test';

function makeStream(overrides: Partial<ResolvedStream> = {}): ResolvedStream {
  return {
    id: 'native.demo:hls:1080p:https://cdn.example.test/video.m3u8',
    providerId: 'native.demo',
    providerName: 'Demo Source',
    url: 'https://cdn.example.test/video.m3u8',
    playbackUrl: 'https://cdn.example.test/video.m3u8',
    server: 'Primary Server',
    quality: '1080p',
    transport: 'hls',
    language: 'en',
    score: 50,
    proxied: false,
    ...overrides,
  };
}

describe('languageName', () => {
  it('maps known ISO codes case-insensitively and uppercases unknown codes', () => {
    expect(languageName('en')).toBe('English');
    expect(languageName('HI')).toBe('Hindi');
    expect(languageName('ja')).toBe('Japanese');
    expect(languageName('sw')).toBe('SW');
    expect(languageName(undefined)).toBeUndefined();
  });
});

describe('buildStremioStream', () => {
  it('formats a direct stream without headers cleanly', () => {
    const formatted = buildStremioStream(makeStream(), PROXY_BASE);
    expect(formatted).toEqual({
      name: 'Vega | Demo Source',
      title: 'Primary Server\n1080p · HLS · English',
      url: 'https://cdn.example.test/video.m3u8',
      behaviorHints: {
        bingeGroup: 'vega|native.demo|1080p|hls',
      },
    });
    expect(formatted.behaviorHints?.notWebReady).toBeUndefined();
    expect(formatted.behaviorHints?.proxyHeaders).toBeUndefined();
  });

  it('sets proxyHeaders and notWebReady on unproxied streams that carry headers', () => {
    const headers = { Referer: 'https://provider.example.test/', 'User-Agent': 'CustomUA/1.0' };
    const formatted = buildStremioStream(makeStream({ headers }), PROXY_BASE);
    expect(formatted.url).toBe('https://cdn.example.test/video.m3u8');
    expect(formatted.behaviorHints).toEqual({
      bingeGroup: 'vega|native.demo|1080p|hls',
      notWebReady: true,
      proxyHeaders: { request: headers },
    });
  });

  it('does not set proxyHeaders when unproxied stream has an empty headers object', () => {
    const formatted = buildStremioStream(makeStream({ headers: {} }), PROXY_BASE);
    expect(formatted.behaviorHints?.notWebReady).toBeUndefined();
    expect(formatted.behaviorHints?.proxyHeaders).toBeUndefined();
  });

  it('rewrites URL to proxy endpoint and never leaks raw headers when proxied', () => {
    const formatted = buildStremioStream(
      makeStream({
        proxied: true,
        playbackUrl: 'OPAQUE_SEALED_MEDIA_TOKEN_123456',
        headers: { Cookie: 'session=top-secret', Authorization: 'Bearer leak-me-not' },
      }),
      PROXY_BASE,
    );
    expect(formatted.url).toBe('https://addon.example.test/proxy/v1/OPAQUE_SEALED_MEDIA_TOKEN_123456/__base__');
    expect(formatted.title).toContain('Secure stream proxy');
    expect(formatted.behaviorHints).toEqual({
      bingeGroup: 'vega|native.demo|1080p|hls',
    });
    expect(JSON.stringify(formatted)).not.toContain('top-secret');
    expect(JSON.stringify(formatted)).not.toContain('leak-me-not');
    expect(JSON.stringify(formatted)).not.toContain('proxyHeaders');
  });

  it('sanitizes control characters and truncates provider name and detail text', () => {
    const formatted = buildStremioStream(
      makeStream({
        providerName: 'Provider\n\tWith\u0000LongName1234567890ABCDEF',
        server: undefined,
        filename: `Movie\r\nTitle\t${'x'.repeat(200)}`,
        quality: 'auto',
        transport: 'unknown',
        language: undefined,
      }),
      PROXY_BASE,
    );
    expect(formatted.name).toBe('Vega | Provider With LongName123456');
    expect(formatted.name.length).toBeLessThanOrEqual('Vega | '.length + 28);
    const [detailLine, badgeLine] = formatted.title.split('\n');
    expect(detailLine).not.toMatch(/[\r\t\u0000]/);
    expect(detailLine!.length).toBeLessThanOrEqual(120);
    expect(badgeLine).toBe('Auto · Direct');
  });

  it('filters, deduplicates, defaults language, and caps subtitles at 30', () => {
    const subs = [
      { language: 'en', url: 'https://subs.example.test/en.vtt' },
      { language: 'en', url: 'https://subs.example.test/en.vtt' }, // duplicate
      { language: '', url: 'https://subs.example.test/default.srt' },
      { language: 'fr', url: 'javascript:alert(1)' }, // invalid scheme
      { language: 'de', url: 'ftp://subs.example.test/de.srt' }, // invalid scheme
      ...Array.from({ length: 35 }, (_, i) => ({ language: 'es', url: `https://subs.example.test/es-${i}.vtt` })),
    ];
    const formatted = buildStremioStream(makeStream({ subtitles: subs }), PROXY_BASE);
    expect(formatted.subtitles).toHaveLength(30);
    expect(formatted.subtitles![0]).toEqual({ id: 'native.demo-0', url: 'https://subs.example.test/en.vtt', lang: 'en' });
    expect(formatted.subtitles![1]).toEqual({ id: 'native.demo-1', url: 'https://subs.example.test/default.srt', lang: 'eng' });
    expect(formatted.subtitles![2]).toEqual({ id: 'native.demo-2', url: 'https://subs.example.test/es-0.vtt', lang: 'es' });
  });

  it('omits subtitles property when no valid http(s) subtitles remain', () => {
    const formatted = buildStremioStream(
      makeStream({ subtitles: [{ language: 'en', url: 'data:text/vtt,WEBVTT' }] }),
      PROXY_BASE,
    );
    expect(formatted.subtitles).toBeUndefined();
  });
});

describe('filterAndFormatStreams and inferTransportFromUrl', () => {
  it('filters by requested qualities (always keeping auto), caps by maxResults, applies transform, and falls back to publicUrl', () => {
    const streams = [
      makeStream({ id: '1', quality: '2160p' }),
      makeStream({ id: '2', quality: '1080p' }),
      makeStream({ id: '3', quality: 'auto' }),
      makeStream({ id: '4', quality: '720p' }),
      makeStream({ id: '5', quality: '1080p' }),
    ];
    const config = { ...defaultInstallConfig(), qualities: ['1080p' as const, '720p' as const], maxResults: 2 };
    const result = filterAndFormatStreams(
      streams,
      config,
      'https://public.example.test',
      '',
      s => ({ ...s, proxied: true, playbackUrl: `TOK_${s.id}` }),
    );
    expect(result).toHaveLength(2);
    expect(result[0]!.url).toBe('https://public.example.test/proxy/v1/TOK_2/__base__');
    expect(result[1]!.url).toBe('https://public.example.test/proxy/v1/TOK_3/__base__');
  });

  it('infers transport from URL path', () => {
    expect(inferTransportFromUrl('https://cdn.example.test/master.m3u8')).toBe('hls');
    expect(inferTransportFromUrl('https://cdn.example.test/movie.mp4')).toBe('mp4');
    expect(inferTransportFromUrl('https://cdn.example.test/manifest.mpd')).toBe('dash');
    expect(inferTransportFromUrl('https://cdn.example.test/stream')).toBe('unknown');
  });
});

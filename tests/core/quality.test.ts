import { describe, expect, it } from 'vitest';
import {
  canonicalStreamKey,
  cleanStreamUrl,
  dedupeStreams,
  detectQuality,
  detectTransport,
  normalizeProviderStreams,
  normalizeQuality,
  rankScore,
  sortStreams,
} from '../../src/core/quality.js';
import type { ResolvedStream } from '../../src/types.js';

describe('normalizeQuality and detectQuality', () => {
  it('maps explicit labels and embedded resolutions', () => {
    expect(normalizeQuality('4K')).toBe('2160p');
    expect(normalizeQuality('UHD')).toBe('2160p');
    expect(normalizeQuality('2160')).toBe('2160p');
    expect(normalizeQuality('2K')).toBe('1440p');
    expect(normalizeQuality('Full HD')).toBe('1080p');
    expect(normalizeQuality('FHD')).toBe('1080p');
    expect(normalizeQuality('HD')).toBe('720p');
    expect(normalizeQuality('SD')).toBe('480p');
    expect(normalizeQuality('low')).toBe('240p');
    expect(normalizeQuality('multi')).toBe('auto');
    expect(normalizeQuality('Movie.1080p.WEB-DL')).toBe('1080p');
    expect(normalizeQuality('something unknown')).toBeUndefined();
  });

  it('prefers explicit non-auto labels over later fallback URL hints', () => {
    expect(detectQuality('auto', 'Server 1', 'https://cdn.example.com/1080p/master.m3u8')).toEqual({
      quality: '1080p',
      confident: true,
    });
    expect(detectQuality('720p', 'https://cdn.example.com/2160p/master.m3u8')).toEqual({
      quality: '720p',
      confident: true,
    });
    expect(detectQuality('https://cdn.example.com/video_720p_final.mp4')).toEqual({
      quality: '720p',
      confident: true,
    });
    expect(detectQuality(undefined, 'Primary', 'https://cdn.example.com/master.m3u8')).toEqual({
      quality: 'auto',
      confident: false,
    });
  });
});

describe('detectTransport', () => {
  it('detects transport from path extension and hint', () => {
    expect(detectTransport('https://cdn.example.com/master.m3u8?token=1')).toBe('hls');
    expect(detectTransport('https://cdn.example.com/playlist', 'HLS adaptive')).toBe('hls');
    expect(detectTransport('https://cdn.example.com/manifest.mpd')).toBe('dash');
    expect(detectTransport('https://cdn.example.com/stream', 'DASH')).toBe('dash');
    expect(detectTransport('https://cdn.example.com/movie.mp4')).toBe('mp4');
    expect(detectTransport('https://cdn.example.com/movie.mkv')).toBe('mkv');
    expect(detectTransport('https://cdn.example.com/movie.webm')).toBe('webm');
    expect(detectTransport('https://player.example.com/watch/1', 'iframe embed')).toBe('embed');
    expect(detectTransport('https://cdn.example.com/stream')).toBe('unknown');
  });
});

describe('cleanStreamUrl', () => {
  it('accepts valid http/https URLs and trims surrounding quotes and whitespace', () => {
    expect(cleanStreamUrl('  "https://cdn.example.com/video.mp4"  ')).toBe('https://cdn.example.com/video.mp4');
    expect(cleanStreamUrl("'http://cdn.example.com/a.m3u8?t=1'")).toBe('http://cdn.example.com/a.m3u8?t=1');
  });

  it.each([
    '',
    '   ',
    'javascript:alert(1)',
    'ftp://cdn.example.com/movie.mp4',
    'file:///etc/passwd',
    'data:video/mp4;base64,AAAA',
    'https://user:pass@cdn.example.com/video.mp4',
    'https://user@cdn.example.com/video.mp4',
    'http://localhost/video.mp4',
    'http://localhost:8080/video.mp4',
    'http://box.local/video.mp4',
    'https://cdn.example.com/has space.mp4',
    'https://cdn.example.com/has\nnewline.mp4',
    `https://cdn.example.com/${'a'.repeat(8192)}`,
    'not a url',
  ])('rejects invalid or disallowed URL %j', raw => {
    expect(cleanStreamUrl(raw)).toBeUndefined();
  });

  it.each(['http://127.0.0.1/video.mp4', 'http://sub.localhost/video.mp4', 'http://[::1]/video.mp4'])(
    'rejects local/loopback host in %s',
    raw => {
      expect(cleanStreamUrl(raw)).toBeUndefined();
    },
  );
});

describe('canonicalStreamKey and dedupeStreams', () => {
  it('strips hash and tracking query params while preserving meaningful params and lowercasing', () => {
    expect(
      canonicalStreamKey('https://CDN.Example.com/Video.mp4?token=AbC&utm_source=x&fbclid=y&gclid=z&ref=1&referrer=2#frag'),
    ).toBe('https://cdn.example.com/video.mp4?token=abc');
    expect(canonicalStreamKey('not a url')).toBe('not a url');
  });

  it('deduplicates streams by canonicalStreamKey keeping the first entry', () => {
    const first = { url: 'https://cdn.example.com/v.mp4?token=1&utm_medium=web', server: 'First' };
    const dup = { url: 'https://CDN.example.com/v.mp4?token=1#t=10', server: 'Dup' };
    const distinct = { url: 'https://cdn.example.com/v.mp4?token=2', server: 'Second' };
    expect(dedupeStreams([first, dup, distinct])).toEqual([first, distinct]);
  });
});

describe('rankScore and sortStreams', () => {
  it('rewards preferred quality, preferred language, HLS transport, confidence, and health', () => {
    const preferred = rankScore(
      { url: 'https://cdn.example.com/a.m3u8', quality: '1080p', language: 'Hindi', confidence: 0.9 },
      90,
      ['1080p', '720p'],
      ['hi'],
    );
    const nonPreferred = rankScore(
      { url: 'https://cdn.example.com/b.mp4', quality: '720p', language: 'French', confidence: 0.2 },
      40,
      ['1080p', '720p'],
      ['hi'],
    );
    expect(preferred).toBeGreaterThan(nonPreferred);
  });

  it('sorts by quality, reliability, and provider without mutating the input array', () => {
    const a: ResolvedStream = {
      id: '1', providerId: 'zeta', providerName: 'Zeta', url: 'https://a', playbackUrl: 'https://a',
      quality: '720p', transport: 'mp4', score: 90, proxied: false,
    };
    const b: ResolvedStream = {
      id: '2', providerId: 'alpha', providerName: 'Alpha', url: 'https://b', playbackUrl: 'https://b',
      quality: '1080p', transport: 'hls', score: 50, proxied: false,
    };
    const c: ResolvedStream = {
      id: '3', providerId: 'alpha', providerName: 'Alpha', url: 'https://c', playbackUrl: 'https://c',
      quality: '1080p', transport: 'mp4', score: 70, proxied: false,
    };
    const input = [a, b, c];

    expect(sortStreams(input, 'quality').map(s => s.id)).toEqual(['3', '2', '1']);
    expect(sortStreams(input, 'reliability').map(s => s.id)).toEqual(['1', '3', '2']);
    expect(sortStreams(input, 'provider').map(s => s.id)).toEqual(['3', '2', '1']);
    expect(input.map(s => s.id)).toEqual(['1', '2', '3']);
  });
});

describe('normalizeProviderStreams', () => {
  const provider = { id: 'native.demo', name: 'Demo Source', healthScore: 80 };

  it('returns empty array when allowed is false', () => {
    const result = normalizeProviderStreams(
      provider,
      [{ url: 'https://cdn.example.com/movie.mp4', quality: '1080p' }],
      ['1080p'],
      ['en'],
      false,
    );
    expect(result).toEqual([]);
  });

  it('dedupes, rejects unsafe/embed/adult streams, strips hop-by-hop headers, and normalizes metadata', () => {
    const raw = [
      {
        url: 'https://cdn.example.com/movie-1080p.m3u8?utm_source=x',
        server: 'Primary',
        quality: 'FHD',
        language: 'English',
        languages: ['English', 'Hindi', 'invalid-long-word'],
        headers: {
          Host: 'evil.example',
          'Content-Length': '999',
          Connection: 'keep-alive',
          'Transfer-Encoding': 'chunked',
          'Proxy-Connection': 'keep-alive',
          Referer: 'https://provider.example.com/',
          'X-Num': 42 as unknown as string,
        },
        confidence: 0.8,
      },
      { url: 'https://cdn.example.com/movie-1080p.m3u8', server: 'Dup' },
      { url: 'javascript:alert(1)', server: 'Bad Scheme' },
      { url: 'https://pornhub.com/stream.m3u8', server: 'Adult Domain' },
      { url: 'https://cdn.example.com/clean.mp4', server: 'Hentai Mirror' },
      { url: 'https://player.example.com/embed/1', embed: true, transport: 'embed' as const },
      { url: 'https://player.example.com/watch/2', quality: 'iframe embed' },
    ];

    const normalized = normalizeProviderStreams(provider, raw, ['1080p'], ['en'], true);
    expect(normalized).toHaveLength(1);

    const stream = normalized[0]!;
    expect(stream.providerId).toBe('native.demo');
    expect(stream.providerName).toBe('Demo Source');
    expect(stream.quality).toBe('1080p');
    expect(stream.transport).toBe('hls');
    expect(stream.language).toBe('en');
    expect(stream.languages).toEqual(['en', 'hi']);
    expect(stream.proxied).toBe(false);
    expect(stream.playbackUrl).toBe(stream.url);
    expect(stream.id).toBe('native.demo:hls:1080p:https://cdn.example.com/movie-1080p.m3u8');
    expect(stream.headers).toEqual({
      Referer: 'https://provider.example.com/',
      'X-Num': '42',
    });
    expect(stream.score).toBeGreaterThan(0);
  });

  it('omits headers when only forbidden headers were provided', () => {
    const normalized = normalizeProviderStreams(
      provider,
      [{ url: 'https://cdn.example.com/a.mp4', headers: { Host: 'x', Connection: 'close' } }],
      ['1080p'],
      ['en'],
      true,
    );
    expect(normalized).toHaveLength(1);
    expect(normalized[0]!.headers).toBeUndefined();
  });
});

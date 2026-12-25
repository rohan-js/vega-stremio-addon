/*
 * Adapted from webstreamr/webstreamr
 * Commit: 720c9bb651a7a06a62f5f3636099b5cfb7506bcb
 * Files:
 *   - src/source/VixSrc.ts
 *   - src/extractor/VixSrc.ts
 *   - src/source/RgShows.ts
 *   - src/extractor/RgShows.ts
 *
 * MIT License
 *
 * Copyright (c) 2025 WebStreamr
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { validateUrlSyntax } from '../../core/http.js';
import { cleanStreamUrl, detectTransport } from '../../core/quality.js';
import { isSfwMetadata, isSfwResult, normalizeLanguage } from '../../core/text.js';
import type {
  Provider,
  ProviderContext,
  ProviderDescriptor,
  ProviderStream,
  QualityLabel,
  StreamTransport,
} from '../../types.js';

const WEBSTREAMR_REPOSITORY = 'https://github.com/webstreamr/webstreamr';
const WEBSTREAMR_COMMIT = '720c9bb651a7a06a62f5f3636099b5cfb7506bcb';

const VIXSRC_BASE_URL = 'https://vixsrc.to';
const RGSHOWS_API_BASE_URL = 'https://api.rgshows.ru';
const RGSHOWS_ORIGIN = 'https://www.rgshows.ru';
const RGSHOWS_REFERER = 'https://www.rgshows.ru/';

const TMDB_ID_PATTERN = /^[1-9]\d{0,11}$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const VIXSRC_TOKEN_PATTERN = /['"]token['"]\s*:\s*['"]([^'"\r\n]{1,512})['"]/;
const VIXSRC_EXPIRES_PATTERN = /['"]expires['"]\s*:\s*['"](\d{1,16})['"]/;
const VIXSRC_URL_PATTERN = /\burl\s*:\s*['"]([^'"\r\n]{1,2048})['"]/;
const HLS_HEIGHT_PATTERN = /#EXT-X-STREAM-INF:[^\r\n]{0,512}\bRESOLUTION=\d{1,5}x(\d{1,5})\b/gi;
const HLS_AUDIO_LANG_PATTERN = /#EXT-X-MEDIA:[^\r\n]{0,512}\bTYPE=AUDIO\b[^\r\n]{0,512}\bLANGUAGE="([A-Za-z0-9_-]{2,16})"/gi;

export const WEBSTREAMR_PROVIDER_LIMITS = Object.freeze({
  htmlMaxBytes: 1024 * 1024,
  jsonMaxBytes: 256 * 1024,
  playlistMaxBytes: 512 * 1024,
  defaultRequestBudgetMs: 8_000,
  maxRequestBudgetMs: 9_000,
  minProbeBudgetMs: 50,
});

interface ResolvedTarget {
  tmdbId: string;
  season?: number;
  episode?: number;
}

interface PlaylistProbeResult {
  quality?: QualityLabel;
  languages: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function budgetFor(ctx: ProviderContext): number {
  const configured = Number.isFinite(ctx.config?.providerStageTimeoutMs)
    ? ctx.config.providerStageTimeoutMs
    : WEBSTREAMR_PROVIDER_LIMITS.defaultRequestBudgetMs;
  return Math.max(250, Math.min(configured, WEBSTREAMR_PROVIDER_LIMITS.maxRequestBudgetMs));
}

function assertNotAborted(signal: AbortSignal, providerId: string): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new Error(`${providerId} request was aborted`);
}

function isSfwRequest(ctx: ProviderContext, providerName: string): boolean {
  if (!isSfwMetadata(ctx.metadata)) return false;
  const combinedTitle = `${ctx.metadata.title ?? ''} ${ctx.metadata.originalTitle ?? ''}`.trim();
  if (combinedTitle && !isSfwResult(providerName, combinedTitle)) return false;
  if (ctx.request.title && !isSfwResult(providerName, ctx.request.title)) return false;
  return true;
}

function resolveTarget(ctx: ProviderContext): ResolvedTarget | null {
  const rawTmdb = ctx.metadata.tmdbId ?? ctx.request.tmdbId;
  if (typeof rawTmdb !== 'string') return null;
  const tmdbId = rawTmdb.trim();
  if (!TMDB_ID_PATTERN.test(tmdbId)) return null;

  if (ctx.request.type === 'movie') {
    return { tmdbId };
  }
  if (ctx.request.type === 'series') {
    const season = ctx.request.season ?? ctx.metadata.season;
    const episode = ctx.request.episode ?? ctx.metadata.episode;
    if (
      typeof season !== 'number' ||
      typeof episode !== 'number' ||
      !Number.isInteger(season) ||
      !Number.isInteger(episode) ||
      season < 1 ||
      season > 999 ||
      episode < 1 ||
      episode > 9999
    ) {
      return null;
    }
    return { tmdbId, season, episode };
  }
  return null;
}

function safeValidatedUrl(raw: string): URL | undefined {
  const cleaned = cleanStreamUrl(raw);
  if (!cleaned) return undefined;
  try {
    return validateUrlSyntax(cleaned);
  } catch {
    return undefined;
  }
}

function heightToQuality(height: number): QualityLabel | undefined {
  if (!Number.isFinite(height) || height <= 0) return undefined;
  if (height >= 2160) return '2160p';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  if (height >= 240) return '240p';
  return undefined;
}

function parseHlsPlaylist(text: string): PlaylistProbeResult {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('#EXTM3U')) return { languages: [] };

  let maxHeight = 0;
  HLS_HEIGHT_PATTERN.lastIndex = 0;
  let heightMatch: RegExpExecArray | null;
  while ((heightMatch = HLS_HEIGHT_PATTERN.exec(trimmed)) !== null) {
    const parsed = Number(heightMatch[1]);
    if (Number.isFinite(parsed) && parsed > maxHeight && parsed <= 16384) {
      maxHeight = parsed;
    }
  }

  const languages: string[] = [];
  const seen = new Set<string>();
  HLS_AUDIO_LANG_PATTERN.lastIndex = 0;
  let langMatch: RegExpExecArray | null;
  while ((langMatch = HLS_AUDIO_LANG_PATTERN.exec(trimmed)) !== null) {
    const normalized = normalizeLanguage(langMatch[1]);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      languages.push(normalized);
      if (languages.length >= 16) break;
    }
  }

  return {
    quality: heightToQuality(maxHeight),
    languages,
  };
}

async function requestBoundedText(
  ctx: ProviderContext,
  providerId: string,
  url: string,
  deadline: number,
  maxBytes: number,
  headers: Record<string, string>,
): Promise<{ status: number; ok: boolean; text: string }> {
  assertNotAborted(ctx.signal, providerId);
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error(`${providerId} exceeded its request time budget`);
  const timeoutMs = Math.max(1, remaining);
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
  const response = await ctx.http.request(url, {
    signal,
    timeoutMs,
    maxBytes,
    headers,
  });
  return {
    status: response.status,
    ok: response.ok,
    text: response.body.toString('utf8').replace(/^\uFEFF/, ''),
  };
}

async function probeHlsPlaylist(
  ctx: ProviderContext,
  providerId: string,
  playlistUrl: string,
  deadline: number,
  headers: Record<string, string>,
): Promise<PlaylistProbeResult> {
  if (ctx.signal.aborted) return { languages: [] };
  const remaining = deadline - Date.now();
  if (remaining < WEBSTREAMR_PROVIDER_LIMITS.minProbeBudgetMs) {
    return { languages: [] };
  }
  try {
    const res = await requestBoundedText(
      ctx,
      providerId,
      playlistUrl,
      deadline,
      WEBSTREAMR_PROVIDER_LIMITS.playlistMaxBytes,
      { accept: 'application/vnd.apple.mpegurl,text/plain,*/*', ...headers },
    );
    if (!res.ok) return { languages: [] };
    return parseHlsPlaylist(res.text);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    return { languages: [] };
  }
}

// ---------------------------------------------------------------------------
// VixSrc: extracts signed .m3u8 playlist URL from VixSrc embed page HTML.
// ---------------------------------------------------------------------------

function extractVixSrcPlaylistUrl(html: string): string | undefined {
  const tokenMatch = VIXSRC_TOKEN_PATTERN.exec(html);
  const expiresMatch = VIXSRC_EXPIRES_PATTERN.exec(html);
  const urlMatch = VIXSRC_URL_PATTERN.exec(html);

  const token = tokenMatch?.[1]?.trim();
  const expires = expiresMatch?.[1]?.trim();
  const rawUrl = urlMatch?.[1]?.trim();
  if (!token || !expires || !rawUrl) return undefined;
  if (CONTROL_CHAR_PATTERN.test(token) || /\s/.test(token)) return undefined;

  const baseUrl = safeValidatedUrl(rawUrl);
  if (!baseUrl) return undefined;

  const pathname = baseUrl.pathname.endsWith('.m3u8') ? baseUrl.pathname : `${baseUrl.pathname}.m3u8`;
  const playlistUrl = new URL(`${baseUrl.origin}${pathname}`);
  baseUrl.searchParams.forEach((value, key) => {
    playlistUrl.searchParams.append(key, value);
  });
  playlistUrl.searchParams.set('token', token);
  playlistUrl.searchParams.set('expires', expires);
  playlistUrl.searchParams.set('h', '1');

  const validated = safeValidatedUrl(playlistUrl.href);
  if (!validated || !isSfwResult('VixSrc', validated.href)) return undefined;
  return validated.href;
}

async function resolveVixSrc(ctx: ProviderContext): Promise<ProviderStream[]> {
  if (!isSfwRequest(ctx, 'VixSrc')) return [];
  const target = resolveTarget(ctx);
  if (!target) return [];
  assertNotAborted(ctx.signal, 'native.vixsrc');

  const pageUrl =
    target.season !== undefined && target.episode !== undefined
      ? `${VIXSRC_BASE_URL}/tv/${target.tmdbId}/${target.season}/${target.episode}`
      : `${VIXSRC_BASE_URL}/movie/${target.tmdbId}`;

  const deadline = Date.now() + budgetFor(ctx);
  const pageRes = await requestBoundedText(
    ctx,
    'native.vixsrc',
    pageUrl,
    deadline,
    WEBSTREAMR_PROVIDER_LIMITS.htmlMaxBytes,
    { accept: 'text/html,application/xhtml+xml' },
  );
  if (pageRes.status === 404 || pageRes.status === 410) return [];
  if (!pageRes.ok) {
    throw new Error(`native.vixsrc upstream returned HTTP ${pageRes.status}`);
  }

  const playlistUrl = extractVixSrcPlaylistUrl(pageRes.text);
  if (!playlistUrl) return [];

  const playbackHeaders: Record<string, string> = { referer: pageUrl };
  const probe = await probeHlsPlaylist(ctx, 'native.vixsrc', playlistUrl, deadline, playbackHeaders);

  return [
    {
      url: playlistUrl,
      server: 'VixSrc',
      transport: 'hls',
      headers: playbackHeaders,
      confidence: 0.7,
      ...(probe.quality ? { quality: probe.quality } : {}),
      ...(probe.languages.length > 0 ? { language: probe.languages[0], languages: probe.languages } : {}),
    },
  ];
}

// ---------------------------------------------------------------------------
// RgShows: queries api.rgshows.ru JSON endpoint and rejects blocked hosts.
// ---------------------------------------------------------------------------

function detectRgShowsTransport(url: URL): StreamTransport {
  const detected = detectTransport(url.href);
  if (detected === 'mp4' || detected === 'hls') return detected;
  const lowerHref = url.href.toLowerCase();
  const lowerPath = url.pathname.toLowerCase();
  if (lowerHref.includes('mp4')) return 'mp4';
  if (lowerHref.includes('m3u8') || lowerPath.endsWith('.txt')) return 'hls';
  return 'unknown';
}

function isBlockedRgShowsHost(url: URL): boolean {
  return url.hostname.toLowerCase().includes('vidzee');
}

async function resolveRgShows(ctx: ProviderContext): Promise<ProviderStream[]> {
  if (!isSfwRequest(ctx, 'RgShows')) return [];
  const target = resolveTarget(ctx);
  if (!target) return [];
  assertNotAborted(ctx.signal, 'native.rgshows');

  const apiUrl =
    target.season !== undefined && target.episode !== undefined
      ? `${RGSHOWS_API_BASE_URL}/main/tv/${target.tmdbId}/${target.season}/${target.episode}`
      : `${RGSHOWS_API_BASE_URL}/main/movie/${target.tmdbId}`;

  const playbackHeaders: Record<string, string> = {
    referer: RGSHOWS_REFERER,
    origin: RGSHOWS_ORIGIN,
  };

  const deadline = Date.now() + budgetFor(ctx);
  const res = await requestBoundedText(
    ctx,
    'native.rgshows',
    apiUrl,
    deadline,
    WEBSTREAMR_PROVIDER_LIMITS.jsonMaxBytes,
    { accept: 'application/json', ...playbackHeaders },
  );
  if (res.status === 404 || res.status === 410) return [];
  if (!res.ok) {
    throw new Error(`native.rgshows upstream returned HTTP ${res.status}`);
  }

  let data: unknown;
  try {
    data = JSON.parse(res.text) as unknown;
  } catch (error) {
    throw new Error('native.rgshows upstream returned invalid JSON', { cause: error });
  }

  if (!isRecord(data) || !isRecord(data.stream) || typeof data.stream.url !== 'string') {
    return [];
  }

  const streamUrl = safeValidatedUrl(data.stream.url);
  if (!streamUrl) return [];
  if (isBlockedRgShowsHost(streamUrl)) return [];
  if (!isSfwResult('RgShows', streamUrl.href)) return [];

  const transport = detectRgShowsTransport(streamUrl);
  const probe =
    transport === 'hls'
      ? await probeHlsPlaylist(ctx, 'native.rgshows', streamUrl.href, deadline, playbackHeaders)
      : { languages: [] as string[] };

  return [
    {
      url: streamUrl.href,
      server: 'RgShows',
      transport,
      headers: playbackHeaders,
      confidence: 0.55,
      ...(probe.quality ? { quality: probe.quality } : {}),
      ...(probe.languages.length > 0 ? { language: probe.languages[0], languages: probe.languages } : {}),
    },
  ];
}

export const vixSrcDescriptor: ProviderDescriptor = {
  id: 'native.vixsrc',
  name: 'VixSrc',
  description:
    'Native port of the MIT-licensed VixSrc source and extractor from webstreamr/webstreamr. Fetches movie and series embed pages by TMDB ID via SafeHttpClient and extracts signed HLS playlist URLs.',
  ecosystems: ['native'],
  languages: ['multi', 'it'],
  regions: ['global'],
  capabilities: ['movie', 'series'],
  mediaTypes: ['movie', 'series'],
  provenance: {
    repository: WEBSTREAMR_REPOSITORY,
    commit: WEBSTREAMR_COMMIT,
    paths: ['src/source/VixSrc.ts', 'src/extractor/VixSrc.ts'],
    license: 'MIT',
    adapter: 'native',
  },
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25',
    notes:
      'SFW movie/TV source ported from webstreamr/webstreamr using SafeHttpClient only (no Fetcher.ts TLS bypasses, FlareSolverr, or IP spoofing headers). Enforces isSfwMetadata before network access and validates extracted URLs with validateUrlSyntax and isSfwResult.',
  },
};

export const rgShowsDescriptor: ProviderDescriptor = {
  id: 'native.rgshows',
  name: 'RgShows',
  description:
    'Native port of the MIT-licensed RgShows source and extractor from webstreamr/webstreamr. Queries the RgShows API by TMDB ID via SafeHttpClient and rejects blocked vidzee hosts.',
  ecosystems: ['native'],
  languages: ['multi'],
  regions: ['global'],
  capabilities: ['movie', 'series'],
  mediaTypes: ['movie', 'series'],
  provenance: {
    repository: WEBSTREAMR_REPOSITORY,
    commit: WEBSTREAMR_COMMIT,
    paths: ['src/source/RgShows.ts', 'src/extractor/RgShows.ts'],
    license: 'MIT',
    adapter: 'native',
  },
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25',
    notes:
      'SFW movie/TV source ported from webstreamr/webstreamr using SafeHttpClient only (no Fetcher.ts TLS bypasses, FlareSolverr, or IP spoofing headers). Enforces isSfwMetadata before network access, rejects vidzee hosts, and validates returned URLs with validateUrlSyntax and isSfwResult.',
  },
};

export const vixSrcProvider: Provider = {
  descriptor: vixSrcDescriptor,
  resolve: resolveVixSrc,
};

export const rgShowsProvider: Provider = {
  descriptor: rgShowsDescriptor,
  resolve: resolveRgShows,
};

/** MIT-licensed webstreamr providers ported to native SafeHttpClient adapters. */
export const webstreamrProviders: Provider[] = [vixSrcProvider, rgShowsProvider];

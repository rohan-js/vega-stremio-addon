/*
 * Adapted from sagarchaulagai/multiscraper
 * Commit: 85ca4b032492b721ca6f09c4d6fe18e457c7b976
 * Files:
 *   - src/scrapers/dahmermovies.js
 *
 * GNU General Public License v3.0 (GPL-3.0-only)
 *
 * Copyright (C) sagarchaulagai/multiscraper contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * Modifications for Vega Streams:
 *   - Removed hardcoded TMDB API key; reads title, year, season, and episode
 *     directly from ProviderContext (ctx.metadata / ctx.request).
 *   - Replaced node-fetch with SafeHttpClient (ctx.http), AbortSignal budgets,
 *     and bounded response byte limits.
 *   - Added strict SFW metadata/result filtering, URL syntax/SSRF validation,
 *     and byte-size parsing into ProviderStream.sizeBytes.
 */

import { validateUrlSyntax } from '../../core/http.js';
import { cleanStreamUrl, detectTransport, normalizeQuality } from '../../core/quality.js';
import { isSfwMetadata, isSfwResult } from '../../core/text.js';
import type {
  Provider,
  ProviderContext,
  ProviderDescriptor,
  ProviderStream,
  QualityLabel,
} from '../../types.js';

const MULTISCRAPER_REPOSITORY = 'https://github.com/sagarchaulagai/multiscraper';
const MULTISCRAPER_COMMIT = '85ca4b032492b721ca6f09c4d6fe18e457c7b976';

const DAHMER_MOVIES_BASE_URL = 'https://a.111477.xyz';

const ROW_PATTERN = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
const ANCHOR_PATTERN = /<a\b[^>]*\bhref=["']([^"'<>]+)["'][^>]*>([^<]*)<\/a>/i;
const ANCHOR_GLOBAL_PATTERN = /<a\b[^>]*\bhref=["']([^"'<>]+)["'][^>]*>([^<]*)<\/a>/gi;
const DATA_SORT_SIZE_PATTERN = /<td[^>]*\bdata-sort=["']?(\d{1,16})["']?[^>]*>(\d{1,16})<\/td>/i;
const FILESIZE_CLASS_PATTERN = /<td[^>]*\bclass=["'][^"']*\bfilesize\b[^"']*["'][^>]*>([^<]{1,64})<\/td>/i;
const ADJACENT_SIZE_PATTERN = /<\/a>\s*<\/td>\s*<td[^>]*>([^<]{0,64}?(?:TB|GB|MB|KB|B))\s*<\/td>/i;
const INLINE_SIZE_PATTERN = /\b(\d{1,8}(?:\.\d{1,3})?\s*(?:TB|GB|MB|KB|bytes?))\b/i;
const MOVIE_QUALITY_FILTER = /\b(1080p|2160p)\b/i;
const NON_VIDEO_EXT_PATTERN = /\.(?:nfo|txt|srt|sub|idx|ass|ssa|vtt|jpg|jpeg|png|gif|webp|zip|rar|7z|json|xml|html?)$/i;
const SIZE_UNIT_PATTERN = /^(\d{1,12}(?:\.\d{1,4})?)\s*(bytes?|b|kb|mb|gb|tb)$/i;

const UNIT_MULTIPLIERS: Record<string, number> = {
  b: 1,
  byte: 1,
  bytes: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
};

const QUALITY_ORDER: Record<QualityLabel, number> = {
  '2160p': 7,
  '1440p': 6,
  '1080p': 5,
  '720p': 4,
  '480p': 3,
  '360p': 2,
  '240p': 1,
  auto: 0,
};

export const MULTISCRAPER_PROVIDER_LIMITS = Object.freeze({
  htmlMaxBytes: 1024 * 1024,
  defaultRequestBudgetMs: 8_000,
  maxRequestBudgetMs: 9_000,
  maxLinksScanned: 2_000,
  maxResults: 40,
});

interface DirectoryLink {
  text: string;
  href: string;
  sizeBytes?: number;
}

interface ResolvedDirectoryTarget {
  url: string;
  season?: number;
  episode?: number;
}

function budgetFor(ctx: ProviderContext): number {
  const configured = Number.isFinite(ctx.config?.providerStageTimeoutMs)
    ? ctx.config.providerStageTimeoutMs
    : MULTISCRAPER_PROVIDER_LIMITS.defaultRequestBudgetMs;
  return Math.max(250, Math.min(configured, MULTISCRAPER_PROVIDER_LIMITS.maxRequestBudgetMs));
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

function safeValidatedUrl(raw: string): URL | undefined {
  const cleaned = cleanStreamUrl(raw);
  if (!cleaned) return undefined;
  try {
    return validateUrlSyntax(cleaned);
  } catch {
    return undefined;
  }
}

function parseSizeBytes(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d{1,16}$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  const match = SIZE_UNIT_PATTERN.exec(trimmed);
  if (!match?.[1] || !match[2]) return undefined;
  const value = Number(match[1]);
  const multiplier = UNIT_MULTIPLIERS[match[2].toLowerCase()];
  if (!Number.isFinite(value) || value <= 0 || multiplier === undefined) return undefined;
  const bytes = Math.round(value * multiplier);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

function extractRowSizeBytes(rowHtml: string): number | undefined {
  const dataSort = DATA_SORT_SIZE_PATTERN.exec(rowHtml);
  if (dataSort?.[2]) {
    const parsed = parseSizeBytes(dataSort[2]);
    if (parsed !== undefined) return parsed;
  }
  const classMatch = FILESIZE_CLASS_PATTERN.exec(rowHtml);
  if (classMatch?.[1]) {
    const parsed = parseSizeBytes(classMatch[1]);
    if (parsed !== undefined) return parsed;
  }
  const adjacentMatch = ADJACENT_SIZE_PATTERN.exec(rowHtml);
  if (adjacentMatch?.[1]) {
    const parsed = parseSizeBytes(adjacentMatch[1]);
    if (parsed !== undefined) return parsed;
  }
  const inlineMatch = INLINE_SIZE_PATTERN.exec(rowHtml);
  if (inlineMatch?.[1]) {
    return parseSizeBytes(inlineMatch[1]);
  }
  return undefined;
}

function parseDirectoryLinks(html: string): DirectoryLink[] {
  const links: DirectoryLink[] = [];
  ROW_PATTERN.lastIndex = 0;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = ROW_PATTERN.exec(html)) !== null) {
    if (links.length >= MULTISCRAPER_PROVIDER_LIMITS.maxLinksScanned) break;
    const rowHtml = rowMatch[1] ?? '';
    const anchor = ANCHOR_PATTERN.exec(rowHtml);
    if (!anchor?.[1]) continue;
    const href = anchor[1].trim();
    const text = (anchor[2] ?? '').trim();
    if (!text || !href || href === '../' || text === '../' || href === './' || text === './') continue;
    const sizeBytes = extractRowSizeBytes(rowHtml);
    links.push({ text, href, ...(sizeBytes !== undefined ? { sizeBytes } : {}) });
  }

  if (links.length > 0) return links;

  ANCHOR_GLOBAL_PATTERN.lastIndex = 0;
  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = ANCHOR_GLOBAL_PATTERN.exec(html)) !== null) {
    if (links.length >= MULTISCRAPER_PROVIDER_LIMITS.maxLinksScanned) break;
    const href = (anchorMatch[1] ?? '').trim();
    const text = (anchorMatch[2] ?? '').trim();
    if (!text || !href || href === '../' || text === '../' || href === './' || text === './') continue;
    links.push({ text, href });
  }

  return links;
}

function resolveDirectoryTarget(ctx: ProviderContext): ResolvedDirectoryTarget | null {
  const rawTitle = (ctx.metadata.title || ctx.request.title || '').trim();
  if (!rawTitle) return null;

  if (ctx.request.type === 'movie') {
    const year = ctx.metadata.year ?? ctx.request.year;
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1888 || year > 2100) {
      return null;
    }
    const cleanTitle = rawTitle.replace(/:/g, '').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) return null;
    return {
      url: `${DAHMER_MOVIES_BASE_URL}/movies/${encodeURIComponent(`${cleanTitle} (${year})`)}/`,
    };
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
    const cleanTitle = rawTitle.replace(/:/g, ' -').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) return null;
    return {
      url: `${DAHMER_MOVIES_BASE_URL}/tvs/${encodeURIComponent(cleanTitle)}/Season%20${season}/`,
      season,
      episode,
    };
  }

  return null;
}

function resolveLinkUrl(href: string, baseUrl: string): URL | undefined {
  if (/^https?:\/\//i.test(href)) {
    return safeValidatedUrl(href);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return undefined;
  }
  try {
    const resolved = new URL(href, baseUrl);
    return safeValidatedUrl(resolved.href);
  } catch {
    return undefined;
  }
}

function isMediaCandidate(url: URL, text: string): boolean {
  const pathname = url.pathname.toLowerCase();
  if (pathname.endsWith('/')) return false;
  if (NON_VIDEO_EXT_PATTERN.test(pathname) || NON_VIDEO_EXT_PATTERN.test(text.toLowerCase())) {
    return false;
  }
  return true;
}

function formatServerLabel(filename: string): string {
  const lower = filename.toLowerCase();
  const tags: string[] = [];
  if (/\bdv\b|dolby\s*vision/.test(lower)) tags.push('DV');
  if (lower.includes('hdr10+')) tags.push('HDR10+');
  else if (lower.includes('hdr10') || /\bhdr\b/.test(lower)) tags.push('HDR');
  if (lower.includes('remux')) tags.push('REMUX');
  if (lower.includes('imax')) tags.push('IMAX');
  return tags.length > 0 ? `DahmerMovies · ${tags.join(' · ')}` : 'DahmerMovies';
}

async function requestBoundedHtml(
  ctx: ProviderContext,
  providerId: string,
  url: string,
  deadline: number,
): Promise<{ status: number; ok: boolean; text: string }> {
  assertNotAborted(ctx.signal, providerId);
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error(`${providerId} exceeded its request time budget`);
  const timeoutMs = Math.max(1, remaining);
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
  const response = await ctx.http.request(url, {
    signal,
    timeoutMs,
    maxBytes: MULTISCRAPER_PROVIDER_LIMITS.htmlMaxBytes,
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.5',
    },
  });
  return {
    status: response.status,
    ok: response.ok,
    text: response.body.toString('utf8').replace(/^\uFEFF/, ''),
  };
}

async function resolveDahmerMovies(ctx: ProviderContext): Promise<ProviderStream[]> {
  if (!isSfwRequest(ctx, 'DahmerMovies')) return [];
  const target = resolveDirectoryTarget(ctx);
  if (!target) return [];
  assertNotAborted(ctx.signal, 'native.ms-dahmermovies');

  const deadline = Date.now() + budgetFor(ctx);
  const res = await requestBoundedHtml(ctx, 'native.ms-dahmermovies', target.url, deadline);
  if (res.status === 404 || res.status === 410) return [];
  if (!res.ok) {
    throw new Error(`native.ms-dahmermovies upstream returned HTTP ${res.status}`);
  }

  const links = parseDirectoryLinks(res.text);
  const episodePattern =
    target.season !== undefined && target.episode !== undefined
      ? new RegExp(
          `S${String(target.season).padStart(2, '0')}E${String(target.episode).padStart(2, '0')}(?!\\d)`,
          'i',
        )
      : undefined;

  const seenUrls = new Set<string>();
  const streams: ProviderStream[] = [];

  for (const link of links) {
    const matches = episodePattern ? episodePattern.test(link.text) : MOVIE_QUALITY_FILTER.test(link.text);
    if (!matches) continue;

    const url = resolveLinkUrl(link.href, target.url);
    if (!url || !isMediaCandidate(url, link.text)) continue;
    if (!isSfwResult('DahmerMovies', link.text) || !isSfwResult('DahmerMovies', url.href)) continue;

    const key = url.href.toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);

    const quality = normalizeQuality(link.text);
    streams.push({
      url: url.href,
      server: formatServerLabel(link.text),
      transport: detectTransport(url.href),
      filename: link.text,
      confidence: 0.72,
      ...(quality ? { quality } : {}),
      ...(link.sizeBytes !== undefined ? { sizeBytes: link.sizeBytes } : {}),
    });

    if (streams.length >= MULTISCRAPER_PROVIDER_LIMITS.maxResults) break;
  }

  streams.sort((a, b) => {
    const qa = QUALITY_ORDER[normalizeQuality(a.quality) ?? 'auto'];
    const qb = QUALITY_ORDER[normalizeQuality(b.quality) ?? 'auto'];
    return qb - qa || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0);
  });

  return streams;
}

export const dahmerMoviesDescriptor: ProviderDescriptor = {
  id: 'native.ms-dahmermovies',
  name: 'DahmerMovies',
  description:
    'Native port of the GPL-3.0 DahmerMovies open-directory scraper from sagarchaulagai/multiscraper. Uses title, year, season, and episode from ProviderContext via SafeHttpClient without any hardcoded TMDB key.',
  ecosystems: ['native'],
  languages: ['en'],
  regions: ['global'],
  capabilities: ['movie', 'series'],
  mediaTypes: ['movie', 'series'],
  provenance: {
    repository: MULTISCRAPER_REPOSITORY,
    commit: MULTISCRAPER_COMMIT,
    paths: ['src/scrapers/dahmermovies.js'],
    license: 'GPL-3.0-only',
    adapter: 'native',
  },
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25',
    notes:
      'SFW movie/TV open-directory HTML regex parser ported from sagarchaulagai/multiscraper with no cheerio, cookies, crypto, or hardcoded TMDB key. Enforces isSfwMetadata before network access and validates every extracted URL with validateUrlSyntax and isSfwResult.',
  },
};

export const dahmerMoviesProvider: Provider = {
  descriptor: dahmerMoviesDescriptor,
  resolve: resolveDahmerMovies,
};

/** Clean GPL-3.0 multiscraper providers ported to native SafeHttpClient adapters. */
export const multiscraperProviders: Provider[] = [dahmerMoviesProvider];

import type { ProviderStream, QualityLabel, ResolvedStream, StreamTransport } from '../types.js';
import { validateUrlSyntax } from './http.js';
import { isSfwResult, normalizeLanguage } from './text.js';

const QUALITY_LABELS: Record<string, QualityLabel> = {
  '2160': '2160p', '2160p': '2160p', '4k': '2160p', uhd: '2160p', '4k hdr': '2160p', fhd: '1080p',
  '1440': '1440p', '1440p': '1440p', '2k': '1440p', '1080': '1080p', '1080p': '1080p', fullhd: '1080p', 'full hd': '1080p',
  '720': '720p', '720p': '720p', hd: '720p', '480': '480p', '480p': '480p', sd: '480p',
  '360': '360p', '360p': '360p', '240': '240p', '240p': '240p', low: '240p', auto: 'auto', unknown: 'auto', multi: 'auto', multiquality: 'auto',
};

export function normalizeQuality(raw: string | undefined | null): QualityLabel | undefined {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return undefined;
  if (QUALITY_LABELS[value]) return QUALITY_LABELS[value];
  const match = value.match(/\b(2160|1440|1080|720|480|360|240)\s*p?\b/i);
  if (match) return `${match[1]}p` as QualityLabel;
  if (/\b(uhd|4k)\b/i.test(value)) return '2160p';
  if (/\bfhd|full\s*hd\b/i.test(value)) return '1080p';
  return undefined;
}

/**
 * Detect quality only from explicit labels. Last-resort URL hints are intentionally weighted lower.
 */
export function detectQuality(...evidence: Array<string | undefined | null>): { quality: QualityLabel; confident: boolean } {
  for (const item of evidence) {
    if (!item) continue;
    const normalized = normalizeQuality(item);
    if (normalized && normalized !== 'auto') return { quality: normalized, confident: true };
  }
  for (const item of evidence) {
    if (!item) continue;
    const text = String(item);
    const match = text.match(/(?:^|[^0-9])(2160|1440|1080|720|480|360|240)[pP]?(?:[^0-9]|$)/);
    if (match) return { quality: `${match[1]}p` as QualityLabel, confident: true };
    if (/\b(4k|uhd|fhd)\b/i.test(text)) return { quality: /\b(4k|uhd)\b/i.test(text) ? '2160p' : '1080p', confident: true };
  }
  return { quality: 'auto', confident: false };
}

export function detectTransport(url: string, hint?: string | null): StreamTransport {
  let pathname = '';
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = url.toLowerCase();
  }
  const value = `${String(hint ?? '').toLowerCase()} ${pathname}`;
  if (/\.m3u8(?:\b|$)/.test(value) || /\bhls\b/.test(String(hint ?? '').toLowerCase())) return 'hls';
  if (/\.mpd(?:\b|$)/.test(value) || /\bdash\b/.test(String(hint ?? '').toLowerCase())) return 'dash';
  if (/\.mp4(?:\b|$)/.test(pathname) || /\bmp4\b/.test(String(hint ?? '').toLowerCase())) return 'mp4';
  if (/\.mkv(?:\b|$)/.test(pathname) || /\bmkv\b/.test(String(hint ?? '').toLowerCase())) return 'mkv';
  if (/\.webm(?:\b|$)/.test(pathname) || /\bwebm\b/.test(String(hint ?? '').toLowerCase())) return 'webm';
  if (/\biframe|embed\b/.test(String(hint ?? '').toLowerCase())) return 'embed';
  return 'unknown';
}

export function cleanStreamUrl(input: string | undefined | null): string | undefined {
  const raw = String(input ?? '').trim().replace(/^['"]|['"]$/g, '');
  if (!raw || raw.length > 8192 || /[\u0000-\u001f\u007f\s]/.test(raw)) return undefined;
  try {
    return validateUrlSyntax(raw).href;
  } catch {
    return undefined;
  }
}

const QUALITY_RANK: Record<QualityLabel, number> = { '2160p': 7, '1440p': 6, '1080p': 5, '720p': 4, '480p': 3, '360p': 2, '240p': 1, auto: 0 };
const TRANSPORT_RANK: Record<StreamTransport, number> = { hls: 6, mp4: 5, mkv: 4, webm: 3, dash: 2, unknown: 1, embed: 0 };

export function canonicalStreamKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|referrer$)/i.test(key)) u.searchParams.delete(key);
    }
    return u.href.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export function dedupeStreams(streams: ProviderStream[]): ProviderStream[] {
  const seen = new Set<string>();
  const output: ProviderStream[] = [];
  for (const stream of streams) {
    const key = canonicalStreamKey(stream.url);
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(stream);
  }
  return output;
}

export function rankScore(stream: ProviderStream, providerHealthScore: number, requestedQualities: QualityLabel[], preferLanguages: string[]): number {
  const quality = detectQuality(stream.quality, stream.server, stream.filename, stream.url).quality;
  const transport = stream.transport ?? detectTransport(stream.url);
  const preferredQuality = requestedQualities.indexOf(quality);
  const qualityScore = preferredQuality >= 0 ? 30 - preferredQuality * 4 : QUALITY_RANK[quality] * 2;
  const languageSet = new Set([normalizeLanguage(stream.language), ...(stream.languages ?? []).map(normalizeLanguage)].filter(Boolean));
  const languageScore = preferLanguages.some(l => languageSet.has(normalizeLanguage(l))) ? 16 : 0;
  return qualityScore + (TRANSPORT_RANK[transport] ?? 0) + (stream.confidence ?? 0) * 10 + providerHealthScore * 0.08 + languageScore;
}

export function sortStreams(streams: ResolvedStream[], sort: 'quality' | 'reliability' | 'provider'): ResolvedStream[] {
  const copy = [...streams];
  if (sort === 'provider') return copy.sort((a, b) => a.providerName.localeCompare(b.providerName) || b.score - a.score);
  if (sort === 'reliability') return copy.sort((a, b) => b.score - a.score);
  return copy.sort((a, b) => QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality] || b.score - a.score);
}

export function normalizeProviderStreams(provider: { id: string; name: string; healthScore: number }, raw: ProviderStream[], requestedQualities: QualityLabel[], preferLanguages: string[], allowed: boolean): ResolvedStream[] {
  const output: ResolvedStream[] = [];
  for (const stream of dedupeStreams(raw)) {
    if (!allowed) break;
    const url = cleanStreamUrl(stream.url);
    if (!url) continue;
    if (!isSfwResult(provider.name, url) || !isSfwResult(provider.name, `${stream.server ?? ''} ${stream.filename ?? ''}`)) continue;
    const detection = detectQuality(stream.quality, stream.server, stream.filename, url);
    const transport = stream.transport ?? detectTransport(url, stream.quality);
    if (transport === 'embed' || stream.embed) continue;
    const headers: Record<string, string> = {};
    if (stream.headers) {
      for (const [key, value] of Object.entries(stream.headers)) {
        if (/^(host|content-length|connection|transfer-encoding|proxy-connection)$/i.test(key)) continue;
        if (typeof value === 'string' || typeof value === 'number') headers[key] = String(value).slice(0, 2048);
      }
    }
    const score = rankScore({ ...stream, quality: detection.quality, transport }, provider.healthScore, requestedQualities, preferLanguages);
    output.push({
      ...stream,
      url,
      id: `${provider.id}:${transport}:${detection.quality}:${canonicalStreamKey(url)}`,
      providerId: provider.id,
      providerName: provider.name,
      quality: detection.quality,
      transport,
      headers: Object.keys(headers).length ? headers : undefined,
      language: normalizeLanguage(stream.language),
      languages: stream.languages?.map(normalizeLanguage).filter((v): v is string => Boolean(v)),
      score,
      proxied: false,
      playbackUrl: url,
    });
  }
  return output;
}

export const qualityPriority: QualityLabel[] = ['2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', 'auto'];

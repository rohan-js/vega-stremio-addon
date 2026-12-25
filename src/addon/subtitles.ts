import type { AppConfig } from '../config.js';
import type { SafeHttpClient } from '../core/http.js';
import type { MediaRequest, ProviderSubtitle } from '../types.js';
import { normalizeLanguage } from '../core/text.js';

export interface StremioSubtitleOut {
  id: string;
  url: string;
  lang: string;
}

export function normalizeSubtitles(subs: ProviderSubtitle[]): StremioSubtitleOut[] {
  const seen = new Set<string>();
  const out: StremioSubtitleOut[] = [];
  for (const sub of subs) {
    if (!sub || typeof sub.url !== 'string' || !/^https?:\/\//i.test(sub.url) || seen.has(sub.url)) continue;
    seen.add(sub.url);
    out.push({ id: `embedded-${out.length}`, url: sub.url, lang: normalizeLanguage(sub.language) ?? 'eng' });
    if (out.length >= 40) break;
  }
  return out;
}

interface OpenSubtitlesSearchResponse {
  data?: Array<{
    id?: string;
    attributes?: {
      language?: string;
      files?: Array<{ file_id?: number; file_name?: string }>;
    };
  }>;
}

interface OpenSubtitlesDownloadResponse {
  link?: string;
}

const MAX_OPENSUBTITLES_DOWNLOADS = 3;

/**
 * Optional OpenSubtitles REST v1 two-step lookup (/subtitles -> /download).
 * Only enabled when the operator supplies their own API key.
 * No spoofed client headers and no bundled credentials.
 */
export async function fetchOpenSubtitles(
  request: MediaRequest,
  metadata: { tmdbId?: string; imdbId: string; season?: number; episode?: number },
  http: SafeHttpClient,
  config: AppConfig,
  signal?: AbortSignal,
): Promise<StremioSubtitleOut[]> {
  if (!config.openSubtitlesApiKey) return [];
  const params = new URLSearchParams();
  if (metadata.tmdbId) params.set('tmdb_id', metadata.tmdbId);
  else params.set('imdb_id', request.imdbId.replace(/^tt/, ''));
  if (request.type === 'series' && request.season !== undefined && request.episode !== undefined) {
    params.set('season_number', String(request.season));
    params.set('episode_number', String(request.episode));
  }
  params.set('languages', 'en');
  const commonHeaders = {
    'Api-Key': config.openSubtitlesApiKey,
    'User-Agent': 'VegaStreams v2.0.0',
    Accept: 'application/json',
  };
  try {
    const res = await http.getJson<OpenSubtitlesSearchResponse>(
      `https://api.opensubtitles.com/api/v1/subtitles?${params.toString()}`,
      { headers: commonHeaders, timeoutMs: 7000, signal, maxBytes: 1024 * 1024 },
    );
    const candidates: Array<{ id: string; fileId: number; lang: string }> = [];
    const seenFileIds = new Set<number>();
    for (const item of res.data ?? []) {
      const fileId = item.attributes?.files?.find(f => typeof f?.file_id === 'number' && Number.isInteger(f.file_id) && f.file_id > 0)?.file_id;
      if (fileId === undefined || seenFileIds.has(fileId)) continue;
      seenFileIds.add(fileId);
      candidates.push({
        id: `opensubtitles-${item.id ?? fileId}`,
        fileId,
        lang: normalizeLanguage(item.attributes?.language) ?? 'eng',
      });
      if (candidates.length >= MAX_OPENSUBTITLES_DOWNLOADS) break;
    }
    const out: StremioSubtitleOut[] = [];
    for (const candidate of candidates) {
      if (signal?.aborted) break;
      try {
        const dlRes = await http.request('https://api.opensubtitles.com/api/v1/download', {
          method: 'POST',
          headers: { ...commonHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_id: candidate.fileId }),
          timeoutMs: 5000,
          signal,
          maxBytes: 256 * 1024,
        });
        if (dlRes.status === 429) break;
        if (!dlRes.ok) continue;
        const parsed = JSON.parse(dlRes.body.toString('utf8')) as OpenSubtitlesDownloadResponse;
        if (typeof parsed.link === 'string' && /^https:\/\//i.test(parsed.link)) {
          out.push({ id: candidate.id, url: parsed.link, lang: candidate.lang });
        }
      } catch {
        // Individual download link failure should not drop other resolved subtitles.
      }
    }
    return out;
  } catch {
    return [];
  }
}

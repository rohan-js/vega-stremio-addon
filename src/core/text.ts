import type { MediaMetadata, MediaRequest, MediaType } from '../types.js';

const ADULT_GENRES = new Set(['adult', 'porn', 'pornography', 'hentai', 'erotica', 'nsfw', 'xxx']);
const ADULT_TITLE_PATTERN = /\b(porn(?:ography|ographic)?|hentai|xxx|rule\s*34|onlyfans|brazzers|bangbros|naughty\s*america|adult\s*(?:film|movie|video)|erotic(?:a|film|movies?)?)\b/i;
const ADULT_DOMAIN_PATTERN = /(?:^|[^a-z0-9-])(?:pornhub|xhamster|xnxx|redtube|youporn|onlyfans|brazzers|bangbros|spankbang|eporner|hanime|hentaihaven|missav|javhd|chaturbate|stripchat)\./i;

/** Normalize title text for deterministic fuzzy comparisons. */
export function normalizeTitle(value: string | undefined | null): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokens(value: string): string[] {
  return normalizeTitle(value).split(' ').filter(Boolean);
}

function diceCoefficient(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap += 1;
  return (2 * overlap) / (a.size + b.size);
}

function bigrams(value: string): Set<string> {
  const compact = normalizeTitle(value).replace(/ /g, '');
  const out = new Set<string>();
  for (let i = 0; i < compact.length - 1; i += 1) out.add(compact.slice(i, i + 2));
  return out;
}

/**
 * Scores candidate title against the requested title on a 0..1 scale.
 * Handles punctuation, accents, articles, sequels and common release labels conservatively.
 */
export function titleSimilarity(query: string, candidate: string): number {
  const a = normalizeTitle(query).replace(/^(the|a|an)\s+/, '');
  const b = normalizeTitle(candidate).replace(/^(the|a|an)\s+/, '');
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aTokens = new Set(a.split(' '));
  const bTokens = new Set(b.split(' '));
  let score = Math.max(diceCoefficient(aTokens, bTokens) * 0.94, diceCoefficient(bigrams(a), bigrams(b)) * 0.9);
  const compactA = a.replace(/ /g, '');
  const compactB = b.replace(/ /g, '');
  if (compactA === compactB) score = Math.max(score, 0.98);
  // Penalize a shorter title only when it is contained in a clearly longer/sequel-like candidate.
  if (a.length >= 3 && b.includes(a)) {
    const ratio = a.length / b.length;
    const extra = b.slice(b.indexOf(a) + a.length).trim();
    const looksLikeSequel = /^(?:\d+|part|chapter|season|movie|returns?|reloaded|revolutions?|begins|rises|forever|vs)\b/.test(extra);
    if (!looksLikeSequel || ratio > 0.86) score = Math.max(score, 0.8 + ratio * 0.16);
  }
  if (b.length >= 3 && a.includes(b)) {
    const ratio = b.length / a.length;
    const extra = a.slice(a.indexOf(b) + b.length).trim();
    if (!extra || !/^(?:\d+|part|chapter|season|movie)\b/.test(extra)) score = Math.max(score, 0.8 + ratio * 0.16);
  }
  return Math.min(1, Math.max(0, score));
}

export function extractYear(value: unknown): number | undefined {
  const match = String(value ?? '').match(/\b(19[0-9]{2}|20[0-9]{2})\b/);
  return match ? Number(match[1]) : undefined;
}

export function extractSeasonEpisode(text: string): { season?: number; episode?: number } {
  const normalized = String(text ?? '');
  const sxxeyy = normalized.match(/\bS(\d{1,2})\s*[._ -]?\s*E(\d{1,3})\b/i);
  if (sxxeyy) return { season: Number(sxxeyy[1]), episode: Number(sxxeyy[2]) };
  const nxn = normalized.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (nxn) return { season: Number(nxn[1]), episode: Number(nxn[2]) };
  const season = normalized.match(/\bSeason\s*(\d{1,2})\b/i);
  const episode = normalized.match(/\bEpisode\s*(\d{1,3})\b/i);
  if (season || episode) return { season: season ? Number(season[1]) : undefined, episode: episode ? Number(episode[1]) : undefined };
  return {};
}

export function episodeScore(text: string, season: number, episode: number): number {
  const parsed = extractSeasonEpisode(text);
  if (parsed.season === season && parsed.episode === episode) return 1;
  if (parsed.season !== undefined && parsed.season !== season) return 0;
  if (parsed.episode === episode) return 0.72;
  // A plain leading episode number is only accepted after the provider has scoped a season.
  const bare = normalizeTitle(text).match(/^(?:ep(?:isode)?\s*)?(\d{1,3})$/);
  if (bare && Number(bare[1]) === episode) return 0.65;
  return 0;
}

export function yearScore(requested: number | undefined, candidate: number | undefined): number {
  if (requested === undefined || candidate === undefined) return 0.5;
  const diff = Math.abs(requested - candidate);
  if (diff === 0) return 1;
  if (diff === 1) return 0.78;
  if (diff <= 2) return 0.48;
  return 0.05;
}

export function candidateScore(query: { title: string; year?: number }, candidate: { title: string; year?: number }): number {
  return titleSimilarity(query.title, candidate.title) * 0.86 + yearScore(query.year, candidate.year) * 0.14;
}

export function parseStremioId(id: string, type: MediaType): MediaRequest | null {
  const trimmed = String(id ?? '').trim();
  const match = trimmed.match(/^(tt\d{5,12})(?::(\d{1,2}):(\d{1,3}))?$/i);
  if (!match) return null;
  const imdbId = match[1]!.toLowerCase();
  const season = match[2] !== undefined ? Number(match[2]) : undefined;
  const episode = match[3] !== undefined ? Number(match[3]) : undefined;
  if (type === 'series') {
    if (season === undefined || episode === undefined || season < 0 || episode < 1) return null;
  } else if (season !== undefined || episode !== undefined) {
    return null;
  }
  return { type, id: trimmed, imdbId, season, episode };
}

export function mediaMetadataFromCinemeta(meta: Record<string, any>, request: MediaRequest): MediaMetadata {
  const year = extractYear(meta.releaseInfo) ?? extractYear(meta.year) ?? extractYear(meta.released);
  const genres = Array.isArray(meta.genres) ? meta.genres.map(String) : Array.isArray(meta.genre) ? meta.genre.map(String) : [];
  const videos = Array.isArray(meta.videos) ? meta.videos : [];
  let episodeTitle: string | undefined;
  if (request.type === 'series' && request.season !== undefined && request.episode !== undefined) {
    const video = videos.find((v: any) => Number(v.season) === request.season && Number(v.episode) === request.episode);
    if (video?.title) episodeTitle = String(video.title);
  }
  const tmdbRaw = meta.tmdb_id ?? meta.moviedb_id ?? meta.tmdbId;
  const tmdbId = tmdbRaw !== undefined && tmdbRaw !== null && /^\d+$/.test(String(tmdbRaw)) ? String(tmdbRaw) : undefined;
  return {
    imdbId: request.imdbId,
    tmdbId,
    title: String(meta.name ?? meta.original_name ?? request.title ?? '').trim(),
    originalTitle: meta.original_name ? String(meta.original_name) : undefined,
    year,
    type: request.type,
    season: request.season,
    episode: request.episode,
    episodeTitle,
    genres,
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    description: meta.description ? String(meta.description) : undefined,
    poster: meta.poster ? String(meta.poster) : undefined,
    background: meta.background ? String(meta.background) : undefined,
    isAnime: genres.some(g => /anime|animation/i.test(g)) || /anime/i.test(String(meta.type ?? '')),
  };
}

export function isSfwMetadata(metadata: Pick<MediaMetadata, 'title' | 'originalTitle' | 'genres' | 'tags' | 'description'>): boolean {
  if (!metadata || typeof metadata.title !== 'string' || !metadata.title.trim()) return false;
  const genreHit = [...metadata.genres, ...metadata.tags].some(g => ADULT_GENRES.has(normalizeTitle(g)));
  if (genreHit) return false;
  if (ADULT_TITLE_PATTERN.test(metadata.title) || ADULT_TITLE_PATTERN.test(metadata.originalTitle ?? '')) return false;
  // Explicit adult labels only: do not block ordinary romance or drama descriptions.
  if (/\b(?:pornographic|explicit adult|xxx|hentai|18\+\s*only|adult\s+only)\b/i.test(metadata.description ?? '')) return false;
  return true;
}

export function isSfwResult(providerName: string, streamTitleOrUrl: string): boolean {
  if (ADULT_TITLE_PATTERN.test(providerName)) return false;
  try {
    const host = new URL(streamTitleOrUrl).hostname;
    if (ADULT_DOMAIN_PATTERN.test(host)) return false;
  } catch {
    if (ADULT_DOMAIN_PATTERN.test(streamTitleOrUrl)) return false;
  }
  return !ADULT_TITLE_PATTERN.test(streamTitleOrUrl);
}

export function sanitizeUpstreamText(value: string, maxLength = 240): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function resolveUrl(base: string, href: string | undefined | null): string | undefined {
  if (!href) return undefined;
  const raw = href.trim();
  if (!raw || /^(?:javascript|data|blob|file):/i.test(raw)) return undefined;
  try {
    return new URL(raw, base).href;
  } catch {
    return undefined;
  }
}

export function normalizeLanguage(input: string | undefined | null): string | undefined {
  const raw = String(input ?? '').trim().toLowerCase().split(/[-_,]/)[0] ?? '';
  const map: Record<string, string> = {
    english: 'en', eng: 'en', en: 'en', hindi: 'hi', hin: 'hi', hi: 'hi', tamil: 'ta', tam: 'ta', ta: 'ta',
    telugu: 'te', tel: 'te', te: 'te', malayalam: 'ml', mal: 'ml', ml: 'ml', kannada: 'kn', kan: 'kn', kn: 'kn',
    bengali: 'bn', ben: 'bn', bn: 'bn', marathi: 'mr', mar: 'mr', mr: 'mr', punjabi: 'pa', pan: 'pa', pa: 'pa',
    spanish: 'es', spa: 'es', es: 'es', french: 'fr', fra: 'fr', fre: 'fr', fr: 'fr', german: 'de', deu: 'de', ger: 'de', de: 'de',
    italian: 'it', ita: 'it', it: 'it', portuguese: 'pt', por: 'pt', pt: 'pt', turkish: 'tr', tur: 'tr', tr: 'tr',
    arabic: 'ar', ara: 'ar', ar: 'ar', indonesian: 'id', ind: 'id', id: 'id', japanese: 'ja', jpn: 'ja', ja: 'ja',
    korean: 'ko', kor: 'ko', ko: 'ko', russian: 'ru', rus: 'ru', ru: 'ru', chinese: 'zh', zho: 'zh', chi: 'zh', zh: 'zh',
    ukrainian: 'uk', ukr: 'uk', uk: 'uk', polish: 'pl', pol: 'pl', pl: 'pl', dutch: 'nl', nld: 'nl', nl: 'nl',
  };
  return map[raw] ?? (raw.length === 2 || raw.length === 3 ? raw : undefined);
}

export function parseByteSize(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  const match = String(value ?? '').match(/(\d+(?:\.\d+)?)\s*(tb|gb|mb|kb|bytes?)\b/i);
  if (!match) return undefined;
  const unit = match[2]!.toLowerCase();
  const factors: Record<string, number> = { tb: 1024 ** 4, gb: 1024 ** 3, mb: 1024 ** 2, kb: 1024, byte: 1, bytes: 1 };
  return Math.round(Number(match[1]) * (factors[unit] ?? 1));
}

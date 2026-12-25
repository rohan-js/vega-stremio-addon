import { validateUrlSyntax } from '../../core/http.js';
import { cleanStreamUrl, detectQuality } from '../../core/quality.js';
import {
  candidateScore,
  extractYear,
  isSfwMetadata,
  isSfwResult,
  normalizeTitle,
  sanitizeUpstreamText,
} from '../../core/text.js';
import type { Provider, ProviderContext, ProviderDescriptor, ProviderStream } from '../../types.js';

const ARCHIVE_SEARCH_URL = 'https://archive.org/advancedsearch.php';
const ARCHIVE_METADATA_URL = 'https://archive.org/metadata/';
const ARCHIVE_DOWNLOAD_URL = 'https://archive.org/download/';
const NASA_SEARCH_URL = 'https://images-api.nasa.gov/search';
const NASA_ASSET_URL = 'https://images-api.nasa.gov/asset/';

const ARCHIVE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PUBLIC_DOMAIN_LICENSE_PATTERN = /^https?:\/\/(?:www\.)?creativecommons\.org\/publicdomain\/(?:mark|zero)\/1\.0\/?$/i;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const ARCHIVE_MIN_MATCH = 0.68;
const NASA_MIN_MATCH = 0.72;

export const OFFICIAL_PROVIDER_LIMITS = Object.freeze({
  searchMaxBytes: 512 * 1024,
  archiveMetadataMaxBytes: 1024 * 1024,
  nasaAssetMaxBytes: 512 * 1024,
  maxRequestBudgetMs: 9_000,
  defaultRequestBudgetMs: 8_000,
  archiveSearchRows: 10,
  archiveMetadataLookups: 4,
  archiveMaxStreamsPerItem: 4,
  archiveMaxStreams: 12,
  nasaSearchRows: 12,
  nasaAssetLookups: 4,
  nasaMaxStreamsPerItem: 3,
  nasaMaxStreams: 10,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string');
  return [];
}

function safeText(value: string | undefined, maxLength: number): string | undefined {
  if (!value) return undefined;
  const cleaned = sanitizeUpstreamText(value, maxLength);
  return cleaned || undefined;
}

function stripMarkup(value: string): string {
  return value.replace(/<[^>]{0,256}>/g, ' ').replace(/&(?:nbsp|amp|quot|#39|lt|gt);/gi, ' ').replace(/\s+/g, ' ').trim();
}

function directStreamUrl(raw: string): string | undefined {
  const cleaned = cleanStreamUrl(raw);
  if (!cleaned) return undefined;
  try {
    return validateUrlSyntax(cleaned).href;
  } catch {
    return undefined;
  }
}

function budgetFor(ctx: ProviderContext): number {
  const configured = Number.isFinite(ctx.config?.providerStageTimeoutMs)
    ? ctx.config.providerStageTimeoutMs
    : OFFICIAL_PROVIDER_LIMITS.defaultRequestBudgetMs;
  return Math.max(250, Math.min(configured, OFFICIAL_PROVIDER_LIMITS.maxRequestBudgetMs));
}

type JsonRequester = (url: string, maxBytes: number) => Promise<unknown>;

function makeJsonRequester(ctx: ProviderContext, providerId: string, deadline: number): JsonRequester {
  return async (url, maxBytes) => {
    if (ctx.signal.aborted) {
      throw ctx.signal.reason instanceof Error
        ? ctx.signal.reason
        : new Error(`${providerId} request was aborted`);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`${providerId} exceeded its request time budget`);
    const timeoutMs = Math.max(1, remaining);
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
    const response = await ctx.http.request(url, {
      signal,
      timeoutMs,
      maxBytes,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`${providerId} upstream returned HTTP ${response.status}`);
    const text = response.body.toString('utf8').replace(/^\uFEFF/, '');
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new Error(`${providerId} upstream returned invalid JSON`, { cause: error });
    }
  };
}

// ---------------------------------------------------------------------------
// Internet Archive: public-domain / CC0 films only, direct MP4 files only.
// ---------------------------------------------------------------------------

interface ArchiveSearchDoc {
  identifier: string;
  title: string;
  year?: number;
  score: number;
}

interface ArchiveMp4File {
  name: string;
  format: string;
  height?: number;
  original: boolean;
}

function archiveComparableTitle(title: string): string {
  return title
    .replace(/\((?:18|19|20)\d{2}\)/g, ' ')
    .replace(/\[[^\]]{0,120}\]/g, ' ')
    .replace(/^(?:public domain (?:movie|film)|full movie)\s*[-:|]\s*/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function archiveTitleScore(requestTitle: string, requestYear: number | undefined, candidateTitle: string, candidateYear: number | undefined): number {
  const raw = candidateScore({ title: requestTitle, year: requestYear }, { title: candidateTitle, year: candidateYear });
  const comparable = archiveComparableTitle(candidateTitle);
  if (!comparable || comparable === candidateTitle) return raw;
  return Math.max(raw, candidateScore({ title: requestTitle, year: requestYear }, { title: comparable, year: candidateYear }));
}

function archiveSearchUrl(title: string): string | undefined {
  const phrase = normalizeTitle(title).slice(0, 120).trim();
  if (!phrase) return undefined;
  const params = new URLSearchParams();
  params.set('q', `mediatype:movies AND title:("${phrase}") AND licenseurl:*publicdomain*`);
  for (const field of ['identifier', 'title', 'year', 'licenseurl']) params.append('fl[]', field);
  params.set('rows', String(OFFICIAL_PROVIDER_LIMITS.archiveSearchRows));
  params.set('page', '1');
  params.set('output', 'json');
  return `${ARCHIVE_SEARCH_URL}?${params.toString()}`;
}

function parseArchiveSearch(raw: unknown, title: string, year: number | undefined): ArchiveSearchDoc[] {
  if (!isRecord(raw) || !isRecord(raw.response) || !Array.isArray(raw.response.docs)) {
    throw new Error('Internet Archive advanced search returned a malformed response');
  }
  const docs: ArchiveSearchDoc[] = [];
  for (const item of raw.response.docs) {
    if (!isRecord(item) || typeof item.identifier !== 'string' || !ARCHIVE_ID_PATTERN.test(item.identifier)) continue;
    if (item.licenseurl !== undefined) {
      const licenseUrls = stringList(item.licenseurl);
      if (licenseUrls.length === 0 || !licenseUrls.every(value => PUBLIC_DOMAIN_LICENSE_PATTERN.test(value.trim()))) continue;
    }
    if (typeof item.title !== 'string') continue;
    const docTitle = stripMarkup(item.title).slice(0, 1024);
    if (!docTitle || !isSfwResult('Internet Archive', docTitle)) continue;
    // Ignore trailer/teaser-only uploads; this provider is for complete public-domain films/videos.
    if (/\b(?:trailers?|teasers?|excerpts?|samples?)\b/i.test(docTitle)) continue;
    const candidateYear = extractYear(item.year);
    if (year !== undefined && candidateYear !== undefined && Math.abs(year - candidateYear) > 1) continue;
    const score = archiveTitleScore(title, year, docTitle, candidateYear);
    if (score < ARCHIVE_MIN_MATCH) continue;
    docs.push({ identifier: item.identifier, title: docTitle, ...(candidateYear !== undefined ? { year: candidateYear } : {}), score });
  }
  docs.sort((a, b) => b.score - a.score || a.identifier.localeCompare(b.identifier));
  return docs.slice(0, OFFICIAL_PROVIDER_LIMITS.archiveMetadataLookups);
}

function archiveMetadataIsSfw(meta: Record<string, unknown>): boolean {
  const title = stripMarkup(stringList(meta.title).join(' ')).slice(0, 1024);
  if (!title || !isSfwResult('Internet Archive', title)) return false;
  if (/\b(?:trailers?|teasers?|excerpts?|samples?)\b/i.test(title)) return false;
  const description = stripMarkup(stringList(meta.description).join(' ')).slice(0, 8192);
  const subjects = stringList(meta.subject).map(value => value.slice(0, 256));
  const collections = stringList(meta.collection).map(value => value.slice(0, 256));
  const genres = [...subjects, ...collections];
  if (
    !isSfwMetadata({
      title,
      originalTitle: stringList(meta.originaltitle ?? meta.original_title).join(' ').slice(0, 1024),
      genres,
      tags: subjects,
      description,
    })
  ) {
    return false;
  }
  for (const text of [title, description, subjects.join(' '), collections.join(' ')]) {
    if (text && !isSfwResult('Internet Archive', text)) return false;
  }
  return true;
}

function parseArchiveMp4Files(rawFiles: unknown): ArchiveMp4File[] {
  if (!Array.isArray(rawFiles)) return [];
  const seen = new Set<string>();
  const files: ArchiveMp4File[] = [];
  for (const item of rawFiles) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    const name = item.name;
    if (name.length > 512 || name.includes('\\') || CONTROL_CHARACTER_PATTERN.test(name)) continue;
    const segments = name.split('/');
    if (
      segments.some(segment => {
        if (!segment || segment === '.' || segment === '..') return true;
        try {
          const decoded = decodeURIComponent(segment);
          return !decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\') || CONTROL_CHARACTER_PATTERN.test(decoded);
        } catch {
          return false;
        }
      })
    ) {
      continue;
    }
    if (!/\.mp4$/i.test(name) || seen.has(name)) continue;
    if (item.private === true || item.private === 'true') continue;
    const baseName = segments[segments.length - 1]!.toLowerCase();
    if (/(?:^|[._ -])(?:samples?|trailers?|teasers?|previews?)(?:[._ -]|\d*\.mp4$)/i.test(baseName)) continue;
    const format = typeof item.format === 'string' ? item.format.slice(0, 128) : '';
    const heightNumber = Number(item.height);
    const height = Number.isFinite(heightNumber) && heightNumber > 0 ? heightNumber : undefined;
    seen.add(name);
    files.push({ name, format, original: item.source === 'original', ...(height !== undefined ? { height } : {}) });
  }
  files.sort(
    (a, b) =>
      (b.height ?? 0) - (a.height ?? 0) ||
      Number(b.original) - Number(a.original) ||
      (b.format.toLowerCase() === 'h.264' ? 1 : 0) - (a.format.toLowerCase() === 'h.264' ? 1 : 0) ||
      a.name.localeCompare(b.name),
  );
  return files.slice(0, OFFICIAL_PROVIDER_LIMITS.archiveMaxStreamsPerItem);
}

function archiveStreamUrl(identifier: string, fileName: string): string | undefined {
  try {
    const encodedPath = fileName.split('/').map(segment => encodeURIComponent(segment)).join('/');
    return directStreamUrl(`${ARCHIVE_DOWNLOAD_URL}${encodeURIComponent(identifier)}/${encodedPath}`);
  } catch {
    return undefined;
  }
}

function archiveStreamsFromMetadata(raw: unknown, doc: ArchiveSearchDoc, requestTitle: string, requestYear: number | undefined): ProviderStream[] {
  if (!isRecord(raw) || !isRecord(raw.metadata)) return [];
  if (raw.is_dark === true || raw.is_dark === 'true') return [];
  const meta = raw.metadata;
  if (typeof meta.identifier === 'string' && meta.identifier !== doc.identifier) return [];
  if (typeof meta.mediatype === 'string' && meta.mediatype.toLowerCase() !== 'movies') return [];
  if (meta['access-restricted-item'] === true || meta['access-restricted-item'] === 'true') return [];
  if (typeof meta.licenseurl !== 'string' || !PUBLIC_DOMAIN_LICENSE_PATTERN.test(meta.licenseurl.trim())) return [];
  if (!archiveMetadataIsSfw(meta)) return [];

  const metaTitle = stripMarkup(stringList(meta.title).join(' ')).slice(0, 1024) || doc.title;
  const metaYear = extractYear(meta.year) ?? extractYear(meta.date) ?? doc.year;
  if (requestYear !== undefined && metaYear !== undefined && Math.abs(requestYear - metaYear) > 1) return [];
  if (archiveTitleScore(requestTitle, requestYear, metaTitle, metaYear) < ARCHIVE_MIN_MATCH) return [];
  if (!isSfwResult('Internet Archive', metaTitle)) return [];

  const streams: ProviderStream[] = [];
  for (const file of parseArchiveMp4Files(raw.files)) {
    const url = archiveStreamUrl(doc.identifier, file.name);
    if (!url || !isSfwResult('Internet Archive', url)) continue;
    const fileName = file.name.split('/').pop() ?? file.name;
    const cleanedName = safeText(fileName, 240);
    if (!cleanedName || !isSfwResult('Internet Archive', cleanedName)) continue;
    const quality = detectQuality(cleanedName, file.format);
    streams.push({
      url,
      server: 'Internet Archive · Public Domain',
      transport: 'mp4',
      filename: cleanedName,
      confidence: 0.55,
      ...(quality.confident && quality.quality !== 'auto' ? { quality: quality.quality } : {}),
    });
  }
  return streams;
}

async function resolveInternetArchive(ctx: ProviderContext): Promise<ProviderStream[]> {
  if (ctx.request.type !== 'movie') return [];
  if (ctx.metadata && !isSfwMetadata(ctx.metadata)) return [];
  if (!isSfwResult('Internet Archive', `${ctx.metadata?.title ?? ''} ${ctx.metadata?.originalTitle ?? ''}`)) return [];
  const metadata = ctx.metadata;
  const requestTitles = [metadata?.title, ctx.request.title, metadata?.originalTitle]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map(value => value.trim());
  const requestTitle = requestTitles[0];
  if (!requestTitle || !isSfwResult('Internet Archive', requestTitle)) return [];
  const requestYear = ctx.request.year ?? metadata?.year;
  const firstSearchUrl = archiveSearchUrl(requestTitle);
  if (!firstSearchUrl) return [];

  const requestJson = makeJsonRequester(ctx, 'native.internet-archive', Date.now() + budgetFor(ctx));
  const searchRaw = await requestJson(firstSearchUrl, OFFICIAL_PROVIDER_LIMITS.searchMaxBytes);
  const docs = parseArchiveSearch(searchRaw, requestTitle, requestYear);
  if (docs.length === 0) return [];

  const settled = await Promise.allSettled(
    docs.map(async doc => {
      const raw = await requestJson(`${ARCHIVE_METADATA_URL}${encodeURIComponent(doc.identifier)}`, OFFICIAL_PROVIDER_LIMITS.archiveMetadataMaxBytes);
      return archiveStreamsFromMetadata(raw, doc, requestTitle, requestYear);
    }),
  );
  if (settled.every(result => result.status === 'rejected')) {
    const first = settled[0];
    if (first?.status === 'rejected') throw first.reason;
  }

  const output: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const stream of result.value) {
      if (output.length >= OFFICIAL_PROVIDER_LIMITS.archiveMaxStreams) return output;
      if (seen.has(stream.url)) continue;
      seen.add(stream.url);
      output.push(stream);
    }
  }
  return output;
}

// ---------------------------------------------------------------------------
// NASA Images: official video search, direct MP4 assets only.
// ---------------------------------------------------------------------------

interface NasaCandidate {
  nasaId: string;
  title: string;
  description: string;
  year?: number;
  score: number;
}

function nasaSearchUrl(title: string): string | undefined {
  const phrase = normalizeTitle(title).slice(0, 120).trim();
  if (!phrase) return undefined;
  const params = new URLSearchParams();
  params.set('q', phrase);
  params.set('media_type', 'video');
  params.set('page_size', String(OFFICIAL_PROVIDER_LIMITS.nasaSearchRows));
  return `${NASA_SEARCH_URL}?${params.toString()}`;
}

function parseNasaSearch(raw: unknown, requestTitle: string, requestYear: number | undefined): NasaCandidate[] {
  if (!isRecord(raw) || !isRecord(raw.collection) || !Array.isArray(raw.collection.items)) {
    throw new Error('NASA Images search returned a malformed response');
  }
  const candidates: NasaCandidate[] = [];
  for (const item of raw.collection.items) {
    if (!isRecord(item) || !Array.isArray(item.data)) continue;
    const data = item.data.find(isRecord);
    if (!data || data.media_type !== 'video') continue;
    if (typeof data.nasa_id !== 'string') continue;
    const nasaId = data.nasa_id.trim();
    if (!nasaId || nasaId.length > 300 || nasaId === '.' || nasaId === '..' || nasaId.includes('/') || nasaId.includes('\\') || CONTROL_CHARACTER_PATTERN.test(nasaId)) {
      continue;
    }
    if (typeof data.title !== 'string') continue;
    const title = stripMarkup(data.title).slice(0, 1024);
    if (!title || !isSfwResult('NASA Images', title)) continue;
    const description = stripMarkup(typeof data.description === 'string' ? data.description : '').slice(0, 8192);
    const keywords = stringList(data.keywords).map(value => value.slice(0, 256));
    if (description && !isSfwResult('NASA Images', description)) continue;
    if (
      !isSfwMetadata({
        title,
        genres: keywords,
        tags: keywords,
        description,
      })
    ) {
      continue;
    }
    const year = extractYear(data.date_created);
    if (requestYear !== undefined && year !== undefined && Math.abs(requestYear - year) > 1) continue;
    const score = candidateScore({ title: requestTitle, year: requestYear }, { title, year });
    if (score < NASA_MIN_MATCH) continue;
    candidates.push({
      nasaId,
      title,
      description,
      score,
      ...(year !== undefined ? { year } : {}),
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.nasaId.localeCompare(b.nasaId));
  return candidates.slice(0, OFFICIAL_PROVIDER_LIMITS.nasaAssetLookups);
}

function normalizeNasaAssetHref(rawHref: string): string | undefined {
  let url: URL;
  try {
    url = new URL(rawHref.trim());
  } catch {
    return undefined;
  }
  // NASA's asset index historically advertises http:// links; the same CDN serves HTTPS.
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password) return undefined;
  if (url.port && url.port !== '443') return undefined;
  if (url.hostname.toLowerCase() !== 'images-assets.nasa.gov') return undefined;
  if (CONTROL_CHARACTER_PATTERN.test(url.pathname) || !/\.mp4$/i.test(url.pathname)) return undefined;
  const baseName = url.pathname.split('/').pop() ?? '';
  if (/~(?:mobile|preview)\.mp4$/i.test(baseName)) return undefined;
  if (/(?:^|[._ -])(?:samples?|trailers?|teasers?|previews?)(?:[._ -]|\d*\.mp4$)/i.test(baseName)) return undefined;
  return directStreamUrl(url.href);
}

function nasaVariantRank(url: string): number {
  let baseName = '';
  try {
    baseName = new URL(url).pathname.split('/').pop()?.toLowerCase() ?? '';
  } catch {
    return 99;
  }
  if (baseName.includes('~orig.mp4')) return 0;
  if (baseName.includes('~large.mp4')) return 1;
  if (baseName.includes('~medium.mp4')) return 2;
  if (baseName.includes('~small.mp4')) return 3;
  return 10;
}

function parseNasaAsset(raw: unknown): string[] {
  if (!isRecord(raw) || !isRecord(raw.collection) || !Array.isArray(raw.collection.items)) {
    throw new Error('NASA Images asset response is malformed');
  }
  const hrefs = new Set<string>();
  for (const item of raw.collection.items) {
    if (!isRecord(item) || typeof item.href !== 'string') continue;
    const href = normalizeNasaAssetHref(item.href);
    if (href) hrefs.add(href);
  }
  return [...hrefs].sort((a, b) => nasaVariantRank(a) - nasaVariantRank(b) || a.localeCompare(b));
}

function nasaFileName(url: string, fallback: string): string {
  try {
    const baseName = new URL(url).pathname.split('/').pop() ?? '';
    let decoded = baseName;
    try {
      decoded = decodeURIComponent(baseName);
    } catch {
      decoded = baseName;
    }
    return safeText(decoded, 180) ?? safeText(fallback, 180) ?? 'NASA video.mp4';
  } catch {
    return safeText(fallback, 180) ?? 'NASA video.mp4';
  }
}

function nasaStreamsFromAsset(raw: unknown, candidate: NasaCandidate): ProviderStream[] {
  const urls = parseNasaAsset(raw);
  const streams: ProviderStream[] = [];
  for (const url of urls) {
    if (streams.length >= OFFICIAL_PROVIDER_LIMITS.nasaMaxStreamsPerItem) break;
    if (!isSfwResult('NASA Images', url) || !isSfwResult('NASA Images', candidate.title)) continue;
    const fileName = nasaFileName(url, `${candidate.nasaId}.mp4`);
    if (!isSfwResult('NASA Images', fileName)) continue;
    const quality = detectQuality(fileName);
    const server = safeText(`NASA Images · ${candidate.title}`, 120) ?? 'NASA Images';
    streams.push({
      url,
      server,
      transport: 'mp4',
      filename: fileName,
      confidence: 0.5,
      ...(quality.confident && quality.quality !== 'auto' ? { quality: quality.quality } : {}),
    });
  }
  return streams;
}

async function resolveNasaImages(ctx: ProviderContext): Promise<ProviderStream[]> {
  if (ctx.request.type !== 'movie') return [];
  if (ctx.metadata && !isSfwMetadata(ctx.metadata)) return [];
  if (!isSfwResult('NASA Images', `${ctx.metadata?.title ?? ''} ${ctx.metadata?.originalTitle ?? ''}`)) return [];
  const metadata = ctx.metadata;
  const requestTitle = [metadata?.title, ctx.request.title, metadata?.originalTitle]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim();
  if (!requestTitle || !isSfwResult('NASA Images', requestTitle)) return [];
  const requestYear = ctx.request.year ?? metadata?.year;
  const url = nasaSearchUrl(requestTitle);
  if (!url) return [];

  const requestJson = makeJsonRequester(ctx, 'native.nasa-images', Date.now() + budgetFor(ctx));
  const searchRaw = await requestJson(url, OFFICIAL_PROVIDER_LIMITS.searchMaxBytes);
  const candidates = parseNasaSearch(searchRaw, requestTitle, requestYear);
  if (candidates.length === 0) return [];

  const settled = await Promise.allSettled(
    candidates.map(async candidate => {
      const raw = await requestJson(`${NASA_ASSET_URL}${encodeURIComponent(candidate.nasaId)}`, OFFICIAL_PROVIDER_LIMITS.nasaAssetMaxBytes);
      return nasaStreamsFromAsset(raw, candidate);
    }),
  );
  if (settled.every(result => result.status === 'rejected')) {
    const first = settled[0];
    if (first?.status === 'rejected') throw first.reason;
  }

  const output: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const stream of result.value) {
      if (output.length >= OFFICIAL_PROVIDER_LIMITS.nasaMaxStreams) return output;
      if (seen.has(stream.url)) continue;
      seen.add(stream.url);
      output.push(stream);
    }
  }
  return output;
}

export const internetArchiveDescriptor: ProviderDescriptor = {
  id: 'native.internet-archive',
  name: 'Internet Archive',
  description:
    'Public-domain and CC0 films from the Internet Archive. Searches the official advanced search API for mediatype:movies and returns direct MP4 files from item metadata.',
  ecosystems: ['native'],
  languages: ['en'],
  regions: ['global'],
  capabilities: ['movie'],
  mediaTypes: ['movie'],
  provenance: {
    repository: 'https://archive.org/developers/',
    paths: ['advancedsearch.php', 'metadata/{identifier}', 'download/{identifier}/{file}'],
    license: 'GPL-3.0-or-later',
    adapter: 'native',
  },
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25T00:00:00Z',
    notes:
      'Only items explicitly marked Creative Commons Public Domain Mark or CC0 via licenseurl are returned. Metadata title, description, subjects and collections are screened with isSfwMetadata/isSfwResult; access-restricted items, trailers and non-public files are skipped.',
  },
  probeTitles: [{ title: 'His Girl Friday', year: 1940, imdbId: 'tt0032599', type: 'movie' }],
};

export const nasaImagesDescriptor: ProviderDescriptor = {
  id: 'native.nasa-images',
  name: 'NASA Images',
  description:
    'Official NASA Image and Video Library video content. Searches NASA Images for matching videos and returns direct MP4 assets hosted on images-assets.nasa.gov.',
  ecosystems: ['native'],
  languages: ['en'],
  regions: ['global'],
  capabilities: ['movie'],
  mediaTypes: ['movie'],
  provenance: {
    repository: 'https://images.nasa.gov',
    paths: ['https://images-api.nasa.gov/search', 'https://images-api.nasa.gov/asset/{nasa_id}'],
    license: 'GPL-3.0-or-later',
    adapter: 'native',
  },
  sfw: {
    reviewed: true,
    approved: true,
    reviewedAt: '2026-12-25T00:00:00Z',
    notes:
      'Official NASA Images API only, with video results title/year matched and metadata screened by isSfwMetadata/isSfwResult. Only direct MP4 assets on images-assets.nasa.gov are returned; mobile/preview variants, trailers and samples are skipped.',
  },
  probeTitles: [{ title: 'We Are Going', year: 2019, type: 'movie' }],
};

export const internetArchiveProvider: Provider = {
  descriptor: internetArchiveDescriptor,
  resolve: resolveInternetArchive,
};

export const nasaImagesProvider: Provider = {
  descriptor: nasaImagesDescriptor,
  resolve: resolveNasaImages,
};

/** Explicitly reviewed official public providers, ready for registry integration. */
export const officialProviders: Provider[] = [internetArchiveProvider, nasaImagesProvider];

import { validateUrlSyntax } from '../../core/http.js';
import { cleanStreamUrl, detectTransport } from '../../core/quality.js';
import {
  MAX_GUEST_MODULE_BYTES,
  QuickJsSandbox,
  SandboxError,
  redactSandboxText,
  type GuestCallRequest,
  type GuestCallStyle,
  type GuestTypeFormat,
  type QuickJsSandboxLimits,
} from '../../core/quickjs-sandbox.js';
import {
  isSfwMetadata,
  isSfwResult,
  normalizeLanguage,
  parseByteSize,
  sanitizeUpstreamText,
} from '../../core/text.js';
import type {
  Provider,
  ProviderContext,
  ProviderDescriptor,
  ProviderStream,
  ProviderSubtitle,
  StreamTransport,
} from '../../types.js';

export const MAX_ADAPTER_STREAMS = 40;
const MAX_ADAPTER_SUBTITLES = 16;
const MAX_ADAPTER_HEADERS = 16;
const MAX_HEADER_NAME_LENGTH = 96;
const MAX_HEADER_VALUE_LENGTH = 2048;
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const BLOCKED_STREAM_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'cookie',
  'set-cookie',
  'keep-alive',
  'expect',
  'http2-settings',
]);
const VALID_TRANSPORTS = new Set<StreamTransport>(['hls', 'dash', 'mp4', 'mkv', 'webm', 'embed', 'unknown']);

export interface QuickJsProviderOptions {
  descriptor: ProviderDescriptor;
  /** Plain readable CommonJS guest source code (<= MAX_GUEST_MODULE_BYTES). */
  moduleSource: string;
  /** Optional QuickJS sandbox limit overrides. */
  limits?: Partial<QuickJsSandboxLimits>;
  /** Guest invocation style; defaults to `'object'`. */
  callStyle?: GuestCallStyle;
  /** Guest request `type` format; defaults to `'stremio'`. */
  typeFormat?: GuestTypeFormat;
  /** Hard cap on returned streams (clamped to 1..40, defaults to 40). */
  maxStreams?: number;
  /** Optional pre-flight guard for providers that require e.g. a TMDB id. */
  canHandle?: (ctx: ProviderContext) => boolean;
}

export class QuickJsAdapterError extends Error {
  readonly providerId: string;
  readonly code: SandboxError['code'];

  constructor(providerId: string, code: SandboxError['code'], message: string) {
    super(message);
    this.name = 'QuickJsAdapterError';
    this.providerId = providerId;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampMaxStreams(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return MAX_ADAPTER_STREAMS;
  return Math.min(MAX_ADAPTER_STREAMS, Math.max(1, Math.floor(value)));
}

function sanitizeHeaders(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (count >= MAX_ADAPTER_HEADERS) break;
    if (typeof rawValue !== 'string' && typeof rawValue !== 'number') continue;
    const key = rawKey.trim().toLowerCase();
    if (!key || key.length > MAX_HEADER_NAME_LENGTH || !HEADER_NAME_PATTERN.test(key)) continue;
    if (BLOCKED_STREAM_HEADERS.has(key)) continue;
    const value = String(rawValue).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (!value) continue;
    out[key] = value.slice(0, MAX_HEADER_VALUE_LENGTH);
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function normalizeSubtitleFormat(raw: unknown, url: string): ProviderSubtitle['format'] {
  const hint = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (hint === 'srt' || hint === 'vtt' || hint === 'ass') return hint;
  if (/\.vtt(?:\b|$|\?)/i.test(url)) return 'vtt';
  if (/\.srt(?:\b|$|\?)/i.test(url)) return 'srt';
  if (/\.ass(?:\b|$|\?)/i.test(url)) return 'ass';
  return 'unknown';
}

function sanitizeSubtitles(raw: unknown, providerName: string): ProviderSubtitle[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ProviderSubtitle[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ADAPTER_SUBTITLES) break;
    if (!isRecord(item) || typeof item.url !== 'string') continue;
    const url = cleanStreamUrl(item.url);
    if (!url) continue;
    try {
      validateUrlSyntax(url);
    } catch {
      continue;
    }
    const label = typeof item.label === 'string' ? sanitizeUpstreamText(item.label, 80) : undefined;
    if (!isSfwResult(providerName, url) || !isSfwResult(providerName, label ?? '')) continue;
    const language = normalizeLanguage(typeof item.language === 'string' ? item.language : typeof item.lang === 'string' ? item.lang : label) ?? 'und';
    out.push({
      language,
      url,
      ...(label ? { label } : {}),
      format: normalizeSubtitleFormat(item.format, url),
    });
  }
  return out.length > 0 ? out : undefined;
}

function resolveTransport(raw: Record<string, unknown>, url: string): StreamTransport {
  const candidates = [raw.transport, raw.type, raw.format];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const lower = candidate.trim().toLowerCase();
    if (lower === 'm3u8' || lower === 'hls') return 'hls';
    if (lower === 'mpd' || lower === 'dash') return 'dash';
    if (VALID_TRANSPORTS.has(lower as StreamTransport)) return lower as StreamTransport;
  }
  const qualityHint = typeof raw.quality === 'string' ? raw.quality : undefined;
  return detectTransport(url, qualityHint);
}

function extractRawStreamList(value: unknown): unknown[] | null {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.streams)) return value.streams;
  return null;
}

function mapGuestStream(raw: unknown, providerName: string): ProviderStream | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.url !== 'string') return null;

  const cleanedUrl = cleanStreamUrl(raw.url);
  if (!cleanedUrl) return null;
  try {
    validateUrlSyntax(cleanedUrl);
  } catch {
    return null;
  }

  const rawServer = typeof raw.server === 'string'
    ? raw.server
    : typeof raw.name === 'string'
      ? raw.name
      : typeof raw.title === 'string'
        ? raw.title
        : undefined;
  const server = rawServer ? sanitizeUpstreamText(rawServer, 120) : undefined;
  const rawTitle = typeof raw.title === 'string' ? sanitizeUpstreamText(raw.title, 180) : '';
  const rawName = typeof raw.name === 'string' ? sanitizeUpstreamText(raw.name, 120) : '';
  const filename = typeof raw.filename === 'string' ? sanitizeUpstreamText(raw.filename, 180) : undefined;
  const quality = typeof raw.quality === 'string' ? sanitizeUpstreamText(raw.quality, 40) : undefined;

  if (
    !isSfwResult(providerName, cleanedUrl) ||
    !isSfwResult(providerName, `${server ?? ''} ${rawName} ${rawTitle} ${filename ?? ''}`)
  ) {
    return null;
  }

  const headers = sanitizeHeaders(raw.headers);
  const subtitles = sanitizeSubtitles(raw.subtitles, providerName);
  const transport = resolveTransport(raw, cleanedUrl);
  const language = normalizeLanguage(typeof raw.language === 'string' ? raw.language : typeof raw.lang === 'string' ? raw.lang : undefined);
  const languages = Array.isArray(raw.languages)
    ? raw.languages
        .filter((v): v is string => typeof v === 'string')
        .map(v => normalizeLanguage(v))
        .filter((v): v is string => Boolean(v))
    : undefined;
  const sizeBytes = parseByteSize(raw.sizeBytes ?? raw.size);

  const mapped: ProviderStream = {
    url: cleanedUrl,
    transport,
  };
  if (server) mapped.server = server;
  if (quality) mapped.quality = quality;
  if (headers) mapped.headers = headers;
  if (subtitles) mapped.subtitles = subtitles;
  if (language) mapped.language = language;
  if (languages && languages.length > 0) mapped.languages = languages;
  if (filename) mapped.filename = filename;
  if (sizeBytes !== undefined) mapped.sizeBytes = sizeBytes;
  if (raw.embed === true) mapped.embed = true;

  return mapped;
}

function buildGuestRequest(ctx: ProviderContext): GuestCallRequest {
  const { metadata, request } = ctx;
  return {
    title: metadata.title || request.title,
    type: request.type,
    year: metadata.year ?? request.year,
    imdbId: metadata.imdbId || request.imdbId,
    tmdbId: metadata.tmdbId ?? request.tmdbId,
    season: request.type === 'series' ? (request.season ?? metadata.season) : undefined,
    episode: request.type === 'series' ? (request.episode ?? metadata.episode) : undefined,
  };
}

/**
 * Wraps a plain CommonJS guest module inside the QuickJS-WASM sandbox and exposes it as a Vega Provider.
 *
 * Security invariants:
 *  - Refuses to execute unless `descriptor.sfw.reviewed && descriptor.sfw.approved`.
 *  - Runs `isSfwMetadata(ctx.metadata)` before launching guest JS.
 *  - Runs `cleanStreamUrl`, `validateUrlSyntax`, and `isSfwResult` on every returned stream & subtitle URL.
 *  - Never falls back to `node:vm`, `new Function`, or `eval`.
 */
export function createQuickJsProvider(options: QuickJsProviderOptions): Provider {
  const { descriptor, moduleSource } = options;
  if (!descriptor || typeof descriptor.id !== 'string' || !descriptor.id.trim()) {
    throw new Error('createQuickJsProvider requires a descriptor with a valid id');
  }
  if (typeof moduleSource !== 'string' || moduleSource.trim().length === 0) {
    throw new Error(`createQuickJsProvider(${descriptor.id}) requires non-empty moduleSource`);
  }
  if (Buffer.byteLength(moduleSource, 'utf8') > MAX_GUEST_MODULE_BYTES) {
    throw new SandboxError(
      'SANDBOX_SOURCE_TOO_LARGE',
      `Guest module ${descriptor.id} exceeds ${MAX_GUEST_MODULE_BYTES} byte limit`,
    );
  }

  const maxStreams = clampMaxStreams(options.maxStreams);
  const callStyle: GuestCallStyle = options.callStyle ?? 'object';
  const typeFormat: GuestTypeFormat = options.typeFormat ?? 'stremio';

  return {
    descriptor,
    async resolve(ctx: ProviderContext): Promise<ProviderStream[]> {
      // Fail closed on unreviewed or unapproved SFW descriptors.
      if (!descriptor.sfw.reviewed || !descriptor.sfw.approved) {
        return [];
      }
      if (!descriptor.mediaTypes.includes(ctx.request.type)) {
        return [];
      }
      // Block NSFW metadata before booting the QuickJS-WASM runtime.
      if (!isSfwMetadata(ctx.metadata)) {
        return [];
      }
      if (options.canHandle && !options.canHandle(ctx)) {
        return [];
      }

      const stageTimeout = Number.isFinite(ctx.config?.providerStageTimeoutMs) && ctx.config.providerStageTimeoutMs > 0
        ? ctx.config.providerStageTimeoutMs
        : undefined;
      const requestedTimeout = options.limits?.timeoutMs;
      const effectiveTimeoutMs = requestedTimeout !== undefined && stageTimeout !== undefined
        ? Math.min(requestedTimeout, stageTimeout)
        : (requestedTimeout ?? stageTimeout);

      const sandbox = new QuickJsSandbox({
        http: ctx.http,
        limits: {
          ...options.limits,
          ...(effectiveTimeoutMs !== undefined ? { timeoutMs: effectiveTimeoutMs } : {}),
        },
      });

      let guestValue: unknown;
      try {
        const result = await sandbox.runGuest<unknown>(moduleSource, buildGuestRequest(ctx), {
          signal: ctx.signal,
          callStyle,
          typeFormat,
        });
        guestValue = result.value;
      } catch (error) {
        if (error instanceof SandboxError) {
          throw new QuickJsAdapterError(
            descriptor.id,
            error.code,
            redactSandboxText(error.message, 240) || `Sandbox error (${error.code})`,
          );
        }
        throw new QuickJsAdapterError(
          descriptor.id,
          'SANDBOX_EXECUTION',
          `Sandboxed provider ${descriptor.id} failed`,
        );
      }

      const rawList = extractRawStreamList(guestValue);
      if (!rawList || rawList.length === 0) {
        return [];
      }

      const streams: ProviderStream[] = [];
      for (const entry of rawList) {
        if (streams.length >= maxStreams) break;
        const mapped = mapGuestStream(entry, descriptor.name);
        if (mapped) streams.push(mapped);
      }
      return streams;
    },
  };
}

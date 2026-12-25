import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { validateUrlSyntax } from '../../core/http.js';
import { cleanStreamUrl, detectTransport } from '../../core/quality.js';
import { isSfwResult, sanitizeUpstreamText } from '../../core/text.js';
import type {
  Provider,
  ProviderContext,
  ProviderDescriptor,
  ProviderLicense,
  ProviderStream,
  StreamTransport,
} from '../../types.js';

export const FEDERATION_LICENSE_VALUES = [
  'GPL-3.0-or-later',
  'GPL-3.0-only',
  'MIT',
  'Apache-2.0',
  'ISC',
  'AGPL-3.0-only',
  'unlicensed',
  'unknown',
] as const satisfies readonly ProviderLicense[];

const FEDERATION_TARGET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;
const ISO_REVIEW_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/;
const STREAM_ID_PATTERN = /^[^\u0000-\u0020\u007f]{1,256}$/;

function isHttpsUrl(value: string): boolean {
  try {
    const url = validateUrlSyntax(value);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    validateUrlSyntax(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Operator-editable target entries are metadata and review state only. The endpoint URLs and
 * license must match an entry in the hard-pinned allowlist before a provider can be constructed.
 */
export const federationTargetSchema = z
  .object({
    id: z.string().regex(FEDERATION_TARGET_ID_PATTERN, 'Target id must be lower-case letters, digits or hyphens'),
    name: z.string().trim().min(1).max(80),
    manifestUrl: z.string().max(2048).refine(isHttpsUrl, 'manifestUrl must be a public credential-free https URL'),
    baseUrl: z
      .string()
      .max(2048)
      .refine(value => normalizedEndpoint(value, 'base') !== undefined, 'baseUrl must be a public credential-free https URL without a query string'),
    enabledByDefault: z.boolean(),
    license: z.enum(FEDERATION_LICENSE_VALUES),
    sfw: z
      .object({
        reviewed: z.boolean(),
        approved: z.boolean(),
        reviewedAt: z.string().regex(ISO_REVIEW_DATE_PATTERN, 'reviewedAt must be an ISO date or UTC timestamp'),
        notes: z.string().trim().min(1).max(1000),
      })
      .strict(),
  })
  .strict();

export const federationConfigSchema = z
  .object({
    version: z.literal(1),
    targets: z.array(federationTargetSchema).max(32),
  })
  .strict()
  .superRefine((value, issueContext) => {
    const seen = new Set<string>();
    value.targets.forEach((target, index) => {
      if (seen.has(target.id)) {
        issueContext.addIssue({ code: 'custom', message: `Duplicate federation target id: ${target.id}`, path: ['targets', index, 'id'] });
      }
      seen.add(target.id);
    });
  });

export type FederationTarget = z.infer<typeof federationTargetSchema>;
export type FederationConfig = z.infer<typeof federationConfigSchema>;

export interface PinnedFederationTarget {
  readonly id: string;
  readonly manifestUrl: string;
  readonly baseUrl: string;
  readonly repository: string;
  readonly license: ProviderLicense;
  readonly commit?: string;
  readonly paths?: readonly string[];
}

/**
 * The only endpoints the federation adapter is ever allowed to call.
 *
 * Intentionally empty after the 2026-12-25 live review:
 * - webstreamr/webstreamr is MIT and archived; its donated public instance is retired and serves
 *   an HTML deprecation notice (not a Stremio manifest).
 * - piholo/SelfStream and Gujjugaming2k/moviebox-addons-stremio expose or depend on third-party
 *   scraper/CDN infrastructure with no clear content licence and no SFW legal stream evidence.
 *
 * To add a target: append a hard-pinned entry here in the same reviewed change as the matching
 * config/federation.json entry, after verifying the live manifest and SFW VOD-only streams.
 */
export const PINNED_FEDERATION_TARGETS: readonly PinnedFederationTarget[] = Object.freeze([]);

export type FederationErrorCode =
  | 'UNPINNED_TARGET'
  | 'INVALID_PIN'
  | 'UNREVIEWED_TARGET'
  | 'INVALID_MANIFEST'
  | 'MALFORMED_RESPONSE'
  | 'UPSTREAM_HTTP'
  | 'TIMEOUT';

export class FederationError extends Error {
  readonly targetId: string;
  readonly code: FederationErrorCode;

  constructor(targetId: string, code: FederationErrorCode, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'FederationError';
    this.targetId = targetId;
    this.code = code;
  }
}

export const FEDERATION_LIMITS = Object.freeze({
  manifestMaxBytes: 256 * 1024,
  streamsMaxBytes: 1024 * 1024,
  maxRequestBudgetMs: 9_000,
  defaultRequestBudgetMs: 8_000,
  maxRawStreamItems: 500,
  maxStreams: 100,
  maxHeaderCount: 24,
  maxHeaderNameLength: 64,
  maxHeaderValueLength: 2048,
  maxManifestResourceEntries: 64,
});

const manifestResourceSchema = z.union([
  z.string().min(1).max(64),
  z
    .object({
      name: z.string().min(1).max(64),
      types: z.array(z.string().min(1).max(32)).max(32).optional(),
      idPrefixes: z.array(z.string().min(1).max(64)).max(64).optional(),
    })
    .passthrough(),
]);

/** Structural validation for an untrusted Stremio add-on manifest. Unknown fields are preserved. */
export const stremioManifestSchema = z
  .object({
    id: z.string().min(1).max(256),
    version: z.string().min(1).max(64),
    name: z.string().min(1).max(256),
    description: z.string().max(8192).optional(),
    types: z.array(z.string().min(1).max(32)).min(1).max(32),
    resources: z.array(manifestResourceSchema).min(1).max(FEDERATION_LIMITS.maxManifestResourceEntries),
    idPrefixes: z.array(z.string().min(1).max(64)).max(64).optional(),
    catalogs: z.array(z.unknown()).max(128).optional(),
  })
  .passthrough();

export type StremioManifest = z.infer<typeof stremioManifestSchema>;

const FORBIDDEN_STREAM_FIELDS = ['infoHash', 'fileIdx', 'ytId', 'externalUrl', 'magnet', 'torrent', 'sources'] as const;
const FORBIDDEN_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'expect',
]);
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function normalizedEndpoint(value: string, kind: 'base' | 'manifest'): string | undefined {
  let url: URL;
  try {
    url = validateUrlSyntax(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:') return undefined;
  url.hash = '';
  if (kind === 'base') {
    if (url.search) return undefined;
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${pathname}`;
  }
  return url.href;
}

function targetMatchesPin(target: FederationTarget, pin: PinnedFederationTarget): boolean {
  if (target.id !== pin.id || target.license !== pin.license) return false;
  const targetManifest = normalizedEndpoint(target.manifestUrl, 'manifest');
  const pinManifest = normalizedEndpoint(pin.manifestUrl, 'manifest');
  const targetBase = normalizedEndpoint(target.baseUrl, 'base');
  const pinBase = normalizedEndpoint(pin.baseUrl, 'base');
  return Boolean(targetManifest && pinManifest && targetBase && pinBase && targetManifest === pinManifest && targetBase === pinBase);
}

function validatePin(pin: PinnedFederationTarget): void {
  if (
    !FEDERATION_TARGET_ID_PATTERN.test(pin.id) ||
    !normalizedEndpoint(pin.manifestUrl, 'manifest') ||
    !normalizedEndpoint(pin.baseUrl, 'base') ||
    !isHttpUrl(pin.repository)
  ) {
    throw new FederationError(pin.id, 'INVALID_PIN', `Federation target "${pin.id}" has an invalid hard-pinned definition`);
  }
}

export function parseFederationConfig(input: unknown): FederationConfig {
  return federationConfigSchema.parse(input);
}

function textField(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.slice(0, maxLength);
  return text.trim() ? text : undefined;
}

function cleanText(value: string | undefined, maxLength: number): string | undefined {
  if (!value) return undefined;
  const cleaned = sanitizeUpstreamText(value, maxLength);
  return cleaned || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function manifestSupportsStream(manifest: StremioManifest, type: 'movie' | 'series', id: string): boolean {
  if (!manifest.types.includes(type)) return false;
  if (manifest.idPrefixes?.length && !manifest.idPrefixes.some(prefix => id.startsWith(prefix))) return false;
  return manifest.resources.some(resource => {
    if (typeof resource === 'string') return resource === 'stream';
    if (resource.name !== 'stream') return false;
    if (resource.types?.length && !resource.types.includes(type)) return false;
    if (resource.idPrefixes?.length && !resource.idPrefixes.some(prefix => id.startsWith(prefix))) return false;
    return true;
  });
}

function sanitizeRequestHeaders(proxyHeaders: unknown): Record<string, string> | undefined {
  if (!isRecord(proxyHeaders)) return undefined;
  const request = proxyHeaders.request;
  if (!isRecord(request)) return undefined;
  const headers: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [name, rawValue] of Object.entries(request)) {
    if (Object.keys(headers).length >= FEDERATION_LIMITS.maxHeaderCount) break;
    const lowerName = name.toLowerCase();
    if (seen.has(lowerName) || FORBIDDEN_REQUEST_HEADERS.has(lowerName)) continue;
    if (name.length > FEDERATION_LIMITS.maxHeaderNameLength || !HEADER_NAME_PATTERN.test(name)) continue;
    if (typeof rawValue !== 'string' || rawValue.length > FEDERATION_LIMITS.maxHeaderValueLength) continue;
    const value = rawValue.trim();
    if (!value || CONTROL_CHARACTER_PATTERN.test(value)) continue;
    seen.add(lowerName);
    headers[name] = value;
  }
  return Object.keys(headers).length ? headers : undefined;
}

function proxyHeadersFor(stream: Record<string, unknown>, behaviorHints: Record<string, unknown> | undefined): Record<string, string> | undefined {
  const nested = behaviorHints && isRecord(behaviorHints.proxyHeaders) ? behaviorHints.proxyHeaders : undefined;
  const topLevel = isRecord(stream.proxyHeaders) ? stream.proxyHeaders : undefined;
  return sanitizeRequestHeaders(nested) ?? sanitizeRequestHeaders(topLevel);
}

/**
 * Converts one untrusted Stremio stream object. Only direct HTTP(S) URLs are accepted; torrents,
 * YouTube ids, external redirects and embed-only hints are discarded. Optional proxyHeaders
 * request headers are allowlisted and bounded; response headers are never copied.
 */
function convertStream(raw: unknown, targetName: string): ProviderStream | undefined {
  if (!isRecord(raw)) return undefined;
  for (const field of FORBIDDEN_STREAM_FIELDS) {
    const value = raw[field];
    if (value !== undefined && value !== null && value !== '' && value !== false) return undefined;
  }
  if (typeof raw.url !== 'string') return undefined;
  const cleanedUrl = cleanStreamUrl(raw.url);
  if (!cleanedUrl) return undefined;
  let url: string;
  try {
    url = validateUrlSyntax(cleanedUrl).href;
  } catch {
    return undefined;
  }

  const behaviorHints = isRecord(raw.behaviorHints) ? raw.behaviorHints : undefined;
  const rawName = textField(raw.name, 2048);
  const rawTitle = textField(raw.title, 2048);
  const rawHintFilename = behaviorHints ? textField(behaviorHints.filename, 2048) : undefined;

  if (!isSfwResult(targetName, url)) return undefined;
  for (const text of [rawName, rawTitle, rawHintFilename]) {
    if (text && !isSfwResult(targetName, text)) return undefined;
  }

  const server = cleanText(rawName, 120);
  const title = cleanText(rawTitle, 240);
  const filename = cleanText(rawHintFilename, 240) ?? title;
  const qualityText = cleanText([server, title].filter(Boolean).join(' '), 240);
  const transport: StreamTransport = detectTransport(url, qualityText);
  if (transport === 'embed') return undefined;
  const headers = proxyHeadersFor(raw, behaviorHints);

  return {
    url,
    transport,
    confidence: 0.4,
    ...(server ? { server } : {}),
    ...(qualityText ? { quality: qualityText } : {}),
    ...(filename ? { filename } : {}),
    ...(headers ? { headers } : {}),
  };
}

type JsonRequest = (url: string, maxBytes: number) => Promise<unknown>;

function makeJsonRequester(ctx: ProviderContext, targetId: string, deadline: number): JsonRequest {
  return async (url, maxBytes) => {
    if (ctx.signal.aborted) {
      throw new FederationError(targetId, 'TIMEOUT', `Federation target "${targetId}" request was aborted`, ctx.signal.reason);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new FederationError(targetId, 'TIMEOUT', `Federation target "${targetId}" exceeded its time budget`);
    }
    const timeoutMs = Math.max(1, remaining);
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
    const response = await ctx.http.request(url, {
      signal,
      timeoutMs,
      maxBytes,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      throw new FederationError(targetId, 'UPSTREAM_HTTP', `Federation target "${targetId}" returned HTTP ${response.status}`);
    }
    const text = response.body.toString('utf8').replace(/^\uFEFF/, '');
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new FederationError(targetId, 'MALFORMED_RESPONSE', `Federation target "${targetId}" returned invalid JSON`, error);
    }
  };
}

/**
 * Returns true only for a reviewed, SFW-approved target that is either enabled by its curation
 * descriptor or explicitly allowlisted by the operator (raw id or "federation.<id>").
 */
export function isFederationTargetEnabled(
  target: Pick<FederationTarget, 'id' | 'enabledByDefault' | 'sfw'>,
  ctx: Pick<ProviderContext, 'env' | 'config'>,
): boolean {
  if (!target.sfw.reviewed || !target.sfw.approved) return false;
  if (target.enabledByDefault) return true;
  const envIds = typeof ctx.env?.FEDERATION_ENABLED_IDS === 'string' ? ctx.env.FEDERATION_ENABLED_IDS.split(',') : [];
  const configIds = Array.isArray(ctx.config?.federationEnabledIds) ? ctx.config.federationEnabledIds : [];
  const enabled = new Set(
    [...envIds, ...configIds]
      .map(value => String(value).trim().toLowerCase().replace(/^federation\./, ''))
      .filter(Boolean),
  );
  return enabled.has(target.id.toLowerCase());
}

function createDescriptor(target: FederationTarget, pin: PinnedFederationTarget): ProviderDescriptor {
  return {
    id: `federation.${target.id}`,
    name: target.name,
    description:
      `Curated federation adapter for ${target.name}, a pinned public Stremio add-on. ` +
      'Returns only SFW direct HTTP(S) VOD streams and requires operator opt-in through the curated allowlist.',
    ecosystems: ['federation'],
    languages: ['multi'],
    regions: ['global'],
    capabilities: ['movie', 'series'],
    mediaTypes: ['movie', 'series'],
    provenance: {
      repository: pin.repository,
      ...(pin.commit ? { commit: pin.commit } : {}),
      ...(pin.paths ? { paths: [...pin.paths] } : {}),
      license: pin.license,
      adapter: 'federation',
    },
    sfw: {
      reviewed: true,
      approved: target.sfw.approved,
      reviewedAt: target.sfw.reviewedAt,
      notes: target.sfw.notes,
    },
  };
}

/**
 * Provider factory. The target must match a hard-pinned entry (id, manifest/base URL, license).
 * Config URLs are never requested: requests are built only from the matching pin.
 */
export function createCuratedFederationProvider(
  target: FederationTarget,
  pinnedTargets: readonly PinnedFederationTarget[] = PINNED_FEDERATION_TARGETS,
): Provider {
  const parsedTarget = federationTargetSchema.parse(target);
  const pin = pinnedTargets.find(candidate => candidate.id === parsedTarget.id);
  if (!pin) {
    throw new FederationError(parsedTarget.id, 'UNPINNED_TARGET', `Federation target "${parsedTarget.id}" is not hard-pinned`);
  }
  validatePin(pin);
  if (!targetMatchesPin(parsedTarget, pin)) {
    throw new FederationError(parsedTarget.id, 'INVALID_PIN', `Federation target "${parsedTarget.id}" does not match its hard-pinned definition`);
  }
  if (!parsedTarget.sfw.reviewed) {
    throw new FederationError(parsedTarget.id, 'UNREVIEWED_TARGET', `Federation target "${parsedTarget.id}" has not passed SFW review`);
  }
  if (!isSfwResult(parsedTarget.name, pin.manifestUrl) || !isSfwResult(parsedTarget.name, parsedTarget.name)) {
    throw new FederationError(parsedTarget.id, 'UNREVIEWED_TARGET', `Federation target "${parsedTarget.id}" failed the SFW name review`);
  }

  const manifestEndpoint = normalizedEndpoint(pin.manifestUrl, 'manifest')!;
  const baseEndpoint = normalizedEndpoint(pin.baseUrl, 'base')!;
  const descriptor = createDescriptor(parsedTarget, pin);

  return {
    descriptor,
    async resolve(ctx: ProviderContext): Promise<ProviderStream[]> {
      if (!isFederationTargetEnabled(parsedTarget, ctx)) return [];
      const { type, id } = ctx.request;
      if (type !== 'movie' && type !== 'series') return [];
      if (typeof id !== 'string' || !STREAM_ID_PATTERN.test(id)) return [];

      const configuredBudget = Number.isFinite(ctx.config?.providerStageTimeoutMs)
        ? ctx.config.providerStageTimeoutMs
        : FEDERATION_LIMITS.defaultRequestBudgetMs;
      const budgetMs = Math.max(250, Math.min(configuredBudget, FEDERATION_LIMITS.maxRequestBudgetMs));
      const requestJson = makeJsonRequester(ctx, parsedTarget.id, Date.now() + budgetMs);

      const manifestRaw = await requestJson(manifestEndpoint, FEDERATION_LIMITS.manifestMaxBytes);
      const manifestResult = stremioManifestSchema.safeParse(manifestRaw);
      if (!manifestResult.success) {
        throw new FederationError(parsedTarget.id, 'INVALID_MANIFEST', `Federation target "${parsedTarget.id}" returned an invalid Stremio manifest`);
      }
      if (!manifestSupportsStream(manifestResult.data, type, id)) return [];

      const streamEndpoint = `${baseEndpoint}/stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
      const streamsRaw = await requestJson(streamEndpoint, FEDERATION_LIMITS.streamsMaxBytes);
      if (!isRecord(streamsRaw) || !Array.isArray(streamsRaw.streams)) {
        throw new FederationError(parsedTarget.id, 'MALFORMED_RESPONSE', `Federation target "${parsedTarget.id}" returned a malformed stream response`);
      }

      const output: ProviderStream[] = [];
      const seenUrls = new Set<string>();
      const limit = Math.min(streamsRaw.streams.length, FEDERATION_LIMITS.maxRawStreamItems);
      for (let index = 0; index < limit && output.length < FEDERATION_LIMITS.maxStreams; index += 1) {
        const converted = convertStream(streamsRaw.streams[index], parsedTarget.name);
        if (!converted || seenUrls.has(converted.url)) continue;
        seenUrls.add(converted.url);
        output.push(converted);
      }
      return output;
    },
  };
}

/**
 * Validates a federation config and builds providers only for reviewed entries whose endpoint,
 * license and id match a hard-pinned target. Unknown or mismatched entries are ignored.
 */
export function buildFederationProviders(
  rawConfig: unknown,
  pinnedTargets: readonly PinnedFederationTarget[] = PINNED_FEDERATION_TARGETS,
): Provider[] {
  const config = parseFederationConfig(rawConfig);
  const pins = new Map(pinnedTargets.map(pin => [pin.id, pin]));
  const providers: Provider[] = [];
  for (const target of config.targets) {
    const pin = pins.get(target.id);
    if (!pin || !target.sfw.reviewed || !targetMatchesPin(target, pin)) continue;
    providers.push(createCuratedFederationProvider(target, pinnedTargets));
  }
  return providers;
}

const CONFIG_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../config/federation.json');

function loadShippedConfig(): unknown {
  let raw: string;
  try {
    raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read federation config at ${CONFIG_PATH}`, { cause: error });
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(`Invalid JSON in federation config at ${CONFIG_PATH}`, { cause: error });
  }
}

export const federationConfig: FederationConfig = parseFederationConfig(loadShippedConfig());

/** Reviewed targets from the shipped config that also match the hard-pinned allowlist. */
export const federationTargets: FederationTarget[] = federationConfig.targets.filter(target => {
  if (!target.sfw.reviewed) return false;
  const pin = PINNED_FEDERATION_TARGETS.find(candidate => candidate.id === target.id);
  return Boolean(pin && targetMatchesPin(target, pin));
});

/** Curated providers exported for explicit registry integration; empty until a legal target is pinned. */
export const federationProviders: Provider[] = federationTargets.map(target => createCuratedFederationProvider(target));

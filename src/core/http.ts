import dns from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

export class HttpError extends Error {
  status?: number;
  url?: string;
  code?: string;
  constructor(message: string, options: { status?: number; url?: string; code?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'HttpError';
    this.status = options.status;
    this.url = options.url;
    this.code = options.code;
  }
}

export class EgressError extends HttpError {
  constructor(message: string, options: { url?: string; code?: string } = {}) {
    super(message, { ...options, code: options.code ?? 'EGRESS_BLOCKED' });
    this.name = 'EgressError';
  }
}

export class ResponseTooLargeError extends HttpError {
  constructor(url: string, maxBytes: number) {
    super(`Response exceeded ${maxBytes} byte limit`, { url, code: 'ERESPONSETOOLARGE' });
    this.name = 'ResponseTooLargeError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const UNSAFE_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa'];

const CANONICAL_IPV4_RE = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){3}$/;
const NUMERIC_SHORTHAND_HOST_RE = /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*$/i;

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-session-token',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
]);
const SENSITIVE_HEADER_PATTERN = /(?:^|-)(?:api-?key|auth-?token|session-?token|access-?token|csrf-?token|xsrf-?token|secret)$/;

function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_REDIRECT_HEADERS.has(lower) || SENSITIVE_HEADER_PATTERN.test(lower);
}

function safeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return '[redacted]';
  }
}

function redactInvalidUrl(input: string): string {
  return input.slice(0, 200).replace(/\/\/[^/?#@\s]*@/, '//[redacted]@');
}

function extractRawHost(input: string): string | null {
  const cleaned = input.trim().replace(/[\t\r\n]/g, '');
  const match = cleaned.match(/^https?:\/\/(?:[^/?#\\]*@)?([^/?#\\:]+)/i);
  if (!match?.[1]) return null;
  let raw = match[1];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Keep original if percent-encoding is malformed; URL validation handles it.
  }
  return raw.toLowerCase().replace(/\.+$/, '');
}

export function isForbiddenAddress(address: string): boolean {
  if (!address || address.includes('%')) return true;
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return true;
  }
  if (parsed.kind() === 'ipv4' && !CANONICAL_IPV4_RE.test(address)) {
    return true;
  }
  if (parsed.kind() === 'ipv6') {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) parsed = v6.toIPv4Address();
  }
  // Fail closed: allow only globally routable 'unicast' addresses.
  if (parsed.range() !== 'unicast') return true;
  if (parsed.kind() === 'ipv6') {
    const bytes = parsed.toByteArray();
    const first = bytes[0] ?? 0;
    const second = bytes[1] ?? 0;
    if (first === 0x00 && second === 0x00) return true;
    if (first === 0x20 && second === 0x01 && (bytes[2] ?? 0) === 0x0d && (bytes[3] ?? 0) === 0xb8) return true;
  }
  return false;
}

export function validateUrlSyntax(input: string | URL): URL {
  let url: URL;
  try {
    url = input instanceof URL ? new URL(input.href) : new URL(input);
  } catch {
    throw new EgressError('Invalid URL', { url: typeof input === 'string' ? redactInvalidUrl(input) : undefined });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new EgressError(`Unsupported URL scheme: ${url.protocol}`, { url: url.origin });
  }
  if (url.username || url.password) {
    throw new EgressError('Credentials in URLs are not allowed', { url: url.origin });
  }
  // Check raw host before WHATWG URL normalization turns decimal/hex/octal/short quads into dotted decimal.
  if (typeof input === 'string') {
    const rawHost = extractRawHost(input);
    if (
      rawHost &&
      !rawHost.startsWith('[') &&
      NUMERIC_SHORTHAND_HOST_RE.test(rawHost) &&
      !CANONICAL_IPV4_RE.test(rawHost)
    ) {
      throw new EgressError('Obfuscated numeric hostnames are blocked', { url: url.origin });
    }
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || UNSAFE_SUFFIXES.some(s => host.endsWith(s))) {
    throw new EgressError('Private or special-use hostname blocked', { url: url.origin });
  }
  const ipCandidate = host.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(ipCandidate)) {
    if (isForbiddenAddress(ipCandidate)) throw new EgressError('Private, loopback or special-use address blocked', { url: url.origin });
  } else if (NUMERIC_SHORTHAND_HOST_RE.test(host) || /^0[0-7]+(\.|$)/.test(host)) {
    throw new EgressError('Obfuscated numeric hostnames are blocked', { url: url.origin });
  }
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;

/**
 * DNS lookup hook used by undici at connection time. Resolving and validating here prevents
 * a preflight-only check from being bypassed by DNS rebinding before the socket connects.
 */
export function safeLookup(hostname: string, options: dns.LookupOptions | number, callback: LookupCallback): void {
  const opts: dns.LookupOptions = typeof options === 'number' ? { family: options } : options;
  dns.lookup(hostname, { ...opts, all: true, verbatim: true }, (error, addresses) => {
    if (error) {
      callback(error);
      return;
    }
    const usable = addresses.filter(a => !isForbiddenAddress(a.address));
    if (usable.length === 0) {
      const err = new Error('DNS resolved only to forbidden addresses') as NodeJS.ErrnoException;
      err.code = 'EGRESS_BLOCKED';
      callback(err);
      return;
    }
    if (opts.all) callback(null, usable);
    else {
      const first = usable[0]!;
      callback(null, first.address, first.family);
    }
  });
}

export interface SafeRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  signal?: AbortSignal;
  /** Request timeout in ms; 0 disables the per-request timeout. */
  timeoutMs?: number;
  /** When true, use a streaming dispatcher with body/headers timeouts disabled. */
  streaming?: boolean;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  body: Buffer;
}

export interface SafeHttpOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  connectTimeoutMs?: number;
  headersTimeoutMs?: number;
  bodyTimeoutMs?: number;
}

function wrapFetchError(error: unknown, origin: string): HttpError {
  if (error instanceof EgressError) return error;
  const err = error as Error & { name?: string; cause?: { code?: string } };
  if (err?.name === 'TimeoutError') {
    return new HttpError('Request timed out', { url: origin, code: 'ETIMEDOUT', cause: error });
  }
  if (err?.name === 'AbortError') {
    return new HttpError('Request aborted', { url: origin, code: 'EABORTED', cause: error });
  }
  return new HttpError(`Network request failed: ${err?.message ?? String(error)}`, { url: origin, code: err?.cause?.code, cause: error });
}

export class SafeHttpClient {
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly userAgent: string;
  readonly connectTimeoutMs: number;
  readonly headersTimeoutMs: number;
  readonly bodyTimeoutMs: number;
  private readonly dispatcher: Agent;
  private streamingDispatcher: Agent | undefined;

  constructor(options: SafeHttpOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.maxBytes = options.maxBytes ?? 3 * 1024 * 1024;
    this.maxRedirects = options.maxRedirects ?? 5;
    this.userAgent = options.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    this.connectTimeoutMs = options.connectTimeoutMs ?? Math.min(this.timeoutMs > 0 ? this.timeoutMs : 8_000, 8_000);
    this.headersTimeoutMs = options.headersTimeoutMs ?? this.timeoutMs;
    this.bodyTimeoutMs = options.bodyTimeoutMs ?? this.timeoutMs;
    this.dispatcher = new Agent({
      connect: { lookup: safeLookup as any },
      connectTimeout: this.connectTimeoutMs,
      headersTimeout: this.headersTimeoutMs,
      bodyTimeout: this.bodyTimeoutMs,
    });
  }

  private getStreamingDispatcher(): Agent {
    if (!this.streamingDispatcher) {
      this.streamingDispatcher = new Agent({
        connect: { lookup: safeLookup as any },
        connectTimeout: this.connectTimeoutMs,
        headersTimeout: 0,
        bodyTimeout: 0,
      });
    }
    return this.streamingDispatcher;
  }

  async close(): Promise<void> {
    await Promise.all([
      this.dispatcher.close(),
      this.streamingDispatcher?.close(),
    ]);
  }

  /**
   * Opens a guarded HTTP response without following redirects or buffering its body.
   * Callers MUST consume or cancel the body. Used by the signed media proxy.
   */
  async open(input: string | URL, init: SafeRequestInit = {}): Promise<Response> {
    const url = validateUrlSyntax(input);
    const effectiveTimeoutMs = init.timeoutMs ?? (init.streaming ? 0 : this.timeoutMs);
    const timeoutSignal = effectiveTimeoutMs > 0 ? AbortSignal.timeout(effectiveTimeoutMs) : undefined;
    const signal = init.signal && timeoutSignal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : (init.signal ?? timeoutSignal);
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (!Object.keys(headers).some(k => k.toLowerCase() === 'user-agent')) headers['user-agent'] = this.userAgent;
    const dispatcher = init.streaming ? this.getStreamingDispatcher() : this.dispatcher;
    try {
      return await (globalThis.fetch as unknown as (input: string, init: Record<string, unknown>) => Promise<Response>)(url.href, {
        method: init.method ?? 'GET',
        headers,
        body: init.body,
        redirect: 'manual',
        signal,
        dispatcher,
      });
    } catch (error) {
      throw wrapFetchError(error, url.origin);
    }
  }

  /**
   * Fetch with manual redirect validation. Redirects to non-public destinations are rejected,
   * sensitive headers are stripped when crossing origins, and a single deadline spans all hops.
   */
  async fetch(input: string | URL, init: SafeRequestInit = {}): Promise<Response> {
    const { response } = await this.follow(input, init);
    return response;
  }

  async request(input: string | URL, init: SafeRequestInit & { maxBytes?: number } = {}): Promise<HttpResponse> {
    const { response, url: finalUrl } = await this.follow(input, init);
    const maxBytes = init.maxBytes ?? this.maxBytes;
    const responseUrl = response.url || finalUrl.href;
    try {
      const body = await readLimitedBody(response, maxBytes);
      return { status: response.status, ok: response.ok, url: responseUrl, headers: response.headers, body };
    } catch (error) {
      if (error instanceof ResponseTooLargeError) throw error;
      throw new HttpError('Failed reading response body', { url: responseUrl, status: response.status, cause: error });
    }
  }

  async getText(input: string | URL, init: SafeRequestInit & { maxBytes?: number } = {}): Promise<string> {
    const res = await this.request(input, init);
    if (!res.ok) throw new HttpError(`Upstream HTTP ${res.status}`, { status: res.status, url: safeOrigin(res.url) });
    return res.body.toString('utf8');
  }

  async getJson<T = unknown>(input: string | URL, init: SafeRequestInit & { maxBytes?: number } = {}): Promise<T> {
    const text = await this.getText(input, init);
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new HttpError('Upstream returned invalid JSON', { url: safeOrigin(String(input)), cause: error });
    }
  }

  async getBuffer(input: string | URL, init: SafeRequestInit & { maxBytes?: number } = {}): Promise<Buffer> {
    const res = await this.request(input, init);
    if (!res.ok) throw new HttpError(`Upstream HTTP ${res.status}`, { status: res.status, url: safeOrigin(res.url) });
    return res.body;
  }

  /**
   * Resolve one validated redirect chain without buffering body; caller cancels response.body.
   * Uses a single overall deadline signal across all redirect hops.
   */
  async follow(input: string | URL, init: SafeRequestInit = {}): Promise<{ response: Response; url: URL }> {
    let current = validateUrlSyntax(input);
    let method = (init.method ?? 'GET').toUpperCase();
    let body = init.body;
    const initialHeaders: Record<string, string> = { ...(init.headers ?? {}) };
    const normalize = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
    const headers: Record<string, string> = normalize(initialHeaders);
    const deadlineMs = init.timeoutMs ?? (init.streaming ? 0 : this.timeoutMs);
    const startedAt = Date.now();
    const deadlineSignal = deadlineMs > 0 ? AbortSignal.timeout(deadlineMs) : undefined;
    const masterSignal = init.signal && deadlineSignal
      ? AbortSignal.any([init.signal, deadlineSignal])
      : (init.signal ?? deadlineSignal);
    for (let redirect = 0; redirect <= this.maxRedirects; redirect += 1) {
      if (init.signal?.aborted) {
        throw new HttpError('Request aborted', { url: current.origin, code: 'EABORTED', cause: init.signal.reason });
      }
      if (deadlineSignal?.aborted || (deadlineMs > 0 && Date.now() - startedAt >= deadlineMs)) {
        throw new HttpError('Request timed out', { url: current.origin, code: 'ETIMEDOUT', cause: deadlineSignal?.reason });
      }
      const response = await this.open(current, {
        method,
        headers: { ...headers },
        body,
        signal: masterSignal,
        timeoutMs: 0,
        streaming: init.streaming,
      });
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) {
        return { response, url: current };
      }
      await response.body?.cancel();
      if (redirect === this.maxRedirects) {
        throw new HttpError(`Too many redirects (${this.maxRedirects})`, { url: current.origin, code: 'EREDIRECT' });
      }
      let next: URL;
      try {
        next = validateUrlSyntax(new URL(location, current));
      } catch (error) {
        if (error instanceof EgressError) throw error;
        throw new EgressError('Invalid redirect target', { url: current.origin });
      }
      if (next.origin !== current.origin) {
        for (const name of Object.keys(headers)) {
          if (isSensitiveHeader(name)) delete headers[name];
        }
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = null;
        delete headers['content-type'];
        delete headers['content-length'];
      }
      current = next;
    }
    throw new HttpError('Redirect loop', { url: current.origin, code: 'EREDIRECT' });
  }
}

export function createStreamingClient(options: SafeHttpOptions = {}): SafeHttpClient {
  return new SafeHttpClient({
    ...options,
    timeoutMs: options.timeoutMs ?? 120_000,
    connectTimeoutMs: options.connectTimeoutMs ?? 8_000,
    headersTimeoutMs: options.headersTimeoutMs ?? 30_000,
    bodyTimeoutMs: options.bodyTimeoutMs ?? 0,
  });
}

export async function readLimitedBody(response: Response, maxBytes: number): Promise<Buffer> {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(length) && length > maxBytes) {
    await response.body?.cancel();
    throw new ResponseTooLargeError(response.url || 'upstream', maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ResponseTooLargeError(response.url || 'upstream', maxBytes);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export const defaultHttp = new SafeHttpClient();

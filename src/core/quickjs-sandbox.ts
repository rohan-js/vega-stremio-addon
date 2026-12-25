/**
 * Vega Streams - sandboxed Nuvio/QuickJS provider runner.
 *
 * Security model:
 *  - Guest JavaScript executes ONLY inside QuickJS compiled to WebAssembly (Emscripten asyncify build).
 *  - Every invocation gets a brand-new Wasm module, QuickJS runtime and QuickJS context.
 *  - Memory, stack, wall-clock deadline, fetch count/bytes, timer count and result size are enforced by the host.
 *  - No Node globals, no `require`, no module loader, no host `eval`/`new Function` are exposed.
 *  - Network access is possible only through an explicit async RPC handled by the caller-provided
 *    SafeHttpClient (validated URL, DNS pinning, redirect validation, body byte caps).
 *  - There is deliberately NO fallback to `node:vm`, child processes or in-process evaluation.
 */
import { newQuickJSAsyncWASMModule } from 'quickjs-emscripten';
import type { QuickJSAsyncContext, QuickJSAsyncRuntime, QuickJSDeferredPromise, QuickJSHandle } from 'quickjs-emscripten';
import type { SafeHttpClient } from './http.js';

export const MAX_GUEST_MODULE_BYTES = 2 * 1024 * 1024;

export type SandboxErrorCode =
  | 'SANDBOX_SOURCE_TOO_LARGE'
  | 'SANDBOX_INVALID_REQUEST'
  | 'SANDBOX_TIMEOUT'
  | 'SANDBOX_ABORTED'
  | 'SANDBOX_MEMORY'
  | 'SANDBOX_LIMIT'
  | 'SANDBOX_EXECUTION';

export class SandboxError extends Error {
  readonly code: SandboxErrorCode;

  constructor(code: SandboxErrorCode, message: string) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export interface QuickJsSandboxLimits {
  /** QuickJS heap limit per invocation (Wasm linear memory is additionally bounded by the host). */
  memoryLimitBytes: number;
  /** QuickJS native stack limit per invocation. */
  maxStackBytes: number;
  /** Wall-clock deadline covering loading, guest execution, host RPC fetches and pending jobs. */
  timeoutMs: number;
  /** Module source cap. Never allowed above MAX_GUEST_MODULE_BYTES (2 MiB). */
  maxSourceBytes: number;
  /** Maximum number of fetch() RPC calls per invocation. */
  maxFetchRequests: number;
  /** Maximum response body bytes buffered for one fetch() call. */
  maxFetchBytes: number;
  /** Maximum cumulative response body bytes across all fetch() calls in one invocation. */
  maxTotalFetchBytes: number;
  /** Maximum request body bytes accepted from the guest. */
  maxRequestBodyBytes: number;
  /** Maximum serialized size of the guest's return value. */
  maxResultBytes: number;
  /** Maximum concurrently pending timers. */
  maxTimers: number;
  /** Maximum timer callbacks fired during one invocation. */
  maxTimerFirings: number;
  /** Minimum interval for setInterval to prevent timer churn. */
  minIntervalMs: number;
  /** Maximum number of collected console lines. Further lines are dropped. */
  maxLogEntries: number;
  /** Maximum characters kept per collected console line. */
  maxLogLength: number;
  /** When false, guest fetch() calls fail without touching the network. */
  allowNetwork: boolean;
}

const DEFAULT_LIMITS: QuickJsSandboxLimits = {
  memoryLimitBytes: 48 * 1024 * 1024,
  maxStackBytes: 512 * 1024,
  timeoutMs: 10_000,
  maxSourceBytes: MAX_GUEST_MODULE_BYTES,
  maxFetchRequests: 24,
  maxFetchBytes: 1_500_000,
  maxTotalFetchBytes: 12_000_000,
  maxRequestBodyBytes: 256 * 1024,
  maxResultBytes: 2 * 1024 * 1024,
  maxTimers: 32,
  maxTimerFirings: 120,
  minIntervalMs: 25,
  maxLogEntries: 64,
  maxLogLength: 400,
  allowNetwork: true,
};

export type GuestCallType = 'movie' | 'series';

/** Canonical request passed to a Nuvio-style guest. */
export interface GuestCallRequest {
  title?: string;
  type: GuestCallType;
  year?: number;
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
}

export type GuestCallStyle = 'object' | 'positional';
/** `stremio` sends type movie|series; `nuvio` sends type movie|tv (Anthology args-object convention). */
export type GuestTypeFormat = 'stremio' | 'nuvio';

export interface GuestInvocationOptions {
  signal?: AbortSignal;
  /** Default `object`: getStreams({title,type,...}). `positional`: getStreams(tmdbId, mediaType, season, episode). */
  callStyle?: GuestCallStyle;
  typeFormat?: GuestTypeFormat;
}

export interface SandboxLogEntry {
  level: string;
  message: string;
}

export interface SandboxInvocationResult<T = unknown> {
  value: T;
  /** Sanitized, bounded console output. Adapters must never expose this to clients. */
  logs: SandboxLogEntry[];
  durationMs: number;
  fetchRequests: number;
  fetchBytes: number;
}

export interface QuickJsSandboxOptions {
  http: SafeHttpClient;
  limits?: Partial<QuickJsSandboxLimits>;
}

interface NormalizedCall {
  id: string;
  title: string;
  type: GuestCallType;
  year?: number;
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
}

interface TimerEntry {
  dueAt: number;
  intervalMs: number;
  repeat: boolean;
  fires: number;
}

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const BLOCKED_REQUEST_HEADERS = new Set([
  'host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'te', 'trailer',
  'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'cookie', 'set-cookie',
  'keep-alive', 'expect', 'http2-settings',
]);
const MAX_REQUEST_JSON_CHARS = 400_000;
const MAX_URL_CHARS = 8192;
const MAX_HEADERS = 48;
const MAX_HEADER_NAME = 96;
const MAX_HEADER_VALUE = 2048;
const MAX_HEADER_TOTAL = 16_384;
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f]/g;

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Strip ANSI escapes and control characters without ever logging raw guest bytes. */
function stripControlCharacters(input: string, maxLength: number): string {
  let out = '';
  for (let i = 0; i < input.length && out.length <= maxLength; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0x1b) {
      // Skip CSI sequences such as ESC[31m.
      if (input.charCodeAt(i + 1) === 0x5b) {
        i += 2;
        while (i < input.length) {
          const c = input.charCodeAt(i);
          if (c >= 0x40 && c <= 0x7e) break;
          i += 1;
        }
      }
      continue;
    }
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      out += code === 0x09 || code === 0x0a || code === 0x0d ? ' ' : '';
      continue;
    }
    out += input[i];
  }
  return out;
}

/** Redact common credential shapes before guest text can be kept in logs or error messages. */
export function redactSandboxText(input: string, maxLength: number): string {
  let out = stripControlCharacters(String(input ?? ''), maxLength * 4)
    .replace(/\s+/g, ' ')
    .trim();
  out = out
    .replace(/(authorization\s*[:=]\s*)(?:bearer\s+)?[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|token|secret|password|passwd|pwd|cookie)\s*[=:]\s*)[^\s&,;"']+/gi, '$1[REDACTED]')
    .replace(/([?&](?:api_key|apikey|token|key|secret|password)=)[^&\s]+/gi, '$1[REDACTED]');
  return out.slice(0, maxLength);
}

function sanitizeLogLevel(value: string): string {
  const level = String(value ?? '').toLowerCase();
  return ['log', 'info', 'warn', 'error', 'debug', 'trace', 'assert'].includes(level) ? level : 'log';
}

function normalizeCallRequest(request: GuestCallRequest): NormalizedCall {
  if (!request || typeof request !== 'object') {
    throw new SandboxError('SANDBOX_INVALID_REQUEST', 'Guest call request must be an object');
  }
  if (request.type !== 'movie' && request.type !== 'series') {
    throw new SandboxError('SANDBOX_INVALID_REQUEST', 'Guest call type must be movie or series');
  }
  const title = typeof request.title === 'string' ? request.title.replace(CONTROL_CHAR_PATTERN, ' ').trim().slice(0, 300) : '';
  const imdbId = typeof request.imdbId === 'string' && /^tt\d{5,12}$/i.test(request.imdbId.trim()) ? request.imdbId.trim().toLowerCase() : undefined;
  const tmdbId = typeof request.tmdbId === 'string' && /^\d{1,12}$/.test(request.tmdbId.trim()) ? request.tmdbId.trim() : undefined;
  const year = typeof request.year === 'number' && Number.isFinite(request.year) && request.year >= 1870 && request.year <= 2100 ? Math.floor(request.year) : undefined;
  const season = typeof request.season === 'number' && Number.isFinite(request.season) && request.season >= 0 && request.season <= 99 ? Math.floor(request.season) : undefined;
  const episode = typeof request.episode === 'number' && Number.isFinite(request.episode) && request.episode >= 1 && request.episode <= 999 ? Math.floor(request.episode) : undefined;
  return {
    id: tmdbId ?? imdbId ?? '',
    title,
    type: request.type,
    year,
    imdbId,
    tmdbId,
    season: request.type === 'series' ? season : undefined,
    episode: request.type === 'series' ? episode : undefined,
  };
}

function buildGuestCallLiteral(call: NormalizedCall, style: GuestCallStyle, typeFormat: GuestTypeFormat): { code: string; isPositional: boolean } {
  const mediaType = call.type === 'series' ? 'tv' : 'movie';
  if (style === 'positional') {
    const season = call.season === undefined ? 'null' : String(call.season);
    const episode = call.episode === undefined ? 'null' : String(call.episode);
    return {
      code: `${JSON.stringify(call.id)}, ${JSON.stringify(mediaType)}, ${season}, ${episode}`,
      isPositional: true,
    };
  }
  const canonical: Record<string, unknown> = {
    id: call.id,
    title: call.title,
    type: typeFormat === 'nuvio' ? mediaType : call.type,
    mediaType,
    isSeries: call.type === 'series',
  };
  if (call.year !== undefined) canonical.year = call.year;
  if (call.imdbId !== undefined) canonical.imdbId = call.imdbId;
  if (call.tmdbId !== undefined) canonical.tmdbId = call.tmdbId;
  if (call.season !== undefined) canonical.season = call.season;
  if (call.episode !== undefined) canonical.episode = call.episode;
  return { code: JSON.stringify(canonical), isPositional: false };
}

function readGuestError(ctx: QuickJSAsyncContext, handle: QuickJSHandle | undefined): { name: string; message: string; dumped: unknown } {
  let dumped: unknown;
  if (handle) {
    try {
      dumped = ctx.dump(handle);
    } catch {
      dumped = undefined;
    }
  }
  if (dumped && typeof dumped === 'object') {
    const record = dumped as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.slice(0, 80) : 'Error';
    let message = typeof record.message === 'string' ? record.message : '';
    if (!message) {
      try {
        message = JSON.stringify(dumped).slice(0, 500);
      } catch {
        message = '';
      }
    }
    return { name, message: redactSandboxText(message, 500), dumped };
  }
  if (typeof dumped === 'string') return { name: 'Error', message: redactSandboxText(dumped, 500), dumped };
  return { name: 'Error', message: dumped === undefined ? 'unknown guest error' : `non-error rejection (${typeof dumped})`, dumped };
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Guest shim prelude. It runs inside the QuickJS sandbox before any untrusted module code.
 * No host references are captured here: only RPC functions installed by the runner are closed over.
 */
const GUEST_PRELUDE = String.raw`
(function () {
  'use strict';
  var G = globalThis;
  var nativeFetch = G.__vegaNativeFetch;
  var nativeAtob = G.__vegaNativeAtob;
  var nativeBtoa = G.__vegaNativeBtoa;
  var nativeLog = G.__vegaNativeConsole;
  var nativeTimerAdd = G.__vegaNativeTimerAdd;
  var nativeTimerClear = G.__vegaNativeTimerClear;
  var nativeUtf8Encode = G.__vegaNativeUtf8ToBase64;
  var nativeUtf8Decode = G.__vegaNativeBase64ToUtf8;
  var nativeParseUrl = G.__vegaNativeParseUrl;
  delete G.__vegaNativeFetch;
  delete G.__vegaNativeAtob;
  delete G.__vegaNativeBtoa;
  delete G.__vegaNativeConsole;
  delete G.__vegaNativeTimerAdd;
  delete G.__vegaNativeTimerClear;
  delete G.__vegaNativeUtf8ToBase64;
  delete G.__vegaNativeBase64ToUtf8;
  delete G.__vegaNativeParseUrl;

  var promiseResolve = Promise.resolve.bind(Promise);
  var promiseReject = Promise.reject.bind(Promise);
  var jsonParse = JSON.parse.bind(JSON);
  var jsonStringify = JSON.stringify.bind(JSON);
  var dateNow = Date.now.bind(Date);
  var StringCtor = String;
  var NumberCtor = Number;
  var isFiniteFn = isFinite;
  var mathMin = Math.min;
  var mathMax = Math.max;
  var mathFloor = Math.floor;
  var fromCharCode = String.fromCharCode;
  var objectKeys = Object.keys;
  var arrayIsArray = Array.isArray;
  var sliceArgs = function (args, start) {
    var out = [];
    for (var i = start; i < args.length; i++) out.push(args[i]);
    return out;
  };
  var encodePart = encodeURIComponent;

  function makeError(name, message) {
    var err = new Error(message);
    err.name = name;
    return err;
  }
  function toError(err) {
    if (err && typeof err === 'object' && typeof err.message === 'string') return err;
    return new Error(StringCtor(err));
  }

  // ── Sanitized console (never writes to host stdout/stderr) ─────────────
  function safeString(value) {
    if (typeof value === 'string') return value;
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return StringCtor(value);
    if (typeof value === 'symbol') return StringCtor(value);
    if (typeof value === 'function') return '[Function]';
    if (value instanceof Error) return (value.name || 'Error') + ': ' + (value.message || '');
    try {
      var s = jsonStringify(value);
      return s === undefined ? StringCtor(value) : s;
    } catch (e) {
      try { return StringCtor(value); } catch (e2) { return '[unprintable]'; }
    }
  }
  function emit(level, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      var s = safeString(args[i]);
      if (s.length > 500) s = s.slice(0, 500) + '…';
      parts.push(s);
    }
    nativeLog(level, parts.join(' '));
  }
  var consoleObj = {};
  var consoleLevels = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
  for (var c = 0; c < consoleLevels.length; c++) {
    (function (level) {
      consoleObj[level] = function () { emit(level, arguments); };
    })(consoleLevels[c]);
  }
  consoleObj.assert = function (condition) {
    if (!condition) emit('error', ['Assertion failed:'].concat(sliceArgs(arguments, 1)));
  };
  consoleObj.dir = function (value) { emit('log', [value]); };
  G.console = consoleObj;

  // ── Base64 RPC shims ────────────────────────────────────────────────────
  G.atob = function (input) {
    if (arguments.length < 1) throw new TypeError('atob requires 1 argument');
    return nativeAtob(StringCtor(input));
  };
  G.btoa = function (input) {
    if (arguments.length < 1) throw new TypeError('btoa requires 1 argument');
    return nativeBtoa(StringCtor(input));
  };

  // ── Text encoding / decoding (UTF-8 only; backed by explicit host RPCs) ─
  function bytesToBinary(bytes, start, end) {
    var out = '';
    var chunk = 0x8000;
    for (var i = start; i < end; i += chunk) {
      var stop = mathMin(i + chunk, end);
      var part = '';
      for (var j = i; j < stop; j++) part += fromCharCode(bytes[j] & 255);
      out += part;
    }
    return out;
  }
  function base64ToBytes(b64) {
    var bin = nativeAtob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
    return out;
  }
  function bytesToBase64(bytes, start, end) {
    return nativeBtoa(bytesToBinary(bytes, start, end));
  }
  function utf8Encode(str) {
    return base64ToBytes(nativeUtf8Encode(StringCtor(str)));
  }
  function utf8Decode(bytes, start, end) {
    return nativeUtf8Decode(nativeBtoa(bytesToBinary(bytes, start, end)));
  }

  class TextEncoder {
    constructor() { this.encoding = 'utf-8'; }
    encode(input) { return utf8Encode(input === undefined ? '' : StringCtor(input)); }
    encodeInto(input, destination) {
      var encoded = utf8Encode(input === undefined ? '' : StringCtor(input));
      var count = mathMin(encoded.length, destination.length);
      for (var i = 0; i < count; i++) destination[i] = encoded[i];
      return { read: count, written: count };
    }
  }
  class TextDecoder {
    constructor(encoding, options) {
      this.encoding = StringCtor(encoding || 'utf-8').toLowerCase();
      this.fatal = !!(options && options.fatal);
      this.ignoreBOM = !!(options && options.ignoreBOM);
    }
    decode(input) {
      if (input === undefined || input === null) return '';
      var bytes;
      if (input instanceof Uint8Array) bytes = input;
      else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
      else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      else bytes = new Uint8Array(input);
      return utf8Decode(bytes, 0, bytes.length);
    }
  }

  // ── Minimal Buffer shim (UTF-8, base64, base64url, hex, latin1/binary) ──
  var HEX_CHARS = '0123456789abcdef';
  class Buffer extends Uint8Array {
    static from(value, encoding) {
      if (typeof value === 'string') {
        var enc = StringCtor(encoding || 'utf8').toLowerCase();
        if (enc === 'base64' || enc === 'base64url') {
          var clean = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
          while (clean.length % 4 !== 0) clean += '=';
          return new Buffer(base64ToBytes(clean));
        }
        if (enc === 'hex') {
          var hex = value.length % 2 === 0 ? value : value.slice(0, value.length - 1);
          var hb = new Buffer(hex.length / 2);
          for (var i = 0; i < hb.length; i++) {
            var byte = parseInt(hex.substr(i * 2, 2), 16);
            if (byte !== byte) throw new TypeError('Invalid hex string');
            hb[i] = byte;
          }
          return hb;
        }
        if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
          var lb = new Buffer(value.length);
          for (var k = 0; k < value.length; k++) lb[k] = value.charCodeAt(k) & 255;
          return lb;
        }
        return new Buffer(utf8Encode(value));
      }
      if (value instanceof Uint8Array) return new Buffer(value);
      if (value instanceof ArrayBuffer) return new Buffer(new Uint8Array(value));
      if (value && typeof value === 'object' && typeof value.length === 'number') {
        var arr = new Buffer(value.length);
        for (var m = 0; m < value.length; m++) arr[m] = NumberCtor(value[m]) & 255;
        return arr;
      }
      throw new TypeError('Unsupported Buffer.from value');
    }
    static alloc(size, fill, encoding) {
      var n = NumberCtor(size) || 0;
      var out = new Buffer(n);
      if (fill !== undefined) {
        if (typeof fill === 'number') out.fill(fill & 255);
        else {
          var pattern = Buffer.from(fill, encoding);
          for (var i = 0; i < n && pattern.length > 0; i++) out[i] = pattern[i % pattern.length];
        }
      }
      return out;
    }
    static allocUnsafe(size) { return new Buffer(NumberCtor(size) || 0); }
    static isBuffer(value) { return value instanceof Uint8Array; }
    static byteLength(value, encoding) {
      if (typeof value !== 'string') return value && typeof value.byteLength === 'number' ? value.byteLength : 0;
      var enc = StringCtor(encoding || 'utf8').toLowerCase();
      if (enc === 'hex') return mathFloor(value.length / 2);
      if (enc === 'base64' || enc === 'base64url') return Buffer.from(value, enc).length;
      if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') return value.length;
      return utf8Encode(value).length;
    }
    static concat(list, totalLength) {
      var total = 0;
      for (var i = 0; i < list.length; i++) total += list[i].length;
      var out = new Buffer(totalLength === undefined ? total : totalLength);
      var offset = 0;
      for (var j = 0; j < list.length && offset < out.length; j++) {
        var part = list[j];
        var take = mathMin(part.length, out.length - offset);
        out.set(part.subarray ? part.subarray(0, take) : part.slice(0, take), offset);
        offset += take;
      }
      return out;
    }
    toString(encoding, start, end) {
      var enc = StringCtor(encoding || 'utf8').toLowerCase();
      var s = start === undefined ? 0 : mathMax(0, NumberCtor(start) || 0);
      var e = end === undefined ? this.length : mathMin(this.length, NumberCtor(end) || 0);
      if (s >= e) return '';
      if (enc === 'base64' || enc === 'base64url') {
        var b64 = bytesToBase64(this, s, e);
        if (enc === 'base64url') b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        return b64;
      }
      if (enc === 'hex') {
        var hex = '';
        for (var i = s; i < e; i++) hex += HEX_CHARS[(this[i] >> 4) & 15] + HEX_CHARS[this[i] & 15];
        return hex;
      }
      if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') return bytesToBinary(this, s, e);
      return utf8Decode(this, s, e);
    }
    equals(other) {
      if (!other || this.length !== other.length) return false;
      for (var i = 0; i < this.length; i++) if (this[i] !== other[i]) return false;
      return true;
    }
  }

  // ── URLSearchParams / URL (parsing delegated to a pure string RPC) ──────
  function decodeQueryPart(value) {
    try { return decodeURIComponent(StringCtor(value).replace(/\+/g, ' ')); }
    catch (e) { return StringCtor(value).replace(/\+/g, ' '); }
  }
  function encodeQueryPart(value) {
    return encodePart(StringCtor(value)).replace(/%20/g, '+').replace(/[!'()~]/g, function (ch) {
      return '%' + ch.charCodeAt(0).toString(16).toUpperCase();
    });
  }
  class URLSearchParams {
    constructor(init) {
      this._pairs = [];
      this._url = null;
      if (init === undefined || init === null) return;
      if (typeof init === 'string') {
        var text = init.charAt(0) === '?' ? init.slice(1) : init;
        if (!text) return;
        var parts = text.split('&');
        for (var i = 0; i < parts.length; i++) {
          if (!parts[i]) continue;
          var eq = parts[i].indexOf('=');
          var name = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
          var value = eq >= 0 ? parts[i].slice(eq + 1) : '';
          this._pairs.push([decodeQueryPart(name), decodeQueryPart(value)]);
        }
      } else if (init instanceof URLSearchParams) {
        for (var j = 0; j < init._pairs.length; j++) this._pairs.push([init._pairs[j][0], init._pairs[j][1]]);
      } else if (arrayIsArray(init)) {
        for (var k = 0; k < init.length; k++) this._pairs.push([StringCtor(init[k][0]), StringCtor(init[k][1])]);
      } else if (typeof init === 'object') {
        var keys = objectKeys(init);
        for (var m = 0; m < keys.length; m++) this._pairs.push([StringCtor(keys[m]), StringCtor(init[keys[m]])]);
      }
    }
    _changed() { if (this._url) this._url._setSearchFromParams(this.toString()); }
    append(name, value) { this._pairs.push([StringCtor(name), StringCtor(value)]); this._changed(); }
    delete(name) {
      name = StringCtor(name);
      var next = [];
      for (var i = 0; i < this._pairs.length; i++) if (this._pairs[i][0] !== name) next.push(this._pairs[i]);
      this._pairs = next;
      this._changed();
    }
    get(name) {
      name = StringCtor(name);
      for (var i = 0; i < this._pairs.length; i++) if (this._pairs[i][0] === name) return this._pairs[i][1];
      return null;
    }
    getAll(name) {
      name = StringCtor(name);
      var out = [];
      for (var i = 0; i < this._pairs.length; i++) if (this._pairs[i][0] === name) out.push(this._pairs[i][1]);
      return out;
    }
    has(name) { return this.get(name) !== null; }
    set(name, value) {
      name = StringCtor(name);
      value = StringCtor(value);
      var found = false;
      var next = [];
      for (var i = 0; i < this._pairs.length; i++) {
        if (this._pairs[i][0] === name) {
          if (!found) { next.push([name, value]); found = true; }
        } else next.push(this._pairs[i]);
      }
      if (!found) next.push([name, value]);
      this._pairs = next;
      this._changed();
    }
    sort() {
      this._pairs.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
      this._changed();
    }
    forEach(callback, thisArg) {
      for (var i = 0; i < this._pairs.length; i++) callback.call(thisArg, this._pairs[i][1], this._pairs[i][0], this);
    }
    entries() {
      var copy = [];
      for (var i = 0; i < this._pairs.length; i++) copy.push([this._pairs[i][0], this._pairs[i][1]]);
      return copy[Symbol.iterator]();
    }
    keys() {
      var out = [];
      for (var i = 0; i < this._pairs.length; i++) out.push(this._pairs[i][0]);
      return out[Symbol.iterator]();
    }
    values() {
      var out = [];
      for (var i = 0; i < this._pairs.length; i++) out.push(this._pairs[i][1]);
      return out[Symbol.iterator]();
    }
    toString() {
      var out = [];
      for (var i = 0; i < this._pairs.length; i++) out.push(encodeQueryPart(this._pairs[i][0]) + '=' + encodeQueryPart(this._pairs[i][1]));
      return out.join('&');
    }
  }
  if (Symbol.iterator) URLSearchParams.prototype[Symbol.iterator] = URLSearchParams.prototype.entries;

  class URL {
    constructor(input, base) {
      var baseText = base === undefined || base === null ? undefined : StringCtor(base);
      var raw = nativeParseUrl(StringCtor(input), baseText);
      var parsed = jsonParse(raw);
      if (!parsed.ok) throw new TypeError('Invalid URL');
      this._assign(parsed);
      this.searchParams = new URLSearchParams(this.search);
      this.searchParams._url = this;
    }
    _assign(parsed) {
      this.href = parsed.href;
      this.origin = parsed.origin;
      this.protocol = parsed.protocol;
      this.username = parsed.username;
      this.password = parsed.password;
      this.host = parsed.host;
      this.hostname = parsed.hostname;
      this.port = parsed.port;
      this.pathname = parsed.pathname;
      this.search = parsed.search;
      this.hash = parsed.hash;
    }
    _setSearchFromParams(query) {
      this.search = query ? '?' + query : '';
      var withoutHash = this.href.split('#')[0];
      var q = withoutHash.indexOf('?');
      if (q >= 0) withoutHash = withoutHash.slice(0, q);
      this.href = withoutHash + this.search + this.hash;
    }
    toString() { return this.href; }
    toJSON() { return this.href; }
  }
  URL.canParse = function (input, base) {
    try { new URL(input, base); return true; } catch (e) { return false; }
  };
  URL.parse = function (input, base) {
    try { return new URL(input, base); } catch (e) { return null; }
  };

  // ── AbortController / AbortSignal (cooperative guest-side implementation) ─
  function VegaSignal(deadline) {
    this.aborted = false;
    this.reason = undefined;
    this.onabort = null;
    this._listeners = [];
    this.__vegaDeadline = typeof deadline === 'number' ? deadline : Infinity;
  }
  VegaSignal.prototype.addEventListener = function (type, listener) {
    if (type !== 'abort' || typeof listener !== 'function') return;
    if (this._listeners.indexOf(listener) < 0) this._listeners.push(listener);
  };
  VegaSignal.prototype.removeEventListener = function (type, listener) {
    if (type !== 'abort') return;
    var idx = this._listeners.indexOf(listener);
    if (idx >= 0) this._listeners.splice(idx, 1);
  };
  VegaSignal.prototype.throwIfAborted = function () {
    if (this.aborted) throw (this.reason !== undefined ? this.reason : makeError('AbortError', 'The operation was aborted'));
  };
  function dispatchAbort(signal) {
    var event = { type: 'abort', target: signal, currentTarget: signal };
    try { if (typeof signal.onabort === 'function') signal.onabort.call(signal, event); } catch (e) {}
    var listeners = signal._listeners.slice();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i].call(signal, event); } catch (e2) {}
    }
  }
  function fireAbort(signal, reason) {
    if (signal.aborted) return;
    signal.aborted = true;
    signal.reason = reason !== undefined ? reason : makeError('AbortError', 'The operation was aborted');
    dispatchAbort(signal);
  }
  class AbortController {
    constructor() { this.signal = new VegaSignal(Infinity); }
    abort(reason) { fireAbort(this.signal, reason); }
  }
  var AbortSignalShim = {};
  AbortSignalShim.timeout = function (ms) {
    var n = NumberCtor(ms);
    if (!isFiniteFn(n) || n < 0) throw new RangeError('Invalid timeout');
    var signal = new VegaSignal(dateNow() + n);
    setTimeoutShim(function () {
      fireAbort(signal, makeError('TimeoutError', 'The operation timed out.'));
    }, n);
    return signal;
  };
  AbortSignalShim.any = function (signals) {
    var list = Array.from ? Array.from(signals) : sliceArgs(signals, 0);
    var controller = new AbortController();
    var deadline = Infinity;
    for (var i = 0; i < list.length; i++) {
      var sig = list[i];
      if (sig && typeof sig.__vegaDeadline === 'number' && sig.__vegaDeadline < deadline) deadline = sig.__vegaDeadline;
      if (sig && sig.aborted) { controller.abort(sig.reason); break; }
    }
    if (controller.signal._listeners.length === 0) {
      for (var j = 0; j < list.length; j++) {
        (function (sig) {
          if (sig && typeof sig.addEventListener === 'function') sig.addEventListener('abort', function () { controller.abort(sig.reason); });
        })(list[j]);
      }
    }
    controller.signal.__vegaDeadline = deadline;
    return controller.signal;
  };
  AbortSignalShim.abort = function (reason) { return fireAbort(new VegaSignal(Infinity), reason); };
  G.AbortController = AbortController;
  G.AbortSignal = AbortSignalShim;

  // ── Timers (host-driven; never run while an async RPC is suspended) ─────
  var timerCallbacks = new Map();
  function scheduleTimer(fn, ms, repeat, args) {
    if (typeof fn !== 'function') throw new TypeError('Timer callback must be a function');
    var n = NumberCtor(ms);
    if (!isFiniteFn(n) || n < 0) n = 0;
    n = mathMin(mathFloor(n), 2147483647);
    var id = nativeTimerAdd(n, repeat ? 1 : 0);
    timerCallbacks.set(id, { fn: fn, args: args, repeat: repeat });
    return id;
  }
  function setTimeoutShim(fn, ms) {
    return scheduleTimer(fn, ms, false, sliceArgs(arguments, 2));
  }
  function setIntervalShim(fn, ms) {
    return scheduleTimer(fn, ms, true, sliceArgs(arguments, 2));
  }
  function clearTimerShim(id) {
    var n = NumberCtor(id);
    if (!isFiniteFn(n)) return;
    timerCallbacks.delete(n);
    nativeTimerClear(n);
  }
  G.setTimeout = setTimeoutShim;
  G.setInterval = setIntervalShim;
  G.clearTimeout = clearTimerShim;
  G.clearInterval = clearTimerShim;
  G.queueMicrotask = function (fn) {
    if (typeof fn !== 'function') throw new TypeError('queueMicrotask callback must be a function');
    promiseResolve().then(fn);
  };
  G.__vegaFireTimer = function (id) {
    var entry = timerCallbacks.get(id);
    if (!entry) return;
    if (!entry.repeat) timerCallbacks.delete(id);
    entry.fn.apply(undefined, entry.args);
  };

  // ── Headers / Response / fetch RPC shim ──────────────────────────────────
  class Headers {
    constructor(init) {
      this._list = [];
      if (init === undefined || init === null) return;
      if (init instanceof Headers) {
        for (var i = 0; i < init._list.length; i++) this.append(init._list[i][0], init._list[i][1]);
      } else if (arrayIsArray(init)) {
        for (var j = 0; j < init.length; j++) this.append(init[j][0], init[j][1]);
      } else if (typeof init === 'object') {
        var keys = objectKeys(init);
        for (var k = 0; k < keys.length; k++) this.append(keys[k], init[keys[k]]);
      }
    }
    append(name, value) { this._list.push([StringCtor(name).toLowerCase(), StringCtor(value)]); }
    delete(name) {
      name = StringCtor(name).toLowerCase();
      var next = [];
      for (var i = 0; i < this._list.length; i++) if (this._list[i][0] !== name) next.push(this._list[i]);
      this._list = next;
    }
    get(name) {
      name = StringCtor(name).toLowerCase();
      var values = [];
      for (var i = 0; i < this._list.length; i++) if (this._list[i][0] === name) values.push(this._list[i][1]);
      return values.length ? values.join(', ') : null;
    }
    has(name) { return this.get(name) !== null; }
    set(name, value) {
      name = StringCtor(name).toLowerCase();
      this.delete(name);
      this._list.push([name, StringCtor(value)]);
    }
    forEach(callback, thisArg) {
      var copy = [];
      for (var i = 0; i < this._list.length; i++) copy.push([this._list[i][0], this._list[i][1]]);
      for (var j = 0; j < copy.length; j++) callback.call(thisArg, copy[j][1], copy[j][0], this);
    }
    entries() {
      var copy = [];
      for (var i = 0; i < this._list.length; i++) copy.push([this._list[i][0], this._list[i][1]]);
      return copy[Symbol.iterator]();
    }
    keys() {
      var out = [];
      for (var i = 0; i < this._list.length; i++) out.push(this._list[i][0]);
      return out[Symbol.iterator]();
    }
    values() {
      var out = [];
      for (var i = 0; i < this._list.length; i++) out.push(this._list[i][1]);
      return out[Symbol.iterator]();
    }
  }
  if (Symbol.iterator) Headers.prototype[Symbol.iterator] = Headers.prototype.entries;

  function headersToObject(headers) {
    var out = {};
    if (!headers) return out;
    if (headers instanceof Headers) {
      headers.forEach(function (value, name) { out[name] = value; });
      return out;
    }
    if (arrayIsArray(headers)) {
      for (var i = 0; i < headers.length; i++) out[StringCtor(headers[i][0]).toLowerCase()] = StringCtor(headers[i][1]);
      return out;
    }
    if (typeof headers === 'object') {
      var keys = objectKeys(headers);
      for (var j = 0; j < keys.length; j++) {
        var value = headers[keys[j]];
        if (value !== undefined && value !== null) out[StringCtor(keys[j]).toLowerCase()] = StringCtor(value);
      }
    }
    return out;
  }

  class ResponseLike {
    constructor(data) {
      this._raw = data;
      this.status = data.status;
      this.statusText = data.statusText || '';
      this.ok = data.okStatus !== undefined ? !!data.okStatus : !!data.ok;
      this.url = data.url || '';
      this.redirected = !!data.redirected;
      this.type = 'basic';
      this.headers = new Headers(data.headers || []);
      this._text = data.text;
      this._base64 = data.base64 || '';
      this.bodyUsed = false;
    }
    _consume() {
      if (this.bodyUsed) throw new TypeError('Body has already been consumed');
      this.bodyUsed = true;
    }
    text() {
      try { this._consume(); } catch (e) { return promiseReject(e); }
      return promiseResolve(this._text);
    }
    json() {
      try { this._consume(); } catch (e) { return promiseReject(e); }
      var text = this._text;
      return promiseResolve().then(function () { return jsonParse(text); });
    }
    arrayBuffer() {
      try { this._consume(); } catch (e) { return promiseReject(e); }
      var bytes = base64ToBytes(this._base64);
      return promiseResolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    clone() {
      var copy = new ResponseLike(this._raw);
      return copy;
    }
  }

  G.Headers = Headers;
  G.Response = ResponseLike;
  G.fetch = function (input, init) {
    init = init || {};
    var signal = init.signal || (input && typeof input === 'object' ? input.signal : null) || null;
    if (signal && signal.aborted) return promiseReject(signal.reason !== undefined ? signal.reason : makeError('AbortError', 'The operation was aborted'));
    var request;
    try {
      var url = typeof input === 'string' ? input : (input && typeof input.href === 'string' ? input.href : StringCtor(input));
      var method = init.method ? StringCtor(init.method).toUpperCase() : 'GET';
      request = { url: url, method: method, headers: headersToObject(init.headers) };
      if (init.body !== undefined && init.body !== null) {
        var body = init.body;
        if (typeof body === 'string') request.body = body;
        else if (body instanceof URLSearchParams) {
          request.body = body.toString();
          if (!request.headers['content-type']) request.headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
        } else if (body instanceof Uint8Array) {
          request.bodyBase64 = bytesToBase64(body, 0, body.length);
        } else if (body instanceof ArrayBuffer) {
          var view = new Uint8Array(body);
          request.bodyBase64 = bytesToBase64(view, 0, view.length);
        } else request.body = StringCtor(body);
      }
      if (signal && typeof signal.__vegaDeadline === 'number' && isFiniteFn(signal.__vegaDeadline)) {
        request.timeoutMs = mathMax(1, mathFloor(signal.__vegaDeadline - dateNow()));
      }
    } catch (e) {
      return promiseReject(toError(e));
    }
    return promiseResolve().then(function () {
      return nativeFetch(jsonStringify(request));
    }).then(function (raw) {
      var data = jsonParse(raw);
      if (!data.ok || data.error) {
        var err = makeError((data.error && data.error.name) || 'NetworkError', (data.error && data.error.message) || 'Network request failed');
        if (data.error && data.error.code) err.code = data.error.code;
        throw err;
      }
      return new ResponseLike(data);
    });
  };

  G.Buffer = Buffer;
  G.TextEncoder = TextEncoder;
  G.TextDecoder = TextDecoder;
  G.URL = URL;
  G.URLSearchParams = URLSearchParams;
  G.performance = { now: function () { return dateNow(); } };
  G.global = G;
})();
`;

/** Host-side sandbox runner. One instance may be shared; every invocation gets fresh Wasm/QuickJS state. */
export class QuickJsSandbox {
  private readonly http: SafeHttpClient;
  readonly limits: QuickJsSandboxLimits;

  constructor(options: QuickJsSandboxOptions) {
    if (!options || !options.http || typeof options.http.request !== 'function') {
      throw new SandboxError('SANDBOX_INVALID_REQUEST', 'QuickJsSandbox requires a SafeHttpClient');
    }
    this.http = options.http;
    const partial = options.limits ?? {};
    const requestedSource = clampInteger(partial.maxSourceBytes, DEFAULT_LIMITS.maxSourceBytes, 1024, MAX_GUEST_MODULE_BYTES);
    this.limits = {
      memoryLimitBytes: clampInteger(partial.memoryLimitBytes, DEFAULT_LIMITS.memoryLimitBytes, 1024 * 1024, 512 * 1024 * 1024),
      maxStackBytes: clampInteger(partial.maxStackBytes, DEFAULT_LIMITS.maxStackBytes, 32 * 1024, 8 * 1024 * 1024),
      timeoutMs: clampInteger(partial.timeoutMs, DEFAULT_LIMITS.timeoutMs, 50, 120_000),
      maxSourceBytes: requestedSource,
      maxFetchRequests: clampInteger(partial.maxFetchRequests, DEFAULT_LIMITS.maxFetchRequests, 0, 256),
      maxFetchBytes: clampInteger(partial.maxFetchBytes, DEFAULT_LIMITS.maxFetchBytes, 256, 32 * 1024 * 1024),
      maxTotalFetchBytes: clampInteger(partial.maxTotalFetchBytes, DEFAULT_LIMITS.maxTotalFetchBytes, 256, 128 * 1024 * 1024),
      maxRequestBodyBytes: clampInteger(partial.maxRequestBodyBytes, DEFAULT_LIMITS.maxRequestBodyBytes, 0, 4 * 1024 * 1024),
      maxResultBytes: clampInteger(partial.maxResultBytes, DEFAULT_LIMITS.maxResultBytes, 256, 32 * 1024 * 1024),
      maxTimers: clampInteger(partial.maxTimers, DEFAULT_LIMITS.maxTimers, 0, 256),
      maxTimerFirings: clampInteger(partial.maxTimerFirings, DEFAULT_LIMITS.maxTimerFirings, 0, 1000),
      minIntervalMs: clampInteger(partial.minIntervalMs, DEFAULT_LIMITS.minIntervalMs, 1, 5000),
      maxLogEntries: clampInteger(partial.maxLogEntries, DEFAULT_LIMITS.maxLogEntries, 0, 500),
      maxLogLength: clampInteger(partial.maxLogLength, DEFAULT_LIMITS.maxLogLength, 16, 2000),
      allowNetwork: partial.allowNetwork !== false,
    };
  }

  /**
   * Execute a CommonJS Nuvio-style bundle in a fresh QuickJS/Wasm sandbox and return its guest value.
   * Throws SandboxError on any limit violation, interruption, syntax error or guest exception.
   */
  async runGuest<T = unknown>(moduleSource: string, request: GuestCallRequest, options: GuestInvocationOptions = {}): Promise<SandboxInvocationResult<T>> {
    if (typeof moduleSource !== 'string' || moduleSource.trim().length === 0) {
      throw new SandboxError('SANDBOX_INVALID_REQUEST', 'Guest module source must be a non-empty string');
    }
    const sourceBytes = Buffer.byteLength(moduleSource, 'utf8');
    if (sourceBytes > this.limits.maxSourceBytes || sourceBytes > MAX_GUEST_MODULE_BYTES) {
      throw new SandboxError('SANDBOX_SOURCE_TOO_LARGE', `Guest module source exceeds ${Math.min(this.limits.maxSourceBytes, MAX_GUEST_MODULE_BYTES)} byte limit`);
    }
    const call = normalizeCallRequest(request);
    const callLiteral = buildGuestCallLiteral(call, options.callStyle ?? 'object', options.typeFormat ?? 'stremio');
    const outerSignal = options.signal;
    if (outerSignal?.aborted) throw new SandboxError('SANDBOX_ABORTED', 'Guest execution aborted before start');

    const startedAt = Date.now();
    const limits = this.limits;
    const timeoutMs = limits.timeoutMs;
    const deadlineAt = startedAt + timeoutMs;
    const logs: SandboxLogEntry[] = [];
    let timedOut = false;
    let outerAborted = false;
    let memoryExceeded = false;

    const controller = new AbortController();
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    deadlineTimer.unref?.();
    const onOuterAbort = (): void => {
      outerAborted = true;
      controller.abort();
    };
    if (outerSignal) {
      if (outerSignal.aborted) onOuterAbort();
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }

    let module: Awaited<ReturnType<typeof newQuickJSAsyncWASMModule>> | undefined;
    let runtime: QuickJSAsyncRuntime | undefined;
    let ctx: QuickJSAsyncContext | undefined;
    let fireTimerHandle: QuickJSHandle | undefined;
    const ownedHandles: QuickJSHandle[] = [];
    const pendingDeferreds = new Set<QuickJSDeferredPromise>();
    const inflightHostCalls = new Set<Promise<void>>();
    let tearingDown = false;
    let resolution: { value?: QuickJSHandle; error?: QuickJSHandle } | undefined;
    let resolutionHandled = false;
    const timers = new Map<number, TimerEntry>();
    let nextTimerId = 1;
    let timerFirings = 0;
    let fetchRequests = 0;
    let fetchBytes = 0;
    let hardError: SandboxError | undefined;

    const createHostError = (): SandboxError => {
      if (outerAborted) return new SandboxError('SANDBOX_ABORTED', 'Guest execution aborted');
      if (memoryExceeded) return new SandboxError('SANDBOX_MEMORY', `Guest exceeded the ${limits.memoryLimitBytes} byte memory limit`);
      if (timedOut || Date.now() >= deadlineAt) return new SandboxError('SANDBOX_TIMEOUT', `Guest execution exceeded the ${timeoutMs}ms time limit`);
      return new SandboxError('SANDBOX_EXECUTION', 'Guest execution failed');
    };

    try {
      module = await newQuickJSAsyncWASMModule();
      // If the caller aborted or the deadline passed while Wasm was compiling, never enter guest code.
      if (outerAborted) throw new SandboxError('SANDBOX_ABORTED', 'Guest execution aborted');
      if (timedOut || Date.now() >= deadlineAt) throw new SandboxError('SANDBOX_TIMEOUT', `Guest execution exceeded the ${timeoutMs}ms time limit`);

      // Defense-in-depth: in some Emscripten builds malloc_usable_size returns 0 so QuickJS's
      // JS_SetMemoryLimit only catches single large allocations. Bounding Wasm linear memory
      // growth catches cumulative allocations too.
      let wasmMemory: WebAssembly.Memory | undefined;
      let maxWasmBytes = Infinity;
      try {
        wasmMemory = module.getWasmMemory();
        maxWasmBytes = wasmMemory.buffer.byteLength + limits.memoryLimitBytes;
      } catch {
        wasmMemory = undefined;
      }
      const assertMemoryLimit = (): void => {
        if (wasmMemory && wasmMemory.buffer.byteLength > maxWasmBytes) {
          memoryExceeded = true;
          throw createHostError();
        }
      };

      runtime = module.newRuntime();
      runtime.setMemoryLimit(limits.memoryLimitBytes);
      runtime.setMaxStackSize(limits.maxStackBytes);
      runtime.setInterruptHandler(() => {
        if (outerAborted) return true;
        if (wasmMemory && wasmMemory.buffer.byteLength > maxWasmBytes) {
          memoryExceeded = true;
          return true;
        }
        if (timedOut || Date.now() >= deadlineAt) {
          timedOut = true;
          return true;
        }
        return false;
      });
      ctx = runtime.newContext();
      const context = ctx;

      // ── Native RPC: sanitized console sink ───────────────────────────────
      const consoleHandle = context.newFunction('__vegaNativeConsole', (levelHandle, messageHandle) => {
        if (logs.length >= limits.maxLogEntries) return;
        const level = sanitizeLogLevel(context.getString(levelHandle));
        const message = redactSandboxText(context.getString(messageHandle), limits.maxLogLength);
        logs.push({ level, message });
      });
      context.setProp(context.global, '__vegaNativeConsole', consoleHandle);
      ownedHandles.push(consoleHandle);

      const atobHandle = context.newFunction('__vegaNativeAtob', (valueHandle) => {
        const value = context.getString(valueHandle);
        if (value.length > 8 * 1024 * 1024) throw new Error('atob input exceeds limit');
        const cleaned = value.replace(/\s+/g, '');
        if (cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.indexOf('=') >= 0 && cleaned.indexOf('=') < cleaned.length - 2) {
          throw new Error('InvalidCharacterError: The string to be decoded is not correctly encoded');
        }
        return context.newString(Buffer.from(cleaned, 'base64').toString('latin1'));
      });
      context.setProp(context.global, '__vegaNativeAtob', atobHandle);
      ownedHandles.push(atobHandle);

      const btoaHandle = context.newFunction('__vegaNativeBtoa', (valueHandle) => {
        const value = context.getString(valueHandle);
        if (value.length > 8 * 1024 * 1024) throw new Error('btoa input exceeds limit');
        for (let i = 0; i < value.length; i += 1) {
          if (value.charCodeAt(i) > 255) throw new Error('InvalidCharacterError: The string to be encoded contains characters outside of the Latin1 range');
        }
        return context.newString(Buffer.from(value, 'latin1').toString('base64'));
      });
      context.setProp(context.global, '__vegaNativeBtoa', btoaHandle);
      ownedHandles.push(btoaHandle);

      const utf8EncodeHandle = context.newFunction('__vegaNativeUtf8ToBase64', (valueHandle) => {
        const value = context.getString(valueHandle);
        return context.newString(Buffer.from(value, 'utf8').toString('base64'));
      });
      context.setProp(context.global, '__vegaNativeUtf8ToBase64', utf8EncodeHandle);
      ownedHandles.push(utf8EncodeHandle);

      const utf8DecodeHandle = context.newFunction('__vegaNativeBase64ToUtf8', (valueHandle) => {
        const value = context.getString(valueHandle);
        return context.newString(Buffer.from(value, 'base64').toString('utf8'));
      });
      context.setProp(context.global, '__vegaNativeBase64ToUtf8', utf8DecodeHandle);
      ownedHandles.push(utf8DecodeHandle);

      const parseUrlHandle = context.newFunction('__vegaNativeParseUrl', (inputHandle, baseHandle) => {
        const input = context.getString(inputHandle).slice(0, MAX_URL_CHARS);
        const hasBase = context.typeof(baseHandle) !== 'undefined' && context.typeof(baseHandle) !== 'null';
        const base = hasBase ? context.getString(baseHandle).slice(0, MAX_URL_CHARS) : undefined;
        try {
          const parsed = base === undefined ? new URL(input) : new URL(input, base);
          return context.newString(JSON.stringify({
            ok: true,
            href: parsed.href,
            origin: parsed.origin,
            protocol: parsed.protocol,
            username: parsed.username,
            password: parsed.password,
            host: parsed.host,
            hostname: parsed.hostname,
            port: parsed.port,
            pathname: parsed.pathname,
            search: parsed.search,
            hash: parsed.hash,
          }));
        } catch {
          return context.newString('{"ok":false}');
        }
      });
      context.setProp(context.global, '__vegaNativeParseUrl', parseUrlHandle);
      ownedHandles.push(parseUrlHandle);

      // ── Native RPC: cooperative timer registry ───────────────────────────
      const timerAddHandle = context.newFunction('__vegaNativeTimerAdd', (delayHandle, repeatHandle) => {
        const repeat = context.getNumber(repeatHandle) !== 0;
        const rawDelay = context.getNumber(delayHandle);
        if (timers.size >= limits.maxTimers) throw new Error('Timer limit exceeded');
        const now = Date.now();
        const remaining = Math.max(0, deadlineAt - now);
        let delay = Number.isFinite(rawDelay) ? Math.max(0, Math.floor(rawDelay)) : 0;
        if (repeat) delay = Math.min(Math.max(delay, limits.minIntervalMs), Math.max(1, remaining));
        else delay = Math.min(delay, Math.max(0, remaining));
        const id = nextTimerId;
        nextTimerId += 1;
        timers.set(id, { dueAt: now + delay, intervalMs: delay, repeat, fires: 0 });
        return context.newNumber(id);
      });
      context.setProp(context.global, '__vegaNativeTimerAdd', timerAddHandle);
      ownedHandles.push(timerAddHandle);

      const timerClearHandle = context.newFunction('__vegaNativeTimerClear', (idHandle) => {
        timers.delete(context.getNumber(idHandle));
      });
      context.setProp(context.global, '__vegaNativeTimerClear', timerClearHandle);
      ownedHandles.push(timerClearHandle);

      // ── Native RPC: guarded HTTP fetch (asyncified) ──────────────────────
      const buildFetchError = (name: string, message: string, code?: string): Record<string, unknown> => ({
        ok: false,
        error: { name, message: redactSandboxText(message, 300), ...(code ? { code } : {}) },
      });

      const executeFetch = async (raw: string): Promise<Record<string, unknown>> => {
        if (!raw) return buildFetchError('TypeError', 'Invalid fetch request');
        if (raw.length > MAX_REQUEST_JSON_CHARS) return buildFetchError('TypeError', 'Fetch request is too large');
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return buildFetchError('TypeError', 'Invalid fetch request');
        }
        if (!isRecord(parsed)) return buildFetchError('TypeError', 'Invalid fetch request');
        const url = typeof parsed.url === 'string' ? parsed.url.trim() : '';
        if (!url || url.length > MAX_URL_CHARS) return buildFetchError('TypeError', 'Invalid URL');
        const method = typeof parsed.method === 'string' ? parsed.method.toUpperCase() : 'GET';
        if (!ALLOWED_METHODS.has(method)) return buildFetchError('TypeError', `Unsupported HTTP method: ${method.slice(0, 20)}`);
        if (!limits.allowNetwork) return buildFetchError('NetworkError', 'Network access is disabled for this sandbox');

        if (fetchRequests >= limits.maxFetchRequests) {
          hardError = new SandboxError('SANDBOX_LIMIT', `Guest exceeded the ${limits.maxFetchRequests} fetch request limit`);
          return buildFetchError('SandboxLimitError', 'Fetch request limit exceeded');
        }
        fetchRequests += 1;

        const headers: Record<string, string> = {};
        let headerTotal = 0;
        if (isRecord(parsed.headers)) {
          const entries = Object.entries(parsed.headers);
          if (entries.length > MAX_HEADERS) return buildFetchError('TypeError', 'Too many request headers');
          for (const [rawName, rawValue] of entries) {
            if (typeof rawValue !== 'string' && typeof rawValue !== 'number' && typeof rawValue !== 'boolean') continue;
            const name = rawName.toLowerCase();
            if (!HEADER_NAME_PATTERN.test(name) || name.length > MAX_HEADER_NAME) return buildFetchError('TypeError', 'Invalid request header name');
            if (BLOCKED_REQUEST_HEADERS.has(name)) continue;
            const value = String(rawValue).replace(/[\r\n\u0000]/g, ' ').trim();
            if (!value) continue;
            if (value.length > MAX_HEADER_VALUE) return buildFetchError('TypeError', 'Request header value is too long');
            headerTotal += name.length + value.length + 4;
            if (headerTotal > MAX_HEADER_TOTAL) return buildFetchError('TypeError', 'Request headers exceed limit');
            headers[name] = value;
          }
        }

        let body: Buffer | undefined;
        if (method !== 'GET' && method !== 'HEAD') {
          if (typeof parsed.bodyBase64 === 'string') {
            if (parsed.bodyBase64.length > limits.maxRequestBodyBytes * 2) return buildFetchError('TypeError', 'Request body exceeds limit');
            body = Buffer.from(parsed.bodyBase64, 'base64');
          } else if (typeof parsed.body === 'string' && parsed.body.length > 0) {
            body = Buffer.from(parsed.body, 'utf8');
          }
          if (body && body.length > limits.maxRequestBodyBytes) return buildFetchError('TypeError', 'Request body exceeds limit');
        }

        const now = Date.now();
        const remaining = Math.max(1, deadlineAt - now);
        const requestedTimeout = typeof parsed.timeoutMs === 'number' && Number.isFinite(parsed.timeoutMs) ? Math.max(1, Math.floor(parsed.timeoutMs)) : remaining;
        const requestTimeout = Math.min(remaining, requestedTimeout);
        try {
          const response = await this.http.request(url, {
            method,
            headers,
            body: body ? new Uint8Array(body) : null,
            signal: controller.signal,
            timeoutMs: requestTimeout,
            maxBytes: limits.maxFetchBytes,
          });
          if (fetchBytes + response.body.length > limits.maxTotalFetchBytes) {
            hardError = new SandboxError('SANDBOX_LIMIT', 'Guest exceeded the total fetch byte limit');
            return buildFetchError('SandboxLimitError', 'Total fetch response limit exceeded');
          }
          fetchBytes += response.body.length;
          const outHeaders: Array<[string, string]> = [];
          response.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (lower === 'set-cookie' || lower === 'set-cookie2') return;
            outHeaders.push([lower, value]);
          });
          return {
            ok: true,
            status: response.status,
            okStatus: response.ok,
            statusText: '',
            url: response.url,
            redirected: false,
            headers: outHeaders,
            text: response.body.toString('utf8'),
            base64: response.body.toString('base64'),
          };
        } catch (error) {
          if (outerAborted || controller.signal.aborted || timedOut) return buildFetchError('AbortError', 'Request aborted');
          const err = error as { name?: string; message?: string; code?: string };
          return buildFetchError('NetworkError', err.message || 'Network request failed', err.code);
        }
      };

      // Use a QuickJS deferred promise instead of newAsyncifiedFunction so executePendingJobs()
      // never triggers Emscripten Asyncify stack unwinding mid-turn.
      const fetchHandle = context.newFunction('__vegaNativeFetch', (requestHandle) => {
        let raw = '';
        if (requestHandle) {
          try {
            raw = context.getString(requestHandle);
          } catch {
            raw = '';
          }
        }
        const deferred = context.newPromise();
        pendingDeferreds.add(deferred);
        let release!: () => void;
        const settled = new Promise<void>(resolve => { release = resolve; });
        inflightHostCalls.add(settled);

        const settleDeferred = (payload: Record<string, unknown>): void => {
          pendingDeferreds.delete(deferred);
          if (tearingDown || !context.alive || !deferred.alive) return;
          try {
            const payloadHandle = context.newString(JSON.stringify(payload));
            try {
              deferred.resolve(payloadHandle);
            } finally {
              if (payloadHandle.alive) payloadHandle.dispose();
            }
          } catch {
            try { if (deferred.alive) deferred.dispose(); } catch { /* best-effort cleanup */ }
          }
        };

        void (async () => {
          let payload: Record<string, unknown>;
          if (hardError) {
            payload = buildFetchError('SandboxLimitError', hardError.message);
          } else {
            try {
              payload = await executeFetch(raw);
            } catch (error) {
              const err = error as { name?: string; message?: string; code?: string };
              payload = buildFetchError(err.name === 'SandboxError' ? 'SandboxLimitError' : 'NetworkError', err.message || 'Network request failed', err.code);
            }
          }
          settleDeferred(payload);
        })().finally(() => {
          pendingDeferreds.delete(deferred);
          release();
          inflightHostCalls.delete(settled);
        });

        return deferred.handle;
      });
      context.setProp(context.global, '__vegaNativeFetch', fetchHandle);
      ownedHandles.push(fetchHandle);

      // ── Load shims into the guest ────────────────────────────────────────
      const preludeResult = await context.evalCodeAsync(GUEST_PRELUDE, 'vega:shims.js', { type: 'global' });
      if (preludeResult.error) {
        const info = readGuestError(context, preludeResult.error);
        preludeResult.error.dispose();
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        if (info.name === 'InternalError' && /interrupt/i.test(info.message)) throw createHostError();
        if (/out of memory/i.test(info.message) || info.dumped === null) throw new SandboxError('SANDBOX_MEMORY', 'Guest exceeded the memory limit while initialising');
        throw new SandboxError('SANDBOX_EXECUTION', `Sandbox shim initialisation failed: ${info.name}: ${info.message}`);
      }
      preludeResult.value.dispose();
      if (outerAborted) throw createHostError();
      if (timedOut || Date.now() >= deadlineAt) throw createHostError();
      assertMemoryLimit();

      fireTimerHandle = context.getProp(context.global, '__vegaFireTimer');

      // ── Evaluate the untrusted CommonJS module ───────────────────────────
      const wrappedSource = `(function(module, exports, __filename, __dirname) {\n${moduleSource}\n})`;
      const bootCode = [
        'globalThis.__vegaModule = { exports: {} };',
        `globalThis.__vegaFactory = ${wrappedSource};`,
        'globalThis.__vegaFactory.call(globalThis.__vegaModule.exports, globalThis.__vegaModule, globalThis.__vegaModule.exports, "vega-provider.js", "/vega");',
        'delete globalThis.__vegaFactory;',
      ].join('\n');
      const bootResult = await context.evalCodeAsync(bootCode, 'vega:provider.js', { type: 'global' });
      if (bootResult.error) {
        const info = readGuestError(context, bootResult.error);
        bootResult.error.dispose();
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        if (info.name === 'InternalError' && /interrupt/i.test(info.message)) throw createHostError();
        if (/out of memory/i.test(info.message) || info.dumped === null) throw new SandboxError('SANDBOX_MEMORY', 'Guest exceeded the memory limit while loading');
        throw new SandboxError('SANDBOX_EXECUTION', `Guest module failed to load: ${info.name}: ${info.message}`);
      }
      bootResult.value.dispose();
      if (outerAborted) throw createHostError();
      if (timedOut || Date.now() >= deadlineAt) throw createHostError();
      assertMemoryLimit();

      // ── Invoke getStreams and drive promises/timers until settlement ─────
      const invokeCode = [
        '(function () {',
        '  var m = globalThis.__vegaModule;',
        '  var e = m && m.exports;',
        "  var f = typeof e === 'function' && !(e && e.getStreams) ? e : (e && e.getStreams);",
        "  if (typeof f !== 'function') throw new Error('Module does not export getStreams');",
        `  return f.apply(e, [${callLiteral.code}]);`,
        '})()',
      ].join('\n');
      const invokeResult = await context.evalCodeAsync(invokeCode, 'vega:invoke.js', { type: 'global' });
      if (invokeResult.error) {
        const info = readGuestError(context, invokeResult.error);
        invokeResult.error.dispose();
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        if (info.name === 'InternalError' && /interrupt/i.test(info.message)) throw createHostError();
        if (/out of memory/i.test(info.message) || info.dumped === null) throw new SandboxError('SANDBOX_MEMORY', 'Guest exceeded the memory limit');
        throw new SandboxError('SANDBOX_EXECUTION', `Guest getStreams failed: ${info.name}: ${info.message}`);
      }

      // resolvePromise does NOT dispose its argument; dispose invokeResult.value once wrapped.
      let settled = false;
      let nativeRejection: unknown;
      let resolvedPromise: ReturnType<QuickJSAsyncContext['resolvePromise']>;
      try {
        resolvedPromise = context.resolvePromise(invokeResult.value);
      } finally {
        if (invokeResult.value.alive) invokeResult.value.dispose();
      }
      resolvedPromise.then(
        result => { resolution = result as { value?: QuickJSHandle; error?: QuickJSHandle }; settled = true; },
        error => { nativeRejection = error; settled = true; },
      );

      let graceUntil = 0;
      let pumpError: SandboxError | undefined;
      let pendingJobError: { handle: QuickJSHandle } | undefined;

      while (!settled) {
        if (hardError) break;
        const now = Date.now();
        const aborting = outerAborted || timedOut || controller.signal.aborted;
        if (aborting) {
          if (graceUntil === 0) graceUntil = now + 180;
          if (now >= graceUntil) break;
        }
        if (!hardError) {
          if (!aborting) {
            let dueId: number | undefined;
            for (const [id, timer] of timers) {
              if (timer.dueAt <= now && (dueId === undefined || timer.dueAt < (timers.get(dueId)?.dueAt ?? Infinity))) dueId = id;
            }
            if (dueId !== undefined) {
              const timer = timers.get(dueId)!;
              if (timer.fires >= limits.maxTimerFirings) {
                timers.delete(dueId);
              } else {
                timer.fires += 1;
                timerFirings += 1;
                if (timer.repeat) {
                  if (timerFirings > limits.maxTimerFirings) timers.delete(dueId);
                  else timer.dueAt = now + timer.intervalMs;
                } else {
                  timers.delete(dueId);
                }
                if (fireTimerHandle && fireTimerHandle.alive) {
                  const idHandle = context.newNumber(dueId);
                  try {
                    const timerResult = context.callFunction(fireTimerHandle, context.undefined, idHandle);
                    if (timerResult && typeof timerResult === 'object' && 'error' in timerResult && timerResult.error) {
                      const info = readGuestError(context, timerResult.error);
                      timerResult.error.dispose();
                      if (outerAborted || timedOut || Date.now() >= deadlineAt) pumpError = createHostError();
                      else if (info.name === 'InternalError' && /interrupt/i.test(info.message)) pumpError = createHostError();
                      else pumpError = new SandboxError('SANDBOX_EXECUTION', `Guest timer callback failed: ${info.name}: ${info.message}`);
                    } else if (timerResult && typeof timerResult === 'object' && 'value' in timerResult && timerResult.value) {
                      timerResult.value.dispose();
                    }
                  } finally {
                    idHandle.dispose();
                  }
                  if (pumpError) break;
                  assertMemoryLimit();
                }
              }
            }
          }
          if (!hardError) {
            let jobResult: unknown;
            try {
              jobResult = runtime.executePendingJobs();
            } catch (error) {
              pumpError = new SandboxError('SANDBOX_EXECUTION', `Guest pending-job execution failed: ${redactSandboxText((error as Error).message ?? String(error), 300)}`);
              break;
            }
            if (isRecord(jobResult) && 'error' in jobResult && jobResult.error) {
              pendingJobError = { handle: jobResult.error as QuickJSHandle };
              break;
            }
            assertMemoryLimit();
          }
        }
        await delay(1);
      }

      if (pumpError) throw pumpError;

      if (pendingJobError) {
        const handle = pendingJobError.handle;
        const info = readGuestError(context, handle);
        handle.dispose();
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        if (info.name === 'InternalError' && /interrupt/i.test(info.message)) throw createHostError();
        if (/out of memory/i.test(info.message)) throw new SandboxError('SANDBOX_MEMORY', 'Guest exceeded the memory limit');
        throw new SandboxError('SANDBOX_EXECUTION', `Guest asynchronous execution failed: ${info.name}: ${info.message}`);
      }

      if (hardError) throw hardError;
      if (outerAborted) throw createHostError();
      if (timedOut || Date.now() >= deadlineAt) throw createHostError();
      assertMemoryLimit();

      if (!settled) {
        // Deadline/abort fired while settlement was still in flight.
        await Promise.race([resolvedPromise.then(() => undefined, () => undefined), delay(150)]);
        throw createHostError();
      }
      if (nativeRejection) {
        throw new SandboxError('SANDBOX_EXECUTION', `Guest promise bridge failed: ${redactSandboxText((nativeRejection as Error)?.message ?? String(nativeRejection), 300)}`);
      }
      if (!resolution) throw new SandboxError('SANDBOX_EXECUTION', 'Guest returned no resolution');
      if (resolution.error) {
        resolutionHandled = true;
        const info = readGuestError(context, resolution.error);
        resolution.error.dispose();
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        if (info.name === 'InternalError' && /interrupt/i.test(info.message)) throw createHostError();
        if (/out of memory/i.test(info.message) || info.dumped === null) throw new SandboxError('SANDBOX_MEMORY', 'Guest exceeded the memory limit');
        throw new SandboxError('SANDBOX_EXECUTION', `Guest getStreams rejected: ${info.name}: ${info.message}`);
      }
      const valueHandle = resolution.value;
      resolutionHandled = true;
      let dumped: unknown;
      try {
        if (!valueHandle) throw new Error('missing value handle');
        dumped = context.dump(valueHandle);
      } catch (error) {
        if (outerAborted || timedOut || Date.now() >= deadlineAt) throw createHostError();
        throw new SandboxError('SANDBOX_EXECUTION', `Guest result could not be read: ${redactSandboxText((error as Error)?.message ?? String(error), 300)}`);
      } finally {
        if (valueHandle?.alive) valueHandle.dispose();
      }
      let serializedSize = 0;
      try {
        const serialized = JSON.stringify(dumped);
        serializedSize = serialized === undefined ? 0 : Buffer.byteLength(serialized, 'utf8');
      } catch {
        throw new SandboxError('SANDBOX_EXECUTION', 'Guest result is not serializable');
      }
      if (serializedSize > limits.maxResultBytes) {
        throw new SandboxError('SANDBOX_LIMIT', `Guest result exceeds the ${limits.maxResultBytes} byte limit`);
      }
      if (outerAborted) throw createHostError();
      if (timedOut || Date.now() >= deadlineAt) throw createHostError();

      return {
        value: dumped as T,
        logs: logs.slice(),
        durationMs: Date.now() - startedAt,
        fetchRequests,
        fetchBytes,
      };
    } catch (error) {
      if (error instanceof SandboxError) throw error;
      if (outerAborted || timedOut || controller.signal.aborted) throw createHostError();
      throw new SandboxError('SANDBOX_EXECUTION', `Sandbox failed: ${redactSandboxText((error as Error)?.message ?? String(error), 300)}`);
    } finally {
      tearingDown = true;
      clearTimeout(deadlineTimer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
      if (!controller.signal.aborted) controller.abort();
      if (inflightHostCalls.size > 0) {
        await Promise.race([Promise.allSettled([...inflightHostCalls]), delay(300)]);
      }
      // Allow Emscripten's asyncify resume microtask to finish before tearing down the Wasm runtime.
      await new Promise<void>(resolve => { const immediate = setImmediate(resolve); immediate.unref?.(); });
      if (!resolutionHandled && resolution) {
        try { if (resolution.error?.alive) resolution.error.dispose(); } catch { /* best-effort cleanup */ }
        try { if (resolution.value?.alive) resolution.value.dispose(); } catch { /* best-effort cleanup */ }
      }
      for (const deferred of pendingDeferreds) {
        try { if (deferred.alive) deferred.dispose(); } catch { /* best-effort cleanup */ }
      }
      pendingDeferreds.clear();
      try { fireTimerHandle?.dispose(); } catch { /* best-effort cleanup after interruption */ }
      for (const handle of ownedHandles) {
        try { if (handle.alive) handle.dispose(); } catch { /* best-effort cleanup */ }
      }
      try { if (ctx?.alive) ctx.dispose(); } catch { /* best-effort cleanup */ }
      try { if (runtime?.alive) runtime.dispose(); } catch { /* best-effort cleanup */ }
    }
  }
}

export function createQuickJsSandbox(options: QuickJsSandboxOptions): QuickJsSandbox {
  return new QuickJsSandbox(options);
}

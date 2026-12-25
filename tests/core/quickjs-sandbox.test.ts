import { afterEach, describe, expect, it, vi } from 'vitest';
import { EgressError, type HttpResponse, type SafeHttpClient, type SafeRequestInit } from '../../src/core/http.js';
import {
  MAX_GUEST_MODULE_BYTES,
  QuickJsSandbox,
  SandboxError,
  createQuickJsSandbox,
  redactSandboxText,
} from '../../src/core/quickjs-sandbox.js';

function makeResponse(
  body: string | Buffer,
  options: {
    status?: number;
    url?: string;
    headers?: Record<string, string>;
  } = {},
): HttpResponse {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  const status = options.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    url: options.url ?? 'https://example.test/resource',
    headers: new Headers(options.headers ?? { 'content-type': 'application/json' }),
    body: buf,
  };
}

function makeMockHttp(
  impl?: (url: string | URL, init?: SafeRequestInit & { maxBytes?: number }) => Promise<HttpResponse>,
): { http: SafeHttpClient; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(
    impl ?? (async () => makeResponse(JSON.stringify({ ok: true }))),
  );
  return { http: { request } as unknown as SafeHttpClient, request };
}

describe('QuickJsSandbox', { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('pure module execution and call styles', () => {
    it('executes a CommonJS getStreams export with object call style (stremio format)', async () => {
      const { http, request } = makeMockHttp();
      const sandbox = createQuickJsSandbox({ http });

      const source = `
        module.exports = {
          getStreams: async function (args) {
            return { received: args };
          },
        };
      `;

      const result = await sandbox.runGuest<{ received: Record<string, unknown> }>(source, {
        title: 'Example Show',
        type: 'series',
        year: 2024,
        imdbId: 'TT1234567',
        tmdbId: '98765',
        season: 2,
        episode: 5,
      });

      expect(result.value.received).toEqual({
        id: '98765',
        title: 'Example Show',
        type: 'series',
        mediaType: 'tv',
        isSeries: true,
        year: 2024,
        imdbId: 'tt1234567',
        tmdbId: '98765',
        season: 2,
        episode: 5,
      });
      expect(result.fetchRequests).toBe(0);
      expect(result.fetchBytes).toBe(0);
      expect(request).not.toHaveBeenCalled();
    });

    it('supports nuvio typeFormat for object call style', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http });

      const source = `
        module.exports.getStreams = function (args) {
          return { type: args.type, mediaType: args.mediaType, isSeries: args.isSeries };
        };
      `;

      const result = await sandbox.runGuest(
        source,
        { title: 'Pilot', type: 'series', tmdbId: '101', season: 1, episode: 1 },
        { callStyle: 'object', typeFormat: 'nuvio' },
      );

      expect(result.value).toEqual({ type: 'tv', mediaType: 'tv', isSeries: true });
    });

    it('supports positional call style and direct function export', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http });

      const source = `
        module.exports = function (id, mediaType, season, episode) {
          return { id: id, mediaType: mediaType, season: season, episode: episode };
        };
      `;

      const movie = await sandbox.runGuest(
        source,
        { type: 'movie', tmdbId: '42', season: 1, episode: 2 },
        { callStyle: 'positional' },
      );
      expect(movie.value).toEqual({ id: '42', mediaType: 'movie', season: null, episode: null });

      const series = await sandbox.runGuest(
        source,
        { type: 'series', tmdbId: '77', season: 3, episode: 9 },
        { callStyle: 'positional' },
      );
      expect(series.value).toEqual({ id: '77', mediaType: 'tv', season: 3, episode: 9 });
    });

    it('rejects empty source, invalid requests, and oversized source modules', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { maxSourceBytes: 1024 } });

      await expect(sandbox.runGuest('   ', { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_INVALID_REQUEST',
      });
      await expect(
        sandbox.runGuest('module.exports = () => [];', { type: 'invalid' as 'movie' }),
      ).rejects.toMatchObject({ code: 'SANDBOX_INVALID_REQUEST' });

      const oversized = `module.exports = () => '${'a'.repeat(1200)}';`;
      await expect(sandbox.runGuest(oversized, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_SOURCE_TOO_LARGE',
      });

      expect(new QuickJsSandbox({ http, limits: { maxSourceBytes: MAX_GUEST_MODULE_BYTES + 100 } }).limits.maxSourceBytes).toBe(
        MAX_GUEST_MODULE_BYTES,
      );
    });
  });

  describe('async fetch RPC and timer/promise pumping', () => {
    it('routes fetch exclusively through injected SafeHttpClient and strips unsafe headers', async () => {
      const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('raw globalThis.fetch must never be called');
      });
      const payload = JSON.stringify({ streams: [{ title: '1080p' }] });
      const { http, request } = makeMockHttp(async () =>
        makeResponse(payload, {
          status: 200,
          url: 'https://api.example.test/streams',
          headers: {
            'content-type': 'application/json',
            'x-custom': 'ok',
            'set-cookie': 'session=secret',
          },
        }),
      );
      const sandbox = new QuickJsSandbox({ http, limits: { maxFetchBytes: 4096 } });

      const source = `
        module.exports = {
          getStreams: async function () {
            const res = await fetch('https://api.example.test/streams', {
              method: 'POST',
              headers: {
                'x-test': 'yes',
                'cookie': 'evil=1',
                'host': 'spoof.local',
              },
              body: 'hello=world',
            });
            const data = await res.json();
            return {
              status: res.status,
              ok: res.ok,
              header: res.headers.get('x-custom'),
              setCookie: res.headers.get('set-cookie'),
              data: data,
            };
          },
        };
      `;

      const result = await sandbox.runGuest(source, { type: 'movie', tmdbId: '1' });

      expect(globalFetchSpy).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = request.mock.calls[0] as [string, SafeRequestInit & { maxBytes?: number }];
      expect(calledUrl).toBe('https://api.example.test/streams');
      expect(calledInit.method).toBe('POST');
      expect(calledInit.headers).toEqual({ 'x-test': 'yes' });
      expect(calledInit.maxBytes).toBe(4096);
      expect(Buffer.from(calledInit.body as Uint8Array).toString('utf8')).toBe('hello=world');

      expect(result.value).toEqual({
        status: 200,
        ok: true,
        header: 'ok',
        setCookie: null,
        data: { streams: [{ title: '1080p' }] },
      });
      expect(result.fetchRequests).toBe(1);
      expect(result.fetchBytes).toBe(Buffer.byteLength(payload, 'utf8'));
    });

    it('supports setTimeout, clearTimeout, queueMicrotask, and Promise chaining', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { timeoutMs: 3000 } });

      const source = `
        module.exports = {
          getStreams: async function () {
            const events = [];
            const cancelled = setTimeout(function () { events.push('cancelled'); }, 5);
            clearTimeout(cancelled);
            queueMicrotask(function () { events.push('microtask'); });
            await new Promise(function (resolve) {
              setTimeout(function () {
                events.push('timer');
                resolve();
              }, 15);
            });
            events.push('done');
            return events;
          },
        };
      `;

      const result = await sandbox.runGuest<string[]>(source, { type: 'movie' });
      expect(result.value).toEqual(['microtask', 'timer', 'done']);
    });

    it('blocks fetch calls when allowNetwork is false without touching SafeHttpClient', async () => {
      const { http, request } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { allowNetwork: false } });

      const source = `
        module.exports = async function () {
          try {
            await fetch('https://example.test/blocked');
            return { failed: false };
          } catch (err) {
            return { failed: true, message: err.message };
          }
        };
      `;

      const result = await sandbox.runGuest<{ failed: boolean; message: string }>(source, { type: 'movie' });
      expect(request).not.toHaveBeenCalled();
      expect(result.value.failed).toBe(true);
      expect(result.value.message).toMatch(/disabled/i);
    });

    it('reports HTTP 4xx/5xx responses with res.ok === false via okStatus', async () => {
      const { http } = makeMockHttp(async () =>
        makeResponse('Not Found', {
          status: 404,
          url: 'https://api.example.test/missing',
          headers: { 'content-type': 'text/plain' },
        }),
      );
      const sandbox = new QuickJsSandbox({ http });

      const source = `
        module.exports = async function () {
          const res = await fetch('https://api.example.test/missing');
          return { status: res.status, ok: res.ok, text: await res.text() };
        };
      `;

      const result = await sandbox.runGuest(source, { type: 'movie' });
      expect(result.value).toEqual({ status: 404, ok: false, text: 'Not Found' });
    });
  });

  describe('isolation and escape prevention', () => {
    it('does not expose Node globals, native RPC hooks, or constructor escapes', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http });

      const source = `
        module.exports = function () {
          const fnResult = (function () {
            try { return Function('return typeof process')(); } catch (e) { return 'threw:' + e.name; }
          })();
          const evalResult = (function () {
            try { return eval('typeof require'); } catch (e) { return 'threw:' + e.name; }
          })();
          const ctorEscape = (function () {
            try {
              const g = ({}).constructor.constructor('return this')();
              return {
                hasProcess: typeof g.process !== 'undefined',
                hasRequire: typeof g.require !== 'undefined',
                hasFs: typeof g.fs !== 'undefined',
                hasChildProcess: typeof g.child_process !== 'undefined',
              };
            } catch (e) {
              return { error: e.name };
            }
          })();
          const requireAttempt = (function () {
            try { return require('fs'); } catch (e) { return 'threw:' + e.name; }
          })();
          const nativeKeys = Object.getOwnPropertyNames(globalThis).filter(function (k) {
            return k.indexOf('__vegaNative') === 0;
          });
          return {
            hasProcess: typeof globalThis.process !== 'undefined',
            hasRequire: typeof globalThis.require !== 'undefined',
            hasFs: typeof globalThis.fs !== 'undefined',
            hasChildProcess: typeof globalThis.child_process !== 'undefined',
            bufferIsGuestShim: typeof globalThis.Buffer === 'function' && globalThis.Buffer.prototype instanceof Uint8Array && typeof globalThis.Buffer.from('ok').readBigInt64BE === 'undefined',
            fnResult: fnResult,
            evalResult: evalResult,
            ctorEscape: ctorEscape,
            requireAttempt: requireAttempt,
            nativeKeys: nativeKeys,
          };
        };
      `;

      const result = await sandbox.runGuest(source, { type: 'movie' });
      expect(result.value).toEqual({
        hasProcess: false,
        hasRequire: false,
        hasFs: false,
        hasChildProcess: false,
        bufferIsGuestShim: true,
        fnResult: 'undefined',
        evalResult: 'undefined',
        ctorEscape: {
          hasProcess: false,
          hasRequire: false,
          hasFs: false,
          hasChildProcess: false,
        },
        requireAttempt: 'threw:ReferenceError',
        nativeKeys: [],
      });
    });
  });

  describe('resource limits and interruption', () => {
    it('terminates synchronous infinite loops with SANDBOX_TIMEOUT', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { timeoutMs: 400 } });

      const source = `
        module.exports = function () {
          while (true) {}
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_TIMEOUT',
      });
    });

    it('terminates never-settling promises with SANDBOX_TIMEOUT', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { timeoutMs: 150 } });

      const source = `
        module.exports = function () {
          return new Promise(function () {});
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_TIMEOUT',
      });
    });

    it('aborts promptly when caller AbortSignal is triggered', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { timeoutMs: 5000 } });

      const preAborted = new AbortController();
      preAborted.abort();
      await expect(
        sandbox.runGuest('module.exports = () => [];', { type: 'movie' }, { signal: preAborted.signal }),
      ).rejects.toMatchObject({ code: 'SANDBOX_ABORTED' });
    });

    it('rejects excessive single memory allocation with SANDBOX_MEMORY', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({
        http,
        limits: { memoryLimitBytes: 2 * 1024 * 1024, timeoutMs: 5000 },
      });

      const source = `
        module.exports = function () {
          return new Uint8Array(4 * 1024 * 1024).length;
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_MEMORY',
      });
    });

    it('rejects cumulative memory growth exceeding Wasm linear memory guard with SANDBOX_MEMORY', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({
        http,
        limits: { memoryLimitBytes: 2 * 1024 * 1024, timeoutMs: 5000 },
      });

      const source = `
        module.exports = function () {
          const chunks = [];
          for (let i = 0; i < 64; i += 1) {
            chunks.push(new Uint8Array(512 * 1024));
          }
          return chunks.length;
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_MEMORY',
      });
    });

    it('enforces maxFetchRequests limit', async () => {
      const { http, request } = makeMockHttp(async () => makeResponse('ok'));
      const sandbox = new QuickJsSandbox({ http, limits: { maxFetchRequests: 2 } });

      const source = `
        module.exports = async function () {
          await fetch('https://example.test/1');
          await fetch('https://example.test/2');
          await fetch('https://example.test/3');
          return [];
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_LIMIT',
      });
      expect(request).toHaveBeenCalledTimes(2);
    });

    it('enforces maxTotalFetchBytes limit', async () => {
      const { http, request } = makeMockHttp(async () => makeResponse('a'.repeat(300)));
      const sandbox = new QuickJsSandbox({
        http,
        limits: { maxFetchBytes: 512, maxTotalFetchBytes: 500 },
      });

      const source = `
        module.exports = async function () {
          await fetch('https://example.test/1');
          await fetch('https://example.test/2');
          return [];
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_LIMIT',
      });
      expect(request).toHaveBeenCalledTimes(2);
    });

    it('enforces maxResultBytes limit', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { maxResultBytes: 256 } });

      const source = `
        module.exports = function () {
          return { data: 'z'.repeat(400) };
        };
      `;

      await expect(sandbox.runGuest(source, { type: 'movie' })).rejects.toMatchObject({
        code: 'SANDBOX_LIMIT',
      });
    });
  });

  describe('SSRF rejection and error/log redaction', () => {
    it('propagates EgressError rejection from mocked SafeHttpClient', async () => {
      const { http, request } = makeMockHttp(async () => {
        throw new EgressError('Private, loopback or special-use address blocked', {
          url: 'http://127.0.0.1',
        });
      });
      const sandbox = new QuickJsSandbox({ http });

      const source = `
        module.exports = async function () {
          try {
            await fetch('http://127.0.0.1:8080/admin');
            return { blocked: false };
          } catch (err) {
            return { blocked: true, code: err.code, message: err.message };
          }
        };
      `;

      const result = await sandbox.runGuest<{ blocked: boolean; code: string; message: string }>(source, {
        type: 'movie',
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(result.value.blocked).toBe(true);
      expect(result.value.code).toBe('EGRESS_BLOCKED');
      expect(result.value.message).toMatch(/loopback|blocked/i);
    });

    it('redacts secrets and query tokens in logs and thrown SandboxError messages', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { maxLogEntries: 2, maxLogLength: 160 } });

      const source = `
        module.exports = function () {
          console.log('Authorization: Bearer secret-jwt-12345');
          console.warn('https://api.example.test/v1?api_key=mysecretkey&token=tok999');
          console.info('dropped third log line');
          throw new Error('Failed calling https://api.example.test?secret=topsecret password=hunter2');
        };
      `;

      let caught: unknown;
      try {
        await sandbox.runGuest(source, { type: 'movie' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(SandboxError);
      const err = caught as SandboxError;
      expect(err.code).toBe('SANDBOX_EXECUTION');
      expect(err.message).not.toContain('topsecret');
      expect(err.message).not.toContain('hunter2');
      expect(err.message).toContain('[REDACTED]');

      const redacted = redactSandboxText(
        '\u001b[31mAuthorization: Bearer abc.def.ghi\u001b[0m cookie=sid123 https://x.test?token=zzz',
        200,
      );
      expect(redacted).not.toContain('abc.def.ghi');
      expect(redacted).not.toContain('sid123');
      expect(redacted).not.toContain('zzz');
      expect(redacted).not.toContain('\u001b');
      expect(redacted).toContain('[REDACTED]');
    });

    it('caps collected console log entries and redacts log secrets', async () => {
      const { http } = makeMockHttp();
      const sandbox = new QuickJsSandbox({ http, limits: { maxLogEntries: 2, maxLogLength: 160 } });

      const source = `
        module.exports = function () {
          console.log('Authorization: Bearer secret-jwt-12345');
          console.warn('https://api.example.test/v1?api_key=mysecretkey&token=tok999');
          console.info('dropped third log line');
          return 'ok';
        };
      `;

      const result = await sandbox.runGuest<string>(source, { type: 'movie' });
      expect(result.value).toBe('ok');
      expect(result.logs).toHaveLength(2);
      expect(result.logs[0]?.message).not.toContain('secret-jwt-12345');
      expect(result.logs[0]?.message).toContain('[REDACTED]');
      expect(result.logs[1]?.message).not.toContain('mysecretkey');
      expect(result.logs[1]?.message).not.toContain('tok999');
      expect(result.logs[1]?.message).toContain('[REDACTED]');
    });
  });
});

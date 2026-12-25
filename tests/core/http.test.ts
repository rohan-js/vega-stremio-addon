import dns from 'node:dns';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EgressError,
  HttpError,
  ResponseTooLargeError,
  SafeHttpClient,
  createStreamingClient,
  isForbiddenAddress,
  readLimitedBody,
  safeLookup,
  validateUrlSyntax,
  type SafeHttpOptions,
} from '../../src/core/http.js';

const clients: SafeHttpClient[] = [];

function client(options: SafeHttpOptions = {}): SafeHttpClient {
  const instance = new SafeHttpClient({ timeoutMs: 500, ...options });
  clients.push(instance);
  return instance;
}

/** Minimal stand-in for a Node-style dns.lookup invocation of safeLookup. */
function lookup(hostname: string, options: dns.LookupOptions | number): Promise<{ address?: string | dns.LookupAddress[]; family?: number }> {
  return new Promise((resolve, reject) => {
    safeLookup(hostname, options, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address, family });
    });
  });
}

function redirect(status: number, location?: string): Response {
  const headers: Record<string, string> = {};
  if (location !== undefined) headers.location = location;
  return new Response(null, { status, headers });
}

function ok(body = 'ok', status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(clients.splice(0).map(c => c.close().catch(() => undefined)));
});

describe('isForbiddenAddress', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '192.168.255.255',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '239.255.255.255',
    '255.255.255.255',
    '240.0.0.1',
    '198.18.0.1',
    '192.0.2.1',
    '198.51.100.1',
    '203.0.113.1',
    '192.0.0.1',
    '192.88.99.1',
    '192.175.48.1',
    '192.31.196.1',
    '192.52.193.1',
  ])('blocks special-use or private IPv4 %s', address => {
    expect(isForbiddenAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.32.0.1',
    '172.15.255.255',
    '100.128.0.0',
    '192.169.0.1',
    '198.20.0.1',
    '223.255.255.255',
    '4.2.2.1',
  ])('allows globally routable IPv4 %s', address => {
    expect(isForbiddenAddress(address)).toBe(false);
  });

  it.each([
    '::1',
    '::',
    'fe80::1',
    'fe80::ffff:ffff:ffff:ffff',
    'fc00::1',
    'fd12:3456:789a::1',
    'ff02::1',
    'ff00::1',
    '2001:db8::1',
    '2001:db8:ffff::1',
    '64:ff9b::7f00:1',
    '64:ff9b::808:808',
    '2002:7f00:1::',
    '2001::1',
    '2001:2::1',
    '2001:3::1',
    '2001:20::1',
    '3fff::1',
  ])('blocks loopback, private and special-use IPv6 %s', address => {
    expect(isForbiddenAddress(address)).toBe(true);
  });

  it.each([
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:172.16.0.1',
    '::ffff:192.168.1.1',
    '::ffff:169.254.169.254',
    '::ffff:100.64.0.1',
    '::ffff:224.0.0.1',
    '::ffff:255.255.255.255',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:0:127.0.0.1',
  ])('unwraps and blocks IPv4-mapped / translated IPv6 %s', address => {
    expect(isForbiddenAddress(address)).toBe(true);
  });

  it.each([
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '0:0:0:0:0:ffff:1.1.1.1',
    '2001:4860:4860::8888',
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
    '2001:470:1:18::2',
  ])('allows public IPv6 %s, including mapped public IPv4', address => {
    expect(isForbiddenAddress(address)).toBe(false);
  });

  it.each([
    '',
    'not-an-ip',
    '999.1.1.1',
    '1.2.3',
    '127.1',
    '0177.0.0.1',
    '0x7f000001',
    '2130706433',
    '134744072',
    'example.com',
    '127.0.0.1:80',
    'fe80::1%eth0',
    '2001:4860:4860::8888%eth0',
    '8.8.8.8/24',
    ' 8.8.8.8 ',
  ])(
    'fails closed for unparseable or non-canonical address %j',
    address => {
      expect(isForbiddenAddress(address)).toBe(true);
    },
  );

  it.each([
    'fec0::1',
    'fec0:ffff::1',
    '100::1',
    '2001:4:112::1',
    '2620:4f:8000::1',
    '2001:10::1',
    '2001:30::1',
    '5f00::1',
  ])('blocks special-use IPv6 range for %s', address => {
    expect(isForbiddenAddress(address)).toBe(true);
  });
});

describe('validateUrlSyntax', () => {
  it('accepts public http/https URLs and returns a normalized URL instance', () => {
    const parsed = validateUrlSyntax('HTTPS://Example.COM:443/a/../b?q=1#frag');
    expect(parsed).toBeInstanceOf(URL);
    expect(parsed.href).toBe('https://example.com/b?q=1#frag');
    expect(validateUrlSyntax('http://example.com').href).toBe('http://example.com/');
  });

  it('accepts URL objects without mutating or returning the same instance', () => {
    const input = new URL('https://example.com/a?b=1#c');
    const parsed = validateUrlSyntax(input);
    expect(parsed.href).toBe(input.href);
    expect(parsed).not.toBe(input);
  });

  it.each([
    'http://8.8.8.8/x',
    'https://[2606:4700:4700::1111]/dns-query',
    'http://[::ffff:8.8.8.8]/',
    'https://sub.example.com:8443/path?q=1#h',
    'http://example.com./',
    'http://localhost.example.com/',
    'http://notlocalhost/',
    'http://printer.local.example.com/',
    'http://example.local.com/',
    'http://8.8.8.8./',
  ])('allows public host %s', input => {
    expect(() => validateUrlSyntax(input)).not.toThrow();
  });

  it.each([
    'ftp://example.com/file',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,hello',
    'ws://example.com/socket',
    'wss://example.com/socket',
    'gopher://example.com/_x',
    'mailto:user@example.com',
    'blob:https://example.com/uuid',
  ])('rejects non-http(s) scheme %s as EgressError', input => {
    let caught: unknown;
    try {
      validateUrlSyntax(input);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EgressError);
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as EgressError).code).toBe('EGRESS_BLOCKED');
    expect((caught as Error).message).toMatch(/Unsupported URL scheme/);
  });

  it.each([
    ['https://user:pass@example.com/', 'https://example.com', ['user', 'pass']],
    ['https://user@example.com/', 'https://example.com', ['user']],
    ['https://:pass@example.com/', 'https://example.com', ['pass']],
    ['https://user@8.8.8.8/', 'https://8.8.8.8', ['user']],
    ['http://127.0.0.1@example.com/', 'http://example.com', ['127.0.0.1']],
    ['https://user:pass@example.com/path?q=1', 'https://example.com', ['user', 'pass', 'path']],
  ])('rejects credentials embedded in %s without leaking them in the error URL', (input, expectedOrigin, secrets) => {
    let caught: unknown;
    try {
      validateUrlSyntax(input);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EgressError);
    expect((caught as Error).message).toMatch(/Credentials in URLs are not allowed/);
    expect((caught as EgressError).url).toBe(expectedOrigin);
    for (const secret of secrets) {
      expect((caught as EgressError).url).not.toContain(secret);
    }
  });

  it.each([
    'http://localhost/',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://localhost:8080/',
    'http://localhost.localdomain/',
    'http://ip6-localhost/',
    'http://ip6-loopback/',
    'http://metadata.google.internal/',
    'http://METADATA.GOOGLE.INTERNAL./',
    'http://metadata/',
    'http://instance-data/',
    'http://foo.localhost/',
    'http://a.b.localhost/',
    'http://printer.local/',
    'http://PRINTER.LOCAL/',
    'http://printer.local./',
    'http://service.internal/',
    'http://service.internal./',
    'http://x.localdomain/',
    'http://nas.home.arpa/',
    'http://%6cocalhost/',
    'http://local\nhost/',
  ])('rejects private or special-use hostname %s', input => {
    expect(() => validateUrlSyntax(input)).toThrowError(EgressError);
  });

  it.each([
    'http://127.0.0.1/',
    'http://127.0.0.1:8080/',
    'http://10.0.0.1/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://[2001:db8::1]/',
    'http://[64:ff9b::7f00:1]/',
  ])('rejects private/special IP literal %s', input => {
    expect(() => validateUrlSyntax(input)).toThrowError(EgressError);
  });

  it.each([
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://127.0.1/',
    'http://1.2.3/',
    'http://0x7f.1/',
    'http://3232235777/',
    'http://0xa9fea9fe/',
    'http://0/',
    'http://0xC0A80101/',
    'http://0177.08.0.1/',
    'http://134744072/',
    'http://0x08080808/',
    'http://%31%32%37%2e%31/',
  ])('rejects numeric/obfuscated IPv4 shorthand %s', input => {
    expect(() => validateUrlSyntax(input)).toThrowError(EgressError);
  });

  it('redacts credentials if present in an invalid URL error', () => {
    let caught: EgressError | undefined;
    try {
      validateUrlSyntax('http://user:supersecret@exa mple.com/path');
    } catch (error) {
      caught = error as EgressError;
    }
    expect(caught).toBeInstanceOf(EgressError);
    expect(caught?.url).not.toContain('user');
    expect(caught?.url).not.toContain('supersecret');
    expect(caught?.url).toContain('[redacted]');
  });

  it.each([
    '',
    'not a url',
    'example.com',
    '//example.com/path',
    'http://',
    'http://[::1',
    'http://example.com:99999/',
    'https://exa mple.com/',
  ])('rejects malformed URL %j with Invalid URL', input => {
    expect(() => validateUrlSyntax(input)).toThrowError(/Invalid URL/);
  });

  it('bounds the input echoed in an invalid-URL error to 200 characters', () => {
    const long = `http://exa mple.com/${'a'.repeat(500)}`;
    let caught: EgressError | undefined;
    try {
      validateUrlSyntax(long);
    } catch (error) {
      caught = error as EgressError;
    }
    expect(caught).toBeInstanceOf(EgressError);
    expect(caught?.url).toHaveLength(200);
    expect(caught?.url).toBe(long.slice(0, 200));
  });
});

describe('error classes', () => {
  it('HttpError carries message, metadata and cause', () => {
    const cause = new Error('root');
    const error = new HttpError('failed', { status: 418, url: 'https://example.com', code: 'ETEAPOT', cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('HttpError');
    expect(error.message).toBe('failed');
    expect(error.status).toBe(418);
    expect(error.url).toBe('https://example.com');
    expect(error.code).toBe('ETEAPOT');
    expect(error.cause).toBe(cause);
  });

  it('HttpError defaults optional fields to undefined', () => {
    const error = new HttpError('x');
    expect(error.status).toBeUndefined();
    expect(error.url).toBeUndefined();
    expect(error.code).toBeUndefined();
    expect(error.cause).toBeUndefined();
  });

  it('EgressError defaults its code to EGRESS_BLOCKED', () => {
    const fallback = new EgressError('blocked', { url: 'https://example.com' });
    expect(fallback.name).toBe('EgressError');
    expect(fallback).toBeInstanceOf(HttpError);
    expect(fallback.code).toBe('EGRESS_BLOCKED');
    expect(fallback.url).toBe('https://example.com');
    expect(fallback.status).toBeUndefined();
    const custom = new EgressError('blocked', { code: 'ECUSTOM' });
    expect(custom.code).toBe('ECUSTOM');
  });

  it('ResponseTooLargeError describes the byte limit', () => {
    const error = new ResponseTooLargeError('https://example.com/file', 1234);
    expect(error.name).toBe('ResponseTooLargeError');
    expect(error).toBeInstanceOf(HttpError);
    expect(error.code).toBe('ERESPONSETOOLARGE');
    expect(error.url).toBe('https://example.com/file');
    expect(error.message).toBe('Response exceeded 1234 byte limit');
  });
});

describe('safeLookup', () => {
  it('filters mixed DNS results to public addresses only', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: dns.LookupOptions,
      callback: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
    ) => {
      callback(null, [
        { address: '127.0.0.1', family: 4 },
        { address: '93.184.216.34', family: 4 },
        { address: '::1', family: 6 },
      ]);
    }) as typeof dns.lookup);

    const single = await lookup('dual.example', 0);
    expect(single).toEqual({ address: '93.184.216.34', family: 4 });

    const all = await lookup('dual.example', { all: true });
    expect(all.address).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('rejects DNS results containing only forbidden addresses with EGRESS_BLOCKED', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: dns.LookupOptions,
      callback: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
    ) => {
      callback(null, [
        { address: '127.0.0.1', family: 4 },
        { address: '10.1.2.3', family: 4 },
        { address: '::1', family: 6 },
      ]);
    }) as typeof dns.lookup);

    await expect(lookup('private.example', { all: true })).rejects.toMatchObject({ code: 'EGRESS_BLOCKED' });
    await expect(lookup('private.example', { all: true, family: 4 })).rejects.toMatchObject({ code: 'EGRESS_BLOCKED' });
  });

  it('propagates DNS lookup errors', async () => {
    const dnsErr = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }) as NodeJS.ErrnoException;
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: dns.LookupOptions,
      callback: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
    ) => {
      callback(dnsErr, []);
    }) as typeof dns.lookup);

    await expect(lookup('missing.example', { all: true })).rejects.toBe(dnsErr);
  });

  it('supports the legacy numeric family argument and all:true for public addresses', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: dns.LookupOptions,
      callback: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
    ) => {
      callback(null, [{ address: '8.8.8.8', family: 4 }]);
    }) as typeof dns.lookup);

    const result = await lookup('8.8.8.8', 4);
    expect(result.address).toBe('8.8.8.8');
    expect(result.family).toBe(4);

    const all = await lookup('8.8.8.8', { all: true });
    expect(all.address).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });
});

describe('readLimitedBody', () => {
  it('returns an empty buffer when the response has no body', async () => {
    const buffer = await readLimitedBody(new Response(null, { status: 204 }), 10);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer).toHaveLength(0);
  });

  it('returns the body when it is exactly at the limit', async () => {
    const buffer = await readLimitedBody(new Response('12345', { headers: { 'content-length': '5' } }), 5);
    expect(buffer.toString('utf8')).toBe('12345');
  });

  it('rejects early from an oversized content-length and cancels the body', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('hello'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(stream, { headers: { 'content-length': '100' } });
    const error = await readLimitedBody(response, 10).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResponseTooLargeError);
    expect((error as ResponseTooLargeError).message).toBe('Response exceeded 10 byte limit');
    expect((error as ResponseTooLargeError).code).toBe('ERESPONSETOOLARGE');
    expect((error as ResponseTooLargeError).url).toBe('upstream');
    await Promise.resolve();
    expect(cancelled).toBe(true);
  });

  it('ignores a short content-length and enforces the limit while streaming', async () => {
    const response = new Response('0123456789ABCDEF', { headers: { 'content-length': '2' } });
    await expect(readLimitedBody(response, 10)).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it('enforces the limit when content-length is absent and cancels the stream', async () => {
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls <= 4) controller.enqueue(new Uint8Array(4));
        else controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const error = await readLimitedBody(new Response(stream), 10).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResponseTooLargeError);
    expect((error as ResponseTooLargeError).message).toBe('Response exceeded 10 byte limit');
    expect(cancelled).toBe(true);
  });

  it('accepts multi-chunk bodies exactly at the byte limit', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(5).fill(65));
        controller.enqueue(new Uint8Array(5).fill(66));
        controller.close();
      },
    });
    const buffer = await readLimitedBody(new Response(stream), 10);
    expect(buffer.toString('utf8')).toBe('AAAAABBBBB');
  });

  it('counts bytes rather than characters for multi-byte text', async () => {
    const response = new Response('ééééé');
    expect(Buffer.byteLength('ééééé')).toBe(10);
    await expect(readLimitedBody(response, 9)).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it('ignores non-numeric content-length and still enforces streaming limit', async () => {
    const response = new Response('abcdef', { headers: { 'content-length': 'bogus' } });
    await expect(readLimitedBody(response, 3)).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it('propagates a stream read error after releasing the reader', async () => {
    const boom = new Error('stream exploded');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(boom);
      },
    });
    await expect(readLimitedBody(new Response(stream), 10)).rejects.toBe(boom);
  });
});

describe('SafeHttpClient configuration and blocked requests', () => {
  it('exposes documented defaults', async () => {
    const c = new SafeHttpClient();
    clients.push(c);
    expect(c.timeoutMs).toBe(12_000);
    expect(c.maxBytes).toBe(3 * 1024 * 1024);
    expect(c.maxRedirects).toBe(5);
    expect(c.userAgent).toContain('Mozilla/5.0');
  });

  it('honours explicit options and streaming client defaults', () => {
    const c = client({
      timeoutMs: 1234,
      maxBytes: 99,
      maxRedirects: 2,
      userAgent: 'CoreQA/1.0',
      connectTimeoutMs: 500,
      headersTimeoutMs: 2500,
      bodyTimeoutMs: 0,
    });
    expect(c.timeoutMs).toBe(1234);
    expect(c.maxBytes).toBe(99);
    expect(c.maxRedirects).toBe(2);
    expect(c.userAgent).toBe('CoreQA/1.0');
    expect(c.connectTimeoutMs).toBe(500);
    expect(c.headersTimeoutMs).toBe(2500);
    expect(c.bodyTimeoutMs).toBe(0);

    const streaming = createStreamingClient();
    clients.push(streaming);
    expect(streaming.bodyTimeoutMs).toBe(0);
    expect(streaming.headersTimeoutMs).toBe(30_000);
    expect(streaming.timeoutMs).toBe(120_000);
  });

  it.each([
    'http://127.0.0.1:9/',
    'http://localhost/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://metadata.google.internal/',
    'http://10.0.0.1/',
    'file:///etc/passwd',
    'https://user:pass@example.com/',
  ])('rejects %s before any network request', async input => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network call'));
    const c = client({ timeoutMs: 50 });
    await expect(c.open(input)).rejects.toBeInstanceOf(EgressError);
    await expect(c.fetch(input)).rejects.toBeInstanceOf(EgressError);
    await expect(c.request(input)).rejects.toBeInstanceOf(EgressError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('SafeHttpClient.open with injected fetch', () => {
  it('uses manual redirects, default user-agent, method/body and returns the response', async () => {
    const expected = ok('hello');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(expected);
    const c = client({ userAgent: 'CoreQA/1.0' });
    const response = await c.open('https://example.com:443/path?q=1', {
      method: 'POST',
      headers: { 'X-Test': '1' },
      body: 'payload',
    });
    expect(response).toBe(expected);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toBe('https://example.com/path?q=1');
    expect(init).toMatchObject({ method: 'POST', body: 'payload', redirect: 'manual' });
    expect(init?.headers).toEqual({ 'X-Test': '1', 'user-agent': 'CoreQA/1.0' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect((init as (RequestInit & { dispatcher?: unknown }) | undefined)?.dispatcher).toBeDefined();
  });

  it('defaults to GET and injects the UA even when other headers are present', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
    const c = client({ userAgent: 'CoreQA/2.0' });
    await c.open('https://example.com/');
    const init = fetchSpy.mock.calls[0]![1];
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ 'user-agent': 'CoreQA/2.0' });
  });

  it.each(['user-agent', 'User-Agent', 'USER-AGENT'])('does not override an explicitly supplied %s header', async header => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
    const c = client({ userAgent: 'CoreQA/3.0' });
    await c.open('https://example.com/', { headers: { [header]: 'CustomUA/1.0' } });
    const headers = fetchSpy.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers).toEqual({ [header]: 'CustomUA/1.0' });
    expect(Object.values(headers)).not.toContain('CoreQA/3.0');
  });

  it('wraps network failures in HttpError and preserves the cause chain', async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const failure = Object.assign(new Error('fetch failed'), { cause });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(failure);
    const c = client();
    const caught = await c.open('https://example.com/a?secret=1').catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(HttpError);
    expect(caught).not.toBeInstanceOf(EgressError);
    const error = caught as HttpError;
    expect(error.name).toBe('HttpError');
    expect(error.message).toBe('Network request failed: fetch failed');
    expect(error.url).toBe('https://example.com');
    expect(error.code).toBe('ECONNREFUSED');
    expect(error.cause).toBe(failure);
  });

  it('rethrows an EgressError raised inside fetch untouched', async () => {
    const blocked = new EgressError('DNS resolved only to forbidden addresses', { code: 'EGRESS_BLOCKED' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(blocked);
    const c = client();
    await expect(c.open('https://example.com/')).rejects.toBe(blocked);
  });

  it('wraps TimeoutError and AbortError into HttpError with appropriate codes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const c = client();

    const timeoutErr = new DOMException('The operation timed out.', 'TimeoutError');
    fetchSpy.mockRejectedValueOnce(timeoutErr);
    await expect(c.open('https://example.com/slow')).rejects.toMatchObject({
      name: 'HttpError',
      message: 'Request timed out',
      code: 'ETIMEDOUT',
      url: 'https://example.com',
      cause: timeoutErr,
    });

    const abortErr = new DOMException('The operation was aborted.', 'AbortError');
    fetchSpy.mockRejectedValueOnce(abortErr);
    await expect(c.open('https://example.com/cancel')).rejects.toMatchObject({
      name: 'HttpError',
      message: 'Request aborted',
      code: 'EABORTED',
      url: 'https://example.com',
      cause: abortErr,
    });
  });

  it('uses a separate streaming dispatcher and omits per-request timeout when streaming is true', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok('stream'));
    const c = client({ timeoutMs: 250 });

    await c.open('https://example.com/normal');
    await c.open('https://example.com/live.m3u8', { streaming: true });

    const normalInit = fetchSpy.mock.calls[0]![1] as (RequestInit & { dispatcher?: unknown }) | undefined;
    const streamInit = fetchSpy.mock.calls[1]![1] as (RequestInit & { dispatcher?: unknown }) | undefined;
    expect(normalInit?.signal).toBeInstanceOf(AbortSignal);
    expect(streamInit?.signal).toBeUndefined();
    expect(streamInit?.dispatcher).toBeDefined();
    expect(streamInit?.dispatcher).not.toBe(normalInit?.dispatcher);
  });
});

describe('SafeHttpClient.fetch redirect handling with mocked open', () => {
  it('follows same-origin relative redirects and preserves sensitive headers', async () => {
    const c = client();
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(302, '/next'))
      .mockResolvedValueOnce(ok('done'));
    const response = await c.fetch('https://example.com/start', {
      headers: { Authorization: 'Bearer secret', Cookie: 'sid=1', 'Proxy-Authorization': 'Basic x', 'X-Trace': 'abc' },
    });
    expect(await response.text()).toBe('done');
    expect(open).toHaveBeenCalledTimes(2);
    expect(String(open.mock.calls[0]![0])).toBe('https://example.com/start');
    expect(String(open.mock.calls[1]![0])).toBe('https://example.com/next');
    const firstHeaders = open.mock.calls[0]![1]!.headers!;
    const secondHeaders = open.mock.calls[1]![1]!.headers!;
    expect(firstHeaders).toMatchObject({ authorization: 'Bearer secret', cookie: 'sid=1', 'proxy-authorization': 'Basic x' });
    expect(secondHeaders).toEqual(firstHeaders);
  });

  it('strips standard sensitive headers when the origin changes, but keeps benign ones', async () => {
    const c = client();
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(301, 'https://other.example/path'))
      .mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/start', {
      headers: {
        Authorization: 'Bearer secret',
        Cookie: 'sid=1',
        'Proxy-Authorization': 'Basic x',
        'X-Api-Key': 'key-123',
        'X-Trace': 'abc',
      },
    });
    expect(String(open.mock.calls[1]![0])).toBe('https://other.example/path');
    const secondHeaders = open.mock.calls[1]![1]!.headers!;
    expect(secondHeaders.authorization).toBeUndefined();
    expect(secondHeaders.cookie).toBeUndefined();
    expect(secondHeaders['proxy-authorization']).toBeUndefined();
    expect(secondHeaders['x-trace']).toBe('abc');
    expect(secondHeaders['x-api-key']).toBeUndefined();
  });

  it('does not forward custom secret headers such as x-api-key across origins', async () => {
    const c = client();
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(302, 'https://other.example/path'))
      .mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/start', {
      headers: {
        'X-Api-Key': 'key-123',
        'X-Session-Token': 'session-456',
        'X-Auth-Token': 'auth-789',
        'X-Access-Token': 'access-000',
        'X-Trace': 'keep-me',
      },
    });
    const secondHeaders = open.mock.calls[1]![1]!.headers!;
    expect(secondHeaders['x-api-key']).toBeUndefined();
    expect(secondHeaders['x-session-token']).toBeUndefined();
    expect(secondHeaders['x-auth-token']).toBeUndefined();
    expect(secondHeaders['x-access-token']).toBeUndefined();
    expect(secondHeaders['x-trace']).toBe('keep-me');
  });

  it.each([301, 302])('rewrites POST to GET without body for %s redirects', async status => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(status, '/done')).mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/submit', {
      method: 'POST',
      body: 'payload',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '7', Authorization: 'Bearer x' },
    });
    const first = open.mock.calls[0]![1]!;
    expect(first.method).toBe('POST');
    expect(first.body).toBe('payload');
    const second = open.mock.calls[1]![1]!;
    expect(second.method).toBe('GET');
    expect(second.body).toBeNull();
    expect(second.headers).not.toHaveProperty('content-type');
    expect(second.headers).not.toHaveProperty('content-length');
    expect(second.headers).toMatchObject({ authorization: 'Bearer x' });
  });

  it('rewrites any method to GET for 303 and clears the body', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(303, '/result')).mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/resource', { method: 'PUT', body: 'payload', headers: { 'content-type': 'text/plain' } });
    const second = open.mock.calls[1]![1]!;
    expect(second.method).toBe('GET');
    expect(second.body).toBeNull();
    expect(second.headers).not.toHaveProperty('content-type');
  });

  it.each([307, 308])('preserves method, body and content headers for %s redirects', async status => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(status, '/done')).mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/submit', {
      method: 'POST',
      body: 'payload',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '7' },
    });
    const second = open.mock.calls[1]![1]!;
    expect(second.method).toBe('POST');
    expect(second.body).toBe('payload');
    expect(second.headers).toMatchObject({ 'content-type': 'application/json', 'content-length': '7' });
  });

  it('does not rewrite non-POST methods for 301/302', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, '/done')).mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/resource', { method: 'PUT', body: 'payload' });
    const second = open.mock.calls[1]![1]!;
    expect(second.method).toBe('PUT');
    expect(second.body).toBe('payload');
  });

  it('returns non-redirect responses (including 3xx without Location and errors) directly', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open');
    const noLocation = redirect(302);
    open.mockResolvedValueOnce(noLocation);
    expect(await c.fetch('https://example.com/one')).toBe(noLocation);
    const notFound = ok('missing', 404, { location: 'https://other.example/ignored' });
    open.mockResolvedValueOnce(notFound);
    expect(await c.fetch('https://example.com/two')).toBe(notFound);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['http://127.0.0.1/admin', /Private, loopback/],
    ['http://169.254.169.254/latest/meta-data/', /Private, loopback/],
    ['http://[::1]/', /Private, loopback/],
    ['http://localhost/', /Private or special-use hostname/],
    ['file:///etc/passwd', /Unsupported URL scheme/],
    ['javascript:alert(1)', /Unsupported URL scheme/],
    ['https://user:pass@example.com/', /Credentials in URLs/],
  ])('rejects redirect to %s without following it', async (location, message) => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, location));
    const error = await c.fetch('https://example.com/start').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EgressError);
    expect((error as Error).message).toMatch(message);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('reuses a single overall deadline signal across redirect hops and stops when expired', async () => {
    const c = client({ timeoutMs: 250 });
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(302, '/hop-1'))
      .mockResolvedValueOnce(redirect(302, '/hop-2'))
      .mockResolvedValueOnce(ok('done'));
    await c.fetch('https://example.com/start', { timeoutMs: 500 });
    expect(open).toHaveBeenCalledTimes(3);
    const sig0 = open.mock.calls[0]![1]!.signal;
    const sig1 = open.mock.calls[1]![1]!.signal;
    const sig2 = open.mock.calls[2]![1]!.signal;
    expect(sig0).toBeInstanceOf(AbortSignal);
    expect(sig1).toBe(sig0);
    expect(sig2).toBe(sig0);
    expect(open.mock.calls[0]![1]!.timeoutMs).toBe(0);
    expect(open.mock.calls[1]![1]!.timeoutMs).toBe(0);
    expect(open.mock.calls[2]![1]!.timeoutMs).toBe(0);

    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const abortedOpen = vi.spyOn(c, 'open');
    await expect(c.fetch('https://example.com/start', { signal: controller.signal })).rejects.toMatchObject({
      name: 'HttpError',
      code: 'EABORTED',
    });
    expect(abortedOpen).toHaveBeenCalledTimes(3); // no new call added
  });

  it('wraps an unparseable Location header in EgressError Invalid redirect target', async () => {
    const c = client();
    vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, 'http://[::1'));
    await expect(c.fetch('https://example.com/start')).rejects.toThrowError(/Invalid redirect target/);
  });

  it('throws EREDIRECT once maxRedirects is exhausted', async () => {
    const c = client({ maxRedirects: 2 });
    const open = vi.spyOn(c, 'open').mockImplementation(async () => redirect(302, 'https://example.com/loop'));
    const error = await c.fetch('https://example.com/loop').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).code).toBe('EREDIRECT');
    expect((error as Error).message).toBe('Too many redirects (2)');
    expect(open).toHaveBeenCalledTimes(3);
  });

  it('permits exactly maxRedirects hops when the last response is final', async () => {
    const c = client({ maxRedirects: 2 });
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(302, '/a'))
      .mockResolvedValueOnce(redirect(302, '/b'))
      .mockResolvedValueOnce(ok('final'));
    const response = await c.fetch('https://example.com/start');
    expect(await response.text()).toBe('final');
    expect(open).toHaveBeenCalledTimes(3);
    expect(String(open.mock.calls[2]![0])).toBe('https://example.com/b');
  });

  it('rejects immediately when maxRedirects is zero', async () => {
    const c = client({ maxRedirects: 0 });
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, '/next'));
    await expect(c.fetch('https://example.com/start')).rejects.toMatchObject({ code: 'EREDIRECT' });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('always normalizes a leading POST method to uppercase', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(ok());
    await c.fetch('https://example.com/', { method: 'post', body: 'x' });
    expect(open.mock.calls[0]![1]!.method).toBe('POST');
  });
});

describe('SafeHttpClient.follow redirect handling with mocked open', () => {
  it('returns the final response together with its resolved URL', async () => {
    const c = client();
    const finalResponse = ok('final');
    const open = vi
      .spyOn(c, 'open')
      .mockResolvedValueOnce(redirect(302, '/a'))
      .mockResolvedValueOnce(redirect(301, 'https://cdn.example/b'))
      .mockResolvedValueOnce(finalResponse);
    const result = await c.follow('https://example.com/start', { headers: { Authorization: 'Bearer x', 'X-Trace': '1' } });
    expect(result.response).toBe(finalResponse);
    expect(result.url.href).toBe('https://cdn.example/b');
    expect(open).toHaveBeenCalledTimes(3);
    expect(open.mock.calls[1]![1]!.headers).toMatchObject({ authorization: 'Bearer x', 'x-trace': '1' });
    const thirdHeaders = open.mock.calls[2]![1]!.headers!;
    expect(thirdHeaders.authorization).toBeUndefined();
    expect(thirdHeaders['x-trace']).toBe('1');
  });

  it('returns non-redirect responses and the current URL', async () => {
    const c = client();
    const response = ok('direct');
    vi.spyOn(c, 'open').mockResolvedValueOnce(response);
    const result = await c.follow('https://example.com/media');
    expect(result.response).toBe(response);
    expect(result.url.href).toBe('https://example.com/media');
  });

  it('rejects redirects to private destinations without following', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, 'http://127.0.0.1/secret'));
    await expect(c.follow('https://example.com/start')).rejects.toBeInstanceOf(EgressError);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('throws EREDIRECT after exhausting maxRedirects', async () => {
    const c = client({ maxRedirects: 1 });
    const open = vi.spyOn(c, 'open').mockImplementation(async () => redirect(307, 'https://example.com/loop'));
    await expect(c.follow('https://example.com/start')).rejects.toMatchObject({
      code: 'EREDIRECT',
      message: 'Too many redirects (1)',
    });
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('wraps an unparseable Location header in EgressError Invalid redirect target', async () => {
    const c = client();
    vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, 'http://[::1'));
    await expect(c.follow('https://example.com/start')).rejects.toThrowError(/Invalid redirect target/);
  });

  it('checks maxRedirects before validating the next Location header', async () => {
    const c = client({ maxRedirects: 0 });
    vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(302, 'http://127.0.0.1/blocked'));
    await expect(c.follow('https://example.com/start')).rejects.toMatchObject({
      code: 'EREDIRECT',
      message: 'Too many redirects (0)',
    });
  });

  it('rewrites POST to GET on 303 while preserving the method on 307', async () => {
    const c = client();
    const open303 = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(303, '/done')).mockResolvedValueOnce(ok());
    await c.follow('https://example.com/post', { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain' } });
    expect(open303.mock.calls[1]![1]).toMatchObject({ method: 'GET', body: null });
    expect(open303.mock.calls[1]![1]!.headers).not.toHaveProperty('content-type');
    open303.mockRestore();

    const open307 = vi.spyOn(c, 'open').mockResolvedValueOnce(redirect(307, '/done')).mockResolvedValueOnce(ok());
    await c.follow('https://example.com/post', { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain' } });
    expect(open307.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: 'payload' });
    expect(open307.mock.calls[1]![1]!.headers).toMatchObject({ 'content-type': 'text/plain' });
  });
});

describe('SafeHttpClient request helpers with mocked open', () => {
  it('request buffers the body and exposes status, headers and final URL', async () => {
    const c = client();
    vi.spyOn(c, 'open').mockResolvedValueOnce(
      ok('hello', 201, { 'content-type': 'text/plain', etag: '"abc"', 'x-secret': 'hidden' }),
    );
    const response = await c.request('https://example.com/data', { method: 'POST', body: 'x' });
    expect(response.status).toBe(201);
    expect(response.ok).toBe(true);
    expect(response.url).toBe('https://example.com/data');
    expect(response.headers.get('content-type')).toBe('text/plain');
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.toString('utf8')).toBe('hello');
  });

  it('request returns non-ok responses without throwing', async () => {
    const c = client();
    vi.spyOn(c, 'open').mockResolvedValueOnce(ok('missing', 404));
    const response = await c.request('https://example.com/missing');
    expect(response.status).toBe(404);
    expect(response.ok).toBe(false);
    expect(response.body.toString('utf8')).toBe('missing');
  });

  it('request rejects with ResponseTooLargeError using the client or per-request limit', async () => {
    const c = client({ maxBytes: 4 });
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(ok('12345'));
    const error = await c.request('https://example.com/big').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResponseTooLargeError);
    expect((error as Error).message).toBe('Response exceeded 4 byte limit');

    open.mockResolvedValueOnce(ok('123456'));
    await expect(c.request('https://example.com/big', { maxBytes: 5, method: 'POST' })).rejects.toMatchObject({
      code: 'ERESPONSETOOLARGE',
      message: 'Response exceeded 5 byte limit',
    });
  });

  it('request wraps body read failures in HttpError with status and original cause', async () => {
    const c = client();
    const boom = new Error('boom');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(boom);
      },
    });
    vi.spyOn(c, 'open').mockResolvedValueOnce(new Response(stream, { status: 200 }));
    const error = await c.request('https://example.com/broken').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as Error).message).toBe('Failed reading response body');
    expect((error as HttpError).status).toBe(200);
    expect((error as HttpError).url).toBe('https://example.com/broken');
    expect((error as HttpError).cause).toBe(boom);
  });

  it('getText decodes UTF-8 text and does not forward extra init fields to headers', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open').mockResolvedValueOnce(ok('héllo ✓'));
    await expect(c.getText('https://example.com/text', { headers: { Accept: 'text/plain' }, timeoutMs: 100 })).resolves.toBe('héllo ✓');
    expect(open.mock.calls[0]![1]?.headers).toEqual({ accept: 'text/plain' });
    expect(open.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
    expect(open.mock.calls[0]![1]?.timeoutMs).toBe(0);
  });

  it.each([400, 401, 404, 500, 503])('getText and getBuffer throw HttpError with status %i', async status => {
    const c = client();
    const open = vi.spyOn(c, 'open');
    open.mockResolvedValueOnce(ok('nope', status));
    const textError = await c.getText('https://example.com/page?token=secret').catch((e: unknown) => e);
    expect(textError).toBeInstanceOf(HttpError);
    expect((textError as HttpError).status).toBe(status);
    expect((textError as Error).message).toBe(`Upstream HTTP ${status}`);
    expect((textError as HttpError).url).toBe('https://example.com');
    open.mockResolvedValueOnce(ok('nope', status));
    await expect(c.getBuffer('https://example.com/bytes')).rejects.toMatchObject({ status, url: 'https://example.com' });
  });

  it('getJson parses JSON and getBuffer returns exact bytes', async () => {
    const c = client();
    const open = vi.spyOn(c, 'open');
    open.mockResolvedValueOnce(ok(JSON.stringify({ a: 1, nested: [true, null] })));
    await expect(c.getJson('https://example.com/data')).resolves.toEqual({ a: 1, nested: [true, null] });
    const bytes = new Uint8Array([0, 1, 2, 254, 255]);
    open.mockResolvedValueOnce(new Response(bytes));
    const buffer = await c.getBuffer('https://example.com/bytes');
    expect([...buffer]).toEqual([...bytes]);
  });

  it('getJson wraps invalid JSON in HttpError without leaking the request path', async () => {
    const c = client();
    vi.spyOn(c, 'open').mockResolvedValueOnce(ok('<html>not json</html>'));
    const error = await c.getJson('https://example.com/api?key=super-secret').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as Error).message).toBe('Upstream returned invalid JSON');
    expect((error as HttpError).url).toBe('https://example.com');
    expect((error as HttpError).status).toBeUndefined();
    expect((error as HttpError).cause).toBeInstanceOf(SyntaxError);
  });

  it('getText propagates ResponseTooLargeError from the limit', async () => {
    const c = client({ maxBytes: 2 });
    vi.spyOn(c, 'open').mockResolvedValueOnce(ok('abc'));
    await expect(c.getText('https://example.com/')).rejects.toBeInstanceOf(ResponseTooLargeError);
  });
});

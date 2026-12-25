import { createCipheriv, createHmac, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInstallConfig,
  decodeConfig,
  defaultInstallConfig,
  encodeConfig,
  installOptionsSchema,
  openMediaToken,
  safeEqualText,
  sealMediaToken,
} from '../../src/core/tokens.js';

const SECRET = 'unit-test-secret-key-at-least-32-chars-long';
const OTHER_SECRET = 'different-test-secret-key-at-least-32-chars';
const ALLOWED = new Set(['native.alpha', 'native.beta', 'sandbox.gamma']);

afterEach(() => {
  vi.useRealTimers();
});

function flipLastChar(token: string): string {
  const last = token.at(-1)!;
  return token.slice(0, -1) + (last === 'A' ? 'B' : 'A');
}

function forgeConfigToken(payload: unknown, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const key = createHmac('sha256', secret).update('vega-streams:config-key:v1').digest();
  const mac = createHmac('sha256', key).update(body).digest().toString('base64url');
  return `v1.${body}.${mac}`;
}

function sealWithAad(payload: unknown, secret: string, aad: string): string {
  const key = createHmac('sha256', secret).update('vega-streams:media-key:v1').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
}

describe('buildInstallConfig and installOptionsSchema', () => {
  it('returns documented defaults when called with empty options', () => {
    const config = buildInstallConfig({}, ALLOWED);
    expect(config).toEqual(defaultInstallConfig());
    expect(config.version).toBe(1);
    expect(config.providers).toBe('all');
    expect(config.mode).toBe('balanced');
    expect(config.maxResults).toBe(40);
    expect(config.preferLanguages).toEqual(['en']);
    expect(config.subtitles).toBe(true);
    expect(config.proxy).toBe(true);
    expect(config.sort).toBe('quality');
  });

  it('deduplicates providers, collapses full selection to "all", lowercases languages, and clamps maxResults', () => {
    const full = buildInstallConfig(
      {
        providers: ['native.alpha', 'native.beta', 'sandbox.gamma', 'native.alpha'],
        mode: 'deep',
        maxResults: 50,
        qualities: ['1080p', '720p', '1080p'],
        preferLanguages: ['EN', 'HI', 'en'],
        subtitles: false,
        proxy: false,
        sort: 'reliability',
      },
      ALLOWED,
      { maxResults: 20 },
    );
    expect(full.providers).toBe('all');
    expect(full.maxResults).toBe(20);
    expect(full.qualities).toEqual(['1080p', '720p']);
    expect(full.preferLanguages).toEqual(['en', 'hi']);
    expect(full.mode).toBe('deep');
    expect(full.subtitles).toBe(false);
    expect(full.proxy).toBe(false);
    expect(full.sort).toBe('reliability');

    const subset = buildInstallConfig({ providers: ['native.alpha', 'native.alpha'] }, ALLOWED);
    expect(subset.providers).toEqual(['native.alpha']);
  });

  it('rejects unavailable providers with statusCode 400 and rejects unknown keys', () => {
    let caught: (Error & { statusCode?: number }) | undefined;
    try {
      buildInstallConfig({ providers: ['native.alpha', 'native.unknown'] }, ALLOWED);
    } catch (error) {
      caught = error as Error & { statusCode?: number };
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.statusCode).toBe(400);
    expect(caught?.message).toMatch(/not available/);

    expect(() => installOptionsSchema.parse({ extraField: true })).toThrow();
    expect(() => buildInstallConfig({ mode: 'ultra' as 'fast' }, ALLOWED)).toThrow();
  });
});

describe('encodeConfig and decodeConfig', () => {
  it('returns default config when token is undefined', () => {
    expect(decodeConfig(undefined, SECRET, ALLOWED, { maxResults: 15 })).toEqual({
      ...defaultInstallConfig(),
      maxResults: 15,
    });
  });

  it('round-trips a signed install config token cleanly', () => {
    const original = buildInstallConfig(
      {
        providers: ['native.alpha', 'native.beta'],
        mode: 'fast',
        maxResults: 12,
        qualities: ['1080p', '480p'],
        preferLanguages: ['hi', 'en'],
        subtitles: false,
        proxy: true,
        sort: 'provider',
      },
      ALLOWED,
    );
    const token = encodeConfig(original, SECRET);
    expect(token.startsWith('v1.')).toBe(true);
    expect(token.split('.')).toHaveLength(3);
    expect(decodeConfig(token, SECRET, ALLOWED)).toEqual(original);
  });

  it('filters out providers no longer in the allowlist and clamps maxResults on decode', () => {
    const original = buildInstallConfig(
      { providers: ['native.alpha', 'sandbox.gamma'], maxResults: 30 },
      ALLOWED,
    );
    const token = encodeConfig(original, SECRET);
    const narrowed = decodeConfig(token, SECRET, new Set(['native.alpha']), { maxResults: 10 });
    expect(narrowed.providers).toEqual(['native.alpha']);
    expect(narrowed.maxResults).toBe(10);
  });

  it('rejects tampered tokens, wrong secrets, and malformed formats', () => {
    const token = encodeConfig(buildInstallConfig({ mode: 'fast' }, ALLOWED), SECRET);
    const [version, body, mac] = token.split('.');

    expect(() => decodeConfig(flipLastChar(token), SECRET, ALLOWED)).toThrow(/failed authentication/);
    expect(() => decodeConfig(`${version}.${flipLastChar(body!)}.${mac}`, SECRET, ALLOWED)).toThrow(/failed authentication/);
    expect(() => decodeConfig(token, OTHER_SECRET, ALLOWED)).toThrow(/failed authentication/);
    expect(() => decodeConfig(`${version}.${body}.short`, SECRET, ALLOWED)).toThrow(/failed authentication/);

    expect(() => decodeConfig('v2.abc.def', SECRET, ALLOWED)).toThrow(/Unsupported configuration token/);
    expect(() => decodeConfig('not-a-token', SECRET, ALLOWED)).toThrow(/Unsupported configuration token/);
    expect(() => decodeConfig('v1.only-two', SECRET, ALLOWED)).toThrow(/Unsupported configuration token/);
    expect(() => decodeConfig('v1.a.b.c', SECRET, ALLOWED)).toThrow(/Unsupported configuration token/);
  });

  it('rejects syntactically invalid JSON or schema-invalid payloads even with valid MAC', () => {
    const badJsonBody = Buffer.from('{not json', 'utf8').toString('base64url');
    const key = createHmac('sha256', SECRET).update('vega-streams:config-key:v1').digest();
    const badJsonMac = createHmac('sha256', key).update(badJsonBody).digest().toString('base64url');
    expect(() => decodeConfig(`v1.${badJsonBody}.${badJsonMac}`, SECRET, ALLOWED)).toThrow(/Invalid configuration payload/);

    const badSchemaToken = forgeConfigToken({ version: 2, providers: 'all' }, SECRET);
    expect(() => decodeConfig(badSchemaToken, SECRET, ALLOWED)).toThrow();
  });

  it('config tokens do not carry an expiry claim (remain valid across time)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const config = buildInstallConfig({ mode: 'balanced' }, ALLOWED);
    const token = encodeConfig(config, SECRET);
    vi.advanceTimersByTime(365 * 24 * 60 * 60 * 1000);
    expect(decodeConfig(token, SECRET, ALLOWED)).toEqual(config);
  });
});

describe('sealMediaToken and openMediaToken', () => {
  it('round-trips url, headers, providerId, and expiry with randomized IVs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'));
    const input = {
      url: 'https://cdn.example.test/stream.m3u8',
      headers: { Referer: 'https://provider.example.test/', Cookie: 'sid=secret' },
      providerId: 'native.alpha',
    };

    const t1 = sealMediaToken(input, SECRET, 300);
    const t2 = sealMediaToken(input, SECRET, 300);
    expect(t1).not.toBe(t2);

    const opened = openMediaToken(t1, SECRET);
    expect(opened).toEqual({
      u: input.url,
      h: input.headers,
      pid: 'native.alpha',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
  });

  it('defaults headers to an empty object when omitted', () => {
    const token = sealMediaToken({ url: 'https://cdn.example.test/video.mp4', providerId: 'native.beta' }, SECRET, 60);
    expect(openMediaToken(token, SECRET).h).toEqual({});
  });

  it('rejects wrong secret, wrong AAD, and tampered ciphertext/tag/iv', () => {
    const token = sealMediaToken({ url: 'https://cdn.example.test/video.mp4', providerId: 'native.beta' }, SECRET, 60);
    expect(() => openMediaToken(token, OTHER_SECRET)).toThrow(/authentication failed/);

    const raw = Buffer.from(token, 'base64url');
    const flipByte = (index: number) => {
      const copy = Buffer.from(raw);
      copy[index] = (copy[index] ?? 0) ^ 0xff;
      return copy.toString('base64url');
    };
    expect(() => openMediaToken(flipByte(0), SECRET)).toThrow(/authentication failed/); // IV
    expect(() => openMediaToken(flipByte(15), SECRET)).toThrow(/authentication failed/); // auth tag
    expect(() => openMediaToken(flipByte(raw.length - 1), SECRET)).toThrow(/authentication failed/); // ciphertext

    const wrongAadToken = sealWithAad(
      { u: 'https://cdn.example.test/video.mp4', h: {}, pid: 'native.beta', exp: Math.floor(Date.now() / 1000) + 60 },
      SECRET,
      'vega-streams:media:v2',
    );
    expect(() => openMediaToken(wrongAadToken, SECRET)).toThrow(/authentication failed/);
  });

  it('rejects expired media tokens and malformed tokens', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'));
    const token = sealMediaToken({ url: 'https://cdn.example.test/video.mp4', providerId: 'native.beta' }, SECRET, 10);

    vi.advanceTimersByTime(9_999);
    expect(openMediaToken(token, SECRET).u).toBe('https://cdn.example.test/video.mp4');

    vi.advanceTimersByTime(1);
    expect(() => openMediaToken(token, SECRET)).toThrow(/Media token expired/);

    expect(() => openMediaToken('short', SECRET)).toThrow(/Malformed media token/);
    expect(() => openMediaToken('bad!chars'.repeat(10), SECRET)).toThrow(/Malformed media token/);
    expect(() => openMediaToken('A'.repeat(8001), SECRET)).toThrow(/Malformed media token/);
  });

  it('rejects structurally invalid payload even with valid encryption and AAD', () => {
    const forged = sealWithAad({ foo: 'bar' }, SECRET, 'vega-streams:media:v1');
    expect(() => openMediaToken(forged, SECRET)).toThrow(/authentication failed/);
  });
});

describe('safeEqualText', () => {
  it('compares identical and different strings using constant-time byte comparison', () => {
    expect(safeEqualText('', '')).toBe(true);
    expect(safeEqualText('secret-token', 'secret-token')).toBe(true);
    expect(safeEqualText('café', 'café')).toBe(true);
    expect(safeEqualText('secret-token', 'secret-tokeN')).toBe(false);
    expect(safeEqualText('short', 'longer')).toBe(false);
    expect(safeEqualText('a', '')).toBe(false);
  });
});

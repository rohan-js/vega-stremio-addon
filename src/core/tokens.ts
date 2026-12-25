import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { InstallConfig, InstallOptions } from '../types.js';
import { qualityPriority } from './quality.js';

const qualityEnum = z.enum(['2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', 'auto']);

export const installOptionsSchema = z.object({
  providers: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{1,100}$/i)).max(300).optional(),
  mode: z.enum(['fast', 'balanced', 'deep']).optional(),
  maxResults: z.number().int().min(1).max(100).optional(),
  qualities: z.array(qualityEnum).min(1).max(8).optional(),
  preferLanguages: z.array(z.string().regex(/^[a-z]{2,3}$/i)).max(10).optional(),
  subtitles: z.boolean().optional(),
  proxy: z.boolean().optional(),
  sort: z.enum(['quality', 'reliability', 'provider']).optional(),
}).strict();

export function defaultInstallConfig(): InstallConfig {
  return {
    version: 1,
    providers: 'all',
    mode: 'balanced',
    maxResults: 40,
    qualities: [...qualityPriority],
    preferLanguages: ['en'],
    subtitles: true,
    proxy: true,
    sort: 'quality',
  };
}

export function buildInstallConfig(options: InstallOptions = {}, allowedProviders: Set<string>, appConfig?: Pick<AppConfig, 'maxResults'>): InstallConfig {
  const parsed = installOptionsSchema.parse(options);
  const defaults = defaultInstallConfig();
  let providers: 'all' | string[] = 'all';
  if (parsed.providers !== undefined) {
    const unique = [...new Set(parsed.providers)];
    if (unique.some(id => !allowedProviders.has(id))) {
      const err = new Error('One or more selected providers are not available');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    // Sending every provider is equivalent to "all" and keeps config URLs compact.
    const selected = new Set(unique);
    providers = [...allowedProviders].every(id => selected.has(id)) ? 'all' : unique;
  }
  return {
    version: 1,
    providers,
    mode: parsed.mode ?? defaults.mode,
    maxResults: Math.min(parsed.maxResults ?? defaults.maxResults, appConfig?.maxResults ?? defaults.maxResults),
    qualities: parsed.qualities ? [...new Set(parsed.qualities)] : defaults.qualities,
    preferLanguages: parsed.preferLanguages ? [...new Set(parsed.preferLanguages.map(l => l.toLowerCase()))] : defaults.preferLanguages,
    subtitles: parsed.subtitles ?? defaults.subtitles,
    proxy: parsed.proxy ?? defaults.proxy,
    sort: parsed.sort ?? defaults.sort,
  };
}

function configMac(secret: string, body: string): Buffer {
  const key = createHmac('sha256', secret).update('vega-streams:config-key:v1').digest();
  return createHmac('sha256', key).update(body).digest();
}

export function encodeConfig(config: InstallConfig, secret: string): string {
  const body = Buffer.from(JSON.stringify(config), 'utf8').toString('base64url');
  const mac = configMac(secret, body).toString('base64url');
  return `v1.${body}.${mac}`;
}

const storedConfigSchema = z.object({
  version: z.literal(1),
  providers: z.union([z.literal('all'), z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{1,100}$/i)).max(300)]),
  mode: z.enum(['fast', 'balanced', 'deep']),
  maxResults: z.number().int().min(1).max(100),
  qualities: z.array(qualityEnum).min(1).max(8),
  preferLanguages: z.array(z.string().regex(/^[a-z]{2,3}$/i)).max(10),
  subtitles: z.boolean(),
  proxy: z.boolean(),
  sort: z.enum(['quality', 'reliability', 'provider']),
});

export function decodeConfig(token: string | undefined, secret: string, allowedProviders: Set<string>, appConfig?: Pick<AppConfig, 'maxResults'>): InstallConfig {
  if (!token) return buildInstallConfig({}, allowedProviders, appConfig);
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('Unsupported configuration token');
  const body = parts[1]!;
  const supplied = Buffer.from(parts[2]!, 'base64url');
  const expected = configMac(secret, body);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error('Configuration token failed authentication');
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid configuration payload');
  }
  const parsed = storedConfigSchema.parse(raw);
  const providers = parsed.providers === 'all' ? 'all' : parsed.providers.filter(id => allowedProviders.has(id));
  return {
    version: 1,
    providers,
    mode: parsed.mode,
    maxResults: Math.min(parsed.maxResults, appConfig?.maxResults ?? parsed.maxResults),
    qualities: parsed.qualities,
    preferLanguages: parsed.preferLanguages,
    subtitles: parsed.subtitles,
    proxy: parsed.proxy,
    sort: parsed.sort,
  };
}

function mediaKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('vega-streams:media-key:v1').digest();
}

interface MediaTokenPayload {
  u: string;
  h: Record<string, string>;
  pid: string;
  exp: number;
}

export function sealMediaToken(input: { url: string; headers?: Record<string, string>; providerId: string }, secret: string, ttlSeconds: number): string {
  const payload: MediaTokenPayload = { u: input.url, h: input.headers ?? {}, pid: input.providerId, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mediaKey(secret), iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from('vega-streams:media:v1'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64url');
}

export function openMediaToken(token: string, secret: string): MediaTokenPayload {
  if (!/^[A-Za-z0-9_-]{40,8000}$/.test(token)) throw new Error('Malformed media token');
  const raw = Buffer.from(token, 'base64url');
  if (raw.length < 30) throw new Error('Malformed media token');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  try {
    const decipher = createDecipheriv('aes-256-gcm', mediaKey(secret), iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from('vega-streams:media:v1'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const payload = JSON.parse(plaintext) as MediaTokenPayload;
    if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number' || !payload.h || typeof payload.h !== 'object') throw new Error('Invalid payload');
    if (payload.exp * 1000 <= Date.now()) throw new Error('Media token expired');
    return payload;
  } catch (error) {
    if (error instanceof Error && error.message === 'Media token expired') throw error;
    throw new Error('Media token authentication failed');
  }
}

export function safeEqualText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

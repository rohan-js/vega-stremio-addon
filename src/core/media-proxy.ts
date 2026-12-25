import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { validateUrlSyntax } from './http.js';
import type { ProviderRuntime } from './runtime.js';
import { openMediaToken } from './tokens.js';
import { readLimitedBody } from './http.js';

const PASS_RESPONSE_HEADERS = new Set([
  'content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag', 'cache-control', 'content-disposition',
]);

function absoluteProxyUrl(publicUrl: string, token: string, target: URL): string {
  return `${publicUrl}/proxy/v1/${token}/__url__/${Buffer.from(target.href, 'utf8').toString('base64url')}`;
}

export function rewriteHlsPlaylist(text: string, playlistUrl: URL, publicUrl: string, token: string): string {
  const rewriteUri = (raw: string): string => {
    const trimmedRaw = raw.trim();
    if (!trimmedRaw || /^(?:data|skd):/i.test(trimmedRaw)) return raw;
    try {
      const target = new URL(trimmedRaw, playlistUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') return raw;
      return absoluteProxyUrl(publicUrl, token, target);
    } catch {
      return raw;
    }
  };
  return text
    .split(/\r?\n/)
    .map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/(URI)="([^"]+)"/gi, (_m, key: string, uri: string) => `${key}="${rewriteUri(uri)}"`);
      }
      return rewriteUri(trimmed);
    })
    .join('\n');
}

function looksLikeHls(url: URL, contentType: string): boolean {
  return /mpegurl|m3u8/i.test(contentType) || /\.m3u8$/i.test(url.pathname);
}

export async function handleMediaProxy(
  runtime: ProviderRuntime,
  request: FastifyRequest<{ Params: { token: string; '*': string } }>,
  reply: FastifyReply,
): Promise<void> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    await reply.code(405).header('allow', 'GET, HEAD').send({ error: 'method_not_allowed' });
    return;
  }
  if (!runtime.config.enableMediaProxy) {
    await reply.code(404).send({ error: 'proxy_disabled' });
    return;
  }
  let payload: ReturnType<typeof openMediaToken>;
  try {
    payload = openMediaToken(request.params.token, runtime.config.appSecret);
  } catch (error) {
    await reply.code(403).send({ error: 'invalid_or_expired_stream', detail: error instanceof Error ? error.message : 'forbidden' });
    return;
  }
  const rest = String((request.params as Record<string, string>)['*'] ?? '').replace(/^\/+/, '');
  let target: URL;
  try {
    let rawTarget: string;
    if (!rest || rest === '__base__') rawTarget = payload.u;
    else if (rest.startsWith('__url__/')) rawTarget = Buffer.from(rest.slice('__url__/'.length), 'base64url').toString('utf8');
    else rawTarget = new URL(rest, payload.u).href;
    target = validateUrlSyntax(rawTarget);
  } catch {
    await reply.code(400).send({ error: 'invalid_target' });
    return;
  }
  const targetOrigin = target.origin;
  const originalOrigin = new URL(payload.u).origin;
  const headers: Record<string, string> = targetOrigin === originalOrigin ? { ...payload.h } : {};
  const incomingRange = request.headers.range;
  if (typeof incomingRange === 'string' && /^bytes=\d*-\d*$/.test(incomingRange)) headers.range = incomingRange;
  try {
    const { response, url: finalUrl } = await runtime.proxyHttp.follow(target, {
      method,
      headers,
      signal: AbortSignal.timeout(120_000),
      timeoutMs: 120_000,
    });
    if (!response.ok) {
      await response.body?.cancel();
      await reply.code(response.status === 404 || response.status === 410 ? response.status : 502).send({ error: 'upstream_unavailable', status: response.status });
      return;
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (looksLikeHls(finalUrl, contentType)) {
      if (method === 'HEAD') {
        await response.body?.cancel();
        await reply.code(200).headers({
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'cache-control': 'private, max-age=30',
          'access-control-allow-origin': '*',
          'x-content-type-options': 'nosniff',
        }).send();
        return;
      }
      const body = await readLimitedBody(response, 5 * 1024 * 1024);
      const text = body.toString('utf8');
      if (!text.trimStart().startsWith('#EXTM3U')) {
        await reply.code(502).send({ error: 'invalid_hls_playlist' });
        return;
      }
      const publicUrl = runtime.config.publicUrl ?? `${request.protocol}://${request.headers.host ?? '127.0.0.1'}`;
      const rewritten = rewriteHlsPlaylist(text, finalUrl, publicUrl.replace(/\/+$/, ''), request.params.token);
      await reply.code(200).headers({
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'cache-control': 'private, max-age=30',
        'access-control-allow-origin': '*',
        'x-content-type-options': 'nosniff',
      }).send(rewritten);
      return;
    }
    const contentEncoding = (response.headers.get('content-encoding') ?? '').trim().toLowerCase();
    const isEncoded = Boolean(contentEncoding && contentEncoding !== 'identity');
    reply.code(response.status);
    for (const name of PASS_RESPONSE_HEADERS) {
      // fetch/undici transparently decompresses response bodies; forwarding content-length
      // for an encoded upstream response would mismatch the decoded byte length.
      if (name === 'content-length' && isEncoded) continue;
      const value = response.headers.get(name);
      if (value !== null) reply.header(name, value);
    }
    reply.header('access-control-allow-origin', '*');
    reply.header('x-content-type-options', 'nosniff');
    if (method === 'HEAD' || !response.body) {
      await response.body?.cancel();
      await reply.send();
      return;
    }
    await reply.send(Readable.fromWeb(response.body as any));
  } catch (error) {
    if (!reply.sent) {
      await reply.code(502).send({ error: 'media_proxy_failed' });
    }
    request.log.debug({ err: error }, 'media proxy request failed');
  }
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { AppConfig } from './config.js';
import type { InstallConfig, MediaType, Provider, ResolvedStream } from './types.js';
import { buildManifest } from './addon/manifest.js';
import { buildStremioStream, type StremioStream } from './addon/formatter.js';
import { fetchOpenSubtitles, normalizeSubtitles, type StremioSubtitleOut } from './addon/subtitles.js';
import { handleMediaProxy } from './core/media-proxy.js';
import { TokenBucketLimiter } from './core/rate-limit.js';
import { ProviderRuntime } from './core/runtime.js';
import { buildInstallConfig, decodeConfig, encodeConfig, safeEqualText, sealMediaToken } from './core/tokens.js';
import { parseStremioId } from './core/text.js';
import { sanitizeHealthError } from './core/health.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'web', 'public');

export interface AppDeps {
  runtime: ProviderRuntime;
  config?: AppConfig;
  publicDir?: string;
}

function requestBaseUrl(request: FastifyRequest, config: AppConfig): string {
  const configured = config.publicUrl?.replace(/\/+$/, '');
  if (configured) return configured;
  const host = request.headers.host ?? `${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`;
  return `${request.protocol}://${host}`;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { runtime } = deps;
  const config = deps.config ?? runtime.config;
  const metricsRegistry = new Registry();
  collectDefaultMetrics({ register: metricsRegistry });
  const requestsTotal = new Counter({
    name: 'vega_http_requests_total',
    help: 'HTTP requests by route and status',
    labelNames: ['route', 'status'],
    registers: [metricsRegistry],
  });
  const resolutionDuration = new Histogram({
    name: 'vega_stream_resolution_duration_seconds',
    help: 'End-to-end stream resolution duration',
    buckets: [0.25, 0.5, 1, 2, 4, 8, 12, 16, 25],
    registers: [metricsRegistry],
  });
  const streamResults = new Counter({
    name: 'vega_streams_returned_total',
    help: 'Streams returned to clients',
    registers: [metricsRegistry],
  });
  const providerFailures = new Counter({
    name: 'vega_provider_failures_total',
    help: 'Provider failures grouped by provider ID',
    labelNames: ['provider'],
    registers: [metricsRegistry],
  });
  const activeHealth = new Gauge({
    name: 'vega_providers_healthy',
    help: 'Providers currently considered healthy',
    registers: [metricsRegistry],
  });
  const limiter = new TokenBucketLimiter(config.rateLimitPerMinute, config.rateLimitBurst);

  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-admin-token"]', '*.headers', '*.url', '*.token', '*.apiKey', '*.password'],
      serializers: {
        req(request: any) {
          return { method: request.method, url: String(request.url ?? '').split('?')[0]?.replace(/\/proxy\/v1\/[^/]+/g, '/proxy/v1/[redacted]').replace(/\/[A-Za-z0-9_-]{40,}\/manifest\.json/g, '/[config]/manifest.json'), host: request.headers?.host, remoteAddress: request.ip };
        },
      },
    },
    trustProxy: config.trustProxy,
    bodyLimit: 32 * 1024,
    routerOptions: { maxParamLength: 6000 },
    requestTimeout: config.requestDeadlineMs + 10_000,
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (!request.url.startsWith('/proxy/v1/') && !request.url.includes('/stream/') && !request.url.includes('/subtitles/')) {
      reply.header('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    }
    const route = request.routeOptions.url ?? 'unknown';
    const status = String(reply.statusCode);
    requestsTotal.inc({ route, status });
    return payload;
  });

  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.url.split('?')[0] ?? '';
    const expensive = pathname.includes('/stream/') || pathname.includes('/subtitles/') || pathname === '/api/config';
    if (!expensive) return;
    const bucket = limiter.consume(`${request.ip}:${pathname.startsWith('/api/') ? 'api' : 'stremio'}`);
    reply.header('x-ratelimit-remaining', String(bucket.remaining));
    if (!bucket.allowed) {
      reply.header('retry-after', String(bucket.retryAfterSeconds));
      await reply.code(429).send({ error: 'rate_limited', retryAfterSeconds: bucket.retryAfterSeconds, streams: [], subtitles: [] });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    const status = typeof (error as any).statusCode === 'number' ? (error as any).statusCode : 500;
    if (status >= 500) request.log.error({ err: sanitizeHealthError(error) }, 'request failed');
    void reply.code(status >= 400 && status < 600 ? status : 500).send({ error: status >= 500 ? 'internal_error' : sanitizeHealthError(error), streams: [] });
  });

  if (fs.existsSync(deps.publicDir ?? PUBLIC_DIR)) {
    await app.register(fastifyStatic, { root: deps.publicDir ?? PUBLIC_DIR, prefix: '/assets/', decorateReply: true });
  }

  const providerSummaries = () => runtime.providerSummaries().map(p => ({
    id: p.id, name: p.name, description: p.description, ecosystems: p.ecosystems, languages: p.languages, regions: p.regions,
    capabilities: p.capabilities, mediaTypes: p.mediaTypes, available: runtime.isAvailable(p),
    health: { state: p.health.state, score: Math.round(p.health.score), latencyMs: p.health.latencyMs, lastSuccessAt: p.health.lastSuccessAt, lastCheckedAt: p.health.lastCheckedAt },
  }));
  const providerCounts = () => {
    const all = runtime.providerSummaries();
    return {
      total: all.length,
      available: all.filter(p => runtime.isAvailable(p)).length,
      healthy: all.filter(p => p.health.state === 'healthy' && runtime.isAvailable(p)).length,
      degraded: all.filter(p => p.health.state === 'degraded' && runtime.isAvailable(p)).length,
      disabledByHealth: all.filter(p => p.health.state === 'disabled' && runtime.isAvailable(p)).length,
    };
  };

  app.get('/healthz', async () => ({ status: 'ok', service: 'vega-streams', version: '2.0.0' }));
  app.get('/readyz', async (_request, reply) => {
    if (!runtime.getProviders().length) return reply.code(503).send({ status: 'not_ready', reason: 'no_providers_registered' });
    return { status: 'ready', providers: runtime.getProviders().length };
  });

  app.get('/api/providers', async () => ({ providers: providerSummaries(), stats: providerCounts() }));
  app.get('/api/status', async () => ({
    status: 'ok', version: '2.0.0', uptimeSeconds: Math.round(process.uptime()), region: config.healthRegion,
    providerCounts: providerCounts(), providers: providerSummaries(),
    safety: { strictSfwAllowlist: true, remoteNodeCodeExecution: false, signedMediaProxy: config.enableMediaProxy },
    activeHealth: { enabled: config.enableActiveHealth, intervalSeconds: config.healthIntervalSeconds },
  }));
  app.get('/api/config/default', async () => {
    const options = buildInstallConfig({}, runtime.availableProviderIds(), config);
    return { config: options, providers: providerSummaries() };
  });
  app.post('/api/config', async (request, reply) => {
    try {
      const options = buildInstallConfig((request.body ?? {}) as any, runtime.availableProviderIds(), config);
      const token = encodeConfig(options, config.appSecret);
      const base = requestBaseUrl(request, config);
      const manifestUrl = `${base}/${token}/manifest.json`;
      const hostPath = manifestUrl.replace(/^https?:\/\//, '');
      return {
        token, config: options, manifestUrl,
        stremioUrl: `stremio://${hostPath}`,
        webUrl: `https://web.stremio.com/#/addons?addon=${encodeURIComponent(manifestUrl)}`,
      };
    } catch (error: any) {
      return reply.code(typeof error?.statusCode === 'number' ? error.statusCode : 400).send({ error: 'invalid_configuration', detail: 'The requested configuration is invalid.' });
    }
  });
  app.post('/api/admin/health/run', async (request, reply) => {
    if (!config.adminToken || !safeEqualText(String(request.headers['x-admin-token'] ?? ''), config.adminToken)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const records = await runtime.runHealthChecks();
    return { records: records.map(recordSummary) };
  });

  function recordSummary(record: ReturnType<ProviderRuntime['health']['all']>[number]) {
    return { providerId: record.providerId, state: record.state, score: Math.round(record.score), latencyMs: record.latencyMs, lastSuccessAt: record.lastSuccessAt, lastFailureAt: record.lastFailureAt, lastCheckedAt: record.lastCheckedAt };
  }

  app.get('/metrics', async (request, reply) => {
    if (!config.adminToken) return reply.code(404).send({ error: 'not_found' });
    const auth = String(request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!safeEqualText(auth || String(request.headers['x-admin-token'] ?? ''), config.adminToken)) return reply.code(401).send({ error: 'unauthorized' });
    activeHealth.set(runtime.health.all().filter(h => h.state === 'healthy').length);
    reply.header('content-type', metricsRegistry.contentType);
    return metricsRegistry.metrics();
  });

  const sendPage = (filename: string) => async (_request: FastifyRequest, reply: FastifyReply) => {
    const root = deps.publicDir ?? PUBLIC_DIR;
    reply.header('cache-control', 'public, max-age=300');
    try {
      return reply.type('text/html; charset=utf-8').send(await fs.promises.readFile(path.join(root, filename), 'utf8'));
    } catch {
      return reply.code(404).send('Not found');
    }
  };
  app.get('/', sendPage('index.html'));
  app.get('/configure', sendPage('configure.html'));
  app.get('/status', sendPage('status.html'));
  app.get('/favicon.ico', async (_request, reply) => {
    const root = deps.publicDir ?? PUBLIC_DIR;
    try {
      const icon = await fs.promises.readFile(path.join(root, 'favicon.svg'));
      return reply.header('cache-control', 'public, max-age=86400').type('image/svg+xml').send(icon);
    } catch {
      return reply.code(404).send();
    }
  });

  async function getConfig(token: string | undefined): Promise<InstallConfig> {
    return decodeConfig(token, config.appSecret, runtime.availableProviderIds(), config);
  }

  app.get('/manifest.json', async request => buildManifest(requestBaseUrl(request, config)));
  app.get('/:config/manifest.json', async (request, reply) => {
    try {
      await getConfig((request.params as { config: string }).config);
      return buildManifest(requestBaseUrl(request, config));
    } catch {
      return reply.code(403).send({ error: 'invalid_configuration' });
    }
  });

  async function handleStream(request: FastifyRequest, reply: FastifyReply) {
    const params = request.params as { type?: string; id?: string; config?: string };
    try {
      if (params.type !== 'movie' && params.type !== 'series') return reply.send({ streams: [] as StremioStream[] });
      const options = await getConfig(params.config);
      const parsed = parseStremioId(params.id ?? '', params.type as MediaType);
      if (!parsed) return reply.send({ streams: [] as StremioStream[] });
      const started = process.hrtime.bigint();
      const outcome = await runtime.resolveMedia(parsed, options, AbortSignal.timeout(config.requestDeadlineMs + 5000));
      resolutionDuration.observe(Number(process.hrtime.bigint() - started) / 1e9);
      for (const failed of outcome.failedProviderIds) providerFailures.inc({ provider: failed });
      const base = requestBaseUrl(request, config);
      const proxyEnabled = options.proxy && config.enableMediaProxy;
      const formatted: StremioStream[] = outcome.streams.slice(0, options.maxResults).map(stream => {
        let effective: ResolvedStream = stream;
        if (proxyEnabled && stream.headers && Object.keys(stream.headers).length > 0) {
          try {
            const token = sealMediaToken({ url: stream.url, headers: stream.headers, providerId: stream.providerId }, config.appSecret, config.mediaTokenTtlSeconds);
            effective = { ...stream, proxied: true, playbackUrl: token };
          } catch {
            effective = stream;
          }
        }
        return buildStremioStream(effective, base);
      });
      streamResults.inc(formatted.length);
      request.log.debug({ durationMs: outcome.durationMs, queried: outcome.queriedProviderIds.length, failed: outcome.failedProviderIds.length, returned: formatted.length, sfwBlocked: outcome.sfwBlocked }, 'stream resolution complete');
      reply.header('cache-control', 'private, max-age=15');
      return reply.send({ streams: formatted });
    } catch {
      return reply.send({ streams: [] as StremioStream[] });
    }
  }

  async function handleSubtitles(request: FastifyRequest, reply: FastifyReply) {
    const params = request.params as { type?: string; id?: string; config?: string };
    try {
      if (params.type !== 'movie' && params.type !== 'series') return reply.send({ subtitles: [] as StremioSubtitleOut[] });
      const options = await getConfig(params.config);
      if (!options.subtitles) return reply.send({ subtitles: [] as StremioSubtitleOut[] });
      const parsed = parseStremioId(params.id ?? '', params.type as MediaType);
      if (!parsed) return reply.send({ subtitles: [] as StremioSubtitleOut[] });
      const outcome = await runtime.resolveMedia(parsed, { ...options, maxResults: Math.min(options.maxResults, 20) });
      if (!outcome.metadata) return reply.send({ subtitles: [] as StremioSubtitleOut[] });
      const embedded = outcome.streams.flatMap(s => s.subtitles ?? []);
      const external = await fetchOpenSubtitles(parsed, outcome.metadata, runtime.http, config);
      return reply.send({ subtitles: [...normalizeSubtitles(embedded), ...external].slice(0, 40) });
    } catch {
      return reply.send({ subtitles: [] as StremioSubtitleOut[] });
    }
  }

  app.get('/stream/:type/:id.json', handleStream);
  app.get('/:config/stream/:type/:id.json', handleStream);
  app.get('/subtitles/:type/:id.json', handleSubtitles);
  app.get('/:config/subtitles/:type/:id.json', handleSubtitles);
  app.route({
    method: ['GET', 'HEAD'],
    url: '/proxy/v1/:token/*',
    handler: async (request, reply) => handleMediaProxy(runtime, request as any, reply),
  });

  return app;
}

export function registeredProviders(runtime: ProviderRuntime): Provider[] {
  return runtime.getProviders();
}

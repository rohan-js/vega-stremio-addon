# Vega Streams

**Vega Streams** (`v2.0.0`, manifest ID `org.vega.stremio.addon`) is a standalone, strictly SFW, self-hosted Stremio add-on built on Node.js 24 LTS, strict TypeScript, and Fastify 5. It exposes a signed configuration web UI, stream and subtitle endpoints, Prometheus metrics, persistent provider health tracking, and a token-gated media proxy.

> **Current release status:** Runtime, security controls, QuickJS-WASM sandbox (unit-tested, no untrusted adapters wired yet), configuration web UI, CI workflow, docs, and provider audit ledger are complete and verified offline. **Four reviewed native providers** are registered in [`src/providers/registry.ts`](src/providers/registry.ts): `native.internet-archive`, `native.nasa-images`, `native.vixsrc`, and `native.rgshows` (all mock contract-tested; run `npm run health:live` to verify live reachability from your deployment region). `config/federation.json` intentionally keeps `targets: []`. `/readyz` returns HTTP `200`.

---

## Security & SFW Posture

- **Strict SFW allowlist (fail-closed):** Only explicitly imported, manually reviewed providers in `src/providers/registry.ts` can run—there is no dynamic filesystem scanning or remote code downloading. There is no user option to disable SFW filtering. Metadata is gated by `isSfwMetadata` (missing or NSFW metadata fails closed) and results are checked by `isSfwResult`. Adult, hentai, erotica, unmoderated torrent/debrid, and live-TV feeds are excluded by policy.
- **No `eval` / `new Function` / Node `vm`:** ESLint enforces `no-eval` and `no-new-func`. Native reviewed TypeScript runs in-process. Third-party JavaScript is intended only for the `quickjs-emscripten` (WASM) sandbox in `src/core/quickjs-sandbox.ts` with explicit RPC shims and limits—never Node `vm`.
- **SSRF guard & DNS pinning:** `SafeHttpClient` (`src/core/http.ts`) uses a custom `undici` connection-time `safeLookup` DNS hook to block DNS rebinding, private/loopback/link-local/CGNAT/metadata/reserved IPv4 & IPv6 ranges (fail-closed on any non-`unicast` range, abbreviated IPv4 shorthand, and zoned IPv6), special-use hostnames, obfuscated numeric hostnames, non-HTTP(S) schemes, and URLs with embedded credentials. Redirects are handled manually under a single overall deadline, re-validated per hop, and strip sensitive headers (`authorization`, `cookie`, `proxy-authorization`, `x-api-key`, `api-key`, `x-auth-token`, `x-session-token`, etc.) when crossing origins. Responses are byte-limited.
- **Signed configuration tokens:** Install configs are encoded as `v1.<base64url>.<mac>` using a domain-separated HMAC-SHA256 key (`vega-streams:config-key:v1`), strict Zod schema validation, and constant-time comparison (`src/core/tokens.ts`).
- **Encrypted media proxy:** `/proxy/v1/:token/*` accepts only server-issued AES-256-GCM tokens (domain-separated key `vega-streams:media-key:v1`, 12-byte random IV, 16-byte auth tag, AAD `vega-streams:media:v1`, bounded TTL). It permits only `GET`/`HEAD`, forwards original stream headers only to the original stream origin, rewrites HLS (`.m3u8`) playlist URIs through the same token, and uses a dedicated long-lived `SafeHttpClient` (`120s` timeout). It is not an open proxy.
- **Admin & logging hygiene:** `/api/admin/health/run` and `/metrics` require `ADMIN_TOKEN` (timing-safe comparison); `/metrics` returns `404` when `ADMIN_TOKEN` is unset. Logs redact credentials, auth headers, proxy tokens, and config tokens. Default security headers (`nosniff`, `no-referrer`, `DENY`, `Permissions-Policy`, and strict CSP on UI routes) are applied globally. Rate limiting uses a bounded in-memory token bucket (`TokenBucketLimiter`) on stream, subtitle, and config-generation routes.
- **No bundled upstream keys:** Providers and optional services (such as OpenSubtitles and TMDB) read operator-supplied environment variables only and gracefully return `[]` when unset.

---

## Architecture

```mermaid
flowchart LR
    Client["Stremio Client / Browser"] -->|"HTTPS / HTTP"| Proxy["Reverse Proxy (optional)"]
    Proxy --> App["Fastify 5 Server (src/app.ts)"]

    subgraph Core["Vega Streams Core"]
        App --> Tokens["Config & Media Tokens\n(HMAC-SHA256 / AES-256-GCM)"]
        App --> Limiter["TokenBucketLimiter\n(in-memory)"]
        App --> Runtime["ProviderRuntime\n(src/core/runtime.ts)"]
        Runtime --> Meta["MetadataService\n(Cinemeta + LRU TTL cache)"]
        Runtime --> SFW["SFW Gate\n(allowlist + isSfwMetadata/Result)"]
        Runtime --> Health["HealthRegistry\n(/app/data/health.json)"]
        Runtime --> Providers["Registered Providers\n(src/providers/registry.ts)"]
        App --> MediaProxy["Signed Media Proxy\n(/proxy/v1/:token/*)"]
        App --> Subs["Subtitles\n(embedded + optional OpenSubtitles v1)"]
        App --> Metrics["Prometheus Metrics\n(/metrics)"]
    end

    Providers --> SafeHttp["SafeHttpClient\n(SSRF guard + DNS safeLookup)"]
    Meta --> SafeHttp
    Subs --> SafeHttp
    MediaProxy --> ProxyHttp["Long-lived SafeHttpClient\n(120s timeout + HLS rewrite)"]

    SafeHttp --> Upstreams["Upstream SFW Sources & Cinemeta"]
    ProxyHttp --> Upstreams
```

### HTTP & Stremio Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | None | Landing page (`src/web/public/index.html`) |
| `GET` | `/configure` | None | Configuration UI to generate signed install links |
| `GET` | `/status` | None | Live provider health & safety posture dashboard |
| `GET` | `/assets/*` | None | Static UI assets (`dist/web/public` in prod) |
| `GET` | `/favicon.ico` | None | Serves `favicon.svg` |
| `GET` | `/manifest.json` | None | Default Stremio manifest (`v2.0.0`, `org.vega.stremio.addon`) |
| `GET` | `/:config/manifest.json` | Signed `:config` | Validated Stremio manifest (`403` on invalid token) |
| `GET` | `/stream/:type/:id.json` | None | Streams using default config (`movie`/`series`, `tt...` / `tt...:S:E`) |
| `GET` | `/:config/stream/:type/:id.json` | Signed `:config` | Streams for signed config (rate-limited; invalid/NSFW returns `{ streams: [] }`) |
| `GET` | `/subtitles/:type/:id.json` | None | Embedded + optional OpenSubtitles v1 subtitles |
| `GET` | `/:config/subtitles/:type/:id.json` | Signed `:config` | Subtitles for signed config (rate-limited) |
| `GET`, `HEAD` | `/proxy/v1/:token/*` | AES-GCM `:token` | Signed media/HLS proxy (disabled when `ENABLE_MEDIA_PROXY=false`) |
| `GET` | `/api/providers` | None | Registered provider summaries & health counts |
| `GET` | `/api/status` | None | Service uptime, region, provider counts, safety flags |
| `GET` | `/api/config/default` | None | Default install config + available provider summaries |
| `POST` | `/api/config` | None (rate-limited) | Validates options and returns signed `token`, `manifestUrl`, `stremioUrl`, `webUrl` |
| `POST` | `/api/admin/health/run` | `x-admin-token` | Triggers active provider health checks immediately |
| `GET` | `/metrics` | `Bearer` or `x-admin-token` | Prometheus metrics (`404` if `ADMIN_TOKEN` is not configured) |
| `GET` | `/healthz` | None | Liveness probe (`200 { status: "ok" }`) |
| `GET` | `/readyz` | None | Readiness probe (`200` when ≥1 provider is registered; `503` if empty) |

---

## Local Install & Development

**Prerequisites:** Node.js `>=24.0.0` and npm.

```bash
cp .env.example .env
# Generate a strong secret for APP_SECRET (required in production, >=32 chars):
# openssl rand -hex 32

npm ci
npm run dev
```

For a production build and run:

```bash
npm run build
NODE_ENV=production APP_SECRET="$(openssl rand -hex 32)" npm start
```

Open `http://127.0.0.1:7000`, `/configure`, or `/status`. Note that in `development`/`test` mode, omitting `APP_SECRET` generates an ephemeral random secret per process (install links invalidate on restart); in `production`, `APP_SECRET` is mandatory and must be at least 32 characters.

---

## Environment Variables

Matches [`src/config.ts`](src/config.ts) and [`.env.example`](.env.example).

| Variable | Type / Values | Default | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` \| `test` \| `production` | `development` | Compose and Render override to `production`. |
| `HOST` | string | `0.0.0.0` | Listen address. |
| `PORT` | int (`1..65535`) | `7000` | Listen port (also used by Docker `HEALTHCHECK`). |
| `LOG_LEVEL` | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace` \| `silent` | `info` | Fastify/Pino log level. |
| `TRUST_PROXY` | boolean string | `false` | Set `true` behind a trusted reverse proxy so client IP and `https` protocol are inferred accurately. |
| `APP_SECRET` | string | _(ephemeral in dev)_ | **Required in production** (min 32 chars). Signs config tokens and derives media-proxy encryption key. |
| `ADMIN_TOKEN` | string | _(unset)_ | Protects `POST /api/admin/health/run` and `GET /metrics` (`404` on `/metrics` when unset). |
| `PUBLIC_URL` | string | _(unset; inferred)_ | Base URL used for generated manifest/install/proxy links; trailing slashes stripped. `.env.example` sets `http://127.0.0.1:7000`. |
| `REQUEST_DEADLINE_MS` | int (`1..55000`) | `16000` | Overall stream-resolution deadline budget (ms). |
| `PROVIDER_STAGE_TIMEOUT_MS` | int (`1..50000`) | `10000` | Per-provider resolution timeout and default `SafeHttpClient` timeout (ms). |
| `MAX_RESULTS` | int (`1..100`) | `40` | Server-side cap on streams returned per request. |
| `MAX_CONCURRENT_PROVIDERS` | int (`1..64`) | `12` | Max concurrent provider workers during resolution. |
| `RATE_LIMIT_PER_MINUTE` | int (`1..100000`) | `120` | Token-bucket refill rate per client IP + route group. |
| `RATE_LIMIT_BURST` | int (`1..10000`) | `40` | Token-bucket burst capacity. |
| `ENABLE_MEDIA_PROXY` | boolean string | `true` | Enables `/proxy/v1/:token/*` for streams requiring custom headers. |
| `MEDIA_TOKEN_TTL_SECONDS` | int (`1..86400`) | `1800` | Expiration window for sealed AES-256-GCM media tokens. |
| `CACHE_MAX_ENTRIES` | int (`1..200000`) | `5000` | Max entries per in-memory LRU TTL cache. |
| `META_TTL_SECONDS` | int (`1..604800`) | `21600` | Cinemeta metadata cache TTL (seconds). |
| `STREAM_TTL_SECONDS` | int (`1..86400`) | `300` | Positive stream cache TTL (seconds). |
| `NEGATIVE_TTL_SECONDS` | int (`1..3600`) | `45` | Negative (empty result) cache TTL (seconds). |
| `HEALTH_INTERVAL_SECONDS` | int (`1..86400`) | `3600` | Active health-check schedule interval (seconds). |
| `HEALTH_REGION` | string | `global` | Region label stored alongside persisted health records. |
| `ENABLE_ACTIVE_HEALTH` | boolean string | `true` | Runs periodic probe checks after startup. |
| `TMDB_API_KEY` | string | _(unset)_ | Optional operator-supplied key for providers declaring `requiresEnv: ['TMDB_API_KEY']`. |
| `OPENSUBTITLES_API_KEY` | string | _(unset)_ | Optional operator-supplied OpenSubtitles REST v1 API key. |
| `FEDERATION_ENABLED_IDS` | comma-separated string | _(empty)_ | Optional curated target IDs from `config/federation.json` (currently `targets: []`). |

---

## Deployment

### Docker

The multi-stage [`Dockerfile`](Dockerfile) builds with `node:24-bookworm-slim`, prunes dev dependencies, installs `ca-certificates` and `tini`, runs as non-root user `vega` (`1001:1001`), persists health state in `VOLUME ["/app/data"]`, and defines a `/healthz` `HEALTHCHECK`.

```bash
DOCKER_BUILDKIT=1 docker build -t vega-streams:2.0.0 .
docker run --rm -p 127.0.0.1:7000:7000 \
  -e NODE_ENV=production \
  -e APP_SECRET="$(openssl rand -hex 32)" \
  -e PUBLIC_URL="https://streams.example.com" \
  -e TRUST_PROXY="true" \
  -v vega-health:/app/data \
  vega-streams:2.0.0
```

### Docker Compose

[`compose.yaml`](compose.yaml) runs with `read_only: true`, `/tmp` as a 32 MiB `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges:true`, CPU/memory limits (`1.5` CPUs, `1g` RAM), JSON log rotation, loopback-only port publishing (`127.0.0.1:7000:7000`), and a named volume `vega-health:/app/data`.

```bash
cp .env.example .env
# Edit .env: set a random APP_SECRET, ADMIN_TOKEN, PUBLIC_URL, and TRUST_PROXY=true if behind a proxy.
docker compose up -d --build
docker compose logs -f
```

### Render

[`render.yaml`](render.yaml) defines a Docker web service (`starter` plan) with `NODE_ENV=production`, `TRUST_PROXY=true`, auto-generated `APP_SECRET` and `ADMIN_TOKEN`, `autoDeployTrigger: checksPass`, and `PUBLIC_URL` (`sync: false`, set to your Render HTTPS URL).

> **Note on `healthCheckPath: /readyz`:** Render checks `/readyz`, which returns `200` once at least one reviewed provider is registered in `src/providers/registry.ts` (currently 4 native providers are registered).

### VPS / Reverse Proxy Notes

- Place Vega Streams behind a TLS-terminating reverse proxy (Caddy, Nginx, or Traefik) forwarding to `127.0.0.1:7000`.
- Set `TRUST_PROXY=true` only when the app is reachable strictly through that trusted proxy so `X-Forwarded-For` (used by rate limiting) and `X-Forwarded-Proto` (used for manifest/proxy URLs) cannot be spoofed directly by clients.
- Set `PUBLIC_URL=https://your-domain.example` explicitly so generated `stremio://` install links, manifest asset URLs, and rewritten HLS proxy URLs always use your canonical HTTPS origin.
- Run **one replica per container** unless shared caching/rate-limiting storage is added later.

---

## Scripts Reference

| Command | Action |
| --- | --- |
| `npm run dev` | Run `src/server.ts` with `tsx watch`. |
| `npm run build` | Compile `tsconfig.build.json` to `dist/` and copy `src/web/public` via `scripts/copy-assets.mjs`. |
| `npm start` | Start compiled `dist/server.js`. |
| `npm run typecheck` | Run `tsc --noEmit` across `src/`, `tests/`, and `scripts/`. |
| `npm run lint` | Run ESLint (enforces `no-eval` and `no-new-func`). |
| `npm test` | Run Vitest unit & integration tests (no live Internet). |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:coverage` | Run Vitest with V8 coverage. |
| `npm run providers:check` | Validate registered provider descriptors, SFW approvals, compatible licenses, and ID uniqueness. |
| `npm run health:live` | Opt-in live smoke probe (`--provider=<id>` optional); never run in default tests or CI. |
| `npm run ledger:generate` | Validate `config/provider-ledger.json` and generate `docs/PROVIDER_COVERAGE.md`. |

---

## Provider Coverage

Coverage is tracked truthfully in [`config/provider-ledger.json`](config/provider-ledger.json) and rendered into [`docs/PROVIDER_COVERAGE.md`](docs/PROVIDER_COVERAGE.md) (regenerated with `npm run ledger:generate`).

Snapshot from `config/provider-ledger.json` (`updatedAt: 2026-12-25`, **137 audited entries**, **3 integrated rows / 4 native providers**):

| Status | Count | Meaning |
| --- | ---: | --- |
| `integrated-native` | 3 | `native.internet-archive`, `native.nasa-images`, and MIT `webstreamr/webstreamr` (`native.vixsrc`, `native.rgshows`) — mock contract-tested; run `npm run health:live` to verify live reachability. |
| `excluded-no-license` | 32 | Missing license file or incompatible terms; not copied. |
| `excluded-compiled-runtime` | 26 | Requires Android/CloudStream/Aniyomi compiled binaries (`.cs3`/APK); out of JS scope. |
| `excluded-out-of-scope` | 25 | Apps, templates, directories, or non-JS/non-provider repos. |
| `excluded-unverified` | 16 | Candidates awaiting integration, adapter work, SFW review, or live testing. |
| `excluded-adult` | 14 | Contains adult/NSFW/hentai/erotica entries; strictly quarantined. |
| `excluded-credentials` | 10 | Embeds hardcoded keys/tokens or requires private/auth credentials. |
| `excluded-unavailable` | 5 | 404, deprecated, tombstoned, or legacy non-runnable fork. |
| `excluded-obfuscated` | 5 | Obfuscated/packed bundles; not auditable or safe to integrate. |
| `excluded-unmoderated` | 1 | Unmoderated torrent/debrid/usenet indexers; excluded by default policy. |

Vega Streams does **not** claim "all providers" or live upstream coverage. Upstreams frequently change domains, rate-limit, or geo-block; only verified providers that pass descriptor, SFW, license, and health checks should be registered.

---

## Known Limitations

- **Single-replica in-memory state:** Metadata/stream LRU caches (`AsyncTtlCache`) and rate-limit buckets (`TokenBucketLimiter`) live in process memory, and health state persists to a single JSON file (`/app/data/health.json`).
- **Live upstream availability varies by region:** The 4 registered native providers are verified by offline mock contract tests, not CI live network probes. Run `npm run health:live` from your deployment host to verify live health.
- **Zero production npm vulnerabilities:** Unused `cheerio` was removed, eliminating all 9 previously reported transitive advisories (`npm audit --omit=dev` reports `0 vulnerabilities`).
- **Docker not verified on handoff host:** Docker was not installed on the development handoff machine. `Dockerfile` and `compose.yaml` have been reviewed logically and validated via a CI build job (`.github/workflows/ci.yml`), not executed locally.
- **OpenSubtitles opt-in key:** External subtitle lookup via OpenSubtitles REST v1 (`/subtitles` → `/download`, capped at 3 downloads per request) is disabled unless the operator sets `OPENSUBTITLES_API_KEY`. No API keys are bundled.
- **QuickJS sandbox & federation targets:** `src/core/quickjs-sandbox.ts` passes unit and escape tests (20/20) but has no untrusted adapters wired yet, and no public Stremio federation target is approved by default.

---

## License

Licensed under **GPL-3.0-or-later** — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Upstream copyright notices and third-party license metadata are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

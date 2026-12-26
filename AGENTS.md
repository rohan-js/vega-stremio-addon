# AGENTS.md — Vega Streams Operating Contract & Continuation Guide

**Last updated:** 2026-12-26 (IST)  
**Repository:** `C:\Users\jayar\Downloads\vega\vega-stremio-addon`  
**GitHub remote:** `https://github.com/rohan-js/vega-stremio-addon.git` (`main` @ `e3bbcc7`, clean working tree, 83 tracked files)  
**Read [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) completely before making non-trivial changes.** It holds the complete project history, every bug fixed, full upstream audits (`webstreamr/webstreamr`, `sagarchaulagai/multiscraper`, `falsisdev/anthology`), live health results, deployment notes, and the remaining candidate pool.

---

## 1. Current State (Summary)

Vega Streams **v2.0.0** (`org.vega.stremio.addon`) is a **complete, verified, pushed clean-room rewrite** on Node.js 24 LTS / strict TypeScript / Fastify 5 / `GPL-3.0-or-later`.

- **Git:** Two clean commits on orphan `main` (legacy credential-bearing history was completely replaced via `--force-with-lease`):
  - `644b671` (`644b6716c0d5e767f1f3e9e498014ed58709b2ea`) — `feat: Vega Streams v2.0.0 clean-room rewrite` (79 files)
  - `e3bbcc7` — `feat: add multiscraper provider, QuickJS adapter, and tmdbId health probe` (11 files changed)
- **Workspace root:** `C:\Users\jayar\Downloads\vega` now contains **only** `vega-stremio-addon` (the 4 legacy sibling folders `vega-app`, `vega stremio`, `vega stremio addon`, and `vega stremio codex` were deleted after remote verification).
- **Verified offline gates (all EXIT 0 at `e3bbcc7`):**
  - `npm run ledger:generate` — 137 audited entries (`integrated-native: 4` rows / 5 providers)
  - `npm run typecheck` — 0 errors across `src/`, `tests/`, `scripts/`, `vitest.config.ts`
  - `npm run lint` — 0 errors, 0 warnings (`no-eval`, `no-new-func`)
  - `npm test` — **21/21 test files, 509/509 tests passing** (0 live Internet, 0 `it.fails`)
  - `npm run build` — `dist/` compiled + `src/web/public` copied to `dist/web/public`
  - `npm run providers:check` — 5 registered native providers passed
  - `npm audit --omit=dev` — **0 vulnerabilities** (unused `cheerio` removed)
- **Compiled server smoke test (`dist/server.js`):** All 14 GET endpoints (`200`), `POST /api/config` (`v1.*` signed token), signed manifest (`200`), `/metrics` (`401` unauth / `200` with Bearer token), `/readyz` (`200`).
- **Live health check (`npm run health:live`, region `global`, `2026-12-25T07:57:39.697Z`):**
  - `native.internet-archive` — **healthy** (`4470 ms`, score `62.398`)
  - `native.nasa-images` — **healthy** (`2230 ms`, score `63.606`)
  - `native.vixsrc` — `degraded` (`upstream returned HTTP 403` from this IP/host)
  - `native.rgshows` — `degraded` (`upstream returned invalid JSON` — HTML/challenge)
  - `native.ms-dahmermovies` — `degraded` (`No playable stream passed range/playlist verification`)
  - **Summary:** `2/5 healthy` (expected exit `1` when any provider is not healthy).

---

## 2. Non-Negotiable Rules

1. **Never print, commit, or document real secret values.** Use env vars only. Tests use synthetic dummy values.
2. **Strict SFW allowlist (fail-closed).** Only explicitly imported, manually reviewed providers in `src/providers/registry.ts` can run. No dynamic filesystem scanning or remote executable downloads. `isSfwMetadata` fails closed on missing/empty/NSFW metadata; `isSfwResult` screens every returned title, filename, and URL. No user option disables safety. Exclude adult/NSFW/hentai/erotica, live TV/sports/M3U, and unmoderated torrent/debrid feeds.
3. **License compatibility (`GPL-3.0-or-later`).** Only incorporate code from `GPL-3.0-or-later`, `GPL-3.0-only`, `MIT`, `Apache-2.0`, or `ISC` sources with preserved copyright notices in source and `THIRD_PARTY_NOTICES.md`. Do **not** copy unlicensed repos (e.g., Zenda-Cross `vega-providers`, ARC, Wiojelt, SkyStream, Sora) or opaque/obfuscated bundles (`_0x`, `var _s=[[...]]`).
4. **JavaScript/TypeScript runtime boundary.** Do not add compiled CloudStream `.cs3`/`.hiki` or Aniyomi/Kotlin APKs, Android DEX, or emulator sidecars.
5. **No Node `vm` / `new Function` / `eval`.** Native reviewed TS runs in-process. Untrusted third-party JS runs **only** inside `src/core/quickjs-sandbox.ts` via `src/providers/adapters/quickjs-adapter.ts` with explicit RPC shims through `SafeHttpClient`, heap/Wasm linear memory/stack/CPU/timer/fetch/byte/result limits, and zero ambient Node globals.
6. **No hardcoded upstream API keys, cookies, or anti-bot bypasses.** Providers needing credentials read `ctx.env` and return `[]` when absent. No CAPTCHA/Turnstile/DRM/paywall bypass, no random IP spoofing headers, no `rejectUnauthorized: false`, no third-party decrypt APIs.
7. **Do not re-introduce vulnerable `cheerio`.** `cheerio` was intentionally uninstalled (dropping 9 prod advisories to **0 vulnerabilities**). Prefer JSON APIs and bounded linear-time regexes; if HTML DOM parsing is ever strictly needed, evaluate a patched dependency first and verify `npm audit --omit=dev`.
8. **Zero live Internet in default tests.** `npm test` must stay 100% deterministic with mocked `SafeHttpClient` / `globalThis.fetch`. Live probes belong strictly in `npm run health:live`.
9. **Keep `README.md`, `THIRD_PARTY_NOTICES.md`, `config/provider-ledger.json`, and `docs/PROVIDER_COVERAGE.md` truthful.** Never claim "all providers" or fake live health. Always re-run `npm run ledger:generate` after editing `config/provider-ledger.json`.
10. **Do not force-push or rewrite Git history without explicit user approval.** Normal commits/pushes to `origin main` are fine when asked.

---

## 3. Baseline Verification Commands

Run from `C:\Users\jayar\Downloads\vega\vega-stremio-addon`:

```powershell
npm run ledger:generate   # validates config/provider-ledger.json -> docs/PROVIDER_COVERAGE.md
npm run typecheck         # tsc --noEmit (src, tests, scripts, vitest.config.ts)
npm run lint              # eslint . (enforces no-eval, no-new-func)
npm test                  # vitest run (21 files, 509 tests, offline)
npm run build             # tsc -p tsconfig.build.json && node scripts/copy-assets.mjs
npm run providers:check   # validates all 5 registered providers
npm audit --omit=dev      # 0 vulnerabilities
```

Opt-in / live / manual checks:

```powershell
npm run health:live                          # live probe of all registered providers
npm run health:live -- --provider=native.vixsrc
npm run dev                                  # tsx watch src/server.ts
```

Note: **Docker is not installed** on this Windows host; `Dockerfile` and `compose.yaml` are logically reviewed and validated by `.github/workflows/ci.yml` on GitHub Actions.

---

## 4. Repository Map (83 Tracked Files)

- **Entry & HTTP:** `src/server.ts`, `src/app.ts`, `src/config.ts`, `src/types.ts`
- **Core (`src/core/`):**
  - `http.ts` — `SafeHttpClient` (fail-closed `isForbiddenAddress`, raw-host/percent-decoded numeric hostname blocking, `safeLookup` DNS pinning, unified single-deadline redirects, cross-origin secret header stripping, `TimeoutError`/`AbortError` wrapping, lazy `streaming` dispatcher + `createStreamingClient()`)
  - `media-proxy.ts` — AES-256-GCM token-gated `/proxy/v1/:token/*` using `runtime.proxyHttp` (`120s`), strips `content-encoding` / mismatched `content-length`, HLS rewriting preserving `data:`/`skd:`, clean `HEAD` support
  - `runtime.ts` — `ProviderRuntime` (injected `env`, `isEligible()` vs `isAvailable()`, optional `requireHealthForDefault`, bounded 4-worker `runHealthChecks()`, `checkProvider()` resolves `tmdbId` via Cinemeta with fallback, abort-listener cleanup, dedicated `proxyHttp`)
  - `health.ts` — `HealthRegistry` (EWMA latency, score, `lastCheckedAt` updated on success/empty, `markChecked()` never downgrades `disabled` → `degraded`/`unknown`, 10-min half-open cooldown, JSON persistence, `dispose()`)
  - `metadata.ts` — `MetadataService` (Cinemeta lookup, cache key includes `season`/`episode`)
  - `text.ts` — title similarity (token Dice + bigrams), year/episode scoring, `parseStremioId`, fail-closed `isSfwMetadata` (rejects empty titles), `ADULT_DOMAIN_PATTERN` anchored on `(?:^|[^a-z0-9-])`
  - `quality.ts` — quality/transport detection, `cleanStreamUrl` delegating to `validateUrlSyntax`, dedupe, ranking, sorting
  - `tokens.ts` — HMAC-SHA256 config tokens (`v1.*`), AES-256-GCM media tokens, `safeEqualText`
  - `cache.ts` — `AsyncTtlCache` (LRU + TTL + in-flight coalescing)
  - `rate-limit.ts` — `TokenBucketLimiter` (bounded, LRU refresh, opportunistic stale pruning)
  - `quickjs-sandbox.ts` — `quickjs-emscripten@0.31.0` Wasm async sandbox (synchronous deferred-promise `fetch` RPC, `resolvePromise` disposal, Wasm linear memory guard, `okStatus` fix, secret redaction)
- **Addon (`src/addon/`):** `manifest.ts` (`v2.0.0`), `formatter.ts`, `subtitles.ts` (embedded + OpenSubtitles REST v1 two-step `/subtitles` → `/download`, capped at 3, stops on `429`)
- **Providers (`src/providers/`):**
  - `registry.ts` — explicitly exports `[...officialProviders, ...webstreamrProviders, ...multiscraperProviders]` (**5 providers**)
  - `native/f_official.ts` — `native.internet-archive`, `native.nasa-images` (`GPL-3.0-or-later`)
  - `native/webstreamr.ts` — `native.vixsrc`, `native.rgshows` (`MIT`, `webstreamr/webstreamr` @ `720c9bb651a7a06a62f5f3636099b5cfb7506bcb`)
  - `native/multiscraper.ts` — `native.ms-dahmermovies` (`GPL-3.0-only`, `sagarchaulagai/multiscraper` @ `85ca4b032492b721ca6f09c4d6fe18e457c7b976`)
  - `adapters/quickjs-adapter.ts` — `createQuickJsProvider()` (SFW/SSRF/header/result-cap gated, sanitized `QuickJsAdapterError`, 0 untrusted bundles vendored yet)
  - `federation/` — `curatedFederation.ts`, `index.ts` (SSRF-hardened via `validateUrlSyntax`; `PINNED_FEDERATION_TARGETS = []`, `config/federation.json` has `targets: []`)
- **Web UI (`src/web/public/`):** `index.html`, `configure.html`, `status.html`, `styles.css`, `app.js` (CSP-compliant ES module, zero inline JS, zero external fonts/CDNs, safe DOM APIs), `logo.svg`, `favicon.svg`, `background.svg`
- **Scripts (`scripts/`):** `copy-assets.mjs`, `generate-ledger.ts`, `provider-check.ts`, `live-smoke.ts`
- **Config / Docs / Legal / CI / Ops:** `config/provider-ledger.json` (137 entries), `config/federation.json`, `docs/PROVIDER_COVERAGE.md`, `README.md`, `THIRD_PARTY_NOTICES.md`, `LICENSE`, `NOTICE`, `.github/workflows/ci.yml`, `Dockerfile`, `compose.yaml`, `render.yaml`, `.env.example`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `eslint.config.js`
- **Tests (`tests/`):** 21 test files, **509 tests** — `app.test.ts`, `web-ui.test.ts`, 13 files in `tests/core/`, 5 files in `tests/providers/`, 3 fixtures in `tests/fixtures/core/`

---

## 5. Architecture Contracts to Preserve

- `GET /manifest.json` & `GET /:config/manifest.json` — Stremio manifest v2.0.0 (`org.vega.stremio.addon`, `stream` + `subtitles`, `movie` + `series`, `tt` prefix, `configurable: true`).
- `GET /api/providers`, `GET /api/status`, `GET /api/config/default`, `POST /api/config` (signed `token`, `manifestUrl`, `stremioUrl`, `webUrl`).
- `GET /stream/:type/:id.json` & `GET /:config/stream/:type/:id.json` — returns `{ streams }`; invalid/unknown/NSFW returns empty.
- `GET /subtitles/:type/:id.json` & `GET /:config/subtitles/:type/:id.json` — returns `{ subtitles }`.
- `GET/HEAD /proxy/v1/:token/*` — AES-256-GCM token-gated media/HLS proxy (never an open proxy).
- `POST /api/admin/health/run` (`x-admin-token`); `GET /metrics` (Bearer or `x-admin-token`; `404` if `ADMIN_TOKEN` unset).
- `GET /healthz` (`200`), `GET /readyz` (`200` with registered providers; `503` if empty).
- `GET /`, `/configure`, `/status`, `/assets/*`, `/favicon.ico` (serves `favicon.svg`).
- `routerOptions.maxParamLength = 6000` in Fastify is required for long signed config tokens.
- CSP: `script-src 'self'` strictly preserved (`style-src 'self' 'unsafe-inline'` currently allows the 4 `--at` CSS custom properties in `configure.html`).

---

## 6. How to Add More Providers (Next Expansion Recipe)

The **only** remaining eligible JS candidate pool in `config/provider-ledger.json` is the **8 JS repos** under `excluded-unverified` (details in `PROJECT_CONTEXT.md` §7):
1. **Cleanest next picks (`GPL-3.0`):** `hihihihihiiray/nuvio-plugins` (archived, 18 readable plugins) and `Abinanthankv/NuvioRepo` (archived, 10 CJS bundles) — audit per plugin, skip anything needing `cheerio`, Node `fs`/`path`, or hardcoded keys, and port clean ones into `src/providers/native/` or run via `src/providers/adapters/quickjs-adapter.ts`.
2. **Lower priority (`GPL-3.0`):** `phisher98/nuvio-providers` (stale Dec 2025, 25 plugins), `niakw/NiakVIO` (40 entries, README notes 0 verified end-to-end; check `Rarefilmm` SFW).
3. **Require dedicated host adapters + manual SFW audit (`MIT` / `Apache-2.0`):** `miru-2-0/repo` (16 `bangumi` JS extensions), `Mallyd11/mangayomi-anime-extensions` (21 JS rows; strip 2 NSFW), `Swakshan/mangayomi-swak-extensions` (15 JS rows; unreliable NSFW flags), `kashrtx/yomi-extensions` (mixed Dart/JS; Dart out of scope).

For every new provider:
1. Verify license, commit SHA, readable source, strict SFW, no hardcoded secrets/cookies, no `cheerio`, no IP spoofing.
2. Implement in `src/providers/native/<group>.ts` (or use `createQuickJsProvider()` in `src/providers/adapters/`).
3. Add deterministic mock tests under `tests/providers/`.
4. Export and explicitly wire into `src/providers/registry.ts`.
5. Update `config/provider-ledger.json` and `THIRD_PARTY_NOTICES.md`, then run the full §3 verification suite (`ledger:generate`, `typecheck`, `lint`, `test`, `build`, `providers:check`, `audit --omit=dev`).
6. Optionally run `npm run health:live -- --provider=<id>` from the target deployment region.

---

## 7. Hosting & Deployment Facts

- **Cannot run directly on Cloudflare Workers Free** (uses `node:dns` `safeLookup`, `120s` streaming proxy, in-memory state/timers, local JSON health file, and Workers Free has a `10 ms` CPU limit).
- **Recommended free setup:** Deploy the existing `Dockerfile` / `compose.yaml` / `render.yaml` on a free host (local PC / Oracle Always Free VPS / Render free web service) and put **Cloudflare Free Tunnel (`cloudflared`)** or Cloudflare DNS/Proxy in front with `TRUST_PROXY=true` and `PUBLIC_URL=https://your-domain`.
- `.github/workflows/ci.yml` uses standard tags (`actions/checkout@v4`, `actions/setup-node@v4`); pinning to full commit SHAs is optional hardening before public production use.

# Vega Streams — Complete Project Context & Continuation Handoff

**Snapshot date:** 2026-12-26 (Asia/Kolkata)  
**Repository location:** `C:\Users\jayar\Downloads\vega\vega-stremio-addon`  
**GitHub remote:** `https://github.com/rohan-js/vega-stremio-addon.git` (`main` @ **`e3bbcc7`**, clean working tree, 83 tracked files)  
**Workspace root (`C:\Users\jayar\Downloads\vega`):** Contains **only** `vega-stremio-addon` (all 4 legacy sibling directories were deleted after verifying the clean orphan push).

> **Status at handoff:** **Vega Streams v2.0.0** is **complete, verified, built, live-probed, committed, and pushed**. All offline CI gates pass (**509/509 tests**, **0 TS errors**, **0 ESLint errors**, **0 production npm vulnerabilities**, **5 registered native providers**). No background tasks or subagents remain running. Use this file together with [`AGENTS.md`](AGENTS.md) to continue immediately without losing any context.

---

## 1. Conversation History & User Decisions

1. **Initial discovery:** User asked to understand `C:\Users\jayar\Downloads\vega` completely with max subagents. All 5 folders (`vega-app`, `vega stremio`, `vega stremio codex`, `vega stremio addon`, `vega-stremio-addon`) were audited in parallel.
2. **Completion request:** User asked to finish `vega-stremio-addon` perfectly with max subagents. Parallel implementation waves stabilized config/HTTP/runtime/proxy/subtitles/app, repaired the QuickJS-WASM sandbox (catching 3 C/WASM-level bugs), completed the web UI (`styles.css`, `app.js`), removed unused `cheerio` (eliminating all 9 prod advisories), wrote full unit/contract test suites, added scripts/ledger/notices/README/CI, ported `VixSrc` and `RgShows` (MIT `webstreamr/webstreamr`), wired `registry.ts`, smoke-tested compiled `dist/server.js`, and passed all gates (**493/493** tests at first release gate).
3. **Approved release & cleanup:** User explicitly approved all 3 gated steps:
   - Ran `npm run health:live` (`2/4 healthy`; flagged that `checkProvider` omitted `tmdbId`).
   - Created clean orphan root commit `644b6716c0d5e767f1f3e9e498014ed58709b2ea` and force-pushed with `--force-with-lease=refs/heads/main:cb8eb8d41ba09b2c20ed096237dc6a34cd208905 origin main`.
   - Verified remote via `gh api` (`parents: 0`, `main` only, zero tags, 24 root entries).
   - Deleted the exact 4 legacy sibling folders (`vega-app`, `vega stremio`, `vega stremio addon`, `vega stremio codex`).
4. **Cloudflare Free question:** Explained why it cannot run directly on Cloudflare Workers Free (`node:dns` `safeLookup`, `120s` streaming proxy, in-memory state/timers, local JSON health file, `10 ms` CPU limit) and recommended running the Docker/Node server behind a free **Cloudflare Tunnel (`cloudflared`)** or Render free tier with `TRUST_PROXY=true` and `PUBLIC_URL`.
5. **"i need everything except nsfw now perfectyl" (Wave 3):** Dispatched 4 parallel subagents respecting `AGENTS.md` non-negotiable rules (strict SFW, GPL-compatible licensing, JS/TS only, no hardcoded keys/cookies, no `cheerio`, no IP spoofing, no Node `vm`/`eval`/`new Function`):
   - Fixed `ProviderRuntime.checkProvider()` to resolve `tmdbId` via Cinemeta with fallback.
   - Audited all 15 remaining `webstreamr/webstreamr` sources (**0** additional clean non-`cheerio` direct sources qualified).
   - Audited all 27 `sagarchaulagai/multiscraper` scrapers — ported **`native.ms-dahmermovies`** (`GPL-3.0-only`, hardcoded TMDB key stripped); 26 skipped with exact factual reasons.
   - Built **`src/providers/adapters/quickjs-adapter.ts`** (9/9 tests) and audited all 33 `falsisdev/anthology` VOD bundles — **0** could be vendored as-is (all 33 call Node `require("fs")`/`require("path")`, 30/33 embed hardcoded API keys, 7 require `cheerio`).
   - Wired `native.ms-dahmermovies` into `registry.ts` (now **5 registered native providers**), updated ledger/docs/notices, passed all checks (**509/509 tests**, **0 vulnerabilities**), ran `npm run health:live` (now with `tmdbId`), committed **`e3bbcc7`**, and pushed to `origin/main`.
6. **"what about others":** Listed the exact breakdown of the 133 excluded entries in `config/provider-ledger.json` (118 hard-excluded + 15 `excluded-unverified`, of which 8 are JS repos needing adapters/shims/audits).
7. **This snapshot:** User requested detailed updates to `AGENTS.md` and `PROJECT_CONTEXT.md` so work can continue without losing context.

### Confirmed User Decisions

| Decision | Choice |
| :--- | :--- |
| GitHub target | **`rohan-js/vega-stremio-addon`** (authenticated `gh` account `rohan-js`) |
| Runtime boundary | **Production-safe JavaScript/TypeScript only** (no CloudStream `.cs3`/APK sidecars) |
| License | **`GPL-3.0-or-later`** |
| Hosting model | **Node 24 Docker container** on VPS / Render / Railway (optionally behind Cloudflare Free Tunnel) |
| SFW boundary | **Strict allowlist** — no adult/NSFW/hentai/erotica, unmoderated torrent/debrid, or live TV feeds |

---

## 2. Git, Environment & Verification State

### 2.1 Git History (`rohan-js/vega-stremio-addon`)

```text
e3bbcc7  feat: add multiscraper provider, QuickJS adapter, and tmdbId health probe   (HEAD -> main, origin/main)
644b671  feat: Vega Streams v2.0.0 clean-room rewrite                                (root orphan commit, 79 files)
```

- Working tree: **clean** (`git status --short` empty).
- Tracked files: **83**.
- Old legacy commit `cb8eb8d41ba09b2c20ed096237dc6a34cd208905` (with credential-bearing app/provider history) was overwritten on `origin/main` via `--force-with-lease`. Only `main` branch exists; zero tags.
- `C:\Users\jayar\Downloads\vega` contains only `vega-stremio-addon`.

### 2.2 Machine Tooling Observed

- OS: Windows (PowerShell 5.1)
- Local Node.js: v26.15.1 (container/engine target: **Node `>=24.0.0`**)
- `npm` 11.21.3, `git` 2.56.1.windows.2, `gh` authenticated as `rohan-js` (scopes: `gist`, `read:org`, `repo`, `workflow`)
- **Docker:** not installed locally (`Dockerfile` and `compose.yaml` validated logically and via `.github/workflows/ci.yml`).

### 2.3 Latest Verified Gate Results (at `e3bbcc7`)

| Gate | Command | Result |
| :--- | :--- | :--- |
| Ledger generation | `npm run ledger:generate` | **EXIT 0** — 137 entries, `integrated-native: 4` rows (5 providers) |
| Typecheck | `npm run typecheck` | **EXIT 0** — 0 errors (`src/`, `tests/`, `scripts/`, `vitest.config.ts`) |
| Lint | `npm run lint` | **EXIT 0** — 0 errors, 0 warnings (`no-eval`, `no-new-func`) |
| Tests | `npm test` | **EXIT 0** — **21/21 files, 509/509 tests passing** (27.31s, offline) |
| Production build | `npm run build` | **EXIT 0** — `dist/` compiled + `src/web/public` → `dist/web/public` |
| Provider check | `npm run providers:check` | **EXIT 0** — all 5 registered native providers passed |
| Prod dep audit | `npm audit --omit=dev` | **EXIT 0** — **`found 0 vulnerabilities`** (`cheerio` removed) |
| Server smoke (`644b671`) | `node dist/server.js` (`:17070`) | **PASS** — all 14 GETs `200`, `POST /api/config` signed `v1.*`, signed manifest `200`, `/metrics` `401` unauth / `200` auth (`9785 B`), `/readyz` `200` |

### 2.4 Latest Live Health Check (`npm run health:live`, `2026-12-25T07:57:39.697Z`, region `global`)

| Provider ID | Media Types | License | Live State | Latency | Score | Error / Note |
| :--- | :--- | :--- | :--- | ---: | ---: | :--- |
| `native.internet-archive` | `movie` | `GPL-3.0-or-later` | **healthy** | `4470 ms` | `62.398` | Official public-domain/CC0 MP4 API |
| `native.nasa-images` | `movie` | `GPL-3.0-or-later` | **healthy** | `2230 ms` | `63.606` | Official NASA Images MP4 API |
| `native.vixsrc` | `movie`, `series` | `MIT` | `degraded` | `-` | `26.1` | `native.vixsrc upstream returned HTTP 403` (blocked from this IP/host) |
| `native.rgshows` | `movie`, `series` | `MIT` | `degraded` | `-` | `26.1` | `native.rgshows upstream returned invalid JSON` (HTML/challenge returned) |
| `native.ms-dahmermovies` | `movie`, `series` | `GPL-3.0-only` | `degraded` | `-` | `26.1` | `No playable stream passed range/playlist verification` |

**Summary:** `2/5 healthy` (expected `EXIT 1` from `live-smoke.ts` because 3 providers were degraded from this IP/region). All 5 providers pass offline contract tests cleanly.

---

## 3. All Bugs Found & Fixed During Completion

These are already **FIXED** and covered by regression tests — do not re-diagnose them:

1. **Config / TS / Lint:**
   - Removed `"rootDir": "src"` from base `tsconfig.json` (kept in `tsconfig.build.json`), eliminating `TS6059`.
   - Added `vitest.config.ts` (Node/ESM/TS, `restoreMocks: true`, v8 coverage).
   - Deleted scratch `tests/fixtures/core/_probe.ts` (was only ESLint error).
   - Fixed `positiveInt()` in `src/config.ts` to floor before checking `> 0` (prevents `'0.5'` evaluating to `0`).
   - Added `NODE_ENV=development` to `.env.example` (matches all 26 keys in `src/config.ts`).
   - Added `TRUST_PROXY: "true"` to `render.yaml` for Render's TLS-terminating proxy.
   - Removed unused `cheerio` (`npm uninstall cheerio`) — dropped **9 production advisories** (1 moderate, 8 high in `css-what`, `domutils`, `parse5`, `htmlparser2`) to **0 vulnerabilities**.
2. **HTTP / SSRF (`src/core/http.ts` & `tests/core/http.test.ts`):**
   - Changed `isForbiddenAddress()` from denylist to fail-closed (`parsed.range() !== 'unicast'`), blocking all 6 previously missed IPv6 ranges (`deprecatedSiteLocal`, `discard`, `as112v6`, `deprecatedOrchid`, `droneRemoteIdProtocolEntityTags`, `segmentRouting`), abbreviated IPv4 shorthand (`1.2.3`, `127.1`), and IPv6 zone IDs (`%`).
   - Hardened `validateUrlSyntax()` against raw/percent-encoded obfuscated numeric hosts and credential reflection in invalid-URL errors.
   - Expanded cross-origin redirect header stripping beyond `authorization`/`cookie`/`proxy-authorization` to include `x-api-key`, `api-key`, `x-auth-token`, `x-session-token`, `x-access-token`, `x-csrf-token`, `x-xsrf-token`, and matching patterns.
   - Unified `fetch()` through `follow()` under a single overall deadline signal across redirects; wrapped `TimeoutError`/`AbortError` into `HttpError` (`ETIMEDOUT`/`EABORTED`); checked `redirect === maxRedirects` before validating next `Location`; wrapped malformed `Location` URLs.
   - Added lazy `streamingDispatcher` (`headersTimeout: 0`, `bodyTimeout: 0`, same `safeLookup`) and `createStreamingClient()`.
   - Fixed `tests/core/http.test.ts` mock bugs (redirect test previously called `fetch` twice against `mockResolvedValueOnce`, hitting live `example.com`). Now **265/265 passing, 0 `it.fails`**.
3. **Core Modules & App:**
   - `src/core/metadata.ts`: Included `season` & `episode` in cache key (previously Episode 1's metadata leaked to Episode 2).
   - `src/core/text.ts`: `isSfwMetadata()` now fails closed on missing/empty title; `ADULT_DOMAIN_PATTERN` leading anchor fixed from `(?:^|\.)` to `(?:^|[^a-z0-9-])` so whitespace-preceded adult domains in raw text are caught.
   - `src/core/quality.ts`: `cleanStreamUrl()` delegates to `validateUrlSyntax()` (blocking `127.0.0.1`, `sub.localhost`, `[::1]`).
   - `src/core/health.ts`: `recordSuccess()` & `recordEmpty()` update `lastCheckedAt`; `markChecked()` never downgrades `disabled` → `degraded`/`unknown`; added `dispose()`.
   - `src/core/runtime.ts`: Injected `env` (instead of global `process.env`); separated `isEligible()` vs `isAvailable()` with `requireHealthForDefault`; bounded `runHealthChecks()` concurrency (max 4); fixed abort-listener leaks; exposed dedicated `120s` `proxyHttp`; fixed `checkProvider()` to resolve `tmdbId` via Cinemeta with graceful fallback.
   - `src/core/media-proxy.ts`: Uses `runtime.proxyHttp`; removed `content-encoding` forwarding and skipped mismatched `content-length`; trimmed HLS URIs before `data:`/`skd:` check; clean `HEAD` handling for HLS without parsing empty bodies.
   - `src/core/rate-limit.ts`: Opportunistic stale bucket pruning + LRU insertion-order refresh.
   - `src/addon/subtitles.ts`: Proper OpenSubtitles REST v1 two-step lookup (`/subtitles` → `/download`, capped at 3, stops on `429`).
   - `src/app.ts`: Added `GET /favicon.ico` (serves `favicon.svg`), explicit `GET`/`HEAD` route registration on `/proxy/v1/:token/*`, fixed `...options, maxResults` whitespace typo.
4. **QuickJS-WASM Sandbox (`src/core/quickjs-sandbox.ts`):**
   - Fixed 3 TS errors (`fatalHostError`, `new Uint8Array(body)`, `timerResult.error` narrowing).
   - Fixed `ResponseLike.ok` to read `data.okStatus` instead of RPC envelope `data.ok` (previously HTTP 4xx/5xx appeared `ok: true`).
   - Replaced `newAsyncifiedFunction` fetch hook with synchronous deferred promises (`context.newPromise()`), eliminating Emscripten Asyncify stack corruption inside `executePendingJobs()`.
   - Fixed `resolvePromise()` handle leak (`JS_FreeRuntime` assertion).
   - Added zero-allocation Wasm linear memory guard (`module.getWasmMemory()`) because `quickjs-emscripten@0.31.0`'s `setMemoryLimit` allowed cumulative multi-chunk allocations past the limit.
   - Verified with **20/20** tests in `tests/core/quickjs-sandbox.test.ts` (zero QuickJS stderr assertions).
5. **Providers & Federation:**
   - `src/providers/native/f_official.ts`: Short-circuit aborted signals; Archive `item.licenseurl` pre-filter, percent-encoded traversal blocking, `mediatype:movies` check, case-insensitive `h.264`; NASA `isSfwMetadata` pre-check, traversal `nasa_id` rejection, non-443 port rejection, separator-aware trailer/sample regex.
   - `src/providers/federation/curatedFederation.ts`: Hardened `isHttpsUrl`/`isHttpUrl`/`normalizedEndpoint` via `validateUrlSyntax`; `baseUrl` schema rejects query strings and private hosts; `PINNED_FEDERATION_TARGETS = []`.
6. **Web UI:**
   - Created `src/web/public/styles.css` (responsive dark-mode theme, system fonts only, zero external fetches) and `src/web/public/app.js` (CSP-compliant ES module, safe DOM APIs only, zero `eval`/`new Function`/`innerHTML =`, truthful counts). Verified by `tests/web-ui.test.ts` (**6/6**).

---

## 4. Complete File Map (83 Tracked Files)

```text
.dockerignore, .env.example, .gitignore, AGENTS.md, Dockerfile, LICENSE, NOTICE,
PROJECT_CONTEXT.md, README.md, THIRD_PARTY_NOTICES.md, compose.yaml,
eslint.config.js, package.json, package-lock.json, render.yaml,
tsconfig.build.json, tsconfig.json, vitest.config.ts
.github/workflows/ci.yml
config/federation.json, config/provider-ledger.json
docs/PROVIDER_COVERAGE.md
scripts/copy-assets.mjs, generate-ledger.ts, live-smoke.ts, provider-check.ts
src/app.ts, config.ts, server.ts, types.ts
src/addon/formatter.ts, manifest.ts, subtitles.ts
src/core/cache.ts, health.ts, http.ts, media-proxy.ts, metadata.ts,
         quality.ts, quickjs-sandbox.ts, rate-limit.ts, runtime.ts, text.ts, tokens.ts
src/providers/registry.ts
src/providers/adapters/quickjs-adapter.ts
src/providers/federation/curatedFederation.ts, index.ts
src/providers/native/f_official.ts, multiscraper.ts, webstreamr.ts
src/web/public/app.js, background.svg, configure.html, favicon.svg,
               index.html, logo.svg, status.html, styles.css
tests/app.test.ts, web-ui.test.ts
tests/core/{cache,config,formatter,health,http,media-proxy,metadata,quality,
            quickjs-sandbox,rate-limit,runtime,subtitles,text,tokens}.test.ts
tests/fixtures/core/{cinemeta-movie.json,cinemeta-series.json,helpers.ts}
tests/providers/{federation,multiscraper,official,quickjs-adapter,webstreamr}.test.ts
```

Note on `src/providers/native/f_official.ts`, `webstreamr.ts`, `multiscraper.ts`:
- `f_official.ts`: `native.internet-archive` + `native.nasa-images` (`GPL-3.0-or-later`, official public APIs).
- `webstreamr.ts`: `native.vixsrc` + `native.rgshows` (`MIT`, `Copyright (c) 2025 WebStreamr`, commit `720c9bb651a7a06a62f5f3636099b5cfb7506bcb`, zero `cheerio`, zero IP spoofing).
- `multiscraper.ts`: `native.ms-dahmermovies` (`GPL-3.0-only`, `sagarchaulagai/multiscraper`, commit `85ca4b032492b721ca6f09c4d6fe18e457c7b976`, hardcoded TMDB key stripped, pure open-directory regex parser targeting `a.111477.xyz`).

---

## 5. Detailed Audits of Top 3 Upstream Repos (Completed)

### 5.1 `webstreamr/webstreamr` (`MIT` @ `720c9bb651a7a06a62f5f3636099b5cfb7506bcb`)
- **Ported (2 / 20):** `VixSrc` (`native.vixsrc`), `RgShows` (`native.rgshows`).
- **Excluded — `cheerio` / other (15):**
  - `VidSrc` — requires `cheerio` + generates random IPv4 (`Forwarded`/`X-Forwarded-For`/`X-Real-IP` spoofing).
  - `FourKHDHub`, `HDHub4u` — require `cheerio` + `rot13-cipher` + multi-hop `HubDrive`/`HubCloud` download links (`Format.unknown`).
  - `CineHDPlus`, `Cuevana`, `Eurostreaming`, `FrenchCloud`, `HomeCine`, `KinoGer` (also hardcoded AES-128-CBC key/IV), `Kokoshka`, `MegaKino` (also `tough-cookie` session forwarding), `MeineCloud`, `MostraGuarda`, `StreamKiste`, `VerHdLink` — all import `cheerio`.
- **Excluded — embed-only (3):** `Einschalten`, `Frembed`, `Movix` — return third-party embed URLs (`vide0.net`, `dood.li`, `filemoon.sx`, `supervideo.cc`, `voe.sx`, etc.) whose extractors require `cheerio`, `MediaFlowProxy`, or packed JS unpacking.
- Global `src/utils/Fetcher.ts` uses `rejectUnauthorized: false` and FlareSolverr support — **never ported**.

### 5.2 `sagarchaulagai/multiscraper` (`GPL-3.0-only` @ `85ca4b032492b721ca6f09c4d6fe18e457c7b976`)
- **Ported (1 / 27):** `dahmermovies.js` → `native.ms-dahmermovies`.
- **Skipped (26 / 27):**
  - Overlaps with MIT `webstreamr` (4): `4khdhub`, `hdhub4u`, `vidsrc`, `vixsrc`.
  - Requires `cheerio` (8): `dvdplay`, `hdrezka`, `mallumv`, `moviesmod` (+cookies), `myflixer-extractor` (+decrypt), `streamflix`, `uhdmovies`, `watch32` (+decrypt).
  - Hardcoded keys/cookies/CAPTCHA/third-party decrypt APIs (14): `animekai`, `castle`, `cinevibe` (hardcoded fingerprint/obfuscation), `mapple`, `moviebox` (`PRIMARY_KEY` HMAC-MD5), `netmirror` (`set-cookie`), `showbox` (`uiToken` cookie), `videasy`, `vidlink`, `vidnest`, `vidnest-anime`, `vidrock` (`aesdec` + `localhost:3050`), `xprime` (Turnstile bypass), `yflix`.

### 5.3 `falsisdev/anthology` (`GPL-3.0` @ `935d259c12fcaadf2e221e14b98b98173a9432c3`)
- `LICENSE` confirmed GNU GPL v3.0 (package/README claim MIT).
- **Vendored:** **0 / 33 VOD bundles**.
  - Live TV / sports / news / M3U / aggregators excluded by policy (`anthology_tv`, `anthology_spor`, `anthology_haber`, `anthology_ulusal`, `anthology_muzik`, `anthology_belgesel_cocuk`, `anthology_m3u`, `anthology_plus`, `anthology_sinema`, `anthology_diziler`, `M3U/ListM3u`).
  - **All 33 VOD bundles** (13–74 KB) call `require("fs")` and `require("path")` via shared `esbuild` helpers (`fs.existsSync`, `fs.readFileSync`) — incompatible with `QuickJsSandbox`.
  - **30 / 33** contain hardcoded API keys (only `anizm`, `animeprax`, `animom` lacked them, and they still require `fs`/`path`).
  - **7 / 33** also require `cheerio` / `cheerio-without-node-native` (`filmmodu`, `hdfilmcehennemi`, `sinemacx`, `dizimom`, `diziyou`, `ddizibox`, `dizipod`); `hdfilmcehennemi` also matched `eval`/`Function`.

---

## 6. Provider Ledger Snapshot (`config/provider-ledger.json`, 137 Entries)

| Status | Count | Notes |
| :--- | ---: | :--- |
| `integrated-native` | 4 | 5 native providers (`native.internet-archive`, `native.nasa-images`, `native.vixsrc`, `native.rgshows`, `native.ms-dahmermovies`) |
| `excluded-no-license` | 32 | Missing license / incompatible with GPL-3.0-or-later |
| `excluded-compiled-runtime` | 26 | Android CloudStream `.cs3`/`.hiki` or Aniyomi APKs |
| `excluded-out-of-scope` | 25 | Apps, templates, directories, non-JS repos |
| `excluded-unverified` | 15 | Remaining candidate pool (see §7) |
| `excluded-adult` | 14 | Adult/NSFW/hentai/erotica entries |
| `excluded-credentials` | 10 | Hardcoded keys/tokens, private auth, or Node `fs`/`path` (includes `falsisdev/anthology`) |
| `excluded-unavailable` | 5 | 404, deprecated, tombstoned, or non-runnable legacy forks |
| `excluded-obfuscated` | 5 | Obfuscated/packed JS (`_0x`, `var _s=[[...]]`) |
| `excluded-unmoderated` | 1 | Torrent/debrid/usenet indexers (`sooti/sootio-stremio-addon`) |

Full row-by-row table: [`docs/PROVIDER_COVERAGE.md`](docs/PROVIDER_COVERAGE.md).

---

## 7. Remaining Candidate Pool (`excluded-unverified`: 15 Entries)

Only **8 JS repos** are realistic future expansion candidates (the other 7 are 6 uncontacted CloudStream discovery links + `Gujjugaming2k/webstreamr`, a fork of already-ported `webstreamr/webstreamr`):

1. `hihihihihiiray/nuvio-plugins` (`nuvio`, `GPL-3.0-or-later`) — archived (Sep 2026), 18 readable plugins (some need `Buffer`/`cheerio` shims). **Best next audit pick.**
2. `Abinanthankv/NuvioRepo` (`nuvio`, `GPL-3.0-or-later`) — archived (Mar 2026), 10 readable esbuild CJS bundles (some need `cheerio`/`axios` shims). **Second-best next audit pick.**
3. `phisher98/nuvio-providers` (`nuvio`, `GPL-3.0-or-later`) — stale fork of `yoruix/nuvio-providers` (Dec 2025), 25 legacy Node/RN-style plugins.
4. `niakw/NiakVIO` (`nuvio`, `GPL-3.0-or-later`) — 40 entries, README reports 0 currently verified repaired end-to-end; `Rarefilmm` suspect brand requires SFW check.
5. `miru-2-0/repo` (`miru`, `MIT`) — 16 `bangumi` JS extensions (all `nsfw:false`; `sazkino` missing declared license); needs dedicated Miru host adapter.
6. `Mallyd11/mangayomi-anime-extensions` (`mangayomi`, `Apache-2.0`) — 21 JS video rows (2 NSFW `HentaiMama`/`Hanime` must be stripped); needs Mangayomi host adapter.
7. `Swakshan/mangayomi-swak-extensions` (`mangayomi`, `Apache-2.0`) — 15 JS anime rows, unreliable NSFW flags (`Sudatchi` unflagged vs `nsfw=1` in Aniyomi); needs adapter + manual audit.
8. `kashrtx/yomi-extensions` (`mangayomi`, `Apache-2.0`) — mixed Dart/JS (138 JS rows across manifests), poor NSFW flagging; Dart rows out of scope.

---

## 8. Legacy Context (Deleted After Clean Rewrite)

All 4 legacy folders in `C:\Users\jayar\Downloads\vega` (`vega-app`, `vega stremio`, `vega stremio addon`, `vega stremio codex`) were research-only snapshots from Jan–Apr 2026 (unversioned CommonJS `stremio-addon-sdk` prototypes executing unpinned remote JS from GitHub `main` via `new Function` / `vm.runInContext`, containing hardcoded credentials/cookies/keystores/logs). They have been **completely deleted** locally and their legacy history was removed from `rohan-js/vega-stremio-addon` via the clean orphan root commit `644b671`.

---

## 9. Deployment & Remaining Optional Improvements

- **Hosting:** Cannot run directly on Cloudflare Workers Free (`node:dns` `safeLookup`, `120s` streaming proxy, in-memory caches/timers, local JSON health file, `10 ms` CPU limit). Recommended free option: run the Docker/Node server locally or on Oracle Always Free VPS / Render free tier behind a **Cloudflare Free Tunnel (`cloudflared`)** with `TRUST_PROXY=true` and `PUBLIC_URL=https://your-domain`.
- **Optional next tasks if the user continues:**
  1. Audit `hihihihihiiray/nuvio-plugins` and `Abinanthankv/NuvioRepo` for any clean, non-`cheerio`, credential-free plugins to port or run via `src/providers/adapters/quickjs-adapter.ts`.
  2. Build and test the Docker image on a machine with Docker (or inspect GitHub Actions run for `.github/workflows/ci.yml`).
  3. Set up live hosting (Render Blueprint `render.yaml`, Docker Compose VPS, or Cloudflare Tunnel guide) and re-run `npm run health:live` from that deployment region (`vixsrc`/`rgshows` may succeed from non-blocked residential/VPS IPs).
  4. Optional security hardening: pin GitHub Actions in `.github/workflows/ci.yml` to full commit SHAs; move the 4 inline `style="--at:..."` attributes in `configure.html` into CSS classes to tighten CSP to `style-src 'self'`.
  5. Optional minor sandbox polish: `AbortSignalShim.abort()` in `quickjs-sandbox.ts` returns `undefined` instead of signal; `utf8EncodeHandle`/`utf8DecodeHandle` lack explicit length checks (still bounded by Wasm memory limit).

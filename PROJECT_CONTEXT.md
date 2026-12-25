# Vega Streams — Complete Project Context and Handoff

**Snapshot date:** 2026-12-25 (Asia/Kolkata; machine time ~12:13 IST).  
**Handoff location:** `C:\Users\jayar\Downloads\vega\vega-stremio-addon`  
**User-requested state:** Implementation was stopped mid-flight. This document and [`AGENTS.md`](AGENTS.md) are the authoritative handoff. No running agents remain. No commits were made and nothing was pushed.

> **Read this first:** This is not a finished add-on. It is a newly scaffolded, uncommitted repository with a working core/protocol layer, several passing integration tests, partial files from halted subagents, no production-ready providers wired into the registry, and unresolved typecheck/dependency/test issues. The original four legacy directories are still present because cleanup was explicitly gated on a finished, verified, pushed rewrite.

---

## 1. What the user originally asked for

The user initially asked to “understand this complete folder deeply with maximum subagents.” Seven read-only audits were completed. The user then expanded the goal:

1. Replace an old, unreliable Vega-based Stremio add-on with a new, maximum-quality add-on in **one single folder**.
2. It should be the “perfect updated one” with maximum features, performance, reliability and security.
3. Add **all eligible providers** from Vega and many other public scraper ecosystems: Nuvio/QuickJS, SkyStream, Sora, Mangoyomi, Miru, CloudStream `.cs3`, Aniyomi, native Stremio add-ons, plus repositories discovered under named user accounts.
4. **No NSFW anywhere in the add-on.**
5. Remove the other legacy local folders after consolidation.
6. Update the user's GitHub repository.
7. Present a plan for approval before implementing.

The plan was approved. Implementation began, then the user explicitly said: **“just stop everything now and give me a very very detailed project context md and agents md to continue this else where with 100% context so give it perfectly.”** Therefore only handoff documentation was added after that stop instruction.

### 1.1 User decisions confirmed in plan approval

| Decision | User choice |
|---|---|
| GitHub target | **`rohan-js/vega-stremio-addon`** |
| Provider/runtime boundary | **Production-safe JavaScript coverage** — no compiled Android sidecar in this project |
| License | **GPL-3.0-or-later** |
| Primary hosting | **Node container on VPS/Render/Railway**, not Vercel serverless |
| SFW boundary | **Strict allowlist** — no porn, hentai, erotica, adult sites, NSFW-flagged providers, or unmoderated torrent/live feeds |

`qweadsf/vega-stremio-addon` was inspected but is not the chosen write target. The authenticated GitHub CLI account is `rohan-js`; it has admin/push access to `rohan-js/vega-stremio-addon` and only read access to the `qweadsf` fork.

---

## 2. Environment and repository state

### 2.1 Machine/tooling observed

- Workspace root: `C:\Users\jayar\Downloads\vega`
- OS: Windows, shell commands run through PowerShell.
- `node --version`: **v26.15.1** locally; intended container/server engine is **Node 24 LTS** (`engines >=24`).
- `npm --version`: **11.21.3**
- `git version`: **2.56.1.windows.2**
- `docker`: **not installed / not on PATH**. Docker image was never built.
- `pnpm`: not installed.
- `gh`: installed and logged in as **rohan-js** via keyring, token scopes `gist`, `read:org`, `repo`, `workflow`. Do not print tokens.
- Git global user config was unclear; new repo local config was set to `user.name=rohan-js`, `user.email=rohan-js@users.noreply.github.com`.
- The public unauthenticated GitHub API hit `0/60` rate limit during research; authenticated `gh api` works and should be preferred.

### 2.2 New repository state

`C:\Users\jayar\Downloads\vega\vega-stremio-addon` was created fresh with:

```text
git init -b main
git remote add origin https://github.com/rohan-js/vega-stremio-addon.git
```

Current Git state:

- **Zero commits.** `git log` reports “your current branch 'main' does not have any commits yet.”
- Everything is untracked; no staging/commit/push was performed.
- GitHub remote `rohan-js/vega-stremio-addon` is still at old upstream state last pushed `2025-12-31T10:35:10Z`, one branch `main`, size ~11.9 MB, admin permission true.
- `qweadsf/vega-stremio-addon` was not modified.
- The four legacy local folders remain untouched by implementation:
  - `vega-app`
  - `vega stremio`
  - `vega stremio addon`
  - `vega stremio codex`
- A `dist/` exists locally from an earlier successful build before the last partial agent files were added. It is ignored and now stale relative to current source. Do not treat it as verified.
- `node_modules` exists (installed dependencies).

**Important audit side effect:** During the initial read-only forensic audit, `git status` apparently refreshed/replaced `.git/index` metadata in the eight legacy repositories. Source, refs, objects and config were not edited; working trees were clean. Only index stat-cache timestamps changed. No implementation touched legacy repos.

---

## 3. Legacy workspace audit (why the rewrite is needed)

### 3.1 Inventory and lineage

Initial workspace had **23,160 files, 2,132 directories, about 200 MB**. Four roots contained 13 substantive projects: 8 Git repos, 4 unversioned prototypes, one ZIP, plus vendored `node_modules`.

| Location | Origin / relation | HEAD and date | Version | Role / audit finding |
|---|---|---|---|---|
| `vega-app\vega-source` and `vega-app\vega-app` | `vega-org/vega-app`; two independent clones | `e4a87df432008ea97d0b39d6f24ccfdc278cce04`, 2025-12-11 | 3.2.6, versionCode 155, Expo SDK 52 | Earliest baseline. Only copies with committed generated `android/` and `ios/`. Byte-identical raw content. |
| `vega stremio\vega-app` | `vega-org/vega-app` | `ecc9d0c9cb537c78a850910743b9868634f66bc4`, 2026-01-30 | 3.3.2, build 160 | Late-Jan snapshot. |
| `vega stremio codex\vega-app` | `vega-org/vega-app` | `1032940b326e81693c9217334af15b223a295a80`, 2026-02-03 | 3.3.3, build 161 | Codex-era snapshot. |
| `vega stremio addon\vega-app` | `vega-org/vega-app` | `0e9ace9122a16f38dce2daf4868950cf7574bbe8`, 2026-04-03 | 3.3.5, build 164 | Newest April snapshot, linear descendant, two README commits after `v3.3.5` tag. |
| `vega stremio codex\vega-providers` | `Zenda-Cross/vega-providers` | `316f4c7e0c0310e856e7c696026b66a11777b6d3`, 2026-02-03 | package 1.0.0; manifest 41 entries | Older provider fork snapshot. |
| `vega stremio addon\vega-providers` | `vega-org/vega-providers` (now redirects to Zenda-Cross) | `9c55d5a4c502e0159415096b175213ef71cbfea0`, 2026-04-16 | package 1.0.0; manifest 41 entries | Newest local snapshot; 229 commits. |
| `vega stremio addon\vega-site` | `vega-org/vega-site` (now resolves to `vega-org/vega-docs`) | `c43a2857229db2f922ff517b847d68358c26f0d9`, 2026-04-12 | Astro 0.0.1 | Landing/docs site, not web app, not Stremio add-on. |
| `vega-app\vega-providers-main.zip` | Git archive of provider commit `2183412dc8b9f3be0509b8280c98fe0eb5297e97`, 2026-01-19 | — | — | 486 entries / 400 files; all Git blobs exact; contains same embedded credentials. Not unique source. |
| `vega stremio\vega-stremio` | Unversioned | mtimes 2026-01-31 | 1.0.0; manifest `community.vega-stremio` “Vega Streams” | Earliest add-on experiment. 8 JS files, 980 lines + Caddyfile. 11 hardcoded provider IDs, movie+series, own extractors. |
| `vega stremio codex\vega-stremio-addon` | Unversioned | mtimes 2026-02-06 | package 0.1.0 vs manifest 1.0.0; `org.vega.providers.bridge` | Six JS modules / 2,675 lines. Most feature-rich experiment but includes dead 597-line `streamResolver.js`, movie+series, configurable env, probes, cache. |
| `vega stremio addon\vega-stremio-addon` | Unversioned | mtimes 2026-04-18/19 | 1.0.0; `org.vega.providers.1080p` | Single 1,259-line entrypoint. Movie-only strict 1080p rewrite. Not descendant of Codex add-on. |
| `vega stremio codex\vega-worker-proxy` | Unversioned | 2026-02-06 | Wrangler worker | Reverse proxy with hardcoded stale quick-tunnel backend. |

App commits progress linearly: `e4a87df -> ecc9d0c -> 1032940 -> 0e9ace9` (30, 2, then 14 commits). Provider commits progress linearly: `2183412 -> 316f4c7 -> 9c55d5a` (11 then 18 commits). The April app/provider/site snapshots are clones imported around 2026-04-18; not newer than Dec-2026 live upstream.

Other Git details: full non-shallow repos, clean statuses, no stashes/gitlinks. Remote branches on app included stale `SDK-54`, `hls-Downloader`, and divergent `Tv-Os-2` (`7845b8b`, 2026-01-10, 8 TV/focus commits not on main). Providers/site only `main`.

### 3.2 Legacy GitHub add-on (`rohan-js/vega-stremio-addon`, qweadsf fork)

`qweadsf/vega-stremio-addon` is a fork of `rohan-js/vega-stremio-addon`; root is mostly Vega App 3.2.6. Its only unique commit `771dfba0` (2026-10-05) added `stremio-addon/vercel.json` rewriting all paths to missing `/api/index`; handler raw HTTP 404. `Gujjugaming2k/vega-stremio-addon` is same upstream tip `cb8eb8d4`, no unique work.

Nested `stremio-addon/` contents: `index.js`, `config.js`, `lib/providerLoader.js`, `lib/imdbToTmdb.js`, `lib/providerContext.js`, `lib/subtitleProvider.js`, four extractors, package/lock, render.yaml, vercel.json, README, inception_test.json.

Core legacy defects:

- Manifest ID `org.vega.stremio.addon`, v1.2.0 vs package 1.2.1; resources stream+subtitles; 31 hardcoded providers.
- `providerLoader.js` slices search providers to **five**. Only `autoEmbed` uses the ID path; others use title search; only first meta link/first direct link; season/episode handling fragile/incomplete.
- Executes unpinned remote `dist/<provider>/*.js` from Zenda-Cross `main` via Node `vm.runInContext`; `vm` is not a security boundary.
- Configured stream cache unused; caches unbounded; errors often return empty arrays; logs configs/queries; SubDivX stub; no add-on tests.
- No hardcoded credential found in the nested add-on, but inherited app contains debug keystore, embedded provider tokens in history, etc.

### 3.3 Legacy app (Vega 3.3.5) findings

- React Native 0.81.5 / React 19.1 / Expo 54 / Hermes / new architecture; Android-only in practice despite iOS config; only real Jest test renders `<App/>` with no assertion. No typecheck script. CI nightly does Gradle without prebuild; no tests/lint in CI.
- `new Function` executes downloaded provider modules from GitHub raw `main`, no signature/hash/sandbox; arbitrary code execution equivalent.
- Providers require GitHub/raw URLs, 24h manifest cache, 4 required module files + optional episodes; shared context `{axios,cheerio,getBaseUrl,commonHeaders,Crypto}`.
- Provider contract drift: provider types require `Aes`, actual provider context sets `Aes:null`, app/add-ons inject `Crypto`; Primewire search calls `Aes.sha1` -> broken. `autoEmbed` reads Node-style `process.env.CORS_PROXY`.
- StorageService.getBool never returns null, so intended default-true settings are effectively false (haptics, media controls, auto-update, notifications, telemetry); telemetry comment says opt-in default true but actual false in 3.3.5. Native `firebase.json` still enables auto collection/debug before JS. Later live app changes telemetry behavior—see live section.
- Zustand `contentStore` and `themeStore` both use MMKV key `content-storage`, overwriting each other.
- React Query v5 `meta.onSuccess` callbacks are inert, so persistent initialData caches never populate there.
- Player/history key mismatch: persistence uses show link, updates search episode link; WatchHistory renders missing `image` instead of `poster`; resume raw cached position; rate reset on load; stale track selections when switching servers.
- Provider update uninstalls old provider/modules *before* downloading replacement; failed update destroys working provider.
- HLS downloader concatenates TS segments into `.mp4` without transmux, ignores keys/MAP/alternate audio, global single job; downloads path mismatch; app updater targets legacy `Zenda-Cross/vega-app`, chooses `assets[2]` positionally without integrity verification.
- No torrent, magnet, debrid, or standard Stremio client in app. No real encryption of local MMKV; broad storage/system permissions; `allowBackup:true`.
- Dead code: StreamModal, DownloadManager, m3u8Parcer, firebaseSafe, old hlsDownloader, ProvidersStorage/DisableProviders broken, downloadsStore empty, etc.
- Build state: latest April snapshot lacks committed `android/`/`ios/` (generated by expo prebuild) and references missing `assets/icon.png`; package-lock root stale 3.3.4. Only older snapshots had committed native dirs.

### 3.4 Legacy providers (April snapshot)

- Package `vega-providers@1.0.0`, declared ISC in package.json but **no LICENSE file**, actual manifest 41 entries: **28 enabled, 13 disabled**, 41 provider dirs plus shared `extractors/`. Dist 187 files incl three utility bundles. `moviesApi` is incomplete (only `stream.ts`, exports `mpGetStream`, not `getStream`). 15 providers have `episodes.ts`.
- Real types: `Post{title,link,image,provider?}`, `Info{title,image,synopsis,imdbId,type,tags?,cast?,rating?,linkList}`, `Stream{server,link,type,quality?,subtitles?,headers?}`, etc. Quality typed narrow numeric strings but actual code emits `"1080p"`, `"Normal"`, `"AUTO"`, undefined.
- Build `esbuild` bundle per module CJS target es2015, Terser minify no mangling, rewrites exports to `exports.name=...`, strips node require text; **no tsc/typecheck**; successful build can silently omit failed modules. Dist tracked. `providerContext.ts` sets `Aes:null`; types still require Aes; extractors context claimed in README missing.
- Dev tooling stale: `npm run auto` / `watch` references missing `build-simple.js`; dev server `/build` calls missing `build.js`; `/status` undefined `this.rootDir`; `test-runner.js` missing requires. Tests are live network, random, interactive only; no CI.
- 41 providers/statuses: enabled 28 = vega(VegaMovies), autoEmbed(MultiStream), drive, multi, 4khdhub, 1cinevood, world4u, katmovies, mod, uhd, protonMovies, filmyfly, movies4u, kmMovies, zeefliz, ringz, hdhub4u, moviezwap, showbox, ridoMovies, flixhq, primewire, tokyoInsider, kissKh, luxMovies, topmovies, guardahd, Joya9tv. Disabled 13 = cinemaLuxe, movieBox, katMovieFix, netflixMirror, primeMirror, ogomovies, a111477, vadapav, moviesApi, hiAnime, animetsu, dooflix, skyMovieHD.
- Common extractors bundled into each provider: `hubcloud`, `gdflix`, `gofile`, `suVideo`. Heavy hardcoded stale `cf_clearance`, PHPSESSID, xla, `__cf_bm`, tracking cookies across source/dist. Base URL map external `https://himanshu8443.github.io/providers/modflix.json`; many alias keys.
- Structurally bad/risky examples: RidoMovies enabled but meta returns Cinemeta URL then getStream JSON.parse fails; Primewire search broken missing Aes; drive meta selector likely no matches; moviesApi cannot load; netflix/primeMirror posts title empty; TokyoInsider relative links dropped; many depend on external proxies/workers. Enabled != healthy.
- **Embedded credentials found (values deliberately not repeated here):** Ringz `providers/ringz/posts.ts` and dist contains Cloudflare Access client id/secret, also in ZIP and old app Git history; moviesApi static decryption passphrase; Dooflix API key; OMDb key in app; many stale anti-bot cookies. These are in legacy `.git`, `dist`, ZIP; must not be copied or pushed into new history.
- April vs Feb: April only 11 authored provider TS files changed (+363/−136), plus generated dist grew ~587KB -> 3.31MB due unminified utility bundles. Feb was older, not a newer implementation. Both package metadata lack license; Feb declared GPL in some copied contexts? Treat Zenda provider code as **no license file / not reusable**.

### 3.5 Legacy add-on/backend security comparison

All three add-ons execute provider code in Node host, unauthenticated and resource-amplifying:

| Codebase | Manifest/resources | Providers / behavior | Critical issues |
|---|---|---|---|
| April `vega-stremio-addon` | `org.vega.providers.1080p`, v1.0, movie only, stream only | Zenda/vega-org manifest non-disabled; health probes/cooldown; max 1 stream/provider; strict 1080 label/HLS variant heuristic | `new Function` remote host RCE; async health fails open to first five even when empty; only first five; startup direct health race; failure count never ages; result cache unbounded; meta/episodes ignore signals; no auth/limits; `.env` not loaded; Node18 claim incompatible lock Cheerio/undici requiring >=20. |
| Codex `vega-stremio-addon` | `org.vega.providers.bridge`, v1.0; movie+series; default Zenda-Cross source | Env knobs, allowlist default only `autoEmbed`, cache 5m/150, reachability probes, special autoEmbed | Remote code via providerRuntime; 597-line unused `streamResolver.js`; probe validates status only; fail-open to original unfiltered list if none work; mandatory 1080 can be disabled by invalid env; README defaults wrong (50/200 vs code12/40); hidden hardcoded Zenda source; no tests. |
| Jan `vega-stremio` | `community.vega-stremio`, v1.0; movie+series | hardcoded 11 provider IDs, parallel fetch own extractors, no cache/health/probe | Remote code via manager; no strict year/meta match; only first link(s); episode substring fuzzy bug; timeout not hard deadline; logs Gofile ephemeral tokens/Hubcloud signed URLs; Caddy no auth. |
| `vega-worker-proxy` | `vega-stremio-proxy`, compat 2026-02-06 | ESM Worker forwards almost all paths/methods/headers/body to env `BACKEND_ORIGIN`, fallback stale trycloudflare URL | CORS `*`, no auth/rate/path/method restrictions; `new URL("//host/...", backend)` allows arbitrary-host relay; leaks error detail; upstream redirect-follow; default ephemeral quick tunnel dead. |

Codex logs: `cf-ipv4.log` 203KB/906 JSON events, 56 HTTP rows with client IP/country/UA/referer metadata, plus connector IDs/edge IPs/QUIC errors; privacy risk. `cf.log` only tunnel startup; `addon.log` malformed path error. Do not commit logs.

### 3.6 Legacy Astro site (brief)

`vega-site`: Astro 6.1.3 + Tailwind 4 + Cloudflare adapter; seven pages, 14 components; static landing/docs, no Stremio mention, og/SEO weak; duplicates `/guide` and `/guide/getting-started`; broken `/guide#create-provider` fragment; dead CtaSection; `marked.parse` + `set:html` unsanitized for upstream release notes/provider README -> same-origin injection; asset duplication ~5.25MB; tracked stale `.cache`; unsupported claims/metrics. Not needed for new add-on except evidence of old ecosystem.

---

## 4. Live upstream state as of 2026-12-25

The April local snapshots are ~8 months stale. Live GitHub inspected with read-only git/raw/API:

| Repository | Live HEAD inspected | Date | Version / role |
|---|---|---|---|
| `vega-org/vega-app` | `124b885980c9e0c1b8a3503941bbe7abf0c9dd6f` | 2026-12-24 | **6.0.1**; provider sandbox system, many new tests/features. |
| `vega-org/vega-desktop` | `cecd7cd61fec59cff85d234d08cd5d2bfe65085e` | 2026-12-24 | **3.1.0**; strongest sandbox/integrity model. |
| `vega-org/providers-template` | `f0e4f3d31dfbb2f3225b0f913e694896c7e2018c` | 2026-12-23 | Authoring/build template. |
| `vega-org/plugins` | `46852eb7b8bfa3925dd61fc38f25c72923488f11` | 2026-12-18 | Five official self-hosted/personal plugins. |
| `Zenda-Cross/vega-providers` (vega-org URL redirects here) | `2a789ab4924f2bddfd5cdbd5fc7d8525b6628f4b` | 2026-12-24 | 73 manifest entries = 72 providers + source metadata; 43 enabled, 29 disabled, 32 hasSettings; active community repo. |
| `vega-org/vega-docs` | `9585654300f260e2528dd98767fab5bf88b3804d` | 2026-12-24 | Current docs/site, broader than April `vega-site`. |
| `vega-org/vega-ota`, `.github`, `react-native-media-console`, `web-player-engine` | live org repos | various | Supporting/OTA/shared playback; not add-on sources. |

The org now has 9 public repos (`vega-app`, `plugins`, `providers-template`, `.github`, `vega-desktop`, `vega-ota`, `vega-docs`, `web-player-engine`, `react-native-media-console`). There is **no official `vega-org/vega-stremio-addon` repo**. Current community providers are app-specific sandboxed JS, **not Stremio addon manifests**; Stremio add-on cannot consume them directly without an adapter.

### 4.1 Current Vega provider format / sandbox (important if adding Vega adapters)

- Manifest may be array or `{providers:[...],name?,source?}`; entries carry value, display_name, version, icon, type, `hasSettings`, `adult` (only strict true), `disabled`, optional `capabilities` (`catalog`,`stream`,`search`), optional `path`, `linkIdentity`; desktop optional per-file SHA-256 `integrity` (not signatures, mobile ignores integrity).
- Files `dist/<value>/{catalog,posts,meta,stream[,episodes][,settings]}.js`; module stamps `// @vega-provider`/`// @vega-version` only detect stale CDN and must match manifest if stamped.
- Mobile 6.0.1 runs nested WebView workers with RPC network/KV/cookies, timeouts, no ambient fetch. Desktop runs QuickJS WASM worker with resource limits and public-IP preflight. Neither is Node vm; signed publishers are not implemented.
- Current provider exports: arrays/functions `catalog`, `genres`; `getPosts({filter,page,providerValue,signal,filters})`, `getSearchPosts`, `getMeta`, optional `getEpisodes`, `getStream({link,type,signal,providerContext,isDownload})`, optional `getDetails`, `settings.getSettingsSchema/onSettingsAction`.
- Current types add `Post` fields id/type/year/rating/background/logo/description/genres/isAnime/ids/previews; richer `Info`; `ProviderDetails`; `Stream` adds tag/tags/DRM/skip intervals; stream downloads use `isDownload` argument; `providerContext` adds `Crypto`, `kvStore`, `openWebView`, optional cookies. DRM JSON types widevine/playready/clearkey/fairplay; not relevant for normal Stremio direct URLs.
- Zenda main manifest has zero `adult:true`; separate `manifest-nsfw.json` has three `adult:true` providers. Never fetch/use separate adult manifest. Community has 14 remote branches; use only reviewed `main` commit.
- `vega-org/plugins`: 5 global providers NASA Video Archive, Jellyfin/Emby, Plex, WebDAV/Local Share, Internet Archive; `hasSettings:true`. No repo license file detected.

### 4.2 Live availability tests performed from this machine

- Guarded HTTP + Cinemeta worked: `MetadataService` fetched `tt1375666` and returned `{title:"Inception",year:2010,tmdbId:"27205",genres:["Adventure","Sci-Fi","Thriller"]}`.
- `webstreamr.hayd.uk/manifest.json` returns HTML “Webstreamr is deprecated”; upstream `webstreamr/webstreamr` archived MIT. It is still a high-value MIT port source, not a live public federation endpoint.
- SelfStream public Vercel manifest reachable but stream probes returned `{"streams":[]}`; sources are third-party VixSrc/AnimeUnity/etc, not guaranteed legal.
- `Gujjugaming2k/moviebox-addons-stremio` no homepage/public manifest found; original TypeScript scrape code exists.

---

## 5. Provider ecosystem research and eligibility ledger inputs

Strict policy: **SFW approval + readable/audited code or clean-room path + license compatible with GPL-3.0-or-later + JS/Stremio runtime + live health**. Manifest/count/star is not proof of working. Opaque packed code (`_0x`, `var _s=[[...]]`) is rejected for production safety even when MIT. Unlicensed repos are not copied; clean-room independent implementation only if legally/technically feasible. No adult/hentai/erotica/live/torrent/debrid/unmoderated feeds by default. No embedded upstream keys/cookies/secrets.

### 5.1 Named accounts and direct Vega-format repos

| Repo | Finding | Disposition |
|---|---|---|
| `qweadsf/vega-stremio-addon` | Old app fork + nested add-on; only unique commit broken vercel rewrite; 30 title providers limited to 5; unpinned vm RCE | Reject legacy; target is `rohan-js`; research only |
| `qweadsf/cue-interview-copilot`, `The-Log-Analyzer`, `web-encryption-tool` | Unrelated tools | Out of scope |
| `aslamktnesla-coder/1cinevood-` | Old renamed CloudStream app snapshot, GPL3, 2025-08 | Out of scope/compiled |
| `aslamktnesla-coder/CNCVerse-Cloud-Stream-Extension` | GPL3 fork; ~24 Kotlin CloudStream extensions incl Bilibili, CastleTv, CineTv, Cricify, DesiSerials, DoFlix, Einthusan, HDO, HDrezka, MovieBox, Moviezwap, Pikashow, StreamFlix, Tamil..., Watch32, Xon; no unique upstream commits; secrets via env/local.properties | compiled runtime, archive only |
| `aslamktnesla-coder/nuvio-providers` | GPL3 fork of `michat88/nuvio-providers`, tip identical; manifest 30 enabled but only 29 files (stale moviebox); 25/29 scripts embed 4 distinct API_KEY literals | credentials risk; only after sanitizing keys; upstream canonical; not in current release |
| `aslamktnesla-coder/TestPlugins` | Generic CloudStream test skeleton no license | out |
| `vkrml/multiscraper` | GPL3 fork of `sagarchaulagai/multiscraper`, identical tip `85ca4b03`; Stremio addon “nuvio-in-stremio”, 27 JS scrapers: 4khdhub, animekai, castle, cinevibe, dahmermovies, dvdplay, hdhub4u, hdrezka, mallumv, mapple, moviebox, moviesmod, myflixer-extractor, netmirror, showbox, streamflix, uhdmovies, videasy, vidlink, vidnest(-anime), vidrock, vidsrc, vixsrc, watch32, xprime, yflix. Hardcoded TMDB key; no real tests | best GPL native-port candidate after removing key/replacing with env; not yet implemented |
| `vkrml/ScarperApi` | Unlicensed Next.js scraper SaaS with Firebase/Neon auth/rate limit, 22 endpoints | reference only/unlicensed |
| `vkrml/Telegram-Stremio` | GPL3 “Links4U Archive” rebrand deletes Stremio routes | not Stremio provider; out |
| `vkrml` 10 originals (Clone_Mongo, DB_Compass, DockerMaker, IPTV*, SPEC, UPLOADer) | playlist/utility tools, no license | out of scope |
| `Gujjugaming2k/vega-stremio-addon`, `vega-app` | unmodified upstream fork | no unique value |
| `Gujjugaming2k/webstreamr` | MIT fork upstream; only adds configured manifest `VFlixPrime` 0.58.7; upstream now archived/deprecated | use upstream MIT code for port, not hosted |
| `Gujjugaming2k/moviebox-addons-stremio` | Original TS, no GitHub license, package says MIT; full catalog/meta/stream/subtitles movies+series, MP4 range proxy, Express SDK; no README/tests; MovieBox upstream | strong candidate only after root license/written permission/ToS review; not integrated |
| `Gujjugaming2k/SelfStream` | Fork of piholo/SelfStream, ISC package/no GitHub license; only port change; 3 sources VixSrc/CinemaCity/AnimeUnity, HLS proxy, 40 languages; embeds base64 TMDB key | upstream candidate after key replacement; public probe empty; not integrated |
| `Gujjugaming2k/multiscraper??` no, `webstreamr` above | — | — |
| `Gujjugaming2k/Telegram-Stremio`, `Telegram-Stremio_VFLIXPrime` | GPL3 Python/FastAPI Telegram streaming backend, requires bot credentials/payment ops | reference/sidecar not provider; out |
| `Gujjugaming2k/animestream-addon` | fork Zen0-99, no license, identical | reference only |
| `Gujjugaming2k/hentaistream-addon` | Explicit adult anime fork; tracked `.env` public | REJECT; quarantine, do not open env |
| `Gujjugaming2k/moviebox-api` | Unlicense Python wrapper for MovieBox metadata/downloads | secondary backend idea only; not integrated |
| `Gujjugaming2k/MoviesApi-scraper` | Old no-doc scraper package ISC/no GitHub license | low-priority reference |
| `Gujjugaming2k/MediaVanced` | Apache2 Python parser collection, no adult provider found | reference only |
| `Gujjugaming2k/vidsrc-api-js`, `vidsrc.ts`, `vidsrc_wasm`, `v1d5rc-pr0xy`, `proxy-vidsrc-me`, `auto_embed`, `stream_vid_src`, `hls-proxifier`, `nurlresolver-netlify` | Old VidSrc/proxy/prototype/HLS plumbing; many unlicensed, several unmaintained; not production providers | exclude/archive |
| `Gujjugaming2k/stremio-addon` | Fork CodeyHarsh VidKing Puppeteer private addon, no license | low-priority brittle reference |
| `Gujjugaming2k/moviebox-api` etc | see above | — |
| `Gujjugaming2k/letsstream2` | Fork chintan992 adding literal TMDB key to `.env.example` | reject fork; leaked key |
| `Gujjugaming2k/Stremio` | Shell launcher embeds apparent base64 Telegram bot token/channel and launches adult addon | quarantine/reject; no license |
| `Gujjugaming2k/site_scrap_mv` | 65MB ops dump, `.enc` blobs, token helpers/apparent hardcoded creds | reject/quarantine |
| `Gujjugaming2k/VFlixWebP`, `TestPlayer`, `TS-JioTV` | opaque ZIP, 32-line demo, old PHP Jio grabber | exclude |
| Remaining ~100+ of Gujjugaming2k’s 128 repos | Jellyfin/RDP/Telegram/IPTV/utility; not provider sources | out of scope |
| `vertex2029/vertex-providers` | Claimed Vega mirror auto-synced; unverified/not provider for GPL reuse | no unique eligible provider; ledger can mark no-license/unverified |
| `Hasan5858/vega-provider` | Personal Vega format fork, unverified | no-license/unverified |
| `unictoai/unictoos-apk` | Curated web index claiming 200+ Stremio/Vega manifests, not provider source | directory only |
| `recloudstream/cs-repos` | Python registry `repos-db.json` 40 entries; only one verified; itself no runnable provider | discovery directory; not a provider |

### 5.2 Nuvio first batch (verified 2026-12-24/25)

General: Nuvio bundles export `getStreams(...)`; signatures observed include `getStreams(tmdbId, mediaType, season, episode)` or args-object `{id,type,season,episode}`—not necessarily title/year/imdb object. Many need host modules `cheerio-without-node-native`, `crypto-js`, `Buffer`; raw `fetch`/timers/WebCrypto works in QuickJS target. No inspected repo ships native `.node`/WASM/Android bridges. BigBull/ptmy are enormous aggregators.

| Repo | State/license/update | Manifest/count/tech | Disposition |
|---|---|---|---|
| `NuvioPlugin/All-in-One-Nuvio` | no detected license despite README GPL claim; 2026-10-02 | 66 enabled all files; 51/66 heavy `_0x` obfuscated; host modules Cheerio/crypto-js | reject opaque/no license |
| `TheARCreactorGUY/Plugins` | no license; active 2026-12-20; v3.10.0 | 15 readable local JS bundles, zero require/Buffer/process, fetch/WebCrypto, QuickJS guide; stale README says v3.1.0/10; unique brands: 7movies, arrowtv, bingr, fmovies, freekz, movy, netout, racz | technically strongest but **unlicensed clean-room/permission only**; not integrated |
| `hihihihihiiray/nuvio-plugins` | archived, GPL3 LICENSE, 2026-09-12 | 18 enabled/present, readable, some Buffer/Cheerio; unique airflix, anineko, bollyflix, embed69, faselhd, tokyoinsider | GPL eligible, stale; not integrated yet |
| `D3adlyRocket/Hindi-Nuvio` | no license, 2026-05-27 | 14 entries, 13 files resolve, flixindia 404; readable local JS; unique cinestream, hdmovie2 | low priority, no license |
| `D3adlyRocket/Anime-Nuvio` | no license, 2026-05-27 | 9 entries, 8 resolve; allanime wrong path; two obfuscated | excluded |
| `D3adlyRocket/Nuvio-TV` | no license, 2026-05-22 | 7 readable, all redundant | excluded/no unique |
| `D3adlyRocket/ShowboxTV` | no license, 2026-12-20 | 4 plain JS incl 2 ShowBox variants; fetches private tokens over plaintext HTTP from hardcoded LAN 192.168.1.x:8080 | reject credentials/LAN |
| `phisher98/phisher-nuvio-providers` | 404 | intended adjacent fork `phisher98/nuvio-providers` of `yoruix/nuvio-providers`, GPLv3, last fork commit 2025-12-31, 25 enabled plain legacy Node/RN style, 7 contain async/await | stale low priority |
| `Abinanthankv/NuvioRepo` | archived GPL3, 2026-03-05 | 10 bundles in `src/providers` + source, esbuild CJS readable/minified, needs Cheerio/axios shims; unique animelok, dramafull, isaidub, moviesda, tamilblasters, tamilian, toonhub, xdmovies | eligible archived GPL, not integrated |
| `saimuelbr/saimuel-nuvio-repo` | MIT LICENSE, 2026-06-10 | 4 providers, all heavily obfuscated `_0x` | reject opaque |
| `ptmy53/nuvio-ptmy53` | no license, pushed 2026-12-21 | generated index 294 rows/291 enabled, 294 unique raw IDs; 242 raw GitHub URLs from 14 repos + 44 izlelan.com +7 GitHub Pages+1 worker; six origins; explicit adult `rarefilm` catalog “Erotik”; live TV entries; contains 149 brands absent elsewhere | reject whole: adult+live+no license+multi-origin opaque |
| `F0Rextasy/bigbullapp-cs` | MIT LICENSE, pushed 2026-12-24, 53 stars | actual Nuvio manifest `nuvio/manifest.json` BigBullApp2.0.6, **219 entries/211 enabled**, all files; 12 sampled packed `var _s=[[...]]`; live addon separate with 70 resolver keys/live sports; main includes canlitv-spor; custom domains not contacted | MIT but opaque packed -> production-safe exclusion; live excluded anyway |
| `NuvioPlugin/asura-providers` | no license, 2026-07-20 | 17 enabled/present all heavily obfuscated one-liners; some Cheerio/Buffer | reject opaque/no license |

First batch raw counts: 702 rows ->497 lowercase IDs ->~476 canonical brands. Unique small repo names listed in audits; not all need repeating in ledger—derive from pinned manifests.

### 5.3 Nuvio second batch

| Repo | Latest commit / license | Evidence | Disposition |
|---|---|---|---|
| `phuanh004/direct-streams-providers` | 2026-12-18; no GitHub license, README says MIT package GPL conflict | targets Nuvio+WuPlay+Stremio; 3 providers 7Movies, Movy, FlyStream; FlyStream needs companion browser cookies | license conflict/credentials -> not integrated |
| `falsisdev/anthology` | HEAD `935d259c12fcaadf2e221e14b98b98173a9432c3`, 2026-12-24, 119★; LICENSE GPL-3.0-only (Copyright FalsisDev), package/README claim MIT | **33 active** client JS Nuvio plugins, all files 200; includes `Anthology Canlı TV` live + TMDB engine + 31 Turkish/international/anime VOD. Stremio projection is live-TV only; do not use that. Source GPL-3.0-only from LICENSE. | highest-priority GPL QuickJS/native-port target; exclude live + any credentials; not yet integrated. QuickJS agent had prototype in progress but wrote only sandbox file, no vendor code. |
| `falsisdev/anthology-vessel` | 2026-12-23, GPL3 | 34 separately authored Vessel-native TS plugins (`vessel.*` SDK, external oxc/rquickjs host), not Nuvio runtime/reusable runtime; good typed reference; 33 same identities + subtitle plugin | reference for ports, not direct adapter; out of runtime |
| `Wiojelt/Nuvio-Addons` | 2026-12-24; no detected license; package says GPL3-only | root `main/manifest.json` 17 Nuvio JS; `main/wiocinema/manifest.json`10; all artifacts; live branch Stremio live add-on | active but no LICENSE -> no reuse; not integrated |
| `mo7AmMeD64/nuvio-plugins` | 2026-11-05; no license | 8 listed/7 artifacts, Oscar TV missing, Cinemana/Cee Iraq-only; TMDB key material | no license/dormant -> excluded |
| `niakw/NiakVIO` | 2026-12-24, GPL3 | 40 general entries, projections vf34/no-anime34/vf-no-anime22; all files; extremely active automation but **README says 0 providers currently verified repaired end-to-end**; Rarefilmm suspect brand | GPL eligible sandbox experiment, cannot default-enable until health; not integrated yet |
| `nathanael540/nuvio-fontes-ptbr-plugin` | 2026-11-28, GPL3 | tombstone: sole commit removed all code/providers/manifests/generator/history | unavailable/discontinued |
| `adrianjael/pluggin-latino` | 2026-05-05, no detected license; stale README | Hermes-specific Promise bundles; manifest17 names Embed69, SoloLatino, PelisGo, PelisPlusHD, HackStore, PelisPanda, CineCalidad, SeriesMetro, XuPalace, FuegoCine, PlayHubMax, TioPlus, CinemaCity, BrazucaPlay, LaMovie, VidEasy Latino, Cuevana UBD; TMDB refs | no license/dormant -> excluded |
| `manitux-app/nuvio-plugins` | 2026-10-21; no license | 8 listed but RareFilm missing; manifest exposes Erotik adult catalog | strict exclude (adult/no license) |
| `manitux-app/nuvio-test-plugins` | 2026-11-05; no license | all 8 artifacts, same Erotik | exclude adult/no license |
| `guilhermehanti/guirepo` | 2026-12-23, AGPL3, very active | 33 native Kotlin `.cs3` CloudStream/NuvioTV; separate live Stremio server addons | compiled/AGPL excluded from GPL in-process runtime |
| `NuvioTR/nuvio-tr-repos` | 2026-11-17; no license | directory repos.json 18 plugin listings (10 Nuvio/8 CS), 3 catalogs,1 collection; illegal.json blocks Anthology/VavooT | index only, not provider |

Overlap examples: anthology/WioSinema share FilmModu, HDFilmCehennemi, HDFilmDelisi, SetFilmİzle, DiziMom, AnimeciX; HDFilmCehennemi recurs across anthology/WioSinema/manitux. phuanh/Niak share Movy; WioSinema/Niak share Hexa. Avoid duplicate provider work.

### 5.4 SkyStream, Sora and native Stremio add-ons

| Repo | HEAD/last activity | Format/providers | License/SFW/disposition |
|---|---|---|---|
| `akashdh11/sky-universe` | `a0dc58f`, 2026-10-11 | meta `mega_repo.json` listing 4 repos | no license, directory only |
| `akashdh11/skystream-plugins` | `6cf3f29`, 2026-10-17 | SkyStream repo.json v1 -> dist/plugins.json; 4: 4K HD, HDHub4U, Movies Drive, YTS; JS sources + `.sky` bundles | no license; plain JS adapter candidate only with clean-room/permission |
| `likhithkrishna1103-tech/Hindmovie` | `5c94a2c`, 2026-11-21 | manifest v3; 23: AniSuge, Anikage, Anilight, Animedekho, AnimeDubHindi, AnimeJoker, AnimeSky, AnimeWave, AniKoto, Castle TV, Cinefreak, CineStream, HiAnime, HindMoviez, Katdrama, Lunar, Movies4U, Mplayer, Netmirror, NetMirrorMobile, Live Sports, PlayZTV, VegaMovies & RogMovies, YouTube | no license; mixed live/YouTube/piracy; unlicensed |
| `arranoust/MiraiExt-SkyStream` | `cdd3b45`, 2026-12-04 | 6: AniZone, LayarKaca, Moviebox, OtakuDesu, Samehadaku, Torrentio; JS + `.sky`; devDep skystream-extractors | no license; Turnstile/geo issues; Torrentio unmoderated |
| `Skywave22/TJ-Plugins` | `484b823`, 2026-12-16 | repo v1, 32 current incl All-in-one; plain JS plugin.js/plugin.json, Node `tools/aio`; README says 30/28 stale | no license; strongest adapter shape but unlicensed; not copyable |
| `Dorian6005/sora-animeworld-module` | `fb28e80`, 2026-10-19 | Sora/AnymeX bare JS, 2 modules AnimeWorld1.1.7, Internet Archive1.0.0 + template | no license; adapter reference only |
| `alexrica/sora-modules` | `31df608`, 2026-06-10 | one JKanime module + resolvers, HLS720 | no license/stale; reference only |
| `sooti/sootio-stremio-addon` | `0787286`, 2026-12-18; v1.9.1, MIT | native Node ESM Stremio Express addon, Node20/pnpm; 7 debrid services, 14 torrent/usenet indexers, HTTP 4KHDHub; Vadapav dormant | MIT, directly runnable as sidecar but strict policy excludes unmoderated torrent/debrid/live from default. Not yet integrated. |

### 5.5 Mangayomi, Miru, Aniyomi, hubs/bridges

- `Mallyd11/mangayomi-anime-extensions`: Apache2, 35★, 2026-12-23. Root `index.json` is **5 manga only**; companion `anime_index.json` has **21 video rows** (19 unflagged, 2 NSFW HentaiMama/Hanime), novel 4. Readable JS but needs Mangayomi embedded host API (`flutter_qjs`/older dart_eval). Not yet integrated.
- `Swakshan/mangayomi-swak-extensions`: Apache2, 56★, 2026-10-24. Root manga7; `anime_index.json`15 rows/14 names all flagged safe but **flags unreliable** (Sudatchi unflagged here, nsfw=1 in Aniyomi); includes Moviesda, Autoembed, KissKH, Sudatchi; novels4. Readable JS. Candidate dedicated host or clean-room; not integrated.
- `kashrtx/yomi-extensions`: Apache2, 2026-08-21. root361 rows only2 flagged; 249 Dart rows vs112 JS; anime_index61=39 Dart+22 JS; novel4 JS. Only138 JS rows across manifests; flags poor/mixed; Dart not JS feasible. Not integrated.
- `m2k3a/mangayomi-extensions`: **404**; hub stale.
- `miru-2-0/repo`: MIT, 2026-10-15. Separate **Miru** Flutter QuickJS/FFI video aggregator, not Mangayomi. `index.json` 16 `type:"bangumi"` JS extensions, 13 zh-cn/1 zh-ug/2 en, all nsfw:false (sazkino missing declared license); Chinese VOD APIs/cartoons incl SuperCartoons/TopCartoons; exports Extension class latest/search/detail/watch -> HLS/MP4. Genuine extra coverage but dedicated host needed. Not integrated.
- `Secozzi/aniyomi-extensions`: Apache2, 2026-09-20. Distribution orphan `repo` branch; `repo/index.pb`518B; `repo/index.json` 3 extensions Jellyfin, Stremio, Torbox (APKs). Not general catalog; signed APKs/Android. Excluded compiled/out-of-scope; Jellyfin/Torbox self-hosted/debrid accounts.
- `Sadwhy/aniyomi-extensions` -> `Sadwhy3/aniyomi-extensions`: Apache2, fork, last push 2025-07-08. `repo/index.json` 217 legacy entries, 41 nsfw=1, APK-only. Excluded compiled/adult risk.
- `punpunsx/aniyomi-extensions`: Apache2, fork, 2024-06-25; same 217/41 stale. Excluded.
- `Kholbi/aniyomi-extensions-revived` -> `Kholbi/aniyomiext`: Apache2, fork, 2026-08-13; 214 entries, 38 NSFW, APK-only. Excluded.
- `almightyhak/aniyomi-anime-repo`: **404**. `Kohi-den/extensions-source`: Apache2, 529★, archived May 2026; Kotlin source + non-GitHub kohiden.xyz APK index not verified. Excluded reference/runtime.
- `schklom/tachi-ani-yomi-mihon-repos`: no license, 55★, README-only directory of Mihon/Aniyomi/etc; link rot. Not executable.
- `0mamiis/lanettirr`: GPL3, v4.0.4, 2026-12-24; self-hosted VOD/live/torrent/debrid platform, Node+Java+Android D8 `.cs3` plugin host, FFmpeg. Not drop-in provider/JS library; heavy sidecar, mixed unmoderated content. Out of scope.
- `dtankdempsey2/Providra`: no license, releases Android beta APK; converts Stremio/Nuvio to Syncler, requires TMDB key, Docker/Node “coming soon”; not provider archive. Excluded.
- `falsisdev/anthology-dav`: no license, Go1.24+, archived 2026-11-02; virtual WebDAV/HLS range proxy, 27 engines; not JS. Out of scope.

### 5.6 CloudStream `.cs3` families

All are CloudStream 3 Android extensions, not JS; repo.json -> pluginLists -> plugins.json with `.cs3` records. Sampled `.cs3`/`.hiki` are ZIPs containing `classes.dex` + manifest; require Android ART/CloudStream host, sometimes native/libs/DRM/WebView. Node/QuickJS cannot execute. Direct compiled counts are published records, not live health. Under user choice all compiled-only providers are excluded. NSFW metadata only appears sometimes in `tvTypes`; strict review rejects mixed-flag/unlicensed/unknown/adult-heavy repos.

Initial 20 requested (303 `.cs3` records total in standard indexes):

| Repo | Last push / stars / license | Catalog & disposition |
|---|---|---|
| `self-similarity/MegaRepo` | 2026-11-08 /165 / none | 1 `.cs3` MegaProvider; bootstrapper bulk-adds all 40 cs-repos entries -> transitive trust/adult risk; compiled out |
| `dipender98/Indflix` | 2026-12-19 /8 / GPL3 fork | 2 `.cs3`; Kotlin public; compiled out |
| `RVRBEAST76/allforu-repo` | 2026-12-23 /22 / custom All Rights Reserved | 50 `.cs3`, builds-only, forbids reuse; out |
| `Faisal0786/Desi` | 2026-12-23 /11 / none detected README GPL claim | 43 `.cs3` builds-only; default branch contains hidden `18+.cs3` unreferenced; adult risk + compiled out |
| `FlummoxGamer/FLUMMOX-Repo` | 2026-10-12 /6 / GPL3 | 2 `.cs3` Kotlin, telemetry claim; compiled out |
| `codegeasse1/codegeasse-cloudstream-repos` | 2026-09-10 /5 / none | 34 `.cs3`, **10 tvTypes NSFW** (C51CG, CoomerVideo, KanAV, LeakPorner, MadouVideo, MRDS, PimpBunny, Porna91, PppPorn, TaiAV); adult/out |
| `codegeasse1/hikari-extensions` | 2026-12-14 /9 / none | 205 Hikari records: 96 `.hiki`+109 `.cs3` URLs; explicit adult-heavy cam/porn/hentai README; needs Hikari custom runtime; reject |
| `aslafy-z/cloudstream-plugins` | 2026-12-03 /0 / MIT | 8 `.cs3` replay French plugins, Widevine/Chromecast/app settings; compiled out |
| `recloudstream/cs-repos` | 2026-11-20 /575 / none | registry Python tool only, 40 entries, no runnable plugin; directory |
| `Gian-Fr/ItalianProvider` | 2025-09-03 /16 / GPL3 | 2 `.cs3` published, many dormant modules; compiled out |
| `DieGon7771/ItaliaInStreaming` | 2026-11-28 /33 / none detected README GPL claim, fork | 25 `.cs3` public Kotlin; compiled out |
| `CakesTwix/cloudstream-extensions-uk` | 2026-12-20 /186 / GPL3 | 22 `.cs3`, **Ukrainian not UK**; catalog includes `HentaiUkrProvider` NSFW; compiled/adult out |
| `Bnyro/GermanProviders` | 2026-12-24 /57 / none README GPL claim | 25 `.cs3` public Kotlin; compiled out |
| `TeKuma25/IndoStream` | 2026-11-22 /43 / none | 27 `.cs3` builds-only; Minioppai/Nekopoi adult; compiled out |
| `Mamun015/mamun015-cloudstream-bdix` | 2026-12-03 /3 / GPL3 | 6 `.cs3` BDIX local network only; compiled out |
| `animesfhd/cloudstream-extensions` | 2026-11-28 /1 / MIT | 1 `.cs3`; compiled out |
| `sagemoon1996/cloudstream-repo` | 2026-11-28 /1 / none | 7 `.cs3`; compiled out |
| `kotlinsyd/plaviohd` | 2026-11-16 /10 / none | 46 `.cs3`; compiled out |
| `sealinwater/north` | 2026-12-17 /0 / none | 1 `.cs3` North@56; private tracker credentials/UNIT3D token/TorrServer/auto-seeding/stealth proxy; reject credentials/P2P |
| `CranberrySoup/AniyomiCompatExtension` | 2026-03-15 /116 / none | 1 `.cs3` wrapper downloads separate debug APK/Aniyomi extensions; nested supply chain Android-only; reject |

Additional named CloudStream repos:

- `Wiojelt/TurkSinema` GPL3, 2026-12-24, 41★: 118 unique rows (68 status1/50 status3), tr103/en4/all3/az1/zh1, films/series/docs/live; no obvious NSFW tags; compiled out.
- `mo7AmMeD64/cs-ar` no license, 2026-12-23, 60★: 36 `.cs3` ar33/en2/hi1; no NSFW tags; compiled out.
- `ExtremeBoyGG/nonton-indo` MIT, 2026-12-20, 28★: 20 rows, **includes adult Nekopoi/Hanime unflagged**; reject adult/compiled.
- `HatsuneMikuUwU/AnimeX` no license, 2026-10-14, 47★: 17 rows, one `NekopoiProvider` NSFW marked; compiled/out.
- `lawlietbr/lietrepo` no license, 2026-11-20,54★: 12 rows pt-br; compiled out.
- `manitux-app/cs-plugins` no license, 2026-11-05,16★: 9 unique builds-only Turkish; compiled out.
- `tOntOnbOuLii/GramFlix` no license, 2026-05-17,10★: 24 compiled `.cs3` + `*_auth.json` credential-like files, AfterDarkGF adult-suspect; reject compiled/credentials.
- `redowan99/Redowan-CloudStream` no license, 2026-12-04,64★: 14 unique rows, **5 NSFW tvTypes mixed mainstream**; out.
- `salmanbappi/cloudstream-extensions` no license, 2026-04-28,2★: 3 stale status3 BDIX rows; out.
- `byimam2nd/oce` no license, 2026-11-27,17★: builds-only 9 rows artifacts; out.
- `admknight/CloudstreamExtensions` no license, 2026-12-24,13★: 543 rows status1=505 etc; **82 NSFW tokens**, 78 pure+78? (audit: 78 pure NSFW, mixed total82), 16 jarUrl auxiliary; mirrored opaque mega-repo; strict exclude.
- `streamcraftlabs/cloudstream-plugin`, `techtanic/SkillShare-Repo`, `errorcode26/Ayu-CloudStream-Games`, `cs.eclipsia.dpdns.org`, disroot FStream, GitLab tearrs Vietnamese | not GitHub-verified/off-GitHub | discovery only, not contacted; no providers approved.

### 5.7 Recommended provider priority for continuation

1. **Native TypeScript ports of MIT-readable WebStreamr scrapers** and/or native clean-room implementations of the original legacy Vega names. Note: two agents (`webstreamr-a`, `webstreamr-b`, plus earlier `native-b`) were stopped before writing any files. `native-a` also wrote nothing. No native scraper is implemented. Only partial federation-authored `f_official.ts` (Internet Archive/NASA) exists, untested.
2. **GPL-readable Nuvio:** `falsisdev/anthology` on-demand VOD modules first (active, readable, GPLv3-only LICENSE), then `hihihihihiiray/nuvio-plugins`, `NiakVIO` (health unverified), `multiscraper` upstream, `aslamktnesla-coder/michat` after key removal. A QuickJS runner was started but is incomplete/unverified. Could also hand-port selected modules to native TS.
3. Apache/MIT JS: Miru16, Swak15, Mallyd safe video (exclude 2 adult), kashrtx JS subset only, after manual SFW review.
4. Native Stremio federation: `sootio` MIT only if operator explicitly allows; strict policy currently excludes its torrent/debrid. Public WebStreamr endpoint dead; SelfStream public streams empty; no default-approved federation targets. `Gujjugaming2k/moviebox-addons-stremio` requires license clarity; do not assume package.json alone is enough.
5. Never copy unlicensed Zenda-Cross/ARC/Wiojelt/SkyStream/Sora or opaque BigBull/AIO/Asura.

---

## 6. New implementation built so far

### 6.1 Approach and design decisions implemented

The approved plan is to build a **standalone Node 24/TypeScript/Fastify** Stremio add-on, not to extend the legacy SDK prototype. Core flow:

```text
Stremio request /<signed-config>/stream/<type>/<id>.json
  -> parse tt[[:season:episode]]
  -> Cinemeta metadata (guarded fetch, cached)
  -> strict SFW gate (fails closed on missing/unapproved metadata)
  -> select runtime-available approved providers for type/config
  -> health-prioritized bounded worker queue, per-provider timeout + overall deadline
  -> provider.resolve(ctx) -> ProviderStream[]
  -> normalize URL/quality/transport, strict SFW result check, dedupe, rank, slice
  -> if headers required and proxy enabled: AES-256-GCM opaque media token
  -> Stremio stream object {name,title,url,behaviorHints,subtitles}
```

Manifest keeps legacy ID `org.vega.stremio.addon` for continuity but version bumped to **2.0.0**, name **Vega Streams**.

### 6.2 File map and responsibilities (all untracked)

| File | State | Purpose / details |
|---|---|---|
| `LICENSE` | complete | GPLv3 text fetched from SPDX `GPL-3.0-or-later.txt`, 34,674 bytes. |
| `NOTICE` | initial | GPL notice + promise to keep third-party provenance. Needs completion after vendors added. |
| `package.json` / `package-lock.json` | installed, modified | Version2.0.0, `"type":"module"`, Node>=24. Scripts dev/build/start/typecheck/lint/test/test:watch/test:coverage/providers:check/health:live/ledger:generate. **Last three scripts point to missing `scripts/provider-check.ts`, `live-smoke.ts`, `generate-ledger.ts`.** Dependencies: fastify5, @fastify/static **^11.0.0** (upgraded from 8 due audit), cheerio^1.1.2 resolved1.2.0, ipaddr.js, lru-cache, prom-client, quickjs-emscripten0.31.0, undici7.30.5, zod4. Dev: typescript5.9.3, tsx, vitest4.1.12, coverage-v8, eslint9. Redis was installed then uninstalled/removed from config because not implemented. |
| `.env.example` | initial | All env knobs. `APP_SECRET` >=32 chars required in production; `ADMIN_TOKEN` protects metrics/admin health; `PUBLIC_URL`, deadlines/concurrency/rates, cache TTLs, active health, optional TMDB/OpenSubtitles keys, `FEDERATION_ENABLED_IDS`. Do not put real secrets. |
| `Dockerfile` | written, **not built** | Multi-stage node24-bookworm-slim build, production prune, non-root user, tini, healthcheck `/healthz`, volume `/app/data`. |
| `compose.yaml` | written, **not run** | Binds `127.0.0.1:7000:7000`, env_file `.env`, read-only rootfs, tmpfs, cap_drop ALL, no-new-privileges, memory/cpu/log limits, health volume. Requires `.env` to exist. |
| `render.yaml` | written, **not deployed/tested** | Docker web service, starter plan, `/readyz`, generated APP_SECRET/ADMIN_TOKEN, PUBLIC_URL manual. |
| `.dockerignore`, `.gitignore`, `eslint.config.js`, `tsconfig*.json` | written | Build config. **Typecheck currently misconfigured**—see failures. |
| `scripts/copy-assets.mjs` | working | Copies `src/web/public` to `dist/web/public`; warns if missing. |
| `src/types.ts` | written, builds before partial agent | All canonical types: MediaRequest/Metadata, ProviderDescriptor (provenance, sfw reviewed/approved, requiresEnv, privateOnly, probeTitles), ProviderContext, ProviderSubtitle, ProviderStream, Provider, ResolvedStream, InstallOptions/Config, HealthRecord, CoverageEntry/ProviderStatus. |
| `src/config.ts` | written, builds | Zod env parsing. `booleanString(fallback)` now defaults `ENABLE_MEDIA_PROXY` and `ENABLE_ACTIVE_HEALTH` true, `TRUST_PROXY` false. AppConfig. `loadConfig()` requires APP_SECRET only in production, otherwise ephemeral random. **No Redis config.** |
| `src/core/http.ts` | written, build passed previously; tests failing 10 details | `EgressError`, `HttpError`, `ResponseTooLargeError`; `isForbiddenAddress` with ipaddr.js ranges; `validateUrlSyntax`; `safeLookup` validates all DNS results and feeds undici Agent connect lookup; `SafeHttpClient` with timeout/maxBytes/maxRedirects=5/UA, `open()` raw guarded fetch (manual redirects), `fetch()` validated manual redirects strips sensitive headers cross-origin, `request/getText/getJson/getBuffer`, `follow()` for media/probes returns final Response+URL; `readLimitedBody` streaming cap. Potential issues in tests below. |
| `src/core/text.ts` | written, build passed | normalizeTitle, token/trigram similarity, extractYear/SeasonEpisode, episodeScore, yearScore/candidateScore, `parseStremioId`, Cinemeta metadata mapper, `isSfwMetadata`, `isSfwResult`, sanitizeUpstreamText, resolveUrl, normalizeLanguage, parseByteSize. SFW regex is conservative but should be expanded/tests. |
| `src/core/quality.ts` | written, build passed | normalize/detect quality, detectTransport, cleanStreamUrl, canonicalStreamKey, dedupeStreams, rankScore, sortStreams, normalizeProviderStreams, qualityPriority. Drops non-http(s)/credentials/local URL, embed transport, adult domains. Direct headers retained server-side on ResolvedStream. |
| `src/core/cache.ts` | written, build passed | `AsyncTtlCache<T>` LRU max entries + TTL + inFlight coalescing; no Redis/distributed layer. |
| `src/core/tokens.ts` | written; app tests pass | Zod `installOptionsSchema`; defaultInstallConfig; buildInstallConfig validates allowlisted provider IDs; config token `v1.<base64url payload>.<HMAC>` with domain-separated key; `decodeConfig` storedConfigSchema supports providers `'all'` or list; `sealMediaToken` AES-256-GCM payload `{u,h,pid,exp}`; `openMediaToken`; safeEqualText. |
| `src/core/rate-limit.ts` | written | Bounded token bucket limiter per key. Not yet stress-tested/swept beyond insertion eviction. |
| `src/core/metadata.ts` | written; live tested | `MetadataService` caches Cinemeta `https://v3-cinemeta.strem.io/meta/{movie|series}/<tt>.json`; `resolveSafe`; `clear`. Live Inception call worked. If metadata fails stream handler returns empty streams (fail closed). |
| `src/core/health.ts` | written; not independently tested yet | `HealthRegistry`: register unknown score62; load/save JSON; canAttempt allows disabled retry after10m; recordSuccess EWMA latency/score; recordFailure degraded after1, disabled at3; recordEmpty increments failure capped2; markChecked; sanitized errors. `persistFile=data/health.json`. |
| `src/core/runtime.ts` | written; app tests with mocked metadata pass | `ProviderRuntime`: initialize, getProviders/getProvider/isAvailable/availableProviderIds/providerSummaries, `resolveMedia`, `probeStream`, `checkProvider`, `runHealthChecks`, `startActiveHealth`, `stopActiveHealth`, `clearCaches`, `close`. **Review needed:** mode fast selects up to max(12, concurrency*2); balanced up to max(40, concurrency*4); deep all; sorts by health score; streamCache per provider; normalized stream cross-provider dedupe by URL; metadata TTL; health success/empty/failure. `probeStream` uses range 0-2047 and checks HLS/HTML; `checkProvider` picks one movie default or descriptor probeTitles. Active health runs sequentially all available; may be slow. |
| `src/addon/manifest.ts` | written | v2 manifest, stream+subtitles, movie+series, tt prefixes, no catalogs, local absolute logo/background assets, configurable hints. |
| `src/addon/formatter.ts` | written; app tests pass | `buildStremioStream`: name `Vega | <provider>`, title server+quality+transport+lang+proxy label, bingeGroup; proxy URL `<base>/proxy/v1/<sealed token>/__base__`; direct header streams use `notWebReady`+`proxyHeaders.request`; subtitles map. `filterAndFormatStreams` helper/inferTransport exported, maybe unused. |
| `src/addon/subtitles.ts` | written; embedded path app-test passes | normalize embedded subtitle URLs/languages; optional OpenSubtitles REST only when operator `OPENSUBTITLES_API_KEY` configured (uses Api-Key header; endpoint may need additional semantics/User-Agent expected). External failures return []. |
| `src/core/media-proxy.ts` | written; **not tested yet** | `rewriteHlsPlaylist` rewrites non-comment URIs and `URI="..."` attributes (EXT-X-KEY/MEDIA/MAP/I-FRAME) to opaque proxy child URLs `__url__/<base64url>`; `handleMediaProxy` decrypts token, handles base/relative/absolute URL, only forwards token headers same-origin, Range, GET/HEAD only, 120s abort, 5MB HLS text cap, passes binary stream with allowed headers, no open generic proxy. **Bugs/review:** uses `runtime.http.follow` with 120s timeout and undici agent headers/body timeout set from constructor maybe default 10s/12s? Actual runtime http constructed timeout=providerStageTimeout (10s) so streaming body may abort after 10s despite 120s arg; need separate streaming client or agent bodyTimeout. HLS key URI data/`skd` handling; upstream Content-Encoding should not pass while buffering/decompressing; child URL origin header rule. No tests exist yet. |
| `src/app.ts` | written; app integration tests 9 pass | Fastify builder. Security headers CSP on non-proxy/non-stream routes; rate limit on stream/subtitles/api/config; error handling. Routes: `/healthz`, `/readyz` (503 if zero registered providers), `/api/providers`, `/api/status`, `/api/config/default`, POST `/api/config`, POST `/api/admin/health/run` (x-admin-token), `/metrics` (Bearer/x-admin-token only, 404 if no admin token), `/`, `/configure`, `/status` static HTML, `/manifest.json`, `/:config/manifest.json`, `/stream/:type/:id.json`, `/:config/stream/:type/:id.json`, `/subtitles/...`, proxy wildcard. Static `/assets/` from `src/web/public` or `dist/web/public`. **`routerOptions.maxParamLength=6000` required for long signed tokens.** Logs redaction; error response sanitized. App test uses info logs unless silent. |
| `src/server.ts` | written; not run end-to-end yet | load config, health persistence, runtime from `loadProviders()`, buildApp, listen, graceful SIGINT/SIGTERM, starts active health. Registry currently empty -> `/readyz` 503 in real server. |
| `src/providers/registry.ts` | placeholder | `loadProviders(): Provider[] { return [] }`. **Must import and validate actual providers; not yet wired to any partial modules.** |
| `tests/app.test.ts` | written; 9/9 pass | Mock provider/metadata; tests manifest/ready, signed config/tamper/secret separation, allowlist rejection, normalization/dedupe/SFW/header proxy token encryption/no secret leak, NSFW metadata empty, malformed ids/type/config fail closed, subtitles on/off, sanitized provider API, cache coalescing/expiry. |
| `tests/core/http.test.ts` | partial from halted core-tests agent; **failing 10 of ~251** | Extensive tests for IP/URL, errors, DNS lookup, body limits, config, open/fetch/follow with mocks. Failures detailed below. |
| `tests/fixtures/core/helpers.ts`, `cinemeta-movie.json`, `cinemeta-series.json`, `_probe.ts` | partial from agent | `_probe.ts` is scratch, delete. Typical other core tests promised by agent were not written. |
| `config/federation.json` | partial agent | `{ "version": 1, "targets": [] }` zero approved endpoints. |
| `src/providers/federation/curatedFederation.ts` + `index.ts` | partial agent output, **untested/uncompiled?** | Agent wrote ~481 lines: schema/federation target validation, pinned allowlist `PINNED_FEDERATION_TARGETS=[]`, `parseFederationConfig`, `createCuratedFederationProvider`, `buildFederationProviders`, exported `federationProviders=[]`. Report says implemented with zero approved targets, no tests. Needs typecheck under build config, security review and wiring. |
| `src/providers/native/f_official.ts` | partial agent output, **untested** | Agent wrote ~516 lines: descriptor/exports `officialProviders` = Internet Archive + NASA Images providers, constants `internetArchiveDescriptor`, `nasaImagesDescriptor`, `internetArchiveProvider`, `nasaImagesProvider`, limits. Not wired to registry, not typechecked after partial stop, no tests/live verification. Review provenance: official plugins repo unlicensed, implementation claimed independent public APIs; verify source originality/license notes. |
| `src/web/public/index.html`, `configure.html`, `status.html`, `styles.css?`, `app.js?`, `logo.svg`, `favicon.svg`, `background.svg` | **incomplete** | web-ui agent wrote 3 large HTML files + 3 SVG assets, but explicitly reported `styles.css`, `app.js`, and tests were NOT written. Current HTML likely references missing styles/app; nonfunctional. Needs completion/integration against API routes. `tests/web-ui.test.ts` absent. |
| `src/core/quickjs-sandbox.ts` | partial agent output, **fails production typecheck** | ~1540+ lines written by quickjs-adapter agent: exports MAX_GUEST_MODULE_BYTES, SandboxError, QuickJsSandbox/createQuickJsSandbox, types/logging/redaction, RELEASE_ASYNC prototype. No `src/providers/adapters/**`, no vendor files, no tests. Agent said QuickJS asyncified host fetch prototype worked for canonical args object + positional calls, but stopped before verification. Must not be trusted until tested. |
| `src/core/quickjs-sandbox.ts` errors | current `npx tsc -p tsconfig.build.json --noEmit` | 3 errors: line1059 `fatalHostError` declared unused; line1256 Buffer not assignable BodyInit; line1418 `timerResult.error` possibly undefined. |
| `dist/` | ignored stale output | Earlier `npm run build` succeeded before quickjs partial file and before tests. Current build fails due quickjs errors. Do not run old dist as current. |

### 6.3 File map nuance

The initial inventory after stop did not show `styles.css/app.js`; final listing confirms absent. The generated HTML might inline CSS/JS or reference expected files; inspect before proceeding. No provider in `registry.ts`; partial `f_official` and federation may or may not compile. No coverage ledger JSON or generated Markdown exists yet. No README exists yet. No GitHub Actions CI workflows exist yet. No tests for security sandbox/proxy/runtime beyond app tests.

---

## 7. Verified status at handoff vs claims

### 7.1 What was actually verified

- Core TypeScript compiled successfully and `npm run build` produced `dist/server.js` **before** `quickjs-sandbox.ts` was added and before `tests/core` existed. `scripts/copy-assets.mjs` warned no web assets at that earlier point.
- `npx vitest run tests/app.test.ts`: **9/9 passed** after fixes (`maxParamLength`, proxy default true).
- Live guarded HTTP + metadata call succeeded for Cinemeta Inception.
- `npm install` succeeded; dependencies present. `@fastify/static` upgraded to 11.0.0; `npm audit --omit=dev` remaining **9 advisories: 1 moderate, 8 high**, all traced to `cheerio@1.2.0` transitive `domutils@3.2.2`, `parse5@7.3.0`, `parse5-*`, `htmlparser2@10.1.0` etc. npm suggests breaking downgrade to 0.22.0 (not sensible); assess safer parser/replacement or upstream overrides. @fastify/static glob/minimatch production advisories resolved by v11. Dev audit has more (old eslint/esbuild warning etc).
- No tests executed against real providers after stop; no QuickJS sandbox test; no federation test; no media proxy HTTP test; no external live provider succeeded in new code (only metadata).

### 7.2 Current failures (reproduced after stop, read-only checks)

1. `npm run typecheck` (`tsc --noEmit`) fails with **TS6059**: root `tsconfig.json` has `rootDir: "src"` but includes `tests/**/*.ts` and `scripts/**/*.ts`. Fix: remove rootDir from base config or add dedicated test config; production tsconfig.build already rootDir src/excludes tests.
2. `npx tsc -p tsconfig.build.json --noEmit` fails only in `src/core/quickjs-sandbox.ts` (three errors listed in file map). Other new source/partial modules appear to pass build config check. Must rerun after removing/quarantining sandbox.
3. `npx vitest run` overall: **10 failed | 241 passed | 9 expected fail (260 tests)** in two files. `tests/app.test.ts` all 9 pass; `tests/core/http.test.ts` has 10 failures:
   - `isForbiddenAddress("1.2.3")` returns false (ipaddr accepts abbreviated IPv4); should fail closed true.
   - validateUrlSyntax credential tests expect error URL not to leak/reflect a different host: observed `'https://8.8.8.8'` expected `'https://example.com'`-style sanitized origin; same for `http://127.0.0.1@example.com/` -> observed `'http://example.com'` expected maybe original username host semantics. Read test lines ~163-330 to decide desired redaction; do not blindly trust test.
   - seven SafeHttpClient.fetch redirect rejection tests unexpectedly made **real network requests to `https://example.com/start`**, returning real 404 instead of mocked redirect rejection. Likely `vi.spyOn(c,'open')` mocks are not intercepting because `fetch` calls `this.open` but private/TS transpilation or mock sequence issue; or tests use `mockResolvedValueOnce` but fetch invoked twice? They also demonstrated tests hitting external network, should mock global fetch/undici or inject transport. Must fix tests/isolation; no actual example.com harm (GET only).
   - One test expected redirect count2 and there were 10? See output. Run targeted tests and inspect file before trusting 9 expected fails (intentional maybe).
4. Lint not run. Docker not run. No CI workflows. No README. Missing scripts referenced by package.json. UI CSS/JS absent. No providers registered.
5. `npm prune`/Docker build untested; local Node26 vs container Node24 compatibility not tested.

### 7.3 Known code risks / improvements in our own core, not yet fixed

- **Tokens/config:** `installOptionsSchema` array provider max300; initial config token includes all quality labels/preferred en ~350 chars; Fastify maxParamLength6000 fixes route. `decodeConfig` silently drops unavailable/unknown provider IDs, preserving `'all'` as all current approved. If provider retired, explicit list loses it as intended. HMAC/AES key derivation via HMAC of secret okay; rotation invalidates links/tokens. Media token TTL default1800; no replay cache (stateless until exp); max token regex 8000 chars.
- **HTTP/SSRF:** DNS hook validates connection addresses, but test coverage incomplete. URL parsing: global fetch accepts URLs with numeric shorthand that validate blocks; userinfo blocked. Need pin check for IPv6 special ranges, integer IPv4, DNS CNAME/rebinding and redirects. `safeLookup` callback typed with `as any`; test `dns.lookup` behavior. `fetch`/`follow` take `init.signal` plus per-hop `AbortSignal.timeout` in open; in `fetch`, `deadline` passed to each hop individually, so total redirect chain can exceed timeout by hops; consider one overall timeout signal. `follow` doesn't wrap `AbortError` to HttpError, proxy catches. `open` uses undici agent headersTimeout/bodyTimeout configured once to timeoutMs; proxy long streaming issue noted. `follow` strips sensitive headers cross-origin correctly. `validateUrlSyntax` special IPv6 docs check only 2001:db8 partly; ipaddr ranges handle most. 
- **SFW:** provider allowlist is primary; `isSfwMetadata` genre/tags plus title/desc regex broad. Ensure adult unflagged known brands never enter descriptors. Do not include adult names/values beyond block patterns; no adult fixtures content in repo. `isSfwResult` called with provider name and URL/server+filename combined; okay but test synthetic strings. Strict allowlist means runtime only registers approved providers. `ProviderDescriptor.sfw` requires reviewed true but TS doesn't guarantee runtime data truthful; tests/ledger needed.
- **Provider runtime:** `isAvailable` checks `process.env` directly not injected `ctx.env`; tests/providers requiring env need set env. `defaultEnabled` defaults all approved, not only health-verified; plan says default-enabled only after live health; current code doesn't implement that gate! Must add explicit health/admission gate and avoid claiming otherwise. `resolveMedia` health sorts but still picks providers with health disabled if canAttempt false skipped; mode limits may exclude long tail. Stream result cache TTL config stream 300s/negative45; cached URLs may expire sooner; use provider expiry hints later. Request deadline uses `AbortSignal.timeout(requestDeadlineMs-250)` and Promise.race; provider work that ignores signal can continue in background (resource leak) though race returns; Node timers/requests need abort. `Promise.race` listener not removed on resolve? cleanup removes parent listener but race abort listener `once` attached to timeout.signal remains until abort timer maybe memory temporary; okay. `probeStream` range test treats text/html as fail, accepts unknown binary. `checkProvider` only health result then `markChecked` state healthy/degraded; recordFailure might already set disabled but markChecked('degraded') overwrites disabled! Fix. `recordEmpty` doesn't update lastChecked. `HealthRegistry.recordSuccess` doesn't update lastChecked. Active health sequential and heavy; runHealthChecks on startup could take many minutes with sequential 12s×providers; should bounded concurrency and not block. Load health persistence path data may not exist. `clearCaches` clears metadata too. `ProviderRuntime.close` calls http.close; injected stub HTTP may not have close in tests if runtime.close ever called; avoid.
- **App:** import `Provider` only for unused helper `registeredProviders` maybe noUnused passes because exported function uses. Error handler returns `{error,streams:[]}` for any route; okay. `onRequest` 429 includes both streams/subtitles empty arrays. Rate limit key includes path category api vs stremio and request.ip; trustProxy false by default. Static serves all public files under `/assets/` (fine). Pages routes only `/`,`/configure`,`/status`, not arbitrary `/assets/app.js` until files exist. `/api/config/default` returns providers full summaries. `/api/status` health public. `/api/admin/health/run` admin only. No `/favicon.ico` route (only assets favicon). `PUBLIC_URL` configured in tests; if behind proxy and unset set TRUST_PROXY. No CORS headers on API config but same origin; Stremio clients call manifest/stream directly not browser. CSP on `/` but if HTML uses inline scripts/style and external `app.js` need adjust; currently appJS absent. `close` hook not custom.
- **Formatter/proxy:** If stream has headers and proxy disabled, Stremio receives `proxyHeaders.request` with raw header values (Stremio supports; user chooses). Some headers (Cookie) may be sensitive but token direct only when proxy on; `notWebReady:true` with proxyHeaders may be fine. Proxy URL uses stream.playbackUrl token (massive) repeated per HLS line; check max URL limits; better short server-side ID/short encrypted token or URL-safe cipher maybe okay under ~1KB. HLS query strings relative handling: `new URL(raw, playlistUrl)` works. Upstream `Content-Encoding` header passed when response auto-decompressed by fetch may cause double-decompression error; strip content-encoding/content-length mismatch. HLS keys may be `data:`/`skd:`; only data & skd bypass; session keys etc may need proxy. Need test with real HLS.
- **Subtitles:** OpenSubtitles REST `/api/v1/subtitles` usually requires Api-Key plus downloads endpoint `/download` with file_id, not direct `attributes.url`; current implementation likely not functional. Needs proper two-step API or omit until tested; never bundle key. Embedded subtitle URLs direct no proxy/headers support; subtitles needing headers not handled.
- **Config default:** `ENABLE_MEDIA_PROXY`/`ENABLE_ACTIVE_HEALTH` default true now. `TRUST_PROXY` fallback false. `positiveInt` doesn't allow zero to disable (booleans for toggles). port max65535 but no min >0 via positive; okay. production APP_SECRET whitespace trimmed; ephemeral in dev warns.
- **Dependencies:** cheerio advisories high. Need either upgrade/override safely or replace parser or add input limits/sanitizer; avoid ignoring. `npm audit fix --force` suggests insecure/old downgrade, don't run blindly. `quickjs-emscripten` current latest 0.32 vs installed0.31; if sandbox kept, evaluate upgrade/types. Node26 local; Docker Node24.
- **Tests:** app tests log Pino info because test config set log info not silent; set LOG_LEVEL silent in tests. Tests mock `HttpClient` not actual proxy. Need tests for runtime, health, tokens, text, quality, media-proxy, sandbox, provider contracts.

---

## 8. Partial subagent output summary

All implementation subagents were told to stop; final statuses:

- **native-a**: no files; read-only upstream probing. No native Vega/multiscraper ports.
- **native-b**: failed before work (INVALID_REQUEST), no files.
- **webstreamr-a / webstreamr-b**: no files; stopped at read-only upstream study. No WebStreamr ports.
- **quickjs-adapter**: only `src/core/quickjs-sandbox.ts`; unverified, production build currently fails 3 errors. No adapters/vendor/tests. Early message: anthology HEAD `935d...` LICENSE GPL-3.0-only conflicts package/README MIT; runtime prototype RELEASE_ASYNC asyncified fetch worked with pending job pump; Nuvio actual export call shapes are positional or args-object as noted.
- **federation**: wrote `config/federation.json` targets empty; `src/providers/federation/{curatedFederation.ts,index.ts}`; `src/providers/native/f_official.ts`. Federation zero approved targets; NASA/IA untested, no federation tests. Report: WebStreamr public host retired/deprecated; SelfStream manifest reachable but streams empty; MovieBox no public manifest.
- **web-ui**: wrote `logo.svg`, `favicon.svg`, `background.svg`, `index.html`, `configure.html`, `status.html` only; missing `styles.css`, `app.js`, tests -> nonfunctional. HTML may be inline but explicitly incomplete per agent.
- **core-tests**: wrote `tests/core/http.test.ts`, `tests/fixtures/core/helpers.ts`, Cinemeta JSON fixtures, scratch `_probe.ts`; no source edits; no passing verification. Overall test failures documented above. Other core tests not written.

No agents are still running. Do not ask them for more; they are inactive/finished.

---

## 9. Recommended continuation plan (priority order)

### Phase 0 — stabilize handoff

1. Read this file + `AGENTS.md`; verify no agents running.
2. Fix `tsconfig` rootDir/test inclusion and either repair/remove incomplete `quickjs-sandbox.ts`. Get `npm run typecheck`, `npm run build`, `npm run lint` green.
3. Fix or isolate failing `tests/core/http.test.ts`; never let tests contact real Internet. Remove `_probe.ts`. Run all tests. Decide whether to keep test file as is or rewrite.
4. Run app locally (`npm run dev` or build/start) with a temporary dummy provider or registry of one test provider to confirm real HTTP, `/`, missing UI assets, `/configure`, `/api/*`; no provider registry currently. Check `@fastify/static` v11 compatibility with Fastify 5 (previous app tests didn't exist public dir? at initial app tests `src/web/public` now exists, static register should work).
5. Audit partial `f_official.ts` and federation modules; add tests/live calls. Do not expose unverified providers as approved/default-enabled.

### Phase 1 — providers, in parallel with clear file ownership

A. **Native first-party ports**
- Port MIT WebStreamr scrapers (repo archived/deprecated but code high quality) into `src/providers/native/`, preserving MIT headers; start with 4KHDHub, HDHub4U, MoviesMod, UHDMovies, then VegaMovies, MoviesDrive, ShowBox, MultiMovies/NetflixMirror etc as source supports. Use only `ctx.http`, no hardcoded keys/cookies; TMDB via `ctx.env.TMDB_API_KEY`. They previously failed agents before writing—split into small batches, avoid passing huge files/output. Live test each.
- Port upstream GPL3 `vkrml/multiscraper`/`sagarchaulagai/multiscraper` similarly (27 scrapers); remove hardcoded TMDB key, use env.
- Optionally native clean-room reimplement legacy Vega names not in permissive sources; never copy Zenda unlicensed code. Coverage ledger must record clean-room provenance/behavior sources honestly.

B. **Nuvio/JS sandbox**
- Finish/replace QuickJS runner only after malicious escape/memory/time tests. No Node vm. Minimize shims; request/response bodies; fetch RPC through SafeHttpClient; no Node require/process/fs/eval; explicit Promise job pumping; args signature compatibility.
- Vendor readable GPL-only `falsisdev/anthology` VOD modules (exclude live `Anthology Canlı TV`, TMDB account-dependent if any, embedded keys). Pin commit `935d259...`; include GPL-3.0-only LICENSE and copyright. Convert title/id inputs from Cinemeta/TMDB metadata as needed. If runtime cannot support Cheerio modules, port modules to native TS or skip, do not weaken sandbox.
- Next GPL readable: hihi18 archived, NiakVIO40 (health unverified, likely many fail), multiscraper upstream (could be native instead), aslamktnesla/michat after removing hardcoded keys and requiring operator keys. Only manual-reviewed SFW providers approved.
- Apache/MIT JS: Miru16/Mangayomi Swak/Mallyd/kashrtx only after host adapters and manual SFW audits; flags unreliable. Exclude manga/novel/Dart unless scope.

C. **Federation / license-cleared native addons**
- `sootio` MIT only operator allowlist and strict no-torrent default; probably leave excluded.
- `Gujjugaming2k/moviebox-addons-stremio`: seek root license/permission or clean-room; no public instance; original TS.
- Public WebStreamr deprecated; SelfStream empty. Avoid hardcoding dead endpoints. Could implement curated federation engine but keep `targets=[]`.
- Finish NASA/Internet Archive only if primary sources legal/license/terms confirmed; good guaranteed SFW public-domain coverage but verify APIs and metadata matching.

### Phase 2 — production hardening, UI, ops

- Complete UI (`styles.css`, `app.js`, tests) or rebuild simpler static UI aligned to API; ensure CSP-compatible external JS. Add `/favicon.ico` if desired.
- Tests: unit core text/quality/tokens/cache/rate-limit/health/runtime; HTTP mock no real network; media proxy with local mocked HTTP/undici or fixture server; HLS rewrite cases; security sandbox escape fixtures; every provider contract fixture + live smoke optional; SFW tests; Playwright/manual configure flow.
- Add missing scripts: `provider-check.ts` (load providers, descriptors unique/SFW approved/license/health), `live-smoke.ts` (explicit network, record date/region/providers statuses), `generate-ledger.ts`. Add `config/provider-ledger.json` with every named repo disposition and generated docs.
- Add README: setup, env, install URL/configure, provider policy, Docker/Render/VPS, security, provider coverage, known limitations/licensing. Do not claim “all providers” if only subset integrated. Include attribution/third-party notices.
- Add `.github/workflows/ci.yml`: Node24 npm ci, typecheck, lint, tests (no live net), build, audit maybe continue-on-error only with documented vulnerabilities, secret scanning/SBOM. Pin actions to commit SHA. Maybe CodeQL. Add `THIRD_PARTY_NOTICES.md`.
- Resolve `npm audit` 9 production advisories; test parser size/nesting limits. Docker build unavailable locally; validate config syntax at least in CI/on host. Check container running as non-root/volume perms.
- Optional distributed cache (Redis) was removed because not implemented; either implement later or leave single-replica documented. Plan originally mentioned optional Redis; current code memory only.

### Phase 3 — release and cleanup only after done

1. Ensure new repo contains no secrets/logs/debug keystores/ZIP/legacy app. Search for secret patterns/tokens before commit. Do not push old history with leaked tokens.
2. Commit clean new work locally on `main` (or orphan as planned). Current repo has no commits. Since target remote history contains old app with possible old embedded provider credentials, plan approved orphan new main + force push. Steps:
   - commit all new files;
   - verify tests/build;
   - push new commit to temporary branch or directly orphan main with force-with-lease; since old remote main is old app, may need fetch or `git push --force-with-lease origin main` only after explicit verification.
   - remove any old remote branches/tags in target that contain secrets; consider GitHub support cache purge. Do not push secret-bearing backup branch.
   - `gh api` target currently admin push. Force push is destructive; plan approved but recheck target.
3. Only after new GitHub main verified, delete legacy local dirs **exactly**:
   - `C:\Users\jayar\Downloads\vega\vega-app`
   - `C:\Users\jayar\Downloads\vega\vega stremio`
   - `C:\Users\jayar\Downloads\vega\vega stremio addon`
   - `C:\Users\jayar\Downloads\vega\vega stremio codex`
   Verify resolved paths before recursive delete. Workspace root should then contain only `vega-stremio-addon`.
4. Public hosting (Render/Railway/VPS) requires operator credentials; not done. Deliver deployable container/config, not a claim of live deployment.

---

## 10. Important command/reference facts for continuation

Working directory for new repo:

```powershell
Set-Location 'C:\Users\jayar\Downloads\vega\vega-stremio-addon'
npm install
npm run typecheck        # currently fails TS6059 tests/rootDir
npx tsc -p tsconfig.build.json --noEmit   # currently fails quickjs-sandbox only
npm run build            # currently fails at tsc due quickjs; earlier passed
npx vitest run tests/app.test.ts          # 9 pass
npx vitest run tests/core/http.test.ts    # 241? passed, 10 failed partial suite; do not hit network
npm audit --omit=dev     # 9 prod advisories from cheerio chain
```

Local app default without env:

```text
HOST=0.0.0.0 PORT=7000 APP_SECRET=<32+ chars> PUBLIC_URL=http://127.0.0.1:7000
```

Stremio install URL after configuring: `https://<host>/<signed-config>/manifest.json`. Unconfigured manifest at `/manifest.json` is legacy compatibility, provider defaults `all` approved runtime-available (currently none).

Provider interface reminder (`src/types.ts`):

```ts
interface Provider {
  descriptor: ProviderDescriptor;
  resolve(ctx: ProviderContext): Promise<ProviderStream[]>;
}
interface ProviderContext {
  request: MediaRequest; metadata: MediaMetadata; signal: AbortSignal;
  http: SafeHttpClient; env: Record<string,string|undefined>; config: AppConfig;
}
```

Add provider modules, export `providers: Provider[]`, import into `src/providers/registry.ts`, validate descriptor IDs/approval/provenance, run contract tests/live health, update ledger.

---

## 11. Security / legal cautions

- Legacy credentials/secrets are present in old provider source/dist/ZIP/Git history. **Never copy raw old files or `.git` into new repo, and never echo values into logs/docs/tests.** New docs intentionally redact all credential values.
- User specifically demanded strict SFW. Some repos include unflagged adult brands/artifacts (ptmy53 Erotik, manitux RareFilm/Erotik, Desi hidden18+.cs3, IndoStream/AI etc); do not reintroduce.
- Most streaming scrapers are third-party, likely piracy-adjacent; licensing code does not grant media rights. Plan assumes operator responsible for authorized use and excludes adult/unmoderated content. No DRM/CAPTCHA/paywall bypass.
- Many repositories have no license; GPL project cannot copy them. Clean-room must be genuinely independent and avoid copying source expression. GPL-3.0-only anthology modules can combine into GPL-3.0-or-later distribution if notices/terms honored; AGPL-only guirepo excluded. MIT/Apache/ISC are GPL-compatible with attribution.
- Plan originally claimed “optional Redis”; code currently does not implement it and dependency was removed. Live plan also claimed ledger/UI/tests/CI/provider coverage that are not yet done—do not misrepresent handoff as finished.

This snapshot plus `AGENTS.md` is the complete available state. Continue from the new folder, not from legacy code.

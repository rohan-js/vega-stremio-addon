# AGENTS.md — Vega Streams Continuation Guide

**Read [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) completely before doing anything.** It contains the full original-workspace audit, user decisions, all provider research, the exact current implementation and known defects. This file is the operating contract for any agent continuing the work.

## 1. Mission

Finish **Vega Streams**, a standalone, strictly SFW Stremio add-on, in this single repository:

- GPL-3.0-or-later.
- Node 24 LTS / strict TypeScript / Fastify / Docker-first primary hosting on VPS, Render or Railway.
- Target GitHub repo: **`rohan-js/vega-stremio-addon`** (authenticated `gh` account `rohan-js`, admin/push true).
- One local folder after completion: `C:\Users\jayar\Downloads\vega\vega-stremio-addon`.
- Maximum *eligible* provider coverage across readable, SFW, license-compatible JavaScript ecosystems; native Stremio federation only for curated safe targets.
- No adult/NSFW/hentai/erotica content, no unmoderated torrent/live feeds. Strict provider allowlist and SFW gate cannot be disabled by users.

**The previous agent was told to stop mid-implementation.** There are no active subagents to rely on. This repo has zero commits, is untracked, unverified in places, and must be stabilized before adding scope.

## 2. Non-negotiable rules

1. **Do not continue from legacy source.** The four sibling legacy directories are research only and still contain embedded credentials in files/Git history. Never copy them, their `.git`, logs, ZIP or dist into this repo.
2. **Never print, commit or document real secret values.** Use env vars only. Tests must use synthetic dummy values. Never create a secret-bearing backup branch on GitHub. Do not send legacy logs or credentials to any service.
3. **Strict SFW.** Only provider-level allowlisted, manually reviewed SFW sources. Do not rely on upstream flags alone. No adult manifest fetching, no config switch to enable adult/torrent/live content. Quarantine any repo/brand identified as adult in `PROJECT_CONTEXT.md`.
4. **Licensing.** GPL-3.0-or-later project. Only incorporate code from GPL-compatible sources (GPL-3.0-only code can be combined under GPLv3 terms with notices; MIT/Apache/ISC compatible). Do not copy unlicensed code (including Zenda-Cross vega-providers, ARC, SkyStream/Sora, Wiojelt etc.). Do not copy opaque/obfuscated bundles even if MIT. Unlicensed functionality needs a genuine clean-room implementation or explicit permission.
5. **Runtime boundary chosen by user:** production-safe JavaScript only. Do not add compiled CloudStream `.cs3`/`.hki`, Aniyomi/Kotlin APKs, Android DEX or an Android emulator sidecar. Exclude those in the ledger.
6. **No Node `vm`/`new Function`/`eval` for untrusted code.** Native reviewed TS runs in process. Third-party JS only in a verified QuickJS/WASM sandbox with explicit RPC shims, resource/time limits and no ambient Node globals. QuickJS is currently unverified; quarantine it until proven.
7. **No hardcoded upstream API keys/cookies/tokens.** Providers needing credentials use `ctx.env`/operator env and return `[]` when absent. Never reuse leaked legacy keys. No CAPTCHA/DRM/paywall bypass.
8. **No live Internet in default tests.** Mock transports/DNS or use local fixture servers; SSRF guard intentionally blocks localhost in production client so inject a fake. Earlier tests accidentally sent GETs to example.com—do not repeat.
9. **Do not delete legacy dirs or force-push GitHub until release gates pass.** Cleanup and push are final, explicitly approved steps only after the new repo is verified.
10. **Do not claim finished features that are not real.** Current repo has no production providers wired. Keep README/status/ledger truthful about integrated vs excluded vs degraded providers.

## 3. First 30 minutes: stabilize

Run from `C:\Users\jayar\Downloads\vega\vega-stremio-addon`:

```powershell
npm install
npm run typecheck
npx tsc -p tsconfig.build.json --noEmit
npx vitest run tests/app.test.ts
npx vitest run tests/core/http.test.ts --reporter=verbose
npm audit --omit=dev
```

Expected baseline on handoff:

- `tests/app.test.ts`: 9 passing.
- `npm run typecheck`: fails **TS6059** because root tsconfig has `rootDir: "src"` and includes `tests/**/*.ts`/`scripts/**/*.ts`. Fix base tsconfig (remove rootDir or use dedicated `tsconfig.test.json`); production build config already excludes tests.
- `tsc -p tsconfig.build.json --noEmit`: only `src/core/quickjs-sandbox.ts` errors:
  - line ~1059 unused `fatalHostError`;
  - line ~1256 `Buffer<ArrayBufferLike>` not assignable to `BodyInit`;
  - line ~1418 `timerResult.error` possibly undefined.
  Either repair carefully with sandbox tests or temporarily exclude/remove the partial file until ready. Do not register it before proof.
- `tests/core/http.test.ts`: roughly 260 tests, 10 failed/9 expected-fail markers. Failures include permissive `isForbiddenAddress("1.2.3")`, credential error sanitization expectations, and redirect tests accidentally making real `example.com` requests because spy mocks did not intercept. Inspect the test and `http.ts`, fix product bugs and make tests deterministic with injected transport/global fetch mock. Remove scratch `tests/fixtures/core/_probe.ts`.
- `npm audit --omit=dev`: 9 advisories (1 moderate, 8 high) from Cheerio 1.2.0 transitives (`domutils`, `parse5*`, `htmlparser2`). @fastify/static was upgraded to 11.0.0 resolving glob/minimatch prod issues. Do not run `npm audit fix --force` blindly (it suggests old Cheerio 0.22). Evaluate upstream overrides/new versions or a safer parser, add input/nesting limits, and rerun tests/build/audit.
- Docker is not installed on handoff machine; do not claim container verified. Validate Dockerfile logically and via CI or a machine with Docker.

Also inspect partial files listed below; they are untrusted until reviewed.

## 4. Repository map / ownership

All files are currently untracked. See `PROJECT_CONTEXT.md` §6 for functions per file. Summary:

- `src/types.ts`, `src/config.ts`: core contracts/config.
- `src/core/{http,text,quality,cache,tokens,rate-limit,metadata,health,runtime,media-proxy}.ts`: implemented foundation, tests incomplete; known bugs in context §7.3.
- `src/addon/{manifest,formatter,subtitles}.ts`: Stremio output layer.
- `src/app.ts`, `src/server.ts`: Fastify HTTP. App tests pass; server has not run with real registry.
- `src/providers/registry.ts`: **placeholder returning `[]`**. All real providers must be explicitly imported/reviewed here; no dynamic filesystem/network code loading.
- `src/providers/federation/*`, `config/federation.json`, `src/providers/native/f_official.ts`: partial federation agent output. Zero approved federation targets; NASA/IA providers untested/unwired. Review/typecheck/live-test.
- `src/core/quickjs-sandbox.ts`: partial unverified QuickJS prototype; production build fails. No adapters/vendor/tests.
- `src/web/public/{index,configure,status}.html` + 3 SVGs: incomplete UI. Agent explicitly reported missing `styles.css`, `app.js`, tests; HTML is not functional yet.
- `tests/app.test.ts`: passing synthetic integration tests. `tests/core/http.test.ts` partial failing. Other promised core tests/fixtures absent except helpers/Cinemeta JSON.
- Missing scripts referenced by package.json: `scripts/provider-check.ts`, `scripts/live-smoke.ts`, `scripts/generate-ledger.ts`.
- Missing docs/config: README, provider ledger, THIRD_PARTY_NOTICES, CI workflows, coverage generator.
- `dist/`: ignored stale build from before partial QuickJS; never treat as verified or commit.

Do not let multiple agents edit the same files. Assign non-overlapping paths and reconcile via `tsc`/tests. Previous parallel agents failed when given too much context or cloning large repos; keep tasks narrow, avoid dumping big upstream files/logs.

## 5. Architecture contracts you must preserve

### 5.1 HTTP/API

- `GET /manifest.json` and `GET /:config/manifest.json`: Stremio manifest v2.0.0 `org.vega.stremio.addon`, resources `stream`,`subtitles`, types `movie`,`series`, `tt` prefix, `configurable:true`.
- `GET/POST /api/providers`, `/api/status`, `/api/config/default`, `POST /api/config` -> signed token/manifestUrl/stremioUrl/webUrl.
- `GET /:config/stream/:type/:id.json` -> `{streams}`; IDs `tt1234567` movie or `tt1234567:S:E` series. Invalid/unknown/NSFW returns empty streams, not crash.
- `GET /:config/subtitles/:type/:id.json` -> `{subtitles}`.
- `POST /api/admin/health/run` requires `x-admin-token`. `/metrics` requires Bearer or x-admin-token; when no `ADMIN_TOKEN`, /metrics 404. `/healthz`,`/readyz`; ready requires at least one registered provider.
- `/proxy/v1/:token/*`: only server-issued AES-GCM encrypted tokens, GET/HEAD, signed expiry; not open proxy.
- Config tokens/history: HMAC-SHA256 domain-separated key, payload version 1. Fastify `routerOptions.maxParamLength=6000` is essential.
- Static `/assets/*` from `src/web/public` dev or `dist/web/public` build via copy script.

### 5.2 Provider extension recipe

1. Verify upstream readable source, exact commit, license file. Pin commit/file hashes in provenance. Do not copy embedded secrets.
2. Add native TS under `src/providers/native/<unique>.ts` (or sandbox adapter under `src/providers/adapters/` only after runtime proven).
3. Implement `Provider`:

```ts
export const provider: Provider = {
  descriptor: {
    id: 'native.<site>', name: '<Display>', description: '...',
    ecosystems: ['native'], languages: ['en'], regions: ['global'],
    capabilities: ['movie','series'], mediaTypes: ['movie','series'],
    provenance: { repository:'https://github.com/...', commit:'<full sha>', paths:['...'], license:'MIT', adapter:'native' },
    sfw: { reviewed:true, approved:true, reviewedAt:'2026-12-25', notes:'manual review note' },
    // requiresEnv?: ['TMDB_API_KEY']; privateOnly?: true; probeTitles?: [...]
  },
  async resolve(ctx) { /* use ctx.http, ctx.signal, ctx.metadata, ctx.env; return ProviderStream[] */ }
};
```

4. Only `ctx.http` for network. Validate returned URLs via core functions; `ProviderStream` supports url, server, quality, transport, language/languages, headers, subtitles, sizeBytes, filename, confidence. No embed URLs unless truly direct playable. Handle abort and upstream errors gracefully; return `[]` for clean no-result, do not silently swallow security bugs.
5. Native title-based helpers: use `titleSimilarity`, `extractYear`, `episodeScore`; don't take first arbitrary result. Prefer direct ID paths when available. Keep requests bounded/retries limited.
6. Export `providers: Provider[]` from an index or named export; add to `src/providers/registry.ts` explicitly.
7. Descriptor IDs unique, lowercase namespaced. Only approved truthful descriptors enter runtime. Add contract tests/fixtures. Live-test with explicit script/command (record date/region) and do not make CI depend on live sites. `f_official.ts` currently not integrated—review first.
8. Update `config/provider-ledger.json` + generated docs. Statuses: `integrated-native`, `integrated-sandbox`, `integrated-federation`, `degraded-health`, explicit exclusion statuses from `src/types.ts`.

### 5.3 Source priorities (full detail §5 of context)

- Highest eligible **native** port sources: MIT `webstreamr/webstreamr` (archived/deprecated public service but code usable; preserve MIT notices), upstream GPL3 `sagarchaulagai/multiscraper` (27 scrapers; remove hardcoded TMDB key), GPL3 readable Nuvio/Anchor modules. No WebStreamr/native scraper files exist yet.
- Highest eligible **QuickJS** source: `falsisdev/anthology` HEAD `935d259c12fcaadf2e221e14b98b98173a9432c3`, LICENSE GPL-3.0-only, on-demand VOD modules only; exclude `Anthology Canlı TV` live and any credential accounts. Metadata conflict README/package MIT vs LICENSE GPLv3-only—treat LICENSE as authoritative, document. Then hihi GPL3 archived18, NiakVIO GPL3 40 (health unverified), aslam/michat GPL3 after sanitizing hardcoded keys.
- Lower priority readable Apache/MIT JS: Miru16 MIT (separate QuickJS Extension class/FFI host), Swak15/Mallyd21 anime Apache2 (Mallyd two flagged adult), kashrtx JS rows only (288 Dart rows not feasible, flags unreliable).
- Unlicensed/opaque/dead/sexually explicit sources are excluded. See exhaustive repo table; keep it updated in ledger.
- Do not include NASA/IA blindly: validate public API, terms, matching and provenance. They are promising guaranteed SFW official/public-domain sources but untested.
- Federation: public WebStreamr endpoint retired; SelfStream returns empty; MovieBox no public endpoint. `PINNED_FEDERATION_TARGETS=[]`. Sootio MIT native addon but torrent/debrid unmoderated => strict default exclusion. No approved public federation target currently.

### 5.4 SFW gate

- Runtime must never load adult manifests or unapproved descriptors.
- Keep provider allowlist as primary control. Metadata gate `isSfwMetadata` fails closed if metadata missing/NSFW. Stream result `isSfwResult`.
- Known unflagged adult brands listed in context must stay out even if upstream metadata lacks NSFW token.
- No user option disables safety. Config can only choose among approved SFW providers.

## 6. Bugs/tasks to address before provider scale-out

Priority P0:

- Fix tsconfig/typecheck; make QuickJS file compile or quarantine it.
- Fix failing core tests deterministically and any real HTTP security bug they expose (`isForbiddenAddress` shorthand; credential redaction).
- Confirm Fastify static v11 works with Fastify5 and existing app tests after public assets exist; add missing CSS/JS or rebuild UI.
- Run real server smoke (temporary `.env` with dummy secret) and health/build endpoints with one synthetic approved provider or actual verified provider.
- Fix runtime health/default-enabled semantics: currently all approved provider descriptors are default-enabled even if health unknown/failing, contrary to release policy. Add health/admission indicator and public UI truth.
- Fix `checkProvider` marking disabled provider back to degraded; don't overwrite stronger disabled state.
- Fix media proxy streaming timeout issue (SafeHttpClient uses provider timeout/bodyTimeout; proxy needs dedicated long-lived streaming client or proper timeout architecture), `content-encoding/length` handling, child HLS URL/header safety; write real HTTP fixture tests.
- Resolve or mitigate Cheerio production advisories.

P1:

- Add full core unit tests: text/quality/tokens/cache/rate-limit/health/runtime/formatter/media-proxy/subtitles.
- `recordSuccess`/markChecked timestamps consistency; active health bounded concurrency; persistence setup.
- Rate limiter periodic cleanup and reverse proxy deployment docs.
- OpenSubtitles implementation likely wrong; either implement proper two-step API and test with mock, or leave disabled/optional and label untested.
- Runtime `isAvailable` reads process.env rather than injected ctx.env; refactor descriptor env check to use config/env dependency for testability.
- `resolveMedia` deep/fast/balanced semantics and fairness; ensure late ignored provider work actually aborts; hard deadline test.
- URL safety extra edge cases and no external network in tests.
- Complete scripts/ledger/README/licensing/CI/Docker validation.

## 7. Coverage ledger requirement

Create machine-readable `config/provider-ledger.json` with every named repository from `PROJECT_CONTEXT.md` §5 (plus any discovered later), using `CoverageEntry` types. Each entry: repository URL/name, ecosystem, license, status, reason, checkedAt, sourcePins, providerIds for integrated rows. Generate human-readable coverage docs via `scripts/generate-ledger.ts`. Do not leave pending eligible rows at release: each is integrated+tested or has explicit factual exclusion reason. Never inflate count with hubs/directories/duplicates/dead/mixed adult sources.

## 8. Verification and release gates

Before calling it finished:

- `npm run typecheck`, `npm run lint`, all `npm test` green without live Internet.
- `npm run build`; start compiled `dist/server.js`; real HTTP smoke manifest/config/stream/subtitles/proxy/status/health; UI Playwright/manual desktop/mobile.
- Provider contract tests per integrated provider; real live tested titles recorded outside default CI. Only health-verified providers claimed default-enabled. Many upstreams break/region-block; mark degraded/disabled automatically honestly.
- Malicious QuickJS escape tests if sandbox used; no Node vm fallback. SSRF/redirect/token tamper/expiry/proxy header leak tests. Validate SFW fixtures and allowlist.
- `npm audit --omit=dev` addressed/documented; secret scan; no secrets/logs/debug keystore/old code; SBOM/THIRD_PARTY_NOTICES accurate.
- Docker build/run verified if Docker available (not on handoff host), non-root/read-only/healthcheck works. Render blueprint syntax reviewed; no actual hosting without credentials.
- README truthful with local install, config, environment, deployment, supported providers, excluded categories, limitations.

## 9. Git publish and final cleanup (only after gates)

- Confirm `gh auth status` account `rohan-js`; target remote `https://github.com/rohan-js/vega-stremio-addon.git`; old remote must not be treated as new base.
- Current new local repo no commits. Inspect/stage intentionally, run secret scan; make clean initial commit. Do not include `node_modules`, `dist`, `coverage`, `.env`, data, logs, scratch `_probe.ts`.
- Old target remote main history is legacy app with credential-bearing history. Plan approved clean orphan history + force-with-lease, but because force-push destructive: verify clean target/tag and no other user's unique commits lost; old `rohan-js` commit is legacy prototype, qweadsf unique commit is only vercel config. Preserve nothing secret on remote. Push new main, verify remote tree/CI. Remove old remote branches/tags carrying secrets; request GitHub cached-object purge if needed. Never push a secret backup branch.
- Only after new GitHub main verified, delete exactly these local legacy dirs after resolving paths:
  - `C:\Users\jayar\Downloads\vega\vega-app`
  - `C:\Users\jayar\Downloads\vega\vega stremio`
  - `C:\Users\jayar\Downloads\vega\vega stremio addon`
  - `C:\Users\jayar\Downloads\vega\vega stremio codex`
- Result workspace only `C:\Users\jayar\Downloads\vega\vega-stremio-addon`, matching GitHub main. Keep `PROJECT_CONTEXT.md` and this `AGENTS.md` updated in final repo if useful.

## 10. If moving elsewhere

Copy the **entire new `vega-stremio-addon` directory** (includes untracked docs/source; `node_modules` can be reinstalled). Do not copy only Git-tracked files—there are no commits. Do not copy legacy dirs for implementation. Run `npm install` and start from Phase 0 above. `PROJECT_CONTEXT.md` + this file are the full portable handoff.

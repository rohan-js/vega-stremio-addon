# Third-Party Notices

## Project License

**Vega Streams** (`vega-stremio-addon`) is free software licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for full terms.

## Provider Provenance Policy

- Every provider registered in `src/providers/registry.ts` must carry explicit provenance metadata (`repository`, `license`, `adapter`, and optional commit/path pins) verified by `npm run providers:check`.
- Only licenses compatible with `GPL-3.0-or-later` are permitted for incorporated provider code: `GPL-3.0-or-later`, `GPL-3.0-only`, `MIT`, `Apache-2.0`, and `ISC`.
- Unlicensed, obfuscated, adult/NSFW, credential-bearing, or unmoderated sources are excluded. See [`config/provider-ledger.json`](config/provider-ledger.json) and [`docs/PROVIDER_COVERAGE.md`](docs/PROVIDER_COVERAGE.md) for the complete repository audit.
- **Registered providers in `src/providers/registry.ts`:**
  - `native.internet-archive` and `native.nasa-images` (`src/providers/native/f_official.ts`) — original first-party GPL-3.0-or-later implementations targeting the official public Internet Archive and NASA Images APIs.
  - `native.vixsrc` and `native.rgshows` (`src/providers/native/webstreamr.ts`) — clean native TypeScript ports from [`webstreamr/webstreamr`](https://github.com/webstreamr/webstreamr) (pinned commit `720c9bb651a7a06a62f5f3636099b5cfb7506bcb`), retaining the upstream MIT license notice below.
  - `native.ms-dahmermovies` (`src/providers/native/multiscraper.ts`) — clean native TypeScript port from [`sagarchaulagai/multiscraper`](https://github.com/sagarchaulagai/multiscraper) (pinned commit `85ca4b032492b721ca6f09c4d6fe18e457c7b976`), `GPL-3.0-only`, with hardcoded TMDB API key stripped.

## Vendored / Ported Third-Party Provider Notices

### `webstreamr/webstreamr` (`MIT`)

- **Upstream repository:** https://github.com/webstreamr/webstreamr
- **Pinned commit:** `720c9bb651a7a06a62f5f3636099b5cfb7506bcb`
- **Ported paths:** `src/source/VixSrc.ts`, `src/extractor/VixSrc.ts`, `src/source/RgShows.ts`, `src/extractor/RgShows.ts` → [`src/providers/native/webstreamr.ts`](src/providers/native/webstreamr.ts)
- **License:** MIT — `Copyright (c) 2025 WebStreamr` (full text reproduced in `src/providers/native/webstreamr.ts`). No `Fetcher.ts`, FlareSolverr, disabled TLS verification, or IP-spoofing code was copied.

### `sagarchaulagai/multiscraper` (`GPL-3.0-only`)

- **Upstream repository:** https://github.com/sagarchaulagai/multiscraper
- **Pinned commit:** `85ca4b032492b721ca6f09c4d6fe18e457c7b976`
- **Ported paths:** `src/scrapers/dahmermovies.js` → [`src/providers/native/multiscraper.ts`](src/providers/native/multiscraper.ts)
- **License:** GNU General Public License v3.0 (`GPL-3.0-only`). Hardcoded TMDB API key removed; uses `ctx.metadata` / `ctx.request` directly.

## Runtime npm Dependencies

The following direct runtime dependencies are declared in [`package.json`](package.json). Versions and licenses reflect the currently installed lockfile/packages as of 2026-12-25:

| Package | Declared Range | Installed Version | License | Upstream Repository |
|---|---|---|---|---|
| `@fastify/static` | `^11.0.0` | `11.0.0` | `MIT` | https://github.com/fastify/fastify-static |
| `fastify` | `^5.6.2` | `5.12.10` | `MIT` | https://github.com/fastify/fastify |
| `ipaddr.js` | `^2.2.0` | `2.5.0` | `MIT` | https://github.com/whitequark/ipaddr.js |
| `lru-cache` | `^11.2.2` | `11.6.6` | `BlueOak-1.0.0` | https://github.com/isaacs/node-lru-cache |
| `prom-client` | `^15.1.3` | `15.1.3` | `Apache-2.0` | https://github.com/siimon/prom-client |
| `quickjs-emscripten` | `^0.31.0` | `0.31.0` | `MIT` | https://github.com/justjake/quickjs-emscripten |
| `undici` | `^7.30.5` | `7.30.5` | `MIT` | https://github.com/nodejs/undici |
| `zod` | `^4.1.12` | `4.6.7` | `MIT` | https://github.com/colinhacks/zod |

> **Note on `quickjs-emscripten`:** Bundles the QuickJS JavaScript engine compiled to WebAssembly under the MIT license.  
> **Note on `cheerio`:** Unused dependency removed to eliminate all 9 transitive production advisories (`npm audit --omit=dev` reports 0 vulnerabilities).

Full copyright notices and license texts for installed packages are retained inside each package's directory under `node_modules/` and in transitive package metadata resolved by `package-lock.json`.

## Updating This File

Whenever a runtime dependency is added, upgraded, or removed, or whenever third-party provider source code is vendored or ported (such as MIT `webstreamr/webstreamr` or GPL-3.0-only `falsisdev/anthology` modules), add the upstream copyright notice, license identifier, source repository, and pinned commit hash to this file and update `config/provider-ledger.json`.

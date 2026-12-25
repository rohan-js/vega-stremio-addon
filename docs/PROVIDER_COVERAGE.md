# Provider Coverage Ledger

> **Generated file** — do not edit by hand. Source of truth: [`config/provider-ledger.json`](../config/provider-ledger.json). Regenerate with `npm run ledger:generate`.

- **Updated:** 2026-12-25
- **Total tracked entries:** 137
- **Integrated entries:** 4
- **Non-integrated / excluded entries:** 133

Counts reflect audited repository/source entries, **not** inflated upstream manifest totals or unverified claims.

## Summary by Status

| Status | Entries |
|---|---:|
| `integrated-native` | 4 |
| `integrated-sandbox` | 0 |
| `integrated-federation` | 0 |
| `degraded-health` | 0 |
| `excluded-adult` | 14 |
| `excluded-no-license` | 32 |
| `excluded-obfuscated` | 5 |
| `excluded-compiled-runtime` | 26 |
| `excluded-unavailable` | 5 |
| `excluded-credentials` | 10 |
| `excluded-unmoderated` | 1 |
| `excluded-out-of-scope` | 25 |
| `excluded-unverified` | 15 |

## Summary by Ecosystem

| Ecosystem | Entries |
|---|---:|
| `cloudstream` | 40 |
| `nuvio` | 25 |
| `other` | 25 |
| `stremio` | 14 |
| `vega` | 8 |
| `aniyomi` | 6 |
| `directory` | 5 |
| `mangayomi` | 4 |
| `skystream` | 4 |
| `native` | 2 |
| `sora` | 2 |
| `federation` | 1 |
| `miru` | 1 |

## Integrated Entries

| Repository | Ecosystem | License | Status | Provider IDs | Pins | Notes |
|---|---|---|---|---|---|---|
| https://archive.org/developers/ | `native` | `GPL-3.0-or-later` | `integrated-native` | `native.internet-archive` | — | Registered in src/providers/registry.ts (official public-domain/CC0 API, mock contract-tested; run npm run health:live to verify live reachability in your region). |
| https://images.nasa.gov | `native` | `GPL-3.0-or-later` | `integrated-native` | `native.nasa-images` | — | Registered in src/providers/registry.ts (official NASA Images API, mock contract-tested; run npm run health:live to verify live reachability in your region). |
| vkrml/multiscraper | `stremio` | `GPL-3.0-only` | `integrated-native` | `native.ms-dahmermovies` | `commit:85ca4b032492` | Ported dahmermovies.js cleanly (GPL-3.0-only, hardcoded TMDB key stripped, pure open-directory regex parser) in src/providers/native/multiscraper.ts. Remaining 26 scrapers excluded: 4 overlap with MIT webstreamr, 8 require cheerio, 14 depend on hardcoded keys/cookies/CAPTCHA/third-party decrypt APIs. |
| webstreamr/webstreamr | `stremio` | `MIT` | `integrated-native` | `native.vixsrc`, `native.rgshows` | `commit:720c9bb651a7` | Ported VixSrc and RgShows cleanly under MIT attribution in src/providers/native/webstreamr.ts (no cheerio, no IP spoofing, mock contract-tested; run npm run health:live to verify live reachability). Public endpoint webstreamr.hayd.uk remains deprecated. VidSrc (random IP spoofing/cheerio) and FourKHDHub/HDHub4u (cheerio/multi-hop redirects) are excluded. |

## All Tracked Entries

| Repository | Ecosystem | License | Status | Provider IDs | Checked | Pins | Reason |
|---|---|---|---|---|---|---|---|
| Kholbi/aniyomiext | `aniyomi` | `Apache-2.0` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 214 APK-only entries (38 NSFW); compiled Android runtime and adult content risk. |
| Kohi-den/extensions-source | `aniyomi` | `Apache-2.0` | `excluded-compiled-runtime` | — | 2026-12-25 | — | Archived May 2026 Kotlin source for Android APKs; non-GitHub APK index unverified. |
| punpunsx/aniyomi-extensions | `aniyomi` | `Apache-2.0` | `excluded-compiled-runtime` | — | 2026-12-25 | — | Stale 2024 fork of 217 APK-only entries (41 nsfw=1). |
| Sadwhy3/aniyomi-extensions | `aniyomi` | `Apache-2.0` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 217 legacy APK-only entries (41 nsfw=1); compiled Android runtime and adult content risk. |
| Secozzi/aniyomi-extensions | `aniyomi` | `Apache-2.0` | `excluded-compiled-runtime` | — | 2026-12-25 | — | Signed Android APK distribution (3 extensions: Jellyfin, Stremio, Torbox); compiled Android runtime out of scope. |
| almightyhak/aniyomi-anime-repo | `aniyomi` | `unknown` | `excluded-unavailable` | — | 2026-12-25 | — | Repository returned HTTP 404. |
| admknight/CloudstreamExtensions | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 543-row mirrored opaque mega-repo with 82 NSFW tokens; no license and compiled Android runtime. |
| CakesTwix/cloudstream-extensions-uk | `cloudstream` | `GPL-3.0-or-later` | `excluded-adult` | — | 2026-12-25 | — | 22 compiled .cs3 Ukrainian extensions including HentaiUkrProvider (NSFW). |
| codegeasse1/codegeasse-cloudstream-repos | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 34 .cs3 extensions including 10 tagged NSFW; no license and compiled Android runtime. |
| codegeasse1/hikari-extensions | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 205 Hikari records (96 .hiki + 109 .cs3) explicitly adult-heavy (cam/porn/hentai); custom runtime and no license. |
| ExtremeBoyGG/nonton-indo | `cloudstream` | `MIT` | `excluded-adult` | — | 2026-12-25 | — | 20 compiled .cs3 rows including unflagged adult Nekopoi/Hanime. |
| Faisal0786/Desi | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 43 builds-only .cs3 extensions, no detected LICENSE (README GPL claim), and default branch contains hidden unreferenced 18+.cs3. |
| HatsuneMikuUwU/AnimeX | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 17 compiled .cs3 rows including NSFW-marked NekopoiProvider; no license. |
| redowan99/Redowan-CloudStream | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 14 unique compiled .cs3 rows including 5 NSFW tvTypes mixed with mainstream. |
| TeKuma25/IndoStream | `cloudstream` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 27 builds-only .cs3 extensions including Minioppai/Nekopoi adult entries; no license. |
| animesfhd/cloudstream-extensions | `cloudstream` | `MIT` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 1 compiled .cs3 extension; requires Android CloudStream runtime. |
| aslafy-z/cloudstream-plugins | `cloudstream` | `MIT` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 8 compiled .cs3 French replay plugins (Widevine/Chromecast); requires Android CloudStream runtime. |
| aslamktnesla-coder/1cinevood- | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | Old renamed CloudStream Android app snapshot (2025-08); requires compiled Android runtime. |
| aslamktnesla-coder/CNCVerse-Cloud-Stream-Extension | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | Fork with ~24 Kotlin CloudStream extensions requiring compiled Android ART/CloudStream runtime. |
| Bnyro/GermanProviders | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 25 compiled .cs3 Kotlin extensions; no detected LICENSE file (README GPL claim). |
| byimam2nd/oce | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 9 builds-only .cs3 artifacts; no license and compiled Android runtime. |
| CranberrySoup/AniyomiCompatExtension | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 1 .cs3 wrapper downloading debug APK/Aniyomi extensions; nested Android-only supply chain. |
| DieGon7771/ItaliaInStreaming | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 25 compiled .cs3 Kotlin extensions; no detected LICENSE file (README GPL claim). |
| dipender98/Indflix | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 2 compiled .cs3 CloudStream extensions; requires Android ART/CloudStream runtime. |
| FlummoxGamer/FLUMMOX-Repo | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 2 compiled .cs3 Kotlin extensions (with telemetry claim); requires Android ART/CloudStream runtime. |
| Gian-Fr/ItalianProvider | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 2 published .cs3 extensions (many dormant modules); requires Android CloudStream runtime. |
| guilhermehanti/guirepo | `cloudstream` | `AGPL-3.0-only` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 33 native Kotlin .cs3 CloudStream extensions; AGPL-3.0-only is also incompatible with in-process GPL-3.0-or-later runtime. |
| kotlinsyd/plaviohd | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 46 compiled .cs3 extensions; no license and compiled Android runtime. |
| lawlietbr/lietrepo | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 12 compiled .cs3 pt-br rows; no license and compiled Android runtime. |
| Mamun015/mamun015-cloudstream-bdix | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 6 compiled .cs3 BDIX local-network-only extensions; requires Android CloudStream runtime. |
| manitux-app/cs-plugins | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 9 builds-only Turkish .cs3 rows; no license and compiled Android runtime. |
| mo7AmMeD64/cs-ar | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 36 compiled .cs3 extensions; no license and compiled Android runtime. |
| sagemoon1996/cloudstream-repo | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 7 compiled .cs3 extensions; no license and compiled Android runtime. |
| salmanbappi/cloudstream-extensions | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 3 stale status-3 BDIX .cs3 rows; no license and compiled Android runtime. |
| self-similarity/MegaRepo | `cloudstream` | `unlicensed` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 1 .cs3 MegaProvider bootstrapper that bulk-adds all 40 cs-repos entries (transitive trust/adult risk); compiled Android runtime. |
| Wiojelt/TurkSinema | `cloudstream` | `GPL-3.0-or-later` | `excluded-compiled-runtime` | — | 2026-12-25 | — | 118 unique compiled .cs3 rows (68 status 1, 50 status 3); requires Android CloudStream runtime. |
| sealinwater/north | `cloudstream` | `unlicensed` | `excluded-credentials` | — | 2026-12-25 | — | Private tracker .cs3 requiring UNIT3D token/credentials, TorrServer/auto-seeding and stealth proxy. |
| tOntOnbOuLii/GramFlix | `cloudstream` | `unlicensed` | `excluded-credentials` | — | 2026-12-25 | — | 24 compiled .cs3 rows plus *_auth.json credential-like files and adult-suspect AfterDarkGF entry. |
| RVRBEAST76/allforu-repo | `cloudstream` | `unknown` | `excluded-no-license` | — | 2026-12-25 | — | 50 builds-only .cs3 extensions under custom All Rights Reserved terms forbidding reuse; compiled Android runtime. |
| aslamktnesla-coder/TestPlugins | `cloudstream` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Generic CloudStream test skeleton with no license. |
| cs.eclipsia.dpdns.org | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Off-GitHub discovery target; not contacted. |
| disroot/FStream | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Off-GitHub discovery target (Disroot); not contacted. |
| errorcode26/Ayu-CloudStream-Games | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Discovery-only target; not GitHub-verified or contacted. |
| gitlab/tearrs-vietnamese | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Off-GitHub discovery target (GitLab); not contacted. |
| streamcraftlabs/cloudstream-plugin | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Discovery-only target; not GitHub-verified or contacted. |
| techtanic/SkillShare-Repo | `cloudstream` | `unknown` | `excluded-unverified` | — | 2026-12-25 | — | Discovery-only target; not GitHub-verified or contacted. |
| akashdh11/sky-universe | `directory` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | `commit:a0dc58f` | Meta index mega_repo.json listing 4 repos; directory only. |
| NuvioTR/nuvio-tr-repos | `directory` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Directory index (repos.json), not a provider repository. |
| recloudstream/cs-repos | `directory` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Python registry repos-db.json (40 entries); discovery directory only, no runnable providers. |
| schklom/tachi-ani-yomi-mihon-repos | `directory` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | README-only directory of Mihon/Aniyomi repositories; not executable. |
| unictoai/unictoos-apk | `directory` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Curated web index of manifests, not a provider source repository. |
| sooti/sootio-stremio-addon | `federation` | `MIT` | `excluded-unmoderated` | — | 2026-12-25 | `commit:0787286` | MIT Stremio addon v1.9.1 includes 7 debrid services and 14 torrent/usenet indexers; excluded from default under strict no-torrent/unmoderated policy. |
| m2k3a/mangayomi-extensions | `mangayomi` | `unknown` | `excluded-unavailable` | — | 2026-12-25 | — | Repository returned HTTP 404. |
| kashrtx/yomi-extensions | `mangayomi` | `Apache-2.0` | `excluded-unverified` | — | 2026-12-25 | — | Mixed Dart/JS repo (only 138 JS rows across manifests) with poor NSFW flagging; Dart rows are out of JS scope. |
| Mallyd11/mangayomi-anime-extensions | `mangayomi` | `Apache-2.0` | `excluded-unverified` | — | 2026-12-25 | — | Companion anime_index.json has 21 readable JS video rows (19 unflagged, 2 NSFW HentaiMama/Hanime); requires Mangayomi host API adapter and strict manual SFW audit. |
| Swakshan/mangayomi-swak-extensions | `mangayomi` | `Apache-2.0` | `excluded-unverified` | — | 2026-12-25 | — | 15 readable JS anime rows, but NSFW flags are unreliable (Sudatchi unflagged here vs nsfw=1 in Aniyomi); requires dedicated host adapter and manual SFW audit. |
| miru-2-0/repo | `miru` | `MIT` | `excluded-unverified` | — | 2026-12-25 | — | 16 bangumi JS extensions (all nsfw:false; sazkino missing declared license); requires dedicated Miru host adapter and per-extension SFW review. |
| https://archive.org/developers/ | `native` | `GPL-3.0-or-later` | `integrated-native` | `native.internet-archive` | 2026-12-25 | — | Registered in src/providers/registry.ts (official public-domain/CC0 API, mock contract-tested; run npm run health:live to verify live reachability in your region). |
| https://images.nasa.gov | `native` | `GPL-3.0-or-later` | `integrated-native` | `native.nasa-images` | 2026-12-25 | — | Registered in src/providers/registry.ts (official NASA Images API, mock contract-tested; run npm run health:live to verify live reachability in your region). |
| manitux-app/nuvio-plugins | `nuvio` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | No license and manifest exposes Erotik adult catalog. |
| manitux-app/nuvio-test-plugins | `nuvio` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | No license and exposes Erotik adult catalog. |
| ptmy53/nuvio-ptmy53 | `nuvio` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | 294-row multi-origin aggregator with no license, live TV entries, opaque multi-origin links, and explicit adult rarefilm Erotik catalog. |
| aslamktnesla-coder/nuvio-providers | `nuvio` | `GPL-3.0-or-later` | `excluded-credentials` | — | 2026-12-25 | — | GPL-3 fork of michat88/nuvio-providers (identical tip); 25/29 scripts embed 4 distinct API_KEY literals. Candidate only after sanitizing embedded keys. |
| D3adlyRocket/ShowboxTV | `nuvio` | `unlicensed` | `excluded-credentials` | — | 2026-12-25 | — | No license and fetches private tokens over plaintext HTTP from hardcoded LAN address (192.168.1.x:8080). |
| falsisdev/anthology | `nuvio` | `GPL-3.0-only` | `excluded-credentials` | — | 2026-12-25 | `commit:935d259c12fc` | Audited all 33 VOD bundles @ 935d259c: every bundle calls require(fs)/require(path) via shared helpers (incompatible with QuickJsSandbox), 30/33 embed hardcoded API keys, 7 require cheerio, and live/sports/M3U modules are excluded by policy. |
| adrianjael/pluggin-latino | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | No detected license, dormant (2026-05-05), Hermes-specific Promise bundles. |
| D3adlyRocket/Hindi-Nuvio | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | 14 entries (13 resolve, flixindia 404); readable local JS but no license. |
| D3adlyRocket/Nuvio-TV | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | 7 readable plugins, all redundant and unlicensed. |
| mo7AmMeD64/nuvio-plugins | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | No license, dormant (2026-11-05), Iraq-only focus and TMDB key material. |
| phuanh004/direct-streams-providers | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | No GitHub LICENSE; README claims MIT while package declares GPL. FlyStream requires companion browser cookies. |
| TheARCreactorGUY/Plugins | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | 15 readable QuickJS-friendly JS bundles (v3.10.0), but no license file; clean-room or permission only. |
| Wiojelt/Nuvio-Addons | `nuvio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | No detected LICENSE file (package says GPL3-only); cannot copy without clear license. |
| D3adlyRocket/Anime-Nuvio | `nuvio` | `unlicensed` | `excluded-obfuscated` | — | 2026-12-25 | — | No license, 9 entries (8 resolve, allanime broken path), and two obfuscated bundles. |
| F0Rextasy/bigbullapp-cs | `nuvio` | `MIT` | `excluded-obfuscated` | — | 2026-12-25 | — | 219-entry manifest (211 enabled), but sampled bundles use packed var _s=[[...]] obfuscation; separate live sports addon also excluded. |
| NuvioPlugin/All-in-One-Nuvio | `nuvio` | `unlicensed` | `excluded-obfuscated` | — | 2026-12-25 | — | No detected LICENSE despite README GPL claim; 51/66 bundles heavily _0x obfuscated. |
| NuvioPlugin/asura-providers | `nuvio` | `unlicensed` | `excluded-obfuscated` | — | 2026-12-25 | — | No license and all 17 providers are heavily obfuscated one-liners. |
| saimuelbr/saimuel-nuvio-repo | `nuvio` | `MIT` | `excluded-obfuscated` | — | 2026-12-25 | — | All 4 providers are heavily _0x obfuscated despite MIT LICENSE. |
| falsisdev/anthology-vessel | `nuvio` | `GPL-3.0-only` | `excluded-out-of-scope` | — | 2026-12-25 | — | 34 Vessel-native TS plugins targeting external oxc/rquickjs SDK; typed reference only, not Nuvio runtime. |
| nathanael540/nuvio-fontes-ptbr-plugin | `nuvio` | `GPL-3.0-or-later` | `excluded-unavailable` | — | 2026-12-25 | — | Tombstone repo: sole commit removed all code, providers, manifests and history. |
| phisher98/phisher-nuvio-providers | `nuvio` | `unknown` | `excluded-unavailable` | — | 2026-12-25 | — | Repository returned HTTP 404. |
| Abinanthankv/NuvioRepo | `nuvio` | `GPL-3.0-or-later` | `excluded-unverified` | — | 2026-12-25 | — | Archived GPL-3 repo (2026-03-05) with 10 readable esbuild CJS bundles needing Cheerio/axios shims; not integrated. |
| hihihihihiiray/nuvio-plugins | `nuvio` | `GPL-3.0-or-later` | `excluded-unverified` | — | 2026-12-25 | — | Archived GPL-3 repo (2026-09-12) with 18 readable plugins (some Buffer/Cheerio shims needed); not yet integrated or live-verified. |
| niakw/NiakVIO | `nuvio` | `GPL-3.0-or-later` | `excluded-unverified` | — | 2026-12-25 | — | 40 entries under GPL-3, but README reports 0 providers currently verified repaired end-to-end; Rarefilmm suspect brand requires SFW check. |
| phisher98/nuvio-providers | `nuvio` | `GPL-3.0-or-later` | `excluded-unverified` | — | 2026-12-25 | — | GPL-3 fork of yoruix/nuvio-providers (last commit 2025-12-31, 25 legacy Node/RN-style plugins); stale and not integrated. |
| Gujjugaming2k/letsstream2 | `other` | `unknown` | `excluded-credentials` | — | 2026-12-25 | — | Fork of chintan992 adding literal TMDB key to .env.example; rejected due to leaked credential. |
| Gujjugaming2k/site_scrap_mv | `other` | `unknown` | `excluded-credentials` | — | 2026-12-25 | — | 65 MB ops dump containing .enc blobs, token helpers and apparent hardcoded credentials; quarantined. |
| Gujjugaming2k/auto_embed | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy prototype without license; not a production provider. |
| Gujjugaming2k/hls-proxifier | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy HLS plumbing without license; not a production provider. |
| Gujjugaming2k/MoviesApi-scraper | `other` | `ISC` | `excluded-no-license` | — | 2026-12-25 | — | Old undocumented scraper package declaring ISC in package metadata with no GitHub license file. |
| Gujjugaming2k/nurlresolver-netlify | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy resolver prototype without license; not a production provider. |
| Gujjugaming2k/proxy-vidsrc-me | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy proxy prototype without license; not a production provider. |
| Gujjugaming2k/stream_vid_src | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy prototype without license; not a production provider. |
| Gujjugaming2k/v1d5rc-pr0xy | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy proxy prototype without license; not a production provider. |
| Gujjugaming2k/vidsrc_wasm | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy VidSrc prototype without license; not a production provider. |
| Gujjugaming2k/vidsrc-api-js | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy VidSrc prototype without license; not a production provider. |
| Gujjugaming2k/vidsrc.ts | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Legacy VidSrc prototype without license; not a production provider. |
| vkrml/ScarperApi | `other` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Unlicensed Next.js scraper SaaS with Firebase/Neon auth and 22 endpoints; reference only. |
| 0mamiis/lanettirr | `other` | `GPL-3.0-or-later` | `excluded-out-of-scope` | — | 2026-12-25 | — | Self-hosted VOD/live/torrent/debrid platform requiring Node+Java+Android D8 and FFmpeg; not a drop-in JS provider. |
| dtankdempsey2/Providra | `other` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Android beta APK converter (Stremio/Nuvio to Syncler); not a provider archive. |
| falsisdev/anthology-dav | `other` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Archived Go 1.24+ virtual WebDAV/HLS proxy; not JS. |
| Gujjugaming2k/MediaVanced | `other` | `Apache-2.0` | `excluded-out-of-scope` | — | 2026-12-25 | — | Python parser collection; reference only, not a JS provider. |
| Gujjugaming2k/moviebox-api | `other` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unlicense Python wrapper for MovieBox metadata/downloads, not a JS provider. |
| Gujjugaming2k/TestPlayer | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | 32-line player demo, not a provider. |
| Gujjugaming2k/TS-JioTV | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Old PHP JioTV grabber, not a JS VOD provider. |
| Gujjugaming2k/VFlixWebP | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Opaque ZIP archive, not a source provider repository. |
| qweadsf/cue-interview-copilot | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unrelated tool, not a media provider repository. |
| qweadsf/The-Log-Analyzer | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unrelated tool, not a media provider repository. |
| qweadsf/web-encryption-tool | `other` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unrelated tool, not a media provider repository. |
| vkrml/original-utilities | `other` | `unlicensed` | `excluded-out-of-scope` | — | 2026-12-25 | — | Covers 10 original vkrml playlist/utility repos (Clone_Mongo, DB_Compass, DockerMaker, IPTV*, SPEC, UPLOADer); no license and not provider sources. |
| akashdh11/skystream-plugins | `skystream` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:6cf3f29` | 4 JS + .sky bundles (4K HD, HDHub4U, Movies Drive, YTS); no license. |
| arranoust/MiraiExt-SkyStream | `skystream` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:cdd3b45` | 6 JS + .sky entries including unmoderated Torrentio; Turnstile/geo issues and no license. |
| likhithkrishna1103-tech/Hindmovie | `skystream` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:5c94a2c` | 23 mixed entries including Live Sports and YouTube; no license. |
| Skywave22/TJ-Plugins | `skystream` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:484b823` | 32 plain JS plugin.js entries (strongest SkyStream shape) but no license; not copyable. |
| alexrica/sora-modules | `sora` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:31df608` | Single JKanime module + resolvers; no license and stale (2026-06-10). |
| Dorian6005/sora-animeworld-module | `sora` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:fb28e80` | 2 bare JS Sora modules (AnimeWorld, Internet Archive); no license, reference only. |
| Gujjugaming2k/hentaistream-addon | `stremio` | `unknown` | `excluded-adult` | — | 2026-12-25 | — | Explicit adult anime fork with tracked public .env; strictly excluded and quarantined. |
| Gujjugaming2k/Stremio | `stremio` | `unlicensed` | `excluded-adult` | — | 2026-12-25 | — | Shell launcher embeds apparent base64 Telegram bot token/channel and launches an adult addon; quarantined. |
| Gujjugaming2k/SelfStream | `stremio` | `ISC` | `excluded-credentials` | — | 2026-12-25 | — | Fork of piholo/SelfStream (ISC in package.json, no GitHub LICENSE); embeds base64 TMDB key and public Vercel probe returned empty streams. |
| Gujjugaming2k/Telegram-Stremio | `stremio` | `GPL-3.0-or-later` | `excluded-credentials` | — | 2026-12-25 | — | Python/FastAPI Telegram streaming backend requiring bot credentials and payment operations; sidecar out of JS runtime scope. |
| Gujjugaming2k/Telegram-Stremio_VFLIXPrime | `stremio` | `GPL-3.0-or-later` | `excluded-credentials` | — | 2026-12-25 | — | Python/FastAPI Telegram streaming backend requiring bot credentials and payment operations. |
| Gujjugaming2k/animestream-addon | `stremio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Unmodified fork of Zen0-99 repository with no license. |
| Gujjugaming2k/moviebox-addons-stremio | `stremio` | `unknown` | `excluded-no-license` | — | 2026-12-25 | — | Original TS Stremio addon; package.json declares MIT but no root GitHub LICENSE file exists, and no public manifest was found. |
| Gujjugaming2k/stremio-addon | `stremio` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Fork of CodeyHarsh VidKing Puppeteer private addon with no license. |
| Gujjugaming2k/vega-stremio-addon | `stremio` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unmodified upstream fork with no unique provider value. |
| vkrml/Telegram-Stremio | `stremio` | `GPL-3.0-or-later` | `excluded-out-of-scope` | — | 2026-12-25 | — | Links4U Archive rebrand that deletes Stremio routes; not a Stremio provider. |
| qweadsf/vega-stremio-addon | `stremio` | `unknown` | `excluded-unavailable` | — | 2026-12-25 | `commit:771dfba0` | Old app fork with nested legacy add-on; only unique commit is a broken Vercel rewrite, and legacy loader uses unpinned Node vm execution. Target repo is rohan-js/vega-stremio-addon. |
| Gujjugaming2k/webstreamr | `stremio` | `MIT` | `excluded-unverified` | — | 2026-12-25 | — | MIT fork of archived webstreamr/webstreamr adding configured manifest VFlixPrime 0.58.7; public host deprecated, not ported yet. |
| vkrml/multiscraper | `stremio` | `GPL-3.0-only` | `integrated-native` | `native.ms-dahmermovies` | 2026-12-25 | `commit:85ca4b032492` | Ported dahmermovies.js cleanly (GPL-3.0-only, hardcoded TMDB key stripped, pure open-directory regex parser) in src/providers/native/multiscraper.ts. Remaining 26 scrapers excluded: 4 overlap with MIT webstreamr, 8 require cheerio, 14 depend on hardcoded keys/cookies/CAPTCHA/third-party decrypt APIs. |
| webstreamr/webstreamr | `stremio` | `MIT` | `integrated-native` | `native.vixsrc`, `native.rgshows` | 2026-12-25 | `commit:720c9bb651a7` | Ported VixSrc and RgShows cleanly under MIT attribution in src/providers/native/webstreamr.ts (no cheerio, no IP spoofing, mock contract-tested; run npm run health:live to verify live reachability). Public endpoint webstreamr.hayd.uk remains deprecated. VidSrc (random IP spoofing/cheerio) and FourKHDHub/HDHub4u (cheerio/multi-hop redirects) are excluded. |
| Hasan5858/vega-provider | `vega` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Personal Vega format fork; unverified and no license. |
| vega-org/plugins | `vega` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:46852eb7b8bf` | Five official self-hosted/personal plugins (NASA Video Archive, Jellyfin/Emby, Plex, WebDAV/Local Share, Internet Archive); no repo license file detected. |
| vertex2029/vertex-providers | `vega` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | — | Claimed auto-synced Vega mirror; unverified and no license for GPL reuse. |
| Zenda-Cross/vega-providers | `vega` | `unlicensed` | `excluded-no-license` | — | 2026-12-25 | `commit:2a789ab4924f`, `legacyAprilSnapshot:9c55d5a4c502` | No LICENSE file (legacy snapshots also carried embedded credentials and stale anti-bot cookies); vega-org/vega-providers redirects here. Separate manifest-nsfw.json is never fetched. |
| Gujjugaming2k/vega-app | `vega` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | — | Unmodified upstream mobile app fork with no unique provider value. |
| vega-org/providers-template | `vega` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | `commit:f0e4f3d31dfb` | Provider authoring and build template, not a runnable provider archive. |
| vega-org/vega-app | `vega` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | `commit:124b885980c9` | Mobile client application (v6.0.1 live), not a provider source repository. |
| vega-org/vega-desktop | `vega` | `unknown` | `excluded-out-of-scope` | — | 2026-12-25 | `commit:cecd7cd61fec` | Desktop client application (v3.1.0 live), not a provider source repository. |

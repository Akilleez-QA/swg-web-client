# Test Coverage Map

This contributor map organizes all **402** `test/*.test.js` suites in `Akilleez-QA/swg-web-client` by subsystem.
All suites run strictly CPU-only via Node.js `>=24` with synthetic fixtures and loopback services (no game archives or GPU required; `test/terrain-oracle.test.js` skips native checks when no local installation is set).

For command flags, diagnostic CLIs, and loopback benchmark figures, see [TESTING-AND-BENCH.md](TESTING-AND-BENCH.md).
Related docs: [ARCHITECTURE-64BIT.md](ARCHITECTURE-64BIT.md), [NATIVE.md](NATIVE.md), [NATIVE-MODULES.md](NATIVE-MODULES.md), [SECURITY-ISOLATION.md](SECURITY-ISOLATION.md), [WASM64-FLYWHEEL.md](WASM64-FLYWHEEL.md), [PARITY.md](PARITY.md), and the root [README.md](../README.md).

## Running Suites

```sh
export CUDA_VISIBLE_DEVICES=""
export HIP_VISIBLE_DEVICES=""
export LIBGL_ALWAYS_SOFTWARE=1
export __GLX_VENDOR_LIBRARY_NAME=mesa

# Full repository run (see package.json)
npm test

# Single suite or glob
node --test test/native-route-security.test.js
node --test --test-isolation=none test/udp-relay*.test.js
```

## Area Summary

| Area | Suites | Primary Focus |
| --- | ---: | --- |
| [Gateway and Security](#gateway-and-security) | 28 | Loopback `/native/` gateway, headers, CLI matrix, schemas, `OWN` assets, static/upgrade fuzzing |
| [Archive and Config](#archive-and-config) | 37 | TOC/TRE archives, Range serving, pins, HD tiers, artwork updates, optional profiles, config matrices |
| [Boot and Profile](#boot-and-profile) | 17 | Boot lifecycle, Memory64 prefix detection, `SWGUSERFS`/`IDBFS`, telemetry, editions |
| [Native Modules and Render Graph v4](#native-modules-and-render-graph-v4) | 33 | `public/native/*.mjs`, API locks, v2/v3/v4 render graphs, culling, haptics, PBR, VRAM budgets |
| [Audio and Mirror Parity](#audio-and-mirror-parity) | 5 | EFX-to-WebAudio zones, route parity, `GameAudio` contract, 21 normalized mirror pairs |
| [UDP Relay and Coverage](#udp-relay-and-coverage) | 13 | Loopback/RFC 1918 UDP relay, fuzzing, metrics, transfer coverage counters |
| [Flywheel and Tooling](#flywheel-and-tooling) | 27 | Evaluator (`--test-concurrency=12`), doctor, activity reports, remote locks, scripts/summaries, docs sync, hygiene |
| [Parity Protocol, Models and Fuzz](#parity-protocol-models-and-fuzz) | 54 | `lib/parity/` message codecs, controllers, UI mediators, terrain math, and audit fuzzers |
| [Legacy UI](#legacy-ui) | 99 | WebGL 2 client UI, Rori exhibit, terrain/water, materials/DDS, portals, parity |
| [Wave 5 Audit and Fuzz Suites](#wave-5-audit-and-fuzz-suites) | 89 | Deep fuzz, residual security, display counter, and roundtrip suites (`f5-*`, `native-screen-stats`) |
| **Total** | **402** | **All `test/*.test.js` suites verified present** |

## Gateway and Security

Loopback HTTP gateway routing, strict security/isolation headers, CLI flags/shutdown, JSON API schemas, `OWN` asset enforcement, static/upgrade/protocol fuzzing, and offline preview gating. (**28** suites)

| Suite | Coverage |
| --- | --- |
| `test/f5-459-server-tools-deep-audit.test.js` | Server `/api/enter` lockout race, `O_NONBLOCK` FIFO guards, fatal UTF-8, and tool caps |
| `test/native-api-schemas.test.js` | Exact JSON schemas across all 4 `/native/*.json` APIs |
| `test/native-app.test.js` | `/native/` enablement, allow-listing, security headers, and route contracts |
| `test/native-audioworklet-headers.test.js` | COOP/COEP/CORP and CSP headers for AudioWorklet / WASM workers |
| `test/native-concurrency-smoke.test.js` | Parallel request storm invariants across `/native/` routes |
| `test/native-error-sanitization.test.js` | Error sanitization and `nativeHeaders()` on uncaught `/native/*` `500` responses |
| `test/native-gateway-headers-matrix.test.js` | Dynamic `OWN` map discovery and response-header matrix |
| `test/native-hd-env-cfg-isolation.test.js` | HD environment cfg isolation and optional profile gating |
| `test/native-legacy-static-boundary.test.js` | Legacy static allow-list, MIME types, and traversal guards |
| `test/native-own-assets.test.js` | `OWN` entries in `lib/native-app.js` backed by regular `public/` files |
| `test/native-pins-security.test.js` | `parsePins()` schema validation and bounds/DoS hardening |
| `test/native-preview-only-matrix.test.js` | Offline `--preview-only` route and WebSocket denial matrix |
| `test/native-route-security.test.js` | Loopback peer, `Host`, `Origin`, `Sec-Fetch-Site`, method, and traversal guards |
| `test/native-server-cli-matrix.test.js` | `server.js` CLI flags and graceful `SIGTERM`/`SIGINT` shutdown matrix |
| `test/native-server-concurrency-stress.test.js` | Aborted app-file stream cleanup via `pipeline()` and concurrent gateway stress |
| `test/native-server-isolation.test.js` | Strict COOP/COEP separation between `/native/*` and legacy routes |
| `test/native-server-protocol-edge.test.js` | Gateway HTTP protocol parsing and malformed-request edge cases |
| `test/native-server-static-fuzz.test.js` | `readConfinedFile()` confinement, `O_NOFOLLOW`, and duplicate `Host` `400` fuzzing |
| `test/native-server-upgrade-edge.test.js` | WebSocket upgrade header and framing edge rejections |
| `test/native-snapshot.test.js` | Boot snapshot consistency and cfg contents for concurrent readers |
| `test/native-startup-flags.test.js` | `SWG_NATIVE_PRESENT`, `entry`, `indices.json` fail-closed, CLI precedence, and `--preview-only` startup flags |
| `test/native-status-and-diag-edge.test.js` | Status lifecycle edge cases across edition switch and cfg rotation |
| `test/native-status.test.js` | Read-only `GET /native/status.json` contract and 404 gating |
| `test/native-ui-shell-contract.test.js` | `public/native/index.html` and `native.css` DOM/CSS shell contract |
| `test/native-win32gdi-bigint-contract.test.js` | Win32 GDI 64-bit `BigInt` handle contract guard |
| `test/preview-only.test.js` | Offline `--preview-only` gateway blocking live server connections |
| `test/public-js-audit.test.js` | Static security and boundary audit across `public/` JavaScript files |
| `test/remaining-lib-adversarial.test.js` | Adversarial input coverage across remaining `lib/` helper modules |

## Archive and Config

TOC/TRE reading, HTTP range-serving, pin generation, edition config matrices, managed HD tiers, artwork updates, optional HD environment profiles, and historical/preview cfg boundaries. (**37** suites)

| Suite | Coverage |
| --- | --- |
| `test/check-release-artwork.test.js` | Release artwork verification CLI (`tools/check-release-artwork.mjs`) |
| `test/export-native-artwork.test.js` | Native artwork export CLI (`tools/export-native-artwork.mjs`) |
| `test/f5-393-hd-index-fuzz.test.js` | HD archive index offset, bounds, and size fuzzing |
| `test/f5-423-latest-fork-main-fuzz.test.js` | Regression fuzzing across fork-main native and artwork changes |
| `test/f5-439-artwork-and-configured-fuzz.test.js` | Artwork feed/store BOM, `AbortSignal`, `Content-Length`, and canonical JSON fuzzing |
| `test/f5-450-hd-materials-profile-fuzz.test.js` | HD materials/terrain shader scan, retry, and streaming cap fuzzing |
| `test/fuzz-native-release-artwork.test.js` | Adversarial fuzzing of `lib/native-release-artwork.js` |
| `test/game-files.test.js` | TOC/TRE archive verification, folder selection, and worker switching |
| `test/generate-native-pins.test.js` | Deterministic `indices.json` pin generation and base-row preservation |
| `test/hd-library.test.js` | Managed HD library tier totals, verification, and CLI helpers |
| `test/hd-model-packs.test.js` | HD model packs wave2_geom 01-06: release pins, all-or-none mounting, plain missing/changed notices, set size |
| `test/hd-loose-optional.test.js` | The seven fixed HD loose files are optional: absent ones are skipped, changed ones refused, the pin tool does not demand them |
| `test/historical.test.js` | Historical edition gating to archival scene data and artwork |
| `test/index-release-artwork.test.js` | Release artwork indexing CLI (`tools/index-release-artwork.mjs`) |
| `test/native-archive-manifest-fuzz.test.js` | Archive manifest schema, pin, and loose-entry fuzzing |
| `test/native-archive-protocol-edge.test.js` | HTTP `Range` boundary, malformed, multi-range, and protocol edge cases |
| `test/native-archive-ranges.test.js` | `X-SWG-Archive: range-v1`, 206/416/409/404, and 512 KiB ceiling |
| `test/native-artwork-notice.test.js` | `artworkNotice()` safe formatting of `X-SWG-Artwork*` headers |
| `test/native-artwork-publisher.test.js` | Artwork feed publisher workflow and integrity checks |
| `test/native-artwork.test.js` | Native artwork store and selection loading |
| `test/native-cfg-and-args-edge.test.js` | Canonical cfg list and launch-arg immutability checks |
| `test/native-config-matrix.test.js` | `historical` vs. `hd` config matrices and HD args without `@nextgen.cfg` |
| `test/native-edition-config-fuzz.test.js` | Edition switching and config snapshot fuzzing |
| `test/native-environment.test.js` | `environmentPreset()` / `environmentProfiles()` shader-marker gating |
| `test/native-game-files-api-fuzz.test.js` | `GameFiles` API validation and edge fuzzing |
| `test/native-hd-programs.test.js` | Reviewed GL07 shader programs reach Memory64 and stay out of Historical |
| `test/native-historical-edge.test.js` | Stock-only filtering and null-priority pin edge cases |
| `test/native-historical-isolation-fuzz.test.js` | Seeded fuzzing of Historical config isolation |
| `test/native-historical.test.js` | Historical SKU catalog numbering and native search priorities |
| `test/native-pins.test.js` | Archive and loose-file pin updates with Memory64 registration |
| `test/native-release-artwork.test.js` | Release artwork validation and canonical metadata rules |
| `test/native-stock-mjs-contract.test.js` | `public/native/stock.mjs` shared Historical filter contract |
| `test/native-stock-terrain.test.js` | Stock terrain exclusion and Historical isolation |
| `test/native-terrain-launch.test.js` | `/native/#graphics` one-launch terrain/materials profile staging |
| `test/native-v29-boundary.test.js` | 36-shard HD overlay and root loose-file priority boundary checks |
| `test/native-v29-preview-cfg.test.js` | Preview cfg size, SHA-256, priority bands, and uniqueness |
| `test/stage-release-artwork.test.js` | Release artwork staging CLI (`tools/stage-release-artwork.mjs`) |

## Boot and Profile

Native boot orchestration, Memory64 addressing and prefix detection, per-edition `SWGUSERFS`/`IDBFS` profile isolation, telemetry, and edition switching. (**17** suites)

| Suite | Coverage |
| --- | --- |
| `test/editions.test.js` | Edition API worker swap, key retirement, and persistence |
| `test/native-adapter.test.js` | Boot-only missing-archive detection and broken-binding rejection |
| `test/native-boot-errors.test.js` | Boot failure paths, isolation gating, and clean telemetry finalization |
| `test/native-boot-lifecycle-edge.test.js` | Dual `/swg` and `/profile-<ns>` isolation across sequential boots |
| `test/native-boot-race.test.js` | Edition-switch race guard before restoration and client start |
| `test/native-boot-telemetry.test.js` | Boot stage timing schema and metadata allow-listing |
| `test/native-full-boot-smoke.test.js` | End-to-end synthetic boot smoke checks with pinned loose roots |
| `test/native-harness-ptr64.test.js` | Rejects signed 32-bit right shifts on 64-bit module pointers |
| `test/native-launch.test.js` | Edition, namespace, filename, and argv launch contract |
| `test/native-memory64.test.js` | High-bit address preservation across Memory64 heap growth |
| `test/native-pins-to-boot-e2e.test.js` | Synthesize -> pins -> gateway boot -> Range -> Memory64 flow |
| `test/native-profile-lifecycle.test.js` | Per-edition `SWGUSERFS` / `IDBFS` lifecycle and cleanup |
| `test/native-profile-namespace-edge.test.js` | `profileNamespace` determinism, format, and collision resistance |
| `test/native-profile-reserved.test.js` | Edition-specific reserved cfg root names during profile restore |
| `test/native-viewport.test.js` | Native canvas and `#stage` viewport sizing contract |
| `test/native-width-fuzz.test.js` | Adversarial WebAssembly prefix fuzzing for `lib/native-width.js` |
| `test/native-width.test.js` | `importsSharedMemory64()` prefix detection and memory-section checks |

## Native Modules and Render Graph v4

Browser-safe `public/native/*.mjs` modules, `/native/*.mjs` route parity, API locks, render graph v2/v3/v4 validators and manifest locks, frustum/Hi-Z culling, haptics, PBR profiles, VRAM budgets, and screenshots. (**33** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-esm-soak-and-isolation.test.js` | Repeated ESM import soak and global-state isolation across `public/native/*.mjs` |
| `test/native-frustum-hiz-cull.test.js` | Frustum plane extraction and Hi-Z culling contract |
| `test/native-frustum-hiz-edge.test.js` | Degenerate sphere, point, NaN, and infinity culling sweeps |
| `test/native-frustum-hiz-route.test.js` | `/native/native-frustum-hiz-cull.mjs` route isolation and parity |
| `test/native-haptics-bridge.test.js` | Emscripten haptics bridge metadata contract |
| `test/native-haptics-readpads-guard.test.js` | Defensive `readPads` type and error handling |
| `test/native-haptics-stress.test.js` | Rapid alternating rumble calls and degenerate-pad stress tests |
| `test/native-haptics.test.js` | Gamepad rumble magnitude clamping, duration bounds, and lifecycle |
| `test/native-modules-adversarial-fuzz.test.js` | Adversarial input fuzzing across `public/native/*.mjs` helpers |
| `test/native-modules-api-lock.test.js` | Locked public-API export snapshot across `public/native/*.mjs` |
| `test/native-modules-browser-safe.test.js` | Browser-safe ESM scanning across `public/native/*.mjs` |
| `test/native-modules-check.test.js` | CLI args, `OWN` audit, and `--strict` checks for `native-modules-check.mjs` |
| `test/native-pbr-profile-route.test.js` | `/native/native-pbr-profile.mjs` route isolation and parity |
| `test/native-pbr-profile.test.js` | PBR profile constants and texture-stem normalization |
| `test/native-remaining-modules-fuzz.test.js` | Fuzzing across `audio-zones`, `boot`, `native-coverage`, `rori-editions`, and pin CLI |
| `test/native-render-graph-slots-edge.test.js` | Edge cases for render-graph v2 `validatePassBindings()` |
| `test/native-render-graph-slots-route.test.js` | `/native/native-render-graph-slots.mjs` route isolation and parity |
| `test/native-render-graph-slots.test.js` | Render graph v2 slot registry and frozen hardware tables |
| `test/native-render-graph-summary.test.js` | CLI args, Markdown/JSON output, `--preset`, and `--check` |
| `test/native-render-graph-v3-manifest-lock.test.js` | Full-manifest regression lock for `render-graph-v3.mjs` |
| `test/native-render-graph-v3-route.test.js` | `/native/native-render-graph-v3.mjs` route isolation and parity |
| `test/native-render-graph-v3-v4-delta.test.js` | Verified schema, slot, and VRAM delta between v3 and v4 render graphs |
| `test/native-render-graph-v3.test.js` | Schema `3.0.0` metadata, limits, and `validateGraphV3()` |
| `test/native-render-graph-v4-dag.test.js` | DAG acyclicity, topological order, and pass dependency checks for v4 |
| `test/native-render-graph-v4-full-manifest-lock.test.js` | Full-manifest lock for `render-graph-v4.mjs` |
| `test/native-render-graph-v4-fuzz.test.js` | Single-field mutation fuzzing across all 23 v4 passes |
| `test/native-render-graph-v4-route.test.js` | `/native/native-render-graph-v4.mjs` route isolation and parity |
| `test/native-render-graph-v4-ubo-layout.test.js` | `std140` UBO slot, byte-size, and stage-disjoint ownership checks for v4 |
| `test/native-render-graph-v4.test.js` | Schema `4.0.0` metadata, limits, and `validateGraphV4()` (`0` warnings) |
| `test/native-render-graph-validators-fuzz.test.js` | Adversarial mutation fuzzing of v2/v3/v4 validators |
| `test/native-screenshots-edge.test.js` | Control chars, Unicode, length bounds, and null-byte path checks |
| `test/native-screenshots.test.js` | Bounded capture ring path validation and download hook |
| `test/native-vram-budgets.test.js` | Preset VRAM target sums and budget invariants across `1080p`/`1440p`/`4k` |

## Audio and Mirror Parity

EFX-to-WebAudio zone mapping, its `/native/` route, numeric/input hardening, `GameAudio` contract, and normalized mirror-pair layout parity. (**5** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-audio-mirror-parity.test.js` | Normalized mirror-pair layout parity (21 known pairs: 20 functional + 1 comment-only) |
| `test/native-audio-zones-and-pbr-edge.test.js` | NaN, infinity, negative, and malformed input edge cases for audio zones & PBR |
| `test/native-audio-zones-route.test.js` | `/native/native-audio-zones.mjs` route isolation and parity |
| `test/native-audio-zones.test.js` | Browser-safe EFX-to-WebAudio zone mapping (`public/native/audio-zones.mjs`) |
| `test/native-gameaudio-contract.test.js` | Companion `GameAudio` contract checks for mirror-pair parity |

## UDP Relay and Coverage

Loopback/RFC 1918 UDP relay filtering, framing fuzz tests, detached relay metrics, `udp-stats.json`, and archive transfer coverage counters. (**13** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-coverage-edge.test.js` | Coverage count/length bounds, injection, and leak guards |
| `test/native-coverage.test.js` | Transfer coverage counters isolated from status and UDP stats |
| `test/native-udp-relay-adversarial-fuzz.test.js` | Adversarial WebSocket/UDP framing and address fuzzing |
| `test/native-udp-relay-bounds.test.js` | IPv4-mapped IPv6, broadcast, multicast, CGNAT, and link-local rejection |
| `test/native-udp-relay-leak-fix.test.js` | Bare TCP FIN cleanup, close+FIN idempotency, and reject+RST regression checks |
| `test/native-udp-stats-edge.test.js` | Counter normalization and NaN/negative/overflow clamping on `udp-stats.json` |
| `test/native-udp-stats.test.js` | `GET /native/udp-stats.json` schema and preview-mode 404 gating |
| `test/udp-relay-fuzz.test.js` | Framing fuzz tests and allow-list boundary checks |
| `test/net06-farewell.test.js` | the relay sends the held SOE Terminate on tab close, reload or crash (grace for a returning connection), never twice |
| `test/mac-review-relay.test.js` | MAC review 3/4: queued datagrams are re-checked against a withdrawn approval; an unwritten verdict is sent once the page reads again |
| `test/udp-relay-metrics.test.js` | Detached snapshot and zero-initialized relay counters |
| `test/udp-relay-strict-ip.test.js` | Canonical dotted-quad loopback/RFC 1918 IPv4 enforcement |
| `test/udp-relay.test.js` | Loopback and private IPv4 relay session handling |

## Flywheel and Tooling

Evaluator, health doctor, activity timeline/graphic, remote push locks, shipping guards, history/repo summaries, `package.json` script contracts, loopback diagnostics/benchmarks, docs sync, and automated hygiene tests. (**27** suites)

| Suite | Coverage |
| --- | --- |
| `test/cli-tools-adversarial.test.js` | Adversarial CLI argument and error-handling fuzzing across `tools/*.mjs` |
| `test/flywheel-activity.test.js` | Development activity timeline report and offline SVG graphic (`flywheel-activity.mjs`, `activity-graphic.mjs`) |
| `test/flywheel-doctor.test.js` | Node version, remote locks, `OWN` assets, forbidden tokens, and syntax checks |
| `test/flywheel-eval.test.js` | Evaluator CLI flags, `--test-concurrency=12`, four-gate runner, and scorecard generation |
| `test/flywheel-remotes.test.js` | `origin=no_push` and `fork` push URL safety (`tools/flywheel-remotes.mjs`) |
| `test/flywheel-ship.test.js` | Preflight, rebase, and fast-forward shipping guard logic |
| `test/flywheel-summary.test.js` | History JSONL parsing, delta formatting, and Markdown summary output |
| `test/flywheel-tools-cli.test.js` | CLI flag and smoke checks across the flywheel tool scripts |
| `test/native-bench-edge.test.js` | `native-bench` CLI bounds, JSON schema, and zero-leak edge tests |
| `test/native-bench.test.js` | Loopback micro-benchmark args, quantile/throughput math, and `--json` output |
| `test/native-cli-error-paths.test.js` | Exit codes and sanitized error paths across native CLIs |
| `test/native-diag-and-bench-adversarial.test.js` | Adversarial bounds, URL, and JSON tests for `native-diag` and `native-bench` |
| `test/native-diag.test.js` | Loopback-only diagnostic URL validation, formatting, and exit codes |
| `test/native-docs-links-and-hygiene.test.js` | UTF-8, relative link resolution, and host-path/email/credential hygiene for `docs/*.md` |
| `test/native-docs-routes-sync.test.js` | Sync check between `OWN` routes, `public/native/*.mjs`, and docs |
| `test/native-docs-scripts-sync.test.js` | Sync check between `package.json` `flywheel*`/`native:*` scripts and docs |
| `test/native-flywheel-doctor-summary-fuzz.test.js` | Fuzzing for `flywheel-doctor` and `flywheel-summary` |
| `test/native-flywheel-guards.test.js` | Strict remote-guard rejections (case, whitespace, duplicate URLs) |
| `test/native-flywheel-remotes-fuzz.test.js` | Adversarial remote URL and lock checks for `flywheel-remotes` |
| `test/native-flywheel-ship-conflicts.test.js` | Rebase conflict and abort handling for `flywheel-ship` |
| `test/native-flywheel-tools-fuzz.test.js` | Argument, config, and report fuzzing across flywheel CLIs |
| `test/native-fork-code-hygiene.test.js` | Zero host paths or credential prefixes in `public/native/`, `lib/`, and `tools/` |
| `test/native-package-scripts.test.js` | `package.json` scripts and `tools/*.mjs` contract checks |
| `test/native-presentation.test.js` | Offline stalled gameplay presentation diagnostic (`tools/check-native-presentation.mjs`) |
| `test/native-read-only-clis.test.js` | Zero-mutation verification across read-only diagnostic/audit CLIs |
| `test/native-repo-summary.test.js` | `tools/native-repo-summary.mjs` CLI and `npm run native:summary` output checks |
| `test/native-source-held-hygiene.test.js` | Hygiene checks on `native/source/` and `native/HELD.md` |

## Parity Protocol, Models and Fuzz

Protocol message codecs, wave controllers, baselines, UI mediators, terrain/space math, and audit fuzz suites for `lib/parity/` and `lib/terrain/`. (**54** suites)

### Protocol Messages & Wave Controllers (27)

`test/parity-character-messages.test.js`, `test/parity-chat-room-messages.test.js`, `test/parity-chat-social-messages.test.js`, `test/parity-chat-voice-messages.test.js`, `test/parity-client-misc-messages.test.js`, `test/parity-client-request-messages.test.js`, `test/parity-combat-messages.test.js`, `test/parity-controller-messages.test.js`, `test/parity-controller-wave2.test.js`, `test/parity-controller-wave3.test.js`, `test/parity-controller-wave4.test.js`, `test/parity-controller-wave5.test.js`, `test/parity-controller-wave6.test.js`, `test/parity-controller-wave7.test.js`, `test/parity-core-world-messages.test.js`, `test/parity-crafting-buff-messages.test.js`, `test/parity-economy-messages.test.js`, `test/parity-environment-messages.test.js`, `test/parity-galaxy-messages.test.js`, `test/parity-group-quest-messages.test.js`, `test/parity-hud-messages.test.js`, `test/parity-login-central-messages.test.js`, `test/parity-login-session-messages.test.js`, `test/parity-mail-misc-messages.test.js`, `test/parity-space-messages.test.js`, `test/parity-trade-messages.test.js`, `test/parity-tutorial-holocron-messages.test.js`

### Baselines, Mediators, Math & Archive Codecs (22)

`test/parity-combat-state-rules.test.js`, `test/parity-gameplay-workflows.test.js`, `test/parity-ground-kinematics.test.js`, `test/parity-iff-format-helpers.test.js`, `test/parity-index.test.js`, `test/parity-object-baselines-ext.test.js`, `test/parity-object-baselines-ship.test.js`, `test/parity-object-baselines.test.js`, `test/parity-protocol-simulator.test.js`, `test/parity-radial-examine-models.test.js`, `test/parity-space-flight-math.test.js`, `test/parity-sui-page-model.test.js`, `test/parity-swg-archive-codecs.test.js`, `test/parity-terrain-flora-water.test.js`, `test/parity-terrain-math.test.js`, `test/parity-ui-mediators-space-custom.test.js`, `test/parity-ui-mediators-tier6.test.js`, `test/parity-ui-mediators-wave2.test.js`, `test/parity-ui-mediators.test.js`, `test/parity-world-bridge.test.js`, `test/parity-world-entity-store.test.js`, `test/parity-world-tier0.test.js`

### Parity Audit & Fuzz Suites (5)

`test/fuzz-parity-combat-messages.test.js`, `test/fuzz-parity-math-rules-audit.test.js`, `test/fuzz-parity-sibling-decoders.test.js`, `test/fuzz-parity-ui-models-and-terrain-audit.test.js`, `test/fuzz-parity-wave2-7-audit.test.js`

## Legacy UI

Existing WebGL 2 client UI, offline preview, interiors/portals, terrain/Rori, materials/DDS, and original-vs-HD parity suites. (**99** suites)

### Client, Controls, Gameplay & Preview (13)

`test/client.test.js`, `test/controls.test.js`, `test/dialogues.test.js`, `test/environment.test.js`, `test/interactions.test.js`, `test/inventory.test.js`, `test/preview-quality.test.js`, `test/preview-restore.test.js`, `test/scene.test.js`, `test/visual-loader.test.js`, `test/visual-profile.test.js`, `test/world-statics.test.js`, `test/world.test.js`

### Rori Riverbank & Exterior Exhibit (10)

`test/rori-border.test.js`, `test/rori-brush.test.js`, `test/rori-census.test.js`, `test/rori-exhibit.test.js`, `test/rori-hd-lights.test.js`, `test/rori-inventory.test.js`, `test/rori-sky.test.js`, `test/rori-survey.test.js`, `test/rori-terrain.test.js`, `test/rori-water-cards.test.js`

### Terrain, World & Water (18)

`test/baked-lots.test.js`, `test/lot-parity.test.js`, `test/measured-field.test.js`, `test/radial-pair.test.js`, `test/radial-shadow.test.js`, `test/radial.test.js`, `test/river-plates.test.js`, `test/river.test.js`, `test/terrain-blend.test.js`, `test/terrain-exclusion.test.js`, `test/terrain-flora.test.js`, `test/terrain-generator.test.js`, `test/terrain-layers.test.js`, `test/terrain-lod.test.js`, `test/terrain-oracle.test.js`, `test/terrain-surface.test.js`, `test/world-landscape.test.js`, `test/world-sky.test.js`

### Materials, DDS, Textures & Lighting (15)

`test/actor-bc3.test.js`, `test/cell-lights.test.js`, `test/cube.test.js`, `test/dds.test.js`, `test/exterior-materials.test.js`, `test/foliage-bc3.test.js`, `test/hd-punchout.test.js`, `test/interior-fog.test.js`, `test/materials.test.js`, `test/rock-orm.test.js`, `test/room-bc1.test.js`, `test/room-economy.test.js`, `test/room-mask.test.js`, `test/table-finish.test.js`, `test/tangent-frame.test.js`

### Interiors, Portals, Geometry & Occlusion (19)

`test/bunker-doors.test.js`, `test/console-sockets.test.js`, `test/exterior-assembly.test.js`, `test/geometry-recovery.test.js`, `test/inherited-static.test.js`, `test/interior-floor.test.js`, `test/interior-occlusion.test.js`, `test/opaque-ledger.test.js`, `test/opaque-portal.test.js`, `test/portal-ends.test.js`, `test/portal-props.test.js`, `test/portal-shell.test.js`, `test/portal-surfaces.test.js`, `test/retained-portal.test.js`, `test/room-clearance.test.js`, `test/sectional.test.js`, `test/sector-sheet.test.js`, `test/sector-stragglers.test.js`, `test/wall-rim.test.js`

### Actors, Props & Original/HD Parity (24)

`test/bacta-order.test.js`, `test/brush-depth.test.js`, `test/captive.test.js`, `test/characters.test.js`, `test/chase.test.js`, `test/container-decal.test.js`, `test/crown.test.js`, `test/display-props.test.js`, `test/droid-shell.test.js`, `test/moncal-eye.test.js`, `test/original-actor.test.js`, `test/original-cell.test.js`, `test/original-field.test.js`, `test/original-office.test.js`, `test/original-opaque.test.js`, `test/original-props.test.js`, `test/original-wall.test.js`, `test/pillar.test.js`, `test/pilot-shadow.test.js`, `test/pods.test.js`, `test/portable-props.test.js`, `test/radar.test.js`, `test/reflective-eye.test.js`, `test/windswept.test.js`

## Wave 5 Audit and Fuzz Suites

Deep fuzz, residual hardening, display counter, and roundtrip property suites added in Wave 5. (**89** suites)

`test/f5-466-chromium-graphics-audit.test.js`, `test/f5-468-public-native-modules-fuzz.test.js`, `test/f5-469-core-parsers-fuzz.test.js`, `test/f5-470-lib-rori-and-width-fuzz.test.js`, `test/f5-471-public-app-js-deep-fuzz.test.js`, `test/f5-478-network-hd-residual-audit.test.js`, `test/f5-481-activity-audit.test.js`, `test/f5-482-viewport-browser-fixture.test.js`, `test/f5-483-flywheel-cli-residual-audit.test.js`, `test/f5-486-terrain-deep-fuzz.test.js`, `test/f5-489-parity-roundtrip-properties.test.js`, `test/f5-490-parity-social-world-deep-fuzz.test.js`, `test/f5-492-boot-stock-env-residual-audit.test.js`, `test/f5-493-parity-objects-econ-deep-fuzz.test.js`, `test/f5-498-display-counters-audit.test.js`, `test/f5-503-browser-server-assets-residual.test.js`, `test/f5-504-parity-remaining-deep-fuzz.test.js`, `test/f5-505-native-tools-deep-audit.test.js`, `test/f5-506-lib-core-residual-fuzz.test.js`, `test/f5-509-native-runtime-state-fuzz.test.js`, `test/f5-513-native-cross-boundary-audit.test.js`, `test/f5-514-public-pkg-docs-audit.test.js`, `test/f5-516-parity-snapshot-immutability.test.js`, `test/f5-517-parity-final4-deep-fuzz.test.js`, `test/f5-519-native-csp-fetch-warnings.test.js`, `test/f5-521-parity-rules-ui-codecs-residual.test.js`, `test/f5-523-remaining-coverage-fuzz.test.js`, `test/f5-528-native-stock-and-visual-tools.test.js`, `test/f5-530-archive-regex-consistency.test.js`, `test/f5-534-lib-render-loaders-fuzz.test.js`, `test/f5-536-flywheel-check-stress-audit.test.js`, `test/f5-538-space-tracker-and-public-residual.test.js`, `test/f5-539-visual-hd-tools-residual.test.js`, `test/f5-542-test-coverage-invariants.test.js`, `test/f5-546-native-integration-fuzz.test.js`, `test/f5-548-hd-archive-range-adversarial.test.js`, `test/f5-549-lib-final-remaining-fuzz.test.js`, `test/f5-551-json-proto-assign-audit.test.js`, `test/f5-552-viewport-abort-lifecycle.test.js`, `test/f5-554-remaining-public-udp-audit.test.js`, `test/f5-558-native-rg-pbr-audio-fuzz.test.js`, `test/f5-561-flywheel-doctor-probe-residuals.test.js`, `test/f5-566-public-visual-fx-fuzz.test.js`, `test/f5-567-lib-last4-fuzz.test.js`, `test/f5-570-live-loopback-soak.test.js`, `test/f5-575-error-sanitization-audit.test.js`, `test/f5-576-udp-cdp-stress-audit.test.js`, `test/f5-578-nonjs-assets-and-ps1.test.js`, `test/f5-580-import-graph-audit.test.js`, `test/f5-588-http-hardening-drain.test.js`, `test/f5-589-parity-e2e-state-fuzz.test.js`, `test/f5-590-native-pipeline-e2e.test.js`, `test/f5-595-tools-cli-hardening.test.js`, `test/f5-596-public-webgl2-lifecycle.test.js`, `test/f5-597-rebased-518-540.test.js`, `test/f5-602-archive-tre-toc-fuzz.test.js`, `test/f5-603-parity-wire-boundary-fuzz.test.js`, `test/f5-612-native-hd-config-fuzz.test.js`, `test/f5-618-protocol-sim-world-bridge-fuzz.test.js`, `test/f5-619-terrain-interior-pipeline-fuzz.test.js`, `test/f5-625-presentation-and-529-rebase.test.js`, `test/f5-626-full-gateway-e2e-stress.test.js`, `test/f5-636-stock-zwsp-and-native.test.js`, `test/f5-637-public-ui-xss-abort.test.js`, `test/f5-640-docs-scripts-integrity.test.js`, `test/f5-641-historical-stockmounts-zwsp.test.js`, `test/f5-652-stock-linear-trailing.test.js`, `test/f5-653-stock-remaining-linear.test.js`, `test/f5-654-parity-codecs-fuzz.test.js`, `test/f5-655-world-sector-lots-fuzz.test.js`, `test/f5-656-native-runtime-stress.test.js`, `test/f5-657-session-protocol-stress.test.js`, `test/f5-666-tools-cli-hardening.test.js`, `test/f5-667-public-render-materials-fuzz.test.js`, `test/f5-668-lib-assets-archive-stress.test.js`, `test/f5-673-docs-parity-contract-audit.test.js`, `test/f5-675-parity-wave46-mediators-fuzz.test.js`, `test/f5-676-parity-combat-social-econ-fuzz.test.js`, `test/f5-677-public-ui-viewport-fuzz.test.js`, `test/f5-686-parity-remaining-codecs-fuzz.test.js`, `test/f5-687-lib-remaining-core-stress.test.js`, `test/f5-688-native-visual-tools-stress.test.js`, `test/f5-696-cross-module-integration-fuzz.test.js`, `test/f5-701-regression-boundary-audit.test.js`, `test/f5-705-live-gateway-soak2.test.js`, `test/f5-713-parity-world-e2e-fuzz.test.js`, `test/f5-723-archive-pins-artwork-fuzz2.test.js`, `test/f5-724-public-native-perf-audit.test.js`, `test/native-screen-stats.test.js`

## Adding a New Suite

1. Place new tests under `test/<area>-<topic>.test.js` using synthetic fixtures and loopback sockets only.
2. Confirm compatibility with both `node --test test/<file>.test.js` and `npm test` (`--test-isolation=none`).
3. Update this map and keep `docs/*.md` links and hygiene passing via `node --test test/native-docs-links-and-hygiene.test.js`.
4. See [package.json](../package.json) for all repository verification scripts (`npm run flywheel:doctor`, `npm run native:modules`, `npm run native:graph`, `npm run native:summary`).

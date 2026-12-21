# Test Coverage Map

This contributor map organizes all **296** `test/*.test.js` suites in `Akilleez-QA/swg-web-client` by subsystem.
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
| [Gateway & Security](#gateway-security) | 15 | Loopback `/native/` gateway, headers, CLI matrix, schemas, `OWN` assets |
| [Archive & Config](#archive-config) | 14 | TOC/TRE archives, Range serving, pins, HD tiers, config matrices |
| [Boot & Profile](#boot-profile) | 15 | Boot lifecycle, Memory64, `SWGUSERFS`/`IDBFS`, telemetry, editions |
| [Native Modules & Render Graph v4](#native-modules-render-graph-v4) | 21 | `public/native/*.mjs`, v2/v3/v4 render graphs, culling, haptics, PBR, screenshots |
| [Audio & Mirror Parity](#audio-mirror-parity) | 4 | EFX-to-WebAudio zones, route parity, normalized mirror-pair layout |
| [UDP Relay & Coverage](#udp-relay-coverage) | 8 | Loopback/RFC 1918 UDP relay, fuzzing, metrics, transfer coverage counters |
| [Flywheel & Tooling](#flywheel-tooling) | 14 | Evaluator, doctor, remote locks, scripts/summaries, diag/bench, hygiene |
| [Legacy UI](#legacy-ui) | 99 | WebGL 2 client UI, Rori exhibit, terrain/water, materials/DDS, portals, parity |
| **Total** | **296** | **All `test/*.test.js` suites verified present** |

## Gateway & Security

Loopback HTTP gateway routing, strict security/isolation headers, CLI flags/shutdown, JSON API schemas, `OWN` asset enforcement, and offline preview gating. (**15** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-api-schemas.test.js` | Exact JSON schemas across all 4 `/native/*.json` APIs |
| `test/native-app.test.js` | `/native/` enablement, allow-listing, security headers, and route contracts |
| `test/native-audioworklet-headers.test.js` | COOP/COEP/CORP and CSP headers for AudioWorklet / WASM workers |
| `test/native-concurrency-smoke.test.js` | Parallel request storm invariants across `/native/` routes |
| `test/native-gateway-headers-matrix.test.js` | Dynamic `OWN` map discovery and response-header matrix |
| `test/native-legacy-static-boundary.test.js` | Legacy static allow-list, MIME types, and traversal guards |
| `test/native-own-assets.test.js` | `OWN` entries in `lib/native-app.js` backed by regular `public/` files |
| `test/native-pins-security.test.js` | `parsePins()` schema validation and bounds/DoS hardening |
| `test/native-route-security.test.js` | Loopback peer, `Host`, `Origin`, `Sec-Fetch-Site`, method, and traversal guards |
| `test/native-server-cli-matrix.test.js` | `server.js` CLI flags and graceful `SIGTERM`/`SIGINT` shutdown matrix |
| `test/native-server-isolation.test.js` | Strict COOP/COEP separation between `/native/*` and legacy routes |
| `test/native-snapshot.test.js` | Boot snapshot consistency and cfg contents for concurrent readers |
| `test/native-status-and-diag-edge.test.js` | Status lifecycle edge cases across edition switch and cfg rotation |
| `test/native-status.test.js` | Read-only `GET /native/status.json` contract and 404 gating |
| `test/preview-only.test.js` | Offline `--preview-only` gateway blocking live server connections |

## Archive & Config

TOC/TRE reading, HTTP range-serving, pin generation, edition config matrices, managed HD tiers, and historical/preview cfg boundaries. (**14** suites)

| Suite | Coverage |
| --- | --- |
| `test/game-files.test.js` | TOC/TRE archive verification, folder selection, and worker switching |
| `test/generate-native-pins.test.js` | Deterministic `indices.json` pin generation and base-row preservation |
| `test/hd-library.test.js` | Managed HD library tier totals, verification, and CLI helpers |
| `test/historical.test.js` | Historical edition gating to archival scene data and artwork |
| `test/native-archive-protocol-edge.test.js` | HTTP `Range` boundary, malformed, multi-range, and protocol edge cases |
| `test/native-archive-ranges.test.js` | `X-SWG-Archive: range-v1`, 206/416/409/404, and 512 KiB ceiling |
| `test/native-cfg-and-args-edge.test.js` | Canonical cfg list and launch-arg immutability checks |
| `test/native-config-matrix.test.js` | `historical` vs. `hd` config matrices and `@nextgen.cfg` auto-args |
| `test/native-hd-programs.test.js` | Reviewed GL07 shader programs reach Memory64 and stay out of Historical |
| `test/native-historical-edge.test.js` | Stock-only filtering and null-priority pin edge cases |
| `test/native-historical.test.js` | Historical SKU catalog numbering and native search priorities |
| `test/native-pins.test.js` | Archive and loose-file pin updates with Memory64 registration |
| `test/native-v29-boundary.test.js` | 36-shard HD overlay and root loose-file priority boundary checks |
| `test/native-v29-preview-cfg.test.js` | Preview cfg size, SHA-256, priority bands, and uniqueness |

## Boot & Profile

Native boot orchestration, Memory64 addressing, per-edition `SWGUSERFS`/`IDBFS` profile isolation, telemetry, and edition switching. (**15** suites)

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

## Native Modules & Render Graph v4

Browser-safe `public/native/*.mjs` modules, `/native/*.mjs` route parity, render graph v2/v3/v4 validators, frustum/Hi-Z culling, haptics, PBR profiles, and screenshots. (**21** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-frustum-hiz-cull.test.js` | Frustum plane extraction and Hi-Z culling contract |
| `test/native-frustum-hiz-edge.test.js` | Degenerate sphere, point, NaN, and infinity culling sweeps |
| `test/native-frustum-hiz-route.test.js` | `/native/native-frustum-hiz-cull.mjs` route isolation and parity |
| `test/native-haptics-bridge.test.js` | Emscripten haptics bridge metadata contract |
| `test/native-haptics-readpads-guard.test.js` | Defensive `readPads` type and error handling |
| `test/native-haptics-stress.test.js` | Rapid alternating rumble calls and degenerate-pad stress tests |
| `test/native-haptics.test.js` | Gamepad rumble magnitude clamping, duration bounds, and lifecycle |
| `test/native-modules-browser-safe.test.js` | Browser-safe ESM scanning across `public/native/*.mjs` |
| `test/native-modules-check.test.js` | CLI args, `OWN` audit, and `--strict` checks for `native-modules-check.mjs` |
| `test/native-pbr-profile-route.test.js` | `/native/native-pbr-profile.mjs` route isolation and parity |
| `test/native-pbr-profile.test.js` | PBR profile constants and texture-stem normalization |
| `test/native-render-graph-slots-route.test.js` | `/native/native-render-graph-slots.mjs` route isolation and parity |
| `test/native-render-graph-slots.test.js` | Render graph v2 slot registry and frozen hardware tables |
| `test/native-render-graph-summary.test.js` | CLI args, Markdown/JSON output, `--preset`, and `--check` |
| `test/native-render-graph-v3-route.test.js` | `/native/native-render-graph-v3.mjs` route isolation and parity |
| `test/native-render-graph-v3.test.js` | Schema `3.0.0` metadata, limits, and `validateGraphV3()` |
| `test/native-render-graph-v4-fuzz.test.js` | Single-field mutation fuzzing across all 23 v4 passes |
| `test/native-render-graph-v4-route.test.js` | `/native/native-render-graph-v4.mjs` route isolation and parity |
| `test/native-render-graph-v4.test.js` | Schema `4.0.0` metadata, limits, and `validateGraphV4()` (`0` warnings) |
| `test/native-screenshots-edge.test.js` | Control chars, Unicode, length bounds, and null-byte path checks |
| `test/native-screenshots.test.js` | Bounded capture ring path validation and download hook |

## Audio & Mirror Parity

EFX-to-WebAudio zone mapping, its `/native/` route, numeric/input hardening, and normalized mirror-pair layout parity. (**4** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-audio-mirror-parity.test.js` | Normalized mirror-pair layout parity (15 known pairs) |
| `test/native-audio-zones-and-pbr-edge.test.js` | NaN, infinity, negative, and malformed input edge cases for audio zones & PBR |
| `test/native-audio-zones-route.test.js` | `/native/native-audio-zones.mjs` route isolation and parity |
| `test/native-audio-zones.test.js` | Browser-safe EFX-to-WebAudio zone mapping (`public/native/audio-zones.mjs`) |

## UDP Relay & Coverage

Loopback/RFC 1918 UDP relay filtering, framing fuzz tests, detached relay metrics, `udp-stats.json`, and archive transfer coverage counters. (**8** suites)

| Suite | Coverage |
| --- | --- |
| `test/native-coverage-edge.test.js` | Coverage count/length bounds, injection, and leak guards |
| `test/native-coverage.test.js` | Transfer coverage counters isolated from status and UDP stats |
| `test/native-udp-relay-bounds.test.js` | IPv4-mapped IPv6, broadcast, multicast, CGNAT, and link-local rejection |
| `test/native-udp-stats.test.js` | `GET /native/udp-stats.json` schema and preview-mode 404 gating |
| `test/udp-relay-fuzz.test.js` | Framing fuzz tests and allow-list boundary checks |
| `test/udp-relay-metrics.test.js` | Detached snapshot and zero-initialized relay counters |
| `test/udp-relay-strict-ip.test.js` | Canonical dotted-quad loopback/RFC 1918 IPv4 enforcement |
| `test/udp-relay.test.js` | Loopback and private IPv4 relay session handling |

## Flywheel & Tooling

Evaluator, health doctor, remote push locks, shipping guards, history/repo summaries, `package.json` script contracts, loopback diagnostics/benchmarks, and automated doc/code hygiene tests. (**14** suites)

| Suite | Coverage |
| --- | --- |
| `test/flywheel-doctor.test.js` | Node version, remote locks, `OWN` assets, forbidden tokens, and syntax checks |
| `test/flywheel-eval.test.js` | Evaluator CLI flags, four-gate runner, and scorecard generation |
| `test/flywheel-remotes.test.js` | `origin=no_push` and `fork` push URL safety (`tools/flywheel-remotes.mjs`) |
| `test/flywheel-ship.test.js` | Preflight, rebase, and fast-forward shipping guard logic |
| `test/flywheel-summary.test.js` | History JSONL parsing, delta formatting, and Markdown summary output |
| `test/flywheel-tools-cli.test.js` | CLI flag and smoke checks across the flywheel tool scripts |
| `test/native-bench-edge.test.js` | `native-bench` CLI bounds, JSON schema, and zero-leak edge tests |
| `test/native-bench.test.js` | Loopback micro-benchmark args, quantile/throughput math, and `--json` output |
| `test/native-diag.test.js` | Loopback-only diagnostic URL validation, formatting, and exit codes |
| `test/native-docs-links-and-hygiene.test.js` | UTF-8, relative link resolution, and host-path/email/credential hygiene for `docs/*.md` |
| `test/native-flywheel-guards.test.js` | Strict remote-guard rejections (case, whitespace, duplicate URLs) |
| `test/native-fork-code-hygiene.test.js` | Zero host paths or credential prefixes in `public/native/`, `lib/`, and `tools/` |
| `test/native-package-scripts.test.js` | `package.json` scripts and `tools/*.mjs` contract checks |
| `test/native-repo-summary.test.js` | `tools/native-repo-summary.mjs` CLI and `npm run native:summary` output checks |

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

## Adding a New Suite

1. Place new tests under `test/<area>-<topic>.test.js` using synthetic fixtures and loopback sockets only.
2. Confirm compatibility with both `node --test test/<file>.test.js` and `npm test` (`--test-isolation=none`).
3. Update this map and keep `docs/*.md` links and hygiene passing via `node --test test/native-docs-links-and-hygiene.test.js`.
4. See [package.json](../package.json) for all repository verification scripts (`npm run flywheel:doctor`, `npm run native:modules`, `npm run native:graph`, `npm run native:summary`).

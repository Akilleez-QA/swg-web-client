# 64-bit HD Remaster fork workflow

This guide covers the local verification, shipping, pin-generation, and runtime contracts for the
`Akilleez-QA/swg-web-client` 64-bit HD Remaster fork. For the general `/native/` route design and display modes, see
[NATIVE.md](NATIVE.md); for the overall 64-bit topology see
[ARCHITECTURE-64BIT.md](ARCHITECTURE-64BIT.md); for the `public/native/` module reference see
[NATIVE-MODULES.md](NATIVE-MODULES.md); for test suites, CLI flags, exit codes, and benchmark
figures see [TESTING-AND-BENCH.md](TESTING-AND-BENCH.md); for security and isolation
guarantees see [SECURITY-ISOLATION.md](SECURITY-ISOLATION.md); for a subsystem index of test
suites see [TEST-COVERAGE-MAP.md](TEST-COVERAGE-MAP.md); for full CLI flags, exit codes, and
mutation guarantees across `tools/*.mjs` see [TOOLS-CLI-REFERENCE.md](TOOLS-CLI-REFERENCE.md).

## Measure development activity

Run `node tools/flywheel-activity.mjs` in a full checkout to get a local JSON report from the HD
baseline through HEAD. Add `--from 34e5aba --to b299291` to reproduce the original 227-commit window.
Choose an earlier base and a descendant tip by commit ID to inspect another interval. The base is excluded.
The tool neither fetches nor publishes data. The JSON omits filenames, authors and commit subjects.
Use `--svg` to export a shareable vector infographic. For example, to reproduce the 300-commit report, run

```sh
node tools/flywheel-activity.mjs --to 719c9f2 --svg > web-client-work.svg
```

Omit `--to 719c9f2` to include later commits. Redirect to a new filename to preserve an earlier report.
The offline rendering helper `tools/activity-graphic.mjs` has no separate command-line interface.

Time comes from Git author timestamps. The report groups non-merge commits into equal time intervals,
including empty intervals. The first and last can be partial. `start`, `first` and `last` are Unix
seconds. `authorRate` is commits per elapsed hour from first to last and is null for a zero-length span.
A commit can land on a branch well after it was written. Use push receipts to measure actual delivery.

Line volume adds insertions and deletions across the commits. Repeated edits count again. A rename counts
as removal and addition. Binary file changes count separately. Commits with at least 100,000 line changes
count toward `bulkLines` only in the breakdown. The rest split into `test/`, documentation (`docs/`,
Markdown, MDX or reStructuredText) and all other files. The totals measure repository activity.
They cannot establish hours worked, visual quality or a performance gain.

## Quick commands

All scripts are defined in `package.json` and target Node `>=24`:

| Command | Script | Purpose |
|---|---|---|
| `npm test` | `node --test --import ./test/real-tmpdir.mjs --test-isolation=none test/*.test.js` | Run the repository unit and integration test suite. |
| `npm run flywheel` | `node tools/flywheel-eval.mjs` | Run the CPU-only flywheel gate suite (tests, live `/native/` probe, remote safety check, optional pin validation) and write a scorecard report. |
| `npm run flywheel:ship` | `node tools/flywheel-ship.mjs` | Check the fork and any upstream, optionally commit staged changes (`-m "<message>"`), rebase onto `fork/main`, run `flywheel-eval.mjs`, and fast-forward push to `fork/main` and `fork/hd-remaster-64bit`. |
| `npm run flywheel:doctor` | `node tools/flywheel-doctor.mjs` | Read-only 7-check health probe covering Node version, `origin=no_push`/`fork` remotes, `OWN` assets, forbidden DOM/CSS tokens, tracked files, and syntax. |
| `npm run flywheel:summary` | `node tools/flywheel-summary.mjs` | Read-only Markdown summary of recent flywheel history runs, test-count delta, and live `origin=no_push` guard status. |
| `npm run pins` | `node tools/generate-native-pins.mjs` | Generate and validate `indices.json` and `loose.json` pin sidecars for the `SWG_NATIVE_APP` directory. |
| `npm run native:diag` | `node tools/native-diag.mjs` | Read-only loopback probe for `GET /native/status.json` and `GET /native/udp-stats.json`. |
| `npm run native:bench` | `node tools/native-bench.mjs` | Synthetic CPU-only loopback micro-benchmark for status, UDP stats, and 512 KiB archive range reads. |
| `npm run native:modules` | `node tools/native-modules-check.mjs --strict` | Read-only audit of all `public/native/*.mjs` modules against `OWN`, Node-only restrictions, dynamic ESM import, and `validateGraphV3()` / `validateGraphV4()`. |
| `npm run native:graph` | `node tools/native-render-graph-summary.mjs --check` | Read-only summary and `validateGraphV4()` gate for `public/native/render-graph-v4.mjs` (passes, texture units, UBOs, VRAM tiers). |
| `npm run native:summary` | `node tools/native-repo-summary.mjs --check` | Read-only repository counts, doc link check, mirror parity, and `OWN` route check. |

### Flywheel evaluator (`tools/flywheel-eval.mjs`)

The evaluator forces CPU-only execution (`CUDA_VISIBLE_DEVICES=""`, `HIP_VISIBLE_DEVICES=""`,
`LIBGL_ALWAYS_SOFTWARE=1`, `__GLX_VENDOR_LIBRARY_NAME=mesa`) and executes four gates:

1. `tests` — runs `test/*.test.js` with `node --test --test-isolation=process --test-concurrency=12` (capped to `min(12, Math.max(1, files.length))`).
2. `nativeProbe` — starts `gateway()` on loopback with synthetic HD fixtures (`present: 'draw'`)
   and verifies `/native/` (`200`, COOP/COEP headers), `/native/native-boot.mjs` (`userfs+idbfs`),
   `/native/native.css` (`#stage` uses `height: 100vh`), `/native/config.json` (`edition: 'hd'`,
   per-edition `profileNamespace`, no `@nextgen.cfg` arg), and `/native/archive/manifest`
   (`200`, 4 loose root entries).
3. `remotes` — runs `runGateRemotes()` from `tools/flywheel-remotes.mjs`.
4. `pins` — when `--indices` or `--loose` is supplied, validates each file with `parsePins()` or
   `validateLoose()` from `lib/native-app.js`.

Optional flags: `--report <file>` (defaults to gitignored `.local/flywheel/latest.json`),
`--reports <dir>`, `--counts <file>`, `--indices <file>`, and `--loose <file>`. Each run also
appends a summary line to `history.jsonl` beside the report.

### Shipping helper (`tools/flywheel-ship.mjs`)

```sh
npm run flywheel:ship -- -m "Describe the change"
```

Select the intended files with `git add -- <paths>` and review them with `git diff --cached`.
Pass `-m` or `--message` to commit the staged changes. Unstaged or untracked files block
publication. Already committed changes need a clean checkout and no message.

The helper fetches `fork`, rebases onto `fork/main` if needed (aborting cleanly on conflict),
runs `tools/flywheel-eval.mjs`, updates local branch `local/akilleez-flywheel`, and pushes both
`fork/main` and `fork/hd-remaster-64bit`. If a concurrent push causes a non-fast-forward rejection,
it retries up to 3 times by fetching, rebasing onto `fork/main`, and re-running the evaluator before
pushing again.

### Health check and history summary (`tools/flywheel-doctor.mjs`, `tools/flywheel-summary.mjs`)

Both tools are strictly read-only:

- `npm run flywheel:doctor` runs 7 checks (`node`, `origin`, `fork`, `ownFiles`, `forbiddenTokens`,
  `trackedFiles`, `syntax`) and supports `--json` and `--root <dir>`.
- `npm run flywheel:summary` reads `.local/flywheel/history.jsonl` and emits a Markdown table
  showing the `origin=no_push` guard status, run window, test-count delta, and per-commit results.

### Native diagnostics, benchmarks, and module audit

- `npm run native:diag` (`tools/native-diag.mjs`) validates loopback-only URLs and probes
  `/native/status.json` and `/native/udp-stats.json` read-only.
- `npm run native:bench` (`tools/native-bench.mjs`) runs a temporary synthetic `gateway()`
  micro-benchmark over loopback keep-alive (reference 512 KiB range read: `246.120 MB/s`,
  `1.353 ms` p50).
- `npm run native:modules` (`tools/native-modules-check.mjs --strict`) audits all 14
  `public/native/*.mjs` modules for `OWN` registration, browser-safe ESM compliance, dynamic
  import health, and `validateGraphV3()` / `validateGraphV4()` verification. See
  [TESTING-AND-BENCH.md](TESTING-AND-BENCH.md) for all flags and exit codes.
- `npm run native:graph` (`tools/native-render-graph-summary.mjs --check`) summarizes
  `public/native/render-graph-v4.mjs` (schema `4.0.0`: 23 passes, 16 texture units, 24/24 UBO slots,
  32 VRAM targets) deterministically and exits `0` only when `validateGraphV4()` passes with `0`
  errors and `0` warnings.
- `npm run native:summary` (`tools/native-repo-summary.mjs --check`) prints a deterministic
  read-only summary of `public/native/*.mjs`, `test/*.test.js`, `docs/*.md` links, `tools/*.mjs`,
  `native/platform/`–`native/replacement/` mirror pairs, and `OWN` routes, exiting `0` only when
  zero doc links are broken, all mirror pairs are valid, and all `OWN` routes exist (flags: `--json`, `--root <dir>`,
  `--check`).

### Pin generator (`tools/generate-native-pins.mjs`)

Generates sidecar manifests strictly validated against `parsePins()` and `validateLoose()` in
`lib/native-app.js`:

```sh
npm run pins -- --base-indices <file> --hd-dir <dir> --pbr-dir <dir> --out-indices <file>
npm run pins -- --loose-dir <dir> --out-loose <file>
```

Supported flags: `--base-indices`, `--hd-dir`, `--pbr-dir`, `--mount-cfg`, `--hash-dir`, `--out-indices`,
`--base-loose`, `--loose-dir`, and `--out-loose`.

- Validates regular files (opening TRE reads with `O_NOFOLLOW` and checking `lstat` on loose root
  files), `EERT5000` magic, 36-byte header SHA-256, and index block SHA-256.
- Validates the 4 fixed-size HD root loose files: `defaultLights.iff` (24 bytes),
  `footstep_surface_map.json` (22926 bytes), `pbr_materials.json` (27316 bytes), and
  `reverb_zones.json` (2733894 bytes).
- When `lib/native-app.js` loads `indices.json` and `loose.json` from `SWG_NATIVE_APP`, it rejects
  symlinks, empty files, and sidecars larger than 512 KiB; neither file is exposed in the public
  app allow-list.

## Native endpoints

Routes are enabled only when `SWG_NATIVE_APP` (or `--native-app`) is set and `--preview-only` is
off (`server.js` wires `createNativeApp()` with `udpStats: () => relay?.stats() ?? null`).
Every `/native/` response enforces loopback GET-only access (`127.0.0.1`), exact `Host`, `Origin`,
and `Sec-Fetch-Site` validation, COOP `same-origin`, COEP `require-corp`, CORP `same-origin`,
`nosniff`, `no-referrer`, `private, no-store`, and a strict CSP allowing `'wasm-unsafe-eval'` and
same-origin WebSocket relay connections.

| Endpoint | Source | Behavior |
|---|---|---|
| `/native/` | `public/native/index.html` | Serves the native client page (`#canvas` HWND and hidden `#draw` for `SWG_NATIVE_PRESENT=draw`). Bare `/native` returns `308` to `/native/`. |
| `/native/config.json` | `lib/native-app.js` | Returns launch metadata and commits/mints `bootId` for the current game selection (`ready`, `edition`, `entry`, `present`, `cfgs`, `args`, `profileNamespace`, `udp`, `archives`, `bootId`, plus optional `memory64: true` hint). Returns `{ ready: false, edition: null, profileNamespace: null }` when no folder is ready. |
| `/native/status.json` | `lib/native-app.js` | Read-only launch snapshot with the same core fields (using `archivesConfigured` instead of `archives`) without minting or advancing `bootId`. |
| `/native/udp-stats.json` | `lib/native-app.js`, `lib/udp-relay.js` | Read-only loopback UDP relay counters: `activeSessions`, `packetsIn`, `packetsOut`, `bytesIn`, `bytesOut`, `droppedPackets`, `rejectedOrigins`. |
| `/native/native-haptics.mjs` | `public/native/haptics.mjs` | Web Gamepad `dual-rumble` controller attached to `Module.SWGHAPTICS` before `callMain()`. Accepts options object or positional `(index, weakMagnitude, strongMagnitude, durationMs)`, caps duration at `5000` ms, and calls `stopAll()` on exit, abort, and `pagehide`. |
| `/native/native-opfs-import.mjs` | `public/native/opfs-import.mjs` | Opt-in local archive copies with digest validation. |
| `/native/native-screenshots.mjs` | `public/native/screenshots.mjs` | Attaches to `Module.SWGUSERFS.onFileWritten` for `/swg/screenshots/<safe>.{tga,bmp,jpg,jpeg}`, copies bytes out of heap/`SharedArrayBuffer` views, records a bounded metadata ring (default `32`), and triggers a detached `<a download>` without overlaying `#canvas`. |
| `/native/native-render-graph-v3.mjs` | `public/native/render-graph-v3.mjs` | Frozen WebGL2 Render Graph v3 registry (schema `3.0.0`, 23-pass acyclic DAG, 16 texture units, 36 `std140` UBO entries, 29-target VRAM budgets for `1080p`/`1440p`/`4k`) and `validateGraphV3()`. Audited automatically by `npm run native:modules`. |
| `/native/native-render-graph-v4.mjs` | `public/native/render-graph-v4.mjs` | Frozen WebGL2 Render Graph v4 registry (schema `4.0.0`, 23-pass acyclic DAG, 16 texture units, 36 active `std140` UBO blocks across 24/24 slots / `8,016 B`, 32-target VRAM budgets for `1080p`/`1440p`/`4k`) and `validateGraphV4()` (`0` warnings). Checked by `npm run native:graph`. |
| `/native/archive/*` | `lib/native-app.js` | Requires `X-SWG-Archive: range-v1` (`403` otherwise). `/native/archive/manifest` returns `{ version: 1, edition, files, loose? }` with opaque 32-hex IDs and optional `X-Swg-Boot` check. `/native/archive/<id>` requires a single explicit `Range: bytes=a-b` (`b - a < 524288`, max 512 KiB), returns `206` with `Content-Range`, `416` on invalid range, `404` on unknown ID, and `409` if file identity (`dev`/`ino`/`size`/`mtimeNs`/`ctimeNs`) or game selection changed. |

Also served under `/native/`: `/native/native-boot.mjs` (`public/native/boot.mjs`),
`/native/native.css` (`public/native/native.css`), the remaining `OWN`-registered standalone
helpers (`native-audio-zones.mjs`, `native-stock.mjs`, `native-pbr-profile.mjs`, `native-perf.mjs`, `native-profile-import.mjs`, `native-render-graph-slots.mjs`,
`native-frustum-hiz-cull.mjs`, `native-user-files.mjs`; see [NATIVE-MODULES.md](NATIVE-MODULES.md)),
`/native/THIRD-PARTY-NOTICES.txt` and `/native/COPYING.LGPLv2.1` (outside `OWN` and `scanApp()`;
read from `SWG_NATIVE_APP` if present, else repo root on `ENOENT`), `/native/cfg/<name>`
(allow-listed loose cfgs up to 1 MiB, optional `Range` and `X-Swg-Boot`), and allow-listed
`*.mjs`/`*.js`/`*.wasm` files from `SWG_NATIVE_APP`.

## Per-edition profile layout and HD launch args

- **Namespace derivation:** `lib/native-app.js` derives an opaque per-edition namespace as
  `swg-v1-<edition>-<sha256(realpath(folder))[0..12]>`. Local filesystem paths never leave the
  gateway, and `historical` and `hd` installs (or separate game folders) stay isolated.
  `source` shares the `hd` name, so settings stay when HD packs are added or removed.
- **`SWGUSERFS` at `/swg`:** When `Module.SWGUSERFS.attach` and `profileNamespace` are present,
  `attachUserProfile()` in `public/native/boot.mjs` attaches `SWGUSERFS`
  (`native/platform/wasm/userfs/library_swg_userfs.js`) at `/swg` with `namespace: profileNamespace`
  and the fetched cfg `inputs`. `SWGUSERFS` persists client writes to IndexedDB, preserves
  case-insensitive NTFS-style lookups, bumps `swg_userfs_generation` for `OsFile`, and hosts the
  `native-screenshots.mjs` `onFileWritten` hook.
- **`IDBFS` at `/profile-<ns>`:** When `Module.IDBFS` and `FS.symlink` are available with a
  `profileNamespace`, `attachUserProfile()` creates `/profile-<profileNamespace>`, mounts `IDBFS`
  there, and symlinks `/profile` to `/profile-<profileNamespace>` so registry data persists per
  edition without sharing a global `/profile` store. Without `FS.symlink` or a namespace, it falls
  back to mounting `IDBFS` directly at `/profile`. Both stores sync in before `callMain()` and flush
  on exit and `pagehide`.
- **Boot telemetry:** `public/native/boot.mjs` records stage timings, `profileMode`
  (`userfs+idbfs`, `userfs`, or `idbfs`), `edition`, `present`, `memory64`, `archiveCount`, and
  `cfgCount` on `globalThis.__swgBootTelemetry` with allow-listed fields only.
- **HD args (no `@nextgen.cfg`):** `historical` launches pass `['--']` and expose only the 6 stock
  cfgs (`client.cfg`, `login.cfg`, `live.cfg`, `preload.cfg`, `options.cfg`, `user.cfg`). `hd`
  launches add `custom.cfg`, `remaster_gfx.cfg`, and `nextgen.cfg` to the cfg allow-list, start with
  `['--', '@custom.cfg', '@remaster_gfx.cfg']`, and never pass
  `'@nextgen.cfg'` (as the native launchers; `nextgen.cfg` stays staged and writable). For HD launches below the installed size, `public/native/boot.mjs` appends a page-written `@display_fit.cfg` (reserved root name) setting `[ClientGraphics] screenWidth/screenHeight` to stage CSS size × `devicePixelRatio` (at most the installed size) and `[ClientUserInterface] uiScalingFactor` in proportion to the height (`?render=WxH` picks a size and wins; saved window layouts are carried to the start size, since CuiSettings `load_form_0006` resets them on any size mismatch; Historical keeps `options.cfg`). `checkLaunch()` and `sameLaunch()` enforce this
  contract before `callMain()`, and `X-Swg-Boot` pins manifest, cfg, and optional
  `/native/terrain.cfg` / `/native/materials.cfg` fetches (missing or mismatched returns `409`) to
  the same `bootId`.

## Upstream safety contract (`origin=no_push`)

The fork must never push to upstream `Cekis/swg-web-client`:

```text
origin  https://github.com/Cekis/swg-web-client.git (fetch)
origin  no_push (push)
fork    https://github.com/Akilleez-QA/swg-web-client.git (fetch)
fork    https://github.com/Akilleez-QA/swg-web-client.git (push)
```

To verify or restore the push lock locally:

```sh
git remote set-url --push origin no_push
```

Both automation checks enforce this contract:

- `tools/flywheel-remotes.mjs` inspects every effective push URL across all remotes (including
  secondary `pushurl` entries) and passes only when at least one remote targets
  `Akilleez-QA/swg-web-client` and every other remote push URL is `no_push`.
- For a fresh publishing checkout use `git clone -o fork https://github.com/Akilleez-QA/swg-web-client.git`.
  The publishing helper accepts a single HTTPS push URL for that fork. If `origin` exists,
  its only push URL must be `no_push`. The helper checks again before publishing.
- `tools/flywheel-doctor.mjs` verifies the single `origin=no_push` lock and `fork` push target,
  and `tools/flywheel-summary.mjs` surfaces the live `origin=no_push` status in every report.

## Verification

Relevant test files in `test/` cover these contracts: `flywheel-doctor.test.js`,
`flywheel-eval.test.js`, `flywheel-remotes.test.js`, `flywheel-ship.test.js`,
`flywheel-summary.test.js`, `flywheel-tools-cli.test.js`, `generate-native-pins.test.js`,
`native-app.test.js`, `native-archive-ranges.test.js`, `native-bench.test.js`,
`native-boot-race.test.js`, `native-boot-telemetry.test.js`, `native-config-matrix.test.js`,
`native-diag.test.js`, `native-haptics.test.js`, `native-haptics-bridge.test.js`,
`native-haptics-readpads-guard.test.js`, `native-haptics-stress.test.js`, `native-launch.test.js`,
`native-memory64.test.js`, `native-modules-browser-safe.test.js`, `native-modules-check.test.js`,
`native-pins.test.js`, `native-render-graph-summary.test.js`, `native-render-graph-v3.test.js`,
`native-render-graph-v3-route.test.js`, `native-render-graph-v4.test.js`, `native-render-graph-v4-route.test.js`,
`native-route-security.test.js`, `native-screenshots.test.js`, `native-server-isolation.test.js`,
`native-snapshot.test.js`, `native-status.test.js`, `native-udp-stats.test.js`, `udp-relay.test.js`,
and `udp-relay-metrics.test.js`.

Run `npm run native:modules` to audit all `public/native/*.mjs` modules, `npm run native:graph` to
validate and summarize `public/native/render-graph-v4.mjs`, and see
[TESTING-AND-BENCH.md](TESTING-AND-BENCH.md) for the full 385-suite command index.

For headless 4K layout verification of `/native/`, see `tools/check-native-viewport.mjs` as
documented in [NATIVE.md](NATIVE.md).

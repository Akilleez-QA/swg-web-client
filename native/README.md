# native/: the wasm64 port of the SWG native client

This directory holds the **source** of the WebAssembly (Emscripten, Memory64) port of the native SWG client:
the Win32 emulation layer, the patched engine files, the replacement subsystems, and the build, gate and parity
tooling. The web client in the rest of this repository (`public/native/boot.mjs`, `lib/native-app.js`) loads the
`SwgClient.wasm` this produces.

**What is here.** The code, published whole with its original notices: `source/` holds the engine, game, HD Remaster
(`nextgen/`) and library source as the port builds it (the HD release cut with our layers on top), and `platform/`,
`patches/` and `replacement/` hold the port's own layers. Not here: game assets (your client supplies stock data,
the HD Remaster releases supply ours), proprietary third-party SDKs, binaries, files over 5 MB, and a few files
that wire in lab-only QA controls the owner has not ruled on. `HELD.md` lists every held file and excluded SDK.

It is not a standalone tree. The port is an **overlay**: `overlay.sh` builds a source tree from an SWG client
source tree you must already have, then lays `platform/` and `patches/` over it. Nothing here builds without that
tree.

## Layout

| Path | What it is |
|---|---|
| `platform/` | Our files: Win32 API emulation (`wasm/win32`), winsock over WebSocket relay (`wasm/winsock`), 16-bit wchar CRT (`wasm/wchar`), user file system (`wasm/userfs`), SSE/intrin shims (`wasm/include`), and Linux/wasm counterparts of engine platform files (`engine/`, `external/`, `game/`). |
| `source/` | The engine (`engine/`), game (`game/`), HD Remaster (`nextgen/`) and library (`external/ours`, open-source `external/3rd`) source of the frozen tree the build uses: the HD release cut with `platform/` and `patches/` already laid over it. |
| `patches/` | Whole-file replacements of upstream engine files, laid over the upstream tree; each is a compile fix that must not change native behaviour (original notices kept). |
| `replacement/` | Replacement subsystems: `clientAudio` (miniaudio/WebAudio in place of Miles), `clientGraphics` Bink movie path (FFmpeg), their tests and parity rigs, and the overlay script that lays them in. |
| `flags.sh` | Every compiler and linker flag, with the reason for each. Pinned into each freeze as `FLAGS.sh`. |
| `overlay.sh`, `freeze64.sh`, `build.sh`, `build-all.sh`, `build3rd.sh`, `check.sh` | Overlay, freeze, per-library and whole-set builds. |
| `check-format64.sh`, `format64-*.txt` | The wasm64 printf/scanf gate and its reviewed allow-lists. |
| `run-row-checks.sh`, `tools/hd-parity/` | Parity rows and the P17 parity ratchet (compile, config and divergence censuses). |
| `tools/wasm64-audit/` | Helpers the format gate runs. |
| `app/` | `build-app.sh` links `SwgClient`; `tests/` are the platform-layer unit tests and their runners; `harness*/` are the browser boot harnesses. |
| `stlport/` | STLport 4.5.3, ported to Clang/Emscripten (see `stlport/MODIFIED.txt`). The client's own STL, as in the native build. |
| `third_party/` | Build scripts only. `fetch-third-party.sh` downloads the pinned upstream releases (miniaudio, PCRE, libxml2, FFmpeg) and checks their sha256. |
| `localize-paths.sh` | Copies this tree with path placeholders filled in (see below). |

In the lab the parity tooling lives under `logs/`; here it is under `tools/`. The scripts still use the lab paths, so
link them once (`logs/` is git-ignored):

```sh
mkdir -p logs && ln -s ../tools/hd-parity logs/hd-parity && ln -s ../tools/wasm64-audit logs/wasm64-audit
```

## Game data: your client, plus the HD Remaster releases

This repository is code only. It ships no game assets.

- **Stock client:** you supply your own SWG client installation. Nothing from it (`.tre`, `.toc`, `.iff`, textures,
  sounds) is ever committed here.
- **HD Remaster assets:** these come from this fork's GitHub releases, not from the repository tree:
  `akilleez-hd-starter.1` (Starter), `akilleez-hd-web-preview.1` (Core and Full) and `akilleez-hd-web-preview.2`
  (Windows web client preview). See the repository's Releases page.

## Third-party SDKs and their replacements

The native client was built against vendor SDKs. The wasm64 build replaces them, and the target is zero proprietary
SDK dependencies. Open-source SDK content is used and published with its licence; proprietary SDK files are never
published.

| SDK (excluded) | What the wasm64 build uses instead |
|---|---|
| Miles Sound System (RAD) | `replacement/clientAudio` on miniaudio, rendered through a Web Audio worklet (Heron's work, see Credits) |
| Bink video (RAD) | FFmpeg (`third_party/build-ffmpeg8.sh`) behind the Bink API in `replacement/clientGraphics` |
| DirectX 9, Win32, ATL/MFC, DbgHelp (Microsoft) | `platform/` Win32 emulation and the WebGL renderer |
| STLport, libxml2, PCRE, zlib (open source) | Built from source: `stlport/`, and `third_party/fetch-third-party.sh` for the pinned releases |
| Vivox voice | Not available on native x64 either; the wrapper compiles, no voice service |
| EverQuest TCG launcher, Qt, Mozilla/Gecko | Not shipped with the native client |
| Maya, Oracle, Perforce, alienbrain | Tools and server only; not part of the client build |
| dPVS (visibility culling) | Still used at run time: the renderer culls with it, linked from the graphics set. Not included in this repository. Being replaced by the 32-bit branch's own scene code (portals, clipping, occlusion), not yet in the build |
| Logitech LCD, TrackIR, VTune, DejaInsight | Unused at run time; their remaining headers are listed below |

### Still to be replaced

Measured by preprocessing every translation unit the wasm64 build compiles (`em++ -M`, 2,038 TUs, freeze
wasm64-20261221-124137): the proprietary SDK files the build still includes. Each is **to be replaced** by our own
clean header that declares only what the port uses, written from documented APIs (no vendor text). The lab tracks
this list as a census that must reach 0.

- `dpvs` (4): `dpvsDefs.hpp`, `dpvsModel.hpp`, `dpvsObject.hpp`, `dpvsReferenceCount.hpp`
- `lcdui` (1): `lglcd.h`
- `lcdui_src` (34): `EZ_LCD.cpp`, `EZ_LCD_Defines.h`, `EZ_LCD.h`, `EZ_LCD_Page.cpp`, `EZ_LCD_Page.h`, `LCDAnimatedBitmap.cpp`, `LCDAnimatedBitmap.h`, `LCDBase.cpp` …
- `trackIR` (1): `NPClient.h`
- `vivox` (5): `VxcEvents.h`, `VxcExports.h`, `Vxc.h`, `VxcRequests.h`, `VxcResponses.h`

Also open: `libMozilla` (2 SOE wrapper headers, `libMozilla.h`, inside a Gecko SDK directory): licence to be classified.

Link level: the app also links Codex's `dpvs.a` helper from the graphics set; it is outside this header census.

## Prerequisites

- **emsdk 7.0.5**, activated (`./emsdk install 7.0.5 && ./emsdk activate 7.0.5`). `EMSDK` must point at it.
- **An SWG client source tree** in the layout of the nextgen client (`engine/`, `external/`, `game/`, `nextgen/` under one
  `src/`), plus the SWG Source tree for the Linux platform files nextgen lacks. Neither is in this repository.
- bash, GNU coreutils, rsync, flock, python3 (3.10+), jq, node 20+ (tests and harnesses).
- The pinned third-party sources: `third_party/fetch-third-party.sh`.

## Environment

Every path the scripts use is an environment variable:

| Variable | Meaning |
|---|---|
| `SWG_PORT_ROOT` | This directory (the port root; build outputs go under it and are git-ignored). |
| `SWG_NEXTGEN_SRC` | The client source tree's `src/` (the base the overlay is built from). |
| `SWG_NEXTGEN` | Its parent (some parity tools read files beside `src/`). |
| `SWG_SOURCE_SRC` | The SWG Source tree's `src/` (Linux platform files). |
| `SWG_LAB` | The lab root. Only parity tools that compare against a native reference build read it; without one, those rows report "census unavailable". |
| `EMSDK` | emsdk root. |

Shell and Python read these at run time. A few C++ tests and browser harnesses carry the same `${VAR}` text inside
string literals or `#include` lines; run `./localize-paths.sh <out-dir>` to get a copy with them filled in, and build
the tests from that copy.

## Build flow: freeze, build, gate

```sh
export SWG_PORT_ROOT=$PWD SWG_NEXTGEN_SRC=... SWG_SOURCE_SRC=... EMSDK=...
./third_party/fetch-third-party.sh
./overlay.sh                                  # src -> .src-trees/tree-<stamp> (upstream + platform/ + patches/)
./freeze64.sh                                 # .src-trees/wasm64-<stamp>: layer files copied, FLAGS.sh pinned, FROZEN.sha256
SWG_WASM64=1 SWG_SRC_TREE=.src-trees/wasm64-<stamp> ./build-all.sh
                                              # every archive from that one tree and one flags file; publishes
                                              # build/sets64/<stamp> only if all of it built and the gates passed
SWG_WASM64=1 app/build-app.sh                 # link SwgClient (.mjs + .wasm)
```

`build-all.sh` (wasm64) runs, before it publishes:

1. `check-format64.sh`: refuses any printf/scanf argument whose size or value differs between native x64 (LLP64) and
   wasm64 (LP64). `SWG_FORMAT_GATE=0` skips it and the set's BUILDINFO records that.
2. `run-row-checks.sh`: every parity row's check, against the archives about to be published.
3. The parity ratchet (`tools/hd-parity/ratchet.sh`): the open player-visible rows may not rise and a closed row may
   not reopen (`RATCHET_ACCEPT='<reason>'` accepts a reviewed rise).

## Parity censuses

The ratchet merges three generated censuses, each `run.sh` under `tools/hd-parity/`:

- `compile/`: translation units and link symbols the native build has and the wasm build lacks.
- `config/`: every config key the native client reads, and whether the port honours, ignores or stubs it.
- `divergence/`: every `PLATFORM_WASM` branch and stub in the port, with its owner and severity.

`tools/hd-parity/fixtures/test.sh` exercises the ratchet on fixed inputs and needs nothing outside this directory.
The census outputs and history are not in the repository; the first ratchet run on your machine sets the baseline.

## What is not here

Build outputs (`.a`, `.o`, `.wasm`, `build*/`, sets), run logs and screenshots, the lab's notes and board, any game
asset or stock client file, configs and server addresses, and the private reference trees some parity rows compare
against. `.gitignore` keeps local build outputs out.

## Updating this directory

The lab syncs it with a script that copies an allow-listed set of source paths from a frozen tree, scrubs private
paths, refuses on any private path, credential, binary or file over 5 MB, rebases onto `main` and commits naming the
freeze, and holds SOE-derived files (regenerating `HELD.md`). Commit messages say which freeze each sync came from. Edits made here directly are overwritten by the next
sync unless they are made in the lab as well; the files listed as fork-owned in the sync script (this README,
`.gitignore`, `localize-paths.sh`, `third_party/fetch-third-party.sh`, `stlport/MODIFIED.txt`) are never overwritten.

## Credits

The miniaudio/WebAudio replacement for Miles (`replacement/clientAudio`, including `GameAudio.cpp`/`GameAudio.h` and
`heron-tools/`) and the FFmpeg Bink movie path build on Heron's work in SWG-Source/client-tools
(`feature/win32-audio`). Those files keep Heron's original headers and attribution.

## Licences

`stlport/` keeps its licence (in `stlport/README`, "LEGALESE") and the original notices in every file. The third-party
releases fetched by `fetch-third-party.sh` keep their own licences, as do the open-source libraries under
`source/external/3rd` and `source/nextgen/**/third_party`. Files under `source/`, `patches/` and `replacement/` derived
from the SWG client source keep their original headers.

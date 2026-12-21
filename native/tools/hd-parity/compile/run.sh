#!/usr/bin/env bash
# P14 compile-list + link-level diff, native x64 HD vs wasm64. Rerun for every freeze:
#   bash run.sh <frozen wasm64 tree> [set dir] [link dir]
# Defaults: set = build/current64, link = the pinned real-graphics wasm64 link (qualification/desktop/world92g16).
# Writes tu-diff.tsv, wasm-only.tsv, link-diff.tsv, stub-symbols.tsv and counts.txt next to this script.
# Read-only on all inputs. Needs python3 and the emsdk llvm-ar/llvm-nm.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
M=${SWG_PORT_ROOT}
Q=${SWG_LAB}/evidence/akhd-stack/pass44/wasm/qualification
TREE=${1:?usage: run.sh <frozen wasm64 tree> [set] [link dir]}
# flywheel: default to the set built from THIS tree (published sets64, else a flywheel/prove.sh snapshot), so the
# census never pairs a tree with another tree's archives; fall back to build/current64 only when none exists.
if [ -z "${2:-}" ]; then
  SET=""; for b in $(ls -d $M/build/sets64/*/ 2>/dev/null | sort -r) $(ls -d $M/flywheel/sets/*/ 2>/dev/null | sort -r); do
    grep -qx "tree=$(basename "$TREE")" "$b/BUILDINFO" 2>/dev/null && { SET=${b%/}; break; }; done
  SET=${SET:-$M/build/current64}; echo "compile census: set $SET" >&2
else SET=$2; fi
LINK=${3:-$Q/desktop/world92g16}
NATIVE_LOG=${NATIVE_LOG:-$Q/desktop/reference/verified/build.log}        # full native x64 build (CL lines)
NATIVE_SHA=${NATIVE_SHA:-$Q/desktop/memory64/production/cut2/src.sha}   # native HD shipping source: hd-base 8ceea362 + release cut f53d6ec7 (fbbc56fe); integrator 2026-12-21
NATIVE_SRC=${NATIVE_SRC:-${SWG_PORT_ROOT}/.src-trees/hd-cut-f53d6ec7/src}
# HD base for the port-delta rule (rebase/PLAN.md section 6): the release cut, compared through R2's portdiff rules.
PORT_BASE=${PORT_BASE:-$M/rebase/hd-cut-f53d6ec7}; PORTDIFF=${PORTDIFF:-$M/logs/hd-parity/rows/R2-game/portdiff.py}
GFX=${GFX:-$Q/naboo/terrain64/frozen104314}
RENDERER=${RENDERER:-$Q/desktop/memory64/m5}
DPVS=${DPVS:-$Q/presence/memory64-104314/dpvs5/dpvs.a}
SHADER=${SHADER:-$Q/presence/memory64-104314/shader1/libswg_shader.a}
STUBS=${STUBS:-$M/app/graphics-stub64/symbols.txt}
python3 -I "$H/tu_diff.py" --tree "$TREE" --native-log "$NATIVE_LOG" --native-sha "$NATIVE_SHA" --native-src "$NATIVE_SRC" --port-base "$PORT_BASE" --portdiff "$PORTDIFF" \
  --set "$SET" --gfx "$GFX" --renderer "$RENDERER" --dpvs "$DPVS" --app-script "$LINK/strict.sh" --units "$LINK/units" \
  --linkmap "$LINK/obj-build/link.map" --stubs "$STUBS" --exclude "$M/EXCLUDE" --master "$M" --out "$H" | tee "$H/counts.txt"
python3 -I "$H/link_diff.py" --native-log "$NATIVE_LOG" --set "$SET" --gfx "$GFX" --renderer "$RENDERER/libswg_webgl.a" \
  --dpvs "$DPVS" --shader "$SHADER" --linkmap "$LINK/obj-build/link.map" --undefined "$LINK/obj-build/undefined.txt" \
  --stubs "$STUBS" --stub-undefined "$M/app/build64/app/undefined.txt" --app-script "$LINK/strict.sh" --native-src "$NATIVE_SRC" --out "$H" | tee -a "$H/counts.txt"

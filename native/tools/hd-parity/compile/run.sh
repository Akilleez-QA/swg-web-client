#!/usr/bin/env bash
# P14 compile-list + link-level diff, native x64 HD vs wasm64. Rerun for every freeze:
#   bash run.sh <frozen wasm64 tree> [set dir] [link dir]
# Defaults: set = the tree's own set, link = app/build64-live133-<that set>/app, graphics = Codex live133/set1.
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
# Link (2026-12-21, coordinator): the newest app/build64-live133-<set>/app whose <set> is this tree's set (files
# app/link.map + app/undefined.txt, app sources from app/build-app.sh). Falls back to the newest live133 link (noted on
# stderr and in counts.txt), then to the old qualification/desktop/world92g16 layout (strict.sh, units/, obj-build/).
if [ -n "${3:-}" ]; then LINK=$3; else
  LINK=""; SETN=$(basename "$(realpath "$SET")")
  for l in $(ls -d $M/app/build64-live133-*/app 2>/dev/null | sort -r); do
    n=$(basename "$(dirname "$l")"); n=${n#build64-live133-}
    [ "$n" = "$SETN" ] || [ "$n" = "${SETN#*-}" ] && { LINK=$l; break; }; done
  if [ -z "$LINK" ]; then LINK=$(ls -d $M/app/build64-live133-*/app 2>/dev/null | sort -r | head -1)
    [ -n "$LINK" ] && LINK_NOTE="LINK MISMATCH: no build64-live133-$SETN; using $(basename "$(dirname "$LINK")")"; fi
  LINK=${LINK:-$Q/desktop/world92g16}
fi
if [ -f "$LINK/link.map" ]; then        # live133 layout
  LINKMAP=$LINK/link.map; UNDEF=$LINK/undefined.txt; APP_SCRIPT=${APP_SCRIPT:-$M/app/build-app.sh}; UNITS_DEFAULT=""
else                                    # old qualification layout
  LINKMAP=$LINK/obj-build/link.map; UNDEF=$LINK/obj-build/undefined.txt; APP_SCRIPT=${APP_SCRIPT:-$LINK/strict.sh}; UNITS_DEFAULT=$LINK/units
fi
echo "compile census: link $LINK${LINK_NOTE:+ ($LINK_NOTE)}" >&2
NATIVE_LOG=${NATIVE_LOG:-$Q/desktop/reference/verified/build.log}        # full native x64 build (CL lines)
NATIVE_SHA=${NATIVE_SHA:-$Q/desktop/memory64/production/cut2/src.sha}   # native HD shipping source: hd-base 8ceea362 + release cut f53d6ec7 (fbbc56fe); integrator 2026-12-21
NATIVE_SRC=${NATIVE_SRC:-${SWG_PORT_ROOT}/.src-trees/hd-cut-f53d6ec7/src}
# HD base for the port-delta rule (rebase/PLAN.md section 6): the release cut, compared through R2's portdiff rules.
PORT_BASE=${PORT_BASE:-$M/rebase/hd-cut-f53d6ec7}; PORTDIFF=${PORTDIFF:-$M/logs/hd-parity/rows/R2-game/portdiff.py}
# Graphics/terrain/renderer: Codex live133/set1 (board 14:58, MANIFEST.sha256 70a7598d), built from the live132927
# renderer, frozen132927/clean terrain and live133/base1 clientGraphics (132927 tree). The member->source list and the
# override units (base1/graphics + clean/src per source.plan) are generated into work/ (set1 is sealed, has no paths).
L133=${L133:-$Q/desktop/memory64/production/live133}
GFX=${GFX:-$L133/set1}
RENDERER=${RENDERER:-$Q/presence/surface92/live132927}
RENDERER_A=${RENDERER_A:-$GFX/screen1/libswg_webgl.a}
DPVS=${DPVS:-$GFX/dpvs5/dpvs.a}
SHADER=${SHADER:-$GFX/shader1/libswg_shader.a}
TERRAIN=${TERRAIN:-$Q/naboo/terrain64/frozen132927}
GFX_PATHS=${GFX_PATHS:-}; UNITS=${UNITS:-$UNITS_DEFAULT}
if [ "$GFX" = "$L133/set1" ]; then
  echo "70a7598d883a88e5f2522eb08aef4c1deb84dd4568347e6e693ab063cae9df5a  $GFX/MANIFEST.sha256" | sha256sum -c --status
  (cd "$GFX" && sha256sum -c --status MANIFEST.sha256)
  W=$H/work/live133-set1-70a7598d; rm -rf "$W"; mkdir -p "$W/units"
  { sed -E 's|^[0-9a-f]{64}  .*/\.src-trees/[^/]+/||' "$L133/base1/sources.sha"
    echo engine/client/library/clientGraphics/src/linux/Graphics.cpp
    cat "$TERRAIN/set/paths"; } > "$W/paths"
  ln -s "$L133/base1/graphics/linux/Graphics.cpp" "$W/units/Graphics.cpp"
  ln -s "$L133/base1/graphics/shared/RenderWorldCommander.cpp" "$W/units/RenderWorldCommander.cpp"
  while read -r h rel _; do q=$TERRAIN/clean/src/$rel; echo "$h  $q" | sha256sum -c --status; ln -s "$q" "$W/units/$(basename "$rel")"
  done < "$TERRAIN/clean/source.plan"
  [ -n "$UNITS_DEFAULT" ] && for f in "$UNITS_DEFAULT"/*.cpp; do [ -e "$W/units/$(basename "$f")" ] || ln -s "$f" "$W/units/"; done
  GFX_PATHS=${GFX_PATHS:-$W/paths}; UNITS=$W/units
fi
STUBS=${STUBS:-$M/app/graphics-stub64/symbols.txt}
python3 -I "$H/tu_diff.py" --tree "$TREE" --native-log "$NATIVE_LOG" --native-sha "$NATIVE_SHA" --native-src "$NATIVE_SRC" --port-base "$PORT_BASE" --portdiff "$PORTDIFF" \
  --set "$SET" --gfx "$GFX" --renderer "$RENDERER" --renderer-archive "$RENDERER_A" --gfx-paths "$GFX_PATHS" --dpvs "$DPVS" --app-script "$APP_SCRIPT" --units "$UNITS" \
  --linkmap "$LINKMAP" --stubs "$STUBS" --exclude "$M/EXCLUDE" --master "$M" --out "$H" | tee "$H/counts.txt"
python3 -I "$H/link_diff.py" --native-log "$NATIVE_LOG" --set "$SET" --gfx "$GFX" --renderer "$RENDERER_A" \
  --dpvs "$DPVS" --shader "$SHADER" --linkmap "$LINKMAP" --undefined "$UNDEF" \
  --stubs "$STUBS" --stub-undefined "$M/app/build64/app/undefined.txt" --app-script "$APP_SCRIPT" --native-src "$NATIVE_SRC" --out "$H" | tee -a "$H/counts.txt"
echo "inputs: set $(basename "$(realpath "$SET")") link ${LINK#$M/} gfx ${GFX#$Q/} renderer ${RENDERER#$Q/}${LINK_NOTE:+ ($LINK_NOTE)}" | tee -a "$H/counts.txt"

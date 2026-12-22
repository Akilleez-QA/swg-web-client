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
# Link and graphics set (2026-12-21, Unowned-2): resolved by ../pair.py from what the published app actually linked:
# a pairing file beside the app, else the app dir named for this tree's set or the tree itself (build64-live133-<set>,
# web64-set3-<tree>.build, ...). The graphics set is the dir whose clientGraphics.a that link.map pulled (live133/set1,
# freeze44/p11/set3, ...). No silent fallback: pair.py refuses (exit 3) when the candidate's link is missing or links a
# different set; SWG_ALLOW_LINK_FALLBACK=1 audits against the newest link (LINK MISMATCH). Overrides: arg 3 / SWG_PUBLISHED_LINK
# (link dir), GFX / SWG_CODEX_GFXSET (graphics set), STUBS.
if [ -n "${3:-}" ]; then LINK=$3; [ -n "${GFX:-}" ] || GFX=$(SWG_PUBLISHED_LINK=$3 python3 -I "$H/../pair.py" "$TREE" "$(basename "$SET")" | sed -n "s/^PAIR_GFXSET=//p" | tr -d "'")
else
  PAIR=$(python3 -I "$H/../pair.py" "$TREE" "$(basename "$SET")") || { echo "compile census: no verified published pair for $(basename "$TREE") (see pair.py message above)" >&2; exit 3; }
  eval "$PAIR"; LINK=$PAIR_LINK; LINK_NOTE=$PAIR_NOTE; GFX=${GFX:-$PAIR_GFXSET}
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
# Graphics/terrain/renderer sources per known Codex graphics set (member -> source list and override units are generated
# into work/, the sets are sealed and carry no paths file):
#  live133/set1 (MANIFEST 70a7598d): live132927 renderer, frozen132927/clean terrain, live133/base1 clientGraphics.
#  freeze44/p11/set3 (MANIFEST 7e449899): set1 with Graphics.o replaced by planet/cursor64/132927 (graphics/linux/Graphics.cpp).
#  texture185/set4 (MANIFEST 5cf421b7; Codex 19:21, integrator 19:5x): set3 with Texture.o and TextureList.o rebuilt from
#    tree wasm64-20261221-185855 (texture lock c14dae84, texture185/rebuild); every other member is set3's.
# Any other graphics set is refused: its member->source mapping is unknown.
L133=${L133:-$Q/desktop/memory64/production/live133}
GFX=${GFX:-$L133/set1}; GFX=$(realpath "$GFX")
RENDERER=${RENDERER:-$Q/presence/surface92/live132927}
RENDERER_A=${RENDERER_A:-$GFX/screen1/libswg_webgl.a}
DPVS=${DPVS:-$GFX/dpvs5/dpvs.a}
SHADER=${SHADER:-$GFX/shader1/libswg_shader.a}
TERRAIN=${TERRAIN:-$Q/naboo/terrain64/frozen132927}
GFX_PATHS=${GFX_PATHS:-}; UNITS=${UNITS:-$UNITS_DEFAULT}
P11S3=${P11S3:-$Q/desktop/freeze44/p11/set3}; CUR64=${CUR64:-$Q/planet/cursor64/132927}
TEX185=${TEX185:-$Q/desktop/texture185}; TEX185T=${TEX185T:-$M/.src-trees/wasm64-20261221-185855}
case "$GFX" in
  "$(realpath "$L133/set1")") GKIND=set1; GPIN=70a7598d883a88e5f2522eb08aef4c1deb84dd4568347e6e693ab063cae9df5a ;;
  "$(realpath "$P11S3" 2>/dev/null)") GKIND=set3; GPIN=7e4498992678ff34b533d8cdc70760bb403b97cc71273ab2cbbf7ecd1c180167 ;;
  "$(realpath "$TEX185/set4" 2>/dev/null)") GKIND=set4; GPIN=5cf421b72f6187b11f934be053009dcf667fdc047aed5907a6f3eb846e552c51 ;;
  *) echo "compile census: graphics set $GFX is not a known Codex set (live133/set1, freeze44/p11/set3, texture185/set4); refusing" >&2; exit 3 ;;
esac
STUBS=${STUBS:-$([ -f "$GFX/required" ] && echo "$GFX/required" || echo "$M/app/graphics-stub64/symbols.txt")}
echo "compile census: graphics $GKIND $GFX, stubs $STUBS" >&2
if true; then
  echo "$GPIN  $GFX/MANIFEST.sha256" | sha256sum -c --status || { echo "compile census: $GFX MANIFEST.sha256 is not $GPIN" >&2; exit 3; }
  (cd "$GFX" && sha256sum -c --status MANIFEST.sha256) || { echo "compile census: $GFX archives do not verify" >&2; exit 3; }
  W=$H/work/$GKIND-${GPIN:0:8}; rm -rf "$W"; mkdir -p "$W/units"
  { sed -E 's|^[0-9a-f]{64}  .*/\.src-trees/[^/]+/||' "$L133/base1/sources.sha"
    echo engine/client/library/clientGraphics/src/linux/Graphics.cpp
    cat "$TERRAIN/set/paths"; } > "$W/paths"
  if [ $GKIND = set3 ] || [ $GKIND = set4 ]; then   # the one member set3 changes: Graphics.o must be cursor64's object, then its source applies
    ar=${AR:-$HOME/emsdk/upstream/bin/llvm-ar}; mkdir -p "$W/x"; (cd "$W/x" && "$ar" x "$GFX/clientGraphics.a" Graphics.o)
    cmp -s "$W/x/Graphics.o" "$CUR64/Graphics.o" || { echo "compile census: $GKIND Graphics.o != $CUR64/Graphics.o" >&2; exit 3; }
    if [ $GKIND = set4 ]; then   # set4 also changes Texture.o/TextureList.o: Codex's rebuild of tree 185855's frozen layer files
      (cd "$W/x" && "$ar" x "$GFX/clientGraphics.a" Texture.o TextureList.o)
      for o in Texture TextureList; do
        cmp -s "$W/x/$o.o" "$TEX185/new/$o.o" || { echo "compile census: set4 $o.o != $TEX185/new/$o.o" >&2; exit 3; }
        grep -q "  $TEX185T/FROZEN.sha256\$" "$TEX185/compile.sha" || { echo "compile census: set4 not built from $TEX185T" >&2; exit 3; }
        ln -s "$TEX185T/engine/client/library/clientGraphics/src/shared/$o.cpp" "$W/units/$o.cpp"
      done
    fi
    rm -rf "$W/x"; ln -s "$CUR64/graphics/linux/Graphics.cpp" "$W/units/Graphics.cpp"
  else ln -s "$L133/base1/graphics/linux/Graphics.cpp" "$W/units/Graphics.cpp"; fi
  ln -s "$L133/base1/graphics/shared/RenderWorldCommander.cpp" "$W/units/RenderWorldCommander.cpp"
  while read -r h rel _; do q=$TERRAIN/clean/src/$rel; echo "$h  $q" | sha256sum -c --status; ln -s "$q" "$W/units/$(basename "$rel")"
  done < "$TERRAIN/clean/source.plan"
  [ -n "$UNITS_DEFAULT" ] && for f in "$UNITS_DEFAULT"/*.cpp; do [ -e "$W/units/$(basename "$f")" ] || ln -s "$f" "$W/units/"; done
  GFX_PATHS=${GFX_PATHS:-$W/paths}; UNITS=$W/units
fi
python3 -I "$H/tu_diff.py" --tree "$TREE" --native-log "$NATIVE_LOG" --native-sha "$NATIVE_SHA" --native-src "$NATIVE_SRC" --port-base "$PORT_BASE" --portdiff "$PORTDIFF" \
  --set "$SET" --gfx "$GFX" --renderer "$RENDERER" --renderer-archive "$RENDERER_A" --gfx-paths "$GFX_PATHS" --dpvs "$DPVS" --app-script "$APP_SCRIPT" --units "$UNITS" \
  --linkmap "$LINKMAP" --stubs "$STUBS" --exclude "$M/EXCLUDE" --master "$M" --out "$H" | tee "$H/counts.txt"
python3 -I "$H/link_diff.py" --native-log "$NATIVE_LOG" --set "$SET" --gfx "$GFX" --renderer "$RENDERER_A" \
  --dpvs "$DPVS" --shader "$SHADER" --linkmap "$LINKMAP" --undefined "$UNDEF" \
  --stubs "$STUBS" --stub-undefined "$M/app/build64/app/undefined.txt" --app-script "$APP_SCRIPT" --native-src "$NATIVE_SRC" --out "$H" | tee -a "$H/counts.txt"
echo "inputs: set $(basename "$(realpath "$SET")") link ${LINK#$M/} gfx ${GFX#$Q/} renderer ${RENDERER#$Q/}${LINK_NOTE:+ ($LINK_NOTE)}" | tee -a "$H/counts.txt"

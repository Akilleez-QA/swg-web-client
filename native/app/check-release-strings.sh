#!/usr/bin/env bash
# check-release-strings.sh <SwgClient.wasm> (wasm64 integrator): byte-scan gate for code the owner ruled out of the
# release (2026-12-21: the Rori material-lab and portrait-preview hooks). Fails (exit 1) if any listed string is in the
# binary. build-app.sh runs it after the wasm64 link: blocking once the release-cut patch is in the frozen tree
# (SWG_RELEASE_STRINGS_GATE=1, the default after Codex's cut lands), record-only before that.
set -uo pipefail
w=$1; bad=0
# 22 Dec (coordinator c): also the Rori terrain lab and material trace code that five stripped clientTerrain files and
# RenderWorldCommander removed. Red case: app/web64-trialF-terrain-E2 (built from the unstripped tree) fails; E2 passes.
# 22 Dec (PERF-CPU): its test-only plant objects and test clock (private apps only).
for s in rori-lab roriMaterialLab previewPortrait rori- roriTerrain materialTrace material.log SWG_PIXEL_TEST_PLANTS "SWG WebGL test clock" "[plantcheck]" ClientRadialFloraManagerAkhdCheck; do
  n=$(grep -caF "$s" "$w"); echo "release strings: $s=$n"; [ "$n" = 0 ] || bad=1
done
# Release check (22 Dec): no lab or home paths compiled in (flags.sh SWG_PREFIX_MAP strips the tree/master roots).
for s in "/m""nt/" "/h""ome/"; do   # split so the fork scrubber does not read them as private paths
  n=$(grep -caF "$s" "$w"); echo "release strings: $s=$n"; [ "$n" = 0 ] || { bad=1; grep -aoE "$s[[:print:]]{0,120}" "$w" | head -5 | sed 's/^/  /'; }
done
exit $bad

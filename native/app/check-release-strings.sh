#!/usr/bin/env bash
# check-release-strings.sh <SwgClient.wasm> (wasm64 integrator): byte-scan gate for code the owner ruled out of the
# release (2026-12-21: the Rori material-lab and portrait-preview hooks). Fails (exit 1) if any listed string is in the
# binary. build-app.sh runs it after the wasm64 link: blocking once the release-cut patch is in the frozen tree
# (SWG_RELEASE_STRINGS_GATE=1, the default after Codex's cut lands), record-only before that.
set -uo pipefail
w=$1; bad=0
for s in rori-lab roriMaterialLab previewPortrait; do
  n=$(grep -caF "$s" "$w"); echo "release strings: $s=$n"; [ "$n" = 0 ] || bad=1
done
exit $bad

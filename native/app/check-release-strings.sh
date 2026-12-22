#!/usr/bin/env bash
# check-release-strings.sh <SwgClient.wasm> (wasm64 integrator): byte-scan gate for code the owner ruled out of the
# release (2026-12-21: the Rori material-lab and portrait-preview hooks). Fails (exit 1) if any listed string is in the
# binary. build-app.sh runs it after the wasm64 link: blocking once the release-cut patch is in the frozen tree
# (SWG_RELEASE_STRINGS_GATE=1, the default after Codex's cut lands), record-only before that.
set -uo pipefail
w=$1; bad=0
# With SWG_RELEASE_NO_DPVS=1, fail if any dPVS library string is in the wasm, or if any archive in
# SWG_RELEASE_LINK_ARCHIVES (space-separated, the link's inputs) is dpvs.a or defines a DPVS:: symbol.
if [ "${SWG_RELEASE_NO_DPVS:-0}" = 1 ]; then
  for s in N4DPVS "dPVS %d" "dpvs@hybrid" "Hybrid Graphics" "hybrid.fi"; do
    n=$(grep -caF "$s" "$w"); echo "release strings (no dPVS): $s=$n"; [ "$n" = 0 ] || bad=1
  done
  for a in ${SWG_RELEASE_LINK_ARCHIVES:-}; do
    case "$(basename "$a")" in dpvs*.a) echo "release link (no dPVS): $a is the dPVS library"; bad=1; continue;; esac
    n=$(llvm-nm --defined-only "$a" 2>/dev/null | grep -c "4DPVS"); echo "release link (no dPVS): $a DPVS symbols=$n"; [ "$n" = 0 ] || bad=1
  done
fi
exit $bad

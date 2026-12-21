#!/usr/bin/env bash
# run-row-checks.sh <frozen tree> [libdir] (wasm64 integrator): run every logs/hd-parity/rows/*/run-check.sh (or
# run-checks.sh, run.sh) on the tree before
# the P17 ratchet, so code changes can reopen or close rows (the ratchet only reads each check.log). Generic: any row
# worker directory with a run-check.sh. Each result goes to logs/hd-parity/rows-last.tsv (worker, exit, last line);
# output to rows/<worker>/run-check.out. Never fatal (record-only); prints a one-line summary; exits 0.
# With [libdir] (build-all: the archives about to be published), the row workers' test runners listed in ROW_TESTS run
# first against those archives (LIBDIR=libdir, SWG_SRC_TREE=tree), because their checks read the test results.
set -uo pipefail
M=${SWG_PORT_ROOT}; T=$(readlink -f "$1"); LD=${2:-}; H=$M/logs/hd-parity
ROW_TESTS=${ROW_TESTS:-"R3-engine R4-nextgen"}
out=$H/rows-last.tsv; printf 'worker\texit\tsummary\n' > $out.tmp; n=0; bad=0
# Flywheel fresh-proof stage (flywheel/prove.sh): with [libdir], every registered test runner (app/tests, R3, R4, P11
# joystick/ffe, userfs, winsock) runs against exactly this tree and these archives and writes stamped logs, which the
# ratchet requires. It replaces the ROW_TESTS loop (R3/R4 are among its runners). SWG_FLYWHEEL_PROVE=0 skips it.
if [ -n "$LD" ] && [ -z "${SWG_FLYWHEEL:-}" ] && [ "${SWG_FLYWHEEL_PROVE:-1}" != 0 ] && [ -x $M/flywheel/prove.sh ]; then
  n=$((n + 1)); bash $M/flywheel/prove.sh "$T" "$LD" --no-row-checks > $H/prove-last.out 2>&1; rc=$?
  [ $rc = 0 ] || bad=$((bad + 1))
  printf '%s\t%s\t%s\n' "flywheel/prove" "$rc" "$(grep -m1 '^prove wasm' $H/prove-last.out | tr '\t' ' ')" >> $out.tmp
  ROW_TESTS=""
fi
if [ -n "$LD" ]; then for w in $ROW_TESTS; do
  t=$H/rows/$w/run-tests.sh; [ -f $t ] || continue; n=$((n + 1))
  LIBDIR=$LD SWG_SRC_TREE=$T timeout 3600 bash $t > $H/rows/$w/run-tests.out 2>&1; rc=$?
  [ $rc = 0 ] || bad=$((bad + 1))
  printf '%s\t%s\t%s\n' "$w/run-tests" "$rc" "$(tail -1 $H/rows/$w/run-tests.out | tr '\t' ' ')" >> $out.tmp
done; fi
# Order: glob order (run-check.sh, then run-checks.sh, then run.sh), except that a worker listed in AFTER runs only once
# every worker it reads a check.log from has run, so it never reads the previous pass's result. AFTER is
# "worker:dep,dep ..." (P3-sweep's check_p3s.py reads UNOWNED2/, FU-files/ and P3-latent/check.log). Workers not listed
# keep their glob position. A dependency that has no check script is ignored.
AFTER=${ROW_CHECK_AFTER-"P3-sweep:UNOWNED2,FU-files,P3-latent"}
CHECKS=(); for c in $H/rows/*/run-check.sh $H/rows/*/run-checks.sh $H/rows/*/run.sh; do [ -f "$c" ] && CHECKS+=("$c"); done
wk() { basename "$(dirname "$1")"; }
deps_of() { local e; for e in $AFTER; do [ "${e%%:*}" = "$1" ] && echo "${e#*:}" | tr ',' ' '; done; }
ORDERED=(); declare -A DONE=() HELD=() PLACED=()
place() { local c=$1 w d ok h x; [ -n "${PLACED[$c]:-}" ] && return; w=$(wk "$c"); ok=1
  for d in $(deps_of "$w"); do
    for x in "${CHECKS[@]}"; do [ "$(wk "$x")" = "$d" ] && [ -z "${DONE[$d]:-}" ] && ok=0; done
  done
  if [ $ok = 1 ]; then ORDERED+=("$c"); DONE[$w]=1; PLACED[$c]=1; unset 'HELD[$c]'
    for h in "${!HELD[@]}"; do place "$h"; done
  else HELD[$c]=1; fi; }
for c in "${CHECKS[@]}"; do place "$c"; done
for h in "${!HELD[@]}"; do ORDERED+=("$h"); done   # a dependency cycle: run what is left rather than skip it
[ -n "${ROW_CHECK_ORDER_ONLY:-}" ] && { rm -f $out.tmp; for c in "${ORDERED[@]}"; do echo "$(wk "$c")/$(basename "$c")"; done; exit 0; }
for c in "${ORDERED[@]}"; do
  [ -f "$c" ] || continue; w=$(basename $(dirname $c)); n=$((n + 1))
  timeout 1800 bash "$c" "$T" > $(dirname $c)/run-check.out 2>&1; rc=$?
  [ $rc = 0 ] || bad=$((bad + 1))
  printf '%s\t%s\t%s\n' "$w/$(basename $c)" "$rc" "$(tail -1 $(dirname $c)/run-check.out | tr '\t' ' ')" >> $out.tmp
done
# P2 audio checks (logs/hd-parity/audio): each <name>.py / <name>.sh <tree> rewrites <name>.log, which checks.tsv reads.
for c in $H/audio/*.py $H/audio/*.sh; do
  [ -f "$c" ] || continue; n=$((n + 1)); lg=${c%.*}.log
  case $c in *.py) timeout 1800 python3 -I "$c" "$T" > $lg.tmp 2>&1;; *) timeout 1800 bash "$c" "$T" > $lg.tmp 2>&1;; esac; rc=$?
  mv -f $lg.tmp $lg; [ $rc = 0 ] || bad=$((bad + 1))
  printf '%s\t%s\t%s\n' "audio/$(basename $c)" "$rc" "$(tail -1 $lg | tr '\t' ' ')" >> $out.tmp
done
mv $out.tmp $out
echo "row checks: $n run, $bad nonzero ($out)"
exit 0

#!/usr/bin/env bash
# P2 audio: speaker configurations on the shipped browser device (wasm64, AudioWorklet, main on a pthread), in muted
# headless chromium-automation. Runs replacement/clientAudio/tests/worklet_speaker_test.sh and writes
# logs/wasm64-tests/worklet_speaker_test.log, with the GameAudio source hashes against the frozen tree (TREE).
set -uo pipefail
M=${SWG_PORT_ROOT}
TREE=${TREE:-$(readlink -f $M/src)}
W=$M/replacement/clientAudio/src/engine/client/library/clientAudio/src/win32
LOG=$M/logs/wasm64-tests/worklet_speaker_test.log; O=$M/logs/wasm64-tests/worklet_speaker_test.build
mkdir -p $O
$M/replacement/clientAudio/tests/worklet_speaker_test.sh $O $O/run.log > $O/build.log 2>&1; rc=$?
{ echo "tree $(basename $TREE)"
  for f in GameAudio.cpp GameAudio.h GameAudioMilesSpeakers.h; do a=$(sha256sum $W/$f | cut -c1-16); b=$(sha256sum $TREE/engine/client/library/clientAudio/src/win32/$f 2>/dev/null | cut -c1-16); echo "source $f $a tree $b $([ "$a" = "$b" ] && echo same || echo differs)"; done
  cat $O/run.log 2>/dev/null || tail -20 $O/build.log; } > $LOG
cat $LOG | tail -3; exit $rc

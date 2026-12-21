#!/usr/bin/env bash
# P2 audio, E5-419/06: GameAudio output resampler row bounds (wasm64 under node, plus host x64). Source: SWG_SRC_TREE's
# clientAudio when set, else the live replacement. Writes logs/wasm64-tests/audio_resampler_phase_test.out.
set -uo pipefail
M=${SWG_PORT_ROOT}
MA=$M/third_party/miniaudio-0.11.23
W=${SWG_SRC_TREE:+$SWG_SRC_TREE/engine/client/library/clientAudio/src/win32}; W=${W:-$M/replacement/clientAudio/src/engine/client/library/clientAudio/src/win32}
T=$M/app/tests; O=${OUT:-$M/logs/wasm64-tests}/audio_resampler_phase_test.build; LOG=$M/logs/wasm64-tests/audio_resampler_phase_test.out; mkdir -p $O
source ${EMSDK}/emsdk_env.sh >/dev/null 2>&1
g++ -std=c++17 -O2 -DSWG_GAMEAUDIO_NULL_DEVICE -DMA_ENABLE_ONLY_SPECIFIC_BACKENDS -DMA_ENABLE_NULL -I$MA -I$W $T/audio_resampler_phase_test.cpp \
  -lpthread -ldl -lm -o $O/host > $O/build.log 2>&1 || { tail $O/build.log; exit 2; }
em++ -sMEMORY64=1 -std=c++17 -O2 -pthread -I$MA -I$W $T/audio_resampler_phase_test.cpp --pre-js $M/replacement/clientAudio/tests/silent_webaudio.js \
  -sSTACK_SIZE=1048576 -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -Wno-pthreads-mem-growth -Wno-deprecated -Wno-deprecated-pragma -o $O/wasm64.js >> $O/build.log 2>&1 || { tail $O/build.log; exit 2; }
$O/host > $O/host.txt 2>&1; h=$?; node $O/wasm64.js > $O/wasm64.txt 2>&1; w=$?
n=$(grep -h "checks, " $O/host.txt $O/wasm64.txt | awk '{s+=$2} END {print s+0}'); f=$(grep -h "checks, " $O/host.txt $O/wasm64.txt | awk '{s+=$4} END {print s+0}')
[ $h = 0 ] && [ $w = 0 ] || f=$((f+1))
{ echo "source $(sha256sum $W/GameAudio.cpp | cut -c1-16)"; echo "== host x64"; cat $O/host.txt; echo "== wasm64 (node)"; cat $O/wasm64.txt
  echo "audio_resampler_phase_test: $n checks, $f failures"; } > $LOG
tail -n 1 $LOG; [ $f = 0 ]

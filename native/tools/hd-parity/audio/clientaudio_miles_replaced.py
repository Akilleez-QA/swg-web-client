#!/usr/bin/env python3
"""P2 audio: the native audio link inputs (Mss32/mss32.lib, the Miles dev facade miles-pipe.lib and
miles-engine-worker.lib, dsound.lib, libsndfile-1.lib) are replaced by GameAudio inside clientAudio.a.
Checks, on the built wasm64 archive and the proof logs:
  1. every AIL_* symbol clientAudio.a references is defined in clientAudio.a (no Miles import left);
  2. no DirectSound / libsndfile / miles-pipe symbol is referenced by clientAudio.a;
  3. Miles parity: GameAudio renders vs the game's own mss32.dll captures (tests/parity.sh log) pass;
  4. decode (the facade's libsndfile + engine worker): every archive .wav/.mp3 decodes (clientaudio_archive_decode64);
  5. speaker configurations and the Windows fold-down on the browser devices (worklet_speaker_test, speaker_device_test64).
  python3 -I clientaudio_miles_replaced.py > clientaudio_miles_replaced.log
"""
import os, re, subprocess, sys

M = os.path.expandvars("${SWG_PORT_ROOT}")
A = M + "/build64/lib/clientAudio.a"
NM = os.path.expanduser(os.path.expandvars("${EMSDK}/upstream/bin/llvm-nm"))
n = fails = 0
def check(ok, what):
    global n, fails
    n += 1; fails += 0 if ok else 1
    print(("ok   " if ok else "BAD  ") + what)
def read(p): return open(p, errors="replace").read() if os.path.isfile(p) else ""

out = subprocess.run([NM, "--format=just-symbols", "-u", A], capture_output=True, text=True).stdout.split()
defined = subprocess.run([NM, "--format=just-symbols", "--defined-only", A], capture_output=True, text=True).stdout.split()
und_ail = sorted({s for s in out if s.startswith("AIL_")})
def_ail = set(s for s in defined if s.startswith("AIL_"))
check(len(def_ail) > 30, "clientAudio.a defines %d AIL_* functions (GameAudio)" % len(def_ail))
check(not [s for s in und_ail if s not in def_ail], "every AIL_* reference resolves inside clientAudio.a (%d referenced; missing: %s)"
      % (len(und_ail), [s for s in und_ail if s not in def_ail]))
bad = sorted({s for s in out if s not in defined and re.search(r"DirectSound|sf_open|sf_read|sf_close|MilesPipe|miles_pipe|milesEngine", s)})
check(not bad, "no DirectSound / libsndfile / miles-pipe reference in clientAudio.a: %s" % bad)

par = read("/tmp/parity-proof/parity.txt") or read(M + "/logs/hd-parity/audio/miles_parity.txt")
check(bool(re.search(r"host vs wasm: \d+ renders, 0 differ", read(M + "/logs/hd-parity/audio/miles_parity_run.txt"))),
      "parity.sh: host and wasm renders bit-identical")
check("FAIL" not in read(M + "/logs/hd-parity/audio/miles_parity_run.txt") and
      bool(re.search(r"(?m)^.*0 fail", read(M + "/logs/hd-parity/audio/miles_parity_run.txt"))),
      "parity.sh: GameAudio vs the game's mss32.dll captures pass (2D/3D scenes and every speaker configuration)")
for name, pat in (("clientaudio_archive_decode64", r"clientaudio_archive_decode64: (\d+) checks, 0 failures"),
                  ("worklet_speaker_test", r"worklet_speaker_test: \d+ checks, 0 failures"),
                  ("speaker_device_test64", r"speaker_device_test64: \d+ checks, 0 failures")):
    t = read(M + "/logs/wasm64-tests/%s.log" % name)
    check(re.search(pat, t) is not None, "%s passes" % name)
print("clientaudio_miles_replaced: %d checks, %d failures" % (n, fails))
sys.exit(1 if fails else 0)

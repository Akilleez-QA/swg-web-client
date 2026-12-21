#!/usr/bin/env python3
"""P2 audio: Vivox voice chat is an EXCLUSION by the owner's decision (the owner, 2026-12-21: no voice chat in the
browser), not a parity claim. Native x64 ships vivoxsdk.dll and can run voice chat; the browser does not.
Checks that the exclusion is recorded, that it is real (native ships the DLL), and that the wasm layer
(VivoxUnavailable.cpp) reports exactly native's 'vivoxsdk.dll failed to load' path so the rest of the client
(CuiVoiceChatManager etc.) runs its native no-voice branch:
  sLoadVivoxDLL: sets sLoadAttempted then returns false (Vivox.cpp LoadLibraryA == 0);
  sStartService: false (Vivox.cpp: management exe absent -> false).
  python3 -I vivox_exclusion.py [tree] > vivox_exclusion.log
"""
import os, re, sys, zipfile
M = os.path.expandvars("${SWG_PORT_ROOT}")
TREE = sys.argv[1] if len(sys.argv) > 1 else os.path.realpath(M + "/src")
U = os.path.expandvars("${SWG_NEXTGEN_SRC}/external/3rd/library/vivoxSharedWrapper/Vivox.cpp")
n = fails = 0
def check(ok, what):
    global n, fails
    n += 1; fails += 0 if ok else 1
    print(("ok   " if ok else "BAD  ") + what)
def read(p): return open(p, errors="replace").read() if os.path.isfile(p) else ""
def fn(src, name):
    m = re.search(r"\n(?:bool\s+)?%s\s*\([^)]*\)[^{]*\{" % name, src)
    if not m: return ""
    i, d = m.end(), 1
    while d and i < len(src):
        d += {"{": 1, "}": -1}.get(src[i], 0); i += 1
    return src[m.start():i]

collab = read(os.path.expandvars("${SWG_NEXTGEN}/COLLABORATION.md"))
notes = read(M + "/NOTES-client.md")
check("Vivox voice:** excluded by the owner's decision" in collab, "decision recorded on the board (Vivox voice excluded by the owner's decision)")
check("No voice chat in the browser (user decision 2026-12-21" in notes, "decision recorded in NOTES-client.md")
z = os.path.expandvars("${SWG_LAB}/release/swg64-client-x64.zip")
names = zipfile.ZipFile(z).namelist() if os.path.isfile(z) else []
check(any(x.lower().endswith("/vivoxsdk.dll") for x in names) and os.path.isfile(os.path.expandvars("${SWG_LAB}/game/client-x64/vivoxsdk.dll")),
      "exclusion is real: native x64 release ships vivoxsdk.dll (native has voice chat; the browser does not)")
w = read(TREE + "/external/3rd/library/vivoxSharedWrapper/src/linux/VivoxUnavailable.cpp")
u = read(U)
check(bool(w), "tree %s has VivoxUnavailable.cpp" % os.path.basename(TREE))
load_w, start_w = fn(w, "sLoadVivoxDLL"), fn(w, "sStartService")
check(re.search(r"sLoadAttempted\s*=\s*true;\s*return\s+false;", load_w) is not None and
      re.search(r"sLoadAttempted\s*=\s*true;\s*shVivoxDll\s*=\s*LoadLibraryA\(\s*\"vivoxsdk.dll\"\s*\);\s*if\s*\(\s*0\s*==\s*shVivoxDll\s*\)\s*\{[^}]*return\s+false;", fn(u, "sLoadVivoxDLL")) is not None,
      "sLoadVivoxDLL = native's LoadLibraryA failure path (sLoadAttempted, false)")
check(re.search(r"\{\s*return\s+false;\s*\}", start_w) is not None and fn(u, "sStartService").rstrip().endswith("return false;\n}"),
      "sStartService = native's management-exe-absent result (false)")
print("vivox_exclusion: %d checks, %d failures" % (n, fails))
sys.exit(1 if fails else 0)

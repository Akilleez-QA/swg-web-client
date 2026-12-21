#!/usr/bin/env python3
"""P16 config census: every configuration key the native x64 HD SwgClient reads, and whether the wasm64 build
honours it. Read-only over every input; writes only into its own folder (or --out).

Inputs (all overridable on the command line; run.sh passes the frozen tree and the install):
  --tree      frozen wasm64 tree (master/.src-trees/wasm64-*)
  --install   HD install folder holding client.cfg and its includes
  --native    upstream swg-nextgen/src (the native spec)
  --set       published wasm64 archive set (build/sets64/<stamp>); default build/current64
  --gfx-units Codex graphics/terrain unit list (absolute source paths, one per line)
  --renderer  Codex WebGL renderer source dir (draw/ with WebGL.cpp) + --renderer-defs
  --fern      Fernjoin HD cfg glob
  --gateway   web gateway checkout (native route)
  --material-ledger  Codex material10 coverage.json (P14 per-key companion ledger)

Outputs: keys.tsv (one row per key), dead-keys.tsv, wasm-only.tsv, counts.json. Prints keys.tsv path last.
"""
import argparse, glob, json, os, re, subprocess, sys, hashlib
from collections import defaultdict, OrderedDict

ACCOUNT_RE = re.compile(r"qa[0-9a-fA-F]{10}")
SENSITIVE_KEY = re.compile(r"(pass|account|user(name)?$|login(Server|ClientID|ClientPassword)|centralServer|avatar|"
                           r"autoConnect|stationId|sessionId|token|secret|cookie|^address|serverAddress)", re.I)

# ---------------------------------------------------------------------------- C source scanning

def strip_comments(text):
    """Blank // and /* */ comments, keep strings and newlines (line numbers stay valid)."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '"' or c == "'":
            q = c; j = i + 1
            while j < n and text[j] != q:
                if text[j] == "\\": j += 1
                if j < n and text[j] == "\n" and q == "'": break
                j += 1
            out.append(text[i:j + 1]); i = j + 1
        elif text.startswith("//", i):
            j = text.find("\n", i); j = n if j < 0 else j
            out.append(" " * (j - i)); i = j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2); j = n if j < 0 else j + 2
            out.append(re.sub(r"[^\n]", " ", text[i:j])); i = j
        else:
            out.append(c); i += 1
    return "".join(out)


IDENT = re.compile(r"[A-Za-z_]\w*")


def eval_cond(expr, defs):
    """Evaluate a #if expression. Returns True/False or None (unknown macro involved)."""
    unknown = [False]
    def dfn(m):
        name = m.group(1) or m.group(2)
        if name in defs: return " 1 "
        if name in KNOWN_UNDEF: return " 0 "
        unknown[0] = True; return " 0 "
    e = re.sub(r"defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)", dfn, expr)
    def ident(m):
        name = m.group(0)
        if name in ("and", "or", "not"): return name
        if name in defs:
            v = defs[name]; return " (%s) " % (v if v not in (None, "") else "1")
        if name not in KNOWN_UNDEF: unknown[0] = True
        return " 0 "
    e = e.replace("&&", " and ").replace("||", " or ")
    e = re.sub(r"!(?!=)", " not ", e)
    e = IDENT.sub(ident, e)
    e = re.sub(r"(\d+)[uUlL]+", r"\1", e)
    try:
        v = bool(eval(e, {"__builtins__": {}}, {}))
    except Exception:
        return None
    return None if unknown[0] else v


# macros whose absence is meaningful for both builds (release HD x64 and wasm64 are both PRODUCTION=1, no _DEBUG)
KNOWN_UNDEF = {"_DEBUG", "DEBUG", "PLATFORM_WIN32", "WIN32", "_WIN32", "_WIN64", "_M_X64", "PLATFORM_LINUX", "PLATFORM_WASM",
               "__EMSCRIPTEN__", "__wasm__", "__wasm64__", "linux", "LINUX", "__linux__", "_MSC_VER", "VSPS", "FFP",
               "PROFILE_COLLISION", "SWG_CONTACT", "SWG_GL07_RIVER", "SWG_GRADE_PROVIDER", "SWG_GRADE_PINNED_QA",
               "SWG_GL_GATE", "SWG_TRANSFER_PRESENT", "SWG_LAB_ARMOR", "SWG_NATIVE_MATERIALS", "SWG_WASM_NO_OWNER_CAPTURE",
               "DEBUG_LEVEL", "PRODUCTION", "NDEBUG", "CLIENT_MILES_DEV_FACADE", "SWG_NEXTGEN_WORLDFX_LINKED",
               "__LP64__", "UI_BASE_OBJECT_USE_LEAK_FINDER", "RIBBON_DEBUG_FEELERS", "DO_CONFIG_FILE_TEMPLATE_CREATE",
               "ENABLE_FORMATIONS", "_WINDOWS"}

NATIVE_DEFS = {"WIN32": "1", "_WIN32": "1", "_WIN64": "1", "_M_X64": "100", "PLATFORM_WIN32": "1", "_MSC_VER": "1900",
               "NDEBUG": "1", "DEBUG_LEVEL": "0", "PRODUCTION": "1", "_WINDOWS": "1"}
WASM_DEFS = {"LINUX": "1", "linux": "1", "PLATFORM_LINUX": "1", "PLATFORM_WASM": "1", "__EMSCRIPTEN__": "1",
             "__wasm__": "1", "__wasm64__": "1", "__LP64__": "1", "SWG_WASM_NO_OWNER_CAPTURE": "1",
             "DEBUG_LEVEL": "0", "PRODUCTION": "1"}


def guard_map(lines, defs):
    """Per line: (active True/False/None, guard text) for the #if stack."""
    res, stack = [], []   # stack of [value, taken, text]
    i = 0
    while i < len(lines):
        raw = lines[i]; s = raw.strip(); j = i
        while s.endswith("\\") and j + 1 < len(lines):
            j += 1; s = s[:-1] + " " + lines[j].strip()
        m = re.match(r"#\s*(if|ifdef|ifndef|elif|else|endif)\b(.*)", s)
        if m:
            d, rest = m.group(1), m.group(2).strip()
            if d == "ifdef":
                name = rest.split()[0] if rest.split() else ""
                v = True if name in defs else (False if name in KNOWN_UNDEF else None)
                stack.append([v, v is True, "#ifdef " + name])
            elif d == "ifndef":
                name = rest.split()[0] if rest.split() else ""
                v = False if name in defs else (True if name in KNOWN_UNDEF or name.startswith("INCLUDED_") or name.endswith("_H") else None)
                stack.append([v, v is True, "#ifndef " + name])
            elif d == "if":
                v = eval_cond(rest, defs); stack.append([v, v is True, "#if " + rest])
            elif d == "elif" and stack:
                top = stack[-1]
                if top[1]: top[0] = False
                else:
                    v = eval_cond(rest, defs); top[0] = v if top[0] is not None or v is not None else None
                    if top[0] is None and v is False: top[0] = None
                    top[1] = top[1] or v is True
                top[2] = "#elif " + rest
            elif d == "else" and stack:
                top = stack[-1]
                top[0] = None if top[0] is None else (not top[1] and top[0] is False)
                top[1] = True; top[2] = "#else of " + top[2]
            elif d == "endif" and stack:
                stack.pop()
        for k in range(i, j + 1):
            act = True; txt = []
            for v, _, t in stack:
                if v is False: act = False
                elif v is None and act is True: act = None
                if v is not True: txt.append(t)
            res.append((act, " && ".join(txt)))
        i = j + 1
    return res


def split_args(s, start):
    """s[start] is just after '('. Return (args, end index after ')')."""
    depth, cur, args, i = 0, [], [], start
    while i < len(s):
        c = s[i]
        if c in "\"'":
            q = c; j = i + 1
            while j < len(s) and s[j] != q:
                if s[j] == "\\": j += 1
                j += 1
            cur.append(s[i:j + 1]); i = j + 1; continue
        if c in "([{": depth += 1
        elif c in ")]}":
            if depth == 0:
                args.append("".join(cur).strip()); return args, i + 1
            depth -= 1
        elif c == "," and depth == 0:
            args.append("".join(cur).strip()); cur = []; i += 1; continue
        cur.append(c); i += 1
    return args, i


STR = re.compile(r'^\s*(?:L)?"((?:[^"\\]|\\.)*)"\s*$')
CALL = re.compile(r"\bConfigFile\s*::\s*getKey(Bool|Int|Float|String|Tag)\s*\(")
SECCALL = re.compile(r"(?:->|\.)\s*getKey(Bool|Int|Float|String|Tag|Count|Exists)\s*\(")
GETSECTION = re.compile(r"\bConfigFile\s*::\s*getSection\s*\(")
DEFINE = re.compile(r"^\s*#\s*define\s+(\w+)\s*\(([^)]*)\)(.*)$")
REGOPT = re.compile(r"\bregisterOption\s*\(")
REGFLAG = re.compile(r"\bDebugFlags\s*::\s*registerFlag\s*\(")


def vcxproj_defs(native_root):
    """Release (DEBUG_LEVEL=0 / NDEBUG) preprocessor definitions of every native project, by library directory."""
    out = {}
    for f in glob.glob(os.path.join(native_root, "**/build/win32/*.vcxproj"), recursive=True):
        lib = os.path.relpath(f, native_root).split("/build/win32/")[0]
        name = os.path.basename(f)[:-8]
        if lib.endswith("Direct3d9") and name != "Direct3d9_vsps": continue
        try: t = open(f, encoding="utf-8", errors="replace").read()
        except OSError: continue
        cands = re.findall(r"<PreprocessorDefinitions>([^<]*)", t)
        rel = [c for c in cands if "DEBUG_LEVEL=0" in c] or [c for c in cands if "NDEBUG" in c and "_DEBUG" not in c]
        if not rel: continue
        d = {}
        for item in rel[0].split(";"):
            item = item.strip()
            if not item or item.startswith("%("): continue
            k, _, v = item.partition("="); d[k] = v or "1"
        out[lib] = d
    return out


def wasm_lib_defs(flags_sh):
    """lib_defs() case block of master/flags.sh: per-library -D flags of the wasm64 build."""
    out = {}
    try: t = open(flags_sh).read()
    except OSError: return out
    m = re.search(r"lib_defs\(\)\s*\{(.*?)\n[^\n]*\bfi;\s*\}|lib_defs\(\)\s*\{(.*?)esac;?\s*\}", t, re.S)
    if not m: return out
    for lm in re.finditer(r"^\s*([\w|]+)\)\s*echo\s+\"([^\"]*)\"", m.group(0), re.M):
        defs = dict((k, v or "1") for k, _, v in (x[2:].partition("=") for x in lm.group(2).split() if x.startswith("-D")))
        for lib in lm.group(1).split("|"): out.setdefault(lib, {}).update(defs)
    return out


def lib_of(rel):
    m = re.match(r"(.*?/library/[^/]+|engine/client/application/Direct3d9|game/client/application/SwgClient|nextgen/[^/]+)/", rel)
    return m.group(1) if m else ""


class Source:
    def __init__(self, path, label, defs):
        self.path, self.label = path, label
        try:
            with open(path, encoding="latin-1") as f: self.raw = f.read()
        except OSError:
            self.raw = ""
        self.text = strip_comments(self.raw)
        self.lines = self.text.split("\n")
        self.offs = [0]
        for l in self.lines: self.offs.append(self.offs[-1] + len(l) + 1)
        self.guards = guard_map(self.lines, defs)

    def line_of(self, pos):
        lo, hi = 0, len(self.offs) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self.offs[mid] <= pos: lo = mid
            else: hi = mid - 1
        return lo + 1

    def guard(self, line):
        return self.guards[line - 1] if 0 < line <= len(self.guards) else (True, "")


def literal(expr):
    m = STR.match(expr or "")
    if m: return m.group(1)
    parts = re.findall(r'"((?:[^"\\]|\\.)*)"', expr or "")
    if parts and re.fullmatch(r'\s*(?:"(?:[^"\\]|\\.)*"\s*)+', expr): return "".join(parts)
    return None


def resolve_ident(src, name, pos):
    """Resolve a char* identifier to a string: nearest preceding assignment/define in the file, else any."""
    if not re.fullmatch(r"[A-Za-z_][\w:]*", name or ""): return None
    base = name.split("::")[-1]
    pats = [re.compile(r"\b%s\s*(?:\[\s*\])?\s*=\s*((?:\"(?:[^\"\\]|\\.)*\"\s*)+)" % re.escape(base)),
            re.compile(r"#\s*define\s+%s\s+((?:\"(?:[^\"\\]|\\.)*\"\s*)+)" % re.escape(base)),
            re.compile(r"\b%s\s*\(\s*((?:\"(?:[^\"\\]|\\.)*\"\s*)+)\)" % re.escape(base))]
    best = None
    for p in pats:
        for m in p.finditer(src.text):
            v = literal(m.group(1))
            if v is None: continue
            if m.start() <= pos and (best is None or m.start() > best[0] or best[0] > pos): best = (m.start(), v)
            elif best is None: best = (m.start() + 10**9, v)
    return best[1] if best else None


def enclosing_function(src, pos):
    """Name and parameter names of the function whose body contains pos (heuristic)."""
    depth = 0; i = pos
    while i > 0:
        c = src.text[i]
        if c == "}": depth += 1
        elif c == "{":
            if depth == 0:
                head = src.text[max(0, i - 400):i]
                m = re.search(r"(\w+)\s*\(([^()]*)\)\s*(?:const)?\s*$", head)
                if m and m.group(1) not in ("if", "for", "while", "switch", "catch"):
                    params = [re.findall(r"(\w+)\s*(?:=[^,]*)?$", p.strip()) for p in m.group(2).split(",")]
                    return m.group(1), [p[0] if p else "" for p in params]
                if m is None: return None, []
            else:
                depth -= 1
        i -= 1
    return None, []


def resolve_param(src, expr, pos):
    """If expr is a parameter of the enclosing function, return the literals passed at its call sites."""
    fn, params = enclosing_function(src, pos)
    if not fn or expr not in params: return []
    idx = params.index(expr); vals = []
    for m in re.finditer(r"\b%s\s*\(" % re.escape(fn), src.text):
        args, _ = split_args(src.text, m.end())
        if len(args) > idx:
            v = literal(args[idx])
            if v is not None: vals.append((v, src.line_of(m.start())))
    return vals


def resolve_format(src, expr, pos):
    """Key built by sprintf/snprintf/FormattedString into a buffer: return the format as a wildcard pattern."""
    if not re.fullmatch(r"\w+", expr or ""): return None
    window = src.text[max(0, pos - 900):pos]
    ms = list(re.finditer(r"\b(?:_?s?n?printf|sprintf_s|_snprintf)\s*\(\s*%s\s*,(?:[^,\"]*,)?\s*\"([^\"]+)\"" % re.escape(expr), window))
    if not ms:
        ms = list(re.finditer(r"\b%s\s*=\s*[^;]*?sprintf\s*\(\s*\"([^\"]+)\"" % re.escape(expr), window))
    if not ms: return None
    return re.sub(r"%[-+ #0]*\d*(?:\.\d+)?[hlLzjt]*[diuxXsfgec]", "*", ms[-1].group(1))


def resolve_table(src, expr):
    """Table-driven keys (x.key, controls[i].key): string literals opening brace initialisers in the file."""
    if not re.fullmatch(r"[\w\[\]\.]+\.\w+|[\w]+\[\w+\]", expr or ""): return []
    vals = []
    for m in re.finditer(r'\{\s*"([A-Za-z][A-Za-z0-9_]{2,})"\s*,', src.text):
        vals.append((m.group(1), src.line_of(m.start())))
    return vals


def parse_default(typ, args):
    """getKeyX(sec, key, default[, lazy]) or (sec, key, index, default)."""
    rest = args[2:]
    if not rest: return ""
    if len(rest) >= 2:
        a, b = rest[0], rest[1]
        if typ == "Bool":
            if b in ("true", "false") and a not in ("true", "false") and re.fullmatch(r"-?\d+", a): return b
            return a
        if b in ("true", "false"): return a
        if re.fullmatch(r"-?\d+", a): return b
    return rest[0]


def scan(src, rel, out, opts_out, wasm):
    """Append reader records found in one source file."""
    t = src.text
    # macro wrappers defined in this file
    macros = {}
    for li, line in enumerate(src.lines):
        m = DEFINE.match(line)
        if not m: continue
        body = m.group(3); j = li
        while body.rstrip().endswith("\\") and j + 1 < len(src.lines):
            j += 1; body = body.rstrip()[:-1] + " " + src.lines[j]
        params = [p.strip() for p in m.group(2).split(",")]
        cm = CALL.search(body)
        if cm:
            args, _ = split_args(body, cm.end())
            macros[m.group(1)] = (cm.group(1), args, params, li + 1); continue
        for rx, typ in ((REGFLAG, "debugflag"), (REGOPT, "option")):
            rm = rx.search(body)
            if rm:
                args, _ = split_args(body, rm.end())
                if len(args) >= 3: macros[m.group(1)] = (typ, args[1:3], params, li + 1)
                break

    def emit(typ, sec_expr, key_expr, default, pos, via, macro_args=None):
        line = src.line_of(pos)
        act, gtxt = src.guard(line)
        if act is False: return
        secs = []
        s = literal(sec_expr)
        if s is not None: secs = [(s, "")]
        else:
            r = resolve_ident(src, sec_expr, pos)
            if r is not None: secs = [(r, "")]
            else:
                pv = resolve_param(src, sec_expr, pos)
                secs = [(v, "param@%d" % l) for v, l in pv] or [("?" + sec_expr, "unresolved-section")]
        keys = []
        k = literal(key_expr)
        if k is not None: keys = [(k, "")]
        else:
            r = resolve_ident(src, key_expr, pos)
            if r is not None: keys = [(r, "")]
            else:
                pv = resolve_param(src, key_expr, pos)
                fm = None if pv else resolve_format(src, key_expr, pos)
                if pv: keys = [(v, "param@%d" % l) for v, l in pv]
                elif fm: keys = [(fm, "format")]
                else:
                    tv = resolve_table(src, key_expr)
                    keys = [(v, "table@%d" % l) for v, l in tv] or [("?" + key_expr, "unresolved-key")]
        for sv, sn in sorted(set(secs)):
            for kv, kn in sorted(set(keys)):
                out.append({"section": sv, "key": kv, "type": typ, "default": default, "file": rel, "line": line,
                            "guard": gtxt if act is None else "", "via": ";".join(x for x in (via, sn, kn) if x),
                            "uncertain": act is None or kn.startswith("unresolved") or sn.startswith("unresolved")})

    for m in CALL.finditer(t):
        line = src.line_of(m.start())
        if DEFINE.match(src.lines[line - 1]) or src.lines[line - 1].lstrip().startswith("#"): continue
        before = t[max(0, m.start() - 80):m.start()]
        if re.search(r"(int|bool|float|Tag|char\s*\*|char const\s*\*)\s*$", before.split("\n")[-1]) and \
           re.search(r"\)\s*$", t[m.end():m.end() + 200].split("{")[0].split(";")[0] or "") is None:
            pass
        args, _ = split_args(t, m.end())
        if len(args) < 2: continue
        if re.match(r"(const\s+)?(char|int|bool|float)\b", args[0]): continue   # declaration, not a call
        emit(m.group(1), args[0], args[1], parse_default(m.group(1), args), m.start(), "")

    for name, (typ, margs, params, dline) in macros.items():
        for m in re.finditer(r"\b%s\s*\(" % re.escape(name), t):
            line = src.line_of(m.start())
            if line == dline or src.lines[line - 1].lstrip().startswith("#"): continue
            args, _ = split_args(t, m.end())
            env = dict(zip(params, args))
            def sub(e):
                e = re.sub(r"#\s*(\w+)", lambda mm: '"%s"' % env.get(mm.group(1), mm.group(1)) if mm.group(1) in env else mm.group(0), e)
                return re.sub(r"\b(\w+)\b", lambda mm: env.get(mm.group(1), mm.group(1)) if mm.group(1) in env else mm.group(0), e) \
                    if not literal(e) else e
            sec = sub(margs[0]) if margs else ""
            key = sub(margs[1]) if len(margs) > 1 else ""
            dflt = sub(parse_default(typ, margs)) if len(margs) > 2 and typ not in ("debugflag", "option") else ""
            emit(typ, sec, key, dflt.strip("() "), m.start(), "macro " + name)

    # ConfigFile::getSection("X") ... ->getKeyY("k", ...)
    for m in GETSECTION.finditer(t):
        args, end = split_args(t, m.end())
        if not args: continue
        sec = literal(args[0]) or resolve_ident(src, args[0], m.start()) or "?" + args[0]
        window = t[end:end + 1500]
        stop = re.search(r"\n\}", window); window = window[:stop.start()] if stop else window
        found = False
        for sm in SECCALL.finditer(window):
            sargs, _ = split_args(window, sm.end())
            if not sargs: continue
            found = True
            typ = sm.group(1)
            dflt = sargs[2] if len(sargs) > 2 else (sargs[1] if typ in ("Count", "Exists") and len(sargs) > 1 else "")
            pos = end + sm.start()
            k = literal(sargs[0]) or resolve_ident(src, sargs[0], pos)
            line = src.line_of(pos); act, g = src.guard(line)
            if act is False: continue
            out.append({"section": sec, "key": k or "?" + sargs[0], "type": typ, "default": dflt, "file": rel, "line": line,
                        "guard": g if act is None else "", "via": "getSection", "uncertain": act is None or not k})
        if not found:
            line = src.line_of(m.start()); act, g = src.guard(line)
            if act is not False:
                out.append({"section": sec, "key": "*", "type": "Section", "default": "", "file": rel, "line": line,
                            "guard": g if act is None else "", "via": "getSection (whole section)", "uncertain": True})

    for m in REGFLAG.finditer(t):
        line = src.line_of(m.start())
        if src.lines[line - 1].lstrip().startswith("#"): continue
        args, _ = split_args(t, m.end())
        if len(args) < 3 or re.match(r"(bool|const|char)\b", args[0]): continue
        act, g = src.guard(line)
        if act is False: continue
        sec = literal(args[1]) or resolve_ident(src, args[1], m.start()) or "?" + args[1]
        key = literal(args[2]) or resolve_ident(src, args[2], m.start()) or "?" + args[2]
        out.append({"section": sec, "key": key, "type": "debugflag", "default": "", "file": rel, "line": line,
                    "guard": g if act is None else "", "via": "DebugFlags::registerFlag", "uncertain": act is None})

    for m in REGOPT.finditer(t):
        line = src.line_of(m.start())
        if src.lines[line - 1].lstrip().startswith("#"): continue
        if re.search(r"\bvoid\s+(\w+::)*registerOption\s*\($", t[max(0, m.start() - 60):m.end()]): continue
        args, _ = split_args(t, m.end())
        if len(args) < 3: continue
        act, g = src.guard(line)
        if act is False: continue
        sec = literal(args[1]) or resolve_ident(src, args[1], m.start()) or "?" + args[1]
        key = literal(args[2]) or resolve_ident(src, args[2], m.start()) or "?" + args[2]
        mgr = re.search(r"(\w+OptionManager)\s*::\s*$|(\w+)\s*(?:->|\.)\s*$", t[max(0, m.start() - 60):m.start()])
        opts_out.append({"section": sec, "key": key, "type": "option", "default": args[0], "file": rel, "line": line,
                         "guard": g if act is None else "", "via": (mgr.group(1) or mgr.group(2)) if mgr else "registerOption",
                         "uncertain": act is None})


def scan_nextgen_parser(src, rel):
    """NextGenConfig.cpp: its own nextgen.cfg parser (normKey == "x" inside domain blocks)."""
    dom_names = {"SEC_ANY": "NextGen", "SEC_RENDERER": "NextGen/Renderer", "SEC_POST": "NextGen/PostProcessing",
                 "SEC_SHADOWS_AO": "NextGen/ShadowsAO", "SEC_ENV_WATER": "NextGen/EnvironmentWater",
                 "SEC_AUDIO_ANIM": "NextGen/AudioAnimation", "SEC_GAME_FEEL": "NextGen/GameFeel",
                 "SEC_GL08_VULKAN": "NextGen/Gl08Vulkan"}
    rows, dom = [], None
    for i, line in enumerate(src.lines):
        dm = re.search(r"if\s*\(\s*domain\s*==\s*SEC_ANY\s*\|\|\s*domain\s*==\s*(SEC_\w+)|if\s*\(\s*domain\s*==\s*(SEC_\w+)\s*\)", line)
        if dm: dom = dm.group(1) or dm.group(2)
        km = re.search(r'if\s*\(\s*normKey\s*==\s*"(\w+)"', line)
        if km and dom:
            nxt = " ".join(src.lines[i:i + 3])
            fm = re.search(r"cfg\.(\w+)\.(\w+)|cfg\.(\w+)\b", nxt)
            field = (fm.group(1) + "." + fm.group(2)) if fm and fm.group(1) else (fm.group(3) if fm else "")
            aliases = re.findall(r'normKey\s*==\s*"(\w+)"', line)
            rows.append({"section": dom_names.get(dom, dom), "key": km.group(1), "aliases": aliases, "field": field,
                         "file": rel, "line": i + 1})
    return rows


# ---------------------------------------------------------------------------- include closure (wasm headers)

class TreeIndex:
    def __init__(self, roots):
        self.by_tail = defaultdict(list)
        for root in roots:
            for dp, dns, fns in os.walk(root, followlinks=False):
                dns[:] = [d for d in dns if not d.startswith(".")]
                for fn in fns:
                    if fn.endswith((".h", ".hpp", ".inc", ".cpp", ".def", ".inl")):
                        p = os.path.join(dp, fn)
                        self.by_tail[fn.lower()].append(p)

    def resolve(self, includer, inc, avoid_win32):
        cand = os.path.normpath(os.path.join(os.path.dirname(includer), inc))
        if os.path.exists(cand): return cand
        tail = "/" + inc.replace("\\", "/").lower().lstrip("./")
        cs = [p for p in self.by_tail.get(os.path.basename(inc).lower(), []) if p.lower().endswith(tail)]
        if avoid_win32:
            pref = [p for p in cs if "/src/win32/" not in p]
            cs = pref or cs
        if not cs: return None
        def common(p):
            return len(os.path.commonprefix([p, includer]))
        return max(cs, key=common)


def closure(tus, index, avoid_win32=True):
    seen, todo = set(), list(tus)
    while todo:
        f = todo.pop()
        if f in seen or not os.path.exists(f): continue
        seen.add(f)
        try:
            with open(f, encoding="latin-1") as h: txt = h.read()
        except OSError:
            continue
        for m in re.finditer(r'^\s*#\s*include\s*"([^"]+)"', txt, re.M):
            r = index.resolve(f, m.group(1), avoid_win32)
            if r and r not in seen: todo.append(r)
    return seen


# ---------------------------------------------------------------------------- cfg files

def parse_cfg_chain(folder, first, extra, log):
    """ConfigFile semantics: sections case-sensitive, a repeated key appends; readers take the last value."""
    vals = OrderedDict()     # (section, key) -> list of (value, file, line)
    def load(name, depth=0):
        p = os.path.join(folder, name)
        if depth > 8 or not os.path.isfile(p):
            log.append("missing include %s" % name); return
        sec = None
        with open(p, encoding="latin-1") as f:
            for n, line in enumerate(f, 1):
                s = line.strip()
                if not s or s.startswith("#") and not s.startswith("#include"): continue
                m = re.match(r'\.include\s+"?([^"\s]+)"?', s)
                if m: load(m.group(1), depth + 1); continue
                m = re.match(r"\[(.+?)\]", s)
                if m: sec = m.group(1).strip(); continue
                m = re.match(r"([^=\s]+)\s*=\s*(.*)$", s)
                if m and sec:
                    vals.setdefault((sec, m.group(1)), []).append((m.group(2).strip(), name, n))
    load(first)
    for e in extra: load(e)
    return vals


def parse_plain_cfg(path):
    vals, sec = OrderedDict(), None
    with open(path, encoding="latin-1") as f:
        for n, line in enumerate(f, 1):
            s = line.strip()
            if not s or s.startswith("#"): continue
            m = re.match(r"\[(.+?)\]", s)
            if m: sec = m.group(1).strip(); continue
            m = re.match(r"([^=\s]+)\s*=\s*(.*)$", s)
            if m and sec: vals.setdefault((sec, m.group(1)), []).append((m.group(2).strip(), os.path.basename(path), n))
    return vals


def safe_value(key, v):
    if not v: return ""
    if SENSITIVE_KEY.search(key): return "<redacted>"
    v = ACCOUNT_RE.sub("<redacted>", v)
    return v.replace("\t", " ")[:80]


# ---------------------------------------------------------------------------- ownership and severity

def owner_for(section, key, files):
    s, k, f = section.lower(), key.lower(), " ".join(files).lower()
    if s == "nextgen/materials" or "pixelshaderprogramdata" in f or "staticshaderdata" in f: return "material10"
    if s.startswith("nextgen/environmentwater") or k.startswith("river") or s in ("clientterrain", "clientproceduralterrainappearance_levelofdetail", "sharedterrain") \
       or "terrain" in f or "flora" in k: return "terrain10"
    if "shadow" in k or s == "nextgen/shadowsao" or "contact" in k or "shadowmanager" in f: return "critic10"
    if s.startswith("nextgen/postprocessing") or s.startswith("clientgraphics") or s.startswith("direct3d9") or \
       s.startswith("clientparticle") or s.startswith("clienttexturerenderer") or "/direct3d9/" in f or \
       "clientgraphics" in f or "clientparticle" in f or "clienttexturerenderer" in f or "webgl" in f or \
       s.startswith("nextgen/renderer") or s.startswith("nextgen/gl08") or s == "clientobject" and ("detail" in k or "fade" in k):
        return "codex"
    if s.startswith("clientaudio") or s.startswith("nextgen/audio") or "clientaudio" in f or "miles" in k: return "P2-audio"
    if s.startswith("clientdirectinput") or "directinput" in f or "win32user" in f or s == "clientuserinterface" and \
       any(x in k for x in ("cursor", "ime", "mouse", "keyboard", "clipboard")): return "P11-input-window"
    if s.startswith("sharedfile") or s == "sharedutility" and k in ("cache",) or "screenshot" in k or "chatlog" in k or \
       "optionmanager" in f or "profile" in k and s.startswith("client"): return "P12-files"
    if s.startswith("sharedmemorymanager") or s == "sharedfoundation" or s.startswith("sharedthread") or \
       s.startswith("sharedsynchronization") or "registry" in f: return "P13-system"
    if s.startswith("sharednetwork") or s == "station" or "login" in k or "server" in k or s.startswith("sharednetworkmessages"): return "network"
    if "video" in k or "movie" in f or "bink" in k: return "video"
    if s.startswith("clientgame") and any(x in k for x in ("camera", "preload", "loading", "load")): return "P6P7-load-camera"
    return "unowned"


PLAYER_SECTIONS = ("clientgraphics", "direct3d9", "clientterrain", "clientproceduralterrain", "clientobject", "clientaudio",
                   "clientgame", "clientuserinterface", "nextgen", "clientskeletalanimation", "clientparticle",
                   "clienttexturerenderer", "swgclient", "clientanimation", "clientdirectinput", "sharedutility/worldsnapshot")
DEBUG_WORDS = re.compile(r"(debug|trace|log|report|profil|dump|verbose|test|assert|validate|lab$|qa$|^draw\w*ids?$|^show|"
                         r"warning|fatal|break|benchmark|stat|metric|timing|telemetry|watch|reload|editor|spew)", re.I)


def severity(section, key, install_present):
    if DEBUG_WORDS.search(key) and not install_present: return "debug"
    if section.lower().startswith(PLAYER_SECTIONS) or install_present: return "player-visible"
    return "internal"


# player visibility ranking for the top-20 list (summary only)
RANK = ["screenwidth", "screenheight", "windowed", "borderless", "antialias", "uiscal", "farplane", "fieldofview", "detaillevel",
        "flora", "shadow", "terrain", "fog", "sky", "cloud", "bloom", "postprocess", "scene", "river", "material", "remaster",
        "brightness", "gamma", "contrast", "mip", "sound", "speaker", "skipintro", "cursor", "lod", "fade", "light"]


def rank(row):
    k = (row["section"] + "/" + row["key"]).lower()
    for i, w in enumerate(RANK):
        if w in k: return i - (5 if row["install_value"] else 0)
    return len(RANK) - (5 if row["install_value"] else 0)


# ---------------------------------------------------------------------------- main


def gateway_head(g):
    """Commit of the gateway checkout the census read (flywheel: the input must be identifiable per freeze)."""
    try:
        r = subprocess.run(["git", "-C", g, "rev-parse", "HEAD"], capture_output=True, text=True, timeout=20)
        d = subprocess.run(["git", "-C", g, "status", "--porcelain", "--", "lib/native-app.js"], capture_output=True, text=True, timeout=20)
        return (r.stdout.strip()[:12] or None) and r.stdout.strip()[:12] + ("-dirty" if d.stdout.strip() else "")
    except Exception:
        return None

def gateway_list(t, name, depth=0):
    """Resolve `const <name> = [...]` in the gateway source, expanding `...OTHER` spreads. The name must match as a
    whole word: `CFG_NAMES` must not match `STOCK_CFG_NAMES` (flywheel fix, 2026-12-21: the fork split the list into
    STOCK_CFG_NAMES + HD_CFG_NAMES and the old regex read the stock list, reopening 59 honoured rows)."""
    m = re.search(r"(?<![A-Za-z0-9_$])" + re.escape(name) + r"\s*=\s*\[([^\]]*)\]", t, re.S)
    if not m or depth > 8: return None
    out = []
    for tok in re.finditer(r"'([^']+)'|\"([^\"]+)\"|\.\.\.\s*([A-Za-z_$][A-Za-z0-9_$]*)", m.group(1)):
        if tok.group(3):
            sub = gateway_list(t, tok.group(3), depth + 1)
            if sub is None: return None
            out += sub
        else:
            out.append(tok.group(1) or tok.group(2))
    return out

def main():
    ap = argparse.ArgumentParser()
    M = os.path.expandvars("${SWG_PORT_ROOT}")
    Q = os.path.expandvars("${SWG_LAB}/evidence/akhd-stack/pass44/wasm/qualification")
    ap.add_argument("--tree", required=True)
    ap.add_argument("--install", default=M + "/app/online/install-hd-v29-login")
    ap.add_argument("--native", default=os.path.expandvars("${SWG_NEXTGEN_SRC}"))
    ap.add_argument("--set", default=M + "/build/current64")
    ap.add_argument("--gfx-units", default=Q + "/naboo/terrain64/frozen104314/units")
    ap.add_argument("--gfx-window", default=Q + "/naboo/terrain64/window104314/src")
    ap.add_argument("--renderer", default=Q + "/desktop/world92g16/draw")
    ap.add_argument("--renderer-extra", default=Q + "/desktop/memory64/m5/source/Profile.cpp")
    ap.add_argument("--renderer-defs", default="SWG_GL_GATE SWG_TRANSFER_PRESENT SWG_GRADE_PROVIDER SWG_CONTACT SWG_GL07_RIVER")
    ap.add_argument("--fern", default=os.path.expandvars("${SWG_LAB}/evidence/akhd-stack/pass44/fernjoin/*.cfg"))
    ap.add_argument("--gateway", default=os.path.expandvars("${SWG_LAB}/source/swg-web-client-pr"))
    ap.add_argument("--material-ledger", default=Q + "/presence/surface92/fern64/coverage.json")
    ap.add_argument("--app-sources", default="game/client/application/SwgClient/src/win32/WinMain.cpp "
                    "game/client/application/SwgClient/src/win32/ClientMain.cpp "
                    "game/client/application/SwgClient/src/win32/FirstSwgClient.cpp nextgen/NextGenConfig/NextGenConfig.cpp")
    ap.add_argument("--flags", default=M + "/flags.sh")
    ap.add_argument("--out", default=os.path.dirname(os.path.abspath(__file__)))
    ap.add_argument("--ar", default=os.path.expanduser(os.path.expandvars("${EMSDK}/upstream/bin/llvm-ar")))
    a = ap.parse_args()
    T = os.path.abspath(a.tree); N = a.native; log = []

    # ---- native reader set: the SwgClient link scope (P14 owns the exact TU list; this is the library scope)
    scope = ["engine/client/library", "engine/client/application/Direct3d9", "engine/shared/library", "external/ours/library",
             "game/client/library/swgClientUserInterface", "game/shared/library", "game/client/application/SwgClient", "nextgen"]
    skip = re.compile(r"/(src/linux|tests|server|sharedDatabaseInterface|sharedStatusWindow|swgClientQtWidgets|"
                      r"swgClientAutomation|Gl08SmokeTest|build)/", re.I)
    NATIVE_LIB = vcxproj_defs(N)
    WASM_LIB = wasm_lib_defs(a.flags)
    WASM_LIB["clientAudio"] = dict(WASM_LIB.get("clientAudio", {}), SWG_MINIAUDIO="1", SWG_WEB_AUDIO_WORKLET="1")
    for d in list(NATIVE_LIB.values()) + list(WASM_LIB.values()): KNOWN_UNDEF.update(d.keys())
    native_files = []
    for sc in scope:
        for dp, dns, fns in os.walk(os.path.join(N, sc)):
            dns[:] = [d for d in dns if not d.startswith(".")]
            for fn in fns:
                p = os.path.join(dp, fn)
                if fn.endswith((".cpp", ".h", ".inc", ".hpp", ".inl", ".c")) and not skip.search(p.replace(N, "") + "/"):
                    native_files.append(p)
    native, native_opts, ngparse = [], [], []
    for p in native_files:
        with open(p, encoding="latin-1") as f: head = f.read()
        if "getKey" not in head and "registerOption" not in head and "registerFlag" not in head and "normKey" not in head and "getSection" not in head: continue
        rel = os.path.relpath(p, N); nd = dict(NATIVE_DEFS); nd.update(NATIVE_LIB.get(lib_of(rel), {}))
        src = Source(p, "native", nd)
        scan(src, rel, native, native_opts, False)
        if rel.endswith("NextGenConfig/NextGenConfig.cpp"): ngparse = scan_nextgen_parser(src, rel)
    native = native + native_opts   # registered options fall back to ConfigFile (OptionManager::find*)
    # drop the ConfigFile/OptionManager implementations themselves
    native = [r for r in native if not re.search(r"sharedFoundation/src/shared/ConfigFile\.(cpp|h)$|OptionManager\.(cpp|h)$|sharedDebug/src/shared/DebugFlags\.cpp$", r["file"])]
    native_opts = [r for r in native_opts if not re.search(r"OptionManager\.(cpp|h)$", r["file"]) or "LocalMachineOptionManager.cpp" in r["file"] or "CurrentUserOptionManager.cpp" in r["file"]]

    # ---- wasm64 compiled set
    setdir = os.path.realpath(a.set); tus, unmapped = [], []
    for arch in sorted(glob.glob(os.path.join(setdir, "*.a"))):
        try:
            members = subprocess.run([a.ar, "t", arch], capture_output=True, text=True, check=True).stdout.split()
        except Exception as e:
            log.append("cannot list %s: %s" % (arch, e)); continue
        for mbr in members:
            if "__" not in mbr: continue
            base = mbr[:-2] if mbr.endswith(".o") else mbr
            rel = base.replace("__", "/")
            for ext in ("", ".cpp", ".c", ".cc"):
                p = os.path.join(T, rel + ext)
                if os.path.isfile(p) and not (ext == "" and not rel.endswith((".cpp", ".c"))): tus.append(p); break
            else:
                unmapped.append(os.path.basename(arch) + ":" + mbr)
    for rel in a.app_sources.split():
        tus.append(os.path.join(T, rel))
    gfx_units = []
    if os.path.isfile(a.gfx_units):
        gfx_units = [l.strip() for l in open(a.gfx_units) if l.strip()]
    if os.path.isdir(a.gfx_window):
        gfx_units += [p for p in glob.glob(os.path.join(a.gfx_window, "**/*.cpp"), recursive=True)]
    gfx_roots = sorted({u.split("/engine/")[0] for u in gfx_units if "/engine/" in u})
    renderer = [os.path.join(a.renderer, "WebGL.cpp")] if os.path.isfile(os.path.join(a.renderer, "WebGL.cpp")) else []
    if os.path.isfile(a.renderer_extra): renderer.append(a.renderer_extra)
    index = TreeIndex([T] + gfx_roots + [a.renderer, os.path.dirname(a.renderer_extra), a.gfx_window])
    compiled = closure(tus + gfx_units + renderer, index, avoid_win32=True)
    rdefs = dict(WASM_DEFS); rdefs.update({d: "1" for d in a.renderer_defs.split()})
    wasm, wasm_opts, wasm_ng = [], [], []
    for p in sorted(compiled):
        try:
            with open(p, encoding="latin-1") as f: head = f.read()
        except OSError:
            continue
        if "getKey" not in head and "registerOption" not in head and "registerFlag" not in head and "normKey" not in head and "getSection" not in head: continue
        rel = os.path.relpath(p, T) if p.startswith(T + "/") else p.replace(os.path.expandvars("${SWG_LAB}/evidence/akhd-stack/pass44/wasm/"), "wasm/")
        if p.startswith(os.path.abspath(a.renderer)) or p == a.renderer_extra: defs = rdefs
        else:
            defs = dict(WASM_DEFS); lr = re.sub(r"^.*?/(engine|game|nextgen)/", r"\1/", rel)
            defs.update(WASM_LIB.get(os.path.basename(lib_of(lr)), {}))
        src = Source(p, "wasm", defs)
        scan(src, rel, wasm, wasm_opts, True)
        if p.endswith("NextGenConfig/NextGenConfig.cpp"): wasm_ng = scan_nextgen_parser(src, rel)
    wasm = wasm + wasm_opts
    wasm = [r for r in wasm if not re.search(r"sharedFoundation/src/shared/ConfigFile\.(cpp|h)$|OptionManager\.(cpp|h)$|sharedDebug/src/shared/DebugFlags\.cpp$", r["file"])]
    # readers present in the tree source but not compiled (for evidence)
    tree_layer = {}
    try:
        for line in open(os.path.join(T, "FROZEN.sha256")):
            p = line.split("  ", 1)[1].strip()[2:]; tree_layer[p] = True
    except OSError:
        pass

    # ---- install values (native load order: client.cfg chain, then the launcher's @custom.cfg @remaster_gfx.cfg)
    inst = parse_cfg_chain(a.install, "client.cfg", ["custom.cfg", "remaster_gfx.cfg"], log)
    not_loaded = {}
    for extra in ("user.cfg",):
        p = os.path.join(a.install, extra)
        if os.path.isfile(p): not_loaded.update(parse_plain_cfg(p))
    ngcfg = parse_plain_cfg(os.path.join(a.install, "nextgen.cfg")) if os.path.isfile(os.path.join(a.install, "nextgen.cfg")) else {}
    fern = OrderedDict()
    for p in sorted(glob.glob(a.fern)):
        for k, v in parse_plain_cfg(p).items(): fern.setdefault(k, []).extend(v)

    # ---- gateway (native route): delivered cfg names, command line, page-config keys
    gw_cfgs, gw_args, gw_keys = None, None, []
    na = os.path.join(a.gateway, "lib/native-app.js")
    if os.path.isfile(na):
        t = open(na).read()
        gw_cfgs = gateway_list(t, "CFG_NAMES")   # flywheel: \bCFG_NAMES, spreads resolved (HD edition list)
        gw_args = gateway_list(t, "NATIVE_ARGS")
    for p in [os.path.join(a.gateway, "public/native/boot.mjs")] + \
             glob.glob(os.path.join(T, "wasm/**/*.js"), recursive=True) + \
             glob.glob(os.path.join(T, "engine/**/src/linux/*.js"), recursive=True):
        try: t = open(p, encoding="latin-1").read()
        except OSError: continue
        for m in re.finditer(r"\b(SWG_[A-Z0-9_]+)\s*:|config\(\s*'(SWG_[A-Z0-9_]+)'", t):
            k = m.group(1) or m.group(2)
            gw_keys.append((k, os.path.relpath(p, a.gateway) if p.startswith(a.gateway) else os.path.relpath(p, T),
                            t[:m.start()].count("\n") + 1))
    native_args_files = [x[1:] for x in (gw_args or []) if x.startswith("@")]
    expected_args = ["custom.cfg", "remaster_gfx.cfg"]
    loaded_files = {"client.cfg", "login.cfg", "live.cfg", "preload.cfg", "options.cfg", "custom.cfg", "remaster_gfx.cfg"}

    # ---- material10 ledger
    ledger = {}
    if os.path.isfile(a.material_ledger):
        d = json.load(open(a.material_ledger))
        lsha = hashlib.sha256(open(a.material_ledger, "rb").read()).hexdigest()[:8]
        for k, v in d.get("settings", {}).items(): ledger[("NextGen/Materials", k)] = (v, lsha)

    # ---- overrides
    overrides = {}
    op = os.path.join(a.out, "overrides.tsv")
    if os.path.isfile(op):
        lines = [l.rstrip("\n").split("\t") for l in open(op) if l.strip() and not l.startswith("#")]
        if lines:
            hdr = [h.strip().lower() for h in lines[0]]
            for l in lines[1:]:
                r = dict(zip(hdr, l + [""] * len(hdr)))
                if r.get("id"): overrides[r["id"]] = r

    # ---- assemble rows
    def keyid(sec, key): return (sec, key)
    nat = defaultdict(list); was = defaultdict(list)
    for r in native: nat[keyid(r["section"], r["key"])].append(r)
    for r in wasm: was[keyid(r["section"], r["key"])].append(r)
    nat_lc = defaultdict(list)
    for k in nat: nat_lc[(k[0].lower(), k[1].lower())].append(k)
    rows = []

    def fmt_readers(rs, n=3):
        locs = sorted({"%s:%d" % (r["file"], r["line"]) for r in rs})
        return ";".join(locs[:n]) + (" (+%d)" % (len(locs) - n) if len(locs) > n else "")

    for k in sorted(nat, key=lambda x: (x[0].lower(), x[1].lower())):
        sec, key = k; nr = nat[k]; wr = was.get(k, [])
        iv = inst.get(k); fv = fern.get(k)
        if "*" in key and not iv:
            pat = re.compile("^" + re.escape(key).replace("\\*", ".*") + "$")
            hits = [v for (s2, k2), v in inst.items() if s2 == sec and pat.match(k2)]
            if hits: iv = hits[-1]
            fh = [v for (s2, k2), v in fern.items() if s2 == sec and pat.match(k2)]
            if fh: fv = fh[-1]
        ival = iv[-1][0] if iv else ""; ifile = "%s:%d" % (iv[-1][1], iv[-1][2]) if iv else ""
        uncertain = any(r["uncertain"] for r in nr) and all(r["uncertain"] for r in nr)
        typ = sorted({r["type"] for r in nr}); dflt = sorted({r["default"] for r in nr if r["default"] != ""})
        wasm_compiled = "yes" if wr else "no"
        same_file = any(os.path.basename(w["file"]) == os.path.basename(n_["file"]) for w in wr for n_ in nr)
        reach, status, ev = "", "", []
        if sec.startswith("?") or key.startswith("?"):
            status = "unknown"; ev.append("section/key expression not resolved statically")
        elif not wr:
            status = "reader-not-compiled"
            where = sorted({re.sub(r"/src/.*", "", r["file"]) for r in nr})
            winonly = all("/src/win32/" in r["file"] or "/Direct3d9/" in r["file"] for r in nr)
            ev.append(("native reader lives only in win32/ or Direct3d9 sources; " if winonly else "") +
                      "no compiled wasm64 TU reads it (" + ",".join(where)[:120] + ")")
            # was the reader's source in the tree but filtered by a wasm guard?
            blocked = []
            for r in nr:
                tp = os.path.join(T, r["file"])
                if os.path.isfile(tp) and tp in compiled:
                    blocked.append(r)
            if blocked:
                status = "ignored"; reach = "wasm-side preprocessor branch removes the read"
                ev.append("reader file is compiled but the read sits in a native-only branch: " + fmt_readers(blocked, 2))
        else:
            unc = all(r["uncertain"] for r in wr)
            status = "unknown" if unc else "honoured"
            if unc: ev.append("wasm reader guarded by " + (wr[0]["guard"] or "unresolved expression"))
            # per-site parity: a native reader file with no wasm counterpart reading this key
            wnames = {os.path.basename(w["file"]) for w in wr}
            has_renderer = any("/draw/" in w["file"] or w["file"].endswith("Profile.cpp") for w in wr)
            lost = sorted({r["file"] for r in nr if os.path.basename(r["file"]) not in wnames and
                           not (has_renderer and "/Direct3d9/" in r["file"])})
            if lost and not unc:
                status = "partial"
                ev.append("native reader sites with no wasm64 counterpart: " + ";".join(lost[:3]) + (" (+%d)" % (len(lost) - 3) if len(lost) > 3 else ""))
            if not same_file: ev.append("wasm reads it from a different file than native (replacement)")
            plat = [w for w in wr if w["file"] in tree_layer]
            if plat: ev.append("reader comes from the platform/patches layer: " + fmt_readers(plat, 2))
        # gateway/edition: does the value reach the client?
        if iv:
            src_file = iv[-1][1]
            if gw_cfgs is not None and src_file not in gw_cfgs:
                status = "overridden"; reach = "gateway does not deliver %s" % src_file
            if src_file in expected_args and gw_args is not None and src_file not in native_args_files:
                status = "overridden"; reach = "gateway command line omits @%s" % src_file
        ld = ledger.get(k)
        tags = []
        if any(r["type"] == "option" for r in nr): tags.append("option")
        if all(r["type"] == "debugflag" for r in nr): tags.append("debugflag")
        if "*" in key: tags.append("pattern")
        if ld:
            v, lsha = ld; tags.append("material10")
            ev.append("material10 ledger coverage.json@%s: %s, native %s, gummirror=%s%s" %
                      (lsha, v.get("status"), ",".join(v.get("native", [])), v.get("reference"),
                       (" (" + v["notes"] + ")") if v.get("notes") else ""))
            if v.get("status") in ("ordinary candidate", "partial") and status == "reader-not-compiled":
                ev.append("candidate fern64 (SWG_NATIVE_MATERIALS) not in the shipping wasm64 link")
        if uncertain and status == "honoured": status = "unknown"
        files = [r["file"] for r in nr]
        owner = "material10" if ld else owner_for(sec, key, files)
        rid = "cfg-" + re.sub(r"[^A-Za-z0-9_./-]+", "_", sec) + "/" + re.sub(r"[^A-Za-z0-9_.-]+", "_", key)
        row = OrderedDict([("id", rid), ("category", "config"), ("kind", "configfile"), ("section", sec), ("key", key),
               ("path", sec + "/" + key), ("feature", "cfg [%s] %s" % (sec, key)),
               ("native_reader", fmt_readers(nr)), ("type", ",".join(typ)), ("default", "|".join(dflt)[:60].replace("\t", " ")),
               ("install_value", safe_value(key, ival)), ("install_file", ifile),
               ("fern_value", safe_value(key, fv[-1][0]) if fv else ""),
               ("wasm_compiled", wasm_compiled), ("wasm_reader", fmt_readers(wr)), ("reach", reach),
               ("status", status), ("severity", "debug" if all(r["type"] == "debugflag" for r in nr) and not iv else severity(sec, key, bool(iv) or bool(fv))), ("owner", owner),
               ("tags", ",".join(tags)), ("evidence", "; ".join(ev)[:400])])
        rows.append(row)

    # material10 ledger keys with no native ConfigFile reader found by the scan: still one row each (no duplicates)
    have = {(r["section"], r["key"]) for r in rows}
    for (sec, key), (v, lsha) in sorted(ledger.items()):
        if (sec, key) in have: continue
        iv = inst.get((sec, key)); fv = fern.get((sec, key))
        rows.append(OrderedDict([("id", "cfg-%s/%s" % (sec, key)), ("category", "config"), ("kind", "configfile"),
            ("section", sec), ("key", key), ("path", sec + "/" + key), ("feature", "cfg [%s] %s" % (sec, key)),
            ("native_reader", ";".join("fernjoin:Direct3d9_" + x.replace(":", ".cpp:") for x in v.get("native", []))),
            ("type", "Bool"), ("default", ""), ("install_value", safe_value(key, iv[-1][0]) if iv else ""),
            ("install_file", "%s:%d" % (iv[-1][1], iv[-1][2]) if iv else ""), ("fern_value", safe_value(key, fv[-1][0]) if fv else ""),
            ("wasm_compiled", "no"), ("wasm_reader", ""), ("reach", ""), ("status", "reader-not-compiled"),
            ("severity", "player-visible" if v.get("status") != "native QA only" else "debug"), ("owner", "material10"),
            ("tags", "material10,ledger-only"),
            ("evidence", "material10 ledger coverage.json@%s: %s, gummirror=%s; reader exists only in the Fernjoin x64 overlay (ledger lines), not in the upstream spec; no wasm64 reader; fern64 SWG_NATIVE_MATERIALS candidate not linked" %
             (lsha, v.get("status"), v.get("reference")))]))

    # nextgen.cfg keys (NextGenConfig's own parser; not ConfigFile)
    wng = {(r["section"], r["key"]) for r in wasm_ng}
    text_cache = {}
    ng_wasm_files = [p for p in compiled if p.endswith((".cpp", ".h", ".inc"))]
    ng_native_files = [p for p in native_files if not skip.search(p)]
    for r in ngparse:
        sec, key = r["section"], r["key"]
        iv = None
        for (s2, k2), v in ngcfg.items():
            if k2.lower() in r["aliases"] and (s2.lower() == sec.lower() or sec == "NextGen"): iv = v
        field = r["field"]
        def consumers_in(files):
            found = []
            if not field: return found
            pat = re.compile(r"\.\s*" + r"\s*\.\s*".join(map(re.escape, field.split("."))) + r"\b")
            for p in files:
                if p.endswith(("NextGenConfig.cpp", "NextGenConfig.h", "ClientMain.cpp")): continue
                t = text_cache.get(p)
                if t is None:
                    try: t = open(p, encoding="latin-1").read()
                    except OSError: t = ""
                    text_cache[p] = t
                if "." in t and pat.search(t): found.append(os.path.basename(p))
            return found
        consumers = consumers_in(ng_wasm_files)
        nconsumers = consumers_in(ng_native_files)
        compiled_parser = (sec, key) in wng
        if not compiled_parser: status = "reader-not-compiled"; ev = "NextGenConfig parser not compiled"
        elif consumers: status = "honoured"; ev = "parsed; field %s used by %s" % (field, ",".join(sorted(set(consumers))[:3]))
        elif not nconsumers: status = "honoured"; ev = "parsed; field %s has no consumer in native either (parity; dead on both)" % (field or "?")
        else: status = "ignored"; ev = "parsed, but native consumers %s of field %s are not compiled in wasm64" % (",".join(sorted(set(nconsumers))[:3]), field or "?")
        rows.append(OrderedDict([("id", "ngcfg-%s/%s" % (sec, key)), ("category", "config-nextgen"), ("kind", "nextgen.cfg"),
            ("section", sec), ("key", key), ("path", sec + "/" + key), ("feature", "nextgen.cfg [%s] %s" % (sec, key)),
            ("native_reader", "%s:%d" % (r["file"], r["line"])), ("type", "nextgen"), ("default", "stock_safe"),
            ("install_value", safe_value(key, iv[-1][0]) if iv else ""), ("install_file", "%s:%d" % (iv[-1][1], iv[-1][2]) if iv else ""),
            ("fern_value", ""), ("wasm_compiled", "yes" if compiled_parser else "no"), ("wasm_reader", "%s:%d" % (r["file"], r["line"]) if compiled_parser else ""),
            ("reach", ""), ("status", status), ("severity", "player-visible" if iv else "internal"),
            ("owner", owner_for(sec, key, [r["file"]])), ("tags", "nextgen-parser"), ("evidence", ev)]))

    # apply hand overrides
    for row in rows:
        o = overrides.get(row["id"])
        if not o: continue
        for f in ("owner", "status", "severity"):
            if o.get(f): row[f] = o[f]
        if o.get("note"): row["evidence"] = (row["evidence"] + "; override: " + o["note"]).strip("; ")
        row["tags"] = ",".join(x for x in (row["tags"], "override") if x)

    # ---- dead keys: loaded by ConfigFile in the install, read by no native or wasm reader
    read_any = {(r["section"], r["key"]) for r in native + wasm}
    read_lc = {(s.lower(), k.lower()) for s, k in read_any}
    wild = {r["section"] for r in native + wasm if r["key"] == "*"}
    dead = []
    for (sec, key), v in not_loaded.items():
        dead.append((sec, key, safe_value(key, v[-1][0]), "%s:%d" % (v[-1][1], v[-1][2]),
                     "user.cfg is never loaded (ClientMain: never read user.cfg)" + ("; a reader exists" if (sec, key) in read_any else "; no reader either")))
    for (sec, key), v in list(inst.items()) + [(k, v) for k, v in fern.items()]:
        if (sec, key) in read_any or sec in wild: continue
        if any(s2 == sec and "*" in k2 and re.match("^" + re.escape(k2).replace("\\*", ".*") + "$", key) for s2, k2 in read_any): continue
        why = "no reader"
        if (sec.lower(), key.lower()) in read_lc: why = "case mismatch with a reader"
        src_file = v[-1][1]
        if src_file.startswith("fern"): why = "no reader in the upstream spec or wasm64 (Fernjoin x64 overlay key: spec gap, see P14)"
        if sec.lower().startswith("nextgen") and ngcfg is not None and src_file not in ("nextgen.cfg",):
            if any((key.lower() in r["aliases"]) for r in ngparse): why += "; NextGenConfig only parses nextgen.cfg"
        dead.append((sec, key, safe_value(key, v[-1][0]), "%s:%d" % (src_file, v[-1][2]), why))
    for (sec, key), v in ngcfg.items():
        if not any(key.lower() in r["aliases"] and (sec.lower() == r["section"].lower() or r["section"] == "NextGen") for r in ngparse) \
           and (sec, key) not in read_any:
            dead.append((sec, key, safe_value(key, v[-1][0]), "nextgen.cfg:%d" % v[-1][2], "NextGenConfig has no such key in this domain"))
    dead = sorted(set(dead))

    # ---- wasm-only: ConfigFile keys read only by wasm64 TUs, and page-config keys the gateway/runtime adds
    wonly = []
    nat_keys = set(nat)
    for k in sorted(set(was) - nat_keys):
        wr = was[k]
        wonly.append((k[0], k[1], "configfile", fmt_readers(wr), safe_value(k[1], inst[k][-1][0]) if k in inst else ""))
    for k, f, l in sorted(set(gw_keys)):
        wonly.append(("<page>", k, "Module/page config", "%s:%d" % (f, l), ""))

    # ---- write outputs
    os.makedirs(a.out, exist_ok=True)
    cols = list(rows[0].keys()) if rows else []
    kp = os.path.join(a.out, "keys.tsv")
    with open(kp + ".tmp", "w") as f:
        f.write("# P16 config census. tree=%s set=%s install=%s generated by census.py\n" % (os.path.basename(T), os.path.basename(setdir), a.install))
        f.write("\t".join(cols) + "\n")
        for r in rows:
            f.write("\t".join(ACCOUNT_RE.sub("<redacted>", str(r[c])).replace("\t", " ").replace("\n", " ") for c in cols) + "\n")
    os.replace(kp + ".tmp", kp)
    with open(os.path.join(a.out, "dead-keys.tsv"), "w") as f:
        f.write("section\tkey\tvalue\tfile\twhy\n")
        for d in dead: f.write("\t".join(d) + "\n")
    with open(os.path.join(a.out, "wasm-only.tsv"), "w") as f:
        f.write("section\tkey\tkind\treader\tinstall_value\n")
        for d in wonly: f.write("\t".join(d) + "\n")
    counts = defaultdict(int); by_kind = defaultdict(lambda: defaultdict(int)); by_owner = defaultdict(lambda: defaultdict(int))
    for r in rows:
        counts[r["status"]] += 1; by_kind[r["kind"].split(":")[0]][r["status"]] += 1; by_owner[r["owner"]][r["status"]] += 1
    top = sorted([r for r in rows if r["status"] in ("ignored", "overridden", "reader-not-compiled", "partial") and r["severity"] == "player-visible"
                  and r["kind"] == "configfile"], key=lambda r: (rank(r), r["section"], r["key"]))
    meta = {"tree": os.path.basename(T), "frozen_sha": hashlib.sha256(open(os.path.join(T, "FROZEN.sha256"), "rb").read()).hexdigest()[:8]
            if os.path.isfile(os.path.join(T, "FROZEN.sha256")) else "", "set": os.path.basename(setdir),
            "gfx_units": len(gfx_units), "renderer": a.renderer, "compiled_files_scanned": len(compiled),
            "native_files_scanned": len(native_files), "unmapped_archive_members": len(unmapped),
            "rows": len(rows), "by_status": dict(counts), "by_kind": {k: dict(v) for k, v in by_kind.items()},
            "by_owner": {k: dict(v) for k, v in by_owner.items()}, "dead_keys": len(dead), "wasm_only": len(wonly),
            "material10_rows": sum("material10" in r["tags"] for r in rows),
            "gateway_cfgs": gw_cfgs, "gateway_args": gw_args, "gateway_head": gateway_head(a.gateway), "log": log[:50],
            "top_player_visible": [(r["section"], r["key"], r["status"], r["install_value"], r["owner"]) for r in top[:20]]}
    json.dump(meta, open(os.path.join(a.out, "counts.json"), "w"), indent=1)
    write_summary(os.path.join(a.out, "summary.md"), meta, rows, dead, wonly, top)
    if unmapped:
        open(os.path.join(a.out, "unmapped-members.txt"), "w").write("\n".join(unmapped) + "\n")
    print(json.dumps({"rows": len(rows), "by_status": dict(counts), "dead": len(dead), "wasm_only": len(wonly)}))
    print(kp)


def write_summary(path, meta, rows, dead, wonly, top):
    st = ["honoured", "partial", "ignored", "overridden", "reader-not-compiled", "unknown"]
    L = ["# P16 config census: native x64 HD SwgClient keys vs wasm64", "",
         "Generated by `census.py` (rerun: `run.sh <frozen tree> [install]`). Tree `%s` (FROZEN.sha256 %s), set `%s`, "
         "%d Codex graphics units, renderer `%s`." % (meta["tree"], meta["frozen_sha"], meta["set"], meta["gfx_units"],
                                                     meta["renderer"].split("/wasm/")[-1]), "",
         "## Counts", "", "| kind | rows | " + " | ".join(st) + " |", "|---|---:|" + "---:|" * len(st)]
    for kind, d in sorted(meta["by_kind"].items()):
        L.append("| %s | %d | " % (kind, sum(d.values())) + " | ".join(str(d.get(x, 0)) for x in st) + " |")
    tot = meta["by_status"]
    L.append("| **all** | %d | " % meta["rows"] + " | ".join(str(tot.get(x, 0)) for x in st) + " |")
    L += ["", "Dead keys (set in the install or Fernjoin cfgs, read by no native or wasm64 reader): %d. "
          "wasm64-only keys (ConfigFile keys only wasm64 reads, plus page/Module config the gateway adds): %d. "
          "Rows merged from the material10 ledger: %d." % (meta["dead_keys"], meta["wasm_only"], meta["material10_rows"]), "",
          "## Open rows by owner", "", "| owner | " + " | ".join(st[1:]) + " |", "|---|" + "---:|" * (len(st) - 1)]
    for o, d in sorted(meta["by_owner"].items()):
        if sum(d.get(x, 0) for x in st[1:]): L.append("| %s | " % o + " | ".join(str(d.get(x, 0)) for x in st[1:]) + " |")
    L += ["", "## Most player-visible ignored / overridden / not-compiled / partial keys", "",
          "| # | section | key | status | install | fernjoin | owner | evidence |", "|---:|---|---|---|---|---|---|---|"]
    for i, r in enumerate(top[:20], 1):
        L.append("| %d | %s | %s | %s | %s | %s | %s | %s |" % (i, r["section"], r["key"], r["status"], r["install_value"] or "-",
                 r["fern_value"] or "-", r["owner"], r["evidence"][:140].replace("|", "/")))
    L += ["", "## Not yet honoured, full list", ""]
    for r in sorted(rows, key=lambda r: (r["status"], r["owner"], r["section"], r["key"])):
        if r["status"] != "honoured":
            L.append("- `%s` [%s] %s: %s (%s)" % (r["status"], r["section"], r["key"], r["owner"], r["evidence"][:160]))
    open(path, "w").write("\n".join(ACCOUNT_RE.sub("<redacted>", l) for l in L) + "\n")


if __name__ == "__main__":
    main()

#!/usr/bin/env node
// Zero-dependency, strictly read-only CLI that audits all public/native/*.mjs
// helper modules against lib/native-app.js OWN route registration, Node-only
// import/global restrictions, dynamic ESM import health, and optional
// validateGraphV3() / validateGraphV4() self-verification.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NATIVE_DIR_REL = 'public/native';
const OWN_MAP_REL = 'lib/native-app.js';
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function safeText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try { return String(value); } catch { return '[unserializable]'; }
}

function redactSecrets(text) {
  return safeText(text)
    .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s'"`<>]*)/gi, url => {
      const schemeEnd = url.indexOf('://') + 3;
      let rest = url.slice(schemeEnd);
      const slash = rest.search(/[/\\?#]/);
      const authority = slash >= 0 ? rest.slice(0, slash) : rest;
      const at = authority.lastIndexOf('@');
      if (at >= 0) rest = '[REDACTED]@' + rest.slice(at + 1);
      const qf = rest.search(/[?#]/);
      if (qf >= 0) rest = rest.slice(0, qf) + '[REDACTED]';
      return url.slice(0, schemeEnd) + rest;
    })
    .replace(/(?<![^\s@:/'"`<>])[^\s@:/'"`<>]+:[^\s@:/'"`<>]+@/g, '[REDACTED]@')
    .replace(/((?:Authorization|Proxy-Authorization)\s*:\s*)(?:(?:Basic|Bearer|Digest|Token|ApiKey)\s+)?[^\r\n]+/gi, (m, prefix) => {
      const scheme = /^(?:Basic|Bearer|Digest|Token|ApiKey)\s+/i.exec(m.slice(prefix.length));
      return scheme ? `${prefix}${scheme[0]}[REDACTED]` : `${prefix}[REDACTED]`;
    })
    .replace(/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/((?:X-Api-Key|Api-Key)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|api_key|apikey|secret|client_secret|password|passwd|pwd|sig|signature|jwt|session|security_token)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(^|[\s'"`(\[,;]|--)((?:token|access_token|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^\s&'"`<>#,;\])]+/gi, '$1$2[REDACTED]')
    .replace(/(file:\/\/)[^\s'"`<>)]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+)'(?:\/|[A-Za-z]:\\)[^']*'/gi, "$1'[PATH]'");
}

const USAGE = `Usage: node tools/native-modules-check.mjs [options]

Strictly read-only audit of all ${NATIVE_DIR_REL}/*.mjs helper modules.
Verifies ${OWN_MAP_REL} OWN registration, absence of Node-only imports/globals,
dynamic ESM import health, export counts, byte sizes, SHA-256 hashes, and
validateGraphV3() / validateGraphV4() when exported.

Options:
  --json         Print structured JSON report to stdout
  --strict       Treat strict invariants (empty dir, orphan OWN routes, MIME mismatch) as failures
  --glue <file>  Check generated SwgClient.mjs EM_ASM arguments without running the client
  --root <dir>   Override repository root directory (default: parent of tools/)
  -h, --help     Show this help message
`;

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function parseArgs(argv) {
  const out = {
    json: false,
    strict: false,
    help: false,
    root: DEFAULT_ROOT,
  };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (raw === '-h' || raw === '--help') {
      out.help = true;
      continue;
    }
    if (raw === '--json') {
      out.json = true;
      continue;
    }
    if (raw === '--strict') {
      out.strict = true;
      continue;
    }
    if (raw === '--glue' || raw.startsWith('--glue=')) {
      const value = raw === '--glue' ? argv[++i] : raw.slice('--glue='.length);
      if (out.glue || typeof value !== 'string' || !value.trim() || value.includes('\0') || (raw === '--glue' && value.startsWith('-'))) {
        throw new UsageError('Expected one file for --glue');
      }
      out.glue = resolve(value);
      continue;
    }
    if (raw === '--root' || raw.startsWith('--root=')) {
      const value = raw === '--root' ? argv[++i] : raw.slice('--root='.length);
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!trimmed || trimmed.includes('\0') || (raw === '--root' && trimmed.startsWith('-'))) {
        throw new UsageError('Missing value for --root');
      }
      out.root = resolve(trimmed);
      continue;
    }
    if (raw.startsWith('-')) {
      throw new UsageError(`Unknown option: ${redactSecrets(raw)}`);
    }
    throw new UsageError(`Unexpected argument: ${redactSecrets(raw)}`);
  }
  return out;
}

function escapesBase(baseDir, targetPath) {
  const rel = relative(baseDir, targetPath);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function readRegularBuffer(filePath, maxBytes = MAX_FILE_BYTES) {
  const fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd, { bigint: true });
    if (st.isDirectory()) throw Object.assign(new Error(`EISDIR: illegal operation on a directory, read '${basename(filePath)}'`), { code: 'EISDIR' });
    if (!st.isFile()) throw new Error(`Not a regular file: ${basename(filePath)}`);
    if (st.size > BigInt(maxBytes)) throw new Error(`File exceeds ${maxBytes} bytes: ${basename(filePath)}`);
    const buf = Buffer.allocUnsafe(maxBytes + 1);
    let total = 0;
    while (total <= maxBytes) {
      const got = readSync(fd, buf, total, buf.length - total, total);
      if (got <= 0) break;
      total += got;
    }
    if (total > maxBytes) throw new Error(`File exceeds ${maxBytes} bytes: ${basename(filePath)}`);
    return buf.subarray(0, total);
  } finally {
    closeSync(fd);
  }
}

function safeFormatIssue(value) {
  if (typeof value === 'string') return value;
  if (value?.message !== undefined) return safeText(value.message);
  if (value?.code !== undefined) return safeText(value.code);
  try {
    return JSON.stringify(value);
  } catch {
    return safeText(value);
  }
}

// Parse `const OWN = new Map([ [route, [relPath, mimeType]], ... ])` from lib/native-app.js.
export function parseOwnMap(sourceText) {
  if (typeof sourceText !== 'string') {
    throw new Error('OWN map source must be a string');
  }
  const stripped = stripComments(sourceText);
  const blockMatch = /(?:export\s+)?const\s+OWN\s*=\s*new\s+Map\s*\(\s*\[([\s\S]*?)\]\s*\)\s*;/.exec(stripped);
  if (!blockMatch) {
    throw new Error('Could not locate OWN Map declaration in lib/native-app.js');
  }
  const body = blockMatch[1];
  const entries = [];
  const byTarget = new Map();
  const entryRe = /\[\s*(['"])([^'"]+)\1\s*,\s*\[\s*(['"])([^'"]+)\3\s*,\s*(['"])([^'"]+)\5\s*,?\s*\]\s*,?\s*\]/g;
  let match;
  while ((match = entryRe.exec(body)) !== null) {
    const route = match[2];
    const target = match[4];
    const mimeType = match[6];
    const entry = { route, target, mimeType };
    entries.push(entry);
    if (!byTarget.has(target)) {
      byTarget.set(target, []);
    }
    byTarget.get(target).push(entry);
  }
  if (entries.length === 0) {
    throw new Error('OWN Map in lib/native-app.js contains no parseable entries');
  }
  return { entries, byTarget };
}

// Strip // and /* */ comments while preserving string literals and newlines
// so line numbers stay accurate and import/string specifiers remain intact.
export function stripComments(source) {
  const len = source.length;
  let out = '';
  let i = 0;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < len && source[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += source[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = source[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += source[i];
          i++;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'new', 'yield', 'await', 'else', 'do', 'export', 'default', 'instanceof',
]);

// Produce two views of JS source while preserving newlines:
// - withoutComments: comments replaced with spaces, string/template literals preserved
// - codeOnly: comments and string/template/regex literal text replaced with spaces
//   (template ${...} interpolation expressions preserved as code)
function stripSource(source) {
  const withoutComments = [];
  const codeOnly = [];
  const PAREN_REGEX_FLAG = 1;
  const PAREN_BLOCK_FLAG = 2;
  const BLOCK_PRECEDING_KEYWORDS = new Set(['else', 'do', 'try', 'finally', 'catch']);
  let lastSig = '';
  let lastWord = '';
  let inWord = false;
  let afterDot = false;
  let wordIsProperty = false;
  let adjOp = '';
  let adjEq = false;
  let isArrow = false;
  let lastIsIncDec = false;
  let lastParenFlags = 0;
  let lastBraceWasBlock = false;
  const parenStack = [];
  const braceStack = [];
  const recordCode = (str, trackDelimiters = true) => {
    for (let k = 0; k < str.length; k += 1) {
      const c = str[k];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        inWord = false;
        adjOp = '';
        adjEq = false;
        continue;
      }
      if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$') {
        if (inWord) {
          lastWord += c;
        } else {
          lastWord = c;
          wordIsProperty = afterDot;
          afterDot = false;
        }
        inWord = true;
        adjOp = '';
        adjEq = false;
        isArrow = false;
        lastIsIncDec = false;
      } else {
        if (trackDelimiters) {
          if (c === '(') {
            let flags = 0;
            if (!wordIsProperty) {
              if (lastWord === 'if' || lastWord === 'while' || lastWord === 'for' || lastWord === 'with') {
                flags = PAREN_REGEX_FLAG | PAREN_BLOCK_FLAG;
              } else if (lastWord === 'switch' || lastWord === 'catch') {
                flags = PAREN_BLOCK_FLAG;
              }
            }
            parenStack.push(flags);
          } else if (c === ')') {
            lastParenFlags = parenStack.pop() ?? 0;
          } else if (c === '{') {
            const isBlock = (
              isArrow ||
              lastSig === '' ||
              lastSig === ';' ||
              (lastSig === '{' && braceStack[braceStack.length - 1] === 'block') ||
              (lastSig === '}' && lastBraceWasBlock) ||
              (lastSig === ')' && (lastParenFlags & PAREN_BLOCK_FLAG) !== 0) ||
              (!wordIsProperty && BLOCK_PRECEDING_KEYWORDS.has(lastWord))
            );
            braceStack.push(isBlock ? 'block' : 'expr');
          } else if (c === '}') {
            lastBraceWasBlock = (braceStack.pop() ?? 'expr') === 'block';
          }
        } else if (c === '}') {
          lastBraceWasBlock = false;
        }
        if ((c === '+' || c === '-') && adjOp === c) {
          lastIsIncDec = true;
          adjOp = '';
        } else if (c === '+' || c === '-') {
          lastIsIncDec = false;
          adjOp = c;
        } else {
          lastIsIncDec = false;
          adjOp = '';
        }
        isArrow = adjEq && c === '>';
        adjEq = c === '=';
        afterDot = c === '.';
        wordIsProperty = false;
        lastWord = '';
        inWord = false;
      }
      lastSig = c;
    }
  };
  const canStartRegex = () => (
    lastSig === '' ||
    (lastSig === ')' ? (lastParenFlags & PAREN_REGEX_FLAG) !== 0
      : lastSig === '}' ? lastBraceWasBlock
        : !lastIsIncDec && '([{,;:=!&|?+-*%^~<>'.includes(lastSig)) ||
    (!wordIsProperty && REGEX_PRECEDING_KEYWORDS.has(lastWord))
  );
  const push = (str, isCode, trackDelimiters = true) => {
    withoutComments.push(str);
    codeOnly.push(isCode ? str : str.replace(/[^\r\n]/g, ' '));
    if (isCode) recordCode(str, trackDelimiters);
    else {
      lastSig = '"';
      lastWord = '';
      inWord = false;
      afterDot = false;
      wordIsProperty = false;
      adjOp = '';
      adjEq = false;
      isArrow = false;
      lastIsIncDec = false;
    }
  };
  const pushComment = str => {
    const blank = str.replace(/[^\r\n]/g, ' ');
    withoutComments.push(blank);
    codeOnly.push(blank);
    inWord = false;
    adjOp = '';
    adjEq = false;
  };

  let i = 0;
  const n = source.length;
  const templateBraceStack = [];

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '}' && templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === 0) {
      templateBraceStack.pop();
      push('}', true, false);
      i += 1;
      const tailStart = i;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) {
          i += 2;
        } else if (source[i] === '`') {
          i += 1;
          push(source.slice(tailStart, i), false);
          break;
        } else if (source[i] === '$' && source[i + 1] === '{') {
          push(source.slice(tailStart, i), false);
          push('${', true, false);
          i += 2;
          templateBraceStack.push(0);
          break;
        } else {
          i += 1;
        }
      }
      if (i === n && tailStart < n && source[i - 1] !== '`') {
        push(source.slice(tailStart, n), false);
      }
      continue;
    }

    if (templateBraceStack.length > 0) {
      if (ch === '{') templateBraceStack[templateBraceStack.length - 1] += 1;
      else if (ch === '}') templateBraceStack[templateBraceStack.length - 1] -= 1;
    }

    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < n && source[i] !== '\n' && source[i] !== '\r') i += 1;
      pushComment(source.slice(start, i));
      continue;
    }

    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      if (i < n) i += 2;
      pushComment(source.slice(start, i));
      continue;
    }

    if (ch === '/' && canStartRegex()) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < n && source[i] !== '\n' && source[i] !== '\r') {
        if (source[i] === '\\' && i + 1 < n && source[i + 1] !== '\n' && source[i + 1] !== '\r') {
          i += 2;
          continue;
        }
        if (source[i] === '[') {
          inClass = true;
          i += 1;
          continue;
        }
        if (source[i] === ']') {
          inClass = false;
          i += 1;
          continue;
        }
        if (source[i] === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) i += 1;
          break;
        }
        i += 1;
      }
      push(source.slice(start, i), false);
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) i += 2;
        else if (source[i] === quote) { i += 1; break; }
        else i += 1;
      }
      push(source.slice(start, i), false);
      continue;
    }

    if (ch === '`') {
      const start = i;
      i += 1;
      let closed = false;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) i += 2;
        else if (source[i] === '`') {
          i += 1;
          push(source.slice(start, i), false);
          closed = true;
          break;
        } else if (source[i] === '$' && source[i + 1] === '{') {
          push(source.slice(start, i), false);
          push('${', true, false);
          i += 2;
          templateBraceStack.push(0);
          closed = true;
          break;
        } else {
          i += 1;
        }
      }
      if (!closed) push(source.slice(start, n), false);
      continue;
    }

    push(ch, true);
    i += 1;
  }

  return {
    withoutComments: withoutComments.join(''),
    codeOnly: codeOnly.join(''),
  };
}

// An optimized Emscripten wrapper can compile and still throw in a rarely
// reached EM_ASM callback. Compare positional references with each emitted
// arrow's own signature. This is a read-only check of that generated syntax,
// never an import of the application or an assumption about the SDK's limit.
export function checkAsmConsts(source) {
  const { codeOnly } = stripSource(source);
  const table = /(?<![\w$.])ASM_CONSTS\s*=\s*\{/g;
  const match = table.exec(codeOnly);
  if (!match || table.test(codeOnly)) throw new Error('Expected one generated ASM_CONSTS table');
  const head = /(\d+)\s*:\s*(?:\(([^()]*)\)|(\$\d+))\s*=>/y;
  const end = { '(': ')', '[': ']', '{': '}' };
  const ids = new Set();
  let index = match.index + match[0].length;
  let maxArgs = 0;
  let firstError;
  const space = () => { while (index < codeOnly.length && /\s/.test(codeOnly[index])) index++; };
  space();
  while (index < codeOnly.length && codeOnly[index] !== '}') {
    head.lastIndex = index;
    const signature = head.exec(codeOnly);
    if (!signature || ids.has(signature[1])) throw new Error('Unsupported or repeated ASM_CONSTS entry');
    ids.add(signature[1]);
    const args = (signature[2] ?? signature[3]).trim();
    const params = args ? args.split(',').map(name => name.trim()) : [];
    const names = new Set(params);
    if (names.size !== params.length) throw new Error('Repeated ASM_CONSTS parameter');
    for (const name of names) {
      if (!/^\$\d+$/.test(name)) throw new Error('Unsupported ASM_CONSTS signature');
    }
    maxArgs = Math.max(maxArgs, names.size);
    const from = head.lastIndex;
    index = from;
    const stack = [];
    for (; index < codeOnly.length; index++) {
      const ch = codeOnly[index];
      if (stack.length === 0 && (ch === ',' || ch === '}')) break;
      if (end[ch]) stack.push(end[ch]);
      else if (')]}'.includes(ch) && stack.pop() !== ch) throw new Error('Invalid ASM_CONSTS nesting');
    }
    if (stack.length || index >= codeOnly.length) throw new Error('Incomplete ASM_CONSTS entry');
    const body = codeOnly.slice(from, index);
    for (const m of body.matchAll(/(?<![\w$.])\$\d+(?![\w$])/g)) {
      const name = m[0];
      if (!names.has(name)) {
        let p = m.index - 1;
        while (p >= 0 && /\s/.test(body[p])) p--;
        let q = m.index + name.length;
        while (q < body.length && /\s/.test(body[q])) q++;
        if ((body[p] === '{' || body[p] === ',') && body[q] === ':') continue;
        firstError ??= 'ASM_CONSTS entry ' + ids.size + ' refers to undeclared ' + name.slice(0, 12);
        break;
      }
    }
    if (codeOnly[index] === ',') index++;
    space();
  }
  if (!ids.size || codeOnly[index] !== '}') throw new Error('Empty or incomplete ASM_CONSTS table');
  return { entries: ids.size, maxArgs, error: firstError ?? null };
}

const NODE_ONLY_RULES = [
  { rule: 'node-specifier', regex: /\bnode:[a-z][a-z0-9_/-]*/gi, scan: 'withoutComments' },
  { rule: 'require-call', regex: /(?<![\w$.])require\s*\(/g, scan: 'codeOnly' },
  { rule: 'process-env', regex: /(?<![\w$.])process\s*\??\.\s*env\b/g, scan: 'codeOnly' },
  { rule: 'process-cwd', regex: /(?<![\w$.])process\s*\??\.\s*cwd\b/g, scan: 'codeOnly' },
  { rule: 'buffer-global', regex: /(?<![\w$.])Buffer\b/g, scan: 'codeOnly' },
  { rule: 'node-dirname', regex: /(?<![\w$.])__dirname\b/g, scan: 'codeOnly' },
  { rule: 'node-filename', regex: /(?<![\w$.])__filename\b/g, scan: 'codeOnly' },
  { rule: 'cjs-module-exports', regex: /(?<![\w$.])module\s*\??\.\s*exports\b/g, scan: 'codeOnly' },
  { rule: 'cjs-exports', regex: /(?<![\w$.])exports\s*\??\./g, scan: 'codeOnly' },
  { rule: 'node-global', regex: /(?<![\w$.])global\s*\??\./g, scan: 'codeOnly' },
  { rule: 'global-node-api', regex: /(?<![\w$.])globalThis\s*\??\.\s*(?:process|Buffer|require|module|exports|__dirname|__filename|global)\b/g, scan: 'codeOnly' },
  { rule: 'global-node-api', regex: /(?<![\w$.])globalThis\s*(?:\?\.)?\s*\[\s*['"`](?:process|Buffer|require|module|exports|__dirname|__filename|global)['"`]\s*\]/g, scan: 'withoutComments' },
];

export function scanNodeOnlyUsage(source) {
  const { withoutComments, codeOnly } = stripSource(source);
  const findings = [];
  const commentFreeLines = withoutComments.split('\n');
  const codeLines = codeOnly.split('\n');
  for (let idx = 0; idx < codeLines.length; idx++) {
    for (const { rule, regex, scan } of NODE_ONLY_RULES) {
      const line = scan === 'withoutComments' ? commentFreeLines[idx] : codeLines[idx];
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(line)) !== null) {
        findings.push({ rule, line: idx + 1, match: m[0] });
      }
    }
  }
  return findings;
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export async function auditNativeModules(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('Options must be an object');
  }
  const { root = DEFAULT_ROOT, strict = false } = options;
  if (typeof root !== 'string' || !root || root.includes('\0')) {
    throw new Error('Invalid root directory');
  }
  const resolvedRoot = resolve(root);
  const nativeDir = join(resolvedRoot, NATIVE_DIR_REL);
  const ownMapPath = join(resolvedRoot, OWN_MAP_REL);
  const topErrors = [];
  const topWarnings = [];

  if (!existsSync(ownMapPath)) {
    throw new Error(`Missing ${OWN_MAP_REL}`);
  }
  if (!existsSync(nativeDir) || !statSync(nativeDir).isDirectory()) {
    throw new Error(`Missing ${NATIVE_DIR_REL}/ directory`);
  }
  const realRoot = realpathSync(resolvedRoot);
  if (escapesBase(realRoot, realpathSync(ownMapPath))) {
    throw new Error(`${OWN_MAP_REL} escapes repository root`);
  }

  const ownSource = UTF8_FATAL.decode(readRegularBuffer(ownMapPath));
  const ownMap = parseOwnMap(ownSource);

  const files = readdirSync(nativeDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => entry.name)
    .sort(compareStrings);

  const fileSet = new Set(files);
  const orphanOwnRoutes = [];
  for (const entry of ownMap.entries) {
    if (entry.target.startsWith('native/') && entry.target.endsWith('.mjs')) {
      const base = entry.target.slice('native/'.length);
      if (!fileSet.has(base)) {
        orphanOwnRoutes.push(entry);
        const msg = `OWN route "${entry.route}" points to missing ${entry.target}`;
        if (strict) topErrors.push(msg);
        else topWarnings.push(msg);
      }
    }
  }

  if (files.length === 0) {
    const msg = `No .mjs modules found in ${NATIVE_DIR_REL}/`;
    if (strict) topErrors.push(msg);
    else topWarnings.push(msg);
  }

  const modules = [];
  for (const file of files) {
    const fullPath = join(nativeDir, file);
    const relPath = `${NATIVE_DIR_REL}/${file}`;
    const ownTarget = `native/${file}`;
    const errors = [];
    const warnings = [];
    let raw;
    try {
      raw = readRegularBuffer(fullPath);
    } catch (err) {
      errors.push(`Unreadable module: ${redactSecrets(safeText(err instanceof Error ? err.message : err).split(realRoot).join('.').split(resolvedRoot).join('.'))}`);
      modules.push({
        file,
        path: relPath,
        route: null,
        mimeType: null,
        registered: false,
        bytes: 0,
        sha256: sha256Hex(Buffer.alloc(0)),
        nodeOnlyFindings: [],
        imported: false,
        importError: null,
        exportCount: 0,
        exports: [],
        graphValidation: null,
        errors,
        warnings,
        ok: false,
      });
      continue;
    }
    let source;
    let validUtf8 = true;
    try {
      source = UTF8_FATAL.decode(raw);
    } catch {
      validUtf8 = false;
      source = '';
      errors.push('Invalid UTF-8 encoding');
    }
    const bytes = raw.byteLength;
    const sha256 = sha256Hex(raw);

    const matches = ownMap.byTarget.get(ownTarget) ?? [];
    const primary = matches[0] ?? null;
    const registered = primary !== null;
    if (!registered) {
      errors.push(`Unregistered in ${OWN_MAP_REL} OWN map (expected target "${ownTarget}")`);
    } else if (primary.mimeType !== 'text/javascript') {
      const msg = `Unexpected MIME type "${primary.mimeType}" for OWN route "${primary.route}" (expected "text/javascript")`;
      if (strict) errors.push(msg);
      else warnings.push(msg);
    }
    if (matches.length > 1) {
      const msg = `Multiple OWN map routes (${matches.map(m => m.route).join(', ')}) map to "${ownTarget}"`;
      if (strict) errors.push(msg);
      else warnings.push(msg);
    }

    const nodeOnlyFindings = validUtf8 ? scanNodeOnlyUsage(source) : [];
    if (nodeOnlyFindings.length > 0) {
      for (const finding of nodeOnlyFindings) {
        errors.push(`Node-only usage (${finding.rule}) at line ${finding.line}: "${finding.match}"`);
      }
    }

    let imported = false;
    let importError = null;
    let exportsList = [];
    let graphValidation = null;
    try {
      const mod = await import(pathToFileURL(fullPath).href);
      imported = true;
      exportsList = Object.keys(mod).sort(compareStrings);
      for (const name of ['validateGraphV3', 'validateGraphV4']) {
        if (typeof mod[name] !== 'function') continue;
        const result = mod[name]();
        const gvErrors = Array.isArray(result?.errors) ? result.errors : [];
        const gvWarnings = Array.isArray(result?.warnings) ? result.warnings : [];
        const gvOk = result?.ok === true && gvErrors.length === 0;
        const entry = {
          validator: name,
          ok: gvOk,
          errors: gvErrors,
          warnings: gvWarnings,
          topologicalOrderCount: Array.isArray(result?.topologicalOrder) ? result.topologicalOrder.length : null,
          stats: result?.stats ?? null,
        };
        if (graphValidation === null || (!gvOk && graphValidation.ok)) {
          graphValidation = entry;
        }
        if (!gvOk) {
          errors.push(`${name}() failed (${gvErrors.length} error(s))`);
        }
        for (const w of gvWarnings) {
          warnings.push(`${name} warning: ${redactSecrets(safeFormatIssue(w))}`);
        }
      }
    } catch (err) {
      importError = redactSecrets(safeText(err instanceof Error ? err.message : err).split(realRoot).join('.').split(resolvedRoot).join('.'));
      errors.push(`Dynamic import failed: ${importError}`);
    }

    modules.push({
      file,
      path: relPath,
      route: primary?.route ?? null,
      mimeType: primary?.mimeType ?? null,
      registered,
      bytes,
      sha256,
      nodeOnlyFindings,
      imported,
      importError,
      exportCount: exportsList.length,
      exports: exportsList,
      graphValidation,
      errors,
      warnings,
      ok: errors.length === 0,
    });
  }

  const passedCount = modules.filter(m => m.ok).length;
  const failedCount = modules.length - passedCount;
  const warningCount = topWarnings.length + modules.reduce((sum, m) => sum + m.warnings.length, 0);
  const ok = topErrors.length === 0 && failedCount === 0;

  return {
    ok,
    strict: Boolean(strict),
    root: resolvedRoot,
    nativeDir: NATIVE_DIR_REL,
    ownMapPath: OWN_MAP_REL,
    moduleCount: modules.length,
    passedCount,
    failedCount,
    warningCount,
    orphanOwnRoutes,
    modules,
    errors: topErrors,
    warnings: topWarnings,
  };
}

export function formatReport(report) {
  const lines = [];
  for (const mod of report.modules) {
    const status = mod.ok ? 'PASS' : 'FAIL';
    const route = mod.route ?? 'UNREGISTERED';
    lines.push(
      `${status} ${mod.file} (${mod.bytes} B, ${mod.exportCount} exports, sha256:${mod.sha256.slice(0, 12)}, route:${route})`,
    );
    if (mod.graphValidation) {
      const gv = mod.graphValidation;
      const label = gv.validator ?? 'validateGraphV3';
      lines.push(
        `     ${label}: ok=${gv.ok}, passes=${gv.stats?.passCount ?? gv.topologicalOrderCount ?? '?'}, errors=${gv.errors.length}, warnings=${gv.warnings.length}`,
      );
    }
    for (const err of mod.errors) {
      lines.push(`     ERROR: ${err}`);
    }
    for (const warn of mod.warnings) {
      lines.push(`     WARN:  ${warn}`);
    }
  }
  if (report.glue) {
    lines.push(`EM_ASM checked ${report.glue.entries} callbacks, maximum ${report.glue.maxArgs} parameters`);
  }
  for (const err of report.errors) {
    lines.push(`ERROR: ${err}`);
  }
  for (const warn of report.warnings) {
    lines.push(`WARN:  ${warn}`);
  }
  lines.push(
    `native-modules-check: ${report.ok ? 'PASS' : 'FAIL'} (${report.passedCount}/${report.moduleCount} ok, ${report.warningCount} warning(s))`,
  );
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    io.stderr.write(`${redactSecrets(err.message)}\n`);
    return 2;
  }
  if (opts.help) {
    io.stdout.write(USAGE);
    return 0;
  }
  let report;
  try {
    report = await auditNativeModules({ root: opts.root, strict: opts.strict });
    if (opts.glue) {
      let source;
      try {
        source = UTF8_FATAL.decode(readRegularBuffer(opts.glue));
      } catch {
        throw new Error('Cannot read generated wrapper as a regular UTF-8 file of at most 4 MiB');
      }
      report.glue = checkAsmConsts(source);
      if (report.glue.error) {
        report.errors.push(report.glue.error);
        report.ok = false;
      }
    }
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : err);
    if (opts.json) {
      io.stdout.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
    } else {
      io.stderr.write(`ERROR: ${message}\n`);
    }
    return 1;
  }
  if (opts.json) {
    io.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout.write(`${formatReport(report)}\n`);
  }
  return report.ok ? 0 : 1;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then(
    code => {
      process.exitCode = code;
    },
    err => {
      process.stderr.write(`ERROR: ${redactSecrets(err instanceof Error ? err.message : err)}\n`);
      process.exitCode = 1;
    },
  );
}

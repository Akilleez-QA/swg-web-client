#!/usr/bin/env node
// Audit HD remaster TRE5 packs for unchanged copies of stock SWG archive members.
// Read-only, zero local imports, zero shell exec, zero network access.
// Exit codes: 0 = clean / --help, 1 = overlap / load-order issue / runtime error, 2 = usage error.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInflate, inflateSync } from 'node:zlib';

const MAX_TRE_BYTES = 2_147_483_647;
const MAX_TRE_RECORDS = 500_000;
const MAX_SECTION_BYTES = 32 * 1024 * 1024;
const MAX_MEMBER_BYTES = 256 * 1024 * 1024;
const MAX_CFG_BYTES = 1024 * 1024;
const MAX_TOC_BYTES = 32 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const OPEN_READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const DEFAULT_EXCLUDED_STOCK = /^(?:akilleez_hd_|swgsource_)/i;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

const USAGE = `Usage: node tools/check-hd-stock-overlap.mjs --stock-dir <dir> (--hd-dir <dir> | --pack <file> ...) [options]

Options:
  --stock-dir <dir>                Stock SWG installation directory containing .tre archives (required)
  --hd-dir <dir>                   Directory of HD .tre packs to check (mutually exclusive with --pack)
  --pack <file>                    HD .tre file to check (repeatable; mutually exclusive with --hd-dir)
  --include-stock-prefix <prefix>  Do not exclude stock archives matching prefix (repeatable)
  --include-all-stock              Check against all .tre archives in --stock-dir (still skips self)
  --check-load-order               Inspect [SharedFile] cfgs and sku0..3_client.toc for shadowing/winners
  --strict-same-length             Also fail on same virtual path + uncompressed length with different bytes
  --json                           Emit deterministic JSON report to stdout
  -h, --help                       Show this help and exit 0
`;

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

function redactSecrets(text) {
  return String(text ?? '')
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
    .replace(/(,\s*[a-z]{2,16}\s+|->\s+)'(?:\/|[A-Za-z]:[\\/])(?:[^'\r\n]|'(?![\r\n]|$| -> '|[,;.)\]]))*(?:'|(?=\r|\n|$))/gi, "$1'[PATH]'");
}

const fileStamp = s => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(':');
const nodeKey = s => `${s.dev}:${s.ino}`;
const compareAscii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function assertCleanString(val, label) {
  if (typeof val !== 'string' || !val || val.includes('\0')) {
    throw new UsageError(`Invalid value for ${label}`);
  }
}

export function parseArgs(argv = []) {
  if (!Array.isArray(argv)) throw new UsageError('Arguments must be an array');
  const singleValue = new Set(['stock-dir', 'hd-dir']);
  const multiValue = new Set(['pack', 'include-stock-prefix']);
  const boolFlags = new Set(['include-all-stock', 'check-load-order', 'strict-same-length', 'json', 'help']);
  const out = {
    stockDir: null,
    hdDir: null,
    packs: [],
    includeStockPrefixes: [],
    includeAllStock: false,
    checkLoadOrder: false,
    strictSameLength: false,
    json: false,
    help: false,
  };
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (typeof raw !== 'string' || raw.includes('\0')) {
      throw new UsageError('Invalid CLI argument');
    }
    if (raw === '-h') {
      if (seen.has('help')) throw new UsageError('Duplicate flag: --help');
      seen.add('help');
      out.help = true;
      continue;
    }
    if (!raw.startsWith('--')) {
      throw new UsageError(`Unexpected positional argument: ${redactSecrets(raw)}`);
    }
    const eq = raw.indexOf('=');
    const key = eq >= 0 ? raw.slice(2, eq) : raw.slice(2);
    const hasInline = eq >= 0;
    const inlineVal = hasInline ? raw.slice(eq + 1) : undefined;

    if (boolFlags.has(key)) {
      if (hasInline) throw new UsageError(`Flag --${key} does not take a value`);
      if (seen.has(key)) throw new UsageError(`Duplicate flag: --${key}`);
      seen.add(key);
      if (key === 'include-all-stock') out.includeAllStock = true;
      else if (key === 'check-load-order') out.checkLoadOrder = true;
      else if (key === 'strict-same-length') out.strictSameLength = true;
      else out[key] = true;
      continue;
    }

    if (!singleValue.has(key) && !multiValue.has(key)) {
      throw new UsageError(`Unknown option: ${redactSecrets(raw)}`);
    }
    if (singleValue.has(key) && seen.has(key)) {
      throw new UsageError(`Duplicate option: --${key}`);
    }
    const val = hasInline ? inlineVal : argv[++i];
    if (typeof val !== 'string' || !val || (!hasInline && val.startsWith('--')) || val.includes('\0')) {
      throw new UsageError(`Missing or invalid value for --${key}`);
    }
    seen.add(key);
    if (key === 'stock-dir') out.stockDir = val;
    else if (key === 'hd-dir') out.hdDir = val;
    else if (key === 'pack') out.packs.push(val);
    else if (key === 'include-stock-prefix') out.includeStockPrefixes.push(val.toLowerCase());
  }

  if (out.help) return out;
  assertCleanString(out.stockDir, '--stock-dir');
  if (out.hdDir && out.packs.length > 0) {
    throw new UsageError('Specify either --hd-dir or --pack, not both');
  }
  if (!out.hdDir && out.packs.length === 0) {
    throw new UsageError('Specify --hd-dir <dir> or at least one --pack <file>');
  }
  return out;
}

function assertRealDirectory(dirPath, label) {
  const abs = resolve(dirPath);
  const st = lstatSync(abs, { bigint: true });
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`${label} must be a real directory without symlinks`);
  }
  const real = realpathSync.native(abs);
  if (real !== abs) {
    throw new Error(`${label} must not traverse symlinks`);
  }
  return abs;
}

function assertRealFile(filePath, label) {
  const abs = resolve(filePath);
  const st = lstatSync(abs, { bigint: true });
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`${label} must be a regular file without symlinks`);
  }
  if (st.nlink !== 1n) {
    throw new Error(`${label} must not have multiple hard links`);
  }
  const real = realpathSync.native(abs);
  if (real !== abs) {
    throw new Error(`${label} must not traverse symlinks`);
  }
  return { abs, st, stamp: fileStamp(st) };
}

function readExact(fd, offset, length) {
  const buf = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const n = readSync(fd, buf, pos, length - pos, offset + pos);
    if (n <= 0) throw new Error('Truncated archive read');
    pos += n;
  }
  return buf;
}

function withConfinedFile(filePath, label, fn) {
  const { abs, st: before, stamp } = assertRealFile(filePath, label);
  const fd = openSync(abs, OPEN_READ_FLAGS);
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || fileStamp(opened) !== stamp) {
      throw new Error(`${label} changed while opening`);
    }
    const result = fn(fd, opened, abs, stamp);
    const afterFd = fstatSync(fd, { bigint: true });
    const afterPath = lstatSync(abs, { bigint: true });
    if (
      fileStamp(afterFd) !== stamp ||
      fileStamp(afterPath) !== stamp ||
      realpathSync.native(abs) !== abs
    ) {
      throw new Error(`${label} changed while reading`);
    }
    return result;
  } finally {
    closeSync(fd);
  }
}

export function readTre5Entries(filePath) {
  const name = basename(filePath);
  return withConfinedFile(filePath, name, (fd, st, abs, stamp) => {
    const size = Number(st.size);
    if (!Number.isSafeInteger(size) || size < 36 || size > MAX_TRE_BYTES) {
      throw new Error(`Invalid TRE5 size for ${name}`);
    }
    const hdr = readExact(fd, 0, 36);
    if (hdr.toString('latin1', 0, 8) !== 'EERT5000') {
      throw new Error(`Invalid TRE5 magic in ${name}`);
    }
    const count = hdr.readUInt32LE(8);
    const tableOffset = hdr.readUInt32LE(12);
    const tableMethod = hdr.readUInt32LE(16);
    const tableSize = hdr.readUInt32LE(20);
    const nameMethod = hdr.readUInt32LE(24);
    const nameSize = hdr.readUInt32LE(28);
    const nameExpanded = hdr.readUInt32LE(32);

    if (count < 1 || count > MAX_TRE_RECORDS) {
      throw new Error(`Invalid TRE5 record count in ${name}`);
    }
    if (tableOffset < 36 || (tableMethod !== 0 && tableMethod !== 2) || (nameMethod !== 0 && nameMethod !== 2)) {
      throw new Error(`Invalid TRE5 header in ${name}`);
    }
    if (
      tableSize < 1 || tableSize > MAX_SECTION_BYTES ||
      nameSize < 1 || nameSize > MAX_SECTION_BYTES ||
      nameExpanded < 1 || nameExpanded > MAX_SECTION_BYTES
    ) {
      throw new Error(`TRE5 metadata exceeds safe bounds in ${name}`);
    }
    if (BigInt(tableOffset) + BigInt(tableSize) + BigInt(nameSize) > st.size) {
      throw new Error(`TRE5 metadata extends past EOF in ${name}`);
    }

    const rawTable = readExact(fd, tableOffset, tableSize);
    const expectedTable = count * 24;
    if (expectedTable > MAX_SECTION_BYTES) {
      throw new Error(`TRE5 table exceeds safe bounds in ${name}`);
    }
    const tableBuf = tableMethod === 2
      ? inflateSync(rawTable, { maxOutputLength: expectedTable })
      : rawTable;
    if (tableBuf.length !== expectedTable) {
      throw new Error(`TRE5 table size mismatch in ${name}`);
    }

    const rawNames = readExact(fd, tableOffset + tableSize, nameSize);
    const namesBuf = nameMethod === 2
      ? inflateSync(rawNames, { maxOutputLength: nameExpanded })
      : rawNames;
    if (namesBuf.length !== nameExpanded) {
      throw new Error(`TRE5 name table size mismatch in ${name}`);
    }

    const entries = [];
    for (let i = 0; i < count; i++) {
      const at = i * 24;
      const length = tableBuf.readUInt32LE(at + 4);
      const offset = tableBuf.readUInt32LE(at + 8);
      const method = tableBuf.readUInt32LE(at + 12);
      const rawPacked = tableBuf.readUInt32LE(at + 16);
      const nameOffset = tableBuf.readUInt32LE(at + 20);

      if (nameOffset >= namesBuf.length) {
        throw new Error(`Invalid TRE5 name offset in ${name}`);
      }
      const limit = Math.min(nameOffset + 512, namesBuf.length);
      let end = nameOffset;
      while (end < limit && namesBuf[end] !== 0) end++;
      if (end === limit) {
        throw new Error(`Unterminated or oversized member name in ${name}`);
      }
      const virtualPath = namesBuf.toString('latin1', nameOffset, end).replaceAll('\\', '/').toLowerCase();
      if (!virtualPath || CONTROL_CHARS_RE.test(virtualPath)) {
        throw new Error(`Invalid member name in ${name}`);
      }
      if (length === 0) {
        entries.push({ path: virtualPath, deleted: true, length: 0, offset: 0, method: 0, packed: 0 });
        continue;
      }
      if (method !== 0 && method !== 2) {
        throw new Error(`Unsupported TRE5 compression method in ${name}`);
      }
      const packed = method === 0 ? length : rawPacked;
      if (length > MAX_MEMBER_BYTES || packed < 1 || packed > MAX_MEMBER_BYTES || offset < 36) {
        throw new Error(`Member out of bounds in ${name}`);
      }
      if (BigInt(offset) + BigInt(packed) > BigInt(tableOffset)) {
        throw new Error(`Member overlaps TRE5 table in ${name}`);
      }
      entries.push({ path: virtualPath, deleted: false, length, offset, method, packed });
    }

    return {
      archive: name,
      absPath: abs,
      node: nodeKey(st),
      stamp,
      bytes: size,
      entries,
    };
  });
}

function hashMember(archiveInfo, entry) {
  return new Promise((resolveHash, rejectHash) => {
    const { absPath, stamp, archive } = archiveInfo;
    const hash = createHash('sha256');
    let settled = false;
    const fail = err => {
      if (settled) return;
      settled = true;
      rejectHash(err);
    };

    let opened;
    let fd;
    try {
      const checked = assertRealFile(absPath, archive);
      if (checked.stamp !== stamp) throw new Error(`${archive} changed before member read`);
      fd = openSync(absPath, OPEN_READ_FLAGS);
      opened = fstatSync(fd, { bigint: true });
      if (!opened.isFile() || fileStamp(opened) !== stamp) {
        throw new Error(`${archive} changed while opening member`);
      }
    } catch (err) {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
      fail(err);
      return;
    }

    const start = entry.offset;
    const end = entry.offset + entry.packed - 1;
    const stream = createReadStream(null, { fd, start, end, highWaterMark: CHUNK_BYTES, autoClose: true });
    let totalRead = 0;

    const verifyAfter = () => {
      try {
        const after = lstatSync(absPath, { bigint: true });
        if (fileStamp(after) !== stamp || realpathSync.native(absPath) !== absPath) {
          throw new Error(`${archive} changed during member read`);
        }
      } catch (err) {
        fail(err);
        return false;
      }
      return true;
    };

    stream.on('error', fail);

    if (entry.method === 0) {
      stream.on('data', chunk => {
        totalRead += chunk.length;
        if (totalRead > entry.length) {
          stream.destroy(new Error(`Member size overflow in ${archive}`));
          return;
        }
        hash.update(chunk);
      });
      stream.on('end', () => {
        if (settled) return;
        if (totalRead !== entry.length) {
          fail(new Error(`Short member read in ${archive}`));
          return;
        }
        if (!verifyAfter()) return;
        settled = true;
        resolveHash(hash.digest('hex'));
      });
      return;
    }

    const inflate = createInflate();
    let inflated = 0;
    inflate.on('error', err => {
      stream.destroy();
      fail(new Error(`Corrupt compressed member in ${archive}: ${redactSecrets(err.message)}`));
    });
    inflate.on('data', chunk => {
      inflated += chunk.length;
      if (inflated > entry.length) {
        stream.destroy();
        inflate.destroy();
        fail(new Error(`Compressed member exceeded declared length in ${archive}`));
        return;
      }
      hash.update(chunk);
    });
    inflate.on('end', () => {
      if (settled) return;
      if (inflated !== entry.length) {
        fail(new Error(`Inflated member length mismatch in ${archive}`));
        return;
      }
      if (!verifyAfter()) return;
      settled = true;
      resolveHash(hash.digest('hex'));
    });
    stream.on('data', chunk => {
      totalRead += chunk.length;
      if (totalRead > entry.packed) {
        stream.destroy();
        inflate.destroy();
        fail(new Error(`Packed member overflow in ${archive}`));
        return;
      }
      if (!settled) inflate.write(chunk);
    });
    stream.on('end', () => {
      if (settled) return;
      if (totalRead !== entry.packed) {
        inflate.destroy();
        fail(new Error(`Short compressed member read in ${archive}`));
        return;
      }
      inflate.end();
    });
  });
}

function readBoundedFile(filePath, label, maxBytes) {
  return withConfinedFile(filePath, label, (fd, st) => {
    if (st.size > BigInt(maxBytes)) throw new Error(`${label} exceeds safe size limit`);
    return readExact(fd, 0, Number(st.size));
  });
}

function parseSharedFilePriorities(stockDir) {
  const priorities = new Map();
  const skuPriorities = new Map();
  for (const cfgName of ['live.cfg', 'client.cfg', 'custom.cfg']) {
    const cfgPath = join(stockDir, cfgName);
    const present = lstatSync(cfgPath, { throwIfNoEntry: false, bigint: true });
    if (!present) continue;
    const text = readBoundedFile(cfgPath, cfgName, MAX_CFG_BYTES).toString('latin1');
    let inShared = false;
    for (const raw of text.split(/\r\n?|\n/)) {
      const line = raw.replace(/(?:^|[ \t])(?:[#;]|\/\/).*$/, '').trim();
      if (!line) continue;
      if (line.startsWith('[')) {
        inShared = /^\[SharedFile\]$/i.test(line);
        continue;
      }
      if (!inShared) continue;
      const m = /^search(Tree|TOC)_(\d{2})_(\d{1,4})\s*=\s*(.+)$/i.exec(line);
      if (!m) continue;
      const kind = m[1].toLowerCase();
      const prio = Number(m[3]);
      const target = m[4].trim().replace(/^"(.*)"$/, '$1').toLowerCase();
      if (kind === 'tree') priorities.set(target, prio);
      else if (kind === 'toc') skuPriorities.set(target, prio);
    }
  }
  return { priorities, skuPriorities };
}

function parseTocWinners(stockDir, skuPriorities) {
  const winners = new Map();
  const ordered = [];
  for (let sku = 0; sku <= 3; sku++) {
    const tocName = `sku${sku}_client.toc`;
    const tocPath = join(stockDir, tocName);
    if (!lstatSync(tocPath, { throwIfNoEntry: false, bigint: true })) continue;
    const prio = skuPriorities.get(tocName) ?? sku;
    ordered.push({ prio, tocName, tocPath });
  }
  ordered.sort((a, b) => a.prio - b.prio);
  for (const { tocName, tocPath } of ordered) {
    const buf = readBoundedFile(tocPath, tocName, MAX_TOC_BYTES);
    if (buf.length < 36 || buf.toString('latin1', 0, 8) !== ' COT1000') continue;
    if (buf.readUInt32LE(8) !== 0) continue;
    const count = buf.readUInt32LE(12);
    const treLen = buf.readUInt32LE(32);
    const start = 36 + treLen;
    if (count > MAX_TRE_RECORDS || start > buf.length) continue;
    const treNames = [];
    for (let p = 36; p < start;) {
      const end = buf.indexOf(0, p);
      const stop = end < 0 || end > start ? start : end;
      treNames.push(buf.toString('latin1', p, stop).toLowerCase());
      if (end < 0 || end >= start) break;
      p = end + 1;
    }
    let nameAt = start + count * 24;
    if (nameAt > buf.length) continue;
    for (let i = 0; i < count; i++) {
      const at = start + i * 24;
      const end = buf.indexOf(0, nameAt);
      if (end < 0) break;
      const vpath = buf.toString('latin1', nameAt, end).replaceAll('\\', '/').toLowerCase();
      nameAt = end + 1;
      const treIdx = buf.readUInt16LE(at + 2);
      if (treIdx < treNames.length) {
        winners.set(vpath, treNames[treIdx]);
      }
    }
  }
  return winners;
}

function listTreFiles(dirPath, label) {
  const names = readdirSync(dirPath, { withFileTypes: true })
    .filter(d => d.name.toLowerCase().endsWith('.tre'))
    .map(d => d.name)
    .sort(compareAscii);
  const paths = [];
  for (const fn of names) {
    const full = join(dirPath, fn);
    const st = lstatSync(full, { bigint: true });
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`${label} archive ${fn} must be a regular file without symlinks`);
    }
    paths.push(full);
  }
  return paths;
}

function extBucket(virtualPath) {
  const ext = extname(virtualPath).toLowerCase();
  return ext || '(no-ext)';
}

export async function checkHdStockOverlap(options) {
  const stockDir = assertRealDirectory(options.stockDir, '--stock-dir');
  const hdPaths = options.hdDir
    ? listTreFiles(assertRealDirectory(options.hdDir, '--hd-dir'), '--hd-dir')
    : options.packs.map(p => assertRealFile(p, basename(p)).abs).sort(compareAscii);

  if (hdPaths.length === 0) throw new Error('No HD .tre archives found to check');

  const hdArchives = hdPaths.map(p => readTre5Entries(p));
  const hdNodes = new Set(hdArchives.map(a => a.node));

  const includePrefixes = options.includeStockPrefixes ?? [];
  const stockPaths = listTreFiles(stockDir, '--stock-dir').filter(p => {
    const bn = basename(p);
    const low = bn.toLowerCase();
    if (!options.includeAllStock && DEFAULT_EXCLUDED_STOCK.test(bn)) {
      if (!includePrefixes.some(pfx => low.startsWith(pfx))) return false;
    }
    return true;
  });

  const stockIndex = new Map();
  let stockArchivesScanned = 0;
  for (const p of stockPaths) {
    const { st } = assertRealFile(p, basename(p));
    if (hdNodes.has(nodeKey(st))) continue; // never self-match when --stock-dir === --hd-dir
    const info = readTre5Entries(p);
    stockArchivesScanned++;
    for (const entry of info.entries) {
      if (entry.deleted) continue;
      let list = stockIndex.get(entry.path);
      if (!list) {
        list = [];
        stockIndex.set(entry.path, list);
      }
      list.push({ info, entry, sha256: null });
    }
  }

  let activeWinners = null;
  let loadOrderIssues = [];
  if (options.checkLoadOrder) {
    const { priorities, skuPriorities } = parseSharedFilePriorities(stockDir);
    activeWinners = parseTocWinners(stockDir, skuPriorities);
    let maxStockPrio = -1;
    for (const p of stockPaths) {
      const bn = basename(p).toLowerCase();
      const prio = priorities.get(bn);
      if (prio !== undefined && prio > maxStockPrio) maxStockPrio = prio;
    }
    for (const hd of hdArchives) {
      const prio = priorities.get(hd.archive.toLowerCase());
      if (prio !== undefined && maxStockPrio >= 0 && prio <= maxStockPrio) {
        loadOrderIssues.push({
          hdArchive: hd.archive,
          hdPriority: prio,
          maxStockPriority: maxStockPrio,
          reason: 'hd_priority_not_above_stock',
        });
      }
    }
  }

  const findings = [];
  const byArchiveMap = new Map();
  const byExtMap = new Map();
  let hdMembersScanned = 0;
  let overlapCount = 0;
  let strictSameLengthCount = 0;

  for (const hd of hdArchives) {
    let archOverlaps = 0;
    let archOverlapBytes = 0;
    let archMembers = 0;
    for (const entry of hd.entries) {
      if (entry.deleted) continue;
      hdMembersScanned++;
      archMembers++;
      const cands = stockIndex.get(entry.path);
      if (!cands) continue;
      const sameLen = cands.filter(c => c.entry.length === entry.length);
      if (sameLen.length === 0) continue;

      const hdHash = await hashMember(hd, entry);
      let matched = null;
      for (const cand of sameLen) {
        if (cand.sha256 === null) {
          cand.sha256 = await hashMember(cand.info, cand.entry);
        }
        if (cand.sha256 === hdHash) {
          matched = cand;
          break;
        }
      }

      if (matched || options.strictSameLength) {
        const chosen = matched ?? sameLen[0];
        const reason = matched ? 'identical_bytes' : 'same_length_diff_bytes';
        if (matched) overlapCount++;
        else strictSameLengthCount++;
        archOverlaps++;
        archOverlapBytes += entry.length;
        const ext = extBucket(entry.path);
        const extRow = byExtMap.get(ext) ?? { extension: ext, count: 0, bytes: 0 };
        extRow.count++;
        extRow.bytes += entry.length;
        byExtMap.set(ext, extRow);

        const finding = {
          hdArchive: hd.archive,
          stockArchive: chosen.info.archive,
          virtualPath: entry.path,
          extension: ext,
          bytes: entry.length,
          sha256: hdHash,
          reason,
        };
        if (activeWinners) {
          finding.isActiveStockWinner = activeWinners.get(entry.path) === chosen.info.archive.toLowerCase();
        }
        findings.push(finding);
      }
    }
    byArchiveMap.set(hd.archive, {
      archive: hd.archive,
      members: archMembers,
      overlaps: archOverlaps,
      overlapBytes: archOverlapBytes,
    });
  }

  findings.sort((a, b) => compareAscii(a.hdArchive, b.hdArchive) || compareAscii(a.virtualPath, b.virtualPath));
  const byArchive = [...byArchiveMap.values()].sort((a, b) => compareAscii(a.archive, b.archive));
  const byExtension = [...byExtMap.values()].sort((a, b) => b.count - a.count || compareAscii(a.extension, b.extension));
  const ok = findings.length === 0 && loadOrderIssues.length === 0;

  return {
    ok,
    stockArchivesScanned,
    hdArchivesScanned: hdArchives.length,
    hdMembersScanned,
    overlapCount,
    strictSameLengthCount,
    byArchive,
    byExtension,
    loadOrderIssues,
    findings,
  };
}

export function formatTextReport(report) {
  const lines = [
    `check-hd-stock-overlap: ${report.ok ? 'PASS' : 'FAIL'} ` +
      `(stock=${report.stockArchivesScanned}, hd=${report.hdArchivesScanned}, ` +
      `members=${report.hdMembersScanned}, overlaps=${report.overlapCount}` +
      (report.strictSameLengthCount ? `, sameLenDiff=${report.strictSameLengthCount}` : '') +
      (report.loadOrderIssues.length ? `, loadOrderIssues=${report.loadOrderIssues.length}` : '') + ')',
  ];
  for (const row of report.byArchive) {
    lines.push(`  [${row.archive}] members=${row.members} overlaps=${row.overlaps} bytes=${row.overlapBytes}`);
  }
  if (report.byExtension.length) {
    lines.push('  By extension: ' + report.byExtension.map(e => `${e.extension}:${e.count}`).join(', '));
  }
  for (const issue of report.loadOrderIssues) {
    lines.push(`  LOAD-ORDER: ${issue.hdArchive} priority ${issue.hdPriority} <= stock ${issue.maxStockPriority}`);
  }
  for (const f of report.findings.slice(0, 20)) {
    const winTag = f.isActiveStockWinner === undefined ? '' : f.isActiveStockWinner ? ' [winner]' : ' [older]';
    lines.push(`  ${f.reason}: ${f.hdArchive} :: ${f.virtualPath} (${f.bytes} B, matches ${f.stockArchive}${winTag})`);
  }
  if (report.findings.length > 20) {
    lines.push(`  ... and ${report.findings.length - 20} more finding(s)`);
  }
  return lines.join('\n') + '\n';
}

export async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  let opts;
  try {
    opts = parseArgs(argv);
    if (opts.help) {
      io.stdout.write(USAGE);
      return 0;
    }
    const report = await checkHdStockOverlap(opts);
    if (opts.json) io.stdout.write(JSON.stringify(report, null, 2) + '\n');
    else io.stdout.write(formatTextReport(report));
    return report.ok ? 0 : 1;
  } catch (err) {
    const msg = redactSecrets(err?.message ?? String(err));
    if (opts?.json) io.stdout.write(JSON.stringify({ ok: false, error: msg }, null, 2) + '\n');
    else io.stderr.write(`check-hd-stock-overlap: ${msg}\n`);
    return err instanceof UsageError ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  main().then(code => { process.exitCode = code; }, err => {
    process.stderr.write(`check-hd-stock-overlap: ${redactSecrets(err?.message ?? String(err))}\n`);
    process.exitCode = 1;
  });
}

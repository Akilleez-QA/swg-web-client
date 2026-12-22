#!/usr/bin/env node
// Generate verified 64-bit HD Remaster pin manifests (indices.json and loose.json)
// strictly validated against lib/native-app.js parsePins() and validateLoose().
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readdirSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLooseProgram, looseProgramAltSizes, looseProgramSizes, looseProgramUntranslatedSizes, looseRootSizes, parsePins, validateLoose } from '../lib/native-app.js';
import { parseUniqueJson } from '../lib/native-artwork.js';
import { sameRealPath } from '../lib/native-cfg-includes.js';

const INT_MAX = 2147483647;
const MAX_INDEX = 8 * 1024 * 1024;
const MAX_PIN_FILE = 512 * 1024;
const MAX_CFG_FILE = 1024 * 1024;
const HEAD_BYTES = 36;
const MAGIC_TRE5 = Buffer.from('EERT5000', 'ascii');
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const stamp = s => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(':');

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
    .replace(/((?:(?:Set-)?Cookie|X-Api-Key|Api-Key|token|access_token|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|session|security_token)"\s*:\s*")(?:\\.|[^\r\n"\\])*/gi, '$1[REDACTED]')
    .replace(/((?:(?:Set-)?Cookie|X-Api-Key|Api-Key|token|access_token|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|session|security_token)'\s*:\s*')(?:\\.|[^\r\n'\\])*/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|api_key|apikey|secret|client_secret|password|passwd|pwd|sig|signature|jwt|session|security_token)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(^|[\s'"`(\[\x7b<,;]|--)((?:token|access_token|auth|key|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|session|security_token|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^\s&'"`<>#,;\])\x7d]+/gi, '$1$2[REDACTED]')
    .replace(/(file:\/\/)[^\r\n'"`<>]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+|->\s+)'(?:\/|[A-Za-z]:[\\/]|\\\\)(?:[^'\r\n]|'(?![\r\n]|$| -> '|[,;.)\]]))*(?:'|(?=\r|\n|$))/gi, "$1'[PATH]'")
    .replace(/(^|[\s'"`(\[\x7b<=,:;])(?:(?:\/{3,}|\/(?!\/))[^\r\n/<>]+\/[^\r\n<>]*|[A-Za-z]:[\\/][^\r\n<>]*|\\\\[^\r\n\\<>]+\\[^\r\n<>]*)/g, '$1[PATH]');
}

function parseArgs(argv) {
  const options = new Set(['base-indices', 'hd-dir', 'pbr-dir', 'mount-cfg', 'hash-dir', 'out-indices',
    'base-loose', 'loose-dir', 'out-loose']);
  const flags = new Set(['skip-non-hd']);
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const key = arg.slice(2);
    if (arg.startsWith('--') && flags.has(key)) {
      if (Object.hasOwn(out, key)) throw Error('Duplicate pin option: ' + redactSecrets(arg));
      out[key] = true;
      continue;
    }
    const val = argv[i + 1];
    if (!arg.startsWith('--') || !options.has(key)) throw Error('Unknown pin option: ' + redactSecrets(arg));
    if (!val || val.startsWith('--') || val.includes('\0')) throw Error(`Missing value for --${key}`);
    if (Object.hasOwn(out, key)) throw Error('Duplicate pin option: ' + redactSecrets(arg));
    out[key] = val;
    i++;
  }
  return out;
}

function readRegularText(path, maxBytes, label) {
  const abs = resolve(path);
  const before = lstatSync(abs, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || !sameRealPath(abs, realpathSync.native(abs))) {
    throw Error(`${label} is not a regular file: ${basename(path)}`);
  }
  if (before.size > BigInt(maxBytes)) throw Error(`${label} exceeds size limit (${maxBytes} bytes): ${basename(path)}`);
  const fd = openSync(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let hasError = false;
  try {
    const st = fstatSync(fd, { bigint: true });
    if (!st.isFile() || st.nlink !== 1n) throw Error(`${label} is not a regular file: ${basename(path)}`);
    if (stamp(st) !== stamp(before)) throw Error(`${label} changed during read: ${basename(path)}`);
    if (st.size > BigInt(maxBytes)) throw Error(`${label} exceeds size limit (${maxBytes} bytes): ${basename(path)}`);
    const buf = Buffer.allocUnsafe(Number(st.size) + 1);
    let total = 0;
    while (total < buf.length) {
      const got = readSync(fd, buf, total, buf.length - total, total);
      if (got <= 0) break;
      total += got;
    }
    if (total > maxBytes) throw Error(`${label} exceeds size limit (${maxBytes} bytes): ${basename(path)}`);
    const afterFd = fstatSync(fd, { bigint: true });
    const afterPath = lstatSync(abs, { bigint: true });
    if (stamp(afterFd) !== stamp(before) || stamp(afterPath) !== stamp(before) ||
        BigInt(total) !== before.size || !sameRealPath(abs, realpathSync.native(abs))) {
      throw Error(`${label} changed during read: ${basename(path)}`);
    }
    return UTF8_FATAL.decode(buf.subarray(0, total));
  } catch (err) {
    hasError = true;
    throw err;
  } finally {
    try { closeSync(fd); } catch (closeErr) { if (!hasError) throw closeErr; }
  }
}

function readSliceFd(fd, name, offset, length, fileSize) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) {
    throw Error(`Invalid read bounds for ${name}`);
  }
  if (BigInt(offset) + BigInt(length) > fileSize) {
    throw Error(`Short read on ${name} at offset ${offset}`);
  }
  const buf = Buffer.allocUnsafe(length);
  for (let n = 0; n < length;) {
    const got = readSync(fd, buf, n, length - n, offset + n);
    if (got <= 0) throw Error(`Short read on ${name} at offset ${offset + n}`);
    n += got;
  }
  return buf;
}

// The archive head pin identifies the mount. A persistent local copy needs the
// identity of every byte, including payloads outside the TRE index. Hash only
// the selected flat files, in one pass, without allocating a shard-sized buffer.
function pinFiles(dir, rows, inputs) {
  const root = realpathSync.native(resolve(dir));
  const scratch = Buffer.allocUnsafe(1024 * 1024);
  for (const row of rows) {
    const file = join(root, row.name);
    const before = lstatSync(file, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size !== BigInt(row.bytes) || !sameRealPath(file, realpathSync.native(file)))
      throw Error('Invalid archive for whole-file pin: ' + row.name);
    inputs.add(process.platform === 'win32' ? file.toLowerCase() : file);
    inputs.add(`${before.dev}:${before.ino}`);
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let hasError = false;
    try {
      const changed = () => Error('Archive changed during whole-file pinning: ' + row.name);
      if (stamp(fstatSync(fd, { bigint: true })) !== stamp(before)) throw changed();
      const whole = createHash('sha256');
      const head = row.head === row.bytes ? null : createHash('sha256');
      const index = Object.hasOwn(row, 'indexHash') && row.indexHash ? createHash('sha256') : null;
      let start, end;
      for (let pos = 0; pos < row.bytes;) {
        const n = Math.min(scratch.length, row.bytes - pos);
        for (let used = 0; used < n;) {
          const got = readSync(fd, scratch, used, n - used, pos + used);
          if (got <= 0) throw changed();
          used += got;
        }
        const chunk = scratch.subarray(0, n);
        whole.update(chunk);
        if (head && pos < row.head) head.update(chunk.subarray(0, row.head - pos));
        if (index) {
          if (pos === 0) {
            start = chunk.readUInt32LE(12);
            const size = chunk.readUInt32LE(20) + chunk.readUInt32LE(28);
            end = start + size;
            if (row.head < 32 || start < HEAD_BYTES || !size || size > MAX_INDEX || end > row.bytes)
              throw Error('Invalid archive index for whole-file pin: ' + row.name);
          }
          if (pos < end && pos + n > start) index.update(chunk.subarray(Math.max(start - pos, 0), end - pos));
        }
        pos += n;
      }
      if (stamp(fstatSync(fd, { bigint: true })) !== stamp(before) ||
          stamp(lstatSync(file, { bigint: true })) !== stamp(before) || !sameRealPath(file, realpathSync.native(file))) throw changed();
      const digest = whole.digest('hex');
      if ((head ? head.digest('hex') : digest) !== row.sha256 || (index && index.digest('hex') !== row.indexHash) ||
          (Object.hasOwn(row, 'fileSha256') && row.fileSha256 !== undefined && row.fileSha256 !== digest))
        throw Error('Archive differs from existing pin: ' + row.name);
      row.fileSha256 = digest;
    } catch (err) {
      hasError = true;
      throw err;
    } finally {
      try { closeSync(fd); } catch (closeErr) { if (!hasError) throw closeErr; }
    }
  }
}

const material = /^akilleez_hd_pbr_orm_(\d{2})\.tre$/;
const texture = /^akilleez_hd_core_tex_(\d{2})\.tre$/;
const geometry = /^akilleez_hd_wave2_geom_(\d{2})\.tre$/;
const SPECS_GEOM5 = [[texture, 60, 22], [geometry, 84, 5], [material, 90, 10]];
const SPECS_EXTENDED = [[texture, 60, 26], [geometry, 95, 4], [material, 85, 10]];
const SPECS_EXTENDED_PBR = [[texture, 59, 26], [geometry, 95, 4], [material, 85, 10]];

// Native extended layout (no geom_05, no PBR): core_tex 01..26 -> 60..85,
// wave2_geom 01..04 -> 95..98, compat_source -> 99. With core_tex_26 + PBR:
// core_tex 01..26 -> 59..84, pbr_orm 01..10 -> 85..94, wave2_geom 01..04 -> 95..98,
// compat_source -> 99. Current layout (with geom_05): core_tex 01..22 -> 60..81,
// wave2_geom 01..05 -> 84..88, compat_source -> 89, pbr_orm 01..10 -> 90..99.
function nativePriority(name, geom5 = false, tex26WithPbr = false) {
  const specs = geom5 ? SPECS_GEOM5 : (tex26WithPbr ? SPECS_EXTENDED_PBR : SPECS_EXTENDED);
  for (const [pattern, start, count] of specs) {
    const match = pattern.exec(name);
    if (!match) continue;
    const n = Number(match[1]);
    if (n >= 1 && n <= count) return start + n - 1;
    throw Error('Unknown native shard number: ' + name);
  }
  if (name.startsWith('akilleez_hd_web_')) throw Error('No native mount priority for ' + name + '. Supply --mount-cfg.');
  return null;
}

// Optional flat HD overlay only. TreeFile reads the actual [SharedFile] keys,
// so a pin cannot invent a missing mount. Do not follow includes or paths here.
function mountMap(file) {
  const trees = new Map();
  let shared = false, max;
  for (const raw of readRegularText(file, MAX_CFG_FILE, 'Mount configuration').split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('.')) throw Error('Expected a flat mount configuration');
    if (/^\[[^\]]+\]$/.test(line)) { shared = line === '[SharedFile]'; continue; }
    if (!shared) continue;
    const limit = /^maxSearchPriority\s*=\s*(\d{1,2})$/.exec(line);
    if (limit && max === undefined) { max = Number(limit[1]); continue; }
    const entry = /^searchTree_00_(0|[1-9]\d?)\s*=\s*([a-z0-9_][a-z0-9_.-]{0,90}\.tre)$/.exec(line);
    if (!entry || trees.has(entry[2]) || entry[2].includes('..')) throw Error('Expected unique, flat HD searchTree mounts');
    trees.set(entry[2], Number(entry[1]));
  }
  if (!trees.size || max === undefined || [...trees.values()].some(p => p > max))
    throw Error('Missing or unreachable HD mounts in [SharedFile]');
  return trees;
}

function isHdArchiveName(name, pbr, mounts) {
  if (mounts) return mounts.has(name);
  if (pbr) return material.test(name) || name.startsWith('pbr_orm_sidecar_');
  if (name.startsWith('akilleez_hd_web_')) return false;
  return name.startsWith('akilleez_hd_') || name.startsWith('full_hd_');
}

function scanTreDir(dir, pbr, skipNames, mounts, skipNonHd = false, layout = {}, inputs = null) {
  const abs = realpathSync.native(resolve(dir));
  const files = readdirSync(abs, { withFileTypes: true })
    .filter(e => e.name.toLowerCase().endsWith('.tre'))
    .map(e => e.name)
    .sort();
  const rows = [];
  let skipped = 0;
  for (const name of files) {
    if (skipNames.has(name)) continue;
    // Both native groups can share a directory.
    if (pbr ? name.startsWith('akilleez_hd_') && !material.test(name) : material.test(name)) continue;
    if (skipNonHd && !isHdArchiveName(name, pbr, mounts)) {
      skipped++;
      continue;
    }
    const full = join(abs, name);
    const stat = lstatSync(full, { bigint: true });
    if (!stat.isFile() || !sameRealPath(full, realpathSync.native(full)) || stat.nlink !== 1n) throw Error(`Not a regular file: ${basename(full)}`);
    inputs?.add(process.platform === 'win32' ? full.toLowerCase() : full);
    inputs?.add(`${stat.dev}:${stat.ino}`);
    const bytes = Number(stat.size);
    if (stat.size !== BigInt(bytes) || bytes < HEAD_BYTES || bytes > INT_MAX) throw Error(`TRE size out of bounds (${bytes}): ${name}`);
    const beforeStamp = stamp(stat);
    const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let head, indexBuf;
    let hasError = false;
    try {
      const fdBefore = fstatSync(fd, { bigint: true });
      if (!fdBefore.isFile() || fdBefore.nlink !== 1n || stamp(fdBefore) !== beforeStamp) {
        throw Error(`TRE changed during read: ${name}`);
      }
      head = readSliceFd(fd, name, 0, HEAD_BYTES, fdBefore.size);
      if (!head.subarray(0, 8).equals(MAGIC_TRE5)) throw Error(`Invalid TRE magic in ${name}: ${head.subarray(0, 8).toString('latin1').replace(/[^\x20-\x7e]/g, '?')}`);
      const indexOffset = head.readUInt32LE(12);
      const indexSize = head.readUInt32LE(20) + head.readUInt32LE(28);
      if (indexOffset < HEAD_BYTES || indexSize <= 0 || indexSize > MAX_INDEX || indexOffset + indexSize > bytes) {
        throw Error(`TRE index out of bounds in ${name}: offset=${indexOffset} size=${indexSize} bytes=${bytes}`);
      }
      indexBuf = readSliceFd(fd, name, indexOffset, indexSize, fdBefore.size);
      const fdAfter = fstatSync(fd, { bigint: true });
      const pathAfter = lstatSync(full, { bigint: true });
      if (stamp(fdAfter) !== beforeStamp || stamp(pathAfter) !== beforeStamp || !sameRealPath(full, realpathSync.native(full))) {
        throw Error(`TRE changed during read: ${name}`);
      }
    } catch (err) {
      hasError = true;
      throw err;
    } finally {
      try { closeSync(fd); } catch (closeErr) { if (!hasError) throw closeErr; }
    }
    rows.push({
      name,
      role: 'hd',
      priority: null,
      bytes,
      head: HEAD_BYTES,
      sha256: sha256(head),
      indexHash: sha256(indexBuf),
    });
  }
  if (skipped > 0) console.error(`Skipped ${skipped} non-HD archive(s) in ${basename(dir)}`);
  if (!rows.length) throw Error('No new TRE archives found in the selected directory');
  if (mounts) return rows;
  const regular = rows.filter(row => !row.name.includes('compat_source'));
  if (pbr && regular.length > 10) throw Error(`Priority overflow in ${basename(dir)}: 95 > 94`);
  const { hasGeom5 = false, hasPbr = false } = layout;
  const geom5 = hasGeom5 || (!pbr && regular.some(row => row.name === 'akilleez_hd_wave2_geom_05.tre'));
  const tex26WithPbr = !geom5 && !pbr && hasPbr && regular.some(row => row.name === 'akilleez_hd_core_tex_26.tre');
  const priorities = regular.map(row => nativePriority(row.name, geom5, tex26WithPbr));
  if (!pbr && regular.length > 25 && priorities.includes(null))
    throw Error(`Too many full_hd shards (${regular.length} > 25)`);
  regular.forEach((row, i) => {
    // Retain the original compact layout for custom archives.
    row.priority = priorities[i] ?? (pbr ? (geom5 ? 90 : 85) + i : i < 21 ? 60 + i : 95 + i - 21);
  });
  for (const row of rows) if (row.priority === null) row.priority = geom5 ? 89 : 99;
  return rows;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args['out-indices'] && !args['out-loose']) {
    throw Error('Usage: generate-native-pins.mjs [--base-indices <file>] [--hd-dir <dir>] [--pbr-dir <dir>] [--mount-cfg <file>] [--skip-non-hd] [--hash-dir <game-dir>] [--out-indices <file>] [--loose-dir <dir>] [--base-loose <file>] [--out-loose <file>]');
  }

  const archiveInputs = new Set();
  if (args['hash-dir'] && !args['out-indices']) throw Error('--hash-dir requires --out-indices');
  if (args['mount-cfg'] && !args['out-indices']) throw Error('--mount-cfg requires --out-indices');
  if (args['base-loose'] && !args['out-loose']) throw Error('--base-loose requires --out-loose');
  if (args['out-loose'] && args['out-indices'] && resolve(args['out-loose']) === resolve(args['out-indices']))
    throw Error('Use separate paths for each pin list');
  const outputs = [];
  const indexRows = [];
  if (args['out-indices']) {
    const existingNames = new Set();
    const mounts = args['mount-cfg'] && mountMap(args['mount-cfg']);
    if (args['base-indices']) {
      const baseText = readRegularText(args['base-indices'], MAX_PIN_FILE, 'Base indices');
      let rawBase;
      try {
        rawBase = parseUniqueJson(baseText);
      } catch (err) {
        if (err instanceof SyntaxError) throw Error('Base indices contains invalid JSON');
        throw Error('Base indices contains invalid JSON number or duplicate key');
      }
      if (Array.isArray(rawBase)) {
        for (const row of rawBase) {
          if (row && typeof row === 'object' && !Array.isArray(row) &&
              (Object.hasOwn(row, '__proto__') || Object.hasOwn(row, 'constructor') || Object.hasOwn(row, 'prototype'))) {
            throw Error('invalid archive pin');
          }
        }
      }
      const base = parsePins(baseText);
      // The old 26th texture and the first PBR map can both be at 85.
      // Use published archive names first, legacy custom slots otherwise.
      // Refreshing one group must retain the other and its original pins.
      for (const row of base) {
        const pbr = material.test(row.name) ||
          (!row.name.startsWith('akilleez_hd_') && row.priority >= 85 && row.priority <= 94);
        if (row.role === 'hd' && args[pbr ? 'pbr-dir' : 'hd-dir']) continue;
        indexRows.push(row);
        existingNames.add(row.name);
      }
    }
    let hasGeom5 = indexRows.some(row => row.role === 'hd' && row.name === 'akilleez_hd_wave2_geom_05.tre');
    const hasPbr = Boolean(args['pbr-dir']) || indexRows.some(row => row.role === 'hd' && (
      material.test(row.name) || (!row.name.startsWith('akilleez_hd_') && row.priority >= 85 && row.priority <= 94)
    ));
    for (const key of ['hd-dir', 'pbr-dir']) {
      if (!args[key]) continue;
      const scanned = scanTreDir(args[key], key === 'pbr-dir', existingNames, mounts, Boolean(args['skip-non-hd']), { hasGeom5, hasPbr }, archiveInputs);
      for (const row of scanned) {
        indexRows.push(row);
        existingNames.add(row.name);
      }
      if (key === 'hd-dir' && scanned.some(row => row.name === 'akilleez_hd_wave2_geom_05.tre')) {
        hasGeom5 = true;
      }
    }
    const reserved = new Map();
    for (const row of indexRows) {
      if (row.role !== 'hd' && row.priority !== null) reserved.set(row.priority, row.name);
    }
    if (mounts) {
      for (const [name, value] of mounts) {
        if (reserved.has(value)) {
          throw Error(`Mount conflicts with retained archive at priority ${value}: ${name} vs ${reserved.get(value)}`);
        }
      }
      const hd = indexRows.filter(row => row.role === 'hd');
      if (hd.length !== mounts.size || hd.some(row => !mounts.has(row.name)))
        throw Error('HD pins and configured searchTree names differ');
      for (const row of hd) row.priority = mounts.get(row.name);
    }
    if (mounts || args['hd-dir'] || args['pbr-dir']) {
      const seen = new Map();
      for (const row of indexRows) {
        if (row.role !== 'hd' || row.priority === null) continue;
        if (reserved.has(row.priority)) {
          throw Error(`Conflicting HD mount priority ${row.priority}: ${row.name} vs ${reserved.get(row.priority)}`);
        }
        if (seen.has(row.priority)) {
          throw Error(`Conflicting HD mount priority ${row.priority}: ${seen.get(row.priority)} vs ${row.name}`);
        }
        seen.set(row.priority, row.name);
      }
    }
    let serialized = JSON.stringify(indexRows, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > MAX_PIN_FILE) throw Error('Indices catalog exceeds the size limit');
    const validated = parsePins(serialized);
    if (args['hash-dir']) {
      pinFiles(args['hash-dir'], validated, archiveInputs);
      serialized = JSON.stringify(validated, null, 2) + '\n';
      if (Buffer.byteLength(serialized) > MAX_PIN_FILE) throw Error('Whole-file pins exceed the catalog size limit');
      parsePins(serialized);
    }
    outputs.push(['indices', serialized, validated.length]);
  }

  if (args['out-loose']) {
    if (!args['loose-dir']) throw Error('--out-loose requires --loose-dir');
    const baseDir = realpathSync.native(resolve(args['loose-dir']));
    // Start from reviewed names, never a recursive walk of the install.
    const sizes = new Map(looseRootSizes);
    if (args['base-loose']) {
      const baseLooseText = readRegularText(args['base-loose'], MAX_PIN_FILE, 'Base loose');
      let rawLoose;
      try {
        rawLoose = parseUniqueJson(baseLooseText);
      } catch (err) {
        if (err instanceof SyntaxError) throw Error('Base loose contains invalid JSON');
        throw Error('Base loose contains invalid JSON number or duplicate key');
      }
      const rows = validateLoose(rawLoose, 'hd');
      for (const { name } of rows) {
        if (!sizes.has(name)) sizes.set(name, looseProgramSizes.get(name));
      }
    }
    const programStats = new Map();
    for (const [name, size] of looseProgramSizes) {
      const st = lstatSync(join(baseDir, name), { bigint: true, throwIfNoEntry: false });
      if (st) {
        sizes.set(name, size);
        programStats.set(name, st);
      }
    }
    const looseRows = [];
    for (const [name, expectedBytes] of [...sizes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const full = join(baseDir, name);
      const stat = programStats.get(name) ?? lstatSync(full, { bigint: true, throwIfNoEntry: false });
      // The reviewed root files are optional (not published; the client runs without them).
      if (!stat && looseRootSizes.has(name)) continue;
      if (!stat) throw Error(`ENOENT: missing loose root file: ${basename(full)}`);
      if (!stat.isFile() || stat.nlink !== 1n || !sameRealPath(full, realpathSync.native(full))) throw Error(`Loose root file is not a regular file: ${basename(full)}`);
      archiveInputs.add(process.platform === 'win32' ? full.toLowerCase() : full);
      archiveInputs.add(`${stat.dev}:${stat.ino}`);
      const bytes = Number(stat.size);
      if (stat.size !== BigInt(bytes)) throw Error(`Loose root file size out of bounds for ${name}`);
      // A known program without a client translation is left out: the client grades with its built-in pair.
      if (looseProgramUntranslatedSizes.get(name)?.includes(bytes)) continue;
      const allowedBytes = expectedBytes === undefined ? undefined
        : [expectedBytes, ...(looseProgramAltSizes.get(name) ?? [])];
      if (allowedBytes && !allowedBytes.includes(bytes)) throw Error(`Loose root file size mismatch for ${name}: got ${bytes}, expected ${allowedBytes.join(' or ')}`);
      validateLoose([{ name, bytes }], 'hd');
      const beforeStamp = stamp(stat);
      const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      let data;
      let hasError = false;
      try {
        const fdBefore = fstatSync(fd, { bigint: true });
        if (!fdBefore.isFile() || fdBefore.nlink !== 1n || fdBefore.size !== BigInt(bytes) || stamp(fdBefore) !== beforeStamp) {
          throw Error(`Loose root file changed during read: ${name}`);
        }
        data = readSliceFd(fd, name, 0, bytes, fdBefore.size);
        const fdAfter = fstatSync(fd, { bigint: true });
        const pathAfter = lstatSync(full, { bigint: true });
        if (stamp(fdAfter) !== beforeStamp || stamp(pathAfter) !== beforeStamp || !sameRealPath(full, realpathSync.native(full))) {
          throw Error(`Loose root file changed during read: ${name}`);
        }
      } catch (err) {
        hasError = true;
        throw err;
      } finally {
        try { closeSync(fd); } catch (closeErr) { if (!hasError) throw closeErr; }
      }
      checkLooseProgram(name, data);
      looseRows.push({ name, bytes, sha256: sha256(data) });
    }
    if (!looseRows.length) throw Error('No loose files to pin: leave out --out-loose (the gateway runs without loose.json).');
    validateLoose(looseRows, 'hd');
    const looseSerialized = JSON.stringify(looseRows, null, 2) + '\n';
    if (Buffer.byteLength(looseSerialized) > MAX_PIN_FILE) throw Error('Loose catalog exceeds the size limit');
    outputs.push(['loose', looseSerialized, looseRows.length]);
  }

  // Validate all selections and output targets before changing either list.
  const targets = [];
  const canonicalPaths = new Set();
  const existingIds = new Set();
  for (const [kind, bytes, count] of outputs) {
    const path = args['out-' + kind];
    const abs = resolve(path);
    let realParent;
    try {
      realParent = realpathSync.native(dirname(abs));
    } catch {
      throw Error(`Output directory is invalid or unavailable for --out-${kind}`);
    }
    const target = join(realParent, basename(abs));
    const targetKey = process.platform === 'win32' ? target.toLowerCase() : target;
    if (archiveInputs.has(targetKey)) throw Error('Refusing to overwrite a pinned archive');
    if (canonicalPaths.has(targetKey)) throw Error('Use separate paths for each pin list');
    canonicalPaths.add(targetKey);
    const existing = lstatSync(target, { bigint: true, throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) throw Error(`Refusing to write through symlink: ${basename(path)}`);
    if (existing && !existing.isFile()) throw Error(`Refusing to write to non-regular file: ${basename(path)}`);
    if (existing) {
      const id = `${existing.dev}:${existing.ino}`;
      if (archiveInputs.has(id)) throw Error('Refusing to overwrite a pinned archive');
      if (existingIds.has(id)) throw Error('Use separate paths for each pin list');
      existingIds.add(id);
    }
    targets.push({ kind, path, target, realParent, bytes, count });
  }
  for (const { kind, path, target, realParent, bytes, count } of targets) {
    const temp = join(realParent, `.${basename(target)}.pending-${randomUUID()}`);
    const fd = openSync(temp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o644);
    let renamed = false;
    try {
      let writeErr;
      try {
        writeFileSync(fd, bytes, 'utf8');
        fsyncSync(fd);
      } catch (err) {
        writeErr = err;
        throw err;
      } finally {
        try { closeSync(fd); } catch (closeErr) { if (!writeErr) throw closeErr; }
      }
      renameSync(temp, target);
      renamed = true;
    } finally {
      if (!renamed) {
        try { unlinkSync(temp); } catch {}
      }
    }
    console.log(`${kind}: wrote ${count} validated rows -> ${path}`);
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
  try {
    main();
  } catch (err) {
    console.error(err instanceof SyntaxError ? 'Invalid JSON input.' : redactSecrets(err?.message ?? String(err)));
    process.exitCode = 1;
  }
}

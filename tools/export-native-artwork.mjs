#!/usr/bin/env node
// node tools/export-native-artwork.mjs --app DIR --to TARGET
// TARGET is a separate local directory for static hosting. No network access.
// Retain previous blobs so pages that already fetched an index can finish.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  opendirSync, openSync, readSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkArtwork, parseArtwork } from '../lib/native-artwork.js';
import { statusArtwork } from './native-artwork.mjs';

const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => a && b && ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink']
  .every(key => a[key] === b[key]);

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
    .replace(/(,\s*[a-z]{2,16}\s+)'(?:\/|[A-Za-z]:\\)[^']*'/gi, "$1'[PATH]'");
}

function check(ok, message) {
  if (!ok) throw Error(message);
}

// Inspect the original path components before normalizing parent traversals.
function directory(path, allowMissing = false) {
  check(typeof path === 'string' && path && !path.includes('\0'), 'Missing directory');
  const base = parse(path).root;
  check(!/^[\\/]{2}/.test(path) && (!base || isAbsolute(path)), 'Use a local directory');
  const parts = path.slice(base.length).split(process.platform === 'win32' ? /[\\/]/ : '/').filter(Boolean);
  let dir = base ? resolve(base) : process.cwd();
  for (const [index, part] of parts.entries()) {
    const next = resolve(dir, part), info = stat(next);
    if (!info && allowMissing && index === parts.length - 1) return join(realpathSync.native(dir), part);
    check(info?.isDirectory() && !info.isSymbolicLink(), 'Expected a real directory without links');
    dir = next;
  }
  return realpathSync.native(dir);
}

function read(path, limit) {
  const before = stat(path);
  check(before?.isFile() && before.nlink === 1n && before.size > 0 && before.size <= limit,
    'Invalid artwork file');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stable = () => check(same(before, fstatSync(fd, { bigint: true })) && same(before, stat(path)),
      'Artwork changed during read');
    stable();
    const data = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < data.length;) {
      const n = readSync(fd, data, offset, data.length - offset, offset);
      check(n, 'Incomplete artwork file');
      offset += n;
    }
    stable();
    return data;
  } finally { closeSync(fd); }
}

function manifest(path) {
  const data = read(path, 524288);
  return parseArtwork(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
}

function blob(dir, hash) {
  const data = read(join(dir, hash), 4194304);
  check(data.length >= 36 && digest(data) === hash, 'Invalid artwork digest');
  return data;
}

function eachName(path, visit) {
  const entries = opendirSync(path);
  try {
    for (let e; (e = entries.readSync());) visit(e.name);
  } finally { entries.closeSync(); }
}

function verifyTarget(target, store, lockName) {
  eachName(target, name => check([lockName, 'active.json', 'blobs'].includes(name),
    'Use a dedicated artwork directory'));
  const active = join(target, 'active.json');
  const rows = stat(active) ? manifest(active).files : [];
  const needed = new Map();
  for (const row of rows) {
    if (!needed.has(row.sha256)) needed.set(row.sha256, []);
    needed.get(row.sha256).push(row);
  }
  if (stat(store)) {
    directory(store);
    eachName(store, hash => {
      check(/^[a-f0-9]{64}$/.test(hash), 'Unexpected file in blobs');
      const data = blob(store, hash);
      for (const row of needed.get(hash) ?? []) {
        check(data.length === row.bytes, 'Incorrect artwork size');
        checkArtwork(row.name, data);
      }
      needed.delete(hash);
    });
  }
  check(!needed.size, 'Current export is incomplete');
}

function write(path, data, replace) {
  // The temporary file belongs to the destination filesystem. The source
  // never shares an inode with a published file, even on the same volume.
  const temp = path + '.pending-' + randomUUID();
  const fd = openSync(temp, 'wx', 0o644);
  try {
    try { writeFileSync(fd, data); fsyncSync(fd); }
    finally { closeSync(fd); }
    if (replace) renameSync(temp, path);
    else linkSync(temp, path);
  } finally {
    try { unlinkSync(temp); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  }
}

export function exportArtwork(options) {
  check(options && typeof options === 'object' && !Array.isArray(options), 'Missing directory');
  const { app, to } = options;
  const source = directory(app), target = directory(to, true);
  for (const path of [relative(source, target), relative(target, source)]) {
    check(isAbsolute(path) || path === '..' || path.startsWith('..' + sep), 'App and target must be separate');
  }
  const index = statusArtwork({ app: source });
  const input = join(source, '.swg-artwork'), current = join(input, 'active.json');
  directory(input);
  // A missing source is not an instruction to clear the published feed.
  check(isDeepStrictEqual(index, manifest(current)), 'Source selection changed');
  if (!stat(target)) mkdirSync(target, { mode: 0o755 });
  directory(target);
  const lockName = '.export.lock', lock = join(target, lockName);
  try { mkdirSync(lock, { mode: 0o700 }); }
  catch (e) {
    if (e?.code === 'EEXIST') throw Error('Artwork export locked');
    throw e;
  }
  try {
    const active = join(target, 'active.json'), store = join(target, 'blobs');
    const previous = stat(active);
    verifyTarget(target, store, lockName);
    if (!stat(store)) mkdirSync(store, { mode: 0o755 });
    directory(store);
    const inputBlobs = join(input, 'blobs');
    if (index.files.length) directory(inputBlobs);
    const seen = new Set();
    for (const { name, bytes, sha256 } of index.files) {
      if (seen.has(sha256)) continue;
      const data = blob(inputBlobs, sha256);
      check(data.length === bytes, 'Incorrect artwork size');
      checkArtwork(name, data);
      const path = join(store, sha256);
      if (stat(path)) check(blob(store, sha256).equals(data), 'Existing artwork blob differs');
      else write(path, data, false);
      seen.add(sha256);
    }
    directory(input);
    check(isDeepStrictEqual(index, manifest(current)), 'Source selection changed');
    check(previous ? same(previous, stat(active)) : !stat(active), 'Target selection changed');
    write(active, JSON.stringify(index), true);
    return index;
  } finally { rmdirSync(lock); }
}

function main(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    check((key === '--app' || key === '--to') && !Object.hasOwn(options, key.slice(2)) &&
      value && !value.startsWith('--'), 'Use --app DIR --to TARGET');
    options[key.slice(2)] = value;
  }
  console.log(JSON.stringify(exportArtwork(options)));
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(redactSecrets(error?.message ?? String(error))); process.exitCode = 1; }
}

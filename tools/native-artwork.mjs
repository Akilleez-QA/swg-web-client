#!/usr/bin/env node
// Local publisher. Use a dedicated input tree, and keep it still during publication.
//   node tools/native-artwork.mjs stage --app DIR --from DIRECTORY
//   node tools/native-artwork.mjs status --app DIR
//   node tools/native-artwork.mjs clear --app DIR
// Clearing switches to an empty selection. Old blobs stay valid for readers.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  opendirSync, openSync, readSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkArtwork, parseArtwork } from '../lib/native-artwork.js';

const maxFiles = 1024, maxBytes = 32 * 1024 * 1024, maxFile = 4 * 1024 * 1024, maxManifest = 524288;
const item = /^(?:texture\/[a-z0-9_-]+\.dds|appearance\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.msh)$/;
const folder = /^(?:texture|appearance(?:\/[a-z0-9_-]+)*)$/;
const hash = data => createHash('sha256').update(data).digest('hex');
const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const same = (a, b) => a && b && ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs']
  .every(k => a[k] === b[k]);

function check(ok, message) {
  if (!ok) throw Error(message);
}

function directory(path, create = false) {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const info = stat(path);
  check(info?.isDirectory() && !info.isSymbolicLink(), 'Expected a real directory without links');
  return info;
}

// Inspect components before path normalization can hide a link followed by "..".
function root(path) {
  check(typeof path === 'string' && path && !path.includes('\0'), 'Missing directory');
  const drive = parse(path).root;
  check(!/^[\\/]{2}/.test(path) && (!drive || isAbsolute(path)), 'Use a local directory');
  let dir = drive ? resolve(drive) : process.cwd();
  directory(dir);
  for (const part of path.slice(drive.length).split(process.platform === 'win32' ? /[\\/]/ : '/')) {
    if (!part || part === '.') continue;
    dir = resolve(dir, part);
    directory(dir);
  }
  return realpathSync.native(dir);
}

function regular(info) {
  check(info?.isFile() && info.nlink === 1n, 'Expected a regular file without links');
}

function read(path, info, limit) {
  regular(info);
  check(info.size > 0 && info.size <= limit, 'Invalid file size');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stable = () => check(same(info, fstatSync(fd, { bigint: true })) && same(info, stat(path)),
      'File changed during read');
    stable();
    const data = Buffer.alloc(Number(info.size));
    for (let pos = 0; pos < data.length;) {
      const n = readSync(fd, data, pos, data.length - pos, pos);
      check(n > 0, 'Incomplete read');
      pos += n;
    }
    stable();
    return data;
  } finally { closeSync(fd); }
}

function collect(from) {
  const files = [], blobs = new Map();
  let total = 0;
  function visit(dir, prefix) {
    const before = directory(dir);
    const stream = opendirSync(dir);
    try {
      for (let e; (e = stream.readSync());) {
        const path = join(dir, e.name), name = prefix + e.name;
        const info = stat(path);
        if (info?.isDirectory()) {
          check(name.length < 260 && folder.test(name), 'Invalid artwork directory');
          visit(path, name + '/');
          continue;
        }
        regular(info);
        const bytes = Number(info.size);
        check(name.length < 260 && item.test(name), 'Invalid artwork name');
        check(files.length < maxFiles && total + bytes <= maxBytes, 'Artwork budget exceeded');
        const data = read(path, info, maxFile);
        checkArtwork(name, data);
        const sha256 = hash(data);
        blobs.set(sha256, data);
        files.push({ name, bytes, sha256 });
        total += bytes;
      }
    } finally { stream.closeSync(); }
    check(same(before, directory(dir)), 'Directory changed during staging');
  }
  visit(from, '');
  check(files.length, 'Empty input. Use clear to remove an active selection');
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { files, blobs };
}

function withTemp(dir, data, commit) {
  const path = join(dir, '.pending-' + randomUUID());
  const fd = openSync(path, 'wx', 0o600);
  try {
    try { writeFileSync(fd, data); fsyncSync(fd); }
    finally { closeSync(fd); }
    commit(path);
  } finally {
    try { unlinkSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}

function publish(app, from, expected) {
  const dir = join(root(app), '.swg-artwork');
  if (from) {
    for (const path of [relative(dir, from), relative(from, dir)])
      check(isAbsolute(path) || path === '..' || path.startsWith('..' + sep), 'Overlapping input and output');
  }
  directory(dir, true);
  const lock = join(dir, 'publish.lock');
  try { mkdirSync(lock, { mode: 0o700 }); }
  catch (e) {
    if (e.code === 'EEXIST') throw Error('Artwork publication locked');
    throw e;
  }
  try {
    const active = join(dir, 'active.json'), previous = stat(active);
    if (previous) regular(previous);
    const { files, blobs } = from ? collect(from) : { files: [], blobs: new Map() };
    if (expected !== undefined) check(isDeepStrictEqual(files, expected), 'Artwork differs from expected files');
    const content = JSON.stringify({ version: 1, files });
    const manifest = parseArtwork(content);
    const store = join(dir, 'blobs');
    directory(store, true);
    for (const [digest, bytes] of blobs) {
      const target = join(store, digest), existing = stat(target);
      // Atomic no-replace publication. Never repair, truncate or reuse a damaged blob.
      if (existing) check(read(target, existing, maxFile).equals(bytes), 'Existing artwork blob is corrupt');
      else withTemp(store, bytes, temp => linkSync(temp, target));
    }
    withTemp(dir, content, temp => {
      const current = stat(active);
      check(previous ? same(previous, current) : !current, 'Active selection changed');
      renameSync(temp, active);
    });
    return manifest;
  } finally { rmdirSync(lock); }
}

export function stageArtwork({ app, from, expected }) {
  return publish(app, root(from), expected);
}
export function clearArtwork({ app }) {
  return publish(app);
}

export function statusArtwork({ app }) {
  const dir = join(root(app), '.swg-artwork'), empty = { version: 1, files: [] };
  if (!stat(dir)) return empty;
  directory(dir);
  const active = join(dir, 'active.json'), info = stat(active);
  if (!info) return empty;
  const manifest = parseArtwork(new TextDecoder('utf-8', { fatal: true }).decode(read(active, info, maxManifest)));
  const store = join(dir, 'blobs');
  if (manifest.files.length) directory(store);
  for (const { name, bytes, sha256 } of manifest.files) {
    const path = join(store, sha256), data = read(path, stat(path), maxFile);
    check(data.length === bytes && hash(data) === sha256, 'Invalid artwork blob');
    checkArtwork(name, data);
  }
  return manifest;
}

function main([action, ...args]) {
  const usage = 'Use stage --app DIR --from DIRECTORY, clear --app DIR or status --app DIR';
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    check((key === '--app' || (key === '--from' && action === 'stage')) &&
      !Object.hasOwn(opts, key.slice(2)) && value && !value.startsWith('--'), usage);
    opts[key.slice(2)] = value;
  }
  check(opts.app && (action === 'stage' ? opts.from : action === 'status' || action === 'clear'), usage);
  const run = action === 'clear' ? clearArtwork : action === 'stage' ? stageArtwork : statusArtwork;
  console.log(JSON.stringify(run(opts)));
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

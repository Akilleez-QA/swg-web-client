// Shared by the local publisher and the opt-in update client.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  opendirSync, openSync, readSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkArtwork, parseArtwork } from './native-artwork.js';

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
  let info = directory(dir);
  for (const part of path.slice(drive.length).split(process.platform === 'win32' ? /[\\/]/ : '/')) {
    if (!part || part === '.') continue;
    dir = resolve(dir, part);
    info = directory(dir);
  }
  const real = realpathSync.native(dir);
  check(same(info, stat(real)), 'Expected a real directory without links');
  return real;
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

function publish(app, from, expected, prepared) {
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
    if (prepared) check(prepared.previous ? same(prepared.previous, previous) : !previous,
      'A newer update was selected');
    const { files, blobs } = from ? collect(from) : prepared ?? { files: [], blobs: new Map() };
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
  const manifest = parseArtwork(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(read(active, info, maxManifest)));
  const store = join(dir, 'blobs');
  if (manifest.files.length) directory(store);
  for (const { name, bytes, sha256 } of manifest.files) {
    const path = join(store, sha256), data = read(path, stat(path), maxFile);
    check(data.length === bytes && hash(data) === sha256, 'Invalid artwork blob');
    checkArtwork(name, data);
  }
  return manifest;
}

// A remote channel must never overwrite locally staged files or another
// publisher's last known selection. Only a digest of the URL goes on disk.
export function feedDirectory(app, url) {
  const parent = join(root(app), '.swg-feeds');
  directory(parent, true);
  const folder = join(parent, hash(url));
  directory(folder, true);
  return folder;
}

// A newer launch can confirm an unchanged selection, even an empty one.
// That leaves active.json untouched, so its stamp alone cannot invalidate
// a download still in flight in this gateway.
const updates = new Map();

export async function cacheArtwork(app, loadSelection, download) {
  const key = root(app);
  const ticket = Symbol();
  updates.set(key, ticket);
  try {
    return await updateArtwork(key, loadSelection, download, ticket);
  } finally {
    if (updates.get(key) === ticket) updates.delete(key);
  }
}

async function updateArtwork(app, loadSelection, download, ticket) {
  const dir = join(app, '.swg-artwork'), store = join(dir, 'blobs');
  const active = join(dir, 'active.json');
  directory(dir, true);
  directory(store, true);
  const previous = stat(active);
  const saved = previous && read(active, previous, maxManifest);
  // Include time spent waiting for the index. A launch from an older tab
  // must never resurrect a superseded selection after a slow response.
  const loaded = await loadSelection();
  const selection = parseArtwork(JSON.stringify(loaded));
  const files = selection.files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }));
  const blobs = new Map(), pending = new Map();
  check(updates.get(app) === ticket, 'A newer update was requested');
  for (const row of files) {
    if (pending.has(row.sha256) || blobs.has(row.sha256)) continue;
    const path = join(store, row.sha256), info = stat(path);
    if (info) blobs.set(row.sha256, read(path, info, maxFile));
    else pending.set(row.sha256, row);
  }
  // Bound parallel downloads. Every digest has one transfer even when
  // multiple paths reference it. Wait for all workers on failure too.
  const remaining = pending.values();
  let hasError = false, failed;
  async function worker() {
    while (!hasError && updates.get(app) === ticket) {
      const { value: row, done } = remaining.next();
      if (done) return;
      try { blobs.set(row.sha256, await download(row)); }
      catch (error) {
        if (!hasError) { hasError = true; failed = error; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(pending.size, 4) }, worker));
  if (hasError) throw failed;
  check(updates.get(app) === ticket, 'A newer update was requested');
  for (const { name, sha256, bytes } of files) {
    const data = blobs.get(sha256);
    checkArtwork(name, data);
    check(data.length === bytes && hash(data) === sha256, 'Artwork does not match the update index');
  }
  const now = stat(active);
  check(previous ? same(previous, now) : !now, 'A newer update was selected');
  if (!pending.size && saved?.equals(Buffer.from(JSON.stringify({ version: 1, files })))) return;
  publish(app, null, files, { files, blobs, previous });
}

// Read the player's own archives: the index of a TOC file, and the original versions of named files
// for building HD packs. Never accept filenames or archive offsets from the browser.
import { constants, openSync, closeSync, readSync, lstatSync, fstatSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { archiveKey } from './visual-mounts.js';

const maxFile = 32 * 1024 * 1024;
const maxTocEntries = 500000;
const maxNameLength = 250;
const windowsReserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const archiveFile = /^(?![. ])(?!.*\.\.)(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))[a-z0-9_ .-]*[a-z0-9_-]\.tre$/i;
const tocExtensions = /\.(?:msh|dds|sht|lod|apt|pob|flr|iff|ws|ilf|cmp|sat|lmg|mgn|skt|ans|cdf|pal|stf|lat|eft|psh|vsh|trn|tga|sfp)$/;
const pathKey = name => name.replaceAll('\\', '/').toLowerCase();
const fileStamp = s => `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
const sameStat = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const openReadFlags = (constants.O_RDONLY ?? 0) | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
function read(path, root, rel, meta) {
  let handle;
  try {
    if (root !== undefined && rel !== undefined) {
      if (typeof root !== 'string' || !root || root.includes('\x00') || typeof rel !== 'string' || !rel) return;
      const parts = rel.split('/');
      let cur = root;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\:]/.test(part) || /[ .]$/.test(part) || windowsReserved.test(part)) return;
        cur = join(cur, part);
        const st = lstatSync(cur, { throwIfNoEntry: false });
        if (!st || st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile())) return;
      }
      path = cur;
    }
    const before = lstatSync(path, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(maxFile)) return;
    handle = openSync(path, openReadFlags);
    const after = fstatSync(handle, { bigint: true });
    if (!after.isFile() || after.nlink !== 1n || after.dev !== before.dev || after.ino !== before.ino ||
        after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) return;
    const size = Number(after.size);
    const bytes = Buffer.allocUnsafe(size);
    for (let pos = 0; pos < size;) {
      const n = readSync(handle, bytes, pos, size - pos, pos);
      if (!n) return;
      pos += n;
    }
    const done = fstatSync(handle, { bigint: true });
    if (done.nlink !== 1n || done.dev !== before.dev || done.ino !== before.ino ||
        done.size !== before.size || done.mtimeNs !== before.mtimeNs || done.ctimeNs !== before.ctimeNs) return;
    if (meta) meta.stamp = fileStamp(done);
    return bytes;
  } catch {}
  finally { if (handle !== undefined) { try { closeSync(handle); } catch {} } }
}

// Older SKU releases have different archive lists. Ignore known replacement
// families even if a repacked TOC points at them, retaining earlier SKU hits.
// An unfamiliar archive name alone cannot establish the origin of its bytes.
const replacementArchive = /^(?:(?:akilleez[ ._-]*hd|akhd|ilm|swgsource)(?:[0-9._ -]|$)|disable_wayfar_dearic_snow(?:[0-9._ -]|$))/i;

export function indexToc(toc, entries, sku, historical = false) {
  if (!entries || typeof entries.set !== 'function') return;
  if (!Buffer.isBuffer(toc) && toc instanceof Uint8Array) {
    try { toc = Buffer.from(toc.buffer, toc.byteOffset, toc.byteLength); }
    catch { return; }
  }
  if (!Buffer.isBuffer(toc) || toc.length < 36 || toc.toString('latin1', 0, 8) !== ' COT1000') return;
  if (toc.readUInt32LE(8) !== 0) return;
  const count = toc.readUInt32LE(12);
  if (count > maxTocEntries) return;
  const start = 36 + toc.readUInt32LE(32);
  if (start > toc.length) return;
  const archiveTable = toc.subarray(36, start);
  const files = [];
  for (let p = 0; p <= archiveTable.length && files.length < 65536;) {
    const end = archiveTable.indexOf(0, p);
    const stop = end < 0 ? archiveTable.length : end;
    const item = archiveTable.toString('latin1', p, stop);
    files.push(!archiveFile.test(item) || (historical && replacementArchive.test(item.trim())) ? '' : item);
    if (end < 0) break;
    p = end + 1;
  }
  let nameAt = start + count * 24;
  if (nameAt > toc.length) return;
  const staged = new Map();
  const hasSku = sku != null;
  const hasEntriesHas = typeof entries.has === 'function';
  const baseEntriesSize = entries.size || 0;
  let added = 0;
  for (let i = 0; i < count; i++) {
    const at = start + 24 * i;
    const end = toc.indexOf(0, nameAt);
    if (end < 0) return;
    const nameLen = end - nameAt;
    const prevNameAt = nameAt;
    nameAt = end + 1;
    if (!nameLen || nameLen > maxNameLength) continue;
    const archive = files[toc.readUInt16LE(at + 2)];
    if (!archive) continue;
    const method = toc[at];
    if (method !== 0 && method !== 2) continue;
    const length = toc.readUInt32LE(at + 16);
    if (!length || length > maxFile) continue;
    const packed = method === 0 ? length : (toc.readUInt32LE(at + 20) || length);
    if (packed > maxFile) continue;
    const offset = toc.readUInt32LE(at + 12);
    if (!Number.isSafeInteger(offset + packed)) continue;
    const name = pathKey(toc.toString('latin1', prevNameAt, end));
    if (!archiveKey(name)) continue;
    if (!tocExtensions.test(name)) continue;
    const known = staged.has(name) || (hasEntriesHas && entries.has(name));
    if (!known && baseEntriesSize + added >= maxTocEntries * 2) continue;
    if (!known) added++;
    staged.set(name, hasSku
      ? { sku, archive, method, offset, length, packed }
      : { archive, method, offset, length, packed });
  }
  for (const [name, entry] of staged) entries.set(name, entry);
  return count > 0;
}

function fromArchive(folder, entry) {
  if (!entry) return;
  const { archive, method, offset, length, packed } = entry;
  if (typeof archive !== 'string' || !archiveFile.test(archive)) return;
  if (method !== 0 && method !== 2) return;
  if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(length) || length <= 0 || length > maxFile ||
      !Number.isSafeInteger(packed) || packed <= 0 || packed > maxFile ||
      !Number.isSafeInteger(offset + packed)) return;
  const path = join(folder, archive);
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size < BigInt(offset) + BigInt(packed)) return;
  const handle = openSync(path, openReadFlags);
  let hasError = false;
  try {
    const stat = fstatSync(handle, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || !sameStat(stat, before)) return;
    const bytes = Buffer.allocUnsafe(packed);
    for (let pos = 0; pos < packed;) {
      const n = readSync(handle, bytes, pos, packed - pos, offset + pos);
      if (!n) return;
      pos += n;
    }
    const done = fstatSync(handle, { bigint: true });
    if (!done.isFile() || done.nlink !== 1n || !sameStat(done, before)) return;
    let data = bytes;
    if (method === 2) {
      const result = inflateSync(bytes, { maxOutputLength: length, info: true });
      if (result.engine.bytesWritten !== packed) return;
      data = result.buffer;
    }
    if (data.length === length) return data;
  } catch (e) {
    hasError = true;
    throw e;
  } finally {
    try { closeSync(handle); } catch (e) { if (!hasError) throw e; }
  }
}

// HD pack recipes only (lib/hd-library.js buildFromRecipe). Lists every stored copy of the named members in the
// player's own client, not only the copy the game would load: each SKU TOC entry, and each TRE5 archive at the top
// of the folder (this project's own packs excluded). Nothing is written. The recipe's SHA-256 picks the copy.
const maxOriginalArchives = 256, maxVersions = 64;
export function originalVersions(client, names) {
  const wanted = new Set(names), versions = new Map(), stamps = new Map();
  if (typeof client !== 'string' || !isAbsolute(client)) return { versions, stamps };
  const add = (name, entry) => {
    if (!wanted.has(name)) return;
    let list = versions.get(name);
    if (!list) versions.set(name, list = []);
    if (list.length < maxVersions) list.push(entry);
  };
  for (let sku = 0; sku < 4; sku++) {
    const name = 'sku' + sku + '_client.toc', meta = {};
    const toc = read(join(client, name), client, name, meta);
    if (!toc || toc.length < 36 || toc.toString('latin1', 0, 8) !== ' COT1000' || toc.readUInt32LE(8) !== 0) continue;
    const count = toc.readUInt32LE(12), start = 36 + toc.readUInt32LE(32);
    if (count > maxTocEntries || start + count * 24 > toc.length) continue;
    const files = toc.toString('latin1', 36, start).split('\0');
    let nameAt = start + count * 24;
    for (let i = 0; i < count; i++) {
      const at = start + 24 * i, end = toc.indexOf(0, nameAt);
      if (end < 0) break;
      const key = pathKey(toc.toString('latin1', nameAt, end));
      nameAt = end + 1;
      const archive = files[toc.readUInt16LE(at + 2)], method = toc[at], length = toc.readUInt32LE(at + 16);
      if (!archive || !archiveFile.test(archive) || (method !== 0 && method !== 2) || !length) continue;
      add(key, { archive, method, offset: toc.readUInt32LE(at + 12), length, packed: method === 0 ? length : (toc.readUInt32LE(at + 20) || length) });
    }
  }
  let listing = [];
  try { listing = readdirSync(client, { withFileTypes: true }); } catch {}
  let opened = 0;
  for (const dirent of listing.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))) {
    const archive = dirent.name;
    if (!dirent.isFile() || !archiveFile.test(archive) || replacementArchive.test(archive)) continue;
    if (++opened > maxOriginalArchives) break;
    let handle;
    try {
      const before = lstatSync(join(client, archive), { bigint: true });
      if (!before.isFile() || before.nlink !== 1n || before.size < 36n) continue;
      handle = openSync(join(client, archive), openReadFlags);
      const st = fstatSync(handle, { bigint: true });
      if (!sameStat(st, before)) continue;
      const size = Number(st.size), take = (offset, n) => {
        const b = Buffer.allocUnsafe(n);
        for (let p = 0; p < n;) { const k = readSync(handle, b, p, n - p, offset + p); if (!k) throw Error('short'); p += k; }
        return b;
      };
      const head = take(0, 36);
      if (head.toString('latin1', 0, 8) !== 'EERT5000') continue;
      const [count, start, tableMethod, tableSize, nameMethod, nameSize, expanded] = Array.from({ length: 7 }, (_, i) => head.readUInt32LE(8 + 4 * i));
      if (!count || count > maxTocEntries || start < 36 || Math.max(tableSize, nameSize, expanded) > maxFile ||
          start + tableSize + nameSize > size || ![0, 2].includes(tableMethod) || ![0, 2].includes(nameMethod)) continue;
      const table = (bytes, method, n) => (method === 2 ? inflateSync(bytes, { maxOutputLength: n }) : bytes);
      const rows = table(take(start, tableSize), tableMethod, count * 24);
      const nameBlock = table(take(start + tableSize, nameSize), nameMethod, expanded);
      if (rows.length !== count * 24 || nameBlock.length !== expanded) continue;
      stamps.set(archive, fileStamp(st));
      for (let i = 0; i < count; i++) {
        const at = i * 24, ptr = rows.readUInt32LE(at + 20);
        if (ptr >= nameBlock.length) continue;
        const end = nameBlock.indexOf(0, ptr);
        if (end < 0 || end - ptr > maxNameLength) continue;
        const length = rows.readUInt32LE(at + 4), offset = rows.readUInt32LE(at + 8), method = rows.readUInt32LE(at + 12);
        const packed = method === 0 ? length : rows.readUInt32LE(at + 16);
        if (!length || (method !== 0 && method !== 2) || offset < 36 || !packed || offset + packed > start) continue;
        add(pathKey(nameBlock.toString('latin1', ptr, end)), { archive, method, offset, length, packed });
      }
    } catch { /* An unreadable archive holds no usable original. */ }
    finally { if (handle !== undefined) { try { closeSync(handle); } catch {} } }
  }
  return { versions, stamps };
}
export function originalStamp(client, archive) {
  try {
    const st = lstatSync(join(client, archive), { bigint: true });
    return st.isFile() && st.nlink === 1n ? fileStamp(st) : undefined;
  } catch {}
}
export function readOriginal(client, entry) {
  try { return fromArchive(client, entry); } catch {}
}

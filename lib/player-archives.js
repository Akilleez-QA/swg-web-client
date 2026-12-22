// The archives and settings files the game itself would use, read from the player's own settings files.
// The native client has no list of its own: it opens client.cfg, follows its includes and mounts what they name. A name
// that is not there is skipped, except an archive listed inside a mounted .toc, without which the game stops.
// Windows ignores upper and lower case in file names; so does this. Links and paths outside the folder stay refused.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { discoverCfgIncludes, extractCfgIncludes } from './native-cfg-includes.js';
import { parseSharedFileCfg } from './native-archives.js';

export const ARCHIVE_NAME = /^[a-z0-9_][a-z0-9_.-]{0,90}\.(tre|toc)$/;
const SETTINGS_NAME = /^[a-z0-9_][a-z0-9_.-]{0,60}\.(cfg|inc)$/;
// Files the page writes itself.
const RESERVED = new Set(['historical.cfg', 'hd_packs.cfg', 'hd_environment.cfg', 'display_fit.cfg', 'start_page_sign_in.cfg']);
const MAX_CFG = 1024 * 1024, MAX_SETTINGS = 32, MAX_ARCHIVES = 512, MAX_DIRECTORY = 64 * 1024 * 1024;
const DEFAULT_MAX_PRIORITY = 20;   // as the game, when no settings file has maxSearchPriority
// The usual game has this table only in swgsource_3.0.tre; the original one stops this client at start.
export const SERVER_TABLE = 'datatables/commodity/advanced_search_attribute.iff';

// Lower-case name -> the names on disk. More than one: they differ only in case.
export function folderNames(folder) {
  const names = new Map();
  for (const name of readdirSync(folder)) {
    const key = name.toLowerCase();
    if (names.has(key)) names.get(key).push(name); else names.set(key, [name]);
  }
  return names;
}

const baseName = raw => String(raw).replace(/^(?:\.[\\/]+)+/, '');

// client.cfg and everything it includes, under lower-case names, plus the extra names if present.
export function playerSettings(folder, names, extra = []) {
  const files = new Map(), clash = [], skipped = [];
  let unstable = false;
  const queue = ['client.cfg', ...extra];
  while (queue.length && files.size < MAX_SETTINGS) {
    const name = queue.shift();
    if (files.has(name)) continue;
    const disk = names.get(name);
    if (!disk) continue;
    if (disk.length > 1 && !clash.includes(name)) clash.push(name);
    const found = discoverCfgIncludes(folder, { seeds: [pick(disk, name)], maxDepth: 0, maxFileBytes: MAX_CFG,
      maxTotalBytes: MAX_CFG, rejectHardlinks: false, includeBuffers: true });
    if (!found.files.length) {
      unstable ||= found.rejected.some(r => r.reason === 'changed' || r.reason === 'io-error');
      skipped.push(name);
      continue;
    }
    let { buffer } = found.files[0];
    const renames = [];
    for (const { raw } of extractCfgIncludes(buffer).includes) {
      const want = baseName(raw).toLowerCase();
      if (!SETTINGS_NAME.test(want) || RESERVED.has(want)) { skipped.push(raw.slice(0, 80)); continue; }
      if (raw !== want) renames.push([raw, want]);
      queue.push(want);
    }
    // The page stores the files under lower-case names, so the include lines have to match.
    if (renames.length) {
      let text = buffer.toString('latin1');
      for (const [raw, want] of renames)
        text = text.split(/(\r\n?|\n)/).map(line => /^\s*\.include\s/.test(line) ? line.replace(raw, () => want) : line).join('');
      buffer = Buffer.from(text, 'latin1');
    }
    files.set(name, buffer);
  }
  return { files, clash, skipped, unstable };
}

// The exact name first, as Windows has only one; otherwise the first in a fixed order.
const pick = (disk, name) => disk.includes(name) ? name : [...disk].sort()[0];

function readPart(folder, disk, read) {
  const path = join(folder, disk), before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n) throw Error('link');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (fstatSync(fd, { bigint: true }).ino !== before.ino) throw Error('changed');
    const size = Number(before.size);
    return read((offset, bytes) => {
      if (offset < 0 || bytes < 0 || offset + bytes > size || bytes > MAX_DIRECTORY) throw Error('range');
      const buf = Buffer.allocUnsafe(bytes);
      for (let n = 0; n < bytes;) {
        const got = readSync(fd, buf, n, bytes - n, offset + n);
        if (got <= 0) throw Error('changed');
        n += got;
      }
      return buf;
    }, size);
  } finally { closeSync(fd); }
}

// The archives a .toc refers to: null-terminated names behind its 36-byte header.
export function tocMembers(folder, disk) {
  return readPart(folder, disk, at => {
    const head = at(0, 36);
    if (head.toString('latin1', 0, 8) !== ' COT1000') throw Error('toc');
    return at(36, head.readUInt32LE(32)).toString('latin1').split('\0').filter(Boolean);
  });
}

// Whether a .tre has this file. null: its directory cannot be read.
export function treeHas(folder, disk, member) {
  try {
    return readPart(folder, disk, at => {
      const head = at(0, 36);
      if (head.toString('latin1', 0, 8) !== 'EERT5000') return null;
      const [start, , tableSize, method, nameSize, expanded] = [12, 16, 20, 24, 28, 32].map(o => head.readUInt32LE(o));
      if (expanded > MAX_DIRECTORY) return null;
      const packed = at(start + tableSize, nameSize);
      const names = method ? inflateSync(packed, { maxOutputLength: MAX_DIRECTORY }) : packed;
      return ('\0' + names.toString('latin1').toLowerCase().replaceAll('\\', '/')).includes('\0' + member + '\0');
    });
  } catch { return null; }
}

// rows: what to serve ({ name, disk, priority, mounted }). missing: archives a mounted .toc needs. clash: names that exist
// twice, differing only in case. skipped: names we cannot serve. serverTable: false if no server archive has SERVER_TABLE.
export function playerArchives(folder, names, settings, ownsHd = () => false) {
  const rows = new Map(), missing = [], clash = [], skipped = [];
  let max;
  const entries = [];
  for (const buffer of settings.values()) {
    const parsed = parseSharedFileCfg(buffer);
    max ??= parsed.maxSearchPriority;
    entries.push(...parsed.entries);
  }
  max ??= DEFAULT_MAX_PRIORITY;
  const add = (raw, priority, need) => {
    const name = baseName(raw).toLowerCase();
    if (ownsHd(name)) return null;
    const have = rows.get(name);
    if (have) {
      if (priority !== null && (have.priority === null || priority > have.priority)) have.priority = priority;
      return null;
    }
    if (!ARCHIVE_NAME.test(name) || name.includes('..') || rows.size >= MAX_ARCHIVES) {
      if (!skipped.includes(name)) skipped.push(name);
      return null;
    }
    const disk = names.get(name);
    if (!disk) { if (need && !missing.includes(name)) missing.push(name); return null; }
    if (disk.length > 1) clash.push(name);
    const row = { name, disk: pick(disk, name), priority, need };
    rows.set(name, row);
    return row;
  };
  for (const { rawPath, priority, kind } of entries) {
    if (priority > max) continue;   // the game does not look at these either
    const row = add(rawPath, priority <= 99 ? priority : null, false);
    if (!row || kind !== 'toc') continue;
    try { for (const member of tocMembers(folder, row.disk)) add(member, null, true); }
    catch { row.need = true; }      // unreadable: named when the catalog is made
  }
  const trees = [...rows.values()].filter(row => row.priority !== null && row.name.endsWith('.tre'));
  const serverTable = !rows.size || trees.some(row => treeHas(folder, row.disk, SERVER_TABLE) !== false);
  return { rows: [...rows.values()], missing: missing.sort(), clash, skipped, serverTable };
}

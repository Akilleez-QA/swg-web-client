// Local-only HD artwork. The installer verifies complete archives. The game
// reopens exactly those files, checks their identity and reads members on demand.
// No network, file search, client-supplied archive name or offset in this path.
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { archiveKey, readTree } from './visual-mounts.js';
import { release } from './hd-release.js';

// Optional numeric riverbank samples are small enough to load completely.
// The renderer verifies compressed and decoded hashes before enabling the view.
export const riverbank = Object.freeze({name:'rori-riverbank-v1.bin.gz', bytes:1329226,
  sha256:'5dcf21a58a456b7fdf9187b8aab566f5cb9e176d743753fb52e7786daaed5123'});
export const libraryFile = fileURLToPath(new URL('../hd-library.json', import.meta.url));
export const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
const limit = 32 * 1024 * 1024;
const archiveName = /^akilleez_hd_(?:compat_source|core_tex_\d\d|pbr_orm_\d\d|web_(?:starter|(?:geometry|shaders)_\d\d))\.tre$/;
const visual = /^(?:texture\/[a-z0-9_ ./-]+\.dds|appearance\/[a-z0-9_ ./-]+\.(?:msh|mgn|lod)|shader\/[a-z0-9_ ./-]+\.sht|effect\/[a-z0-9_ ./-]+\.eft)$/;
const orm = /^texture\/pbr\/orm\/[a-z0-9_. -]+_orm\.dds$/;
const hash = data => createHash('sha256').update(data).digest('hex');
function requireValid(condition) {
  if (!condition) throw Error('HD library changed or incomplete. Run the HD installer again.');
}

// Descriptors belong to the local installation. Trust sizes, filenames and
// digests only from the release shipped with this version of the client.
export function selection(tier, catalog = release) {
  const groups = { starter:['starter'], core:['core'], full:['core','materials'] };
  if (typeof tier !== 'string' || !Object.hasOwn(groups, tier)) throw Error('Use starter, core or full.');
  requireValid(catalog && typeof catalog === 'object' && !Array.isArray(catalog));
  const rows = groups[tier].flatMap(name => {
    const group = Object.hasOwn(catalog, name) ? catalog[name] : undefined;
    requireValid(Array.isArray(group) && group.length > 0);
    return group;
  });
  requireValid(rows.length <= 128);
  for (const row of rows) {
    requireValid(row && typeof row === 'object' && !Array.isArray(row) &&
      typeof row.name === 'string' && archiveName.test(row.name) &&
      Number.isSafeInteger(row.bytes) && row.bytes >= 36 && row.bytes < 2 ** 31 &&
      Number.isSafeInteger(row.files) && row.files > 0 && row.files <= 500000 &&
      typeof row.sha256 === 'string' && /^[0-9a-f]{64}$/.test(row.sha256));
  }
  requireValid(new Set(rows.map(x => x.name)).size === rows.length);
  const bytes = rows.reduce((n,x) => n+x.bytes, 0);
  const files = rows.reduce((n,x) => n+x.files, 0);
  requireValid(files <= 500000);
  const rawAliases = Object.hasOwn(catalog, 'aliases') ? catalog.aliases : undefined;
  requireValid(rawAliases == null || (rawAliases && typeof rawAliases === 'object' && !Array.isArray(rawAliases)));
  const aliasKey = tier === 'starter' ? 'starter' : 'models';
  const aliases = rawAliases && Object.hasOwn(rawAliases, aliasKey) ? (rawAliases[aliasKey] ?? {}) : {};
  requireValid(aliases && typeof aliases === 'object' && !Array.isArray(aliases));
  const id = hash(JSON.stringify([catalog.tag, tier, rows, aliases]));
  return { tier, rows, bytes, files, id, aliases };
}

function opened(path, expected, max, use) {
  const before = lstatSync(path, {bigint:true});
  const id = stamp(before);
  requireValid(before.isFile() && before.nlink === 1n && before.size > 0n && before.size <= BigInt(max) &&
    (expected === undefined || expected === id));
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    requireValid(id === stamp(fstatSync(fd, {bigint:true})));
    const result = use(fd, id, Number(before.size));
    requireValid(id === stamp(fstatSync(fd, {bigint:true})) && id === stamp(lstatSync(path,{bigint:true})));
    return result;
  } finally { closeSync(fd); }
}

export function inspectArchive(fd, row, seen) {
  const entries = readTree(fd, row.name, row.bytes, 100, limit);
  requireValid(entries.size === row.files);
  for (const [path, entry] of entries) {
    requireValid(visual.test(path) && archiveKey(path) && !entry.deleted && !seen.has(path));
    seen.add(path);
  }
  return entries;
}

function readMember(path, identity, row, item) {
  return opened(path, identity, row.bytes, fd => {
    const data = Buffer.alloc(item.packed);
    for (let n=0; n<data.length;) {
      const bytes = readSync(fd, data, n, data.length-n, item.offset+n);
      requireValid(bytes);
      n += bytes;
    }
    let plain = data;
    if (item.method === 2) {
      const result = inflateSync(data, {maxOutputLength:item.length, info:true});
      requireValid(result.engine.bytesWritten === item.packed);
      plain = result.buffer;
    }
    requireValid(plain.length === item.length);
    return plain;
  });
}

// Only rectangular, single-surface BC3 maps with an intact chain through 1x1.
// Exclude eye, color and normal maps from this material channel.
export function isOrmSheet(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 144 || bytes.toString('latin1',0,4) !== 'DDS ' ||
      bytes.readUInt32LE(4) !== 124 || bytes.readUInt32LE(76) !== 32 || !(bytes.readUInt32LE(80) & 4) ||
      bytes.toString('latin1',84,88) !== 'DXT5' || bytes.readUInt32LE(112) !== 0 || bytes.readUInt32LE(24) > 1) return false;
  let w = bytes.readUInt32LE(16), h = bytes.readUInt32LE(12);
  if (![w,h].every(n => n && n <= 4096 && (n & (n-1)) === 0)) return false;
  let size = 128, levels = 0;
  for (;;) {
    size += Math.ceil(w/4)*Math.ceil(h/4)*16;
    levels++;
    if (w === 1 && h === 1) break;
    w = Math.max(1,w>>1);
    h = Math.max(1,h>>1);
  }
  return size === bytes.length && levels === bytes.readUInt32LE(28);
}

function readBounded(fd, max) {
  const buf = Buffer.allocUnsafe(max + 1);
  let total = 0;
  while (total <= max) {
    const n = readSync(fd, buf, total, buf.length - total, total);
    if (!n) break;
    total += n;
  }
  requireValid(total > 0 && total <= max);
  return buf.subarray(0, total);
}

export function openLibrary(file = process.env.SWG_HD_LIBRARY ?? libraryFile, catalog = release) {
  if (file === '') return;
  requireValid(typeof file === 'string' && isAbsolute(file));
  if (file === libraryFile && !lstatSync(file, {throwIfNoEntry:false})) return;
  const receiptInfo = lstatSync(file, {bigint:true});
  requireValid(receiptInfo.isFile() && receiptInfo.nlink === 1n && realpathSync.native(file) === file);
  const {receipt, version} = opened(file, undefined, 65536, (fd, version) =>
    ({receipt:JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readBounded(fd, 65536))), version}));
  requireValid(receipt && typeof receipt === 'object' && !Array.isArray(receipt));
  const {root, tier, stamps} = receipt;
  const {rows, files, bytes, id, aliases} = selection(tier, catalog);
  requireValid(receipt.version === 1 && id === receipt.id && typeof root === 'string' && isAbsolute(root) &&
    realpathSync.native(root) === root && Array.isArray(stamps) && stamps.length === rows.length);
  const entries = new Map(), seen = new Set(), packs = [];
  let companions = 0;
  for (const [i,row] of rows.entries()) {
    const path = join(root,row.name);
    const identity = stamps[i];
    requireValid(typeof identity === 'string' && realpathSync.native(path) === path);
    const index = opened(path, identity, row.bytes, (fd,_,size) => {
      requireValid(size === row.bytes);
      return inspectArchive(fd,row,seen);
    });
    const pack = {path,identity,row};
    packs.push(pack);
    for (const [name,item] of index) {
      if (orm.test(name)) companions++;
      entries.set(name,{item,pack});
    }
  }
  function requireReal(path) {
    requireValid(realpathSync.native(root) === root && realpathSync.native(path) === path);
  }
  function read(name) {
    const hit = entries.get(name);
    if (!hit) return;
    const {item, pack:{path,identity,row}} = hit;
    requireReal(path);
    return {bytes:readMember(path, identity, row, item), archive:row.name};
  }
  const accepted = new Map();
  return {
    id,
    status:Object.freeze({library:tier, project:rows.length, mounted:rows.length, missing:0,
      visuals:files, bytes, companions, paths:0, loose:0}),
    riverbankPath:join(root, riverbank.name),
    read,
    // Return only the verified release member range, without its local path.
    memberInfo(name) {
      const hit = entries.get(name);
      if (!hit) return;
      const {item:{length,offset,packed,method}, pack:{path,identity,row}} = hit;
      requireReal(path);
      return opened(path, identity, row.bytes, () => ({archive:row.name,length,offset,packed,method}));
    },
    // Check for a material during scene assembly without decoding its pixels.
    // The pinned archive and bounded index were verified on installation.
    // Still require the same file, handle and final path as a payload read.
    textureInfo(name) {
      const hit = entries.get(name);
      if (!hit || !name.startsWith('texture/') || !name.endsWith('.dds')) return;
      const {item, pack:{path,identity,row}} = hit;
      requireReal(path);
      return opened(path,identity,row.bytes,()=>({archive:row.name,length:item.length}));
    },
    alias(name) { return typeof name === 'string' && Object.hasOwn(aliases,name) ? aliases[name] : undefined; },
    hasCompanion(name) {
      if (typeof name !== 'string' || !orm.test(name) || !entries.has(name)) return false;
      const { pack: { path, identity, row } } = entries.get(name);
      if (accepted.has(name)) {
        requireReal(path);
        return opened(path, identity, row.bytes, () => accepted.get(name));
      }
      const ok = isOrmSheet(read(name).bytes);
      accepted.set(name, ok);
      return ok;
    },
    check() {
      try {
        const receiptStat = lstatSync(file,{bigint:true});
        requireValid(receiptStat.isFile() && receiptStat.nlink === 1n && version === stamp(receiptStat) &&
          realpathSync.native(file) === file && realpathSync.native(root) === root);
        for (const {path,identity} of packs) {
          const packStat = lstatSync(path,{bigint:true});
          requireValid(packStat.isFile() && packStat.nlink === 1n && identity === stamp(packStat) &&
            realpathSync.native(path) === path);
        }
      } catch { return {issue:'invalidRemaster'}; }
    }
  };
}

// Full-file validation runs in the offline tool, never during a world handoff.
// Rechecking the same open descriptor before and after the read prevents a
// replaced file from inheriting a successful scan of an older version.
export function verifyArchive(path, row, seen = new Set()) {
  requireValid(typeof path === 'string' && isAbsolute(path) && realpathSync.native(path) === path);
  return opened(path, undefined, row.bytes, (fd, identity, size) => {
    requireValid(size === row.bytes);
    const buffer = Buffer.allocUnsafe(Math.min(size,2*1024*1024));
    const digest = createHash('sha256');
    for (let at=0; at<size;) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, size-at), at);
      requireValid(n);
      digest.update(buffer.subarray(0,n));
      at += n;
    }
    if (digest.digest('hex') !== row.sha256) throw Error('SHA-256 mismatch for '+row.name);
    if (row !== riverbank) inspectArchive(fd, row, seen);
    return identity;
  });
}

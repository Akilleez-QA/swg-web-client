// Local opt-in HD artwork. The publisher writes immutable objects first,
// then switches one small index. An existing client keeps all its file IDs.
import { createHash, randomBytes } from 'node:crypto';
import { realpath } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const realpathNative = promisify(realpath.native);

const MAX_INDEX = 524288;
const MAX_FILE = 4 * 1024 * 1024;
const MAX_TOTAL = 32 * 1024 * 1024;
const MAX_FILES = 1024;
const MAX_HANDLES = 8192;
const allowed = /^(?:texture\/[a-z0-9_-]+\.dds|appearance\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.msh)$/;
const valid = ok => { if (!ok) throw Error('Invalid native artwork update.'); };
const exact = (o, fields) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === fields.length && fields.every(k => Object.hasOwn(o, k));
const validName = n => typeof n === 'string' && n.length < 260 && allowed.test(n);

export function parseUniqueJson(text, { maxLength, maxDepth = 128 } = {}) {
  valid(typeof text === 'string');
  if (maxLength !== undefined) valid(Number.isInteger(maxLength) && maxLength >= 0 && text.length <= maxLength);
  valid(Number.isInteger(maxDepth) && maxDepth >= 0);
  let depth = 0, inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      if (++depth > maxDepth) valid(false);
    } else if (ch === '}' || ch === ']') {
      if (depth > 0) depth--;
    }
  }
  const parsed = JSON.parse(text);
  const stack = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      stack.push(new Set());
      expectKey = true;
    } else if (ch === '[') {
      stack.push(null);
      expectKey = false;
    } else if (ch === '}' || ch === ']') {
      stack.pop();
      expectKey = false;
    } else if (ch === ',') {
      expectKey = stack[stack.length - 1] !== null;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '"') break;
        j++;
      }
      const frame = stack[stack.length - 1];
      if (expectKey && frame) {
        const key = JSON.parse(text.slice(i, j + 1));
        valid(!frame.has(key));
        frame.add(key);
        expectKey = false;
      }
      i = j;
    } else if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i + 1;
      while (j < text.length && /[0-9eE.+-]/.test(text[j])) j++;
      valid(Number.isFinite(Number(text.slice(i, j))));
      i = j - 1;
    }
  }
  return parsed;
}

export function parseArtwork(text) {
  valid(typeof text === 'string' && Buffer.byteLength(text) <= MAX_INDEX);
  const update = parseUniqueJson(text);
  valid(exact(update, ['version', 'files']) && update.version === 1 &&
    Array.isArray(update.files) && update.files.length <= MAX_FILES);
  let previous = '', total = 0;
  for (const row of update.files) {
    valid(exact(row, ['name', 'bytes', 'sha256']));
    const { name, bytes, sha256 } = row;
    valid(validName(name) && name > previous && Number.isSafeInteger(bytes) && bytes >= 36 &&
      bytes <= MAX_FILE && (total += bytes) <= MAX_TOTAL &&
      typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256));
    previous = name;
  }
  return update;
}

// Basic format checks. Content must still come from a trusted publisher.
export function checkArtwork(name, data) {
  valid(validName(name) && Buffer.isBuffer(data) && data.length >= 36 && data.length <= MAX_FILE);
  if (name.endsWith('.dds')) {
    valid(data.length > 128 && data.toString('latin1', 0, 4) === 'DDS ' &&
      data.readUInt32LE(4) === 124 && data.readUInt32LE(76) === 32);
    for (const field of [12, 16]) {
      const size = data.readUInt32LE(field);
      valid(size > 0 && size <= 16384);
    }
  } else {
    valid(data.toString('latin1', 0, 4) === 'FORM' && data.readUInt32BE(4) === data.length - 8 &&
      data.toString('latin1', 8, 12) === 'MESH');
  }
}

// Keep the catalog immutable for every native client that already sealed it.
// The original TREs are indexed once. Only new content needs a full digest.
export function artworkReader(appDir, base, { identity, readAt, validateLoose, feed }) {
  const initial = JSON.parse(base.manifest);
  const published = new Map();
  let pending;

  function combine(files) {
    const merged = new Map((Object.hasOwn(initial, 'loose') && Array.isArray(initial.loose) ? initial.loose : []).map(item => [item.name, item]));
    for (const row of files) merged.set(row.name, row);
    const ordered = [...merged.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    if (ordered.length) validateLoose(ordered, 'hd');
    return ordered;
  }

  async function read() {
    if (feed && base.edition !== 'hd') return { manifest: base.manifest, count: 0, status: 'offline' };
    if (feed) {
      try {
        const result = await feed(combine);
        if (result && typeof result === 'object' && typeof result.directory === 'string' && result.directory) {
          return await selected(result.directory, result.status);
        }
      } catch {
        // A damaged update cache cannot invalidate the installed archives.
        // The manifest for this launch gets no unverified or local overrides.
      }
      return { manifest: base.manifest, count: 0, status: 'offline' };
    }
    return selected(appDir, 'local');
  }

  async function selected(directory, status) {
    const root = join(directory, '.swg-artwork');
    const active = join(root, 'active.json');
    const empty = { manifest: base.manifest, count: 0, status };
    let info;
    try { info = await lstat(active, { bigint: true }); }
    catch (error) { if (error?.code === 'ENOENT') return empty; throw Error('Invalid native artwork update.'); }
    let activeReal;
    try { activeReal = await realpathNative(active); }
    catch { throw Error('Invalid native artwork update.'); }
    valid(base.edition === 'hd' && info.isFile() && info.nlink === 1n && info.size > 0n && info.size <= BigInt(MAX_INDEX) &&
      activeReal === active);
    const data = await readAt({ path: active, stamp: identity(info) }, 0, Number(info.size));
    valid(Buffer.isBuffer(data) && data.length === Number(info.size));
    const { files } = parseArtwork(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
    if (!files.length) return empty;
    const ordered = combine(files);

    const additions = new Map();
    const ids = new Set();
    const overrides = new Map();
    for (const { name, bytes, sha256 } of files) {
      const path = join(root, 'blobs', sha256);
      let stat, blobReal;
      try {
        stat = await lstat(path, { bigint: true });
        blobReal = await realpathNative(path);
      } catch { throw Error('Invalid native artwork update.'); }
      valid(stat.isFile() && stat.nlink === 1n && stat.size === BigInt(bytes) && blobReal === path);
      const record = { path, stamp: identity(stat), length: bytes };
      const key = name + ':' + sha256 + ':' + record.stamp;
      let item = published.get(key);
      if (!item) {
        // Do not evict IDs out from under an older tab. Refuse a new
        // generation once this selection's handle budget is exhausted.
        valid(published.size + additions.size < MAX_HANDLES);
        const payload = await readAt(record, 0, bytes);
        valid(Buffer.isBuffer(payload) && payload.length === bytes &&
          createHash('sha256').update(payload).digest('hex') === sha256);
        checkArtwork(name, payload);
        const id = randomBytes(16).toString('hex');
        valid(!base.lookup.has(id) && !ids.has(id));
        ids.add(id);
        item = { name, bytes, id };
        additions.set(key, { item, record });
      }
      overrides.set(name, item);
    }
    const loose = ordered.map(row => overrides.get(row.name) ?? row);
    const manifest = Buffer.from(JSON.stringify({ ...initial, loose }));
    // No handles are admitted until the complete candidate passes.
    for (const [key, { item, record }] of additions) {
      published.set(key, item);
      base.lookup.set(item.id, record);
    }
    return { manifest, count: files.length, status };
  }

  // Multiple simultaneous tabs may share an in-flight verification.
  return () => pending ??= read().finally(() => { pending = undefined; });
}

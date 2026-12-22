// Optional local diagnostic. No HTTP report or capture of paths, IDs or payloads.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, writeSync } from 'node:fs';
import { indexToc } from './assets.js';
import { parseUniqueJson } from './native-artwork.js';
import { readTree } from './visual-mounts.js';

const MAX_TOC_BYTES = 32 * 1024 * 1024;

// A block contained in the member supports targeted transfer. A block
// crossing either boundary can only establish overlapping transfer.
function coverage(ranges, { offset, packed }, allowEmpty = false) {
  if (packed === 0) return allowEmpty ? 'bounded' : 'none';
  let end = offset, inner = offset, touched = false;
  const last = offset + packed;
  for (const [a, b] of ranges) {
    if (a >= last) break;
    if (a >= b || b <= offset) continue;
    touched = true;
    if (a <= end) end = Math.max(end, b);
    if (a >= offset && b <= last && a <= inner) inner = Math.max(inner, b);
  }
  return inner === last ? 'bounded' : end >= last ? 'overlap' : touched ? 'partial' : 'none';
}

// Work on the already verified launch records. Parse directories only at
// report time, off the archive read path. Refuse changed inputs.
function directory(record, inspect) {
  const fd = openSync(record.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  function check() {
    const s = fstatSync(fd, { bigint: true });
    if (!s.isFile() || [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') !== record.stamp)
      throw Error('Changed index');
  }
  try { check(); inspect(fd); check(); }
  finally { closeSync(fd); }
}

function analyze(targets, catalog, rows, ranges, manifest) {
  const watch = new Map(targets.map(key => [key, []]));
  const index = new Map(rows.map((row, slot) => [row.name, { ...row, slot }]));
  const bound = new Map(catalog.files.map(file => [file.name, catalog.lookup.get(file.id)]));
  for (const blocks of ranges.values()) blocks.sort(([a], [b]) => a - b);
  function member(key, item) {
    const candidates = watch.get(key), file = bound.get(item.archive);
    if (!candidates || !file) return;
    if (!item.deleted && (!Number.isSafeInteger(item.offset) || !Number.isSafeInteger(item.packed) ||
        item.offset < 0 || item.packed < 0 || item.offset > file.length || item.packed > file.length - item.offset)) {
      throw Error('Invalid member');
    }
    const entry = index.get(item.archive);
    if (!entry) throw Error('Missing archive index');
    const { slot, role } = entry;
    const state = item.deleted ? 'deleted' : coverage(ranges.get(file) ?? [], item);
    if (!candidates.some(row => row.slot === slot && row.state === state))
      candidates.push({ slot, role, state });
  }
  for (const [name, file] of bound) {
    const row = index.get(name);
    if (!row) throw Error('Missing archive index');
    if (row.priority === null) continue; // stock TRE data uses the TOC
    directory(file, fd => {
      if (name.endsWith('.toc')) {
        if (row.head !== file.length || !Number.isSafeInteger(file.length) || file.length < 0 || file.length > MAX_TOC_BYTES || !indexToc(readFileSync(fd), { set: member }))
          throw Error('Incomplete TOC');
      } else {
        if (!row.indexHash) throw Error('Unpinned index');
        const tree = readTree(fd, name, file.length, row.priority, 0x7fffffff);
        for (const key of targets) if (tree.has(key)) member(key, tree.get(key));
      }
    });
  }
  const rawManifest = manifest !== undefined ? manifest : catalog.manifest;
  const manifestText = typeof rawManifest === 'string'
    ? rawManifest
    : rawManifest instanceof Uint8Array
      ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(rawManifest)
      : null;
  const parsed = parseUniqueJson(manifestText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
      (parsed.loose != null && !Array.isArray(parsed.loose)))
    throw Error('Invalid manifest');
  for (const entry of parsed.loose ?? []) {
    if (!entry || typeof entry !== 'object') throw Error('Invalid loose member');
    const { name, id, bytes } = entry;
    const file = catalog.lookup.get(id);
    if (!file || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > file.length)
      throw Error('Invalid loose member');
    const candidates = watch.get(name);
    if (!candidates) continue;
    const blocks = ranges.get(file) ?? [];
    const state = coverage(blocks, { offset: 0, packed: bytes }, true);
    if (!candidates.some(row => row.role === 'loose' && row.state === state))
      candidates.push({ role: 'loose', state });
  }
  return Array.from(watch.values(), candidates => {
    const touched = candidates.filter(row => !['deleted', 'none'].includes(row.state));
    const single = touched.length === 1 && touched[0].state === 'bounded' ? touched[0] : null;
    const status = single ? single.role : touched.length ? 'ambiguous' : candidates.length ? 'unobserved' : 'unindexed';
    const review = ['stock', 'source'].includes(status) &&
      candidates.some(row => ['hd', 'loose'].includes(row.role) && row.state !== 'deleted');
    const detail = candidates.map(r => r.role + (r.slot == null ? '' : '#' + r.slot) + '=' + r.state);
    return [status, ...(review ? ['review'] : []), ...detail].join(' ');
  });
}

export function nativeCoverage(targets) {
  const errMsg = 'Expected 1–512 distinct lower-case virtual asset keys.';
  if (!Array.isArray(targets)) throw Error(errMsg);
  const len = targets.length;
  if (!len || len > 512) throw Error(errMsg);
  const watchTargets = [];
  const seen = new Set();
  for (let i = 0; i < len; i++) {
    if (!Object.hasOwn(targets, i)) throw Error(errMsg);
    const key = targets[i];
    if (typeof key !== 'string' || key.length > 250 || key.includes('..') ||
        !/^[a-z0-9_-]+\/[a-z0-9_./ -]+\.[a-z0-9]+$/.test(key) || seen.has(key))
      throw Error(errMsg);
    seen.add(key);
    watchTargets.push(key);
  }
  const ranges = new Map();
  let catalog, rows, manifestSnapshot, count = 0, invalid;
  return {
    start(current, pins, manifest) {
      if (!current || typeof current !== 'object' || !Array.isArray(pins)) return;
      if (catalog) invalid = 'multiple manifests';
      else {
        catalog = current;
        rows = pins;
        manifestSnapshot = manifest;
      }
    },
    read(entry, start, end) {
      if (invalid) return;
      if (!catalog || count === 65536) { invalid = 'missing manifest or range limit'; return; }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
        invalid = 'invalid range';
        return;
      }
      if (!ranges.has(entry)) ranges.set(entry, []);
      ranges.get(entry).push([start, end]);
      count++;
    },
    report() {
      if (!catalog || invalid) return 'Coverage unavailable: ' + (invalid || 'no manifest');
      const bound = new Set(catalog.lookup.values());
      for (const file of ranges.keys()) if (!bound.has(file)) return 'Coverage unavailable: selection changed';
      try {
        const observations = analyze(watchTargets, catalog, rows, ranges, manifestSnapshot);
        return ['Native coverage ' + catalog.edition + ', completed ranges ' + count,
          ...observations.map((line, i) => 'Target ' + (i + 1) + ' ' + line)].join('\n');
      } catch { return 'Coverage unavailable: incomplete or changed archive index'; }
    },
  };
}

export function coverageCLI(file) {
  let targets;
  try {
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile() || info.size > 256n * 1024n) throw Error();
    const stamp = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let raw;
    try {
      const before = fstatSync(fd, { bigint: true });
      if (!before.isFile() || stamp(before) !== stamp(info)) throw Error();
      const maxBytes = 256 * 1024;
      const chunks = [];
      let total = 0;
      const chunk = Buffer.allocUnsafe(16384);
      while (true) {
        const n = readSync(fd, chunk, 0, Math.min(chunk.length, maxBytes + 1 - total), null);
        if (n === 0) break;
        total += n;
        if (total > maxBytes) throw Error();
        chunks.push(Buffer.from(chunk.subarray(0, n)));
      }
      raw = Buffer.concat(chunks, total);
      const after = fstatSync(fd, { bigint: true });
      if (!after.isFile() || stamp(after) !== stamp(info)) throw Error();
    } finally { closeSync(fd); }
    targets = parseUniqueJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw));
  } catch { throw Error('--native-coverage requires a local JSON watch list (up to 256 KiB).'); }
  const capture = nativeCoverage(targets);
  const hadOther = {
    SIGINT: process.listenerCount('SIGINT') > 0,
    SIGTERM: process.listenerCount('SIGTERM') > 0,
  };
  let reported = false;
  const finish = (sig) => {
    process.off('SIGINT', finish);
    process.off('SIGTERM', finish);
    if (!reported) {
      reported = true;
      try { writeSync(2, capture.report() + '\n'); } catch {}
    }
    if (sig && (hadOther[sig] || process.listenerCount(sig) > 0)) return;
    process.exit(0);
  };
  process.once('SIGINT', finish);
  process.once('SIGTERM', finish);
  return capture;
}

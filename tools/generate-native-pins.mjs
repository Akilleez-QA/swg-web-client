#!/usr/bin/env node
// Generate verified 64-bit HD Remaster pin manifests (indices.json and loose.json)
// strictly validated against lib/native-app.js parsePins() and validateLoose().
import { createHash } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { looseRootSizes, parsePins, validateLoose } from '../lib/native-app.js';

const INT_MAX = 2147483647;
const MAX_INDEX = 8 * 1024 * 1024;
const HEAD_BYTES = 36;
const MAGIC_TRE5 = Buffer.from('EERT5000', 'ascii');

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const val = argv[i + 1];
    if (!val || val.startsWith('--')) throw Error(`Missing value for --${key}`);
    out[key] = val;
    i++;
  }
  return out;
}

function readSlice(path, offset, length) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buf = Buffer.allocUnsafe(length);
    for (let n = 0; n < length;) {
      const got = readSync(fd, buf, n, length - n, offset + n);
      if (got <= 0) throw Error(`Short read on ${path} at offset ${offset + n}`);
      n += got;
    }
    return buf;
  } finally {
    closeSync(fd);
  }
}

function scanTreDir(dir, { role, priorityStart, priorityMax, skipNames }) {
  const abs = realpathSync.native(resolve(dir));
  const files = readdirSync(abs, { withFileTypes: true })
    .filter(e => e.name.endsWith('.tre') && (e.isFile() || e.isSymbolicLink()))
    .map(e => e.name)
    .sort();
  const rows = [];
  let pri = priorityStart;
  for (const name of files) {
    if (skipNames.has(name)) continue;
    const full = realpathSync.native(join(abs, name));
    const stat = lstatSync(full, { bigint: true });
    if (!stat.isFile()) throw Error(`Not a regular file: ${full}`);
    const bytes = Number(stat.size);
    if (bytes < HEAD_BYTES || bytes > INT_MAX) throw Error(`TRE size out of bounds (${bytes}): ${name}`);
    const head = readSlice(full, 0, HEAD_BYTES);
    if (!head.subarray(0, 8).equals(MAGIC_TRE5)) throw Error(`Invalid TRE magic in ${name}: ${head.subarray(0, 8).toString('latin1')}`);
    const indexOffset = head.readUInt32LE(12);
    const indexSize = head.readUInt32LE(20) + head.readUInt32LE(28);
    if (indexSize <= 0 || indexSize > MAX_INDEX || indexOffset + indexSize > bytes) {
      throw Error(`TRE index out of bounds in ${name}: offset=${indexOffset} size=${indexSize} bytes=${bytes}`);
    }
    const indexBuf = readSlice(full, indexOffset, indexSize);
    const isCompat = name.includes('compat_source');
    const rowPriority = isCompat ? 99 : pri++;
    if (!isCompat && rowPriority > priorityMax) {
      throw Error(`Priority overflow in ${dir}: ${rowPriority} > ${priorityMax}`);
    }
    rows.push({
      name,
      role,
      priority: rowPriority,
      bytes,
      head: HEAD_BYTES,
      sha256: sha256(head),
      indexHash: sha256(indexBuf),
    });
  }
  if (!rows.length) throw Error('No new TRE archives found in the selected directory');
  return rows;
}

function assignV29Priorities(rows) {
  // Deterministic v2.9 layout: non-compat full_hd 60..80 (then 95..98 if >21), compat_source=99.
  const regular = rows.filter(r => !r.name.includes('compat_source')).sort((a, b) => a.name.localeCompare(b.name));
  const compat = rows.filter(r => r.name.includes('compat_source'));
  const slots = [];
  for (let p = 60; p <= 80; p++) slots.push(p);
  for (let p = 95; p <= 98; p++) slots.push(p);
  if (regular.length > slots.length) throw Error(`Too many full_hd shards (${regular.length} > ${slots.length})`);
  regular.forEach((r, idx) => { r.priority = slots[idx]; });
  compat.forEach((r, idx) => { r.priority = 99 - idx; });
  return [...regular, ...compat];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args['out-indices'] && !args['out-loose']) {
    throw Error('Usage: generate-native-pins.mjs [--base-indices <file>] [--hd-dir <dir>] [--pbr-dir <dir>] [--out-indices <file>] [--loose-dir <dir>] [--out-loose <file>]');
  }

  let indexRows = [];
  if (args['out-indices']) {
    const existingNames = new Set();
    if (args['base-indices']) {
      const base = parsePins(readFileSync(args['base-indices'], 'utf8'));
      // The old 26th texture and the first PBR map can both be at 85.
      // Use published archive names first, legacy custom slots otherwise.
      // Refreshing one group must retain the other and its original pins.
      for (const row of base) {
        const pbr = /^akilleez_hd_pbr_orm_\d{2}\.tre$/.test(row.name) ||
          (!row.name.startsWith('akilleez_hd_') && row.priority >= 85 && row.priority <= 94);
        if (row.role === 'hd' && args[pbr ? 'pbr-dir' : 'hd-dir']) continue;
        indexRows.push(row);
        existingNames.add(row.name);
      }
    }
    if (args['hd-dir']) {
      const hdRows = scanTreDir(args['hd-dir'], { role: 'hd', priorityStart: 60, priorityMax: 98, skipNames: existingNames });
      assignV29Priorities(hdRows);
      for (const row of hdRows) {
        indexRows.push(row);
        existingNames.add(row.name);
      }
    }
    if (args['pbr-dir']) {
      const pbrRows = scanTreDir(args['pbr-dir'], { role: 'hd', priorityStart: 85, priorityMax: 94, skipNames: existingNames });
      for (const row of pbrRows) {
        indexRows.push(row);
        existingNames.add(row.name);
      }
    }
    if (args['hd-dir'] || args['pbr-dir']) {
      const priorities = indexRows.filter(row => row.role === 'hd' && row.priority !== null).map(row => row.priority);
      if (new Set(priorities).size !== priorities.length) throw Error('Conflicting HD mount priorities');
    }
    const serialized = JSON.stringify(indexRows, null, 2) + '\n';
    const validated = parsePins(serialized);
    writeFileSync(args['out-indices'], serialized, 'utf8');
    console.log(`indices: wrote ${validated.length} validated rows -> ${args['out-indices']}`);
  }

  if (args['out-loose']) {
    if (!args['loose-dir']) throw Error('--out-loose requires --loose-dir');
    const baseDir = realpathSync.native(resolve(args['loose-dir']));
    const looseRows = [];
    for (const [name, expectedBytes] of [...looseRootSizes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      const full = join(baseDir, name);
      const stat = lstatSync(full, { bigint: true });
      if (!stat.isFile()) throw Error(`Loose root file is not a regular file: ${full}`);
      const bytes = Number(stat.size);
      if (bytes !== expectedBytes) throw Error(`Loose root file size mismatch for ${name}: got ${bytes}, expected ${expectedBytes}`);
      const data = readFileSync(full);
      looseRows.push({ name, bytes, sha256: sha256(data) });
    }
    validateLoose(looseRows, 'hd');
    writeFileSync(args['out-loose'], JSON.stringify(looseRows, null, 2) + '\n', 'utf8');
    console.log(`loose: wrote ${looseRows.length} validated rows -> ${args['out-loose']}`);
  }
}

main();

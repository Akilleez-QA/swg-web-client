import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { indexToc, originalVersions, readOriginal } from '../lib/assets.js';
import { GameFiles, listFolders } from '../lib/game-files.js';
import { readTree, VisualMounts } from '../lib/visual-mounts.js';

const cat = (...parts) => Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p) : p)));
const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const wordBig = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const chunk = (tag, ...parts) => {
  const data = cat(...parts);
  return cat(tag, wordBig(data.length), data);
};
const form = (name, ...parts) => chunk('FORM', name, ...parts);

function makeDds(pixel = 42) {
  const dds = Buffer.alloc(136);
  dds.write('DDS ');
  dds.writeUInt32LE(124, 4);
  dds.writeUInt32LE(4, 12);
  dds.writeUInt32LE(4, 16);
  dds.writeUInt32LE(32, 76);
  dds.write('DXT1', 84);
  dds[128] = pixel & 0xff;
  return dds;
}

function makeToc({ archives = ['demo.tre'], entries = [] }) {
  const archiveTable = Buffer.from(archives.join('\0') + '\0', 'latin1');
  const records = [];
  const names = [];
  for (const e of entries) {
    const rec = Buffer.alloc(24);
    rec[0] = e.method ?? 0;
    rec.writeUInt16LE(e.archiveIndex ?? 0, 2);
    rec.writeUInt32LE(e.offset ?? 0, 12);
    rec.writeUInt32LE(e.length ?? 4, 16);
    rec.writeUInt32LE(e.packed ?? (e.length ?? 4), 20);
    records.push(rec);
    names.push(Buffer.from(e.name + '\0', 'latin1'));
  }
  return cat(
    ' COT1000',
    word(0),
    word(entries.length),
    Buffer.alloc(16),
    word(archiveTable.length),
    archiveTable,
    ...records,
    ...names,
  );
}

function makeInstall(dir, pixel = 33) {
  mkdirSync(dir, { recursive: true });
  const triangle = cat(word(1), word(0), word(1), word(2));
  const files = {
    'misc/object_template_crc_string_table.iff': form('CSTB',
      chunk('CRCT', word(123)), chunk('STRT', word(0)), chunk('STNG', 'object/test.iff\0')),
    'appearance/mesh/demo.msh': form('MESH', form('SPS ', chunk('NAME', 'shader/test.sht\0'),
      form('VTXA', chunk('INFO', word(0), word(3)), chunk('DATA', Buffer.alloc(36))),
      chunk('INDX', word(3), Buffer.of(0, 0, 1, 0, 2, 0)))),
    'appearance/mesh/demo.mgn': form('SKMG', form('0004', chunk('POSN', Buffer.alloc(36)),
      form('PSDT', chunk('NAME', 'shader/test.sht\0'), chunk('PIDX', word(3), word(0), word(1), word(2)),
        chunk('TCSD', Buffer.alloc(24)), chunk('ITL ', triangle)))),
    'appearance/collision/demo.flr': form('FLOR', chunk('VERT', word(3), Buffer.alloc(36)), chunk('TRIS', triangle)),
    'texture/demo.dds': makeDds(pixel),
  };
  const records = [], payloads = [], names = [];
  let offset = 0;
  for (const [name, bytes] of Object.entries(files)) {
    const payload = deflateSync(bytes);
    records.push(cat(word(2), word(0), word(0), word(offset), word(bytes.length), word(payload.length)));
    payloads.push(payload);
    names.push(name + '\0');
    offset += payload.length;
  }
  const archive = 'demo.tre\0';
  writeFileSync(join(dir, 'sku0_client.toc'), cat(' COT1000', word(0), word(names.length),
    Buffer.alloc(16), word(archive.length), archive, ...records, ...names));
  writeFileSync(join(dir, 'demo.tre'), cat(...payloads));
  return dir;
}

function makeTemp(t, prefix = 'w10-core-') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('W10 Assets: archiveFile blocks Windows reserved names while allowing valid names', () => {
  const reserved = [
    'con.tre', 'CON.TRE', 'prn.tre', 'aux.tre', 'nul.tre',
    'com1.tre', 'COM9.tre', 'lpt1.tre', 'lpt9.tre',
    'con.patch.tre', 'nul.v1.tre', 'com1.0.tre',
  ];
  for (const name of reserved) {
    const entries = new Map();
    const toc = makeToc({ archives: [name], entries: [{ name: 'texture/panel.dds' }] });
    indexToc(toc, entries, 0, false);
    assert.equal(entries.has('texture/panel.dds'), false, `should reject reserved archive ${name}`);
  }

  const allowed = ['console.tre', 'com0.tre', 'com10.tre', 'demo.tre', 'patch.v1.tre'];
  for (const name of allowed) {
    const entries = new Map();
    const toc = makeToc({ archives: [name], entries: [{ name: 'texture/panel.dds' }] });
    assert.equal(indexToc(toc, entries, 0, false), true);
    assert.equal(entries.get('texture/panel.dds')?.archive, name);
  }
});

test('W10 Assets: fromArchive rejects unsafe offset + packed and readOriginal catches unreadable archives', t => {
  const src = readFileSync(new URL('../lib/assets.js', import.meta.url), 'utf8');
  assert.match(src, /!Number\.isSafeInteger\(offset \+ packed\)/);

  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const entry = originalVersions(client, ['texture/demo.dds']).versions.get('texture/demo.dds')[0];
  assert.deepEqual(readOriginal(client, entry), makeDds(33));
  for (const bad of [{ offset: Number.MAX_SAFE_INTEGER }, { offset: -1 }, { packed: 0 }, { method: 1 }, { archive: '../demo.tre' }])
    assert.equal(readOriginal(client, { ...entry, ...bad }), undefined);
  // An archive that is gone is not an error.
  rmSync(join(client, 'demo.tre'));
  assert.equal(readOriginal(client, entry), undefined);
});

test('W10 VisualMounts: uses /proc/self/fd on Linux, re-checks fstat after reads, and verifies folder with lstatSync', t => {
  const src = readFileSync(new URL('../lib/visual-mounts.js', import.meta.url), 'utf8');
  assert.match(src, /\/proc\/self\/fd\/'\s*\+\s*fd/);
  const postFstatMatches = src.match(/const after\s*=\s*fstatSync\(h,\s*\{\s*bigint:\s*true\s*\}\)/g) || [];
  assert.equal(postFstatMatches.length, 2, 'both config and tree reads must re-run fstatSync after reading');
  assert.match(src, /dirStat\.isDirectory\(\)\s*&&\s*!dirStat\.isSymbolicLink\(\)/);

  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const packDir = join(client, 'pack');
  mkdirSync(join(packDir, 'texture'), { recursive: true });
  writeFileSync(join(packDir, 'texture', 'art.dds'), makeDds(55));
  writeFileSync(join(client, 'custom.cfg'), '[SharedFile]\nmaxSearchPriority=20\nsearchPath_00_5=pack\n');

  const mounts = new VisualMounts(client, 32 * 1024 * 1024);
  assert.equal(mounts.status.loose, 1);

  // Symlinked folder passed to VisualMounts must not follow symlink during auto-discovery readdirSync.
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'akilleez_hd_core_tex_01.tre'), Buffer.alloc(64));
  const symFolder = join(root, 'sym-client');
  symlinkSync(outside, symFolder);
  const symMounts = new VisualMounts(symFolder, 32 * 1024 * 1024);
  assert.equal(symMounts.status.mounted, 0);
  assert.equal(symMounts.status.missing, 0);
});

test('W10 GameFiles: listFolders rejects backslash on POSIX, #open rejects controls/oversize, reload rejects explicit null', async t => {
  const src = readFileSync(new URL('../lib/game-files.js', import.meta.url), 'utf8');
  assert.match(src, /if\s*\(error\?\.code\s*!==\s*'EEXIST'\)/);

  const root = makeTemp(t);
  if (process.platform !== 'win32') {
    assert.equal((await listFolders(`${root}\\sub`)).issue, 'folder');
    assert.equal((await listFolders('/tmp/foo\\..\\bar')).issue, 'folder');
  }

  const file = join(root, 'game-folders.json');
  const game = new GameFiles({ file, client: '' });
  t.after(() => game.close());

  // #open rejects control chars and length > 1024.
  assert.equal((await game.choose(undefined, `${root}\n`)).issue, 'folder');
  assert.equal((await game.choose(undefined, `${root}\x00`)).issue, 'folder');
  assert.equal((await game.choose(undefined, `${root}/` + 'a'.repeat(1025))).issue, 'folder');

  // reload rejects explicit null for client and edition.
  for (const payload of [
    '{"client":null}',
    '{"edition":null}',
    '{"client":"' + root.replaceAll('\\', '\\\\') + '","edition":null}',
  ]) {
    writeFileSync(file, payload);
    assert.equal((await game.reload()).issue, 'settings', `expected settings failure for ${payload}`);
  }

  // Prototype pollution single key remains safely ignored per W9 contract.
  writeFileSync(file, '{"__proto__":{"client":"' + root.replaceAll('\\', '\\\\') + '"}}');
  assert.equal((await game.reload()).issue, 'missing');
});

test('W10 Assets: fromArchive rejects trailing zlib bytes and indexToc avoids re-wrapping Buffer inputs', t => {
  const root = makeTemp(t, 'w10-assets-zlib-');
  const dds = makeDds(77);
  const cleanDeflated = deflateSync(dds);
  const trailedDeflated = Buffer.concat([cleanDeflated, Buffer.from([0xde, 0xad])]);
  const doubledDeflated = Buffer.concat([cleanDeflated, cleanDeflated]);

  const tre = cat(cleanDeflated, trailedDeflated, doubledDeflated);
  const toc = makeToc({
    archives: ['demo.tre'],
    entries: [
      { name: 'texture/clean.dds', method: 2, offset: 0, length: dds.length, packed: cleanDeflated.length },
      { name: 'texture/trailed.dds', method: 2, offset: cleanDeflated.length, length: dds.length, packed: trailedDeflated.length },
      { name: 'texture/doubled.dds', method: 2, offset: cleanDeflated.length + trailedDeflated.length, length: dds.length, packed: doubledDeflated.length },
    ],
  });
  writeFileSync(join(root, 'sku0_client.toc'), toc);
  writeFileSync(join(root, 'demo.tre'), tre);

  const found = originalVersions(root, ['texture/clean.dds', 'texture/trailed.dds', 'texture/doubled.dds']).versions;
  assert.deepEqual(readOriginal(root, found.get('texture/clean.dds')[0]), dds);
  assert.equal(readOriginal(root, found.get('texture/trailed.dds')[0]), undefined);
  assert.equal(readOriginal(root, found.get('texture/doubled.dds')[0]), undefined);

  // indexToc skips Buffer.from re-wrap when toc is already a Buffer, while still supporting plain Uint8Array.
  const origFrom = Buffer.from;
  let fromCalls = 0;
  Buffer.from = function (...args) { fromCalls++; return origFrom.apply(this, args); };
  try {
    const bufEntries = new Map();
    assert.equal(indexToc(toc, bufEntries, 0, false), true);
    assert.equal(fromCalls, 0);
    assert.equal(bufEntries.size, 3);

    const u8Entries = new Map();
    assert.equal(indexToc(new Uint8Array(toc.buffer, toc.byteOffset, toc.byteLength), u8Entries, 0, false), true);
    assert.equal(fromCalls, 1);
    assert.equal(u8Entries.size, 3);
  } finally {
    Buffer.from = origFrom;
  }
});

test('W10 GameFiles: #open rejects UNC and win32 drive-relative paths and isMain uses sameRealPath', async t => {
  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const file = join(root, 'game-folders.json');
  const game = new GameFiles({ file, client: '' });
  t.after(() => game.close());

  const uncCases = [
    '\\\\server\\share',
    '//server/share',
    '\\\\?\\C:\\SWG',
    '\\\\.\\pipe\\SWG',
    '\\/server/share',
    '/\\server\\share',
  ];
  if (process.platform !== 'win32') uncCases.push('/' + client);
  for (const bad of uncCases) {
    assert.equal((await game.choose(undefined, bad)).issue, 'folder', `expected UNC rejection for ${bad}`);
  }

  const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const win32Bad = ['\\Games\\SWG', '/Games/SWG', 'C:Games\\SWG', 'C:/Games/SWG'];
  if (origPlatform.value !== 'win32') win32Bad.push(client);
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  try {
    for (const bad of win32Bad) {
      assert.equal((await game.choose(undefined, bad)).issue, 'folder', `expected win32 rejection for ${bad}`);
    }
  } finally {
    Object.defineProperty(process, 'platform', origPlatform);
  }

  const src = readFileSync(new URL('../lib/game-files.js', import.meta.url), 'utf8');
  assert.match(src, /import\s*\{\s*sameRealPath\s*\}\s*from\s*'\.\/native-cfg-includes\.js'/);
  assert.match(src, /sameRealPath\(\s*realpathSync\.native\(fileURLToPath\(import\.meta\.url\)\),\s*realpathSync\.native\(resolve\(process\.argv\[1\]\)\)\s*\)/);
});

test('W10 Assets dbab116e: indexToc sku/prefilter, allocUnsafe, and the symlink/TOCTOU guard on archive reads', t => {
  const src = readFileSync(new URL('../lib/assets.js', import.meta.url), 'utf8');
  assert.equal(src.includes('...(sku == null'), false, 'indexToc must avoid per-entry spread');
  assert.match(src, /Buffer\.allocUnsafe\(size\)/);
  assert.match(src, /Buffer\.allocUnsafe\(packed\)/);

  // 1. indexToc preserves exact sku property presence/omission and pre-filters invalid/historical archives and bad metadata.
  const toc = makeToc({
    archives: ['demo.tre', 'con.tre', 'akilleez_hd_core_tex_01.tre'],
    entries: [
      { name: 'texture/good.dds', archiveIndex: 0, method: 0, offset: 0, length: 16, packed: 16 },
      { name: 'texture/reserved.dds', archiveIndex: 1, method: 0, offset: 0, length: 16, packed: 16 },
      { name: 'texture/hd_pack.dds', archiveIndex: 2, method: 0, offset: 0, length: 16, packed: 16 },
      { name: 'texture/bad_method.dds', archiveIndex: 0, method: 1, offset: 0, length: 16, packed: 16 },
      { name: 'texture/zero_len.dds', archiveIndex: 0, method: 0, offset: 0, length: 0, packed: 0 },
    ],
  });
  const withSku = new Map();
  assert.equal(indexToc(toc, withSku, 0, true), true);
  assert.deepEqual([...withSku.keys()], ['texture/good.dds']);
  assert.equal(Object.hasOwn(withSku.get('texture/good.dds'), 'sku'), true);
  assert.equal(withSku.get('texture/good.dds').sku, 0);

  const withoutSku = new Map();
  assert.equal(indexToc(toc, withoutSku, undefined, false), true);
  assert.equal(Object.hasOwn(withoutSku.get('texture/good.dds'), 'sku'), false);
  assert.equal(withoutSku.has('texture/hd_pack.dds'), true);
  assert.equal(withoutSku.has('texture/reserved.dds'), false);

  // Truncated name table on a skipped entry still rejects the entire TOC.
  const truncated = toc.subarray(0, toc.length - 1);
  const truncEntries = new Map();
  assert.equal(indexToc(truncated, truncEntries, 0, false), undefined);
  assert.equal(truncEntries.size, 0);

  // 2. Archive reads run lstatSync first and compare it with fstatSync, blocking Windows symlinks and swapped files.
  const root = makeTemp(t, 'w10-checkfiles-');
  const client = makeInstall(join(root, 'client'));
  const outsideTre = join(root, 'outside.tre');
  const altTre = join(root, 'alt.tre');
  copyFileSync(join(client, 'demo.tre'), outsideTre);
  copyFileSync(join(client, 'demo.tre'), altTre);

  const assetsUrl = new URL('../lib/assets.js', import.meta.url).href;
  const childScript = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

const client = process.argv[1];
const outsideTre = process.argv[2];
const altTre = process.argv[3];
const trePath = join(client, 'demo.tre');
const origOpenSync = fs.openSync;
let treOpens = 0;
let swapOnOpen = false;

fs.openSync = function(p, flags, ...rest) {
  if (p === trePath) {
    treOpens++;
    if (swapOnOpen) {
      swapOnOpen = false;
      fs.renameSync(altTre, trePath);
    }
  }
  const stripped = typeof flags === 'number' ? (flags & ~(fs.constants.O_NOFOLLOW || 0)) : flags;
  return origOpenSync.call(this, p, stripped, ...rest);
};
syncBuiltinESMExports();

const { originalVersions, readOriginal } = await import(${JSON.stringify(assetsUrl)});
const entry = originalVersions(client, ['texture/demo.dds']).versions.get('texture/demo.dds')[0];
assert.ok(readOriginal(client, entry));

fs.rmSync(trePath);
fs.symlinkSync(outsideTre, trePath);
treOpens = 0;
assert.equal(readOriginal(client, entry), undefined);
assert.equal(treOpens, 0, 'lstatSync must reject symlinked archive before openSync');

fs.rmSync(trePath);
fs.copyFileSync(outsideTre, trePath);
swapOnOpen = true;
assert.equal(readOriginal(client, entry), undefined);
assert.equal(swapOnOpen, false);
`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', childScript, client, outsideTre, altTre], {
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

test('W10 VisualMounts dbab116e: readTree length/sku, auto-discovery localFile dedup, and hasLooseArt post-opendir check when fd is undefined', t => {
  const src = readFileSync(new URL('../lib/visual-mounts.js', import.meta.url), 'utf8');
  assert.equal(src.includes('{ ...entry, sku }'), false, 'VisualMounts must not spread-clone every tree entry');
  assert.match(src, /if\s*\(\s*fd\s*===\s*undefined\s*\|\|\s*process\.platform\s*!==\s*'linux'\s*\)/);

  function makeTree(entries) {
    const payload = Buffer.alloc(16, 0x41);
    const start = 36 + payload.length;
    const rows = [];
    const nameParts = [];
    let nameOff = 0;
    for (const e of entries) {
      const row = Buffer.alloc(24);
      row.writeUInt32LE(e.length ?? 16, 4);
      row.writeUInt32LE(e.offset ?? 36, 8);
      row.writeUInt32LE(e.method ?? 0, 12);
      row.writeUInt32LE(e.packed ?? (e.length ?? 16), 16);
      row.writeUInt32LE(nameOff, 20);
      rows.push(row);
      const nb = Buffer.from(e.name + (e.noNul ? '' : '\0'), 'latin1');
      nameParts.push(nb);
      nameOff += nb.length;
    }
    const rowBuf = cat(...rows);
    const nameBuf = cat(...nameParts);
    const header = cat('EERT5000', word(entries.length), word(start), word(0), word(rowBuf.length), word(0), word(nameBuf.length), word(nameBuf.length));
    return cat(header, payload, rowBuf, nameBuf);
  }

  const root = makeTemp(t, 'w10-vm-dbab-');
  const name250 = 'texture/' + 'b'.repeat(238) + '.dds';
  const name251 = 'texture/' + 'a'.repeat(239) + '.dds';
  const treePath = join(root, 'bounds.tre');
  const treeBuf = makeTree([{ name: '' }, { name: name251 }, { name: name250 }]);
  writeFileSync(treePath, treeBuf);
  const fd = openSync(treePath, 'r');
  try {
    const noSku = readTree(fd, 'bounds.tre', treeBuf.length, 5, 1024);
    assert.deepEqual([...noSku.keys()], [name250]);
    assert.equal(Object.hasOwn(noSku.get(name250), 'sku'), false);

    const withSku = readTree(fd, 'bounds.tre', treeBuf.length, 5, 1024, 2);
    assert.equal(withSku.get(name250).sku, 2);
  } finally { closeSync(fd); }

  // >= 512-byte name still throws Tree name length.
  const over512Path = join(root, 'over512.tre');
  const over512Buf = makeTree([{ name: 'texture/' + 'c'.repeat(504) }]);
  writeFileSync(over512Path, over512Buf);
  const fd2 = openSync(over512Path, 'r');
  try {
    assert.throws(() => readTree(fd2, 'over512.tre', over512Buf.length, 5, 1024), /Tree name length/);
  } finally { closeSync(fd2); }

  // Auto-discovery localFile dedup (31-file extended set) + hasLooseArt post-opendirSync check when fd === undefined.
  const autoDir = join(root, 'auto');
  mkdirSync(autoDir, { recursive: true });
  for (let i = 1; i <= 26; i++) writeFileSync(join(autoDir, `akilleez_hd_core_tex_${String(i).padStart(2, '0')}.tre`), Buffer.alloc(64));
  for (let i = 1; i <= 4; i++) writeFileSync(join(autoDir, `akilleez_hd_wave2_geom_${String(i).padStart(2, '0')}.tre`), Buffer.alloc(64));
  writeFileSync(join(autoDir, 'akilleez_hd_compat_source.tre'), Buffer.alloc(64));

  const looseClient = join(root, 'loose-client');
  mkdirSync(join(looseClient, 'pack', 'texture'), { recursive: true });
  writeFileSync(join(looseClient, 'pack', 'texture', 'art.dds'), makeDds(55));
  writeFileSync(join(looseClient, 'custom.cfg'), '[SharedFile]\nmaxSearchPriority=20\nsearchPath_00_5=pack\n');
  const altTexDir = join(root, 'alt-texture');
  mkdirSync(altTexDir, { recursive: true });
  writeFileSync(join(altTexDir, 'art.dds'), makeDds(55));

  const vmUrl = new URL('../lib/visual-mounts.js', import.meta.url).href;
  const childScript = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join, sep } from 'node:path';

const autoDir = process.argv[1];
const looseClient = process.argv[2];
const altTexDir = process.argv[3];
const textureDir = join(looseClient, 'pack', 'texture');

const origLstat = fs.lstatSync;
const origOpen = fs.openSync;
const origFstat = fs.fstatSync;
const origOpendir = fs.opendirSync;

const autoLstats = new Map();
let simulateNoDirFd = false;
let pendingDirStat = null;
let opendirDone = false;
let postOpendirLstats = 0;

fs.lstatSync = function(p, ...rest) {
  if (typeof p === 'string' && p.startsWith(autoDir + sep)) {
    const name = basename(p);
    if (name.endsWith('.tre')) autoLstats.set(name, (autoLstats.get(name) || 0) + 1);
  }
  if (simulateNoDirFd && opendirDone && p === textureDir) postOpendirLstats++;
  return origLstat.call(this, p, ...rest);
};
fs.openSync = function(p, flags, ...rest) {
  if (simulateNoDirFd && p === textureDir) {
    pendingDirStat = origLstat.call(fs, p, { bigint: true });
    return undefined;
  }
  return origOpen.call(this, p, flags, ...rest);
};
fs.fstatSync = function(fd, ...rest) {
  if (simulateNoDirFd && fd === undefined && pendingDirStat) {
    const st = pendingDirStat;
    pendingDirStat = null;
    return st;
  }
  return origFstat.call(this, fd, ...rest);
};
fs.opendirSync = function(p, ...rest) {
  if (simulateNoDirFd && p === textureDir) {
    const stream = origOpendir.call(this, p, ...rest);
    fs.rmSync(textureDir, { recursive: true, force: true });
    fs.renameSync(altTexDir, textureDir);
    opendirDone = true;
    return stream;
  }
  return origOpendir.call(this, p, ...rest);
};
syncBuiltinESMExports();

const { VisualMounts } = await import(${JSON.stringify(vmUrl)});

// Each of the 31 auto-discovered files is statted once in auto-discovery + once in mount loop = 2 (never 3).
new VisualMounts(autoDir, 32 * 1024 * 1024);
assert.equal(autoLstats.size, 31);
for (const [name, count] of autoLstats) {
  assert.equal(count, 2, 'expected deduplicated localFile count=2 for ' + name + ', got ' + count);
}

// When fd === undefined (Windows semantics without O_DIRECTORY), hasLooseArt must run post-opendirSync lstatSync.
simulateNoDirFd = true;
const vm = new VisualMounts(looseClient, 32 * 1024 * 1024);
assert.ok(postOpendirLstats >= 1, 'post-opendirSync lstatSync must run when fd is undefined');
assert.equal(vm.status.loose, 0, 'directory swapped during opendirSync must be rejected');
`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', childScript, autoDir, looseClient, altTexDir], {
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

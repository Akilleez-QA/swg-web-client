import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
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
import { Assets, indexToc } from '../lib/assets.js';
import { GameFiles, listFolders } from '../lib/game-files.js';
import { VisualAssets } from '../lib/visual-assets.js';
import { VisualMounts } from '../lib/visual-mounts.js';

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

test('W10 Assets: bounds character and dynamic keys while keeping static archive keys intact', t => {
  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const assets = new Assets(undefined, client, 'historical');

  const staticKey = assets.register('texture/demo.dds');
  assert.equal(assets.sourceFor(staticKey), 'texture/demo.dds');

  // Register > maxNameCache (1024) unique characters.
  const firstCharKey = assets.character('object/creature/player/shared_human_male.iff', [], { idx: 0 });
  let lastCharKey;
  for (let i = 1; i <= 1100; i++) {
    lastCharKey = assets.character('object/creature/player/shared_human_male.iff', [], { idx: i });
  }
  assert.equal(assets.sourceFor(firstCharKey), undefined, 'oldest character key must be evicted');
  assert.deepEqual(assets.sourceFor(lastCharKey)?.values, { idx: 1100 });

  // Verify LRU refresh keeps a recently accessed character entry alive across evictions.
  const hotCharKey = assets.character('object/creature/player/shared_human_male.iff', [], { idx: 5000 });
  for (let i = 1; i <= 900; i++) {
    assets.character('object/creature/player/shared_human_male.iff', [], { idx: 6000 + i });
  }
  assert.equal(assets.character('object/creature/player/shared_human_male.iff', [], { idx: 5000 }), hotCharKey);
  for (let i = 1; i <= 200; i++) {
    assets.character('object/creature/player/shared_human_male.iff', [], { idx: 7000 + i });
  }
  assert.deepEqual(assets.sourceFor(hotCharKey)?.values, { idx: 5000 });

  // Register > maxNameCache (1024) unique dynamic (non-archive) paths.
  const firstDynKey = assets.register('hall8:appearance/fake_0.apt');
  let lastDynKey;
  for (let i = 1; i <= 1100; i++) {
    lastDynKey = assets.register(`hall8:appearance/fake_${i}.apt`);
  }
  assert.equal(assets.sourceFor(firstDynKey), undefined, 'oldest dynamic key must be evicted');
  assert.equal(assets.sourceFor(lastDynKey), 'hall8:appearance/fake_1100.apt');

  // Static archive key must remain intact after heavy character + dynamic churn.
  assert.equal(assets.sourceFor(staticKey), 'texture/demo.dds');
});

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

test('W10 Assets: constructor handles lstatSync throwing ENOTDIR and read() validates root/segments', t => {
  const root = makeTemp(t);
  const notADir = join(root, 'regular-file');
  writeFileSync(notADir, 'not a directory');

  // Previously lstatSync(join(notADir, 'sku0_client.toc')) threw ENOTDIR out of constructor.
  const badAssets = new Assets(undefined, notADir, 'historical');
  assert.equal(badAssets.archiveReady, false);
  assert.deepEqual(badAssets.verifyInstallation(), { issue: 'index', detail: 'sku0_client.toc' });

  // read() rejects control chars, backslashes, colons, trailing dot/space, and Windows reserved segments in HD loose data.
  const devData = join(root, 'devdata');
  mkdirSync(join(devData, 'texture'), { recursive: true });
  writeFileSync(join(devData, 'texture', 'ok.dds'), makeDds(17));
  writeFileSync(join(devData, 'texture', 'bad '), makeDds(18));
  writeFileSync(join(devData, 'texture', 'bad.'), makeDds(19));
  writeFileSync(join(devData, 'texture', 'con.dds'), makeDds(20));
  writeFileSync(join(devData, 'texture', 'a:b.dds'), makeDds(21));

  const hd = new Assets(devData, undefined, 'hd');
  assert.equal(hd.file('texture/ok.dds')?.[128], 17);
  assert.equal(hd.file('texture/bad '), undefined);
  assert.equal(hd.file('texture/bad.'), undefined);
  assert.equal(hd.file('texture/con.dds'), undefined);
  assert.equal(hd.file('texture/a:b.dds'), undefined);

  // Null byte in root must not throw.
  const nullRoot = new Assets(devData + '\x00ignored', undefined, 'hd');
  assert.equal(nullRoot.file('texture/ok.dds'), undefined);
});

test('W10 Assets: fromArchive rejects unsafe offset + packed and #original catches unreadable archives', t => {
  const src = readFileSync(new URL('../lib/assets.js', import.meta.url), 'utf8');
  assert.match(src, /!Number\.isSafeInteger\(offset \+ packed\)/);
  assert.match(src, /#original\(path\)\s*\{\s*try\s*\{\s*return fromArchive/);

  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const assets = new Assets(undefined, client, 'historical');

  // Remove archive file after construction to confirm environmentTable/file handle missing archive cleanly.
  rmSync(join(client, 'demo.tre'));
  assert.equal(assets.file('texture/demo.dds'), undefined);
  assert.equal(assets.environmentTable('tatooine'), undefined);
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

  // reload rejects explicit null for client, clientdata, and edition.
  for (const payload of [
    '{"client":null}',
    '{"clientdata":null}',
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

  const assets = new Assets(undefined, root, 'historical');
  assert.deepEqual(assets.file('texture/clean.dds'), dds);
  assert.equal(assets.file('texture/trailed.dds'), undefined);
  assert.equal(assets.file('texture/doubled.dds'), undefined);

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

test('W10 GameFiles: aborting signal mid-prepare immediately closes candidate and removes abort listener', async t => {
  const root = makeTemp(t);
  const client = makeInstall(join(root, 'client'));
  const file = join(root, 'game-folders.json');
  const game = new GameFiles({ file, client: '' });
  t.after(() => game.close());
  assert.equal((await game.status()).issue, 'missing');

  const started = Promise.withResolvers();
  const closed = Promise.withResolvers();
  let closeCalls = 0;

  const prepMock = t.mock.method(VisualAssets.prototype, 'prepare', function () {
    started.resolve();
    return new Promise(resolve => {
      closed.promise.then(() => resolve({ issue: 'reader' }));
    });
  });
  const closeMock = t.mock.method(VisualAssets.prototype, 'close', function () {
    closeCalls++;
    closed.resolve();
  });

  const ac = new AbortController();
  const origRemove = ac.signal.removeEventListener.bind(ac.signal);
  let removed = 0;
  ac.signal.removeEventListener = (type, fn, opts) => {
    if (type === 'abort') removed++;
    return origRemove(type, fn, opts);
  };

  const t0 = performance.now();
  const pending = game.choose(ac.signal, client);
  await started.promise;
  ac.abort();
  const abortedRes = await pending;
  assert.ok(performance.now() - t0 < 1000, 'aborted #open must not stall waiting for prepare timeout');
  assert.ok(closeCalls >= 1, 'abort listener must call candidate.close()');
  assert.equal(removed, 1, 'finally must remove abort listener');
  assert.equal(abortedRes?.ready, false);
  assert.equal(game.assets, undefined);

  // Normal completion also removes the abort listener and later aborts do not close active assets.
  prepMock.mock.restore();
  closeMock.mock.restore();
  const acOk = new AbortController();
  const origRemoveOk = acOk.signal.removeEventListener.bind(acOk.signal);
  let removedOk = 0;
  acOk.signal.removeEventListener = (type, fn, opts) => {
    if (type === 'abort') removedOk++;
    return origRemoveOk(type, fn, opts);
  };
  const ok = await game.choose(acOk.signal, client);
  assert.equal(ok.ready, true);
  assert.equal(removedOk, 1);
  acOk.abort();
  assert.ok(game.assets, 'aborting signal after #open succeeds must not close active assets');
  assert.equal(game.status().ready, true);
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

test('W10 Assets: resource() refreshes LRU order on cache hit without inflating total byte accounting', t => {
  const root = makeTemp(t);
  const devData = join(root, 'devdata');
  const texDir = join(devData, 'texture');
  mkdirSync(texDir, { recursive: true });

  const bigSize = 20 * 1024 * 1024;
  const buf = Buffer.alloc(bigSize);
  buf.write('DDS ');
  buf.writeUInt32LE(124, 4);
  buf.writeUInt32LE(4, 12);
  buf.writeUInt32LE(4, 16);
  buf.writeUInt32LE(32, 76);
  buf.write('DXT1', 84);

  const hotPath = join(texDir, 'hot.dds');
  const coldPath = join(texDir, 'cold.dds');
  const thirdPath = join(texDir, 'third.dds');
  const tinyPath = join(texDir, 'tiny.dds');
  buf[128] = 11; writeFileSync(hotPath, buf);
  buf[128] = 22; writeFileSync(coldPath, buf);
  buf[128] = 33; writeFileSync(thirdPath, buf);
  writeFileSync(tinyPath, makeDds(44));

  const assets = new Assets(devData, undefined, 'hd');
  const hotKey = assets.register('texture/hot.dds');
  const coldKey = assets.register('texture/cold.dds');
  const thirdKey = assets.register('texture/third.dds');
  const tinyKey = assets.register('texture/tiny.dds');

  // Fill cache to 40 MiB (budget is 48 MiB): [hot, cold].
  const hotRes = assets.resource(hotKey);
  const coldRes = assets.resource(coldKey);
  assert.equal(hotRes?.bytes?.[128], 11);
  assert.equal(coldRes?.bytes?.[128], 22);

  // Touch hot multiple times: must move hot behind cold in LRU order without double-counting bytes.
  for (let i = 0; i < 3; i++) assert.equal(assets.resource(hotKey), hotRes);

  // Loading a tiny 136-byte texture must still fit under 48 MiB (40 MiB + 136 B): [cold, hot, tiny].
  const tinyRes = assets.resource(tinyKey);
  assert.equal(tinyRes?.bytes?.[128], 44);

  // Loading a 20 MiB third texture exceeds 48 MiB and must evict cold (LRU), keeping hot and tiny.
  const thirdRes = assets.resource(thirdKey);
  assert.equal(thirdRes?.bytes?.[128], 33);

  // Remove backing files so only surviving cache entries can return a hit.
  rmSync(hotPath);
  rmSync(coldPath);
  rmSync(tinyPath);

  assert.equal(assets.resource(hotKey), hotRes, 'hot texture must remain cached after LRU refresh');
  assert.equal(assets.resource(tinyKey), tinyRes, 'tiny texture must remain cached alongside hot');
  assert.equal(assets.resource(coldKey), undefined, 'cold texture must be evicted before refreshed hot texture');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { indexToc } from '../lib/assets.js';
import { artworkReader, parseArtwork, parseUniqueJson } from '../lib/native-artwork.js';
import {
  ENVIRONMENT_TAIL,
  environmentPreset,
  environmentProfiles,
} from '../lib/native-environment.js';
import {
  buildCatalog,
  createNativeApp,
  parsePins,
  readConfinedFile,
} from '../lib/native-app.js';
import {
  parseReleaseIndex,
  readBody,
  readReleaseMember,
} from '../lib/native-release-artwork.js';
import { release } from '../lib/hd-release.js';

const MAX_HEAD = 16 * 1024 * 1024;
const INT_MAX = 2147483647;
const sha256 = data => createHash('sha256').update(data).digest('hex');

function makeTempDir(t, prefix = 'f5-668-') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function buildToc({ archives = ['patch_00.tre'], entries = [], archiveTrailingNul = true, terminateLast = true } = {}) {
  const archiveTable = Buffer.from(
    archives.join('\0') + (archiveTrailingNul ? '\0' : ''),
    'latin1',
  );
  const hdr = Buffer.alloc(36);
  hdr.write(' COT1000', 0, 8, 'latin1');
  hdr.writeUInt32LE(0, 8);
  hdr.writeUInt32LE(entries.length, 12);
  hdr.writeUInt32LE(archiveTable.length, 32);

  const recs = Buffer.alloc(entries.length * 24);
  const nameParts = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const off = i * 24;
    recs[off] = e.method ?? 0;
    recs.writeUInt16LE(e.archiveIndex ?? 0, off + 2);
    recs.writeUInt32LE(e.offset ?? 0, off + 12);
    recs.writeUInt32LE(e.length ?? 16, off + 16);
    recs.writeUInt32LE(e.packed ?? e.length ?? 16, off + 20);
    const addNul = i < entries.length - 1 || terminateLast;
    nameParts.push(Buffer.from(e.name + (addNul ? '\0' : ''), 'latin1'));
  }
  return Buffer.concat([hdr, archiveTable, recs, ...nameParts]);
}

function invokeRoute(route, { url, port = 8787, headers = {} }) {
  return new Promise(resolve => {
    let status = 0;
    let resHeaders = {};
    const chunks = [];
    const req = {
      url,
      method: 'GET',
      complete: true,
      socket: { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', localPort: port },
      headers: { host: `127.0.0.1:${port}`, ...headers },
    };
    const res = {
      writeHead(code, h = {}) {
        status = code;
        resHeaders = Object.fromEntries(
          Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]),
        );
      },
      end(data) {
        if (data !== undefined) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
        const body = Buffer.concat(chunks);
        resolve({ status, headers: resHeaders, body, json: () => JSON.parse(body.toString('utf8')) });
      },
      once() {},
      destroy() {
        resolve({ status, headers: resHeaders, body: Buffer.concat(chunks), destroyed: true });
      },
    };
    Promise.resolve(route(req, res)).catch(err => resolve({ status: 0, error: err }));
  });
}

test('F5-668 indexToc preserves { set } coverage contract, guards invalid targets, and bounds NUL archive tables', () => {
  const toc = buildToc({
    archives: ['patch_00.tre', 'akilleez_hd_01.tre'],
    entries: [
      { name: 'appearance/coverage_ok.msh', archiveIndex: 0, offset: 4, length: 12, packed: 12 },
      { name: 'appearance/blocked_hd.msh', archiveIndex: 1, offset: 0, length: 12, packed: 12 },
    ],
    archiveTrailingNul: false,
  });

  // native-coverage.js passes { set: member } without .has or .size.
  const captured = [];
  assert.equal(indexToc(toc, { set: (k, v) => captured.push([k, v]) }, 0, true), true);
  assert.deepEqual(captured, [
    ['appearance/coverage_ok.msh', { sku: 0, archive: 'patch_00.tre', method: 0, offset: 4, length: 12, packed: 12 }],
  ]);

  // Invalid entries targets return cleanly without throwing TypeError.
  for (const badTarget of [null, undefined, {}, { has: () => false }]) {
    assert.equal(indexToc(toc, badTarget, 0, true), undefined);
  }

  // Non-zero byteOffset Uint8Array view still works.
  const backing = Buffer.alloc(toc.length + 11, 0x55);
  toc.copy(backing, 5);
  const view = new Uint8Array(backing.buffer, backing.byteOffset + 5, toc.length);
  const map = new Map();
  assert.equal(indexToc(view, map, 2, true), true);
  assert.deepEqual([...map.keys()], ['appearance/coverage_ok.msh']);

  // 2 MiB NUL-filled archive table must cap parsing at 65536 slots (bounded time & heap).
  const tableLen = 2 * 1024 * 1024;
  const hdr = Buffer.alloc(36);
  hdr.write(' COT1000', 0, 8, 'latin1');
  hdr.writeUInt32LE(0, 8);
  hdr.writeUInt32LE(0, 12);
  hdr.writeUInt32LE(tableLen, 32);
  const nulToc = Buffer.concat([hdr, Buffer.alloc(tableLen)]);
  const t0 = performance.now();
  assert.equal(indexToc(nulToc, new Map(), 0, true), false);
  assert.ok(performance.now() - t0 < 250, 'bounded NUL archive table scan took too long');
});

test('F5-668 native-app hardens parsePins, loadLoosePins duplicate keys, readConfinedFile ceilings, and buildCatalog bounds', async t => {
  const root = makeTempDir(t, 'f5-668-native-');
  const appDir = join(root, 'app');
  const gameDir = join(root, 'game');
  const extDir = join(root, 'ext');
  mkdirSync(appDir);
  mkdirSync(gameDir);
  mkdirSync(extDir);

  // parsePins preserves JSON.parse SyntaxError and last-key-wins full-validation contract.
  assert.throws(() => parsePins(undefined), SyntaxError);
  assert.throws(() => parsePins('{bad'), SyntaxError);
  const sha = 'a'.repeat(64);
  assert.equal(
    parsePins(`[{"name":"../evil.tre","name":"safe.tre","role":"stock","priority":0,"bytes":999999999999,"bytes":36,"head":36,"sha256":"${sha}"}]`)[0].name,
    'safe.tre',
  );
  assert.throws(
    () => parsePins(`[{"name":"safe.tre","name":"../evil.tre","role":"stock","priority":0,"bytes":36,"head":36,"sha256":"${sha}"}]`),
    /invalid archive pin/,
  );

  // readConfinedFile rejects invalid relPath, symlinks, traversal, and oversized files (> MAX_HEAD).
  for (const badRel of ['', null, undefined, 'a\0b', '../ext/secret.txt', '/etc/passwd']) {
    await assert.rejects(() => readConfinedFile(appDir, badRel));
  }
  const secretFile = join(extDir, 'secret.txt');
  writeFileSync(secretFile, 'nope');
  symlinkSync(secretFile, join(appDir, 'link.txt'));
  await assert.rejects(() => readConfinedFile(appDir, 'link.txt'));

  const hugeFile = join(appDir, 'huge.bin');
  writeFileSync(hugeFile, '');
  truncateSync(hugeFile, MAX_HEAD + 1);
  await assert.rejects(() => readConfinedFile(appDir, 'huge.bin'), /size limit/);

  // Direct buildCatalog rejects out-of-range head and bytes before allocating.
  const tre = Buffer.alloc(64, 0x33);
  tre.write('EERT5000', 0, 'latin1');
  writeFileSync(join(gameDir, 'sku0_client.tre'), tre);
  for (const bad of [
    { bytes: 64, head: 0 },
    { bytes: 64, head: -1 },
    { bytes: 64, head: 65 },
    { bytes: 64, head: MAX_HEAD + 1 },
    { bytes: 64, head: Number.NaN },
    { bytes: 35, head: 1 },
    { bytes: INT_MAX + 1, head: 36 },
  ]) {
    assert.throws(
      () => buildCatalog(gameDir, 'historical', [{
        name: 'sku0_client.tre',
        role: 'stock',
        priority: 0,
        bytes: bad.bytes,
        head: bad.head,
        sha256: sha256(tre.subarray(0, 36)),
      }]),
      /unavailable or changed/,
    );
  }

  // loadLoosePins rejects duplicate JSON keys in loose.json.
  writeFileSync(join(appDir, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  writeFileSync(join(appDir, 'indices.json'), JSON.stringify([{
    name: 'sku0_client.tre',
    role: 'stock',
    priority: 0,
    bytes: tre.length,
    head: 36,
    sha256: sha256(tre.subarray(0, 36)),
  }]));
  mkdirSync(join(gameDir, 'ui'));
  const uiData = Buffer.alloc(64, 0x11);
  writeFileSync(join(gameDir, 'ui/a.ui'), uiData);
  writeFileSync(
    join(appDir, 'loose.json'),
    `[{"name":"ui/a.ui","name":"ui/a.ui","bytes":64,"sha256":"${sha256(uiData)}"}]`,
  );
  const route = createNativeApp({
    appDir,
    game: { status: async () => ({ ready: true, folder: gameDir, edition: 'hd' }) },
  });
  const res = await invokeRoute(route, {
    url: '/native/archive/manifest',
    headers: { 'x-swg-archive': 'range-v1' },
  });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json(), { error: 'archives' });
});

test('F5-668 native-artwork parseUniqueJson, artworkReader coalescing, and native-release-artwork bounds', async t => {
  const root = makeTempDir(t, 'f5-668-art-');

  // Duplicate keys including escaped, __proto__, constructor, and nested array object.
  for (const dup of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"__proto__":1,"__proto__":2}',
    '{"constructor":1,"constructor":2}',
    '{"a":[1,{"x":1,"x":2}]}',
  ]) {
    assert.throws(() => parseUniqueJson(dup), /Invalid native artwork update/);
  }
  assert.throws(() => parseArtwork('{"version":1,"files":[{"name":"texture/a.dds","bytes":132,"sha256":"' + 'a'.repeat(64) + '","bytes":132}]}'));

  // artworkReader coalesces concurrent calls and leaves base.lookup untouched on corrupt blob.
  const artDir = join(root, '.swg-artwork');
  const blobDir = join(artDir, 'blobs');
  mkdirSync(blobDir, { recursive: true });
  const badBlob = Buffer.alloc(132, 0x99);
  const goodHash = sha256(Buffer.alloc(132, 0x22));
  writeFileSync(join(blobDir, goodHash), badBlob);
  writeFileSync(join(artDir, 'active.json'), JSON.stringify({
    version: 1,
    files: [{ name: 'texture/t.dds', bytes: 132, sha256: goodHash }],
  }));
  const base = { edition: 'hd', manifest: Buffer.from('{"version":1,"files":[]}'), lookup: new Map() };
  let feedCalls = 0;
  const reader = artworkReader(root, base, {
    identity: s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':'),
    readAt: async ({ path }, off, len) => readFileSync(path).subarray(off, off + len),
    validateLoose: () => {},
    feed: async () => {
      feedCalls++;
      await new Promise(r => setTimeout(r, 20));
      return { directory: root, status: 'current' };
    },
  });
  const [r1, r2] = await Promise.all([reader(), reader()]);
  assert.equal(feedCalls, 1);
  assert.equal(r1.status, 'offline');
  assert.equal(r2.status, 'offline');
  assert.equal(base.lookup.size, 0);

  // parseReleaseIndex rejects unsorted/duplicate/overflowing entries.
  const pack = release.core[0];
  assert.throws(() => parseReleaseIndex({
    version: 2,
    tag: release.tag,
    files: [{
      name: 'texture/a.dds',
      bytes: 132,
      sha256: 'a'.repeat(64),
      archive: pack.name,
      offset: pack.bytes - 10,
      packed: 20,
      method: 2,
    }],
  }));

  // readBody rejects truncated body and aborts cleanly via async-iterable body too.
  const truncated = new Response(new ReadableStream({
    start(ctrl) { ctrl.enqueue(new Uint8Array(5)); ctrl.close(); },
  }), { headers: { 'content-length': '10' } });
  await assert.rejects(() => readBody(truncated, 10));

  const ac = new AbortController();
  const asyncBody = {
    async *[Symbol.asyncIterator]() {
      yield new Uint8Array(2);
      await new Promise(r => setTimeout(r, 50));
      yield new Uint8Array(2);
    },
    cancel: async () => {},
  };
  const p = readBody({ headers: new Headers({ 'content-length': '4' }), redirected: false, body: asyncBody }, 4, ac.signal);
  setTimeout(() => ac.abort(new Error('stop')), 10);
  await assert.rejects(() => p, /stop/);

  // readReleaseMember rejects trailing zlib garbage after valid compressed payload.
  const plain = Buffer.alloc(132, 0x41);
  const z = deflateSync(plain);
  const padded = Buffer.concat([z, Buffer.from('junk')]);
  await assert.rejects(
    () => readReleaseMember(
      async () => new Response(padded, {
        status: 206,
        headers: {
          'content-range': `bytes 36-${36 + padded.length - 1}/1000`,
          'content-length': String(padded.length),
        },
      }),
      {
        url: 'https://github.com/Akilleez-QA/swg-web-client/releases/download/v0/a.tre',
        total: 1000,
        offset: 36,
        packed: padded.length,
        method: 2,
        bytes: plain.length,
        sha256: sha256(plain),
      },
    ),
    /Invalid artwork release index or member/,
  );
});

test('F5-668 native-environment enforces Buffer check, size ceiling, same-string locality, and linear worst-case time', () => {
  assert.equal(environmentPreset('not a buffer'), null);
  assert.equal(environmentPreset(new Uint8Array(16)), null);
  assert.equal(environmentPreset(Buffer.alloc(ENVIRONMENT_TAIL + 1)), null);

  // Adversarial 4 MiB buffer with repeated prefix markers stays fast and returns null.
  const adv = Buffer.from('vec2 tileOffset(\0'.repeat(200_000));
  assert.ok(adv.length <= ENVIRONMENT_TAIL);
  const t0 = performance.now();
  assert.deepEqual(environmentProfiles(adv), { terrain: null, materials: null });
  assert.ok(performance.now() - t0 < 500, 'environmentProfiles exceeded linear time budget');
});

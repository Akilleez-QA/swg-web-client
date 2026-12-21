import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';

import {
  crcNames,
  floorTriangles,
  indexToc,
  meshParts,
  portalCells,
} from '../lib/assets.js';
import { DataTable } from '../lib/datatable.js';
import { loadHorizon, surveyBank } from '../lib/horizon.js';
import { chunks } from '../lib/iff.js';
import { radialCapture } from '../lib/radial.js';
import { readSnapshot, Statics } from '../lib/snapshot.js';
import { decodeTable, Strings } from '../lib/strings.js';

const cat = (...parts) =>
  Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p)));
const u32le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i32le = n => { const b = Buffer.alloc(4); b.writeInt32LE(n | 0); return b; };
const f32le = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const u32be = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const chunk = (tag, ...parts) => { const d = cat(...parts); return cat(tag, u32be(d.length), d); };
const form = (tag, ...parts) => chunk('FORM', tag, ...parts);

function offsetView(buf, pad = 7) {
  const backing = new Uint8Array(pad + buf.length + 5);
  backing.fill(0xee);
  backing.set(buf, pad);
  return backing.subarray(pad, pad + buf.length);
}

// ---------------------------------------------------------------------------
// 1. lib/iff.js: buffer type & bounds guards
// ---------------------------------------------------------------------------
test('F5-469 iff.chunks rejects non-Uint8Array and out-of-range bounds cleanly', () => {
  for (const bad of [null, undefined, 'FORM', 123, {}]) {
    assert.throws(
      () => chunks(bad, () => {}),
      err => !(err instanceof TypeError) && !(err instanceof RangeError) && /Invalid IFF buffer/.test(err.message),
    );
  }
  const small = chunk('TEST', 'abcd');
  for (const [offset, end] of [[-4, small.length], [0, small.length + 10], [NaN, small.length], [0, Infinity]]) {
    assert.throws(
      () => chunks(small, () => {}, [], offset, end),
      err => !(err instanceof RangeError) && /Invalid IFF bounds/.test(err.message),
    );
  }
  const seen = [];
  chunks(offsetView(small, 5), (tag, data) => seen.push([tag, data.toString('latin1')]));
  assert.deepEqual(seen, [['TEST', 'abcd']]);
});

// ---------------------------------------------------------------------------
// 2. lib/snapshot.js: malformed root/OTNL shapes, non-finite floats, Statics DoS
// ---------------------------------------------------------------------------
test('F5-469 readSnapshot rejects non-Uint8Array, chunk WSNP, FORM OTNL, and non-finite nodes', () => {
  for (const bad of [null, undefined, 'WSNP', 42]) {
    assert.throws(
      () => readSnapshot(bad),
      err => !(err instanceof TypeError) && /world snapshot/i.test(err.message),
    );
  }
  assert.throws(
    () => readSnapshot(chunk('WSNP', '0001')),
    err => !(err instanceof TypeError) && /Unsupported world snapshot/.test(err.message),
  );
  assert.throws(
    () => readSnapshot(form('WSNP', form('0001', form('OTNL', chunk('DATA', i32le(0)))))),
    err => !(err instanceof TypeError) && /Truncated world snapshot/.test(err.message),
  );

  const mkNode = (id, nameIdx, quat, pos, radius) => cat(
    i32le(id), i32le(0), i32le(nameIdx), i32le(0),
    ...quat.map(f32le), ...pos.map(f32le), f32le(radius), u32le(0),
  );
  const otnl = cat(i32le(1), 'object/valid.iff\0');
  const ws = form('WSNP', form('0001',
    form('NODS',
      form('NODE', form('0000', chunk('DATA', mkNode(1, 0, [NaN, 0, 0, 1], [0, 0, 0], 1)))),
      form('NODE', form('0000', chunk('DATA', mkNode(2, 0, [1, 0, 0, 0], [Infinity, 0, 0], 1)))),
      form('NODE', form('0000', chunk('DATA', mkNode(3, 0, [1, 0, 0, 0], [0, 0, 0], NaN)))),
      form('NODE', form('0000', chunk('DATA', mkNode(4, 0, [1, 0, 0, 0], [0, 0, 0], Infinity)))),
      form('NODE', form('0000', chunk('DATA', mkNode(5, -1, [1, 0, 0, 0], [1, 2, 3], 4)))),
      form('NODE', form('0000', chunk('DATA', mkNode(6, 0, [1, 0, 0, 0], [1, 2, 3], 4)))),
    ),
    chunk('OTNL', otnl),
  ));
  const nodes = readSnapshot(offsetView(ws, 9));
  assert.deepEqual(nodes.map(n => n.id), [6]);
});

test('F5-469 Statics avoids O(range^2) DoS, infinite loops, and Infinity radius bypass', () => {
  const s = new Statics([
    { id: 1, parent: 0, position: [0, 0, 0], radius: 2 },
    { id: 2, parent: 0, position: [10, 0, 10], radius: Infinity },
    { id: 3, parent: 0, position: [20, 0, 20], radius: NaN },
    { id: 4, parent: 0, position: null, radius: 1 },
  ]);
  assert.equal(s.count, 3);
  assert.deepEqual(s.near(0, 0, 5).map(n => n.id), [1]);

  const t0 = performance.now();
  assert.equal(s.near(0, 0, 1e6).length, 3);
  assert.equal(s.near(0, 0, 1e308).length, 3);
  assert.equal(s.near(1e20, 0, 1).length, 0);
  assert.ok(performance.now() - t0 < 200, 'Statics.near must not hang or blow up on extreme finite ranges');

  const tiny = new Statics([{ id: 1, parent: 0, position: [1, 0, 1], radius: 1 }], 1e-308);
  assert.equal(tiny.count, 0);
});

// ---------------------------------------------------------------------------
// 3. lib/strings.js: prototype keys, non-string inputs, #bytes NaN poisoning
// ---------------------------------------------------------------------------
test('F5-469 Strings handles prototype keys, non-string values, and NaN file lengths', () => {
  const strings = new Strings({ file: () => undefined });
  for (const proto of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']) {
    assert.equal(strings.radial(proto), 'Action ' + proto);
  }
  assert.equal(({}).polluted, undefined);
  assert.equal(strings.radial(1, 123), 'Combat Target');
  assert.equal(strings.text(123), '');
  assert.equal(strings.text({}), '');
  assert.deepEqual(strings.attributes(null), []);
  assert.deepEqual(strings.attributes([[123, 'x'], null, ['ok', 'val']]), [['Ok', 'val']]);
  assert.equal(strings.describe(null).name, 'Unknown object');
  assert.equal(strings.describe({ template: 123, customName: 456 }).name, 'Unknown object');

  // Non-Uint8Array fake file with NaN length must not poison #bytes eviction counter
  let reads = 0;
  const poison = new Strings({
    file: () => {
      reads++;
      return { length: NaN };
    },
  });
  for (let i = 0; i < 60; i++) assert.equal(poison.lookup({ table: 't' + i, key: 'k' }), '');
  assert.equal(reads, 60);

  // Valid STF via non-zero byteOffset Uint8Array
  const k = Buffer.from('greet', 'utf8');
  const v = Buffer.from('hello', 'utf16le');
  const stf = cat(
    u32le(0xabcd), Buffer.of(1), u32le(0), u32le(1),
    u32le(1), u32le(0), u32le(v.length / 2), v,
    u32le(1), u32le(k.length), k,
  );
  assert.equal(decodeTable(offsetView(stf, 3)).get('greet'), 'hello');
});

// ---------------------------------------------------------------------------
// 4. lib/datatable.js: non-Uint8Array & row bounds / prototype-key guard
// ---------------------------------------------------------------------------
test('F5-469 DataTable rejects non-Uint8Array input and out-of-range/prototype row indices', () => {
  for (const bad of [null, undefined, 'DTII', 99]) {
    assert.throws(
      () => new DataTable(bad),
      err => !(err instanceof TypeError) && /Not a datatable/.test(err.message),
    );
  }
  const dtii = form('DTII', form('0001',
    chunk('COLS', cat(i32le(1), '__proto__\0')),
    chunk('TYPE', Buffer.from('i\0')),
    chunk('ROWS', cat(i32le(1), i32le(77))),
  ));
  const table = new DataTable(offsetView(dtii, 5));
  assert.equal(table.value('__proto__', 0), 77);
  assert.equal(({}).polluted, undefined);
  for (const badRow of [-1, 1, 999, NaN, Infinity, 0.5, 'constructor', '__proto__']) {
    assert.throws(
      () => table.value('__proto__', badRow),
      err => !(err instanceof TypeError) && /row out of range/i.test(err.message),
    );
  }
});

// ---------------------------------------------------------------------------
// 5. lib/assets.js: Uint8Array TOC, bounds, FORM traps, ReDoS, .FLR case, vertex cap
// ---------------------------------------------------------------------------
test('F5-469 assets helpers harden indexToc, crcNames, floorTriangles, portalCells, and meshParts', () => {
  // indexToc accepts non-zero byteOffset Uint8Array
  const archive = 'demo.tre\0';
  const entryName = 'texture/test.dds\0';
  const toc = cat(
    ' COT1000', u32le(0), u32le(1), Buffer.alloc(16), u32le(archive.length), archive,
    Buffer.of(0, 0, 0, 0), u32le(0), u32le(0), u32le(0), u32le(12), u32le(12),
    entryName,
  );
  const entries = new Map();
  assert.equal(indexToc(offsetView(toc, 5), entries, 0), true);
  assert.equal(entries.size, 1);

  // indexToc rejects huge start offset without splitting whole buffer
  const bigBad = Buffer.alloc(256 * 1024);
  bigBad.write(' COT1000', 0, 'latin1');
  bigBad.writeUInt32LE(0, 8);
  bigBad.writeUInt32LE(0, 12);
  bigBad.writeUInt32LE(0xffffffff, 32);
  const t0 = performance.now();
  assert.equal(indexToc(bigBad, new Map(), 0), undefined);
  assert.ok(performance.now() - t0 < 200);

  // crcNames ignores out-of-bounds STRT offsets
  const cstb = form('CSTB', chunk('CRCT', u32le(1), u32le(2)), chunk('STRT', u32le(0), u32le(0xffffffff)), chunk('STNG', 'ok\0'));
  assert.deepEqual([...crcNames(offsetView(cstb, 4)).entries()], [[1, 'ok']]);

  // floorTriangles ignores FORM VERT / FORM TRIS
  const fakeFloor = form('FLOR', form('VERT', chunk('DATA', Buffer.alloc(36))), form('TRIS', chunk('DATA', Buffer.alloc(16))));
  assert.deepEqual(floorTriangles(fakeFloor), []);

  // portalCells: ignores FORM DATA, handles uppercase .FLR, avoids O(N^2) ReDoS
  const formDataPob = form('PRTO', form('CELL', form('0000', form('DATA', chunk('XXXX', Buffer.alloc(16))))));
  assert.deepEqual(portalCells(formDataPob), [{ index: 0, links: [] }]);

  const upperFlrPob = form('PRTO', form('CELL', form('0000',
    chunk('DATA', cat(Buffer.alloc(5), 'room\0appearance/foo.FLR\0appearance/bar.MSH\0')),
  )));
  const cells = portalCells(upperFlrPob);
  assert.equal(cells[0].floor, 'appearance/foo.FLR');
  assert.equal(cells[0].mesh, 'appearance/bar.MSH');

  const redosPob = form('PRTO', form('CELL', form('0000',
    chunk('DATA', cat(Buffer.alloc(5), 'room\0', 'appearance/'.repeat(20000), 'x\0')),
  )));
  const t1 = performance.now();
  assert.equal(portalCells(redosPob).length, 1);
  assert.ok(performance.now() - t1 < 200, 'portalCells regex must stay linear on repeated appearance/ prefixes');

  // meshParts rejects non-function texture callback and count > 65536 allocation bomb
  const count = 70000;
  const vtx = Buffer.alloc(count * 12);
  const indx = cat(u32le(3), Buffer.from([0, 0, 1, 0, 2, 0]));
  const bigMsh = form('MESH', form('0005', form('SPS ', form('0001',
    chunk('NAME', 'shader/a.sht\0'),
    form('VTXA', form('0003', chunk('INFO', cat(u32le(1), u32le(count))), chunk('DATA', vtx))),
    chunk('INDX', indx),
  ))));
  assert.deepEqual(meshParts(bigMsh, null), []);
  assert.deepEqual(meshParts(bigMsh, () => null), []);
});

// ---------------------------------------------------------------------------
// 6. lib/radial.js: non-array origin & plain Uint8Array view support
// ---------------------------------------------------------------------------
test('F5-469 radialCapture rejects non-array origin cleanly and accepts non-zero byteOffset Uint8Array', () => {
  for (const badOrigin of [123, '6328,75,6422', {}, [6328, 75]]) {
    assert.throws(
      () => radialCapture(Buffer.alloc(192), '', {
        terrain: { size: 193, step: 2, origin: badOrigin, water: 0, samples: Array(37249).fill(1) },
      }),
      err => !(err instanceof TypeError) && /Invalid stock Rori radial terrain/.test(err.message),
    );
  }

  const survey = { terrain: { size: 193, step: 2, origin: [6328, 75, 6422], water: 0, samples: Array(37249).fill(1) } };
  const log = 'ofen-radial-v1 status=complete frame=402 count=3 near=1 far=2\n';
  const b = Buffer.alloc(192 + 268 * 3);
  const u = (i, v) => b.writeUInt32LE(v, i);
  const floats = (i, values) => values.forEach((v, j) => b.writeFloatLE(v, i + j * 4));
  const eye = [6325.6577, 76.834, 6422.0205].map(Math.fround);
  [0x3434524f, 1, 402, 3, 100, 0xffffffff, 0, 0].forEach((v, j) => u(4 * j, v));
  floats(32, [...eye, 0.9907255, -0.0225498, -0.1339941, 1.30899694, 0]);
  u(64, 3215); u(68, 1); u(128, 812); u(132, 2);
  floats(80, [0, 32, 1, 0, 6328, 0, 6422, 0, 30, 1, 0, 75]);
  floats(144, [100, 512, 32, 15, 6328, 0, 6422, 100, 512, 32, 15, 75]);
  for (const [i, x, y, z] of [[0, 6328, 74.8, 6423], [1, 6439.9140625, 80.16203308105469, 6438.29931640625], [2, 6649, 80, 6400]]) {
    const at = 192 + i * 268;
    let s = (Math.imul(x * 8, 0x9e3779b1) + Math.imul(z * 8, 0x85ebca77) + 0x68bc21eb) >>> 0;
    s = Math.imul(s ^ (s >>> 16), 0x7feb352d);
    u(at, i ? 1 : 0); u(at + 4, (s ^ (s >>> 15)) >>> 0);
    u(at + 8, i ? 258 + (i === 1 ? 1 : 0) : 17);
    const d = Math.hypot(x - eye[0], Math.fround(y) - eye[1], z - eye[2]);
    const t = i ? Math.min(1, (d - 100) / 154.5, (512 - d) / 154.5) : 1;
    const a = t * t * (3 - 2 * t);
    floats(at + 20, [x, y, z, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 1, 1, i ? 48 : 2, i ? 40 : 1, 1, d, a, a, -1, 2, i ? 0 : 0.08, i ? 0 : 0.5, 0]);
    b.write(i ? 'shader/radl_decd_mkpod_spr.sht' : 'radl_rori_grass_yellow', at + 172);
  }
  const parsed = radialCapture(offsetView(b, 7), log, survey);
  assert.equal(parsed.frame, 402);
  assert.equal(parsed.sets.length, 2);
});

// ---------------------------------------------------------------------------
// 7. lib/horizon.js: high-bit ASCII log spoof & surveyBank null guards
// ---------------------------------------------------------------------------
test('F5-469 horizon rejects high-bit non-ASCII log bytes and guards surveyBank inputs', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'f5-469-hz-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const bin = Buffer.alloc(64 + 272);
  bin.writeUInt32LE(0x3434484f, 0);
  bin.writeUInt32LE(1, 4);
  bin.writeUInt32LE(10, 8);
  bin.writeUInt32LE(1, 12);
  bin.writeUInt32LE(1, 16);
  bin.writeUInt32LE(8, 20);
  bin.writeUInt32LE(2, 24);
  bin.writeUInt32LE(18, 28);
  [6325.6577, 76.834, 6422.0205, 0.9907255, -0.0225498, -0.1339941, 256, 1.30899694].forEach((v, i) =>
    bin.writeFloatLE(v, 32 + i * 4),
  );
  const log = Buffer.from(
    'ofen-horizon-v1 status=begin frame=10 sectors=1 processed=0 cells=0 indices=0 batches=0 max_ms=0.0000 far=256.0000\n' +
    'ofen-horizon-v1 status=complete frame=10 sectors=1 processed=1 cells=1 indices=18 batches=1 max_ms=0.1000 far=256.0000\n',
    'ascii',
  );
  log[0] |= 0x80;
  writeFileSync(join(dir, 'rori-horizon.bin'), bin);
  writeFileSync(join(dir, 'rori-horizon.log'), log);
  await assert.rejects(
    () => loadHorizon(dir, { layers: { edition: 'historical' }, terrain: { size: 193, step: 2 } }),
    /Invalid Rori horizon log/,
  );

  assert.equal(surveyBank(null, [], 3, '3'), undefined);
  assert.equal(surveyBank({ edition: 'hd', sourceFor: () => '' }, null, 3, '3'), undefined);
  assert.equal(surveyBank({ edition: 'hd', sourceFor: () => '' }, [null, undefined, 42], 3, '3'), undefined);
});

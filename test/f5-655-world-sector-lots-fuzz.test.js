import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { compileHorizon, loadHorizon } from '../lib/horizon.js';
import { chunks } from '../lib/iff.js';
import { Lots, footprintLots, footprintFor, readFootprint, rotationOf, templateParams } from '../lib/placement.js';
import { layeredFrame, sectorPath, sectorProps, sectorSubset } from '../lib/portal-surfaces.js';
import { compileRadial, loadRadial, radialCapture } from '../lib/radial.js';
import { compileBrush, exhibitBrushProfile } from '../lib/rori-brush.js';
import { loadEditionSurveys } from '../lib/rori-editions.js';
import { loadFixtures, readFixtureProof } from '../lib/rori-fixtures.js';
import { roriScene } from '../lib/rori.js';
import { StructurePlacement } from '../lib/structure-placement.js';
import { Terrain, waterLots } from '../lib/terrain/index.js';
import { compileLayers, loadLayers, selectLayers } from '../lib/terrain-layers.js';
import { treeMaterial, treeModel } from '../lib/tree-model.js';
import { outsideFloor } from '../lib/world-floor.js';

function withTempDir(t, prefix = 'f5-655-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFifo(path) {
  execFileSync('mkfifo', [path]);
}

function detachedUint8(size = 32) {
  const ab = new ArrayBuffer(size);
  const view = new Uint8Array(ab);
  ab.transfer(0);
  return view;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fdCount() {
  return existsSync('/proc/self/fd') ? readdirSync('/proc/self/fd').length : null;
}

function bakedMask() {
  const data = Buffer.alloc(16);
  const bits = Buffer.alloc(32);
  data.writeFloatLE(128, 0);
  data.writeFloatLE(8, 4);
  data.writeInt32LE(2, 8);
  data.writeInt32LE(16, 12);
  // Mark (cx=0, cz=0) => x=8, z=8 => byte 17, bit 0. Also mark (cx=-8, cz=-8) => byte 0, bit 0.
  bits[0] = 1;
  bits[1] = 1;
  bits[8 * 2 + 1] = 1;
  return { kids: [{ tag: 'DATA', data }, { tag: 'WMAP', data: bits }] };
}

function makeFootprint(lines, pivot = [0, 0], rect) {
  const block = (tag, bytes) => {
    const b = Buffer.alloc(8);
    b.write(tag);
    b.writeUInt32BE(bytes.length, 4);
    return Buffer.concat([b, bytes]);
  };
  const data = Buffer.alloc(24);
  [lines[0].length, lines.length, ...pivot].forEach((v, i) => data.writeInt32LE(v, i * 4));
  data.writeFloatLE(1, 16);
  data.writeFloatLE(8, 20);
  const content = [Buffer.from('0000'), block('INFO', data)];
  if (rect) {
    const r = Buffer.alloc(16);
    rect.forEach((v, i) => r.writeInt32LE(v, i * 4));
    content.push(block('DATA', r));
  }
  content.push(block('PRNT', Buffer.from(lines.join('\0') + '\0')));
  return readFootprint(block('FORM', Buffer.concat([Buffer.from('FOOT'), block('FORM', Buffer.concat(content))])));
}

test('lib/iff, lib/placement, lib/portal-surfaces, lib/tree-model reject detached Uint8Array cleanly', () => {
  const detached = detachedUint8(64);
  assert.throws(() => chunks(detached, () => {}), /Invalid IFF buffer/);
  assert.throws(() => readFootprint(detached), /Invalid structure footprint/);
  assert.deepEqual(templateParams(() => detached, 'object/building/test.iff'), {});
  assert.equal(footprintFor(() => detached, 'object/building/test.iff'), undefined);
  assert.equal(layeredFrame(detached, 1, 0x355505), undefined);
  assert.equal(sectorSubset('appearance/eqp_comp_drink.apt', detached, () => detached, () => 'k', 'shader/x.sht', detached, 1, 0x1105), undefined);
  assert.equal(treeModel({ file: () => detached, register: () => 'k' }, 'decd_mkpodtree'), undefined);
  assert.equal(treeMaterial(detached, 'texture/x.dds'), undefined);
});

test('lib/placement guards short fp.cells, non-number lot(), noBuild r*r overflow, and infinite rise', () => {
  const fp = makeFootprint(['FF', 'FH']);
  const shortFp = { ...fp, cells: new Uint8Array(1) };
  assert.deepEqual(footprintLots(shortFp, 0, 0, 0), []);
  const lots = new Lots(8, 64);
  // Adding shortFp must not poison #taken with NaN.
  lots.add(shortFp, [0, 0, 0], 0);
  assert.equal(lots.typeAt(0, 0), 0);

  // Non-number inputs to lot() must return NaN rather than coercing null/'' to 0.
  for (const bad of [null, undefined, '0', {}, [], NaN]) {
    assert.ok(Number.isNaN(lots.lot(bad)));
  }
  for (const inf of [Infinity, -Infinity]) {
    assert.equal(Number.isFinite(lots.lot(inf)), false);
  }

  // Huge finite noBuild radius must not overflow r*r to Infinity and block the whole map.
  const nb = new Lots(8, 1024);
  nb.noBuild([0, 0, 0], 1e200);
  assert.equal(nb.typeAt(0, 0), 3); // inside radius
  // Just check hypot is finite and no NaN/crash across huge coordinates.
  const nb2 = new Lots(8, 1e20);
  nb2.noBuild([0, 0, 0], 10);
  assert.equal(nb2.typeAt(100, 100), 0);

  // Extreme finite terrain extents must not emit Infinity as rise.
  const single = makeFootprint(['F']);
  const hugeExtent = lots.evaluate(single, 0, 0, 0, { extent: () => [-1e308, 1e308] });
  assert.equal(hugeExtent.ok, false);
  assert.equal(hugeExtent.reason, 'slope');
  assert.equal(hugeExtent.rise, undefined);

  // Invalid quaternion / traversal paths fail closed.
  assert.equal(rotationOf(null), 0);
  assert.equal(rotationOf([NaN, 0, 0, Infinity]), 0);
  assert.deepEqual(templateParams(() => Buffer.alloc(0), 'object/../secret.iff'), {});
  assert.equal(footprintFor(() => Buffer.alloc(0), 'object/../../secret.iff'), undefined);
});

test('lib/terrain/index guards non-integer waterLots coords, detached views, and NaN lotExtent mapWidth', () => {
  const water = waterLots(bakedMask());
  assert.equal(water(0, 0), true);
  // Fractional cz=0.5 with even stride=2 previously hit row 1 instead of returning false.
  assert.equal(water(-8, 0.5), false);
  assert.equal(water(-7.5, -8), false);
  assert.equal(water(NaN, 0), false);
  assert.equal(water(0, Infinity), false);

  assert.throws(() => waterLots({ kids: [{ tag: 'DATA', data: detachedUint8(16) }, { tag: 'WMAP', data: Buffer.alloc(32) }] }), /Missing baked/);

  // Missing mapWidth previously made half=NaN and bypassed cx/cz bounds checks in lotExtent.
  let calls = 0;
  const gen = {
    unsupported: [],
    generate() {
      calls++;
      return new Float32Array(64).fill(1);
    },
  };
  const noWidth = new Terrain({ chunkWidth: 8, tilesPerChunk: 2 }, gen);
  assert.equal(noWidth.lotExtent(0, 0), undefined);
  assert.equal(noWidth.lotExtent(999999, 999999), undefined);
  assert.equal(calls, 0);

  const nanWidth = new Terrain({ mapWidth: NaN, chunkWidth: 8, tilesPerChunk: 2 }, gen);
  assert.equal(nanWidth.lotExtent(0, 0), undefined);
  assert.equal(calls, 0);
});

test('lib/terrain-layers fails with domain errors on bad groups, invalid words, and malformed compileLayers inputs', async t => {
  const groups = new Map([
    [1, [{ shader: 'a', weight: 1 }]],
    [2, [{ shader: 'b', weight: 1 }]],
  ]);
  // Corner-only higher-priority family resolves cleanly to the 1-quarter mask without crashing.
  const words = Array(9).fill(0x000101);
  words[0] = 0x000202;
  assert.equal(selectLayers(words, groups, 0, true).length, 2);

  // Empty family group, bad groups argument, and non-integer words fail with domain errors.
  assert.throws(() => selectLayers(Array(9).fill(0x000101), null, 0, true), /Invalid Rori layer groups/);
  assert.throws(() => selectLayers(Array(9).fill(0x000101), new Map([[1, []]]), 0, true), /Invalid Rori layer unknown family/);
  assert.throws(() => selectLayers(Array(9).fill(NaN), groups, 0, true), /Invalid Rori layer neighborhood/);

  // compileLayers validates non-object layers, missing tiles Map, and invalid row spans.
  const trnChunk = (tag, data) => {
    const h = Buffer.alloc(8);
    h.write(tag);
    h.writeUInt32BE(data.length, 4);
    return Buffer.concat([h, data]);
  };
  const idBuf = Buffer.alloc(4); idBuf.writeInt32LE(1);
  const wBuf = Buffer.alloc(4); wBuf.writeFloatLE(1);
  const cntBuf = Buffer.alloc(4); cntBuf.writeInt32LE(1);
  const sfam = trnChunk('SFAM', Buffer.concat([idBuf, Buffer.from('t\0s\0'), Buffer.alloc(3), wBuf, wBuf, cntBuf, Buffer.from('sh\0'), wBuf]));
  const assets = { edition: 'historical', file: k => (k === 'terrain/rori.trn' ? sfam : undefined), sourceInfo: () => true, register: () => 'k' };
  assert.equal(compileLayers(assets, null), undefined);
  assert.equal(compileLayers(assets, 'bad'), undefined);
  assert.throws(() => compileLayers(assets, { tiles: null }), /Invalid Rori layer tiles/);
  assert.throws(
    () => compileLayers(assets, { tiles: new Map([['bad', { sx: 0, sz: 0, span: 3, family: Array(9).fill(0x000101), flags: 0 }]]) }),
    /Invalid Rori layer tile/,
  );

  // loadLayers handles non-string directory and null options cleanly.
  await assert.rejects(() => loadLayers(null, {}), /Invalid Rori layer directory/);
  const dir = withTempDir(t, 'f5-655-layers-');
  await assert.rejects(() => loadLayers(dir, {}, null), /Invalid Rori layer/);
});

test('lib/horizon and lib/radial reject FIFO TOCTOU without blocking, detached buffers, and huge count allocations', async t => {
  const dir = withTempDir(t, 'f5-655-hr-');
  const hFifo = join(dir, 'rori-horizon.bin');
  const hLog = join(dir, 'rori-horizon.log');
  makeFifo(hFifo);
  writeFileSync(hLog, 'ofen-horizon-v1 status=complete\n');
  const rFifo = join(dir, 'rori-radial.bin');
  const rLog = join(dir, 'rori-radial.log');
  makeFifo(rFifo);
  writeFileSync(rLog, 'ofen-radial-v1 status=complete\n');

  const before = fdCount();
  await assert.rejects(() => loadHorizon(dir, { layers: {}, terrain: { size: 193, step: 2 } }), /Invalid Rori horizon/);
  await assert.rejects(() => loadRadial(dir, { size: 193, step: 2, water: 0, origin: [6328, 75, 6422], samples: Array(37249).fill(0) }), /Invalid stock Rori radial/);
  const after = fdCount();
  if (before !== null && after !== null) assert.equal(after <= before, true, `FD leak: ${before} -> ${after}`);

  // compileHorizon rejects huge count before Buffer.alloc, bad bytes, and non-object inputs.
  const assets = { edition: 'historical', file: () => undefined, sourceInfo: () => undefined, register: () => 'k' };
  assert.throws(() => compileHorizon(assets, { bytes: Buffer.alloc(64), count: 0xffffffff, layers: {} }), /Invalid Rori horizon layout/);
  assert.throws(() => compileHorizon(assets, { bytes: detachedUint8(64), count: 1, layers: {} }), /Invalid Rori horizon layout/);
  assert.throws(() => compileHorizon(assets, 'bad'), /Invalid Rori horizon layout/);
  assert.throws(() => compileHorizon(null, { bytes: Buffer.alloc(64 + 272), count: 1, layers: {} }), /Invalid Rori horizon layout/);

  // radialCapture rejects detached Uint8Array and null options cleanly.
  const survey = { size: 193, step: 2, water: 0, origin: [6328, 75, 6422], samples: Array(37249).fill(0) };
  assert.throws(() => radialCapture(detachedUint8(192), '', survey, null), /Invalid stock Rori radial/);

  // compileRadial rejects bad assets, non-object radial, and non-array layers/sets.
  assert.throws(() => compileRadial(null, { layers: [], sets: [] }), /Invalid stock Rori radial layout/);
  assert.throws(() => compileRadial(assets, { layers: null, sets: [] }), /Invalid stock Rori radial layout/);
  assert.throws(() => compileRadial(assets, { layers: [null], sets: [] }), /Invalid stock Rori radial layout/);
  assert.throws(() => compileRadial(assets, 'bad'), /Invalid stock Rori radial layout/);
});

test('lib/rori-fixtures rejects symlinked and FIFO manifests without blocking or leaking FDs', async t => {
  const root = withTempDir(t, 'f5-655-fix-');
  const outside = join(root, 'outside.sha');
  writeFileSync(outside, 'a'.repeat(64) + '  x\n');

  const symDir = join(root, 'sym');
  mkdirSync(join(symDir, 'study'), { recursive: true });
  symlinkSync(outside, join(symDir, 'study', 'record.sha'));

  const fifoDir = join(root, 'fifo');
  mkdirSync(join(fifoDir, 'study'), { recursive: true });
  makeFifo(join(fifoDir, 'study', 'record.sha'));

  const before = fdCount();
  await assert.rejects(() => readFixtureProof(symDir, 'historical'), err => err.code === 'ELOOP');
  await assert.rejects(() => readFixtureProof(fifoDir, 'historical'), /Invalid Rori fixture index/);
  const notes = [];
  const res = await loadFixtures({ historical: fifoDir, hd: symDir }, msg => notes.push(msg));
  assert.deepEqual(res, {});
  assert.equal(notes.length, 2);
  const after = fdCount();
  if (before !== null && after !== null) assert.equal(after <= before, true, `FD leak: ${before} -> ${after}`);
});

test('lib/rori-brush, lib/rori-editions, lib/rori, lib/structure-placement, lib/world-floor handle null/partial inputs safely', async () => {
  assert.throws(() => exhibitBrushProfile(null, 'frst_fltg_lillypad1'), /Invalid Rori brush preview/);
  assert.throws(() => compileBrush(null, {}), /Invalid Rori brush proof/);

  // Non-function report in loadEditionSurveys must not throw TypeError.
  const empty = await loadEditionSurveys({ historical: '' }, null);
  assert.equal(empty, undefined);

  // roriScene rejects malformed/prototype-keyed capture cleanly with LoginError('noScene').
  const fakeAssets = { edition: 'hd', sourceInfo: () => undefined, register: () => 'k', file: () => undefined };
  assert.throws(
    () => roriScene(fakeAssets, { edition: 'hd', terrain: {}, placements: [{ kind: '__proto__' }], layers: {}, radial: { layers: [], sets: [] } }),
    err => err.code === 'noScene',
  );

  // outsideFloor tolerates partial exclusions objects missing excluded or blocked.
  const terrain = { info: { mapWidth: 100 }, height: () => 5 };
  const floor1 = outsideFloor(terrain, 'rori', { excluded: () => false });
  assert.equal(floor1.triangles.sample(0, 5, 0, 1), 5);
  const floor2 = outsideFloor(terrain, 'rori', { blocked: () => true });
  assert.equal(floor2.triangles.sample(0, 5, 0, 1), undefined);

  // StructurePlacement treats non-function lotExtent/waterLot as unavailable terrain.
  const sp = new StructurePlacement(
    { deed: '1', template: 'object/building/test.iff' },
    {
      read: path => {
        if (path === 'object/building/test.iff') {
          const val = Buffer.from('structureFootprintFileName\0\x01footprint/test.sfp\0');
          const x = Buffer.alloc(8 + val.length);
          x.write('XXXX');
          x.writeUInt32BE(val.length, 4);
          val.copy(x, 8);
          return x;
        }
        if (path === 'footprint/test.sfp') {
          const block = (tag, bytes) => {
            const b = Buffer.alloc(8);
            b.write(tag);
            b.writeUInt32BE(bytes.length, 4);
            return Buffer.concat([b, bytes]);
          };
          const data = Buffer.alloc(24);
          [1, 1, 0, 0].forEach((v, i) => data.writeInt32LE(v, i * 4));
          data.writeFloatLE(1, 16);
          data.writeFloatLE(8, 20);
          return block('FORM', Buffer.concat([
            Buffer.from('FOOT'),
            block('FORM', Buffer.concat([
              Buffer.from('0000'),
              block('INFO', data),
              block('PRNT', Buffer.from('F\0')),
            ])),
          ]));
        }
      },
      objects: new Map(),
      actor: '0',
      terrain: { info: { chunkWidth: 8, mapWidth: 64 }, lotExtent: true, waterLot: true },
    },
  );
  assert.equal(sp.check({ x: 0, z: 0, rotation: 0 }).reason, 'noTerrain');
});

test('deterministic Mulberry32 fuzz sweep stays free of TypeError/OOM/prototype pollution', () => {
  const rng = mulberry32(0x655f0055);
  const protoBefore = JSON.stringify(Object.getOwnPropertyNames(Object.prototype).sort());
  const lots = new Lots(8, 128);
  const fp = makeFootprint(['F.', '.H']);
  const water = waterLots(bakedMask());

  for (let i = 0; i < 200; i++) {
    const mode = Math.floor(rng() * 6);
    const num = () => {
      const r = rng();
      if (r < 0.1) return NaN;
      if (r < 0.2) return Infinity;
      if (r < 0.3) return -Infinity;
      if (r < 0.4) return (rng() - 0.5) * 1e200;
      return (rng() - 0.5) * 512;
    };
    if (mode === 0) {
      const x = num();
      const z = num();
      const rot = Math.floor(rng() * 6) - 1;
      const res = lots.evaluate(fp, x, z, rot, { extent: () => [num(), num()], water: () => rng() < 0.2 });
      assert.equal(typeof res.ok, 'boolean');
    } else if (mode === 1) {
      assert.equal(typeof water(num(), num()), 'boolean');
    } else if (mode === 2) {
      const len = Math.floor(rng() * 128);
      const buf = Buffer.alloc(len);
      for (let k = 0; k < len; k++) buf[k] = Math.floor(rng() * 256);
      try { chunks(buf, () => {}); } catch (e) { assert.ok(e instanceof Error && !(e instanceof TypeError)); }
    } else if (mode === 3) {
      assert.equal(sectorPath('sector:appearance/' + (rng() < 0.5 ? '__proto__' : '../x') + '.apt'), undefined);
      sectorProps({ index: 1, lights: [{}], environment: 'sky', props: [null, { template: '__proto__' }] }, () => undefined, () => 'k');
    } else if (mode === 4) {
      const words = Array.from({ length: 9 }, () => Math.floor(rng() * 0x1000000));
      const groups = new Map([[1, [{ shader: 'a', weight: 1 }]]]);
      try { selectLayers(words, groups, Math.floor(rng() * 256), rng() < 0.5); }
      catch (e) { assert.ok(e instanceof Error && !(e instanceof TypeError)); }
    } else {
      assert.equal(typeof rotationOf([num(), num(), num(), num()]), 'number');
    }
  }
  assert.equal(JSON.stringify(Object.getOwnPropertyNames(Object.prototype).sort()), protoBefore);
});

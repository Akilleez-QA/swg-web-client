import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { release } from '../lib/hd-release.js';
import { parseReleaseIndex } from '../lib/native-release-artwork.js';
import { addRockSheet, selectRockSource } from '../lib/rock-orm.js';
import { rockArchiveReader } from '../lib/rock-trees.js';
import {
  actorBC3, decodeDDS, decodeDDSCube, decodeDDSMipmaps, fixtureBC3, foliageBC3, roomBC1,
} from '../public/dds.js';
import { hdActorMaterial } from '../public/hd-actor.js';
import { pilotShadow } from '../public/hd-shadow.js';
import { applyBasis, isActorBC3, isFixtureBC3, isRoomORM, screenTracks, sourceSize, textureCache } from '../public/materials.js';
import { previewSubjects, priority, visualLoader } from '../public/visual-loader.js';
import { stageReleaseArtwork } from '../tools/stage-release-artwork.mjs';

const nativeArtworkCli = fileURLToPath(new URL('../tools/native-artwork.mjs', import.meta.url));
const rockStem = 'w4_rock_endr_mossyrock_lg_l0';
const sha256 = b => createHash('sha256').update(b).digest('hex');

function makeTempDir(t, prefix = 'f5-523-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFifo(path) {
  if (process.platform === 'win32') return false;
  try {
    execFileSync('mkfifo', [path], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function loadStockWater() {
  const publicDir = new URL('../public/', import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(publicDir) && specifier === './three.module.js') {
        return { url: import.meta.resolve('three'), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    return await import('../public/stock-water.js');
  } finally {
    hook.deregister();
  }
}

// ---------------------------------------------------------------------------
// 1. lib/rock-trees.js
// ---------------------------------------------------------------------------
test('lib/rock-trees: handles non-string paths, symlinks, FIFOs, bad UTF-8, oversized & prototype-key seals', t => {
  const dir = makeTempDir(t, 'f5-523-rock-');
  const root = join(dir, 'pack');
  mkdirSync(root);

  // Non-string / relative / missing paths fail cleanly without throwing.
  for (const [badRoot, badSeal] of [
    [null, null],
    [undefined, undefined],
    [123, {}],
    ['relative/root', join(dir, 'missing.json')],
    [root, 'relative/seal.json'],
    [root, join(dir, 'missing.json')],
  ]) {
    const read = rockArchiveReader(badRoot, badSeal, []);
    assert.equal(read(rockStem), undefined);
    assert.equal(read('__proto__'), undefined);
    assert.equal(read('constructor'), undefined);
  }

  // Symlinked seal is rejected.
  const target = join(dir, 'real-seal.json');
  writeFileSync(target, JSON.stringify({ version: 1, root, files: {} }));
  const sym = join(dir, 'sym-seal.json');
  symlinkSync(target, sym);
  assert.equal(rockArchiveReader(root, sym, [])(rockStem), undefined);

  // Malformed JSON, invalid UTF-8, non-object JSON, prototype keys, and oversized seals.
  for (const payload of [
    Buffer.from([0xff, 0xfe, 0xfd]),
    Buffer.from('{"version":1,"root":'),
    Buffer.from('null'),
    Buffer.from('[]'),
    Buffer.from('true'),
    Buffer.from(JSON.stringify({ version: 1, root, files: null })),
    Buffer.from(JSON.stringify({ version: 1, root, files: [] })),
    Buffer.from(JSON.stringify({
      version: 1,
      root,
      files: JSON.parse('{"__proto__":{"sha":"a","stamp":"1"},"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8,"i":9}'),
    })),
    Buffer.alloc(16385, 0x20),
  ]) {
    const seal = join(dir, 'bad-' + Math.random().toString(16).slice(2) + '.json');
    writeFileSync(seal, payload);
    const read = rockArchiveReader(root, seal, []);
    assert.equal(read(rockStem), undefined);
    assert.equal(read(rockStem), undefined);
  }

  // FIFO seal must NOT hang (O_NONBLOCK guard).
  const fifo = join(dir, 'seal.fifo');
  if (makeFifo(fifo)) {
    const start = Date.now();
    const res = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { rockArchiveReader } from ${JSON.stringify(new URL('../lib/rock-trees.js', import.meta.url).href)};` +
      `const r = rockArchiveReader(${JSON.stringify(root)}, ${JSON.stringify(fifo)}, []);` +
      `if (r(${JSON.stringify(rockStem)}) !== undefined) process.exit(2);`,
    ], { timeout: 3000, encoding: 'utf8' });
    assert.equal(res.status, 0, `FIFO seal should exit 0 without hanging: ${res.stderr} ${res.error}`);
    assert.ok(Date.now() - start < 2500);
  }
});

// ---------------------------------------------------------------------------
// 2. lib/rock-orm.js
// ---------------------------------------------------------------------------
test('lib/rock-orm: guards selectRockSource and addRockSheet against null, cycles, BigInt, symlinks & FIFOs', t => {
  const dir = makeTempDir(t, 'f5-523-orm-');

  // selectRockSource handles null/undefined/primitives safely.
  for (const badEnv of [null, undefined, 0, 'str', true]) {
    assert.equal(selectRockSource(badEnv), undefined);
  }
  assert.equal(selectRockSource({ SWG_HD_ROCK_ORM_ROOT: '' }), '');
  assert.equal(selectRockSource({ SWG_HD_ROCK_ORM_TRE_ROOT: dir }), undefined);
  assert.equal(selectRockSource({ SWG_HD_ROCK_ORM_TRE_SEAL: join(dir, 's') }), undefined);
  assert.equal(selectRockSource({
    SWG_HD_ROCK_ORM_ROOT: dir,
    SWG_HD_ROCK_ORM_TRE_ROOT: dir,
    SWG_HD_ROCK_ORM_TRE_SEAL: join(dir, 's'),
  }), undefined);

  const images = new Map();
  const src = 'tree:appearance/mesh/rock_endr_mossyrock_lg_l0.msh';
  const noop = () => { throw Error('should not read'); };

  // Non-array / null parts, circular ref, BigInt, missing sourceFor.
  const circular = { fixture: { family: 'a_simple_bump' } };
  circular.self = circular;
  const withBigInt = { fixture: { family: 'a_simple_bump' }, count: 1n };
  for (const badParts of [null, undefined, {}, 'abc', 42, [], [null], [circular], [withBigInt]]) {
    assert.doesNotThrow(() => addRockSheet(dir, src, badParts, noop, images));
  }
  assert.doesNotThrow(() =>
    addRockSheet(dir, src, [{ fixture: { family: 'a_simple_bump' } }], noop, images, 'custom:', null));
  assert.doesNotThrow(() =>
    addRockSheet(123, src, [{ fixture: { family: 'a_simple_bump' } }], noop, images));
  assert.equal(images.size, 0);

  // Symlinked / FIFO loose sheet check (via direct source helper & FIFO timeout).
  const ormDir = join(dir, 'texture', 'pbr', 'orm');
  mkdirSync(ormDir, { recursive: true });
  const ormFile = join(ormDir, rockStem + '_d_orm.dds');
  const realFile = join(dir, 'real.dds');
  writeFileSync(realFile, Buffer.alloc(16));
  symlinkSync(realFile, ormFile);
  assert.doesNotThrow(() =>
    addRockSheet(dir, src, [{ fixture: { family: 'a_simple_bump' } }], noop, images));

  // Verify source code uses O_NOFOLLOW | O_NONBLOCK for looseSheet and rock-trees opened().
  const ormSrc = readFileSync(new URL('../lib/rock-orm.js', import.meta.url), 'utf8');
  const treesSrc = readFileSync(new URL('../lib/rock-trees.js', import.meta.url), 'utf8');
  assert.match(ormSrc, /O_NOFOLLOW/);
  assert.match(ormSrc, /O_NONBLOCK/);
  assert.match(treesSrc, /O_NOFOLLOW/);
  assert.match(treesSrc, /O_NONBLOCK/);
});

// ---------------------------------------------------------------------------
// 3. lib/hd-release.js & lib/native-release-artwork.js snapshot isolation
// ---------------------------------------------------------------------------
test('lib/native-release-artwork: parseReleaseIndex snapshots shipped archive bounds against live release mutation', () => {
  const starter = release.starter[0];
  const origBytes = starter.bytes;
  try {
    starter.bytes = origBytes + 1024;
    assert.throws(() => parseReleaseIndex({
      version: 2,
      tag: release.starterTag,
      files: [{
        name: 'texture/test.dds',
        bytes: 136,
        sha256: '0'.repeat(64),
        archive: starter.name,
        offset: origBytes - 10,
        packed: 136,
        method: 0,
      }],
    }), /Invalid artwork release index or member/);
  } finally {
    starter.bytes = origBytes;
  }

  const seen = new Set();
  for (const row of [...release.starter, ...release.core, ...release.materials]) {
    assert.ok(!seen.has(row.name), `duplicate archive ${row.name}`);
    seen.add(row.name);
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes >= 36);
    assert.ok(Number.isSafeInteger(row.files) && row.files > 0);
  }
});

// ---------------------------------------------------------------------------
// 4. public/dds.js
// ---------------------------------------------------------------------------
test('public/dds: rejects non-buffers, truncated headers, bad pitches, mips & cubes cleanly', () => {
  for (const bad of [null, undefined, 0, 42, 'DDS ', {}, [], true]) {
    assert.throws(() => decodeDDS(bad), /Invalid DDS/);
    assert.throws(() => decodeDDSMipmaps(bad), /Invalid DDS/);
    assert.throws(() => decodeDDSCube(bad), /Invalid DDS/);
  }
  for (const len of [0, 4, 84, 127]) {
    assert.throws(() => decodeDDS(new Uint8Array(len)), /Invalid DDS/);
  }

  function makeDds(width, height, { fourcc = 'DXT1', flags = 4, mips = 1, caps2 = 0, bodyLen = 8 } = {}) {
    const b = new Uint8Array(128 + bodyLen);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, 0x20534444, true);
    dv.setUint32(4, 124, true);
    dv.setUint32(12, height, true);
    dv.setUint32(16, width, true);
    dv.setUint32(28, mips, true);
    dv.setUint32(76, 32, true);
    dv.setUint32(80, flags, true);
    for (let i = 0; i < 4; i++) b[84 + i] = fourcc.charCodeAt(i);
    dv.setUint32(112, caps2, true);
    return b;
  }

  // Bad dimensions & cubemap rejection.
  assert.throws(() => decodeDDS(makeDds(0, 4)), /Invalid texture size/);
  assert.throws(() => decodeDDS(makeDds(4097, 4)), /Invalid texture size/);
  assert.throws(() => decodeDDS(makeDds(4, 4, { caps2: 0xfe00 })), /Expected a 2D texture/);
  assert.throws(() => decodeDDSCube(makeDds(4, 4, { caps2: 0 })), /Invalid DDS cubemap/);
  assert.throws(() => decodeDDSCube(makeDds(6, 6, { caps2: 0xfe00, mips: 3 })), /Invalid DDS cubemap/);
  assert.throws(() => decodeDDSCube(makeDds(1024, 1024, { caps2: 0xfe00, mips: 11 })), /Invalid DDS cubemap/);

  // Bad starting mip & invalid mip count.
  const validDxt1 = makeDds(4, 4, { fourcc: 'DXT1', mips: 1, bodyLen: 8 });
  for (const badMip of [-1, 1, NaN, 0.5, Infinity]) {
    assert.throws(() => decodeDDSMipmaps(validDxt1, badMip), /Invalid starting mip/);
  }
  assert.throws(() => decodeDDSMipmaps(makeDds(4, 4, { mips: 10 })), /Invalid mip count/);

  // Sliced TypedArray (non-zero byteOffset) decodes cleanly.
  const padded = new Uint8Array(validDxt1.length + 17);
  padded.set(validDxt1, 17);
  const sliced = padded.subarray(17);
  const decoded = decodeDDS(sliced);
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 4);
  assert.equal(decoded.pixels.length, 64);

  // Invalid limits for BC3/BC1 companions return undefined.
  assert.equal(foliageBC3(validDxt1, 512), undefined);
  assert.equal(actorBC3(validDxt1, 2048), undefined);
  assert.equal(fixtureBC3(validDxt1, 2048), undefined);
  assert.equal(roomBC1(validDxt1, 256), undefined);

  // Invalid RGBA pitch rejected.
  const rgba = new Uint8Array(128 + 16);
  const dv = new DataView(rgba.buffer);
  dv.setUint32(0, 0x20534444, true);
  dv.setUint32(4, 124, true);
  dv.setUint32(8, 8, true); // DDSD_PITCH
  dv.setUint32(12, 2, true);
  dv.setUint32(16, 2, true);
  dv.setUint32(20, 4, true); // too small for 2 * 4 = 8 bytes/row
  dv.setUint32(76, 32, true);
  dv.setUint32(80, 0x41, true);
  dv.setUint32(88, 32, true);
  dv.setUint32(92, 0xff0000, true);
  dv.setUint32(96, 0xff00, true);
  dv.setUint32(100, 0xff, true);
  dv.setUint32(104, 0xff000000, true);
  assert.throws(() => decodeDDS(rgba), /Invalid DDS pitch/);
});

// ---------------------------------------------------------------------------
// 5. public/materials.js
// ---------------------------------------------------------------------------
test('public/materials: guards null/truncated textures, applyBasis, and screenTracks NaN/negative dt', async () => {
  assert.equal(isRoomORM(null, null), false);
  assert.equal(isActorBC3(null), false);
  assert.equal(isFixtureBC3(undefined), false);
  assert.equal(sourceSize(null), undefined);

  // textureCache safely returns null on non-buffer / truncated bytes across every role.
  let idx = 0;
  const badPayloads = [null, undefined, 'bad', new Uint8Array(0), new Uint8Array(12), new Uint8Array(127)];
  const cache = textureCache(THREE, async () => badPayloads[idx++ % badPayloads.length], true, 4);
  for (const role of [false, 'hdEncoded', 'cellORM', 'cellNormal', 'sectorPacked', 'sectorNormal', 'propNormal', 'terrain']) {
    assert.equal(await cache.texture('k-' + String(role), 0, role), null);
  }
  cache.dispose();

  // applyBasis rejects malformed part/geo/index safely without mutating.
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  geo.setIndex([0, 1, 2, 0]); // length 4, not divisible by 3
  assert.equal(applyBasis(THREE, geo, { basis: btoa('x'.repeat(21)) }), false);
  assert.equal(applyBasis(THREE, geo, null), false);
  assert.equal(applyBasis(THREE, geo, { basis: 123 }), false);
  assert.equal(applyBasis(THREE, null, { basis: 'AAAA' }), false);

  geo.setIndex([0, 1, 2]);
  const badHand = new Int8Array(21);
  badHand[6] = 100; // must be +-127
  assert.equal(applyBasis(THREE, geo, { basis: Buffer.from(badHand).toString('base64') }), false);
  assert.deepEqual(Array.from(geo.index.array), [0, 1, 2]);

  // screenTracks rejects bad seconds, bad dt, and never clears material.map to undefined.
  const f0 = { id: 0 }, f1 = { id: 1 };
  const mat = { map: f0 };
  const tracks = screenTracks(async key => (key === 'a' ? f0 : f1));
  tracks.add(null, { keys: ['a', 'b'], seconds: 1 }, 0);
  tracks.add(mat, { keys: [], seconds: 1 }, 0);
  tracks.add(mat, { keys: ['a', 'b'], seconds: 0 }, 0);
  tracks.add(mat, { keys: ['a', 'b'], seconds: -2 }, 0);
  tracks.add(mat, { keys: ['a', 'b'], seconds: NaN }, 0);
  tracks.add(mat, { keys: ['a', 'b'], seconds: Infinity }, 0);
  tracks.add(mat, { keys: ['a', 'b'], seconds: 1 }, 0);
  await Promise.resolve();
  await Promise.resolve();

  for (const badDt of [0, -1, -0.5, NaN, Infinity, -Infinity]) {
    assert.equal(tracks.advance(badDt), false);
    assert.equal(mat.map, f0);
  }
  assert.equal(tracks.advance(1.5), true);
  assert.equal(mat.map, f1);
  assert.equal(tracks.advance(1), true);
  assert.equal(mat.map, f0);
  tracks.dispose();
  assert.equal(tracks.advance(2), false);
});

// ---------------------------------------------------------------------------
// 6. public/hd-shadow.js
// ---------------------------------------------------------------------------
test('public/hd-shadow: rejects NaN shadowSize, missing uniforms/sun/body, and cleans up defines & depth on dispose', () => {
  const terrain = { name: 'Rori HD layers', defines: { OFEN_FANS: 1 }, uniforms: {} };
  const player = new THREE.Group();
  const sun = new THREE.DirectionalLight();
  sun.position.set(1, 5, 1);
  let depthDisposed = 0, targetDisposed = 0;
  const renderer = {
    capabilities: { isWebGL2: true, maxTextures: 16, precision: 'highp' },
    shadowMap: { enabled: true },
    target: null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getRenderTarget() { return this.target; },
    setRenderTarget(t) {
      if (t && !t._tracked) {
        t._tracked = true;
        t.addEventListener('dispose', () => targetDisposed++);
        t.depthTexture.addEventListener('dispose', () => depthDisposed++);
      }
      this.target = t;
    },
    clearDepth() {},
    render() {},
  };

  for (const badSize of [NaN, -1, Infinity, 0, 1024, '2048']) {
    assert.equal(pilotShadow(THREE, renderer, player, sun, terrain, { hd: true, directionalShadows: true, shadowSize: badSize }), undefined);
  }
  assert.equal(pilotShadow(THREE, renderer, player, sun, { name: 'Rori HD layers', defines: { OFEN_FANS: 1 } }, { hd: true, directionalShadows: true, shadowSize: 2048 }), undefined);

  const caster = pilotShadow(THREE, renderer, player, sun, terrain, { hd: true, directionalShadows: true, shadowSize: 2048 });
  assert.equal(terrain.defines.RORI_PILOT, 1);
  // Non-traverse body must not throw.
  player.body = { visible: true };
  assert.doesNotThrow(() => caster.update());
  caster.dispose();
  caster.dispose();
  assert.equal(terrain.defines.RORI_PILOT, undefined);
  assert.equal(terrain.uniforms.pilotDepth.value, null);
  assert.equal(depthDisposed, 0); // target never bound because body had no meshes; still calls dispose cleanly.
  assert.equal(targetDisposed, 0);

  // With a valid skinned mesh, dispose frees BOTH depth and target exactly once.
  const terrain2 = { name: 'Rori HD layers', defines: { OFEN_FANS: 1 }, uniforms: {} };
  const player2 = new THREE.Group();
  const body = new THREE.Group();
  const bone = new THREE.Bone();
  const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  body.add(bone, mesh);
  mesh.bind(new THREE.Skeleton([bone]), new THREE.Matrix4());
  player2.add(body);
  player2.body = body;
  const caster2 = pilotShadow(THREE, renderer, player2, sun, terrain2, { hd: true, directionalShadows: true, shadowSize: 2048 });
  caster2.update();
  assert.equal(terrain2.uniforms.pilotCenter.value.w, 1 / 192);
  caster2.dispose();
  caster2.dispose();
  assert.equal(depthDisposed, 1);
  assert.equal(targetDisposed, 1);
  assert.equal(terrain2.defines.RORI_PILOT, undefined);
});

// ---------------------------------------------------------------------------
// 7. public/hd-actor.js
// ---------------------------------------------------------------------------
test('public/hd-actor: handles malformed inputs and minimal controller materials safely', async () => {
  for (const badPart of [null, undefined, {}, { actor: null }, { actor: { family: '__proto__' } }]) {
    assert.equal(await hdActorMaterial(THREE, null, badPart, null, async () => null, 0), undefined);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(12), 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(12), 4));
  geo.setIndex([0, 1, 2]);
  const basis = new Int8Array(9);
  basis[2] = 127; basis[5] = 127; basis[8] = 127;
  const part = {
    actor: { hd: true, family: 'a_envmask_specmap', mask: 'main', dual: false, envmask: true },
    basis: Buffer.from(basis).toString('base64'),
    lit: true,
    skin: true,
    texture: '0123456789abcdef01234567',
  };
  const tex = { isTexture: true, colorSpace: THREE.NoColorSpace };
  const minimal = { vertexShader: '', fragmentShader: '', uniforms: {} };
  const mat = await hdActorMaterial(THREE, {
    fieldLighting: () => true,
    environment: () => minimal,
  }, part, geo, async () => tex, 0);
  assert.equal(mat, minimal);
  assert.equal(mat.defines.AK_HD_ACTOR, 1);
  assert.equal(mat.userData.hdActor, true);
});

// ---------------------------------------------------------------------------
// 8. public/visual-loader.js
// ---------------------------------------------------------------------------
test('public/visual-loader: already-aborted signal attaches no listener & leaves no orphan DOM node', async () => {
  let listenersAdded = 0;
  const aborted = {
    aborted: true,
    reason: Error('already stopped'),
    addEventListener() { listenersAdded++; },
    throwIfAborted() { throw this.reason; },
  };
  const load = visualLoader(aborted);
  await assert.rejects(() => load('k', 'model', priority.room), /already stopped/);
  assert.equal(listenersAdded, 0);

  let created = 0, inserted = 0;
  const anchor = {
    ownerDocument: { createElement() { created++; return {}; } },
    after() { inserted++; },
  };
  const subjects = previewSubjects(aborted, anchor, {}, new Map());
  assert.equal(created, 0);
  assert.equal(inserted, 0);
  assert.equal(listenersAdded, 0);
  assert.doesNotThrow(() => subjects.refresh(true));
  assert.doesNotThrow(() => subjects.start(null)(true));

  // Active previewSubjects ignores primitive nodes and null actors safely.
  const ac = new AbortController();
  let removed = false;
  const badge = { textContent: '', setAttribute() {}, remove() { removed = true; } };
  const live = previewSubjects(ac.signal, {
    ownerDocument: { createElement: () => badge },
    after() {},
  }, null, null);
  assert.doesNotThrow(() => live.refresh(true));
  for (const prim of [null, undefined, 42, 'node', true]) {
    assert.doesNotThrow(() => live.start(prim)(false));
  }
  assert.equal(badge.textContent, '');
  ac.abort();
  assert.equal(removed, true);
});

test('public/visual-loader: enforces concurrency cap of 3, priority queue, and abort cleanup', async () => {
  const ac = new AbortController();
  const started = [];
  const resolvers = [];
  const load = visualLoader(ac.signal, (url, opts) => new Promise((resolve, reject) => {
    const { key } = JSON.parse(opts.body);
    started.push(key);
    resolvers.push({ key, resolve, reject });
  }));
  const p1 = load('a', 'model', priority.prop);
  const p2 = load('b', 'model', priority.prop);
  const p3 = load('c', 'model', priority.prop);
  const p4 = load('low', 'model', priority.prop);
  const p5 = load('high', 'model', priority.room);
  assert.deepEqual(started, ['a', 'b', 'c']);
  resolvers.shift().resolve(new Response('not-json', { status: 200 }));
  await assert.rejects(p1);
  await Promise.resolve();
  assert.equal(started[3], 'high');
  ac.abort(Error('cancelled'));
  await assert.rejects(p4, /cancelled/);
  for (const r of resolvers) r.reject(Error('aborted'));
  await Promise.allSettled([p2, p3, p5]);
});

// ---------------------------------------------------------------------------
// 9. public/stock-water.js
// ---------------------------------------------------------------------------
test('public/stock-water: prototype-safe setPhase, finite update guards, and material disposal', async () => {
  const { stockWater } = await loadStockWater();
  let disposed = 0;
  const geo = new THREE.PlaneGeometry(4, 4);
  geo.setAttribute('waterDepth', new THREE.BufferAttribute(new Float32Array(4), 1));
  const scene = new THREE.Scene();
  const water = stockWater({
    scene,
    sun: null,
    geometry: geo,
    lights: Object.create(null),
  });
  water.mesh.material.addEventListener('dispose', () => disposed++);

  // Prototype keys rejected by setPhase.
  for (const bad of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '']) {
    assert.equal(water.setPhase(bad, { x: '__proto__' }), false);
  }
  assert.equal(water.setPhase('noon', { x: 'constructor' }), true);
  assert.ok(Number.isFinite(water.mesh.material.uniforms.highlight.value.x));

  // Malformed authored highlight does not poison uniform with NaN.
  const badLights = { bad: [null, null, [NaN, 1, 2]] };
  const water2 = stockWater({ scene, sun: { position: new THREE.Vector3(0, 1, 0) }, geometry: geo, lights: badLights });
  water2.setPhase('noon', { x: 'bad' });
  assert.ok(Number.isFinite(water2.mesh.material.uniforms.highlight.value.x));
  assert.ok(Number.isFinite(water2.mesh.material.uniforms.highlight.value.y));

  // Non-finite update timestamps are ignored.
  water.update(1000);
  const before = water.mesh.material.uniforms.phaseAngle.value;
  for (const badNow of [NaN, Infinity, -Infinity]) water.update(badNow);
  assert.equal(water.mesh.material.uniforms.phaseAngle.value, before);

  water.dispose();
  water2.dispose();
  assert.equal(disposed, 1);
});

// ---------------------------------------------------------------------------
// 10. tools/stage-release-artwork.mjs
// ---------------------------------------------------------------------------
test('tools/stage-release-artwork: rejects null options, non-safe-integer budgets & invalid names cleanly', async t => {
  const dir = makeTempDir(t, 'f5-523-stage-');
  for (const bad of [null, undefined, [], 'str', 42]) {
    await assert.rejects(() => stageReleaseArtwork(bad), /Use --app/);
  }
  const lib = join(dir, 'library.json');
  await assert.rejects(
    () => stageReleaseArtwork({ app: dir, library: lib, names: ['texture/dup.dds', 'texture/dup.dds'] }),
    /unique lowercase/,
  );
  await assert.rejects(
    () => stageReleaseArtwork({ app: dir, library: lib, names: ['texture/../evil.dds'] }),
    /unique lowercase/,
  );

  // Verify non-safe-integer bytes/packed guard is present in source.
  const stageSrc = readFileSync(new URL('../tools/stage-release-artwork.mjs', import.meta.url), 'utf8');
  assert.match(stageSrc, /Number\.isSafeInteger\(bytes\)/);
  assert.match(stageSrc, /Number\.isSafeInteger\(packed\)/);
});

// ---------------------------------------------------------------------------
// 11. tools/native-artwork.mjs CLI
// ---------------------------------------------------------------------------
test('tools/native-artwork CLI: rejects missing/unknown actions, odd args, duplicate & prototype flags', () => {
  for (const args of [
    [],
    ['bogus', '--app', '/tmp'],
    ['status'],
    ['status', '--app'],
    ['status', '--app', '/tmp', '--app', '/tmp'],
    ['status', '--app', '/tmp', '--from', '/tmp'],
    ['clear', '--app', '/tmp', '--from', '/tmp'],
    ['stage', '--app', '/tmp'],
    ['status', '--__proto__', 'x'],
    ['status', '--constructor', 'x'],
  ]) {
    const res = spawnSync(process.execPath, [nativeArtworkCli, ...args], { encoding: 'utf8', timeout: 5000 });
    assert.equal(res.status, 1, `Expected exit 1 for ${JSON.stringify(args)}, got ${res.status}`);
  }
});

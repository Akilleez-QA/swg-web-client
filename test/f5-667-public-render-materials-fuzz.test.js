import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

async function loadPublic(relPath) {
  const target = new URL(`../public/${relPath}`, import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === './three.module.js') {
        return { url: import.meta.resolve('three'), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    return await import(target);
  } finally {
    hook.deregister();
  }
}

const { riverTarget, makeRiverWaves } = await loadPublic('river-waves.js');
const { river } = await loadPublic('river.js');
const { stockWater } = await loadPublic('stock-water.js');
const { propMaterial, screenTracks } = await loadPublic('materials.js');
const { horizonGeometry } = await loadPublic('horizon.js');
const { createRoriSky } = await loadPublic('rori-sky.js');
const { rasterFloor } = await loadPublic('interior-floor.js');
const { pilotShadow } = await loadPublic('hd-shadow.js');
const { createOriginalWalls } = await loadPublic('original-wall.js');
const { prepareRig, createActor } = await loadPublic('rig.js');
const { previewDoors, trimPortalArm, roomClearance } = await loadPublic('navigation.js');
const { worldLandscape } = await loadPublic('world-landscape.js');
const { brushStand } = await loadPublic('brush.js');

function makeMockRenderer({ lost = false, onRender = null } = {}) {
  let isLost = lost;
  let rt = null;
  const listeners = new Map();
  const canvas = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type) {
      for (const fn of listeners.get(type) || []) fn();
    },
  };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 36053,
    DRAW_FRAMEBUFFER_BINDING: 2,
    COLOR_ATTACHMENT0: 3,
    DEPTH_ATTACHMENT: 4,
    FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 5,
    TEXTURE: 6,
    isContextLost: () => isLost,
    getParameter: () => (isLost ? null : {}),
    checkFramebufferStatus: () => (isLost ? 0 : 36053),
    getFramebufferAttachmentParameter: () => (isLost ? 0 : 6),
  };
  const renderer = {
    outputColorSpace: THREE.SRGBColorSpace,
    domElement: canvas,
    capabilities: { isWebGL2: true, maxTextures: 16, precision: 'highp' },
    getContext: () => gl,
    getRenderTarget: () => rt,
    setRenderTarget(next) { rt = next; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getDrawingBufferSize(out) { return out.set(1280, 720); },
    render(scene, camera) { onRender?.(scene, camera); },
    setLost(next) { isLost = next; },
    canvas,
  };
  return renderer;
}

function makeSurface() {
  return {
    size: 3,
    step: 2,
    half: 2,
    water: 0,
    at: () => -1,
    height: () => -1,
  };
}

test('riverTarget and makeRiverWaves survive transient WebGL context loss and clean up on init failure', () => {
  const renderer = makeMockRenderer({ lost: true });
  const target = {
    texture: { name: 'test-target' },
    listeners: new Map(),
    disposed: 0,
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    removeEventListener(type) { this.listeners.delete(type); },
    dispose() { this.disposed += 1; },
  };
  const rt = riverTarget(renderer, target);
  assert.equal(rt.bind(), false, 'bind during context loss must return false');
  renderer.setLost(false);
  assert.equal(rt.bind(), true, 'bind after context restore must recover instead of staying disabled');
  assert.equal(rt.ready(), true);
  renderer.canvas.emit('webglcontextlost');
  assert.equal(rt.ready(), false, 'context lost event must invalidate ready state');
  rt.dispose();
  assert.equal(target.disposed, 1);

  let renders = 0;
  const waveRenderer = makeMockRenderer({ lost: true, onRender: () => { renders += 1; } });
  const waves = makeRiverWaves(waveRenderer, THREE);
  assert.equal(waves.update(1.0), false);
  assert.equal(renders, 0, 'makeRiverWaves must skip rendering during context loss');
  waveRenderer.setLost(false);
  assert.equal(waves.update(2.0), true, 'makeRiverWaves must resume rendering after restore');
  assert.equal(renders, 1);
  waves.dispose();

  // Init throw inside makeRiverWaves must dispose the allocated render target.
  let disposedRT = 0;
  const origRT = THREE.WebGLRenderTarget;
  const fakeT = {
    ...THREE,
    WebGLRenderTarget: class extends origRT {
      dispose() { disposedRT += 1; super.dispose(); }
    },
    ShaderMaterial: class {
      constructor() { throw Error('shader boom'); }
    },
  };
  assert.throws(() => makeRiverWaves(makeMockRenderer(), fakeT), /shader boom/);
  assert.equal(disposedRT, 1, 'render target must be disposed if ShaderMaterial construction fails');
});

test('river.js guards NaN/Inf fog & light uniforms and preserves target bindings across context loss', () => {
  const renderer = makeMockRenderer({ lost: false });
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x112233, Infinity);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2, 5);
  camera.lookAt(0, 0, 0);
  const sun = new THREE.DirectionalLight();
  sun.position.set(NaN, 10, 0);

  const instance = river({
    scene,
    camera,
    renderer,
    surface: makeSurface(),
    sun,
    lights: { 10: [[0, 0, 0], [NaN, 1, 2]] },
  });
  const u = instance.mesh.material.uniforms;

  // setPhase with NaN keyRGB and NaN sun must keep finite uniforms.
  assert.equal(instance.setPhase('noon', { x: 10, raw: 0.35 }), true);
  assert.ok(u.keyRGB.value.toArray().every(Number.isFinite));
  assert.ok(u.keyDir.value.toArray().every(Number.isFinite));
  assert.equal(instance.setPhase('noon', { x: 10, raw: 0.35, keyDirection: [Infinity, 0, 0] }), true);
  assert.deepEqual(u.keyDir.value.toArray(), [0, 1, -0]);

  // update with Infinity fog density and non-finite fog color must not poison rho/sky.
  scene.fog.color.setRGB(NaN, 0.5, 0.5);
  instance.update(100, true);
  assert.equal(u.rho.value, 0);
  assert.ok(u.sky.value.toArray().every(Number.isFinite));

  // Transient context loss during bind must NOT permanently null image/mirrorDepth.
  renderer.setLost(true);
  instance.update(200, true);
  assert.ok(u.image.value, 'image uniform must remain bound for restore');
  assert.ok(u.mirrorDepth.value, 'mirrorDepth uniform must remain bound for restore');
  renderer.setLost(false);
  instance.update(300, true);
  assert.equal(u.reflectionReady.value, 1);

  instance.dispose();
  instance.mesh.geometry.dispose();
  instance.mesh.material.dispose();
});

test('stockWater guards NaN/Inf timestamps, sun direction, fog density/color, and zero eye vector in GLSL', () => {
  const geo = new THREE.BufferGeometry();
  const fogColor = new THREE.Color(0.2, 0.3, 0.4);
  const scene = { fog: { isFogExp2: true, density: 0.01, color: fogColor } };
  const sun = { position: new THREE.Vector3(1, 2, 3), target: { position: new THREE.Vector3(0, 0, 0) } };
  const sw = stockWater({ scene, sun, geometry: geo, lights: {} });
  const u = sw.mesh.material.uniforms;

  sw.update(-1e308);
  sw.update(1e308);
  assert.ok(u.drift.value.toArray().every(Number.isFinite), 'overflowing elapsed time must not poison drift');
  assert.ok(Number.isFinite(u.phaseAngle.value), 'overflowing elapsed time must not poison phaseAngle');

  sun.position.set(NaN, 1, 0);
  scene.fog.density = Infinity;
  fogColor.setRGB(NaN, 0, 0);
  sw.update(-1e308 + 1000);
  assert.ok(u.keyDir.value.toArray().every(Number.isFinite));
  assert.equal(u.density.value, 0);
  assert.ok(u.fallback.value.toArray().every(Number.isFinite));
  assert.match(sw.mesh.material.fragmentShader, /inversesqrt\(max\(dot\(toEye,toEye\),1\.e-10\)\)/);
  sw.dispose();
  geo.dispose();
});

test('materials.js propMaterial, screenTracks, and chestReflection guard null, NaN, and normalize(0)', () => {
  assert.equal(propMaterial(THREE, null, null, null, null), null);
  assert.equal(propMaterial(THREE, { prop: { specular: [NaN, 0, 0], power: 10 } }, null, null, null), null);
  assert.equal(propMaterial(THREE, { prop: { specular: [1, 1, 1], power: Infinity } }, null, null, null), null);
  const okMat = propMaterial(THREE, { prop: { specular: [0.5, 0.5, 0.5], power: 16, terminal: false } }, null, null, null);
  assert.ok(okMat);
  okMat.dispose();

  const st = screenTracks(async () => null);
  assert.doesNotThrow(() => st.add({}, null, 0));
  assert.doesNotThrow(() => st.add({}, undefined, 0));
  st.dispose();

  const src = readFileSync(resolve(REPO_ROOT, 'public/materials.js'), 'utf8');
  assert.match(src, /chestEye \* inversesqrt\(max\(dot\(chestEye, chestEye\), 1\.e-10\)\)/);
  assert.match(src, /chestNormal \* inversesqrt\(max\(dot\(chestNormal, chestNormal\), 1\.e-10\)\)/);
});

test('horizonGeometry throws Error instead of RangeError on truncated mode=2 or short fan packets', () => {
  // Valid header claiming 1 mode=2 fan (needs 188 bytes) with only 116 bytes supplied.
  const shortMode2 = new Uint8Array(116);
  const v = new DataView(shortMode2.buffer);
  v.setInt16(0, 6328, true);
  v.setInt16(2, 6422, true);
  v.setUint16(4, 4, true);
  v.setUint8(6, 0b10101010);
  v.setUint8(7, 2);
  assert.throws(
    () => horizonGeometry({ v: 1, count: 1, indices: 18, bytes: 116, data: shortMode2 }, (d) => d),
    /^Error: Bad terrain fan geometry$/,
  );

  // mask=0xff emits 24 indices, header only allocated 18.
  const badIndices = new Uint8Array(116);
  const v2 = new DataView(badIndices.buffer);
  v2.setInt16(0, 6328, true);
  v2.setInt16(2, 6422, true);
  v2.setUint16(4, 4, true);
  v2.setUint8(6, 0xff);
  v2.setUint8(7, 0);
  assert.throws(
    () => horizonGeometry({ v: 1, count: 1, indices: 18, bytes: 116, data: badIndices }, (d) => d),
    /^Error: Bad terrain fan geometry$/,
  );
});

test('rori-sky update ignores overflowing elapsed time', () => {
  const mkPhase = (x) => ({
    x,
    raw: 0.35,
    keyDirection: [0, 1, 0],
    key: [1, 1, 1],
    upper: [1, 1, 1],
    lower: [1, 1, 1],
    ambient: [1, 1, 1],
    clear: [1, 1, 1],
    fog: [1, 1, 1],
    gradient: new Array(128).fill(0),
  });
  const scene = new THREE.Scene();
  const sky = createRoriSky(
    THREE,
    { scene, sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), ambient: new THREE.AmbientLight() },
    { planet: 'rori', phases: { morning: mkPhase(0), noon: mkPhase(1), dusk: mkPhase(2), night: mkPhase(3) } },
  );
  const mesh = scene.children.find((c) => c.isMesh);
  sky.update(-1e308);
  sky.update(1e308);
  assert.equal(mesh.material.uniforms.time.value, 0, 'overflowing now-start must not set time to Infinity');
  sky.dispose();
});

test('interior-floor rasterFloor guards NaN parallel light diffuse and odd/OOB triangle indices', () => {
  const out = rasterFloor({
    quality: 5,
    room: {
      triangles: [[0, 0, 0, 4, 0, 0, 0, 0, -4]],
      lights: [{ kind: 'parallel', direction: [0, 1, 0], diffuse: [NaN, 1, 1] }],
    },
    meshes: [{
      xyz: new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, -2]),
      // Include odd trailing element and out-of-bounds vertex index.
      ids: new Uint16Array([0, 1, 2, 99, 0, 1, 0]),
      a: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    }],
  });
  assert.ok(out === undefined || out.pixels.every((b) => Number.isFinite(b)));
});

test('hd-shadow pilotShadow skips rendering when context is lost', () => {
  const renderer = makeMockRenderer({ lost: true });
  const player = new THREE.Group();
  const body = new THREE.Group();
  const geo = new THREE.BufferGeometry();
  const skel = new THREE.Skeleton([new THREE.Bone()]);
  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.bind(skel);
  body.add(mesh);
  player.add(body);
  player.body = body;
  const sun = new THREE.DirectionalLight();
  sun.position.set(0, 10, 0);
  const receiver = { name: 'Rori HD layers', defines: { OFEN_FANS: 1 }, uniforms: {} };
  const ps = pilotShadow(THREE, renderer, player, sun, receiver, { hd: true, directionalShadows: true, shadowSize: 2048 });
  assert.ok(ps);
  let called = false;
  const origRender = renderer.render;
  renderer.render = () => { called = true; };
  ps.update();
  assert.equal(called, false, 'pilotShadow must not render while WebGL context is lost');
  renderer.render = origRender;
  ps.dispose();
  assert.equal(receiver.uniforms.pilotDepth.value, null);
  geo.dispose();
  mat.dispose();
  skel.dispose();
});

test('original-wall setFloor avoids self-disposal and set() skips NaN triangles', () => {
  const walls = createOriginalWalls(THREE, 1, true);
  let disposed = 0;
  const map = { dispose() { disposed += 1; } };
  const rect = new THREE.Vector4(0, 0, 1, 1);
  walls.setFloor({ map, y: 0, range: 0, rect });
  walls.setFloor({ map, y: 0, range: 0, rect });
  assert.equal(disposed, 0, 're-setting the same floor texture must not dispose it');
  walls.setFloor(null);
  assert.equal(disposed, 1);

  walls.set({
    index: 1,
    props: [{}],
    triangles: [[0, NaN, 0, 1, 0, 0, 0, 1, 0], [0, 0, 0, 1, 0, 0, 0, 0, 1]],
  });
  const badGeo = new THREE.BufferGeometry();
  badGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  badGeo.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1], 3));
  badGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0], 2));
  badGeo.setIndex([0, 99, 100]);
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  tex.colorSpace = THREE.NoColorSpace;
  const m = walls.material({ kind: 'simple', baked: true, cell: 1 }, badGeo, tex);
  assert.ok(m);
  m.dispose();
  badGeo.dispose();
  tex.dispose();
});

test('rig.js rejects malformed tracks and non-finite dt/speed', () => {
  const rig = prepareRig(THREE, {
    joints: [{ pre: [0, 0, 0, 1], post: [0, 0, 0, 1], bind: [0, 0, 0, 1], parent: -1, t: [0, 0, 0] }],
    clips: {
      idle: {
        duration: 1,
        speed: 1,
        tracks: [
          { bone: 0, times: [0], values: [0, 0], offsets: [] },
          { bone: 0, times: [0], values: [0, 0, 0, 1], offsets: null },
        ],
      },
    },
  });
  assert.equal(rig.actions.idle.clip.tracks.length, 0);
  const actor = createActor(THREE, [], rig);
  assert.doesNotThrow(() => actor.animate(NaN, NaN));
  assert.doesNotThrow(() => actor.animate(-1, 5));
  actor.release();
});

test('navigation.js guards NaN dt in previewDoors and OOB indices in trimPortalArm / roomClearance', () => {
  const doors = previewDoors(new THREE.Scene(), async () => null, () => {});
  doors.sync([{ index: 1, doors: [{ id: 1, other: 2, model: 'd', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] }] }], { room: 1, position: [0, 0, 0] });
  assert.equal(doors.step({ room: 1, position: [0, 0, 0] }, NaN), false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 99]);
  assert.equal(trimPortalArm(THREE, geo, { index: 1, center: [0, 0, 0], arm: { axis: 0, sign: 1 } }), false);
  geo.dispose();

  const rc = roomClearance(THREE);
  const root = new THREE.Group();
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  wallGeo.setIndex([0, 1, 99]);
  const wallMat = new THREE.ShaderMaterial({ uniforms: { wallTexture: { value: null } } });
  root.add(new THREE.Mesh(wallGeo, wallMat));
  assert.equal(rc.attach(1, root), undefined, 'OOB vertex indices must be rejected');
  wallGeo.dispose();
  wallMat.dispose();
});

test('world-landscape ignores NaN timestamps/positions and brushStand handles null camera/here', () => {
  const ac = new AbortController();
  let actions = 0;
  const wl = worldLandscape({
    THREE,
    scene: new THREE.Scene(),
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    ambient: new THREE.AmbientLight(),
    action: async () => { actions += 1; return {}; },
    texture: async () => null,
    resource: async () => null,
    anisotropy: 1,
    model: async () => null,
    place: () => {},
    priority: { room: 0, prop: 1 },
    signal: ac.signal,
    redraw: () => {},
    warning: () => {},
  });
  assert.equal(wl.step([NaN, 0, 0]), undefined);
  assert.equal(wl.step(null), undefined);
  assert.equal(actions, 0);
  assert.doesNotThrow(() => wl.animate(NaN));
  wl.dispose();

  const bs = brushStand(THREE, {
    brush: {
      range: 64,
      items: [{ x: 0, y: 0, z: 0, right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1], scale: 1, pivot: true, levels: [{ near: 0, far: 64, model: 'm' }] }],
    },
    model: async () => null,
    signal: ac.signal,
    redraw: () => {},
    hd: false,
  });
  assert.equal(bs.update(null, null), false);
  bs.dispose();
});

test('field.js disposes water geometry/material and source patches stay minimal', () => {
  const fieldSrc = readFileSync(resolve(REPO_ROOT, 'public/field.js'), 'utf8');
  assert.match(fieldSrc, /water\.dispose\(\);\s*water\.mesh\?\.geometry\?\.dispose\?\.\(\);\s*water\.mesh\?\.material\?\.dispose\?\.\(\);/);
  assert.match(fieldSrc, /water\?\.dispose\?\.\(\);\s*water\?\.mesh\?\.geometry\?\.dispose\?\.\(\);\s*water\?\.mesh\?\.material\?\.dispose\?\.\(\);/);

  const terrainSrc = readFileSync(resolve(REPO_ROOT, 'public/terrain-layers.js'), 'utf8');
  assert.match(terrainSrc, /values\.slice\(0,keys\.length\)\.every\(v=>Array\.isArray\(v\)&&v\.length===3&&v\.every\(Number\.isFinite\)\)/);

  const radialSrc = readFileSync(resolve(REPO_ROOT, 'public/rori-radial.js'), 'utf8');
  assert.match(radialSrc, /if\(!Array\.isArray\(rows\)\|\|rows\.length<7\|\|!rows\.every\(v=>Array\.isArray\(v\)&&v\.length===3&&v\.every\(Number\.isFinite\)\)\)return;/);

  const portraitSrc = readFileSync(resolve(REPO_ROOT, 'public/portrait.js'), 'utf8');
  assert.match(portraitSrc, /if \(!Number\.isFinite\(now\) \|\| !actor \|\| \(now-last<30 && !drag\)\) return;/);
  assert.match(portraitSrc, /if\(Number\.isFinite\(center\.y\)\)/);
});

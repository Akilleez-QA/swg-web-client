import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from 'three';

import { originalFieldMesh } from '../public/original-field.js';
import { createInteriorOcclusion } from '../public/interior-occlusion.js';
import { riverTarget, makeRiverWaves } from '../public/river-waves.js';
import { createOriginalWalls } from '../public/original-wall.js';
import {
  exteriorWindowMesh,
  portalPanelMesh,
  punchedPlateMesh,
  originalFixtureMesh,
} from '../public/original-fixture.js';
import {
  exteriorActorData,
  createOriginalActorLighting,
  orderBactaSheets,
} from '../public/original-actor.js';
import { visualProfile, previewProfile } from '../public/visual-profile.js';

async function importWithThreeHook(relPath) {
  const hook = registerHooks({
    resolve(specifier, ctx, next) {
      if (specifier === './three.module.js') {
        return { url: import.meta.resolve('three'), shortCircuit: true };
      }
      return next(specifier, ctx);
    },
  });
  try {
    return await import(relPath);
  } finally {
    hook.deregister();
  }
}

const { fieldZone, treeMesh } = await importWithThreeHook('../public/field.js');
const { buildRadial } = await importWithThreeHook('../public/rori-radial.js');

function validRoriPhase(x = 64, raw = 0.35) {
  const light = [0.35, 0.4, 0.55];
  return {
    raw,
    x,
    keyDirection: [0, 1, 0],
    fog: light,
    ambient: light,
    key: light,
    upper: light,
    lower: light,
    clear: light,
    gradient: Array(128).fill(128),
  };
}

function validRoriSurvey(version = 2) {
  const fan = Buffer.alloc(116);
  fan.writeInt16LE(6328 - 256);
  fan.writeInt16LE(6422 - 256, 2);
  fan.writeUInt16LE(512, 4);
  fan[6] = 255;
  fan[7] = 1;
  for (let i = 0; i < 9; i++) {
    fan.writeFloatLE(75.25, 8 + 12 * i);
    fan.writeUInt32LE(0xffffff, 12 + 12 * i);
    fan.writeUInt32LE((512 << 20) + (1023 << 10) + 512, 16 + 12 * i);
  }
  const cells = Buffer.alloc(2048);
  cells.set([1, 0, 0, 0, 2]);
  const points = Buffer.from(
    new Float32Array([1, 0.25, 2, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 1, 0.3, 0.5, 0, 0.1, 1]).buffer,
  ).toString('base64');
  return {
    size: 193,
    step: 2,
    samples: Array(193 * 193).fill(0.25),
    water: 0,
    origin: [6328, 75, 6422],
    radial: {
      version,
      layers: [
        { min: 0, max: 64, count: 1 },
        { min: 100, max: 512, count: 1 },
      ],
      sets: [0, 1].map((index) => ({ index, count: 1, points, ref: 128, texture: `cards${index}` })),
    },
    layers: {
      v: version,
      mipBudget: 512,
      cells: cells.toString('base64'),
      masks: ['a', 'b', 'c'],
      materials: [['main', 'normal', null]],
      lights: { 64: Array.from({ length: 7 }, () => [0.5, 0.5, 0.5]) },
      horizon: { v: 1, count: 1, indices: 24, local: 1, bytes: fan.length, data: fan.toString('base64') },
    },
  };
}

function validDDSSheet() {
  let bytes = 128;
  for (let w = 1024; w; w >>= 1) bytes += 16 * Math.max(w / 4, 1) ** 2;
  const data = Buffer.alloc(bytes);
  data.write('DDS ');
  data.writeUInt32LE(1024, 12);
  data.writeUInt32LE(1024, 16);
  data.writeUInt32LE(11, 28);
  data.write('DXT5', 84);
  return data;
}

function makeOcclusionRenderer({ contextLost = false, width = 128, height = 128, nullCtx = false } = {}) {
  let active = null;
  const gl = {
    RENDERBUFFER: 1,
    RGBA8: 2,
    DEPTH_COMPONENT24: 3,
    SAMPLES: 4,
    FRAMEBUFFER: 5,
    FRAMEBUFFER_COMPLETE: 6,
    COLOR_ATTACHMENT0: 7,
    DEPTH_ATTACHMENT: 8,
    DRAW_FRAMEBUFFER_BINDING: 9,
    MAX_RENDERBUFFER_SIZE: 10,
    TEXTURE: 11,
    FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 12,
    getContextAttributes: () => ({ antialias: false }),
    getParameter: (k) => (k === 9 ? active : k === 10 ? 4096 : 0),
    getFramebufferAttachmentParameter: () => 11,
    getInternalformatParameter: () => [4, 2],
    checkFramebufferStatus: () => 6,
    isContextLost: () => contextLost,
  };
  return {
    getContext: () => (nullCtx ? null : gl),
    outputColorSpace: THREE.SRGBColorSpace,
    capabilities: { maxTextureSize: 4096 },
    getDrawingBufferSize: (v) => v.set(width, height),
    getRenderTarget: () => active,
    setRenderTarget: (rt) => { active = rt; },
    render: () => {},
  };
}

// ---------------------------------------------------------------------------
// 1. public/original-field.js
// ---------------------------------------------------------------------------
test('F5-566: originalFieldMesh handles missing THREE and malformed geometry without throwing', () => {
  const part = {
    foliage: true,
    blend: false,
    fieldSurface: { bump: false, family: 'a_simple' },
  };
  const tex = new THREE.Texture();
  assert.equal(originalFieldMesh(null, {}, part, tex, null, {}), undefined);
  assert.equal(originalFieldMesh(THREE, {}, part, tex, null, { index: [0, 1, 2] }), undefined);
  assert.equal(originalFieldMesh(THREE, {}, null, null, null, null), undefined);
});

// ---------------------------------------------------------------------------
// 2. public/interior-occlusion.js
// ---------------------------------------------------------------------------
test('F5-566: createInteriorOcclusion guards null inputs, lost context, NaN extent, zero projection slope, and disposes depthTexture', () => {
  const profile = previewProfile('hd', 'high', 2160);
  assert.equal(createInteriorOcclusion(null, makeOcclusionRenderer(), profile), undefined);
  assert.equal(createInteriorOcclusion(THREE, null, profile), undefined);
  assert.equal(createInteriorOcclusion(THREE, makeOcclusionRenderer(), null), undefined);
  assert.equal(createInteriorOcclusion(THREE, makeOcclusionRenderer({ nullCtx: true }), profile), undefined);
  assert.equal(createInteriorOcclusion(THREE, makeOcclusionRenderer({ contextLost: true }), profile), undefined);

  // NaN / Inf viewport dimensions must not bypass size checks
  const nanRenderer = makeOcclusionRenderer({ width: NaN, height: Infinity });
  const nanOcc = createInteriorOcclusion(THREE, nanRenderer, profile);
  const cam = new THREE.PerspectiveCamera(71, 16 / 9, 0.1, 100);
  const scene = new THREE.Scene();
  assert.equal(nanOcc.draw(scene, cam), false);
  nanOcc.dispose();

  // Zero / NaN projection matrix and invalid clipping planes rejected
  const goodRenderer = makeOcclusionRenderer({ width: 64, height: 64 });
  const occ = createInteriorOcclusion(THREE, goodRenderer, profile);
  assert.equal(occ.draw(scene, null), false);
  assert.equal(occ.draw(scene, { near: -1, far: 10, projectionMatrix: { elements: [1, 0, 0, 0, 0, 1] } }), false);
  assert.equal(occ.draw(scene, { near: NaN, far: 10, projectionMatrix: { elements: [1, 0, 0, 0, 0, 1] } }), false);
  assert.equal(occ.draw(scene, { near: 0.1, far: 10, projectionMatrix: { elements: [0, 0, 0, 0, 0, 1] } }), false);
  assert.equal(occ.draw(scene, { near: 0.1, far: 10, projectionMatrix: { elements: [1, 0, 0, 0, 0, NaN] } }), false);

  // Valid draw followed by dispose must dispose depthTexture directly
  let depthDisposed = 0;
  const origDepthDispose = THREE.DepthTexture.prototype.dispose;
  THREE.DepthTexture.prototype.dispose = function patched() {
    depthDisposed++;
    return origDepthDispose.call(this);
  };
  try {
    assert.equal(occ.draw(scene, cam), true);
    occ.dispose();
    assert.ok(depthDisposed >= 1, 'depthTexture should be disposed on occlusion dispose');
  } finally {
    THREE.DepthTexture.prototype.dispose = origDepthDispose;
  }
});

// ---------------------------------------------------------------------------
// 3. public/river-waves.js
// ---------------------------------------------------------------------------
test('F5-566: riverTarget and makeRiverWaves guard missing inputs, missing listeners, and post-dispose bind', () => {
  assert.equal(riverTarget(null, {}), undefined);
  assert.equal(riverTarget({}, null), undefined);
  assert.equal(makeRiverWaves(null, THREE), undefined);
  assert.equal(makeRiverWaves({}, null), undefined);

  let disposed = 0;
  const rt = {
    dispose() { disposed++; },
    texture: undefined,
  };
  const renderer = {
    setRenderTarget() {},
    getContext() {
      return {
        DRAW_FRAMEBUFFER_BINDING: 1,
        FRAMEBUFFER: 2,
        FRAMEBUFFER_COMPLETE: 3,
        COLOR_ATTACHMENT0: 4,
        FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 5,
        TEXTURE: 6,
        getParameter: () => 0,
        checkFramebufferStatus: () => 3,
        getFramebufferAttachmentParameter: () => 0,
      };
    },
  };
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const out = riverTarget(renderer, rt);
    assert.equal(out.bind(), false);
    assert.equal(warnings.length, 1);
    out.dispose();
    assert.equal(disposed, 1);
  } finally {
    console.warn = origWarn;
  }

  // After dispose(), bind() must return false even if target was previously valid
  let bindCalls = 0;
  const validTarget = {
    texture: { name: 'ok' },
    addEventListener() {},
    removeEventListener() {},
    dispose() {},
  };
  const validOut = riverTarget({ setRenderTarget() { bindCalls++; } }, validTarget);
  assert.equal(validOut.bind(), true);
  assert.equal(bindCalls, 1);
  validOut.dispose();
  assert.equal(validOut.bind(), false);
  assert.equal(bindCalls, 1);

  // makeRiverWaves rejects NaN/negative/huge timestamps without poisoning state
  const waves = makeRiverWaves(
    {
      domElement: { addEventListener() {}, removeEventListener() {} },
      getRenderTarget: () => null,
      setRenderTarget() {},
      render() {},
    },
    THREE,
  );
  for (const bad of [NaN, -1, Infinity, 1e9]) {
    assert.equal(waves.update(bad, 0.5, 0), false);
  }
  assert.equal(waves.update(1.0, NaN, Infinity), true);
  assert.ok(waves.swellDrive.every(Number.isFinite));
  waves.dispose();
  waves.dispose(); // idempotent
  assert.equal(waves.update(2.0), false);
});

// ---------------------------------------------------------------------------
// 4. public/original-wall.js
// ---------------------------------------------------------------------------
test('F5-566: createOriginalWalls guards missing THREE, non-iterable room.triangles, prototype inputs, and odd index arrays', async () => {
  assert.equal(createOriginalWalls(null, 1), undefined);
  const walls = createOriginalWalls(THREE, 1, true);
  assert.ok(walls);

  // Must not throw when room.triangles is an object ({ sample }) while props is non-empty
  assert.doesNotThrow(() => walls.set({ index: 1, triangles: { sample: () => 0 }, props: [{}], fog: { enabled: true, density: 0.01, color: 'abc' } }));
  assert.doesNotThrow(() => walls.setFloor({ map: null, y: NaN, range: 1, rect: new THREE.Vector4() }));
  assert.doesNotThrow(() => walls.setFloor({ map: null, y: 0, range: 1, rect: null }));

  const tex = new THREE.Texture();
  assert.equal(walls.material({ kind: 'simple' }, null, tex), undefined);
  assert.equal(walls.material({ kind: 'simple' }, { index: [0, 1, 2] }, tex), undefined);
  assert.equal(walls.material({ kind: 'constructor' }, null, tex), undefined);

  // Non-string wall.uv must not crash atob()
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0]); // trailing orphan index
  assert.equal(walls.material({ kind: 'detail', uv: 12345 }, geo, tex, tex), undefined);

  // Winding flip must leave trailing odd index intact
  const mat = walls.material({ kind: 'simple' }, geo, tex);
  assert.ok(mat);
  assert.deepEqual([...geo.index.array], [0, 2, 1, 0]);
  mat.dispose();
  assert.equal(await walls.pane({ wall: { kind: 'pane', cell: 1 } }, null), undefined);
});

// ---------------------------------------------------------------------------
// 5. public/original-fixture.js
// ---------------------------------------------------------------------------
test('F5-566: original-fixture exports guard null THREE/part, rejected textures, non-string frame, and non-array hue', async () => {
  const tex = new THREE.Texture();
  assert.equal(await exteriorWindowMesh(null, {}, null, tex, () => null, 0), undefined);
  assert.equal(await exteriorWindowMesh(THREE, null, null, tex, () => null, 0), undefined);
  assert.equal(await punchedPlateMesh(null, {}, {}, null, () => null, 0), undefined);
  assert.equal(await punchedPlateMesh(THREE, {}, null, null, () => null, 0), undefined);
  assert.equal(await portalPanelMesh(null, {}, {}, null, () => null, 0), undefined);
  assert.equal(await portalPanelMesh(THREE, {}, null, null, () => null, 0), undefined);

  // portalPanelMesh must not reject when texture() throws
  const hd = createOriginalActorLighting(THREE, true);
  assert.ok(hd.set({ lights: [{ kind: 'ambient', diffuse: [0.1, 0.2, 0.3], specular: [0, 0, 0] }] }));
  const panelPart = {
    texture: 'a'.repeat(24),
    panel: {
      family: 'a_specmap_bump_detail',
      bump: true,
      detail: true,
      normal: 'b'.repeat(24),
      layer: 'c'.repeat(24),
      emission: [0, 0, 0],
      shine: [0.2, 0.3, 0.4],
      power: 20,
      frame: Buffer.from(new Float32Array([0, 0, 1, 1, 0, 0, -1, 0.2, 0.3]).buffer).toString('base64'),
    },
  };
  const geo = new THREE.BufferGeometry().setIndex([0, 0, 0]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0], 2));
  assert.equal(await portalPanelMesh(THREE, hd, panelPart, geo, async () => { throw new Error('net fail'); }, 2), undefined);

  // originalFixtureMesh guards missing THREE, prototype family, and non-array hue
  assert.equal(await originalFixtureMesh(null, hd, { fixture: { family: 'a_simple' } }, geo, () => tex, 0), undefined);
  assert.equal(await originalFixtureMesh(THREE, hd, { fixture: { family: 'toString' } }, geo, () => tex, 0), undefined);
  assert.equal(
    await originalFixtureMesh(
      THREE,
      hd,
      { fixture: { family: 'h_color2', bump: false, detail: false, emission: [0, 0, 0], shine: [0, 0, 0], hue: { 0: 0, 1: 1, length: 2 } } },
      geo,
      () => tex,
      0,
    ),
    undefined,
  );
  // Non-string frame with matching length must fail cleanly
  const badFramePart = {
    texture: 'a'.repeat(24),
    panel: { ...panelPart.panel, frame: Array(panelPart.panel.frame.length).fill('A') },
  };
  assert.equal(await portalPanelMesh(THREE, hd, badFramePart, geo, async () => tex, 2), undefined);
});

// ---------------------------------------------------------------------------
// 6. public/original-actor.js
// ---------------------------------------------------------------------------
test('F5-566: original-actor guards prototype phase lookup, missing THREE, dragonfly emissive NaN, and malformed orderBactaSheets', () => {
  const phase = { x: 'toString', raw: 0.5, keyDirection: [0, 1, 0], fog: [0.1, 0.1, 0.1] };
  const field = {
    sky: { planet: 'rori', family: 'mainswamp', phases: { noon: phase } },
    survey: { layers: { v: 1, lights: {} } },
  };
  assert.equal(exteriorActorData(field, phase, 280, false), undefined);
  assert.equal(createOriginalActorLighting(null), undefined);

  const c = createOriginalActorLighting(THREE, true);
  assert.ok(c.set({ lights: [{ kind: 'ambient', diffuse: [0.1, 0.1, 0.1], specular: [0, 0, 0] }] }));
  assert.equal(c.panel(null, null, null, null, null), undefined);
  assert.equal(c.sectional(null, null, null, null), undefined);
  assert.equal(c.portable(new THREE.Texture(), null, null, null), undefined);

  // Dragonfly plain() must reject missing/NaN emissive
  const extField = {
    sky: { planet: 'rori', family: 'mainswamp', phases: { noon: { x: 1, raw: 0.5, keyDirection: [0, 1, 0], fog: [0.1, 0.1, 0.1] } } },
    survey: { layers: { v: 2, lights: { 1: Array.from({ length: 7 }, () => [0.3, 0.3, 0.3]) } } },
  };
  assert.ok(c.setExterior(extField));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0], 3));
  geo.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(4), 4));
  geo.setAttribute('skinWeight', new THREE.Uint8BufferAttribute(new Uint8Array(4), 4, true));
  const flyPart = {
    lit: true,
    actor: {
      dragonfly: true,
      plain: true,
      exteriorOnly: true,
      family: 'a_spec',
      specular: [1, 1, 1],
      power: 10,
      emissive: [NaN, 0, 0],
    },
  };
  assert.equal(c.plain(flyPart, new THREE.Texture(), null, null, geo), null);

  // orderBactaSheets must handle null/non-array/malformed entries cleanly
  assert.equal(orderBactaSheets(null), false);
  assert.equal(orderBactaSheets([null, undefined, {}]), false);
  assert.equal(orderBactaSheets([null, null, null, null]), false);
  const badMesh = (defines, userData) => ({
    isMesh: true,
    material: {
      transparent: true,
      depthWrite: false,
      defines,
      userData,
      uniforms: { mainSheet: { value: new THREE.Texture() }, specSheet: { value: new THREE.Texture() } },
    },
    geometry: { index: { count: 87 }, computeBoundingSphere: () => {} },
  });
  assert.equal(
    orderBactaSheets([
      badMesh({ AK_CELL_GEL: 1, AK_CELL_BLEND: 1 }),
      badMesh({ AK_CELL_GLASS: 1, AK_CELL_BLEND: 1 }),
      {},
    ]),
    false,
  );
});

// ---------------------------------------------------------------------------
// 7. public/field.js
// ---------------------------------------------------------------------------
test('F5-566: fieldZone guards prototype lights lookup, non-finite shadowSize, empty/null maps, and disposes ground & flora resources', async () => {
  // Historical prototype lookup in survey.layers.lights must be rejected
  const protoPhase = validRoriPhase('toString', 0.3);
  const protoField = {
    maps: {},
    placements: [{}],
    survey: validRoriSurvey(1),
    sky: { planet: 'rori', phases: { noon: protoPhase, dusk: protoPhase, night: protoPhase, morning: protoPhase } },
  };
  await assert.rejects(
    fieldZone({
      field: protoField,
      profile: visualProfile('historical'),
      signal: new AbortController().signal,
      room: {},
      texture: async () => new THREE.Texture(),
      stockWaterMap: async () => new THREE.Texture(),
    }),
    /Historical sky, water, or light data unavailable/,
  );

  // treeMesh canopyNormals on empty geometry must not throw
  const emptyGeo = new THREE.BufferGeometry();
  const emptyTree = treeMesh(emptyGeo, { blend: true }, null, { canopyNormals: true, directionalShadows: false }, false);
  emptyTree.geometry.dispose();
  emptyTree.material.dispose();

  // Valid HD fieldZone with NaN shadowSize defaults to 2048 and disposes ground geometry/material
  const source = validDDSSheet();
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  const phase = validRoriPhase(64, 0.35);
  const field = {
    maps: { cloudTop: 'cloud' },
    species: {},
    placements: [{ kind: 'constructor', x: 0, y: 0, z: 0, yaw: 0 }],
    fixtures: { items: [null], attachments: undefined },
    survey: validRoriSurvey(2),
    sky: { planet: 'rori', phases: { noon: phase, dusk: phase, night: phase, morning: phase } },
  };
  const profile = { ...visualProfile('hd', 'high'), shadowSize: NaN };
  const zone = await fieldZone({
    field,
    scene,
    sun,
    hemi: new THREE.HemisphereLight(),
    ambient: new THREE.AmbientLight(),
    actorLights: { setEnvironment() {}, setExterior() {} },
    room: {},
    camera: new THREE.PerspectiveCamera(),
    renderer: { shadowMap: { enabled: false } },
    profile,
    signal: new AbortController().signal,
    texture: async () => new THREE.Texture(),
    resource: async () => source,
    ui() {},
    redraw() {},
    here: new THREE.Vector3(),
    time: { setAttribute() {} },
  });
  assert.equal(sun.shadow.mapSize.x, 2048);
  const ground = zone.root.children.find((x) => x.material?.name === 'Rori HD layers');
  assert.ok(ground);
  let groundGeoDisposed = 0;
  let groundMatDisposed = 0;
  ground.geometry.addEventListener('dispose', () => groundGeoDisposed++);
  ground.material.addEventListener('dispose', () => groundMatDisposed++);
  zone.update(NaN);
  zone.dispose();
  assert.equal(groundGeoDisposed, 1);
  assert.equal(groundMatDisposed, 1);
});

// ---------------------------------------------------------------------------
// 8. public/rori-radial.js
// ---------------------------------------------------------------------------
test('F5-566: buildRadial guards missing signal, prototype lights, out-of-range layer index, NaN camera/seconds, and cleans up on error', async () => {
  // Missing signal returns cleanly when survey is absent
  assert.equal(await buildRadial({ field: {}, profile: visualProfile('hd') }), undefined);

  // Out-of-range set.index throws Unsupported radial capture without leaking earlier batches
  const badSurvey = validRoriSurvey(2);
  badSurvey.radial.layers = [{ min: 0, max: 64, count: 1 }, { min: 100, max: 512, count: 1 }];
  badSurvey.radial.sets = [
    { ...badSurvey.radial.sets[0], index: 0 },
    { ...badSurvey.radial.sets[1], index: 99 },
  ];
  const group = new THREE.Group();
  const phase = validRoriPhase(64, 0.35);
  await assert.rejects(
    buildRadial({
      field: { survey: badSurvey, sky: { phases: { noon: phase, dusk: phase, night: phase, morning: phase } } },
      surface: null,
      camera: new THREE.PerspectiveCamera(),
      group,
      texture: async () => new THREE.Texture(),
      profile: visualProfile('hd'),
      signal: new AbortController().signal,
    }),
    /Invalid HD radial survey|Unsupported radial capture/,
  );
  assert.equal(group.children.length, 0);

  // Valid HD buildRadial: NaN eye/player/seconds and prototype setLight() must not throw or poison state
  const survey = validRoriSurvey(2);
  const okGroup = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const radial = await buildRadial({
    field: {
      survey,
      brush: { reference: 'bad-ref' },
      sky: { phases: { noon: phase, dusk: phase, night: phase, morning: phase } },
    },
    surface: null,
    camera,
    group: okGroup,
    texture: async () => new THREE.Texture(),
    profile: visualProfile('hd'),
    signal: new AbortController().signal,
  });
  assert.ok(radial);
  assert.doesNotThrow(() => radial.setLight({ x: 'toString', raw: 0.5, fog: [0.1, 0.1, 0.1] }));
  assert.doesNotThrow(() => radial.setLight({ x: 64, raw: 0.5, fog: [NaN, 0, 0] }));
  assert.doesNotThrow(() => radial.update(null, null, NaN));
  assert.doesNotThrow(() => radial.update({ position: new THREE.Vector3(NaN, 0, 0) }, new THREE.Vector3(0, 0, 0), Infinity));
  radial.dispose();
  radial.dispose();
  assert.equal(okGroup.children.length, 0);
});

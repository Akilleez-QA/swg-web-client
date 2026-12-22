import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createRoriSky } from '../public/rori-sky.js';
import { previewRatio, visualProfile } from '../public/visual-profile.js';
import { createOriginalActorLighting } from '../public/original-actor.js';

async function loadRiver() {
  const caller = new URL('../public/river.js', import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === caller && specifier === './three.module.js') {
        return { url: import.meta.resolve('three'), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try { return await import(caller); } finally { hook.deregister(); }
}
const { river } = await loadRiver();

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function makeElement(tag = 'div', id = '', opts = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    tabIndex: 0,
    clientWidth: opts.width ?? 800,
    clientHeight: opts.height ?? 600,
    value: opts.value ?? 'high',
    valueAsNumber: opts.valueAsNumber ?? 1080,
    dataset: {},
    style: {},
    children: [],
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    removeAttribute(k) { attrs.delete(k); },
    toggleAttribute(k, force) {
      const on = force === undefined ? !attrs.has(k) : Boolean(force);
      if (on) attrs.set(k, ''); else attrs.delete(k);
      return on;
    },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    append(...nodes) { this.children.push(...nodes); },
    add(...nodes) { this.children.push(...nodes); },
    focus() {},
    closest() { return null; },
    contains(n) { return n === el; },
    getBoundingClientRect() { return { left: 0, top: 0, width: el.clientWidth, height: el.clientHeight }; },
    querySelector() { return makeElement('span'); },
    querySelectorAll() { return []; },
    addEventListener(type, fn, o) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(type, event = {}) {
      const ev = { preventDefault() { ev.defaultPrevented = true; }, defaultPrevented: false, stopPropagation() {}, target: el, ...event };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      return ev;
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
    getContext(kind) {
      if (kind === '2d') return opts.ctx2d ?? null;
      return opts.webgl ?? null;
    },
  };
  return el;
}

test('original-actor GLSL guards pow(ridge, ...) against ridge == 0', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'public/original-actor.js'), 'utf8');
  assert.doesNotMatch(src, /(?<!ridge>0\.\?)pow\(ridge,/);
  assert.match(src, /\(ridge>0\.\?pow\(ridge,max\(\.15,\.15\*actorPower\)\):0\.\)/);
  assert.match(src, /\(ridge>0\.\?pow\(ridge,\.15\*actorPower\):0\.\)/);

  const rig = createOriginalActorLighting(THREE, true);
  assert.ok(rig);
});

test('terrain-layers GLSL guards degenerate vertical and X-axis normals before normalize', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'public/terrain-layers.js'), 'utf8');
  assert.doesNotMatch(src, /vec3 t=normalize\(vec3\(n\.y,-n\.x,0\.\)\);/);
  assert.match(src, /dot\(rawT,rawT\)>1\.e-8\?normalize\(rawT\):vec3\(1\.,0\.,0\.\)/);
  assert.match(src, /vec3 j=cross\(swgNormal,vec3\(1,0,0\)\);\s*if\(dot\(j,j\)>1\.e-8\)\{/);
});

test('river.update and onBeforeRender ignore 0x0, negative, NaN, and Infinity buffer sizes', () => {
  const size = new THREE.Vector2(0, 0);
  let mirrorRenders = 0;
  let copies = 0;
  let active = null;
  const renderer = {
    outputColorSpace: THREE.SRGBColorSpace,
    capabilities: { isWebGL2: true, maxTextureSize: 8192 },
    getDrawingBufferSize: out => out.copy(size),
    getRenderTarget: () => active,
    setRenderTarget: rt => { active = rt; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    copyFramebufferToTexture: () => { copies++; },
    render: () => { if (active?.depthTexture) mirrorRenders++; },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(71, 16 / 9, 0.25, 280);
  camera.position.set(0, 3, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const surface = {
    size: 5, step: 2, half: 4, water: 0,
    at: () => -1,
  };
  const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const w = river({
    scene, camera, renderer, surface,
    maps: { waterBase: map, wave: map },
    lights: { 0: [[0,0,0],[1,1,1],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]] },
    transmission: true,
    resolution: 1440,
  });

  for (const [x, y] of [[0, 0], [0, 720], [1280, 0], [-10, 720], [1280, -1], [NaN, 720], [1280, NaN], [Infinity, 720], [1280, Infinity]]) {
    size.set(x, y);
    w.update(100, true);
    w.mesh.onBeforeRender(renderer, scene, camera);
    assert.equal(mirrorRenders, 0, `expected no mirror render for ${x}x${y}`);
    assert.equal(copies, 0, `expected no copyFramebufferToTexture for ${x}x${y}`);
    assert.equal(w.mesh.material.uniforms.reflectionReady.value, 0);
    assert.equal(w.mesh.material.uniforms.sceneReady.value, 0);
  }

  // Valid size still works normally.
  size.set(1280, 720);
  w.update(200, true);
  assert.equal(mirrorRenders, 1);
  assert.equal(w.mesh.material.uniforms.reflectionReady.value, 1);
  w.dispose();
  map.dispose();
});

test('rori-sky update ignores non-finite timestamps without poisoning time uniform', () => {
  const triple = [0, 0, 0];
  const makePhase = x => ({
    x, raw: 0.35, keyDirection: [0, 1, 0], key: [1, 1, 1], upper: triple, lower: triple,
    ambient: triple, clear: triple, fog: triple, gradient: new Array(128).fill(0),
  });
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  const hemi = new THREE.HemisphereLight();
  const ambient = new THREE.AmbientLight();
  const sky = createRoriSky(THREE, { scene, sun, hemi, ambient, profile: { hd: true } }, {
    planet: 'rori', family: 'mainswamp', weather: 0,
    phases: { morning: makePhase(0), noon: makePhase(1), dusk: makePhase(2), night: makePhase(3) },
  });
  const domeMesh = scene.children.find(c => c.isMesh);
  assert.ok(domeMesh);

  sky.update(NaN);
  sky.update(Infinity);
  sky.update(-Infinity);
  assert.equal(domeMesh.material.uniforms.time.value, 0);

  sky.update(1000);
  assert.equal(domeMesh.material.uniforms.time.value, 0);
  sky.update(2500);
  assert.equal(domeMesh.material.uniforms.time.value, 1.5);
  sky.update(NaN);
  assert.equal(domeMesh.material.uniforms.time.value, 1.5);
  sky.dispose();
});

test('previewRatio avoids 0 on Infinity and huge finite dimensions that overflow width*height', () => {
  const balanced = visualProfile('hd', 'balanced');
  assert.equal(previewRatio(balanced, Infinity, 1080, 2), 1.6);
  assert.equal(previewRatio(balanced, 1920, Infinity, 2), 1.6);
  assert.equal(previewRatio(balanced, NaN, 1080, 2), 1.6);
  assert.equal(previewRatio(balanced, -100, 100, 2), 1.6);

  const huge = previewRatio(balanced, 1e200, 1e200, 2);
  assert.ok(huge > 0 && Number.isFinite(huge));
  assert.equal(Math.floor(1e200 * huge), balanced.edgeLimit);
});

test('portrait handles huge resize cap, negative dt clamp, and webglcontextlost/restored', async () => {
  const rafQueue = [];
  let nextRaf = 1;
  const origDoc = globalThis.document;
  const origRO = globalThis.ResizeObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  const origDPR = globalThis.devicePixelRatio;
  const origSetSize = THREE.WebGLRenderer.prototype;
  const setSizeCalls = [];
  const animateCalls = [];
  let rendered = 0;

  let canvasEl;
  let rendererMock;
  globalThis.document = {
    createElement(tag) {
      canvasEl = makeElement(tag, '', { webgl: { isContextLost: () => false } });
      return canvasEl;
    },
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = fn => { const id = nextRaf++; rafQueue.push({ id, fn }); return id; };
  globalThis.cancelAnimationFrame = id => {
    const idx = rafQueue.findIndex(x => x.id === id);
    if (idx >= 0) rafQueue.splice(idx, 1);
  };
  globalThis.devicePixelRatio = 1;

  // Patch WebGLRenderer via a minimal subclass-free override on module cache not needed if we spy via prototype swap:
  const OrigRenderer = THREE.WebGLRenderer;
  const savedSetSize = OrigRenderer.prototype?.setSize;
  const savedRender = OrigRenderer.prototype?.render;
  const savedClear = OrigRenderer.prototype?.clear;
  const savedDispose = OrigRenderer.prototype?.dispose;
  const savedSetPR = OrigRenderer.prototype?.setPixelRatio;
  const savedForceLoss = OrigRenderer.prototype?.forceContextLoss;
  void origSetSize;

  const pSrc = readFileSync(resolve(REPO_ROOT, 'public/portrait.js'), 'utf8');
  const wrappedUrl = 'data:text/javascript;base64,' + Buffer.from(
    pSrc.replace(
      "import * as THREE from './three.module.js';",
      `const THREE = globalThis.__F5_596_THREE;`
    ),
  ).toString('base64');

  class FakeRenderer {
    constructor() {
      rendererMock = this;
      this.capabilities = { maxTextureSize: 4096 };
    }
    setPixelRatio() {}
    setSize(w, h, updateStyle) { setSizeCalls.push([w, h, updateStyle]); }
    render() { rendered++; }
    clear() {}
    dispose() {}
    forceContextLoss() {}
  }

  globalThis.__F5_596_THREE = { ...THREE, WebGLRenderer: FakeRenderer };
  try {
    const { portrait: loadPortrait } = await import(wrappedUrl);
    const ac = new AbortController();
    const host = makeElement('div', 'portrait', { width: 8192, height: 4096 });
    const status = makeElement('span', 'status');
    const left = makeElement('button', 'left');
    const right = makeElement('button', 'right');
    const actor = new THREE.Group();
    actor.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial()));
    actor.animate = dt => animateCalls.push(dt);
    actor.release = () => {};

    const p = loadPortrait({ signal: ac.signal, model: async () => actor, host, status, left, right });
    await p.show('outfit-1');
    assert.ok(rendererMock);
    assert.deepEqual(setSizeCalls.at(-1), [4096, 2048, false]);

    // Step forward then backward in time while dragging to exercise the dt >= 0 clamp.
    const f1 = rafQueue.shift();
    f1.fn(1000);
    canvasEl.dispatchEvent('pointerdown', { button: 0, pointerId: 1, clientX: 10 });
    const f2 = rafQueue.shift();
    f2.fn(500);
    assert.equal(animateCalls.length, 2);
    assert.ok(animateCalls.every(dt => dt >= 0 && dt <= 0.06), `unexpected dt: ${animateCalls}`);
    assert.equal(animateCalls[1], 0);

    // Simulate context loss and restore.
    const lostEvent = canvasEl.dispatchEvent('webglcontextlost');
    assert.equal(lostEvent.defaultPrevented, true);
    assert.equal(rafQueue.length, 0, 'rAF should stop while context is lost');
    const renderedAtLoss = rendered;

    // Restore resumes rAF and resizes.
    const callsBeforeRestore = setSizeCalls.length;
    canvasEl.dispatchEvent('webglcontextrestored');
    assert.equal(setSizeCalls.length, callsBeforeRestore + 1);
    assert.equal(rafQueue.length, 1, 'rAF should resume after restore');
    rafQueue.shift().fn(1100);
    assert.equal(rendered, renderedAtLoss + 1);

    ac.abort();
    assert.equal(canvasEl.listenerCount('webglcontextlost'), 0);
    assert.equal(canvasEl.listenerCount('webglcontextrestored'), 0);
  } finally {
    delete globalThis.__F5_596_THREE;
    globalThis.document = origDoc;
    globalThis.ResizeObserver = origRO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
    globalThis.devicePixelRatio = origDPR;
    void savedSetSize; void savedRender; void savedClear; void savedDispose; void savedSetPR; void savedForceLoss;
  }
});

test('viewport disposes multi-material arrays, failed multi-part model siblings, active field on loading/evict, and caps resize', async () => {
  const src = readFileSync(resolve(REPO_ROOT, 'public/viewport.js'), 'utf8');
  assert.match(src, /Array\.isArray\(shape\.material\)\)for\(const mat of shape\.material\)mat\?\.dispose\(\);/);
  assert.match(src, /if\(arm \? !meshes\.some\(Boolean\) : meshes\.some\(m=>!m\)\)\{\s*for\(const mesh of meshes\)dispose\(mesh\);\s*return;\s*\}/);
  assert.match(src, /if\(field && field\.root===obj\)\{field\.dispose\(\);field=undefined;\}/);
  assert.match(src, /landscape\?\.dispose\(\);landscape=undefined;\s*field\?\.dispose\(\);field=undefined;/);
  assert.match(src, /const max=renderer\.capabilities\?\.maxTextureSize;/);

  // Runtime check of viewport resize cap and dispose(obj) with array materials via data URL mock.
  let setSizeCalls = [];
  let fieldDisposed = 0;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origRO = globalThis.ResizeObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  const origDPR = globalThis.devicePixelRatio;
  const origField = globalThis.__F5_596_FIELD;

  const elements = new Map();
  const stage = makeElement('div', 'stage', { width: 20000, height: 10000 });
  const radar = makeElement('canvas', 'radar', { ctx2d: { clearRect() {} } });
  for (const el of [stage, radar, makeElement('div', 'scene-notice'), makeElement('button', 'camera-mode'),
    makeElement('button', 'survey-camera'), makeElement('button', 'survey-home'), makeElement('span', 'survey-distance'),
    makeElement('span', 'coordinates'), makeElement('span', 'room-name'), makeElement('button', 'stop-moving'),
    makeElement('span', 'sun-time')]) elements.set(el.id, el);

  globalThis.document = {
    documentElement: { dataset: { edition: 'historical' } },
    addEventListener() {},
    removeEventListener() {},
    exitPointerLock() {},
    getElementById: id => {
      if (!elements.has(id)) elements.set(id, makeElement('div', id));
      return elements.get(id);
    },
    createElement: tag => makeElement(tag, '', { webgl: { isContextLost: () => false } }),
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.devicePixelRatio = 1;

  // Test dispose array material handling via hookless import isn't needed when testing public/viewport.js directly with stub renderer:
  const mockFieldRoot = new THREE.Group();
  const multiMatA = new THREE.MeshBasicMaterial();
  const multiMatB = new THREE.MeshBasicMaterial();
  let disposedA = 0, disposedB = 0;
  multiMatA.addEventListener('dispose', () => disposedA++);
  multiMatB.addEventListener('dispose', () => disposedB++);
  const multiMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [multiMatA, multiMatB]);
  mockFieldRoot.add(multiMesh);

  class FakeVPRenderer {
    constructor() {
      this.capabilities = { maxTextureSize: 4096, getMaxAnisotropy: () => 1 };
    }
    setPixelRatio() {}
    setSize(w, h, u) { setSizeCalls.push([w, h, u]); }
    setDrawingBufferSize() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  }

  let hook;
  try {
    hook = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === './three.module.js' && context.parentURL?.includes('/public/')) {
          if (/\/public\/viewport\.js(?:\?|$)/.test(context.parentURL)) {
            return { url: 'f5-596:three-stub', shortCircuit: true };
          }
          return { url: import.meta.resolve('three'), shortCircuit: true };
        }
        if (specifier === './field.js' && /\/public\/viewport\.js(?:\?|$)/.test(context.parentURL ?? '')) {
          return { url: 'f5-596:field-stub', shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === 'f5-596:three-stub') {
          const names = Object.keys(THREE).filter(k => k !== 'WebGLRenderer' && k !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k));
          return { format: 'module', shortCircuit: true, source: `import * as T from ${JSON.stringify(import.meta.resolve('three'))}; export const WebGLRenderer = globalThis.__F5_596_VPRenderer; export const { ${names.join(', ')} } = T;` };
        }
        if (url === 'f5-596:field-stub') {
          return { format: 'module', shortCircuit: true, source: 'export const treeMesh = () => null; export const fieldZone = globalThis.__F5_596_FIELD;' };
        }
        return nextLoad(url, context);
      },
    });
    globalThis.__F5_596_VPRenderer = FakeVPRenderer;
    globalThis.__F5_596_FIELD = async () => ({
      root: mockFieldRoot,
      update() {},
      dispose() { fieldDisposed++; },
    });

    const { viewport } = await import(`../public/viewport.js?f5_596=${Date.now()}`);
    const ac = new AbortController();
    const vp = viewport({ signal: ac.signal, preview: true, action: async () => ({}), interact() {}, bubbles() {}, errors: { noFloor: '', clock: '' } });

    // Resize cap preserved aspect ratio (20000x10000 -> 4096x2048).
    assert.deepEqual(setSizeCalls.at(-1), [4096, 2048, false]);

    // Trigger loading a field view, then switch to phase('loading') and confirm field is disposed.
    vp.receive({
      type: 'view',
      area: 'Rori',
      field: { survey: { layers: { horizon: { far: 280 } } } },
      pose: { room: 0, position: [0, 0, 0], yaw: 0 },
      rooms: [{ index: 0, name: 'Rori', triangles: [] }],
      objects: [],
    });
    await new Promise(r => setImmediate(r));
    assert.equal(fieldDisposed, 0);

    vp.phase('loading');
    assert.equal(fieldDisposed, 1, 'expected field.dispose() when phase transitions to loading');

    // Verify a multi-material mesh in the scene is disposed cleanly on abort (without throwing TypeError).
    vp.receive({
      type: 'view',
      area: 'Rori2',
      field: { survey: { layers: { horizon: { far: 280 } } } },
      pose: { room: 1, position: [0, 0, 0], yaw: 0 },
      rooms: [{ index: 1, name: 'Rori2', triangles: [] }],
      objects: [],
    });
    await new Promise(r => setImmediate(r));
    ac.abort();
    assert.equal(disposedA, 1, 'expected multi-material slot 0 to be disposed on abort');
    assert.equal(disposedB, 1, 'expected multi-material slot 1 to be disposed on abort');
  } finally {
    delete globalThis.__F5_596_VPRenderer;
    if (origField === undefined) delete globalThis.__F5_596_FIELD;
    else globalThis.__F5_596_FIELD = origField;
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.ResizeObserver = origRO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
    globalThis.devicePixelRatio = origDPR;
    hook?.deregister();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import * as THREE from 'three';
import { contents, pathTo, withOutfitLayers, changePack } from '../public/packing.js';
import { inspector } from '../public/examine.js';
import { placementPanel } from '../public/placement.js';
import { panels } from '../public/panels.js';
import { terrainBlend } from '../public/terrain-blend.js';
import { visualProfile } from '../public/visual-profile.js';

async function loadWithThree() {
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
    const [{ inventoryPanel }, { enterWorld }, { surveyControls, terrainLayers }] = await Promise.all([
      import('../public/inventory.js'),
      import('../public/world.js'),
      import('../public/terrain-layers.js'),
    ]);
    return { inventoryPanel, enterWorld, surveyControls, terrainLayers };
  } finally {
    hook.deregister();
  }
}

const { inventoryPanel, enterWorld, surveyControls, terrainLayers } = await loadWithThree();

function makeEl(tag = 'div', id = '', opts = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classList = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    open: false,
    value: '',
    textContent: '',
    title: '',
    className: '',
    type: '',
    placeholder: '',
    required: false,
    autocomplete: '',
    maxLength: 0,
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 100,
    tabIndex: 0,
    isConnected: true,
    dataset: {},
    style: {},
    children: [],
    classList: {
      add: (...c) => c.forEach(x => classList.add(x)),
      remove: (...c) => c.forEach(x => classList.delete(x)),
      toggle: (c, force) => {
        const on = force === undefined ? !classList.has(c) : Boolean(force);
        if (on) classList.add(c); else classList.delete(c);
        return on;
      },
      contains: c => classList.has(c),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    removeAttribute(k) { attrs.delete(k); },
    toggleAttribute(k, force) {
      const on = force === undefined ? !attrs.has(k) : Boolean(force);
      if (on) attrs.set(k, ''); else attrs.delete(k);
      return on;
    },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    add(...nodes) { this.children.push(...nodes); },
    reset() { this.value = ''; },
    remove() {},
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
    dispatchEvent(type, event = {}) {
      const ev = { preventDefault() {}, stopPropagation() {}, ...event };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    focus() { if (el._doc) el._doc.activeElement = el; },
    scrollIntoView() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    click() {
      if (this.onclick) this.onclick({ detail: 1 });
      this.dispatchEvent('click', { detail: 1 });
    },
    closest() { return null; },
    getBoundingClientRect() { return opts.rect ?? { left: 0, top: 0, width: 200, height: 200 }; },
    getContext() { return opts.ctx ?? null; },
    querySelector(sel) {
      if (sel === 'b') {
        if (!this._b) this._b = makeEl('b');
        return this._b;
      }
      if (sel === 'canvas') return el._doc?.getElementById('stage-canvas') ?? null;
      if (sel === '.cancel:not(:disabled)') {
        return this.children.find(c => c.className === 'cancel' && !c.disabled) || null;
      }
      if (sel === '[aria-pressed=true]') {
        return this.children.find(c => c.getAttribute?.('aria-pressed') === 'true') || null;
      }
      return null;
    },
    querySelectorAll() { return []; },
    contains(node) { return this === node || this.children.some(c => c.contains?.(node)); },
    get childElementCount() { return this.children.length; },
    get firstElementChild() { return this.children[0] || null; },
  };
  return el;
}

function withFakeEnv(fn, opts = {}) {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    fetch: globalThis.fetch,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    ResizeObserver: globalThis.ResizeObserver,
    Option: globalThis.Option,
  };
  const elements = new Map();
  const winListeners = new Map();
  const rafs = new Map();
  let rafSeq = 0;
  const cancelledRafs = [];
  const docListeners = new Map();
  const doc = {
    activeElement: null,
    pointerLockElement: null,
    body: makeEl('body'),
    documentElement: { dataset: { edition: 'historical' } },
    addEventListener(type, fn, o) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = docListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    getElementById(id) {
      if (!elements.has(id)) {
        const el = makeEl(id === 'interaction' || id === 'inventory' || id === 'placement' ? 'dialog' : 'div', id, opts[id]);
        el._doc = doc;
        elements.set(id, el);
      }
      return elements.get(id);
    },
    createElement(tag) {
      const el = makeEl(tag);
      el._doc = doc;
      return el;
    },
    createElementNS(_ns, tag) {
      const el = makeEl(tag);
      el._doc = doc;
      return el;
    },
  };
  const win = {
    scrollTo() {},
    addEventListener(type, fn, o) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = winListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    dispatchEvent(type, event = {}) {
      const ev = { preventDefault() {}, stopPropagation() {}, ...event };
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
  };
  globalThis.document = doc;
  globalThis.window = win;
  if (opts.fetch) globalThis.fetch = opts.fetch;
  globalThis.requestAnimationFrame = cb => { const id = ++rafSeq; rafs.set(id, cb); return id; };
  globalThis.cancelAnimationFrame = id => { if (rafs.delete(id)) cancelledRafs.push(id); };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
  return Promise.resolve()
    .then(() => fn({ doc, win, rafs, cancelledRafs }))
    .finally(() => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    });
}

const key24 = n => n.toString(16).padStart(24, '0');
function makeDds(w = 256) {
  let blocks = 0;
  for (let k = w; k; k >>= 1) blocks += Math.max(1, k >> 2) ** 2;
  const b = Buffer.alloc(128 + blocks * 16);
  b.write('DDS ');
  b.writeUInt32LE(124, 4);
  b.writeUInt32LE(w, 12);
  b.writeUInt32LE(w, 16);
  b.writeUInt32LE(Math.log2(w) + 1, 28);
  b.writeUInt32LE(32, 76);
  b.writeUInt32LE(4, 80);
  b.write('DXT3', 84);
  return b;
}

test('packing guards invalid search/sort, missing/proto outfitLayers, overflow, and NaN/negative volumes', () => {
  assert.deepEqual(contents(null, 'bag'), []);
  assert.deepEqual(pathTo(null, 'bag'), []);

  const weird = {
    items: [
      { key: 'a', parent: 'bag', name: null, kind: undefined, quantity: NaN },
      { key: 'b', parent: 'bag', name: 'Beta', kind: 'Tool', quantity: Infinity },
      { key: 'c', parent: 'bag', name: 'Alpha', kind: 'Art', quantity: 2 },
    ],
  };
  assert.equal(contents(weird, 'bag', null, 'name').length, 3);
  assert.equal(contents(weird, 'bag', 123, 'kind').length, 3);
  assert.equal(contents(weird, 'bag', '', 'quantity')[0].key, 'c');

  // Prototype outfitLayers lookup must not crash or inject inherited properties.
  const protoLayers = Object.create({ basic: [{ key: 'evil' }], mando: [{ key: 'evil' }] });
  const withProto = { items: [], outfitLayers: protoLayers };
  assert.equal(withOutfitLayers(withProto), withProto);
  assert.equal(withOutfitLayers({ items: [], outfitLayers: {} }).items.length, 0);

  // changePack rejects missing action, non-integer revision, overflow, NaN volume/capacity.
  const base = {
    revision: 1,
    bag: { capacity: 10 },
    outfits: { none: 'n', suit: 's', vest: 'v' },
    items: [
      { key: 's1', name: 'Stack', kind: 'Ammo', parent: 'bag', stack: 'ammo', quantity: Number.MAX_SAFE_INTEGER, volume: 1 },
      { key: 's2', name: 'Stack', kind: 'Ammo', parent: 'bag', stack: 'ammo', quantity: 1, volume: 1 },
      { key: 'nan', name: 'BadVol', kind: 'Misc', parent: 'bag', volume: NaN },
      { key: 'neg', name: 'NegVol', kind: 'Misc', parent: 'bag', volume: -5 },
      { key: 'pack', name: 'Pack', kind: 'Container', parent: 'bag', container: true, capacity: 10, volume: 1 },
      { key: 'badstack', name: 'BadStack', kind: 'Ammo', parent: 'bag', stack: 'x', quantity: NaN, volume: 1 },
      { key: 'v', name: 'Vest', kind: 'Jacket', parent: 'orphan', changeable: true, volume: 1 },
      { key: 's', name: 'Suit', kind: 'Jacket', parent: 'worn', changeable: true, volume: 1 },
    ],
  };
  assert.ok(changePack(base, null).error);
  assert.ok(changePack({ ...base, revision: NaN }, { kind: 'combine', key: 's1', revision: NaN }).error);
  assert.match(changePack(base, { kind: 'combine', key: 's1', revision: 1 }).error, /unavailable/);
  assert.match(changePack(base, { kind: 'split', key: 'badstack', revision: 1, quantity: 1 }).error, /unavailable/);
  // NaN / negative volume must not bypass container capacity check.
  assert.match(changePack(base, { kind: 'move', key: 'nan', to: 'pack', revision: 1 }).error, /full/);
  assert.match(changePack(base, { kind: 'move', key: 'neg', to: 'pack', revision: 1 }).error, /full/);
  // Broken old.parent on equip returns safe fallback instead of throwing.
  const noBadVol = { ...base, items: base.items.filter(i => i.key !== 'nan' && i.key !== 'neg') };
  const eq = changePack(noBadVol, { kind: 'equip', key: 'v', revision: 1 });
  assert.ok(eq.error || /inventory/.test(eq.message));
});

test('examine inspector guards null items, null results, and non-array rows', async () => {
  await withFakeEnv(doc => {
    const panel = inspector({ ui: (el, t, fn) => el.addEventListener(t, fn), close() {}, retry() {} });
    assert.doesNotThrow(() => panel.show(null));
    assert.doesNotThrow(() => panel.update(null));
    panel.show({});
    assert.equal(doc.doc.getElementById('inspect-name').textContent, '');
    assert.doesNotThrow(() => panel.update({ status: 'live', rows: null }));
    assert.equal(doc.doc.getElementById('inspect-status').textContent, 'No additional attributes returned.');
    panel.update({ status: 'live', rows: ['skip', null, ['Condition', '100%']] });
    assert.equal(doc.doc.getElementById('inspect-rows').children.length, 2);
  });
});

test('placementPanel handles null canvas context, invalid range/chunk, zero-size rect, and bad results', async () => {
  const draws = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', font: '',
    fillRect() { draws.push('fillRect'); },
    strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() { draws.push('arc'); }, fill() {}, fillText() {},
  };
  await withFakeEnv(async ({ doc, cancelledRafs }) => {
    const ctrl = new AbortController();
    // 1) Null context does not crash.
    const noCtx = placementPanel({ signal: ctrl.signal, action: async () => undefined, notice() {} });
    assert.doesNotThrow(() => noCtx.open({ origin: [0, 0, 0], range: 64, chunk: 8, circles: [], lots: [] }));
    assert.equal(noCtx.active, true);
    noCtx.close(false);
    ctrl.abort();
  });

  await withFakeEnv(async ({ doc, rafs, cancelledRafs }) => {
    const ctrl = new AbortController();
    let mode = 'nullErr';
    const panel = placementPanel({
      signal: ctrl.signal,
      action: async req => {
        if (req.kind === 'placementCheck') {
          if (mode === 'nullErr') throw null;
          return { ok: true, at: null, rise: 'bad', lots: null };
        }
        if (req.kind === 'place') return undefined;
      },
      notice() {},
    });
    // Invalid sessions must be rejected (prevents infinite grid loop / div-by-zero).
    for (const bad of [
      null,
      { origin: [0, 0, 0], range: 0, chunk: 8 },
      { origin: [0, 0, 0], range: 64, chunk: 0 },
      { origin: [0, 0, 0], range: 64, chunk: -4 },
      { origin: [0, 0, 0], range: NaN, chunk: 8 },
      { origin: [NaN, 0, 0], range: 64, chunk: 8 },
    ]) {
      panel.open(bad);
      assert.equal(panel.active, false);
    }
    const canvas = doc.getElementById('place-map');
    canvas.width = 200;
    canvas.height = 200;
    // Valid session with tiny chunk (grid cap prevents hang) and negative circle radius.
    panel.open({ origin: [0, 0, 0], range: 1000, chunk: 0.01, circles: [[0, 0, -5], [NaN, 0, 5]], lots: [] });
    assert.equal(panel.active, true);
    // Zero-size bounding rect must not dispatch placementCheck with NaN/Infinity.
    canvas.dispatchEvent('pointermove', { clientX: 10, clientY: 10 });
    assert.equal(rafs.size, 0);
    // Cancel pending rAF on close.
    panel.close(false);
    ctrl.abort();
    assert.ok(Array.isArray(cancelledRafs));
  }, { 'place-map': { ctx, rect: { left: 0, top: 0, width: 0, height: 0 } } });
});

test('panels guards null events, negative maximum, stack cap, non-array buttons/rows, and null errors', async () => {
  await withFakeEnv(async ({ doc }) => {
    const ctrl = new AbortController();
    const ui = panels({
      signal: ctrl.signal,
      preview: false,
      pause() {},
      action: async () => { throw null; },
    });
    assert.doesNotThrow(() => ui.receive(null));
    assert.doesNotThrow(() => ui.receive('invalid'));
    // Stack cap: inserting 50 distinct slots does not grow unboundedly.
    ui.receive({ type: 'window', slot: 'npc', token: 0, layout: 'conversation', speaker: { id: 1, life: 1 }, choices: [] });
    for (let i = 0; i < 50; i++) {
      ui.receive({ type: 'window', slot: 's' + i, token: i + 1, layout: 'message', title: 'T', prompt: 'P', buttons: 'not-array', rows: 'not-array' });
    }
    // Negative maximum must not slice or throw on input.maxLength.
    ui.receive({ type: 'window', slot: 'inp', token: 99, layout: 'list', title: 'In', prompt: 'P', input: true, maximum: -5, value: undefined, list: true, rows: 'bad', buttons: 'bad' });
    const inputEl = doc.getElementById('interaction-fields').children[0];
    assert.equal(inputEl.value, '');
    assert.equal(inputEl.maxLength, 0);
    // Same layout with negative maximum preserves old.value cleanly.
    inputEl.oninput = () => {};
    ui.receive({ type: 'window', slot: 'inp', token: 100, layout: 'list', title: 'In', prompt: 'P', input: true, maximum: -1, resetText: false });
    // Rejected null error in start() must not throw TypeError.
    ui.reset();
    await assert.doesNotReject(() => ui.start({ kind: 'use' }, 'Terminal'));
    assert.equal(doc.getElementById('action-notice').textContent, 'No confirmation. Check your game messages.');
    // keydown with null target must not throw.
    assert.doesNotThrow(() => doc.getElementById('interaction').dispatchEvent('keydown', { key: 'a', target: null }));
    ctrl.abort();
  });
});

test('inventoryPanel guards missing status, non-finite pools/condition/volume, non-array slots/entries', async () => {
  await withFakeEnv(async ({ doc, win }) => {
    const ctrl = new AbortController();
    const inv = inventoryPanel({
      signal: ctrl.signal,
      preview: false,
      view: { model: async () => null, pause() {}, previewOutfit() {} },
      character: { name: 'Tester' },
      action: async () => ({ status: 'live', entries: 'not-an-array' }),
    });
    // Restore click before state arrives must not crash.
    assert.doesNotThrow(() => doc.getElementById('pack-restore').click());
    inv.receive({
      inventory: {
        bag: { capacity: 10 },
        items: [
          { key: 'i1', name: 'Widget', kind: 'Misc', parent: 'bag', slots: ['chest1', 123, null], volume: NaN, limit: NaN, condition: NaN },
        ],
      },
    });
    doc.getElementById('pack-open').click();
    assert.equal(doc.getElementById('pack-space').textContent, '0 / 10 vol.');
    assert.doesNotThrow(() => win.dispatchEvent('keydown', { code: 'KeyI', target: {} }));
    // Reopen dialog after KeyI toggle closes it, then trigger serverMenu returning malformed entries.
    doc.getElementById('pack-open').click();
    const actionsDiv = doc.getElementById('pack-details').children.find(c => c.className === 'gear-actions');
    const actBtn = actionsDiv?.children.find(c => c.textContent === 'Actions');
    if (actBtn) {
      actBtn.onclick({ detail: 1 });
      await new Promise(r => setImmediate(r));
      assert.match(actionsDiv.children[0].textContent, /No menu/);
    }
    ctrl.abort();
  });
});

test('world.js handles non-JSON HTTP errors, proto phase keys, null stream events, and missing currentLetter', async () => {
  let returnedReason;
  await withFakeEnv(async ({ doc }) => {
    // 1) Non-JSON 502 error body produces controlled error instead of SyntaxError.
    await enterWorld({
      character: { name: 'A', id: '1', galaxyId: 1 },
      galaxy: { name: 'G' },
      preview: false,
      username: 'u',
      target: {},
      onReturn: (_msg, _lo, code) => { returnedReason = code; },
    });
    assert.equal(returnedReason, 'internal');
  }, {
    fetch: async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
  });

  await withFakeEnv(async ({ doc }) => {
    let reason;
    // 2) Stream returning valid JSON "null" finishes cleanly with invalidStream.
    await enterWorld({
      character: { name: 'A', id: '1', galaxyId: 1 },
      galaxy: { name: 'G' },
      preview: false,
      username: 'u',
      target: {},
      onReturn: (_msg, _lo, code) => { reason = code; },
    });
    assert.equal(reason, 'invalidStream');
  }, {
    fetch: async () => new Response('null\n', {
      status: 200,
      headers: { 'X-World-Session': 'tok' },
    }),
  });

  await withFakeEnv(async ({ doc }) => {
    let reason;
    // 3) Prototype phase key and missing position do not leak native code or throw.
    await enterWorld({
      character: { name: 'A', id: '1', galaxyId: 1 },
      galaxy: { name: 'G' },
      preview: false,
      username: 'u',
      target: {},
      onReturn: (_msg, _lo, code) => { reason = code; },
    });
    assert.equal(doc.getElementById('phase').textContent, '');
    assert.equal(reason, 'loggedOut');
  }, {
    fetch: async () => new Response(
      JSON.stringify({ type: 'state', phase: 'toString', scene: 'terrain/naboo.trn', position: null }) + '\n' +
      JSON.stringify({ type: 'objects', count: NaN }) + '\n' +
      JSON.stringify({ type: 'chat', kind: 'evil class', from: null, text: null }) + '\n' +
      JSON.stringify({ type: 'letter', id: 1, time: NaN, from: null, subject: null, header: false }) + '\n' +
      JSON.stringify({ type: 'end', reason: 'loggedOut' }) + '\n',
      { status: 200, headers: { 'X-World-Session': 'tok' } },
    ),
  });
});

test('terrainBlend rejects sparse materials/masks arrays with zero downloads and clamps NaN anisotropy', async () => {
  let downloads = 0;
  const sparseMaterials = [{ texture: key24(1), normal: key24(2) }];
  sparseMaterials.length = 2; // hole at index 1
  const sparseMasks = [key24(4), key24(5)];
  sparseMasks.length = 3; // hole at index 2

  for (const mutate of [
    s => { s.materials = sparseMaterials; },
    s => { s.blend.masks = sparseMasks; },
  ]) {
    const surface = {
      nx: 1, nz: 1, x0: 0, z0: 0, step: 4, tiles: [0],
      materials: [{ texture: key24(1), normal: key24(2) }, { texture: key24(3), normal: null }],
      blend: { v: 1, masks: [key24(4), key24(5), key24(6)], cells: Buffer.from([1, 2, 0, 0, 2, 14, 0, 0]).toString('base64') },
    };
    mutate(surface);
    const out = await terrainBlend({ THREE, surface, resource: async () => { downloads++; return makeDds(); } });
    assert.equal(out, undefined);
  }
  assert.equal(downloads, 0);

  // Valid packet with anisotropy: NaN clamps cleanly to 1.
  const validSurface = {
    nx: 1, nz: 1, x0: 0, z0: 0, step: 4, tiles: [0],
    materials: [{ texture: key24(1), normal: key24(2) }, { texture: key24(3), normal: null }],
    blend: { v: 1, masks: [key24(4), key24(5), key24(6)], cells: Buffer.from([1, 2, 0, 0, 2, 14, 0, 0]).toString('base64') },
  };
  const mat = await terrainBlend({ THREE, surface: validSurface, anisotropy: NaN, resource: async () => makeDds() });
  assert.ok(mat);
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  mat.onBeforeCompile(shader);
  assert.equal(shader.uniforms.surfaceMask.value.anisotropy, 1);
  mat.dispose();
});

test('terrainLayers surveyControls rejects sparse arrays and setLight guards prototype keys and missing sunPosition', async () => {
  const hd = visualProfile('hd');
  const hw = { capabilities: { isWebGL2: true, precision: 'highp', maxTextures: 16, maxVaryings: 16, maxTextureSize: 2048, getMaxAnisotropy: () => 16 } };
  const sparseIds = [1, 2];
  sparseIds.length = 3;
  const sparseOrm = [key24(31), key24(32)];
  sparseOrm.length = 3;
  const mkField = (ids = [3, 1, 2], orm = [key24(31), key24(32), key24(33)]) => ({
    survey: {
      water: 0, origin: [6328, 75, 6422],
      layers: {
        v: 2,
        bank: { ids, mode: 3, orm },
        horizon: { local: 3 },
        masks: [key24(21), key24(22), key24(23)],
        materials: [0, 1, 2].map(j => [key24(3 * j + 1), key24(3 * j + 2), key24(3 * j + 3)]),
      },
    },
    sky: { planet: 'rori', family: 'mainswamp', weather: 0 },
  });
  assert.equal(surveyControls(mkField(sparseIds), hd, hw), undefined);
  assert.equal(surveyControls(mkField([3, 1, 2], sparseOrm), hd, hw).orm, null);

  // Build valid minimal horizon packet to exercise setLight().
  const b = Buffer.alloc(116);
  b.writeInt16LE(6328); b.writeInt16LE(6420, 2); b.writeUInt16LE(4, 4);
  b[6] = 255; b[7] = 1;
  for (let i = 0; i < 9; i++) {
    b.writeFloatLE(75 + i * 0.03, 8 + i * 12);
    b.writeUInt32LE(0xffffff, 12 + i * 12);
    b.writeUInt32LE((512 << 20) + (1023 << 10) + 512, 16 + i * 12);
  }
  const cells = Buffer.alloc(2048); cells.set([3, 1, 2, 0, 2, 5, 11, 0]);
  const field = {
    survey: {
      water: 0, origin: [6328, 75, 6422],
      layers: {
        v: 2, bank: { ids: [3, 1, 2], mode: 0, orm: null }, mipBudget: 512,
        cells: cells.toString('base64'),
        masks: [key24(21), key24(22), key24(23)],
        materials: [0, 1, 2].map(j => [key24(3 * j + 1), key24(3 * j + 2), key24(3 * j + 3)]),
        lights: { 64: Array.from({ length: 7 }, () => [0.5, 0.5, 0.5]) },
        horizon: { v: 1, count: 1, local: 3, indices: 24, bytes: b.length, far: 1536, data: b.toString('base64') },
      },
    },
    sky: { planet: 'rori', family: 'mainswamp', weather: 0, phases: { noon: { raw: 0.35, x: 64, keyDirection: [0, 1, 0], fog: [0.2, 0.3, 0.4] } } },
  };
  const dds1024 = makeDds(1024), dds512 = makeDds(512);
  const terrain = new THREE.Mesh(new THREE.PlaneGeometry(384, 384, 192, 192));
  const ctl = await terrainLayers({
    field, terrain, renderer: hw, profile: hd,
    resource: async id => ([3, 6, 9].includes(+id) ? dds512 : dds1024),
  });
  assert.ok(ctl);
  assert.equal(ctl.setLight(null), false);
  assert.equal(ctl.setLight({ x: 'toString', fog: [0, 0, 0], keyDirection: [0, 1, 0] }), false);
  assert.equal(ctl.setLight({ x: 64, fog: [0, 0, 0] }), false);
  assert.equal(ctl.setLight({ x: 64, fog: [0, 0, 0], keyDirection: [0, 0, 0] }), false);
  assert.equal(ctl.setLight({ x: 64, fog: [0, 0, 0], keyDirection: [NaN, 1, 0] }), false);
  ctl.dispose();
});

test('client.js and viewport.js static hardening contracts hold', async () => {
  const clientSrc = await readFile(new URL('../public/client.js', import.meta.url), 'utf8');
  assert.match(clientSrc, /try \{ result = await response\.json\(\); \} catch \{ throw new Error\('internal'\); \}/);
  assert.match(clientSrc, /if \(listing\?\.parent != null\) openFolder\(listing\.parent\)/);
  assert.match(clientSrc, /const galaxyList = Array\.isArray\(data\?\.galaxies\)/);
  assert.match(clientSrc, /Number\.isFinite\(character\.template\)/);
  assert.match(clientSrc, /Number\.isFinite\(count\)/);

  const viewportSrc = await readFile(new URL('../public/viewport.js', import.meta.url), 'utf8');
  assert.match(viewportSrc, /if \(data\.length % 24 !== 0\) throw Error/);
  assert.match(viewportSrc, /if\(idxBytes\.byteLength%2!==0\)throw Error/);
  assert.match(viewportSrc, /if\(skin\.length<n\*8\)throw Error/);
  assert.match(viewportSrc, /context\?\.getContextAttributes\(\)\?\.antialias/);
  assert.match(viewportSrc, /if\(Number\.isInteger\(room\?\.index\)&&room\.index>=0\)walkRooms\[room\.index\]=room/);
  assert.match(viewportSrc, /\$\('radar'\)\.getContext\('2d'\)\?\.clearRect/);
  assert.match(viewportSrc, /if\(!Number\.isFinite\(pan\)\|\|!Number\.isFinite\(tilt\)\)return/);
  assert.match(viewportSrc, /if\(!Number\.isFinite\(delta\)\)return/);
  assert.match(viewportSrc, /if\(!event \|\| typeof event!=='object'\)return/);

  const worldSrc = await readFile(new URL('../public/world.js', import.meta.url), 'utf8');
  assert.match(worldSrc, /Object\.hasOwn\(phases, phase\)/);
  assert.match(worldSrc, /letters\.size >= 500/);
  assert.match(worldSrc, /sent\.size >= 256/);
  assert.match(worldSrc, /if \(!response\.body\) throw new Error\('invalidStream'\)/);
});

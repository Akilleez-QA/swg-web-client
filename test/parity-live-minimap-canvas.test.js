import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WORLD_HALF_EXTENT,
  projectWorldToMap,
  unprojectMapToWorld,
  hitTestMarker,
  createMinimapRuntime,
} from '../lib/parity/live-minimap-canvas.js';
import { mountMinimapPanel } from '../public/parity-minimap-canvas.js';
import { createGalaxyRuntime } from '../lib/parity/live-galaxy.js';
import { createSpaceRuntime } from '../lib/parity/live-space.js';
import { encodeShipUpdateTransformMessage } from '../lib/parity/space-messages.js';
import { ParityWorldSession } from '../lib/parity/world-bridge.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDocument({ withCanvas2d = false } = {}) {
  const ctxCalls = [];

  function makeMockCtx() {
    return {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      clearRect: (...args) => ctxCalls.push(['clearRect', ...args]),
      fillRect: (...args) => ctxCalls.push(['fillRect', ...args]),
      beginPath: () => ctxCalls.push(['beginPath']),
      closePath: () => ctxCalls.push(['closePath']),
      moveTo: (...args) => ctxCalls.push(['moveTo', ...args]),
      lineTo: (...args) => ctxCalls.push(['lineTo', ...args]),
      arc: (...args) => ctxCalls.push(['arc', ...args]),
      stroke: () => ctxCalls.push(['stroke']),
      fill: () => ctxCalls.push(['fill']),
    };
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = doc;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.width = 0;
      this.height = 0;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._ctx = withCanvas2d && this.tagName === 'CANVAS' ? makeMockCtx() : null;
    }
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
    getContext(kind) { return kind === '2d' ? this._ctx : null; }
    getBoundingClientRect() { return { left: 10, top: 20, width: this.width, height: this.height }; }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(type, extra = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn({ type, target: this, ...extra });
    }
    listenerCount(type) {
      return this._listeners.get(type)?.size ?? 0;
    }
    totalListeners() {
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      for (const child of this.children) total += child.totalListeners();
      return total;
    }
    queryAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const c of this.children) c.queryAll(predicate, out);
      return out;
    }
    queryOne(predicate) {
      return this.queryAll(predicate)[0] ?? null;
    }
  }

  const doc = {
    createElement(tag) { return new MockElement(tag); },
    ctxCalls,
  };
  return doc;
}

test('WORLD_HALF_EXTENT and exact project/unproject round-trip across modes and headings', () => {
  assert.equal(WORLD_HALF_EXTENT, 8192);

  const views = [
    { width: 256, height: 256, centerX: 0, centerZ: 0, zoom: 1, mode: 'planet' },
    { width: 512, height: 320, centerX: 3528, centerZ: -4804, zoom: 8, mode: 'planet' },
    { width: 300, height: 300, centerX: 120, centerZ: -450, zoom: 4, mode: 'groundRadar', headingRad: 0 },
    { width: 300, height: 300, centerX: 120, centerZ: -450, zoom: 4, mode: 'groundRadar', headingRad: Math.PI / 2 },
    { width: 300, height: 300, centerX: 120, centerZ: -450, zoom: 4, mode: 'groundRadar', headingRad: -Math.PI / 3 },
    { width: 300, height: 300, centerX: 120, centerZ: -450, zoom: 4, mode: 'groundRadar', headingRad: Math.PI },
    { width: 256, height: 256, centerX: 0, centerZ: 0, zoom: 2, mode: 'spaceRadar', range: 4096 },
  ];

  const points = [
    [0, 0],
    [8192, 8192],
    [-8192, -8192],
    [3528, -4804],
    [-1234.5, 6789.25],
  ];

  for (const view of views) {
    for (const [wx, wz] of points) {
      const projected = projectWorldToMap(wx, wz, view);
      assert.ok(projected, `Expected projection for (${wx}, ${wz}) in ${view.mode}`);
      const back = unprojectMapToWorld(projected.px, projected.py, view);
      assert.ok(back, `Expected unprojection for (${projected.px}, ${projected.py})`);
      assert.ok(Math.abs(back.x - wx) < 1e-6, `x drift ${back.x} vs ${wx}`);
      assert.ok(Math.abs(back.z - wz) < 1e-6, `z drift ${back.z} vs ${wz}`);
    }
  }

  // +Z is North (smaller py), +X is East (larger px)
  const north = projectWorldToMap(0, 1000, { width: 256, height: 256, mode: 'planet' });
  const east = projectWorldToMap(1000, 0, { width: 256, height: 256, mode: 'planet' });
  assert.ok(north.py < 128);
  assert.ok(east.px > 128);

  // Heading-relative groundRadar: facing East (+PI/2) puts East ahead (UP, smaller py) and North to the LEFT (smaller px)
  const eastView = { width: 256, height: 256, mode: 'groundRadar', headingRad: Math.PI / 2, range: 2048 };
  const eastAhead = projectWorldToMap(500, 0, eastView);
  const northLeft = projectWorldToMap(0, 500, eastView);
  assert.ok(Math.abs(eastAhead.px - 128) < 1e-6);
  assert.ok(eastAhead.py < 128);
  assert.ok(northLeft.px < 128);
  assert.ok(Math.abs(northLeft.py - 128) < 1e-6);
});

test('NaN, Infinity, and invalid input rejection across helpers and runtime', () => {
  const badNumbers = [NaN, Infinity, -Infinity, '10', null, undefined];
  for (const bad of badNumbers) {
    assert.equal(projectWorldToMap(bad, 0), null);
    assert.equal(projectWorldToMap(0, bad), null);
    assert.equal(unprojectMapToWorld(bad, 0), null);
    assert.equal(unprojectMapToWorld(0, bad), null);
    assert.equal(hitTestMarker(bad, 0, [{ id: 'a', x: 0, z: 0 }], undefined, 10), null);
  }

  assert.equal(projectWorldToMap(0, 0, { zoom: 0 }), null);
  assert.equal(projectWorldToMap(0, 0, { zoom: NaN }), null);
  assert.equal(projectWorldToMap(0, 0, { width: -10 }), null);
  assert.equal(projectWorldToMap(0, 0, { mode: 'invalid' }), null);
  assert.equal(projectWorldToMap(0, 0, { centerX: Infinity }), null);
  assert.equal(hitTestMarker(128, 128, [{ id: 'a', x: 0, z: 0 }], undefined, -1), null);
  assert.equal(hitTestMarker(128, 128, [{ id: 'a', x: 0, z: 0 }], undefined, NaN), null);

  const rt = createMinimapRuntime();
  assert.equal(rt.setMode('bogus'), false);
  assert.equal(rt.setCenter(NaN, 0), false);
  assert.equal(rt.setCenter(0, Infinity), false);
  assert.equal(rt.setZoom(NaN), false);
  assert.equal(rt.setZoom(-Infinity), false);
  assert.equal(rt.panBy(Infinity, 10), false);
  assert.equal(rt.panBy(10, NaN), false);
  assert.equal(rt.upsertMarker({ id: 'bad1', x: NaN, z: 0 }), null);
  assert.equal(rt.upsertMarker({ id: 'bad2', x: 0, z: Infinity }), null);
  assert.equal(rt.upsertMarker({ id: 'bad3', x: 0, z: 0, y: NaN }), null);
  assert.equal(rt.upsertMarker({ id: '__proto__', x: 0, z: 0 }), null);
  assert.equal(rt.upsertMarker({ id: 'constructor', x: 0, z: 0 }), null);
  assert.equal(rt.upsertMarker({ id: 'prototype', x: 0, z: 0 }), null);
  assert.equal(rt.upsertMarker({ id: '', x: 0, z: 0 }), null);
  assert.equal(rt.getSnapshot().markerCount, 0);
});

test('pan/zoom clamping, mode switching, subscriptions, and reset', () => {
  const rt = createMinimapRuntime({ width: 256, height: 256 });
  const seen = [];
  const unsub = rt.subscribe((snap) => seen.push(snap));

  assert.equal(rt.setCenter(999999, -999999), true);
  assert.equal(rt.getSnapshot().view.centerX, WORLD_HALF_EXTENT);
  assert.equal(rt.getSnapshot().view.centerZ, -WORLD_HALF_EXTENT);

  assert.equal(rt.panBy(500, -500), true);
  assert.equal(rt.getSnapshot().view.centerX, WORLD_HALF_EXTENT);
  assert.equal(rt.getSnapshot().view.centerZ, -WORLD_HALF_EXTENT);

  assert.equal(rt.setCenter(0, 0), true);
  assert.equal(rt.panBy(-1000, 2000), true);
  assert.equal(rt.getSnapshot().view.centerX, -1000);
  assert.equal(rt.getSnapshot().view.centerZ, 2000);

  assert.equal(rt.setZoom(0.01), true);
  assert.equal(rt.getSnapshot().view.zoom, 1);
  assert.equal(rt.setZoom(999), true);
  assert.equal(rt.getSnapshot().view.zoom, 64);

  assert.equal(rt.setMode('spaceRadar'), true);
  assert.equal(rt.getSnapshot().mode, 'spaceRadar');
  assert.equal(rt.setMode('groundRadar'), true);
  assert.equal(rt.getSnapshot().mode, 'groundRadar');

  assert.ok(seen.length >= 6);
  unsub();
  const countBefore = seen.length;
  rt.setZoom(2);
  assert.equal(seen.length, countBefore);

  rt.upsertMarker({ id: 'm1', label: 'Temp', x: 0, z: 0 });
  rt.reset();
  const snap = rt.getSnapshot();
  assert.equal(snap.mode, 'planet');
  assert.equal(snap.view.centerX, 0);
  assert.equal(snap.view.centerZ, 0);
  assert.equal(snap.view.zoom, 1);
  assert.equal(snap.markerCount, 0);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.view), true);
  assert.equal(Object.isFrozen(snap.renderList), true);
});

test('hitTestMarker selects nearest marker deterministically and respects radiusPx', () => {
  const view = { width: 256, height: 256, centerX: 0, centerZ: 0, zoom: 1, mode: 'planet' };
  const markers = [
    { id: 'b_city', name: 'Mos Eisley', category: 'city', x: 0, z: 0 },
    { id: 'a_starport', name: 'Starport', category: 'starport', x: 0, z: 0 },
    { id: 'far_poi', name: 'Far POI', category: 'poi', x: 4000, z: 4000 },
  ];

  // Tie at exact center prefers higher priority (starport over city)
  const tieHit = hitTestMarker(128, 128, markers, view, 8);
  assert.ok(tieHit);
  assert.equal(tieHit.id, 'a_starport');
  assert.equal(tieHit.distancePx, 0);

  // Miss outside radius
  const miss = hitTestMarker(10, 10, markers, view, 5);
  assert.equal(miss, null);

  // Runtime hitTest updates selectedId
  const rt = createMinimapRuntime({ width: 256, height: 256 });
  rt.upsertMarker({ id: 'eisley', label: 'Mos Eisley', category: 'city', x: 3528, z: -4804 });
  const pt = projectWorldToMap(3528, -4804, rt.getSnapshot().view);
  const hit = rt.hitTest(pt.px + 2, pt.py - 1, 10);
  assert.ok(hit);
  assert.equal(hit.id, 'eisley');
  assert.equal(rt.getSnapshot().selectedId, 'eisley');
  assert.equal(rt.hitTest(0, 0, 2), null);
  assert.equal(rt.getSnapshot().selectedId, null);
});

test('marker cap enforced while allowing in-place updates and removals', () => {
  const rt = createMinimapRuntime({ maxMarkers: 3 });
  assert.ok(rt.upsertMarker({ id: 'm1', x: 0, z: 0 }));
  assert.ok(rt.upsertMarker({ id: 'm2', x: 10, z: 10 }));
  assert.ok(rt.upsertMarker({ id: 'm3', x: 20, z: 20 }));
  assert.equal(rt.upsertMarker({ id: 'm4', x: 30, z: 30 }), null);
  assert.equal(rt.getSnapshot().markerCount, 3);

  // Updating an existing id succeeds at cap
  const updated = rt.upsertMarker({ id: 'm2', label: 'Updated', x: 100, z: -100 });
  assert.ok(updated);
  assert.equal(updated.label, 'Updated');
  assert.equal(rt.getSnapshot().markerCount, 3);

  // Removing frees a slot
  assert.equal(rt.removeMarker('m1'), true);
  assert.equal(rt.removeMarker('does-not-exist'), false);
  assert.ok(rt.upsertMarker({ id: 'm4', x: 30, z: 30 }));
  assert.equal(rt.getSnapshot().markerCount, 3);
});

test('syncFromParity wires galaxy, space (with X/Y/Z contacts + missiles), and world-bridge snapshots', () => {
  const rt = createMinimapRuntime({ width: 256, height: 256 });
  rt.upsertMarker({ id: 'manual_wp', label: 'Manual WP', category: 'waypoint', layer: 'all', x: 100, z: 100 });

  // Safe on malformed input
  assert.deepEqual(rt.syncFromParity(null).ok, false);
  assert.equal(rt.getSnapshot().markerCount, 1);

  // Real live-galaxy runtime snapshot
  const galaxyRt = createGalaxyRuntime({ planet: 'naboo' });
  galaxyRt.applyMessage({
    type: 'PlanetMapLocationsResponse',
    planet: 'naboo',
    locations: [
      { locationId: 1, locationName: 'Theed', category: 1, x: -4856, y: 4162, active: true, inactive: false },
    ],
  });
  galaxyRt.applyMessage({
    type: 'GcwRegionsUpdateMessage',
    planet: 'naboo',
    regions: [{ name: 'Theed Plaza', x: -4900, z: 4100, size: 512 }],
  });
  const gSnap = galaxyRt.getSnapshot();

  // Real live-space runtime snapshot with X/Y/Z contact and missile
  const spaceRt = createSpaceRuntime({ zone: 'space_naboo', playerShipId: '100', shipShortId: 10 });
  assert.equal(spaceRt.applyPacket(encodeShipUpdateTransformMessage({
    shipId: 10,
    transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    velocity: { x: 0, y: 0, z: 50 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 100,
  })), true);
  assert.equal(spaceRt.applyPacket(encodeShipUpdateTransformMessage({
    shipId: 22,
    transform: { position: { x: 800, y: 400, z: 1200 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    velocity: { x: 0, y: 0, z: 0 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 101,
  })), true);
  assert.equal(spaceRt.applyMessage({
    type: 'CreateMissileMessage',
    missileId: 77,
    source: '100',
    target: '200',
    sourceLocation: { x: 200, y: 150, z: 300 },
    targetLocation: { x: 800, y: 400, z: 1200 },
    impactTime: 5000,
    missileTypeId: 1,
    sourceWeaponId: 0,
    targetComponent: 0,
  }), true);
  const sSnap = spaceRt.getSnapshot();

  // Real ParityWorldSession snapshot
  const worldSession = new ParityWorldSession();
  const wSnap = worldSession.getSnapshot();

  // Composite sync
  const res = rt.syncFromParity({
    galaxy: gSnap,
    space: sSnap,
    stores: wSnap.stores,
    player: { x: -4856, y: 0, z: 4162, yaw: 0.5, name: 'Luke' },
  });
  assert.equal(res.ok, true);
  assert.ok(res.updated >= 3);

  // Manual marker preserved
  assert.ok(rt.getSnapshot().markers.some((m) => m.id === 'manual_wp'));

  // Space mode shows player ship, contact with non-zero elevation stem, and missile
  rt.setMode('spaceRadar');
  const spaceList = rt.getRenderList();
  const shipContact = spaceList.find((m) => m.id.includes('ship_22'));
  const missile = spaceList.find((m) => m.kind === 'missile');
  assert.ok(shipContact, 'Expected space ship contact');
  assert.notEqual(shipContact.stemPy, shipContact.py, 'Expected elevation stem offset for Y != 0');
  assert.ok(missile, 'Expected active missile marker');

  // Re-sync replaces parity markers cleanly without duplicating
  const count1 = rt.getSnapshot().markerCount;
  rt.syncFromParity({ galaxy: gSnap, space: sSnap });
  assert.ok(rt.getSnapshot().markerCount <= count1);
});

test('static sink check: zero forbidden DOM/eval sinks and zero DOM globals in lib module', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-minimap-canvas.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-minimap-canvas.js'), 'utf8');

  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];

  for (const re of forbiddenSinks) {
    assert.equal(re.test(libSrc), false, `lib module matched forbidden sink ${re}`);
    assert.equal(re.test(pubSrc), false, `public module matched forbidden sink ${re}`);
  }

  assert.equal(/\b(?:window|document)\b/.test(libSrc), false, 'lib module must not reference DOM globals');
});

test('mock-DOM mountMinimapPanel mounts, switches modes, zooms, hit-tests canvas clicks, draws optional Canvas2D, and destroys cleanly', () => {
  // Without Canvas2D context (strict mock DOM)
  const docNoCtx = createMockDocument({ withCanvas2d: false });
  const container1 = docNoCtx.createElement('div');
  const rt = createMinimapRuntime({ width: 256, height: 256 });
  rt.upsertMarker({ id: 'mos_eisley', label: 'Mos Eisley', category: 'city', x: 0, z: 0 });
  rt.upsertMarker({ id: 'tie_1', label: 'TIE Fighter', category: 'hostile', layer: 'spaceRadar', x: 500, y: 200, z: 600 });

  const selected = [];
  const panel = mountMinimapPanel(container1, rt, {
    onSelect: (hit) => selected.push(hit),
    hitRadiusPx: 12,
  });
  assert.equal(panel.el.dataset.parityFeature, 'minimap-canvas');
  assert.equal(container1.children.length, 1);

  // Mode tab switches
  const spaceTab = panel.el.queryOne((n) => n.getAttribute('data-minimap-mode') === 'spaceRadar');
  assert.ok(spaceTab);
  spaceTab.dispatchEvent('click');
  assert.equal(rt.getSnapshot().mode, 'spaceRadar');
  assert.equal(spaceTab.getAttribute('aria-pressed'), 'true');

  // Zoom controls
  const zoomIn = panel.el.queryOne((n) => n.getAttribute('data-minimap-action') === 'zoom-in');
  const zoomOut = panel.el.queryOne((n) => n.getAttribute('data-minimap-action') === 'zoom-out');
  const resetBtn = panel.el.queryOne((n) => n.getAttribute('data-minimap-action') === 'reset');
  zoomIn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().view.zoom, 2);
  zoomOut.dispatchEvent('click');
  assert.equal(rt.getSnapshot().view.zoom, 1);
  resetBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().view.zoom, 1);
  assert.equal(rt.getSnapshot().view.centerX, 0);

  // Switch back to planet and click canvas on Mos Eisley
  const planetTab = panel.el.queryOne((n) => n.getAttribute('data-minimap-mode') === 'planet');
  planetTab.dispatchEvent('click');
  const canvas = panel.el.queryOne((n) => n.tagName === 'CANVAS');
  canvas.dispatchEvent('click', { offsetX: 128, offsetY: 128 });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, 'mos_eisley');

  const selReadout = panel.el.queryOne((n) => n.getAttribute('data-minimap-selection') === 'true');
  assert.match(selReadout.textContent, /Mos Eisley/);

  // Legend rendered
  const legend = panel.el.queryOne((n) => n.getAttribute('data-minimap-legend') === 'true');
  assert.ok(legend.children.length >= 6);

  // Destroy is idempotent and removes listeners + node
  panel.destroy();
  panel.destroy();
  assert.equal(container1.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);

  // With Canvas2D context
  const docWithCtx = createMockDocument({ withCanvas2d: true });
  const container2 = docWithCtx.createElement('div');
  const panel2 = mountMinimapPanel(container2, rt);
  assert.ok(docWithCtx.ctxCalls.length > 0, 'Expected Canvas2D drawing calls when context is present');
  panel2.update(rt.getSnapshot());
  panel2.destroy();
});

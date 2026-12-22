import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  CATEGORY_LABELS,
  CATEGORY_WAYPOINT_COLORS,
  CLASSIC_SWG_PLANETS,
  COMPASS_DIRECTIONS,
  PARITY_WIRING_INFO,
  PLANET_DISPLAY_NAMES,
  PLANET_MAP_CATEGORIES,
  PLANET_MAP_MARKER_LIMITS,
  PLANET_MAP_WAYPOINT_TAG,
  SEEDED_PLANET_MARKERS,
  createPlanetMapMarkersRuntime,
} from '../lib/parity/live-planet-map-markers.js';
import { mountPlanetMapMarkersPanel } from '../public/parity-planet-map-markers.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this._textContent = '';
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.hidden = false;
      this.selected = false;
      this.value = '';
      this.type = '';
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    set innerHTML(_v) {
      throw new Error('Unsafe innerHTML sink forbidden in mock DOM');
    }
    set outerHTML(_v) {
      throw new Error('Unsafe outerHTML sink forbidden in mock DOM');
    }
    insertAdjacentHTML() {
      throw new Error('Unsafe insertAdjacentHTML sink forbidden in mock DOM');
    }
    appendChild(child) {
      if (!child) return child;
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
    replaceChildren(...next) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const c of next) this.appendChild(c);
    }
    setAttribute(name, value) {
      const s = String(value);
      this.attributes.set(name, s);
      if (name === 'value') this.value = s;
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    addEventListener(eventName, handler) {
      const list = this.listeners.get(eventName) ?? [];
      list.push(handler);
      this.listeners.set(eventName, list);
    }
    removeEventListener(eventName, handler) {
      const list = this.listeners.get(eventName);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(eventName) {
      const list = [...(this.listeners.get(eventName) ?? [])];
      for (const fn of list) fn({ type: eventName, target: this });
    }
    queryBy(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) child.queryBy(predicate, out);
      return out;
    }
    listenerCount() {
      let total = 0;
      for (const list of this.listeners.values()) total += list.length;
      for (const child of this.children) total += child.listenerCount();
      return total;
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
}

test('parity wiring, frozen API surface, constants, and deep-frozen snapshots', () => {
  assert.equal(PLANET_MAP_WAYPOINT_TAG, OBJECT_TAGS.WAYP);
  assert.equal(PLANET_MAP_WAYPOINT_TAG, 'PYAW');
  assert.equal(PARITY_WIRING_INFO.waypTag, 'PYAW');
  assert.equal(PARITY_WIRING_INFO.waypName, 'WAYP');
  assert.equal(PARITY_WIRING_INFO.waypRegistered, true);
  assert.equal(PARITY_WIRING_INFO.planetMapModelRegistered, true);
  assert.equal(PARITY_WIRING_INFO.groundRadarModelRegistered, true);
  assert.ok(PARITY_WIRING_INFO.coverageSummary.objectTags >= 17);
  assert.ok(PARITY_WIRING_INFO.coverageSummary.uiMediatorModels >= 30);

  assert.deepEqual(
    [...CLASSIC_SWG_PLANETS],
    ['tatooine', 'naboo', 'corellia', 'talus', 'rori', 'lok', 'dantooine', 'dathomir', 'yavin4', 'endor'],
  );
  assert.deepEqual(
    [...PLANET_MAP_CATEGORIES],
    [
      'starport',
      'shuttleport',
      'cloning',
      'bank',
      'bazaar',
      'cantina',
      'hospital',
      'garage',
      'mission_terminal',
      'poi',
      'city',
      'custom',
    ],
  );
  assert.deepEqual([...COMPASS_DIRECTIONS], ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
  assert.equal(PLANET_DISPLAY_NAMES.yavin4, 'Yavin 4');
  assert.ok(CATEGORY_LABELS.mission_terminal.length > 0);
  assert.ok(CATEGORY_WAYPOINT_COLORS.cloning.length > 0);
  assert.ok(PLANET_MAP_MARKER_LIMITS.maxBatchImport >= 100);

  const planetsWithSeeds = new Set(SEEDED_PLANET_MARKERS.map((m) => m.planet));
  for (const p of CLASSIC_SWG_PLANETS) {
    assert.equal(planetsWithSeeds.has(p), true, `Missing seeded markers for ${p}`);
  }

  const rt = createPlanetMapMarkersRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'addMarker',
      'exportWaypoints',
      'findNearest',
      'getSnapshot',
      'importBatch',
      'removeMarker',
      'reset',
      'setPlanet',
      'setPlayerPosition',
      'setSearchQuery',
      'subscribe',
      'tick',
      'toggleCategory',
    ],
  );

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.planet, 'tatooine');
  assert.equal(snap.waypTag, 'PYAW');
  assert.throws(() => { snap.planet = 'naboo'; }, TypeError);
  assert.throws(() => { snap.filteredMarkers.push({}); }, TypeError);
});

test('setPlanet, toggleCategory, and setSearchQuery filter markers deterministically', () => {
  const rt = createPlanetMapMarkersRuntime();

  assert.equal(rt.setPlanet('Yavin 4').ok, true);
  assert.equal(rt.getSnapshot().planet, 'yavin4');
  assert.equal(rt.setPlanet('Yavin4').ok, true);
  assert.equal(rt.setPlanet('Naboo').ok, true);
  assert.equal(rt.getSnapshot().planet, 'naboo');

  const invalidPlanet = rt.setPlanet('mustafar_fake');
  assert.equal(invalidPlanet.ok, false);
  assert.equal(invalidPlanet.code, 'invalid_planet');
  assert.equal(rt.getSnapshot().planet, 'naboo');

  // Switch back to tatooine and test category toggle + search.
  rt.setPlanet('Tatooine');
  const initialCount = rt.getSnapshot().filteredCount;
  assert.ok(initialCount > 10);

  const hideStarports = rt.toggleCategory('starport', false);
  assert.equal(hideStarports.ok, true);
  assert.equal(hideStarports.enabled, false);
  assert.equal(
    rt.getSnapshot().filteredMarkers.some((m) => m.category === 'starport'),
    false,
  );

  // Toggle back on without explicit boolean.
  const showStarports = rt.toggleCategory('starport');
  assert.equal(showStarports.enabled, true);
  assert.equal(rt.getSnapshot().filteredCount, initialCount);

  // Search filtering matches case-insensitively across label, city, notes.
  assert.equal(rt.setSearchQuery('MOS ESPA').ok, true);
  const searched = rt.getSnapshot().filteredMarkers;
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'tat_mos_espa_starport');

  assert.equal(rt.setSearchQuery(null).ok, true);
  assert.equal(rt.getSnapshot().filteredCount, initialCount);
});

test('findNearest computes Euclidean distance and exact 8-point compass bearings', () => {
  const rt = createPlanetMapMarkersRuntime({ includeSeeded: false, planet: 'corellia' });
  rt.setPlayerPosition({ x: 0, y: 0, z: 0 });

  const points = [
    { id: 'pt_n', label: 'North', category: 'poi', x: 0, z: 100, expected: 'N' },
    { id: 'pt_ne', label: 'NorthEast', category: 'poi', x: 100, z: 100, expected: 'NE' },
    { id: 'pt_e', label: 'East', category: 'poi', x: 100, z: 0, expected: 'E' },
    { id: 'pt_se', label: 'SouthEast', category: 'poi', x: 100, z: -100, expected: 'SE' },
    { id: 'pt_s', label: 'South', category: 'poi', x: 0, z: -100, expected: 'S' },
    { id: 'pt_sw', label: 'SouthWest', category: 'poi', x: -100, z: -100, expected: 'SW' },
    { id: 'pt_w', label: 'West', category: 'poi', x: -100, z: 0, expected: 'W' },
    { id: 'pt_nw', label: 'NorthWest', category: 'poi', x: -100, z: 100, expected: 'NW' },
    { id: 'pt_zero', label: 'Here', category: 'bank', x: 0, z: 0, expected: 'N' },
  ];

  for (const p of points) {
    assert.equal(rt.addMarker(p).ok, true);
  }

  const allNearest = rt.findNearest({ limit: 10 });
  assertDeepFrozen(allNearest);
  assert.equal(allNearest.length, 9);
  assert.equal(allNearest[0].id, 'pt_zero');
  assert.equal(allNearest[0].distance, 0);
  assert.equal(allNearest[0].compass, 'N');

  const byId = new Map(allNearest.map((item) => [item.id, item]));
  for (const p of points) {
    assert.equal(byId.get(p.id).compass, p.expected, `Compass mismatch for ${p.id}`);
  }
  assert.ok(Math.abs(byId.get('pt_ne').distance - Math.hypot(100, 100)) < 1e-9);
  assert.equal(byId.get('pt_e').headingDeg, 90);
  assert.equal(byId.get('pt_s').headingDeg, 180);
  assert.equal(byId.get('pt_w').headingDeg, 270);

  // Category & maxDistance filtering
  const cardinals = rt.findNearest('poi', { limit: 4, maxDistance: 105 });
  assert.equal(cardinals.length, 4);
  assert.deepEqual(
    cardinals.map((c) => c.id),
    ['pt_e', 'pt_n', 'pt_s', 'pt_w'],
  );

  // Non-finite origin & negative maxDistance return empty frozen array.
  assert.deepEqual(rt.findNearest({ from: { x: NaN, z: 0 } }), []);
  assert.deepEqual(rt.findNearest({ maxDistance: -1 }), []);
});

test('addMarker, removeMarker, importBatch dedup, and cap enforcement', () => {
  const rt = createPlanetMapMarkersRuntime({
    includeSeeded: false,
    planet: 'lok',
    maxMarkersPerPlanet: 5,
    maxCustomMarkersPerPlanet: 5,
    maxBatchImport: 4,
    dedupEpsilon: 2,
  });

  const added = rt.addMarker({
    id: 'camp_1',
    label: 'Survey Camp',
    category: 'custom',
    x: 50,
    z: 60,
    city: 'Wilds',
    notes: 'Mineral vein',
  });
  assert.equal(added.ok, true);
  assert.equal(added.marker.waypTag, 'PYAW');

  // Duplicate by ID and by proximity+category+label rejected.
  assert.equal(rt.addMarker({ id: 'camp_1', label: 'Other', category: 'custom', x: 90, z: 90 }).code, 'duplicate_id');
  assert.equal(rt.addMarker({ label: 'survey camp', category: 'custom', x: 51, z: 60 }).code, 'duplicate_marker');

  // Sparse array / non-array batch rejected.
  const sparse = [1, , 3];
  assert.equal(rt.importBatch(sparse).code, 'invalid_batch');
  assert.equal(rt.importBatch('not-an-array').code, 'invalid_batch');

  // Batch of 5 with maxBatchImport = 4, containing duplicate, invalid, and valid entries.
  const batchRes = rt.importBatch([
    { label: 'Survey Camp', category: 'custom', x: 50.5, z: 60.5 }, // dup against existing
    { label: 'Bad Coords', category: 'poi', x: Infinity, z: 0 }, // invalid
    { label: 'Valid A', category: 'poi', x: 100, z: 100 }, // imported (#2)
    { label: 'Valid A', category: 'poi', x: 100.5, z: 100.5 }, // dup within batch
    { label: 'Overflow', category: 'poi', x: 200, z: 200 }, // beyond maxBatchImport (4)
  ]);
  assertDeepFrozen(batchRes);
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.imported, 1);
  assert.equal(batchRes.skippedDuplicate, 2);
  assert.equal(batchRes.skippedInvalid, 1);
  assert.equal(batchRes.skippedCap, 1);

  // Fill up to planet cap (5 total) then verify cap rejection.
  assert.equal(rt.addMarker({ label: 'Valid B', category: 'poi', x: 300, z: 300 }).ok, true);
  assert.equal(rt.addMarker({ label: 'Valid C', category: 'poi', x: 400, z: 400 }).ok, true);
  assert.equal(rt.addMarker({ label: 'Valid D', category: 'poi', x: 500, z: 500 }).ok, true);
  assert.equal(rt.addMarker({ label: 'Over Cap', category: 'poi', x: 600, z: 600 }).code, 'planet_cap_reached');

  // Remove frees a slot.
  const removed = rt.removeMarker('camp_1');
  assert.equal(removed.ok, true);
  assert.equal(removed.wasSeeded, false);
  assert.equal(rt.addMarker({ label: 'Replacement', category: 'poi', x: 700, z: 700 }).ok, true);
});

test('exportWaypoints produces classic PYAW waypoint format', () => {
  const rt = createPlanetMapMarkersRuntime({ includeSeeded: false, planet: 'dantooine' });
  rt.setPlayerPosition({ x: 0, y: 0, z: 0 });
  rt.addMarker({ id: 'wp_alpha', label: 'Alpha Base', category: 'city', x: 100.4, y: 5.2, z: -200.6 });
  rt.addMarker({ id: 'wp_beta', label: 'Beta Camp', category: 'poi', x: 300, y: 0, z: 400 });

  rt.toggleCategory('poi', false);
  const filteredExport = rt.exportWaypoints();
  assertDeepFrozen(filteredExport);
  assert.equal(filteredExport.ok, true);
  assert.equal(filteredExport.tag, 'PYAW');
  assert.equal(filteredExport.format, 'swg-source-wayp-v1');
  assert.equal(filteredExport.count, 1);
  assert.equal(filteredExport.waypoints[0].slashCommand, '/way dantooine 100 5 -201 Alpha Base');

  const fullExport = rt.exportWaypoints({ all: true });
  assert.equal(fullExport.count, 2);
  assert.equal(fullExport.text.split('\n').length, 2);
});

test('prototype-key guards, non-finite guards, monotonic clock, subscriber isolation, and reset', () => {
  let clockMs = 100;
  const rt = createPlanetMapMarkersRuntime({ clock: () => clockMs, initialNowMs: 0 });
  assert.equal(rt.getSnapshot().nowMs, 100);

  for (const bad of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.equal(rt.setPlanet(bad).ok, false);
    assert.equal(rt.toggleCategory(bad).ok, false);
    assert.equal(rt.removeMarker(bad).ok, false);
    assert.equal(rt.addMarker({ id: bad, label: 'Test', category: 'poi', x: 1, z: 2 }).ok, false);
    assert.equal(rt.addMarker({ label: 'Test', category: bad, x: 1, z: 2 }).ok, false);
    const sneaky = JSON.parse(`{"${bad}":{"polluted":true},"label":"Evil","category":"poi","x":1,"z":2}`);
    assert.equal(rt.addMarker(sneaky).code, 'forbidden_key');
  }

  for (const badPos of [
    null,
    { x: NaN, z: 0 },
    { x: Infinity, z: 0 },
    { x: 0, z: -Infinity },
    { x: '10', z: 0 },
    { x: PLANET_MAP_MARKER_LIMITS.maxCoord + 1, z: 0 },
  ]) {
    assert.equal(rt.setPlayerPosition(badPos).ok, false);
  }

  // Monotonic tick ignores backward clock and rejects non-finite explicit time.
  const back = rt.tick(50);
  assert.equal(back.ok, true);
  assert.equal(back.clamped, true);
  assert.equal(back.nowMs, 100);

  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);

  const fwd = rt.tick(250);
  assert.equal(fwd.ok, true);
  assert.equal(fwd.advanced, true);
  assert.equal(fwd.deltaMs, 150);
  assert.equal(rt.getSnapshot().nowMs, 250);

  // Subscriber isolation
  let calls = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { calls += 1; });
  rt.setSearchQuery('Theed');
  assert.equal(calls, 1);
  unsubBad();
  unsubGood();
  rt.setSearchQuery('');
  assert.equal(calls, 1);

  // Reset restores baseline without regressing monotonic clock
  const afterReset = rt.reset();
  assert.equal(afterReset.planet, 'tatooine');
  assert.equal(afterReset.searchQuery, '');
  assert.equal(afterReset.enabledCategories.length, PLANET_MAP_CATEGORIES.length);
  assert.equal(afterReset.nowMs >= 250, true);
});

test('mountPlanetMapMarkersPanel renders 3 tabs, handles interactions, resists XSS, and destroys idempotently', () => {
  const rt = createPlanetMapMarkersRuntime({ planet: 'tatooine', includeSeeded: true });
  const xssLabel = '<img src=x onerror=alert(1)>';
  rt.addMarker({ id: 'xss_1', label: xssLabel, category: 'custom', x: 10, z: 20 });

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountPlanetMapMarkersPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'planet-map-markers');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'planet-map-markers');

  const tabs = panel.el.queryBy((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Map Markers', 'Nearest Services', 'Add / Import'],
  );

  // Tab switching
  const nearestTabPanel = panel.el.queryBy((n) => n.getAttribute('data-panel') === 'nearest-services')[0];
  const addTabPanel = panel.el.queryBy((n) => n.getAttribute('data-panel') === 'add-import')[0];
  assert.equal(nearestTabPanel.hidden, true);
  tabs[1].dispatchEvent('click');
  assert.equal(nearestTabPanel.hidden, false);
  tabs[2].dispatchEvent('click');
  assert.equal(addTabPanel.hidden, false);
  tabs[0].dispatchEvent('click');
  assert.equal(addTabPanel.hidden, true);

  // XSS label rendered safely via textContent
  const markerItems = panel.el.queryBy((n) => n.className === 'ppmm-marker-text');
  assert.equal(markerItems.some((n) => n.textContent.includes(xssLabel)), true);

  // Export button
  const exportBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'export-waypoints')[0];
  const exportOut = panel.el.queryBy((n) => n.getAttribute('data-role') === 'export-output')[0];
  exportBtn.dispatchEvent('click');
  assert.match(exportOut.textContent, /\/way tatooine/);

  // Nearest services position update
  const posX = panel.el.queryBy((n) => n.getAttribute('data-role') === 'player-x')[0];
  const posZ = panel.el.queryBy((n) => n.getAttribute('data-role') === 'player-z')[0];
  const setPosBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'set-position')[0];
  posX.value = '3528';
  posZ.value = '-4804';
  setPosBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().playerPosition.x, 3528);

  // Add marker & batch import
  const addLabel = panel.el.queryBy((n) => n.getAttribute('data-role') === 'add-label')[0];
  const addX = panel.el.queryBy((n) => n.getAttribute('data-role') === 'add-x')[0];
  const addZ = panel.el.queryBy((n) => n.getAttribute('data-role') === 'add-z')[0];
  const addBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'add-marker')[0];
  addLabel.value = 'UI Added POI';
  addX.value = '120';
  addZ.value = '240';
  addBtn.dispatchEvent('click');
  assert.equal(
    rt.getSnapshot().markers.some((m) => m.label === 'UI Added POI'),
    true,
  );

  const importArea = panel.el.queryBy((n) => n.getAttribute('data-role') === 'import-json')[0];
  const importBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'import-batch')[0];
  importArea.value = JSON.stringify([{ label: 'Batch POI', category: 'poi', x: 55, z: 66 }]);
  importBtn.dispatchEvent('click');
  assert.equal(
    rt.getSnapshot().markers.some((m) => m.label === 'Batch POI'),
    true,
  );

  // Null/undefined update does not throw
  assert.doesNotThrow(() => panel.update(null));
  assert.doesNotThrow(() => panel.update(undefined));

  // Idempotent destroy cleans up listeners and detaches DOM
  assert.ok(panel.el.listenerCount() > 0);
  panel.destroy();
  assert.equal(panel.el.listenerCount(), 0);
  assert.equal(panel.el.parentNode, null);
  assert.doesNotThrow(() => panel.destroy());
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static purity, DOM safety, and branding checks', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-planet-map-markers.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-planet-map-markers.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-planet-map-markers.test.js'), 'utf8');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const bufWordRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}|${'led' + 'gend'}`, 'i');

  for (const [label, src] of [
    ['lib/parity/live-planet-map-markers.js', libSrc],
    ['public/parity-planet-map-markers.js', pubSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(bufWordRe.test(src), false, `${label} must not mention Node binary buffer class`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${label} must not use Math.random`);
    assert.equal(/\bDate\.now\s*\(/.test(src), false, `${label} must not use Date.now`);
    assert.equal(/\bprocess\.env\b/.test(src), false, `${label} must not access process.env`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${label} must not call require()`);
    assert.equal(hostPathRe.test(src), false, `${label} must not embed host paths`);
  }

  for (const [label, src] of [
    ['lib/parity/live-planet-map-markers.js', libSrc],
    ['public/parity-planet-map-markers.js', pubSrc],
    ['test/parity-live-planet-map-markers.test.js', testSrc],
  ]) {
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden branding term`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public/parity-planet-map-markers.js must not use ${sink}`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from '../lib/parity/object-baselines-ext.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  TREASURE_MAP_LIMITS,
  TREASURE_MAP_STATES,
  TREASURE_MAP_TIERS,
  TREASURE_WAYP_SCHEMA_REGISTERED,
  TREASURE_WAYP_TAG,
  computeBearingAndDistance,
  createTreasureMapDiggingRuntime,
} from '../lib/parity/live-treasure-map-digging.js';
import { mountTreasureMapDiggingPanel } from '../public/parity-treasure-map-digging.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this.listeners.delete(event);
  }

  dispatchEvent(event) {
    const set = this.listeners.get(event.type);
    if (!set) return;
    for (const handler of [...set]) {
      handler.call(this, event);
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', target: this });
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  allText() {
    let text = this.textContent ?? '';
    for (const child of this.children) text += ` ${child.allText()}`;
    return text;
  }

  totalListeners() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    for (const child of this.children) total += child.totalListeners();
    return total;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function makeClock(startMs = 1000) {
  let now = startMs;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
      return now;
    },
    set(ms) {
      now = ms;
      return now;
    },
  };
}

test('WAYP integration reuses object-baselines-ext schema and parity index', () => {
  assert.equal(TREASURE_WAYP_TAG, OBJECT_TAGS.WAYP);
  assert.equal(TREASURE_WAYP_TAG, 'PYAW');
  assert.equal(TREASURE_WAYP_SCHEMA_REGISTERED, true);
  assert.equal(Object.hasOwn(EXT_OBJECT_SCHEMAS, OBJECT_TAGS.WAYP), true);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WAYP), true);
  assert.deepEqual(TREASURE_MAP_STATES, [
    'encrypted',
    'decoded',
    'searching',
    'dug',
    'guarded',
    'unlocked',
    'looted',
  ]);
  assert.deepEqual(TREASURE_MAP_TIERS, ['low', 'medium', 'high', 'elite']);
});

test('full FSM lifecycle with timed decrypt and timed guardian spawn via injectable clock', () => {
  const clock = makeClock(5000);
  const rt = createTreasureMapDiggingRuntime({ clock: clock.now });

  const addRes = rt.addMap({
    id: 'map_tatooine_01',
    title: 'Jundland Cache',
    tier: 'low',
    planetName: 'tatooine',
    regionName: 'Jundland Wastes',
    coords: { x: 100, y: 12, z: 200 },
    digRadius: 10,
    decryptDurationMs: 2500,
    spawnDelayMs: 1500,
    seed: 42,
  });
  assert.equal(addRes.ok, true);
  assert.equal(addRes.map.state, 'encrypted');
  assert.equal(addRes.map.waypoint.wireTag, 'PYAW');
  assert.equal(addRes.map.waypoint.waypointActive, false);

  // Decrypt begins pending timer
  const dec = rt.decryptMap('map_tatooine_01');
  assert.equal(dec.ok, true);
  assert.equal(dec.pending, true);
  assert.equal(dec.map.state, 'encrypted');
  assert.equal(dec.map.decrypt.inProgress, true);

  // Before duration completes, still encrypted
  rt.tick(clock.advance(2499));
  assert.equal(rt.getSnapshot().selectedMap.state, 'encrypted');

  // Completes decrypt -> decoded
  rt.tick(clock.advance(1));
  const decodedSnap = rt.getSnapshot();
  assert.equal(decodedSnap.selectedMap.state, 'decoded');
  assert.equal(decodedSnap.selectedMap.waypoint.waypointActive, true);
  assert.equal(decodedSnap.selectedMap.waypoint.waypointColor, 'yellow');

  // Selecting decoded map transitions -> searching
  const sel = rt.selectMap('map_tatooine_01');
  assert.equal(sel.ok, true);
  assert.equal(sel.map.state, 'searching');

  // Out of range dig rejected
  assert.equal(rt.digChest('map_tatooine_01').reason, 'out_of_range');

  // Move within range on wrong planet -> wrong_planet
  rt.updatePlayerPosition({ planetName: 'naboo', x: 100, y: 12, z: 200 });
  assert.equal(rt.digChest('map_tatooine_01').reason, 'wrong_planet');

  // Move to right planet within range -> dig enters 'dug' waiting for spawnDelayMs
  rt.updatePlayerPosition({ planetName: 'tatooine', x: 96, y: 12, z: 203 });
  const dug = rt.digChest('map_tatooine_01');
  assert.equal(dug.ok, true);
  assert.equal(dug.map.state, 'dug');
  assert.equal(dug.map.currentWave, 0);

  // Advance spawn delay -> guarded wave 1 active
  rt.tick(clock.advance(1499));
  assert.equal(rt.getSnapshot().selectedMap.state, 'dug');
  rt.tick(clock.advance(1));
  const guardedSnap = rt.getSnapshot();
  assert.equal(guardedSnap.selectedMap.state, 'guarded');
  assert.equal(guardedSnap.selectedMap.currentWave, 1);
  assert.equal(guardedSnap.selectedMap.waypoint.waypointColor, 'orange');
  assert.equal(guardedSnap.guardians.length, 2);

  // Cannot loot while guarded
  assert.equal(rt.lootChest('map_tatooine_01').reason, 'invalid_state');

  // Defeat first guardian -> still guarded
  const [g1, g2] = guardedSnap.guardians;
  const d1 = rt.recordGuardianDefeated('map_tatooine_01', g1.id);
  assert.equal(d1.ok, true);
  assert.equal(d1.waveCleared, false);
  assert.equal(d1.map.state, 'guarded');

  // Duplicate defeat rejected
  assert.equal(rt.recordGuardianDefeated('map_tatooine_01', g1.id).reason, 'already_defeated');

  // Defeat second guardian -> unlocked
  const d2 = rt.recordGuardianDefeated('map_tatooine_01', g2.id);
  assert.equal(d2.ok, true);
  assert.equal(d2.waveCleared, true);
  assert.equal(d2.map.state, 'unlocked');
  assert.equal(d2.map.waypoint.waypointColor, 'green');

  // Loot chest -> looted
  const loot = rt.lootChest('map_tatooine_01');
  assert.equal(loot.ok, true);
  assert.equal(loot.map.state, 'looted');
  assert.equal(loot.map.waypoint.waypointActive, false);
  assert.equal(loot.map.waypoint.waypointVisible, false);
  assert.ok(loot.credits >= 350 && loot.credits <= 650);
  assert.equal(loot.loot.length, 2);
  assert.ok(loot.loot.every((item) => item.claimed));

  const finalSnap = rt.getSnapshot();
  assert.deepEqual(
    finalSnap.selectedMap.stateHistory.map((h) => h.state),
    ['encrypted', 'decoded', 'searching', 'dug', 'guarded', 'unlocked', 'looted'],
  );
  assert.equal(finalSnap.stats.totalCreditsEarned, loot.credits);
  assert.equal(finalSnap.stats.totalLootedChests, 1);
  assert.equal(finalSnap.stats.totalGuardiansDefeated, 2);
});

test('multi-wave elite treasure map spawns wave 2 before unlocking', () => {
  const rt = createTreasureMapDiggingRuntime({ nowMs: 100 });
  rt.addMap({
    id: 'elite_dathomir',
    tier: 'elite',
    planetName: 'dathomir',
    coords: { x: 0, y: 0, z: 0 },
    digRadius: 20,
    seed: 9001,
  });

  rt.decryptMap('elite_dathomir');
  rt.selectMap('elite_dathomir');
  rt.updatePlayerPosition({ planetName: 'dathomir', x: 0, y: 0, z: 0 });
  const dug = rt.digChest('elite_dathomir');
  assert.equal(dug.ok, true);
  assert.equal(dug.map.state, 'guarded');
  assert.equal(dug.map.currentWave, 1);
  assert.equal(dug.map.totalWaves, 2);
  assert.equal(dug.map.guardians.length, 3);

  const w1 = dug.map.guardians;
  assert.equal(rt.recordGuardianDefeated('elite_dathomir', w1[0].id).waveSpawned, null);
  assert.equal(rt.recordGuardianDefeated('elite_dathomir', w1[1].id).waveSpawned, null);
  const lastW1 = rt.recordGuardianDefeated('elite_dathomir', w1[2].id);
  assert.equal(lastW1.waveCleared, true);
  assert.equal(lastW1.waveSpawned, 2);
  assert.equal(lastW1.map.state, 'guarded');
  assert.equal(lastW1.map.currentWave, 2);

  const w2 = lastW1.map.guardians.filter((g) => g.wave === 2);
  assert.equal(w2.length, 3);
  for (const g of w2) {
    rt.recordGuardianDefeated('elite_dathomir', g.id);
  }

  const unlocked = rt.getSnapshot().selectedMap;
  assert.equal(unlocked.state, 'unlocked');
  assert.equal(unlocked.allGuardiansDefeated, true);
  assert.equal(unlocked.loot.length, 5);
});

test('deterministic generation produces identical guardians and loot for same seed', () => {
  const a = createTreasureMapDiggingRuntime({ nowMs: 0 });
  const b = createTreasureMapDiggingRuntime({ nowMs: 0 });
  const spec = {
    id: 'det_map',
    tier: 'high',
    planetName: 'corellia',
    coords: { x: 25, y: 5, z: -40 },
    seed: 1337,
  };
  a.addMap(spec);
  b.addMap(spec);
  for (const rt of [a, b]) {
    rt.decryptMap('det_map');
    rt.selectMap('det_map');
    rt.updatePlayerPosition({ planetName: 'corellia', x: 25, y: 5, z: -40 });
    rt.digChest('det_map');
  }
  assert.deepEqual(a.getSnapshot().selectedMap.guardians, b.getSnapshot().selectedMap.guardians);
  assert.deepEqual(a.getSnapshot().selectedMap.loot, b.getSnapshot().selectedMap.loot);
  assert.equal(a.getSnapshot().selectedMap.credits, b.getSnapshot().selectedMap.credits);
});

test('bearing and distance radar math matches SWG compass directions', () => {
  const north = computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 10 }, 15);
  assert.equal(north.bearingDeg, 0);
  assert.equal(north.cardinal, 'N');
  assert.equal(north.distance2D, 10);
  assert.equal(north.inRange, true);

  const east = computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, 10);
  assert.equal(east.bearingDeg, 90);
  assert.equal(east.cardinal, 'E');
  assert.equal(east.inRange, true);

  const south = computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -20 }, 15);
  assert.equal(south.bearingDeg, 180);
  assert.equal(south.cardinal, 'S');
  assert.equal(south.inRange, false);

  const west = computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: -5, y: 12, z: 0 }, 15);
  assert.equal(west.bearingDeg, 270);
  assert.equal(west.cardinal, 'W');
  assert.equal(west.distance2D, 5);
  assert.equal(west.distance3D, 13);

  const ne = computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 10 }, 15);
  assert.equal(Math.round(ne.bearingDeg), 45);
  assert.equal(ne.cardinal, 'NE');

  // Non-finite inputs return null safely
  assert.equal(computeBearingAndDistance({ x: NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }), null);
  assert.equal(computeBearingAndDistance({ x: 0, y: 0, z: 0 }, { x: Infinity, y: 0, z: 1 }), null);
});

test('prototype-key, non-finite, duplicate, and capacity guards protect runtime', () => {
  const rt = createTreasureMapDiggingRuntime({ maxMaps: 2, maxSubscribers: 1, nowMs: 100 });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty']) {
    assert.equal(rt.addMap({ id: badKey, coords: { x: 0, y: 0, z: 0 } }).ok, false);
    assert.equal(rt.decryptMap(badKey).ok, false);
    assert.equal(rt.selectMap(badKey).ok, false);
    assert.equal(rt.digChest(badKey).ok, false);
    assert.equal(rt.recordGuardianDefeated(badKey, 'g1').ok, false);
    assert.equal(rt.lootChest(badKey).ok, false);
  }

  assert.equal(rt.addMap({ id: 'bad_nan', coords: { x: NaN, y: 0, z: 0 } }).reason, 'invalid_coordinates');
  assert.equal(rt.addMap({ id: 'bad_inf', coords: { x: 0, y: Infinity, z: 0 } }).reason, 'invalid_coordinates');
  assert.equal(rt.addMap({ id: 'bad_tier', tier: 'mythic', coords: { x: 0, y: 0, z: 0 } }).reason, 'invalid_tier');
  assert.equal(rt.updatePlayerPosition({ x: NaN, y: 0, z: 0 }).reason, 'invalid_coordinates');
  assert.equal(rt.updatePlayerPosition({ x: 0, y: 0, z: Infinity }).reason, 'invalid_coordinates');
  assert.equal(rt.updatePlayerPosition({ x: 0, y: 0, z: 0, headingDeg: NaN }).reason, 'invalid_heading');
  assert.equal(rt.tick(NaN).reason, 'invalid_time');
  assert.equal(rt.tick(Infinity).reason, 'invalid_time');

  // Monotonic clock never rewinds
  assert.equal(rt.tick(50).nowMs, 100);

  // Bounded map capacity
  assert.equal(rt.addMap({ id: 'm1', coords: { x: 1, y: 0, z: 1 } }).ok, true);
  assert.equal(rt.addMap({ id: 'm1', coords: { x: 1, y: 0, z: 1 } }).reason, 'duplicate_map');
  assert.equal(rt.addMap({ id: 'm2', coords: { x: 2, y: 0, z: 2 } }).ok, true);
  assert.equal(rt.addMap({ id: 'm3', coords: { x: 3, y: 0, z: 3 } }).reason, 'capacity_reached');

  // Bounded subscriber capacity
  const unsub = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  unsub();
  unsub(); // idempotent

  // Deep-frozen immutable snapshot
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.maps), true);
  assert.equal(Object.isFrozen(snap.maps[0]), true);
  assert.equal(Object.isFrozen(snap.maps[0].waypoint), true);
  assert.equal(Object.isFrozen(snap.maps[0].coords), true);
  assert.equal(Object.isFrozen(snap.stats), true);
  assert.throws(() => { snap.stats.totalMapsAdded = 999; }, TypeError);

  assert.equal(TREASURE_MAP_LIMITS.defaultMaxMaps, 32);

  // reset clears maps and stats
  rt.reset();
  assert.equal(rt.getSnapshot().maps.length, 0);
  assert.equal(rt.getSnapshot().selectedMapId, null);
  assert.equal(rt.getSnapshot().stats.totalMapsAdded, 0);
});

test('panel mounts, switches tabs, handles Decrypt/Dig/Defeat/Loot, stays XSS-safe, destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const rt = createTreasureMapDiggingRuntime({ nowMs: 0 });
  const panel = mountTreasureMapDiggingPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'treasure-map-digging');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'treasure-map-digging');
  assert.equal(container.children.length, 1);

  const tabs = panel.el.findAll((el) => el.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), [
    'Treasure Maps',
    'Radar & Dig Site',
    'Guardians & Loot',
  ]);

  const xssTitle = '<img src=x onerror=alert(1)><script>evil()</script>';
  rt.addMap({
    id: 'xss_map',
    title: xssTitle,
    tier: 'low',
    planetName: 'naboo',
    coords: { x: 10, y: 0, z: 10 },
    digRadius: 15,
    seed: 7,
  });

  // Literal XSS text rendered safely with zero injected IMG/SCRIPT nodes
  const mapTitle = panel.el.findAll((el) => el.dataset.role === 'map-title')[0];
  assert.equal(mapTitle.textContent, xssTitle);
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length, 0);

  // Click Decrypt -> decoded
  const decryptBtn = panel.el.findAll((el) => el.dataset.action === 'decrypt-map')[0];
  assert.equal(decryptBtn.disabled, false);
  decryptBtn.click();
  assert.equal(rt.getSnapshot().selectedMap.state, 'decoded');
  assert.equal(
    panel.el.findAll((el) => el.dataset.action === 'decrypt-map')[0].disabled,
    true,
  );

  // Click Select -> searching
  panel.el.findAll((el) => el.dataset.action === 'select-map')[0].click();
  assert.equal(rt.getSnapshot().selectedMap.state, 'searching');

  // Switch to Radar & Dig Site tab
  tabs[1].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'radar')[0].hidden, false);
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'maps')[0].hidden, true);

  rt.updatePlayerPosition({ planetName: 'naboo', x: 10, y: 0, z: 10 });
  const digBtn = panel.el.findAll((el) => el.dataset.action === 'dig-chest')[0];
  assert.equal(digBtn.disabled, false);
  digBtn.click();
  assert.equal(rt.getSnapshot().selectedMap.state, 'guarded');

  // Switch to Guardians & Loot tab and defeat all guardians
  tabs[2].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'guardians')[0].hidden, false);
  const defeatBtns = panel.el.findAll((el) => el.dataset.action === 'defeat-guardian');
  assert.equal(defeatBtns.length, 2);
  defeatBtns[0].click();
  panel.el.findAll((el) => el.dataset.action === 'defeat-guardian')[1].click();
  assert.equal(rt.getSnapshot().selectedMap.state, 'unlocked');

  // Click Loot -> looted
  const lootBtn = panel.el.findAll((el) => el.dataset.action === 'loot-chest')[0];
  assert.equal(lootBtn.disabled, false);
  lootBtn.click();
  assert.equal(rt.getSnapshot().selectedMap.state, 'looted');
  assert.equal(lootBtn.disabled, true);

  // Idempotent destroy cleans DOM and listeners
  const rootEl = panel.el;
  assert.ok(rootEl.totalListeners() > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(rootEl.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only APIs, zero Math.random, zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-treasure-map-digging.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-treasure-map-digging.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-treasure-map-digging.js must have zero unsafe sinks');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must be free of Node-only APIs');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public module must be free of Node-only APIs');

  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false, 'lib module must not use Math.random()');
  assert.equal(/\bMath\.random\s*\(/.test(pubSrc), false, 'public module must not use Math.random()');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');

  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}`, 'i');
  assert.equal(forbiddenBrandRe.test(libSrc), false, 'lib module contains forbidden term');
  assert.equal(forbiddenBrandRe.test(pubSrc), false, 'public module contains forbidden term');
});

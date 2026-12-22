import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SPACE_HAZARD_ZONES,
  SPACE_HAZARD_COUNTERMEASURES,
  SPACE_HAZARD_SEVERITY_TIERS,
  SPACE_HAZARD_TYPES,
  SPACE_HAZARD_TYPE_CATALOG,
  SPACE_HAZARD_WIRE_TAGS,
  computeHazardTickRates,
  createSpaceNebulaHazardsRuntime,
  decodeShipHazardContext,
} from '../lib/parity/live-space-nebula-hazards.js';
import {
  BASELINE_PACKAGE_IDS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { opcode } from '../lib/login.js';
import { mountSpaceNebulaHazardsPanel } from '../public/parity-space-nebula-hazards.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.hidden = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    this.children.push(child);
    child.parentNode = this;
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

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(eventName, handler) {
    let list = this._listeners.get(eventName);
    if (!list) {
      list = [];
      this._listeners.set(eventName, list);
    }
    list.push(handler);
  }

  removeEventListener(eventName, handler) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(eventName) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    for (const handler of [...list]) {
      handler({ type: eventName, target: this });
    }
  }

  totalListenerCount() {
    let total = 0;
    for (const list of this._listeners.values()) total += list.length;
    for (const child of this.children) total += child.totalListenerCount();
    return total;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findFirst(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function makeShipDeltasPacket(updates, packageId = BASELINE_PACKAGE_IDS.SHARED_NP, targetId = 77n) {
  // Each update is { index: u16, value: f32 }.
  const payloadLen = 2 + 2 + updates.length * 6;
  const totalLen = 2 + 4 + 8 + 4 + 1 + 4 + payloadLen;
  const bytes = new Uint8Array(totalLen);
  const view = new DataView(bytes.buffer);
  let pos = 0;
  view.setUint16(pos, 5, true); pos += 2;
  view.setUint32(pos, opcode('DeltasMessage'), true); pos += 4;
  view.setBigInt64(pos, targetId, true); pos += 8;
  const tag = SHIP_OBJECT_TAGS.SHIP; // 'PIHS'
  for (let i = 0; i < 4; i += 1) bytes[pos + i] = tag.charCodeAt(i);
  pos += 4;
  bytes[pos] = packageId; pos += 1;
  view.setUint32(pos, payloadLen, true); pos += 4;
  view.setUint16(pos, updates.length, true); pos += 2;
  view.setUint16(pos, 0, true); pos += 2; // unused padding? Wait - check DeltasMessage schema below.
  for (const upd of updates) {
    view.setUint16(pos, upd.index, true); pos += 2;
    view.setFloat32(pos, upd.value, true); pos += 4;
  }
  return bytes;
}

function makeValidShipDeltasPacket(updates, packageId = BASELINE_PACKAGE_IDS.SHARED_NP, targetId = 77n) {
  // object-baselines-ship.js parseShipDeltasMessage reads u16 updateCount then (u16 index, field value)*
  const payloadLen = 2 + updates.length * 6;
  const totalLen = 2 + 4 + 8 + 4 + 1 + 4 + payloadLen;
  const bytes = new Uint8Array(totalLen);
  const view = new DataView(bytes.buffer);
  let pos = 0;
  view.setUint16(pos, 5, true); pos += 2;
  view.setUint32(pos, opcode('DeltasMessage'), true); pos += 4;
  view.setBigInt64(pos, targetId, true); pos += 8;
  const tag = SHIP_OBJECT_TAGS.SHIP;
  for (let i = 0; i < 4; i += 1) bytes[pos + i] = tag.charCodeAt(i);
  pos += 4;
  bytes[pos] = packageId; pos += 1;
  view.setUint32(pos, payloadLen, true); pos += 4;
  view.setUint16(pos, updates.length, true); pos += 2;
  for (const upd of updates) {
    view.setUint16(pos, upd.index, true); pos += 2;
    view.setFloat32(pos, upd.value, true); pos += 4;
  }
  return bytes;
}

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], `${path}[${i}]`);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

test('parity wiring: SHIP/PIHS tags, catalog constants, and decodeShipHazardContext', () => {
  assert.equal(SPACE_HAZARD_WIRE_TAGS.shipObjectTag, 'SHIP');
  assert.equal(SPACE_HAZARD_WIRE_TAGS.shipWireTag, 'PIHS');
  assert.equal(SPACE_HAZARD_WIRE_TAGS.resolvedObjectType, 'SHIP');
  assert.equal(SPACE_HAZARD_WIRE_TAGS.paritySupportsShipTag, true);
  assert.ok(PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.SHIP));

  assert.deepEqual(SPACE_HAZARD_TYPES, [
    'ion_nebula',
    'radiation_cloud',
    'corrosive_gas',
    'micro_asteroid_belt',
    'gravity_well',
    'emp_squall',
  ]);
  assert.equal(SPACE_HAZARD_SEVERITY_TIERS.length, 5);
  assert.equal(SPACE_HAZARD_COUNTERMEASURES.length, 4);
  assert.equal(DEFAULT_SPACE_HAZARD_ZONES.length, 6);
  for (const typeKey of SPACE_HAZARD_TYPES) {
    assert.ok(Object.hasOwn(SPACE_HAZARD_TYPE_CATALOG, typeKey));
  }

  // SHIP_PKG_3 fields: client(4) + tangible(9) = 13 -> slideDampener=13, currentChassisHitPoints=14,
  // maximumChassisHitPoints=15, chassisType=16, 5 packed maps(17..21), shieldHitpointsFrontMaximum=22,
  // shieldHitpointsBackMaximum=23.
  const pkg3Pkt = makeValidShipDeltasPacket([
    { index: 14, value: 900 },
    { index: 15, value: 1500 },
    { index: 22, value: 650 },
    { index: 23, value: 550 },
  ], BASELINE_PACKAGE_IDS.SHARED);
  const ctx = decodeShipHazardContext(pkg3Pkt);
  assert.ok(ctx);
  assert.equal(ctx.wireTag, 'PIHS');
  assert.equal(ctx.objectType, 'SHIP');
  assert.equal(ctx.currentChassisHitPoints, 900);
  assert.equal(ctx.maximumChassisHitPoints, 1500);
  assert.equal(ctx.shieldHitpointsFrontMaximum, 650);
  assert.equal(ctx.shieldHitpointsBackMaximum, 550);

  // Runtime initialized from SHIP/PIHS packet adopts decoded vitals.
  const rt = createSpaceNebulaHazardsRuntime({ initialShipPacket: pkg3Pkt });
  const snap = rt.getSnapshot();
  assert.equal(snap.ship.hull, 900);
  assert.equal(snap.ship.hullMax, 1500);
  assert.equal(snap.ship.shieldFrontMax, 650);
  assert.equal(snap.ship.shieldBackMax, 550);
  assert.equal(snap.parity.shipContextLoaded, true);

  // Malformed packets return null safely.
  assert.equal(decodeShipHazardContext(null), null);
  assert.equal(decodeShipHazardContext(new Uint8Array(4)), null);
  assert.equal(decodeShipHazardContext(makeShipDeltasPacket([{ index: 14, value: 900 }], BASELINE_PACKAGE_IDS.SHARED)), null);
});

test('zone entry/exit, damage tick math, shield overflow, speed scaling, and recharge', () => {
  const rt = createSpaceNebulaHazardsRuntime({ initialNowMs: 0 });

  // Leaving when not inside fails cleanly.
  assert.equal(rt.leaveZone().ok, false);

  // Enter ion nebula (moderate severity, shield=18/s, cap=14/s, sensor=5/s).
  assert.equal(rt.enterZone('tat_ion_nebula').ok, true);
  const before = rt.getSnapshot();
  assert.equal(before.activeZoneId, 'tat_ion_nebula');
  assert.equal(before.activeZone.distanceToExit, 1200);
  assert.ok(before.activeZone.safeExitEtaSec > 0);

  const after1s = rt.tick(1000);
  assert.ok(after1s.ship.shieldTotal < before.ship.shieldTotal);
  assert.ok(after1s.ship.capacitor < before.ship.capacitor);
  assert.ok(after1s.ship.sensors < before.ship.sensors);
  assert.ok(after1s.activeZone.distanceToExit < before.activeZone.distanceToExit);
  assert.equal(after1s.tickCount, 1);
  assert.equal(after1s.totalElapsedMs, 1000);

  // Micro-asteroid belt scales damage sharply with ship speed.
  const slowRates = computeHazardTickRates(
    { type: 'micro_asteroid_belt', severity: 'high' },
    { speed: 10, maxSpeed: 120, countermeasures: {} },
  );
  const fastRates = computeHazardTickRates(
    { type: 'micro_asteroid_belt', severity: 'high' },
    { speed: 120, maxSpeed: 120, countermeasures: {} },
  );
  assert.ok(fastRates.hullDmgPerSec > slowRates.hullDmgPerSec * 2);
  assert.ok(fastRates.shieldDmgPerSec > slowRates.shieldDmgPerSec * 2);

  // Shield overflow bleeds into hull.
  rt.setShields({ front: 5, back: 5 });
  const preOverflowHull = rt.getSnapshot().ship.hull;
  const pulse = rt.triggerHazardPulse(1.5);
  assert.equal(pulse.ok, true);
  assert.equal(rt.getSnapshot().ship.shieldTotal, 0);
  assert.ok(rt.getSnapshot().ship.hull < preOverflowHull);

  // Exiting allows shields, capacitor, and sensors to recharge deterministically.
  assert.equal(rt.leaveZone().ok, true);
  const postLeave = rt.getSnapshot();
  const afterRecharge = rt.tick(3000);
  assert.ok(afterRecharge.ship.shieldTotal > postLeave.ship.shieldTotal);
  assert.ok(afterRecharge.ship.capacitor > postLeave.ship.capacitor);
  assert.ok(afterRecharge.ship.sensors > postLeave.ship.sensors);
  // Hull does not auto-repair outside zone.
  assert.equal(afterRecharge.ship.hull, postLeave.ship.hull);
});

test('countermeasures mitigation reduces hazard damage and gravity well drag', () => {
  const ionZone = { type: 'ion_nebula', severity: 'high' };
  const baseIon = computeHazardTickRates(ionZone, { speed: 80, maxSpeed: 120, countermeasures: {} });
  const polIon = computeHazardTickRates(ionZone, {
    speed: 80,
    maxSpeed: 120,
    countermeasures: { shield_polarity: true },
  });
  assert.ok(polIon.shieldDmgPerSec < baseIon.shieldDmgPerSec * 0.6);

  const gasZone = { type: 'corrosive_gas', severity: 'high' };
  const baseGas = computeHazardTickRates(gasZone, { speed: 80, maxSpeed: 120, countermeasures: {} });
  const plateGas = computeHazardTickRates(gasZone, {
    speed: 80,
    maxSpeed: 120,
    countermeasures: { hull_plating: true },
  });
  assert.ok(plateGas.hullDmgPerSec < baseGas.hullDmgPerSec * 0.6);

  const empZone = { type: 'emp_squall', severity: 'severe' };
  const baseEmp = computeHazardTickRates(empZone, { speed: 80, maxSpeed: 120, countermeasures: {} });
  const ecmEmp = computeHazardTickRates(empZone, {
    speed: 80,
    maxSpeed: 120,
    countermeasures: { ecm_filter: true },
  });
  assert.ok(ecmEmp.sensorDrainPerSec < baseEmp.sensorDrainPerSec * 0.5);
  assert.ok(ecmEmp.capacitorDmgPerSec < baseEmp.capacitorDmgPerSec * 0.7);

  const gravZone = { type: 'gravity_well', severity: 'severe' };
  const baseGrav = computeHazardTickRates(gravZone, { speed: 100, maxSpeed: 120, countermeasures: {} });
  const boostGrav = computeHazardTickRates(gravZone, {
    speed: 100,
    maxSpeed: 120,
    countermeasures: { booster_diversion: true },
  });
  assert.ok(boostGrav.effectiveSpeed > baseGrav.effectiveSpeed);
});

test('warning hysteresis prevents flapping between enter and exit thresholds', () => {
  const rt = createSpaceNebulaHazardsRuntime({
    initialNowMs: 0,
    warnEnterThreshold: 0.45,
    warnExitThreshold: 0.25,
  });

  // Low severity EMP squall (warningBase = 0.28): stays below enter threshold (0.45).
  rt.enterZone('nab_emp_squall');
  assert.equal(rt.getSnapshot().warning.active, false);
  assert.ok(rt.getSnapshot().warning.score < 0.45);

  // Trigger a pulse to push warningScore above 0.45 -> warning engages.
  rt.triggerHazardPulse(1.5);
  assert.equal(rt.getSnapshot().warning.active, true);
  assert.ok(rt.getSnapshot().warning.score >= 0.45);

  // Decay into the hysteresis band (0.25 < score < 0.45) -> must stay ACTIVE.
  rt.tick(2000);
  const mid = rt.getSnapshot();
  assert.ok(mid.warning.score > 0.25 && mid.warning.score < 0.45, `expected score in hysteresis band, got ${mid.warning.score}`);
  assert.equal(mid.warning.active, true, 'must remain active inside hysteresis band');

  // Exit zone and decay pulse boost to zero -> warning clears cleanly.
  rt.leaveZone();
  rt.tick(10_000);
  assert.equal(rt.getSnapshot().warning.active, false);
  assert.equal(rt.getSnapshot().warning.level, 'clear');
});

test('prototype-key guards, non-finite guards, monotonic clock, bounded caps, and deep freeze', () => {
  const rt = createSpaceNebulaHazardsRuntime({
    initialNowMs: 1000,
    maxZones: 8,
    maxLogEntries: 5,
  });

  // Prototype-key rejection.
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.enterZone(bad).ok, false);
    assert.equal(rt.setCountermeasure(bad, true).ok, false);
    assert.equal(rt.registerZone({ id: bad, type: 'ion_nebula', severity: 'low' }).ok, false);
  }

  // Non-finite guards.
  assert.equal(rt.setShipSpeed(NaN).ok, false);
  assert.equal(rt.setShipSpeed(Infinity).ok, false);
  assert.equal(rt.setShipSpeed(-5).ok, false);
  assert.equal(rt.setShields(NaN).ok, false);
  assert.equal(rt.setShields({ front: Infinity }).ok, false);
  assert.equal(rt.registerZone({ id: 'bad_rad', type: 'ion_nebula', severity: 'low', radius: NaN }).ok, false);

  // Speed 0 produces null safeExitEtaSec (never Infinity).
  rt.enterZone('tat_ion_nebula');
  rt.setShipSpeed(0);
  assert.equal(rt.getSnapshot().activeZone.safeExitEtaSec, null);
  rt.setShipSpeed(80);
  assert.equal(rt.triggerHazardPulse(NaN).ok, false);
  assert.equal(rt.triggerHazardPulse(-1).ok, false);

  // Monotonic clock ignores backward and non-finite timestamps.
  const t1 = rt.tick(2000);
  assert.equal(t1.nowMs, 2000);
  const tBack = rt.tick(500);
  assert.equal(tBack.nowMs, 2000);
  assert.equal(tBack.tickCount, t1.tickCount);
  const tNan = rt.tick(NaN);
  assert.equal(tNan.nowMs, 2000);

  // Zone cap enforced (6 seeded + 2 more = 8 max).
  assert.equal(rt.registerZone({ id: 'custom_1', type: 'ion_nebula', severity: 'low' }).ok, true);
  assert.equal(rt.registerZone({ id: 'custom_2', type: 'emp_squall', severity: 'low' }).ok, true);
  assert.equal(rt.registerZone({ id: 'custom_3', type: 'corrosive_gas', severity: 'low' }).ok, false);
  assert.equal(rt.getSnapshot().zoneCount, 8);

  // Event log FIFO cap enforced.
  for (let i = 0; i < 6; i += 1) {
    rt.triggerHazardPulse(0.5);
  }
  assert.equal(rt.getSnapshot().log.length, 5);

  // Deep freeze immutability.
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);

  // Reset & subscribe/unsubscribe.
  let seen = 0;
  const unsub = rt.subscribe(() => { seen += 1; });
  rt.setShipSpeed(60);
  assert.equal(seen, 1);
  unsub();
  unsub();
  rt.setShipSpeed(70);
  assert.equal(seen, 1);

  const resetSnap = rt.reset();
  assert.equal(resetSnap.activeZoneId, null);
  assert.equal(resetSnap.nowMs, 1000);
  assert.equal(resetSnap.tickCount, 0);
  assert.equal(resetSnap.log.length, 0);
  assertDeepFrozen(resetSnap);
});

test('UI panel mounts with 3 tabs, handles actions, renders XSS safely, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = new MockElement('div', doc);
  const rt = createSpaceNebulaHazardsRuntime({ initialNowMs: 0 });
  const panel = mountSpaceNebulaHazardsPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'space-nebula-hazards');
  assert.equal(container.children.length, 1);

  // Verify exact 3 tabs.
  const tabBtns = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Hazard Zones', 'Ship Systems', 'Exposure Log']);

  // Enter a zone via rendered button.
  const enterBtn = panel.el.findFirst((n) => n.getAttribute('data-hazard-enter') === 'tat_ion_nebula');
  assert.ok(enterBtn);
  enterBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeZoneId, 'tat_ion_nebula');

  // Switch to Ship Systems tab and toggle countermeasure.
  tabBtns[1].dispatchEvent('click');
  assert.equal(panel.el.findFirst((n) => n.getAttribute('data-hazard-panel') === 'systems').hidden, false);
  const polBtn = panel.el.findFirst((n) => n.getAttribute('data-hazard-cm') === 'shield_polarity');
  assert.ok(polBtn);
  polBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().ship.countermeasures.shield_polarity, true);
  assert.equal(polBtn.getAttribute('aria-pressed'), 'true');

  // Trigger pulse & advance tick.
  const pulseBtn = panel.el.findFirst((n) => n.getAttribute('data-hazard-action') === 'pulse');
  const tickBtn = panel.el.findFirst((n) => n.getAttribute('data-hazard-action') === 'tick');
  pulseBtn.dispatchEvent('click');
  tickBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().pulseCount, 1);
  assert.equal(rt.getSnapshot().tickCount, 1);

  // Switch to Exposure Log tab and verify log entries rendered.
  tabBtns[2].dispatchEvent('click');
  assert.equal(panel.el.findFirst((n) => n.getAttribute('data-hazard-panel') === 'log').hidden, false);
  const logItems = panel.el.findAll((n) => n.className === 'parity-space-hazards-log-item');
  assert.ok(logItems.length > 0);

  // XSS safety check via textContent only.
  const xssSnap = {
    ...rt.getSnapshot(),
    activeZone: {
      ...rt.getSnapshot().activeZone,
      label: '<script>alert(1)</script>',
      sector: '<img src=x onerror=alert(2)>',
    },
  };
  panel.update(xssSnap);
  const summaryEl = panel.el.findFirst((n) => n.getAttribute('data-hazard-field') === 'active-zone-summary');
  assert.match(summaryEl.textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Idempotent destroy removes listeners & element.
  assert.ok(panel.el.totalListenerCount() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.totalListenerCount(), 0);
  assert.equal(container.children.length, 0);
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero byte-buffer globals, zero host paths, zero forbidden brand terms', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-space-nebula-hazards.js');
  const uiPath = join(REPO_ROOT, 'public/parity-space-nebula-hazards.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-space-nebula-hazards.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*(?:=|\()|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI panel must not use unsafe DOM/eval sinks');

  const bufWord = 'Buf' + 'fer';
  const nodeDepRe = new RegExp(`(?:from\\s+['"]node:|import\\s*\\(\\s*['"]node:|\\b${bufWord}\\b)`);
  assert.equal(nodeDepRe.test(libSrc), false, 'Runtime module must have zero node:* imports and zero bare byte-buffer global');
  assert.equal(nodeDepRe.test(uiSrc), false, 'UI panel must have zero node:* imports and zero bare byte-buffer global');
  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'Runtime module must pass scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'UI panel must pass scanNodeOnlyUsage');

  const dateNowRe = new RegExp(`\\b${'Date.' + 'now'}\\s*\\(`);
  assert.equal(dateNowRe.test(libSrc), false, 'Runtime module must not fall back to Date.now()');
  assert.equal(dateNowRe.test(uiSrc), false, 'UI panel must not call Date.now()');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const mathRandomRe = new RegExp(`\\b${'Math.' + 'random'}\\s*\\(`);
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains hardcoded host path`);
    assert.equal(mathRandomRe.test(src), false, `${label} uses non-deterministic RNG`);
  }

  const forbiddenWord1 = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  const forbiddenWord2 = new RegExp(`\\b${'ledg' + 'end'}\\b`, 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(forbiddenWord1.test(src), false, `${label} contains forbidden brand term`);
    assert.equal(forbiddenWord2.test(src), false, `${label} contains forbidden brand term`);
  }
});

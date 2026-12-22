import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  POB_HULL_CATALOG,
  POB_HULL_IDS,
  TURRET_LIMITS,
  TURRET_PARITY_META,
  TURRET_POSITIONS,
  TURRET_TABS,
  computeArcCoverage,
  createSpaceGunnerTurretsRuntime,
} from '../lib/parity/live-space-gunner-turrets.js';
import {
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
} from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { mountSpaceGunnerTurretsPanel } from '../public/parity-space-gunner-turrets.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.className = '';
    this.type = '';
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._textContent = '';
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    this._textContent = String(v ?? '');
    this.children = [];
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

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

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this });
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }

  findOne(pred) {
    return this.findAll(pred)[0] ?? null;
  }

  listenerCount(type) {
    if (type) return this._listeners.get(type)?.size ?? 0;
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    return total;
  }
}

function createMockDocument() {
  const createdTags = [];
  const doc = {
    createdTags,
    createElement(tag) {
      createdTags.push(String(tag).toLowerCase());
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function assertDeeplyFrozen(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected object to be frozen: ${JSON.stringify(value).slice(0, 80)}`);
  for (const key of Object.keys(value)) {
    assertDeeplyFrozen(value[key], seen);
  }
}

test('wires SHIP/PIHS object baselines, parity registry, and classic POB hulls', () => {
  assert.equal(TURRET_PARITY_META.shipWireTag, SHIP_OBJECT_TAGS.SHIP);
  assert.equal(TURRET_PARITY_META.shipWireTag, 'PIHS');
  assert.equal(TURRET_PARITY_META.shipObjectType, WIRE_TAG_TO_SHIP_OBJECT.PIHS);
  assert.equal(TURRET_PARITY_META.shipTagRegistered, PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.SHIP));
  assert.equal(TURRET_PARITY_META.shipAmmoFieldsVerified, true);
  assert.ok(Array.isArray(SHIP_OBJECT_SCHEMAS.SHIP[1]));
  assert.deepEqual(TURRET_POSITIONS, ['upper', 'lower', 'port', 'starboard', 'aft']);
  assert.deepEqual(TURRET_TABS, ['stations', 'coverage', 'log']);
  assert.deepEqual(POB_HULL_IDS, ['yt1300', 'vt49_decimator', 'ykl37r', 'sorosuub_luxury_yacht', 'gunship']);
  assert.equal(POB_HULL_CATALOG.gunship.stations.length, 5);
  assert.equal(TURRET_LIMITS.shipWireTag, 'PIHS');

  const rt = createSpaceGunnerTurretsRuntime();
  assert.equal(Object.isFrozen(rt), true);
  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.hull.id, 'yt1300');
  assert.equal(snap.ammoSummary.conservationDelta, 0);
});

test('assignGunner, vacateStation, and hull switching manage crew cleanly', () => {
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'gunship' });

  // Fire fails when unmanned.
  const unmannedFire = rt.fireTurret('upper');
  assert.equal(unmannedFire.ok, false);
  assert.equal(unmannedFire.reason, 'station_unmanned');

  // Assign using both object and string forms.
  const a1 = rt.assignGunner('upper', { gunnerId: 'solo_1', gunnerName: 'Han', skill: 0.9 });
  assert.equal(a1.ok, true);
  assert.equal(a1.gunner.name, 'Han');
  const a2 = rt.assignGunner('aft', 'Chewie', 0.85);
  assert.equal(a2.ok, true);
  assert.equal(a2.gunner.skill, 0.85);

  let snap = rt.getSnapshot();
  assert.equal(snap.stations.find((s) => s.id === 'upper').manned, true);
  assert.equal(snap.stations.find((s) => s.id === 'aft').manned, true);
  assert.equal(snap.stations.find((s) => s.id === 'port').manned, false);

  // Vacate works and rejects double-vacate.
  assert.equal(rt.vacateStation('aft').ok, true);
  assert.equal(rt.vacateStation('aft').ok, false);

  // Switching hull clears prior stations and reload queue.
  assert.equal(rt.selectPobShip('sorosuub_luxury_yacht').ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.hull.id, 'sorosuub_luxury_yacht');
  assert.deepEqual(snap.stations.map((s) => s.id), ['port', 'starboard']);
  assert.equal(snap.stations.every((s) => !s.manned), true);
  assert.equal(snap.reloadQueue.length, 0);
});

test('firing arcs, +/-180 aft wrap-around, and blind-spot detection work across hulls', () => {
  // Sorosuub Luxury Yacht has only port (-90 ±85) and starboard (+90 ±85) pods.
  // Dead fore (0°) and dead aft (180°) are true blind spots.
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'sorosuub_luxury_yacht' });
  rt.assignGunner('port', { gunnerId: 'g_port', gunnerName: 'PortGunner', skill: 0.8 });
  rt.assignGunner('starboard', { gunnerId: 'g_stbd', gunnerName: 'StbdGunner', skill: 0.8 });

  const fore = rt.setTargetBearing(0, 0, 350);
  assert.equal(fore.ok, true);
  assert.equal(fore.isBlindSpot, true);
  assert.deepEqual(fore.coveringStations, []);
  const blindFire = rt.fireTurret('port');
  assert.equal(blindFire.ok, false);
  assert.equal(blindFire.reason, 'blind_spot');

  const aft = rt.setTargetBearing(180, 0, 350);
  assert.equal(aft.isBlindSpot, true);

  const portTarget = rt.setTargetBearing(-90, 5, 350);
  assert.equal(portTarget.isBlindSpot, false);
  assert.deepEqual(portTarget.mannedCoveringStations, ['port']);
  assert.equal(rt.fireTurret('starboard').reason, 'out_of_arc');
  assert.equal(rt.fireTurret('port').ok, true);

  // YKL-37R aft turret centered at 180° ±75° wraps around ±180°.
  assert.equal(rt.selectPobShip('ykl37r').ok, true);
  rt.assignGunner('aft', 'TailGunner', 0.8);
  assert.equal(rt.setTargetBearing(-170, 0, 400).mannedCoveringStations.includes('aft'), true);
  assert.equal(rt.setTargetBearing(170, 0, 400).mannedCoveringStations.includes('aft'), true);
  assert.equal(rt.fireTurret('aft').ok, true);

  const cov = computeArcCoverage(POB_HULL_CATALOG.gunship.stations);
  assert.ok(cov.totalCoveragePct > 50);
  assert.equal(cov.totalSamples, cov.coveredSamples + cov.blindSpotSamples);
});

test('capacitor drains on fire, rejects low energy, recharges monotonically via tick', () => {
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'yt1300', initialNowMs: 1000 });
  rt.assignGunner('upper', 'Han', 0.8);
  rt.setTargetBearing(0, 20, 450);

  // Lower capacitor below single shot cost (55).
  assert.equal(rt.setCapacitorLevel(30).ok, true);
  const lowShot = rt.fireTurret('upper');
  assert.equal(lowShot.ok, false);
  assert.equal(lowShot.reason, 'low_capacitor');

  // Monotonic tick ignores backwards timestamp.
  const backward = rt.tick(500);
  assert.equal(backward.ok, true);
  assert.equal(backward.advanced, false);
  assert.equal(backward.nowMs, 1000);

  // Recharge for 1 second (+85/s on YT-1300 -> 115 cap) and clear any cooldown.
  const forward = rt.tick(2000);
  assert.equal(forward.ok, true);
  assert.equal(forward.advanced, true);
  assert.equal(forward.capacitorCurrent, 115);

  const okShot = rt.fireTurret('upper');
  assert.equal(okShot.ok, true);
  assert.equal(okShot.capacitorCurrent, 60);

  // Immediate second shot blocked by refire cooldown (450ms).
  assert.equal(rt.fireTurret('upper').reason, 'refire_cooldown');
  rt.tick(2450);
  assert.equal(rt.fireTurret('upper').ok, true);

  // Clamping capacitor level above max caps to max; negative clamps to 0.
  assert.equal(rt.setCapacitorLevel(99999).capacitorCurrent, 1200);
  assert.equal(rt.setCapacitorLevel(-50).capacitorCurrent, 0);
});

test('ordnance reload queue executes FIFO with strict ammo conservation', () => {
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'yt1300', initialNowMs: 0 });
  rt.assignGunner('upper', 'UpperG', 0.8);
  rt.assignGunner('lower', 'LowerG', 0.8);

  const initialTotal = rt.getSnapshot().ammoSummary.initialTotal;
  assert.equal(initialTotal, 120); // (12+48)*2

  // Fire 2 shots upper (elev +20) and 2 shots lower (elev -20).
  rt.setTargetBearing(0, 20, 450);
  assert.equal(rt.fireTurret('upper').ok, true);
  rt.tick(500);
  assert.equal(rt.fireTurret('upper').ok, true);

  rt.setTargetBearing(0, -20, 450);
  assert.equal(rt.fireTurret('lower').ok, true);
  rt.tick(1000);
  assert.equal(rt.fireTurret('lower').ok, true);

  // Queue both reloads: upper should be active, lower queued (FIFO concurrency=1).
  const r1 = rt.startReload('upper');
  const r2 = rt.startReload('lower');
  assert.equal(r1.ok, true);
  assert.equal(r1.job.status, 'active');
  assert.equal(r2.ok, true);
  assert.equal(r2.job.status, 'queued');
  assert.equal(rt.startReload('upper').reason, 'already_reloading');
  assert.equal(rt.fireTurret('upper').reason, 'station_reloading');

  // Conservation holds mid-reload!
  let snap = rt.getSnapshot();
  assert.equal(snap.ammoSummary.conservationDelta, 0);
  assert.equal(snap.ammoSummary.inReload, 4);

  // Advance 2500ms -> upper completes, lower becomes active.
  const t1 = rt.tick(3500);
  assert.deepEqual(t1.completedReloads.map((c) => c.stationId), ['upper']);
  snap = rt.getSnapshot();
  assert.equal(snap.stations.find((s) => s.id === 'upper').ammoCurrent, 12);
  assert.equal(snap.reloadQueue.length, 1);
  assert.equal(snap.reloadQueue[0].stationId, 'lower');
  assert.equal(snap.reloadQueue[0].status, 'active');
  assert.equal(snap.ammoSummary.conservationDelta, 0);

  // Advance another 3000ms -> lower completes too.
  const t2 = rt.tick(6500);
  assert.deepEqual(t2.completedReloads.map((c) => c.stationId), ['lower']);
  snap = rt.getSnapshot();
  assert.equal(snap.reloadQueue.length, 0);
  assert.equal(snap.stations.find((s) => s.id === 'lower').ammoCurrent, 12);
  assert.equal(snap.ammoSummary.fired, 4);
  assert.equal(snap.ammoSummary.reserve, 92);
  assert.equal(snap.ammoSummary.conservationDelta, 0);

  // Full magazine rejects reload.
  assert.equal(rt.startReload('upper').reason, 'magazine_full');
});

test('gunner hit-rate estimate scales deterministically with skill, centrality, range, and capacitor', () => {
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'vt49_decimator' });
  rt.assignGunner('upper', 'Ace', 1.0);
  rt.setTargetBearing(0, 35, 500); // Dead center of arc, optimal range.
  const centerHighCap = rt.getSnapshot().stations.find((s) => s.id === 'upper').estimatedHitRate;

  // Lower skill reduces estimate.
  rt.assignGunner('upper', 'Rookie', 0.2);
  const rookieRate = rt.getSnapshot().stations.find((s) => s.id === 'upper').estimatedHitRate;
  assert.ok(centerHighCap > rookieRate);

  // Edge of azimuth arc reduces estimate.
  rt.assignGunner('upper', 'Ace', 1.0);
  rt.setTargetBearing(145, 35, 500);
  const edgeRate = rt.getSnapshot().stations.find((s) => s.id === 'upper').estimatedHitRate;
  assert.ok(centerHighCap > edgeRate);

  // Far beyond optimal range reduces estimate.
  rt.setTargetBearing(0, 35, 2500);
  const farRate = rt.getSnapshot().stations.find((s) => s.id === 'upper').estimatedHitRate;
  assert.ok(centerHighCap > farRate);
  assert.ok(farRate >= TURRET_LIMITS.minHitRate);
  assert.ok(centerHighCap <= TURRET_LIMITS.maxHitRate);
});

test('prototype-key, non-finite, cap, deep-freeze, subscribe, and reset guards hold', () => {
  const rt = createSpaceGunnerTurretsRuntime({ maxFireLog: 5, maxSubscribers: 2 });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.selectPobShip(badKey).ok, false);
    assert.equal(rt.assignGunner(badKey, 'Bad').ok, false);
    assert.equal(rt.vacateStation(badKey).ok, false);
    assert.equal(rt.fireTurret(badKey).ok, false);
    assert.equal(rt.startReload(badKey).ok, false);
  }
  assert.equal(rt.assignGunner('upper', JSON.parse('{"__proto__":{},"gunnerName":"X"}')).ok, false);
  assert.equal(rt.assignGunner('upper', JSON.parse('{"constructor":{},"gunnerName":"X"}')).ok, false);
  assert.equal(rt.assignGunner('upper', JSON.parse('{"prototype":{},"gunnerName":"X"}')).ok, false);
  assert.equal(rt.assignGunner('upper', { gunnerName: 'X', skill: Number.NaN }).ok, false);
  assert.equal(rt.setTargetBearing(JSON.parse('{"__proto__":{},"azimuthDeg":0,"elevationDeg":0}')).ok, false);

  // Injectable clock drives tick() without wall-clock fallback.
  let clockMs = 100;
  const clocked = createSpaceGunnerTurretsRuntime({ clock: () => clockMs });
  clockMs = 600;
  assert.equal(clocked.tick().nowMs, 600);
  clockMs = 200; // backwards read ignored
  assert.equal(clocked.tick().nowMs, 600);
  assert.equal(rt.setTargetBearing(Number.POSITIVE_INFINITY, 0, 400).ok, false);
  assert.equal(rt.setTargetBearing(0, Number.NaN, 400).ok, false);
  assert.equal(rt.setTargetBearing(0, 95, 400).ok, false);
  assert.equal(rt.setTargetBearing(0, 0, -10).ok, false);
  assert.equal(rt.setCapacitorLevel(Number.NaN).ok, false);
  assert.equal(rt.setCapacitorLevel(Number.NEGATIVE_INFINITY).ok, false);
  assert.equal(rt.tick(Number.NaN).ok, false);

  // Bounded fireLog cap.
  for (let i = 0; i < 10; i += 1) {
    rt.assignGunner('upper', `Gunner_${i}`, 0.8);
  }
  assert.equal(rt.getSnapshot().fireLog.length, 5);

  // Subscriber cap + isolation.
  let seenCount = 0;
  const unsub1 = rt.subscribe(() => { seenCount += 1; });
  const unsub2 = rt.subscribe(() => { throw new Error('boom'); });
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  rt.tick(500);
  assert.equal(seenCount, 1);
  unsub1();
  unsub2();

  // Deep-freeze snapshot check.
  const snap = rt.getSnapshot();
  assertDeeplyFrozen(snap);
  assert.throws(() => { snap.hull.name = 'tampered'; }, TypeError);
  assert.throws(() => { snap.stations.push({}); }, TypeError);

  // Reset restores clean state.
  const resetSnap = rt.reset({ hullId: 'yt1300' });
  assert.equal(resetSnap.nowMs, 0);
  assert.equal(resetSnap.fireLog.length, 0);
  assert.equal(resetSnap.ammoSummary.conservationDelta, 0);
  assert.equal(resetSnap.stations.every((s) => !s.manned), true);
});

test('panel mounts with 3 tabs, handles interactions, escapes XSS via textContent, and destroys idempotently', () => {
  const doc = createMockDocument();
  const root = doc.createElement('div');
  const rt = createSpaceGunnerTurretsRuntime({ hullId: 'yt1300' });

  const mounted = mountSpaceGunnerTurretsPanel(root, rt, { document: doc });
  assert.equal(Object.isFrozen(mounted), true);
  assert.equal(mounted.el.dataset.parityFeature, 'space-gunner-turrets');
  assert.equal(mounted.el.getAttribute('data-parity-feature'), 'space-gunner-turrets');

  // Verify exact 3 tab labels.
  const tabs = mounted.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Turret Stations', 'Arc Coverage', 'Reload & Fire Log']);

  // Switch tabs.
  tabs[1].click();
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  assert.equal(mounted.el.findOne((n) => n.getAttribute('data-tabpanel') === 'coverage').hidden, false);
  assert.equal(mounted.el.findOne((n) => n.getAttribute('data-tabpanel') === 'stations').hidden, true);
  tabs[0].click();

  // XSS safety check: malicious gunner name rendered strictly as textContent.
  const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';
  const nameInput = mounted.el.findOne((n) => n.getAttribute('data-control') === 'gunner-name');
  nameInput.value = xssPayload;
  const assignBtn = mounted.el.findOne((n) => n.getAttribute('data-action') === 'assign' && n.getAttribute('data-station-id') === 'upper');
  assignBtn.click();

  assert.ok(mounted.el.textContent.includes(xssPayload));
  assert.equal(doc.createdTags.includes('script'), false);
  assert.equal(doc.createdTags.includes('img'), false);

  // Switch hull via select dropdown.
  const hullSelect = mounted.el.findOne((n) => n.getAttribute('data-control') === 'hull-select');
  hullSelect.value = 'gunship';
  hullSelect.dispatchEvent('change');
  assert.equal(rt.getSnapshot().hull.id, 'gunship');

  // Fire & reload button wiring via Arc/Stations/Log tabs.
  const tickBtn = mounted.el.findOne((n) => n.getAttribute('data-control') === 'tick-advance');
  tickBtn.click();
  assert.equal(rt.getSnapshot().nowMs, 1000);

  // Idempotent destroy releases listeners and detaches element.
  mounted.destroy();
  assert.equal(root.children.length, 0);
  mounted.update(rt.getSnapshot());
  mounted.destroy();
  assert.equal(mounted.el.listenerCount(), 0);
  const allBtns = mounted.el.findAll((n) => n.tagName === 'BUTTON');
  assert.ok(allBtns.every((b) => b.listenerCount() === 0));
});

test('static purity, zero unsafe sinks, and SWG Source branding invariants', () => {
  const files = [
    'lib/parity/live-space-gunner-turrets.js',
    'public/parity-space-gunner-turrets.js',
    'test/parity-live-space-gunner-turrets.test.js',
  ];
  const bareBinClassRe = new RegExp(`\\b${['Buf', 'fer'].join('')}\\b`);
  const wallClockRe = new RegExp(`\\b${['Date', 'now'].join('\\.')}\\s*\\(`);
  const randRe = new RegExp(`\\b${['Math', 'random'].join('\\.')}\\s*\\(`);
  const badBrandRe = new RegExp(`(?:${['leg', 'ends'].join('')}|${['led', 'gend'].join('')})`, 'i');
  const unsafeSinkRe = new RegExp(
    `\\b(?:${['inner', 'HTML'].join('')}|${['outer', 'HTML'].join('')}|${['insertAdjacent', 'HTML'].join('')}|${['document', 'write'].join('\\.')}|${['ev', 'al'].join('')}\\s*\\(|new\\s+${['Func', 'tion'].join('')})`,
  );

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(badBrandRe.test(src), false, `${rel} contains forbidden branding term`);
    assert.equal(bareBinClassRe.test(src), false, `${rel} references forbidden bare global word`);
    assert.equal(wallClockRe.test(src), false, `${rel} calls wall-clock fallback`);
    assert.equal(randRe.test(src), false, `${rel} calls Math randomness`);
    if (!rel.startsWith('test/')) {
      assert.equal(scanNodeOnlyUsage(src).length, 0, `${rel} contains Node-only usage`);
      assert.equal(unsafeSinkRe.test(src), false, `${rel} contains unsafe DOM/code sink`);
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import {
  DEFAULT_POB_STATIONS,
  POB_COMPONENT_SLOTS,
  POB_DROID_COMMANDS,
  POB_LIMITS,
  POB_POWER_SYSTEMS,
  POB_STATION_TYPES,
  createSpacePobInteriorRuntime,
} from '../lib/parity/live-space-pob-interior.js';
import { mountSpacePobInteriorPanel } from '../public/parity-space-pob-interior.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  chunks = [];
  byte(v) { this.chunks.push(Buffer.from([v & 0xff])); return this; }
  bool(v) { return this.byte(v ? 1 : 0); }
  u16(v) { const b = Buffer.allocUnsafe(2); b.writeUInt16LE(v); this.chunks.push(b); return this; }
  u32(v) { const b = Buffer.allocUnsafe(4); b.writeUInt32LE(v >>> 0); this.chunks.push(b); return this; }
  i32(v) { const b = Buffer.allocUnsafe(4); b.writeInt32LE(v); this.chunks.push(b); return this; }
  f32(v) { const b = Buffer.allocUnsafe(4); b.writeFloatLE(v); this.chunks.push(b); return this; }
  id(v) { const b = Buffer.allocUnsafe(8); b.writeBigInt64LE(BigInt(v)); this.chunks.push(b); return this; }
  text(s = '') {
    const bytes = Buffer.from(s, 'utf8');
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  wide(s = '') {
    const bytes = Buffer.from(s, 'utf16le');
    this.u32(s.length);
    this.chunks.push(bytes);
    return this;
  }
  stringId(table = '', text = '', idx = 0) {
    return this.text(table).u32(idx).text(text);
  }
  emptyMap() { return this.u32(0).u32(0); }
  emptySet() { return this.u32(0).u32(0); }
  bitArray(numBits = 0, bytes = []) {
    return this.i32(bytes.length).i32(numBits).raw(Buffer.from(bytes));
  }
  packedFloatMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [k, v] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).i32(k).f32(v);
    }
    return this;
  }
  packedIntMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [k, v] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).i32(k).i32(v);
    }
    return this;
  }
  packedWideMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [k, v] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).i32(k).wide(v);
    }
    return this;
  }
  raw(buf) { this.chunks.push(buf); return this; }
  build() { return Buffer.concat(this.chunks); }
}

function wrapObjectEnvelope(msgName, targetId, wireTag, packageId, payload) {
  return new WireWriter()
    .u16(5)
    .u32(opcode(msgName))
    .id(targetId)
    .raw(Buffer.from(wireTag, 'ascii'))
    .byte(packageId)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function buildShipDeltaPacket(targetId, packageId, updates) {
  const schema = SHIP_OBJECT_SCHEMAS.SHIP[packageId];
  const payload = new WireWriter().u16(updates.length);
  for (const [fieldName, writeValue] of updates) {
    const idx = schema.findIndex((f) => f.name === fieldName);
    assert.ok(idx >= 0, `Unknown SHIP pkg ${packageId} field: ${fieldName}`);
    payload.u16(idx);
    writeValue(payload);
  }
  return wrapObjectEnvelope('DeltasMessage', targetId, SHIP_OBJECT_TAGS.SHIP, packageId, payload.build());
}

function buildShipBaselinePkg3(targetId, overrides = {}) {
  const w = new WireWriter();
  // ClientObject pkg 3 (4)
  w.f32(1.0).stringId('space/ship', 'freighter').wide('Millennium YT').i32(1);
  // TangibleObject pkg 3 (9)
  w.u32(0).i32(0).text('').emptySet().i32(0).i32(0).i32(0).i32(5000).bool(true);
  // ShipObject pkg 3 (11)
  w.f32(0.5); // slideDampener
  w.f32(overrides.currentChassisHitPoints ?? 1800);
  w.f32(overrides.maximumChassisHitPoints ?? 3000);
  w.u32(42); // chassisType
  w.packedFloatMap(overrides.componentArmorMax ?? []);
  w.packedFloatMap(overrides.componentArmorCurrent ?? []);
  w.packedFloatMap(overrides.componentHpCurrent ?? []);
  w.packedFloatMap(overrides.componentHpMax ?? []);
  w.packedIntMap(overrides.componentFlags ?? []);
  w.f32(overrides.shieldHitpointsFrontMaximum ?? 800);
  w.f32(overrides.shieldHitpointsBackMaximum ?? 600);

  const schema = SHIP_OBJECT_SCHEMAS.SHIP[BASELINE_PACKAGE_IDS.SHARED];
  const payload = new WireWriter().u16(schema.length).raw(w.build()).build();
  return wrapObjectEnvelope('BaselinesMessage', targetId, SHIP_OBJECT_TAGS.SHIP, BASELINE_PACKAGE_IDS.SHARED, payload);
}

function buildDestroyShipComponentPacket(shipId, chassisSlot, severity = 1.0) {
  return new WireWriter()
    .u16(4)
    .u32(opcode('DestroyShipComponentMessage'))
    .id(shipId)
    .i32(chassisSlot)
    .f32(severity)
    .build();
}

function buildDestroyShipPacket(shipId, severity = 1.0) {
  return new WireWriter()
    .u16(3)
    .u32(opcode('DestroyShipMessage'))
    .id(shipId)
    .f32(severity)
    .build();
}

function buildHyperspacePacket(ownerId) {
  return new WireWriter()
    .u16(2)
    .u32(opcode('HyperspaceMessage'))
    .id(ownerId)
    .build();
}

function asOffsetUint8(bytes, pad = 3) {
  const backing = new Uint8Array(bytes.byteLength + pad + 4);
  backing.fill(0xaa);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.step = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this.ownerDocument = doc;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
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
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    listenerCount() {
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      for (const c of this.children) total += c.listenerCount();
      return total;
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
    find(predicate) {
      if (predicate(this)) return this;
      for (const c of this.children) {
        const hit = c.find(predicate);
        if (hit) return hit;
      }
      return null;
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const c of this.children) c.findAll(predicate, out);
      return out;
    }
    allText() {
      return [this.textContent, ...this.children.map((c) => c.allText())].join(' ');
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  const container = new MockElement('div');
  return { doc, container };
}

test('runtime initializes frozen API, default POB stations, and deep-frozen snapshots', () => {
  const rt = createSpacePobInteriorRuntime({ initialNowMs: 1_000 });
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(Object.keys(rt).sort(), [
    'applyMessage',
    'applyPacket',
    'assignCrew',
    'registerStation',
    'reset',
    'routePower',
    'runDroidCommand',
    'setShieldBalance',
    'subscribe',
    'tick',
    'vacateStation',
    'getSnapshot',
  ].sort());

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 1_000);
  assert.equal(snap.stations.length, DEFAULT_POB_STATIONS.length);
  assert.deepEqual(snap.stations.map((s) => s.type), POB_STATION_TYPES);
  assert.equal(snap.stationCounts.total, 5);
  assert.equal(snap.stationCounts.vacant, 5);
  assert.equal(snap.power.total, 100);
  assert.equal(snap.power.allocated, 100);
  assert.equal(snap.power.conservationDelta, 0);
  assert.equal(snap.shields.front, 500);
  assert.equal(snap.shields.back, 500);
  assert.equal(snap.shields.conservationDelta, 0);
  assert.equal(snap.droid.commands.length, Object.keys(POB_DROID_COMMANDS).length);
  assert.ok(snap.components.length >= 9);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.stations), true);
  assert.equal(Object.isFrozen(snap.stations[0]), true);
  assert.equal(Object.isFrozen(snap.power.systems), true);
  assert.throws(() => { snap.power.systems.weapons = 999; }, TypeError);
  assert.throws(() => { snap.stations.push({}); }, TypeError);
});

test('station registration, crew occupancy, move-vacates-previous, and station cap', () => {
  const rt = createSpacePobInteriorRuntime({ maxStations: 6, initialNowMs: 500 });

  assert.equal(rt.registerStation({ id: 'turret_port', type: 'upper_turret', deck: 'port_wing', label: 'Port Turret' }).ok, true);
  assert.equal(rt.registerStation({ id: 'turret_starboard', type: 'lower_turret', deck: 'starboard', label: 'Starboard' }).code, 'station_cap_reached');
  assert.equal(rt.registerStation({ id: 'bad_type', type: 'galley', deck: 'main', label: 'Galley' }).code, 'invalid_station_type');

  const a1 = rt.assignCrew('pilot_chair', 'han_solo');
  assert.equal(a1.ok, true);
  assert.equal(a1.changed, true);
  assert.equal(a1.vacatedStationId, null);

  // Moving crew member automatically vacates previous station.
  rt.tick(750);
  const a2 = rt.assignCrew('turret_upper', 'han_solo');
  assert.equal(a2.ok, true);
  assert.equal(a2.vacatedStationId, 'pilot_chair');

  let snap = rt.getSnapshot();
  assert.equal(snap.stations.find((s) => s.id === 'pilot_chair').occupantId, null);
  assert.equal(snap.stations.find((s) => s.id === 'pilot_chair').status, 'vacant');
  assert.equal(snap.stations.find((s) => s.id === 'turret_upper').occupantId, 'han_solo');
  assert.equal(snap.stations.find((s) => s.id === 'turret_upper').occupiedAtMs, 750);
  assert.equal(snap.stationCounts.occupied, 1);

  const vac = rt.vacateStation('turret_upper');
  assert.equal(vac.ok, true);
  assert.equal(vac.changed, true);
  assert.equal(vac.previousMemberId, 'han_solo');
  assert.equal(rt.vacateStation('turret_upper').changed, false);

  // Offline/destroyed stations cannot accept crew.
  rt.registerStation({ id: 'turret_port', type: 'upper_turret', status: 'offline' });
  assert.equal(rt.assignCrew('turret_port', 'chewie').code, 'station_offline');
  rt.registerStation({ id: 'turret_port', type: 'upper_turret', status: 'destroyed' });
  assert.equal(rt.assignCrew('turret_port', 'chewie').code, 'station_destroyed');
});

test('power routing enforces exact conservation across deterministic fractional transfers', () => {
  const rt = createSpacePobInteriorRuntime({ powerTotal: 100 });
  const initialTotal = rt.getSnapshot().power.total;

  // Deterministic sequence of fractional & over-limit shunts.
  const moves = [
    ['engines', 'weapons', 3.333],
    ['shields', 'capacitor', 7.125],
    ['weapons', 'booster', 999], // clamped to available weapons
    ['booster', 'engines', 12.7],
    ['capacitor', 'shields', 0.1],
    ['capacitor', 'shields', 0.2],
    ['engines', 'weapons', 15.5],
  ];

  for (const [from, to, amt] of moves) {
    const res = rt.routePower(from, to, amt);
    assert.equal(res.ok, true);
    const snap = rt.getSnapshot();
    const sum = POB_POWER_SYSTEMS.reduce((acc, sys) => acc + snap.power.systems[sys], 0);
    assert.equal(Math.round(sum * 1000), Math.round(initialTotal * 1000));
    assert.equal(snap.power.allocated, initialTotal);
    assert.equal(snap.power.conservationDelta, 0);
    for (const sys of POB_POWER_SYSTEMS) {
      assert.ok(snap.power.systems[sys] >= 0);
    }
  }

  // Invalid transfers leave state untouched.
  assert.equal(rt.routePower('weapons', 'weapons', 5).code, 'same_system');
  assert.equal(rt.routePower('weapons', 'shields', 0).code, 'invalid_amount');
  assert.equal(rt.routePower('weapons', 'shields', -4).code, 'invalid_amount');
  assert.equal(rt.routePower('weapons', 'shields', Number.NaN).code, 'invalid_amount');
  assert.equal(rt.routePower('weapons', 'shields', Number.POSITIVE_INFINITY).code, 'invalid_amount');
  assert.equal(rt.routePower('warp_core', 'shields', 5).code, 'invalid_system');
  assert.equal(rt.routePower('weapons', 'booster', 999).ok, true);
  assert.equal(rt.routePower('weapons', 'shields', 5).code, 'insufficient_power');
});

test('shield balancing preserves exact total HP across asymmetric arcs and edge pcts', () => {
  const rt = createSpacePobInteriorRuntime({
    shieldFrontMax: 800,
    shieldBackMax: 400,
    shieldTotalCurrent: 900,
    shieldFrontPct: 50,
  });

  const pcts = [0, 12.5, 33.333, 50, 66.667, 85, 100, -40, 160];
  for (const pct of pcts) {
    const res = rt.setShieldBalance(pct);
    assert.equal(res.ok, true);
    const snap = rt.getSnapshot();
    assert.equal(Math.round((snap.shields.front + snap.shields.back) * 1000), 900_000);
    assert.equal(snap.shields.conservationDelta, 0);
    assert.ok(snap.shields.front >= 0 && snap.shields.front <= 800);
    assert.ok(snap.shields.back >= 0 && snap.shields.back <= 400);
  }

  // Verify clamping behavior on -40 -> 0 and 160 -> 100 (capped by frontMax 800, back keeps 100).
  const maxFront = rt.setShieldBalance(160);
  assert.equal(maxFront.clamped, true);
  assert.equal(maxFront.balanceFrontPct, 100);
  assert.equal(maxFront.front, 800);
  assert.equal(maxFront.back, 100);

  const minFront = rt.setShieldBalance(-40);
  assert.equal(minFront.clamped, true);
  assert.equal(minFront.balanceFrontPct, 0);
  assert.equal(minFront.front, 500);
  assert.equal(minFront.back, 400);

  // Reject non-finite balance.
  assert.equal(rt.setShieldBalance(Number.NaN).code, 'invalid_balance');
  assert.equal(rt.setShieldBalance(Number.POSITIVE_INFINITY).code, 'invalid_balance');
  assert.equal(rt.setShieldBalance('50').code, 'invalid_balance');
});

test('droid commands enforce deterministic cooldowns, boosts, repairs, and monotonic clock', () => {
  let now = 10_000;
  const rt = createSpacePobInteriorRuntime({
    clock: () => now,
    initialNowMs: now,
    chassisHpMax: 2_000,
    chassisHpCurrent: 1_500,
    shieldFrontMax: 500,
    shieldBackMax: 500,
    shieldTotalCurrent: 600,
  });

  // 1. Repair hull
  const rep = rt.runDroidCommand('repair_hull');
  assert.equal(rep.ok, true);
  assert.equal(rep.effect.repairedHull, 150);
  assert.equal(rt.getSnapshot().ship.chassisHpCurrent, 1_650);

  // Blocked while on cooldown
  const blocked = rt.runDroidCommand('repair_hull');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'cooldown');
  assert.equal(blocked.remainingMs, POB_DROID_COMMANDS.repair_hull.cooldownMs);

  // Halfway through cooldown
  now += 5_000;
  assert.equal(rt.tick(now).dtMs, 5_000);
  assert.equal(rt.runDroidCommand('repair_hull').remainingMs, 10_000);

  // Backward tick is ignored monotonically
  assert.equal(rt.tick(now - 9_000).advanced, false);
  assert.equal(rt.getSnapshot().nowMs, 15_000);
  assert.equal(rt.tick(Number.NaN).code, 'invalid_time');

  // Engine overdrive boost expires cleanly
  const boost = rt.runDroidCommand('boost_engine');
  assert.equal(boost.ok, true);
  assert.equal(rt.getSnapshot().droid.activeBoosts.length, 1);

  now += 6_000;
  const tBoost = rt.tick(now);
  assert.equal(tBoost.expiredBoosts, 1);
  assert.equal(rt.getSnapshot().droid.activeBoosts.length, 0);

  // Shield boost adds shields up to cap
  const shBoost = rt.runDroidCommand('recharge_shields');
  assert.equal(shBoost.ok, true);
  assert.equal(shBoost.effect.boosted, 160);
  assert.equal(rt.getSnapshot().shields.total, 760);

  // Capacitor boost shifts power conservatively
  const capBoost = rt.runDroidCommand('boost_capacitor');
  assert.equal(capBoost.ok, true);
  assert.equal(rt.getSnapshot().power.conservationDelta, 0);

  // Repair hull is ready again at +15_000ms from initial run
  now = 25_000;
  rt.tick(now);
  assert.equal(rt.runDroidCommand('repair_hull').ok, true);

  // Destroyed droid interface blocks commands
  rt.applyPacket(asOffsetUint8(buildDestroyShipComponentPacket(77n, 8, 1.0)));
  assert.equal(rt.runDroidCommand('repair_systems').code, 'droid_offline');
});

test('SHIP baseline, delta, component destruction, hyperspace, and ship destruction wire packets', () => {
  const rt = createSpacePobInteriorRuntime({ initialNowMs: 0 });
  const shipId = 9001n;

  const pkg3 = buildShipBaselinePkg3(shipId, {
    currentChassisHitPoints: 2100,
    maximumChassisHitPoints: 3000,
    shieldHitpointsFrontMaximum: 800,
    shieldHitpointsBackMaximum: 600,
    componentHpCurrent: [[0, 400], [1, 100], [15, 0]],
    componentHpMax: [[0, 600], [1, 500], [15, 350]],
    componentArmorCurrent: [[0, 300], [1, 150]],
    componentArmorMax: [[0, 400], [1, 350]],
    componentFlags: [[15, 1]],
  });

  const resPkg3 = rt.applyPacket(asOffsetUint8(pkg3));
  assert.equal(resPkg3.ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.ship.id, '9001');
  assert.equal(snap.ship.chassisHpCurrent, 2100);
  assert.equal(snap.ship.chassisHpMax, 3000);
  assert.equal(snap.shields.frontMax, 800);
  assert.equal(snap.shields.backMax, 600);
  assert.equal(snap.components.find((c) => c.slotKey === 'reactor').healthState, 'damaged');
  assert.equal(snap.components.find((c) => c.slotKey === 'engine').healthState, 'critical');
  assert.equal(snap.components.find((c) => c.slotKey === 'weapon_0').healthState, 'destroyed');
  assert.equal(snap.stations.find((s) => s.id === 'turret_upper').status, 'destroyed');

  // Emergency component repair targets lowest HP ratio (engine or destroyed weapon_0)
  const repairRes = rt.runDroidCommand('repair_systems');
  assert.equal(repairRes.ok, true);
  assert.equal(repairRes.effect.repaired > 0, true);

  // Delta pkg 6 updates current shields & typeName
  const deltaPkg6 = buildShipDeltaPacket(shipId, BASELINE_PACKAGE_IDS.SHARED_NP, [
    ['shieldHitpointsFrontCurrent', (w) => w.f32(300)],
    ['shieldHitpointsBackCurrent', (w) => w.f32(100)],
    ['typeName', (w) => w.text('yt2400')],
  ]);
  assert.equal(rt.applyPacket(asOffsetUint8(deltaPkg6)).ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.shields.front, 300);
  assert.equal(snap.shields.back, 100);
  assert.equal(snap.ship.typeName, 'yt2400');

  // Hyperspace & ship destroy wire messages
  assert.equal(rt.applyPacket(asOffsetUint8(buildHyperspacePacket(shipId))).ok, true);
  assert.equal(rt.getSnapshot().ship.inHyperspace, true);

  assert.equal(rt.applyPacket(asOffsetUint8(buildDestroyShipPacket(shipId, 1.0))).ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.ship.destroyed, true);
  assert.equal(snap.stationCounts.destroyed, snap.stationCounts.total);

  // Malformed / invalid packets rejected safely
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket('not-bytes').ok, false);
  assert.equal(rt.applyMessage(null).ok, false);
  assert.ok(Object.keys(POB_COMPONENT_SLOTS).includes('8'));
});

test('prototype-key guards, XSS sanitization, non-finite guards, subscribe isolation, and reset', () => {
  const rt = createSpacePobInteriorRuntime({
    shipName: 'Corellian\u0000<script>alert(1)</script>\u202E',
  });

  // Prototype pollution keys rejected across all entrypoints.
  for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad key!', '../escape']) {
    assert.equal(rt.registerStation({ id: badKey, type: 'pilot' }).ok, false);
    assert.equal(rt.assignCrew(badKey, 'alice').ok, false);
    assert.equal(rt.assignCrew('pilot_chair', badKey).ok, false);
    assert.equal(rt.vacateStation(badKey).ok, false);
    assert.equal(rt.runDroidCommand(badKey).ok, false);
    assert.equal(rt.routePower(badKey, 'weapons', 5).ok, false);
  }
  assert.equal(({}).polluted, undefined);

  // Subscriber error isolation + unsubscribe.
  let seenCount = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { seenCount += 1; });
  rt.assignCrew('pilot_chair', 'wedge');
  assert.equal(seenCount, 1);
  unsubGood();
  unsubBad();
  rt.vacateStation('pilot_chair');
  assert.equal(seenCount, 1);

  // Reset restores clean defaults.
  rt.routePower('engines', 'weapons', 10);
  rt.setShieldBalance(80);
  rt.runDroidCommand('repair_hull');
  const afterReset = rt.reset();
  assert.equal(afterReset.stationCounts.occupied, 0);
  assert.equal(afterReset.power.systems.weapons, 25);
  assert.equal(afterReset.power.conservationDelta, 0);
  assert.equal(afterReset.shields.balanceFrontPct, 50);
  assert.equal(afterReset.droid.commands.every((c) => c.ready), true);
  assert.equal(POB_LIMITS.maxStations, 16);
});

test('mock-DOM panel mounts tabs, interacts, stays XSS-safe, and destroys idempotently', () => {
  const { container } = createMockDom();
  const xssName = '<img src=x onerror=alert(1)>';
  const rt = createSpacePobInteriorRuntime({
    shipName: xssName,
    initialNowMs: 0,
    shieldFrontMax: 500,
    shieldBackMax: 500,
    shieldTotalCurrent: 600,
  });

  const panel = mountSpacePobInteriorPanel(container, rt);
  assert.equal(panel.el.dataset.parityFeature, 'space-pob-interior');
  assert.equal(panel.el.getAttribute('data-parity-panel'), 'space-pob-interior');
  assert.equal(container.children.length, 1);

  // XSS string rendered as pure textContent (no <img> element created).
  assert.equal(panel.el.find((n) => n.tagName === 'IMG'), null);
  assert.ok(panel.el.allText().includes(xssName));

  // Verify 3 tabs exist and switch cleanly.
  const tabBtns = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Stations', 'Engineering & Shields', 'Droid Commands']);

  const stationsTab = panel.el.find((n) => n.getAttribute('data-tabpanel') === 'stations');
  const engTab = panel.el.find((n) => n.getAttribute('data-tabpanel') === 'engineering');
  const droidTab = panel.el.find((n) => n.getAttribute('data-tabpanel') === 'droid');
  assert.equal(stationsTab.hidden, false);
  assert.equal(engTab.hidden, true);
  assert.equal(droidTab.hidden, true);

  tabBtns[1].dispatchEvent('click');
  assert.equal(stationsTab.hidden, true);
  assert.equal(engTab.hidden, false);

  // Shield slider updates runtime and readout (75% of 600 = 450 fore / 150 aft).
  const slider = panel.el.find((n) => n.getAttribute('data-control') === 'shield-balance');
  slider.value = '75';
  slider.dispatchEvent('input');
  assert.equal(rt.getSnapshot().shields.balanceFrontPct, 75);
  assert.equal(rt.getSnapshot().shields.front, 450);
  assert.equal(rt.getSnapshot().shields.back, 150);

  // Power shunt button conserves power.
  const shuntBtn = panel.el.find((n) => n.getAttribute('data-control') === 'shunt-eng_to_wpn');
  shuntBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().power.systems.weapons, 35);
  assert.equal(rt.getSnapshot().power.systems.engines, 10);
  assert.equal(rt.getSnapshot().power.conservationDelta, 0);

  // Station assign & vacate.
  tabBtns[0].dispatchEvent('click');
  const crewInput = panel.el.find((n) => n.getAttribute('data-control') === 'crew-member-input');
  crewInput.value = 'lando';
  const assignBtn = panel.el.find((n) => n.getAttribute('data-control') === 'assign-pilot_chair');
  assignBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().stations.find((s) => s.id === 'pilot_chair').occupantId, 'lando');

  const vacateBtn = panel.el.find((n) => n.getAttribute('data-control') === 'vacate-pilot_chair');
  vacateBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().stations.find((s) => s.id === 'pilot_chair').occupantId, null);

  // Droid command tab & click.
  tabBtns[2].dispatchEvent('click');
  const droidBtn = panel.el.find((n) => n.getAttribute('data-control') === 'droid-repair_hull');
  droidBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().droid.commands.find((c) => c.id === 'repair_hull').ready, false);

  // Idempotent destroy removes node and clears all listeners.
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static checks: zero unsafe sinks, zero node:* or Buffer deps, zero forbidden branding', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-space-pob-interior.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-space-pob-interior.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-space-pob-interior.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new\s+Function)\b/;
  const nodeImportRe = /from\s+['"]node:|import\s+['"]node:/;
  const bufferRe = /\bBuffer\b/;
  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  assert.equal(unsafeSinkRe.test(panelSrc), false, 'public panel must not use unsafe DOM/JS sinks');
  assert.equal(unsafeSinkRe.test(runtimeSrc), false, 'runtime must not use unsafe sinks');

  assert.equal(nodeImportRe.test(runtimeSrc), false, 'runtime must not import node:*');
  assert.equal(nodeImportRe.test(panelSrc), false, 'panel must not import node:*');
  assert.equal(bufferRe.test(runtimeSrc), false, 'runtime must not reference Buffer');
  assert.equal(bufferRe.test(panelSrc), false, 'panel must not reference Buffer');

  assert.equal(forbiddenWordRe.test(runtimeSrc), false, 'runtime contains forbidden branding word');
  assert.equal(forbiddenWordRe.test(panelSrc), false, 'panel contains forbidden branding word');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'test contains forbidden branding word');
});

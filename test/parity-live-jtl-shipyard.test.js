import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  SHIP_CHASSIS_SLOTS,
  computeLoadoutStats,
  createShipyardRuntime,
} from '../lib/parity/live-jtl-shipyard.js';
import {
  SHIP_OBJECT_TAGS,
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
} from '../lib/parity/object-baselines-ship.js';
import { mountShipyardPanel } from '../public/parity-jtl-shipyard.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class Writer {
  chunks = [];
  byte(v) {
    this.chunks.push(Buffer.from([v & 0xff]));
    return this;
  }
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatLE(v);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(v));
    this.chunks.push(b);
    return this;
  }
  text(s) {
    const bytes = Buffer.from(s, 'utf8');
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  wide(s) {
    const bytes = Buffer.from(s, 'utf16le');
    this.u32(bytes.length / 2);
    this.chunks.push(bytes);
    return this;
  }
  stringId(table, text, idx = 0) {
    return this.text(table).u32(idx).text(text);
  }
  emptyMap() {
    return this.u32(0).u32(0);
  }
  emptySet() {
    return this.u32(0).u32(0);
  }
  bitArray(numBits, bytes = []) {
    return this.i32(bytes.length).i32(numBits).raw(Buffer.from(bytes));
  }
  packedFloatMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [key, value] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).i32(key).f32(value);
    }
    return this;
  }
  packedWideMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [key, value] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).i32(key).wide(value);
    }
    return this;
  }
  raw(buf) {
    this.chunks.push(buf);
    return this;
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function wrapEnvelope(msgName, targetId, wireTag, packageId, payload) {
  return new Writer()
    .u16(5)
    .u32(opcode(msgName))
    .id(targetId)
    .raw(Buffer.from(wireTag, 'ascii'))
    .byte(packageId)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function wrapBaseline(targetId, packageId, fieldCount, fieldsPayload) {
  const payload = new Writer().u16(fieldCount).raw(fieldsPayload).build();
  return wrapEnvelope('BaselinesMessage', targetId, SHIP_OBJECT_TAGS.SHIP, packageId, payload);
}

function wrapDelta(targetId, packageId, updates) {
  const w = new Writer().u16(updates.length);
  for (const [index, writeValue] of updates) {
    w.u16(index);
    writeValue(w);
  }
  return wrapEnvelope('DeltasMessage', targetId, SHIP_OBJECT_TAGS.SHIP, packageId, w.build());
}

function buildShipPkg1Baseline(targetId, {
  maxMass = 95_000,
  reactorOutput = 15_000,
  speedMax = 90,
  pitchRate = 48,
  yawRate = 52,
  rollRate = 64,
  capacitorMax = 1_100,
  boosterMax = 850,
  massEntries = [],
  drainEntries = [],
  nameEntries = [],
  weaponEnergyEntries = [],
} = {}) {
  const w = new Writer().i32(0).i32(0); // bankBalance, cashBalance
  w.emptyMap(); // 2 componentEfficiencyGeneral
  w.emptyMap(); // 3 componentEfficiencyEnergy
  w.packedFloatMap(drainEntries); // 4 componentEnergyMaintenanceRequirement
  w.packedFloatMap(massEntries); // 5 componentMass
  w.packedWideMap(nameEntries); // 6 componentNames
  w.emptyMap(); // 7 componentCreators
  w.emptyMap(); // 8 weaponDamageMaximum
  w.emptyMap(); // 9 weaponDamageMinimum
  w.emptyMap(); // 10 weaponEffectivenessShields
  w.emptyMap(); // 11 weaponEffectivenessArmor
  w.packedFloatMap(weaponEnergyEntries); // 12 weaponEnergyPerShot
  w.emptyMap(); // 13 weaponRefireRate
  w.emptyMap(); // 14 weaponAmmoCurrent
  w.emptyMap(); // 15 weaponAmmoMaximum
  w.emptyMap(); // 16 weaponAmmoType
  w.f32(maxMass); // 17 chassisComponentMassMaximum
  w.f32(12); // 18 shieldRechargeRate
  w.f32(capacitorMax); // 19 capacitorEnergyMaximum
  w.f32(45); // 20 capacitorEnergyRechargeRate
  w.f32(22); // 21 engineAccelerationRate
  w.f32(20); // 22 engineDecelerationRate
  w.f32(30); // 23 enginePitchAccelerationRate
  w.f32(30); // 24 engineYawAccelerationRate
  w.f32(40); // 25 engineRollAccelerationRate
  w.f32(pitchRate); // 26 enginePitchRateMaximum
  w.f32(yawRate); // 27 engineYawRateMaximum
  w.f32(rollRate); // 28 engineRollRateMaximum
  w.f32(speedMax); // 29 engineSpeedMaximum
  w.f32(reactorOutput); // 30 reactorEnergyGenerationRate
  w.f32(boosterMax); // 31 boosterEnergyMaximum
  w.f32(18); // 32 boosterEnergyRechargeRate
  w.f32(32); // 33 boosterEnergyConsumptionRate
  w.f32(25); // 34 boosterAcceleration
  w.f32(140); // 35 boosterSpeedMaximum
  w.f32(1.0); // 36 droidInterfaceCommandSpeed
  w.id('0').i32(0).i32(0).emptyMap(); // 37..40
  return wrapBaseline(targetId, BASELINE_PACKAGE_IDS.CLIENT_SERVER, 41, w.build());
}

function buildShipPkg3Baseline(targetId, {
  name = 'Red Five',
  hullMax = 1_600,
  hullCur = 1_400,
  shieldFrontMax = 420,
  shieldBackMax = 360,
  armorMaxEntries = [],
  armorCurEntries = [],
  hpCurEntries = [],
  hpMaxEntries = [],
} = {}) {
  const w = new Writer();
  w.f32(1.0).stringId('space_n', 'xwing', 1).wide(name).i32(1); // client pkg 3
  w.u32(1).i32(1).text('').emptySet().i32(0).i32(1).i32(0).i32(100).byte(1); // tangible pkg 3
  w.f32(0.8).f32(hullCur).f32(hullMax).u32(0x1234); // 13..16
  w.packedFloatMap(armorMaxEntries); // 17
  w.packedFloatMap(armorCurEntries); // 18
  w.packedFloatMap(hpCurEntries); // 19
  w.packedFloatMap(hpMaxEntries); // 20
  w.emptyMap(); // 21 componentFlags
  w.f32(shieldFrontMax).f32(shieldBackMax); // 22..23
  return wrapBaseline(targetId, BASELINE_PACKAGE_IDS.SHARED, 24, w.build());
}

function buildShipPkg6Baseline(targetId, {
  shipId = 42,
  pitchRate = 56,
  yawRate = 60,
  rollRate = 70,
  speedMax = 96,
  typeName = 'xwing',
} = {}) {
  const w = new Writer();
  w.u32(1).stringId('space_d', 'xwing_desc', 0); // client pkg 6
  w.byte(0).emptySet().u32(0).emptySet().emptySet().emptyMap(); // tangible pkg 6
  w.u16(shipId); // 8
  w.f32(25).f32(22).f32(34).f32(34).f32(42); // 9..13
  w.f32(pitchRate).f32(yawRate).f32(rollRate).f32(speedMax); // 14..17
  w.id('0').i32(-1).bitArray(8, [0xff]).emptyMap(); // 18..21
  w.text('Red').text(typeName).text('ace').text('rebel'); // 22..25
  w.f32(420).f32(360).i32(99); // 26..28
  return wrapBaseline(targetId, BASELINE_PACKAGE_IDS.SHARED_NP, 29, w.build());
}

function makeWireMsg(name, memberCount, body = Buffer.alloc(0)) {
  const hdr = new Writer().u16(memberCount).u32(opcode(name)).build();
  return Buffer.concat([hdr, body]);
}

function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = doc;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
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
      for (const n of nodes) this.appendChild(n);
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(name, fn) {
      const list = this._listeners.get(name) ?? [];
      list.push(fn);
      this._listeners.set(name, list);
    }
    removeEventListener(name, fn) {
      const list = this._listeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(name) {
      const list = [...(this._listeners.get(name) ?? [])];
      for (const fn of list) fn({ type: name, target: this });
    }
    listenerCount(name) {
      return (this._listeners.get(name) ?? []).length;
    }
    queryAll(predicate, acc = []) {
      if (predicate(this)) acc.push(this);
      for (const c of this.children) c.queryAll(predicate, acc);
      return acc;
    }
    queryOne(predicate) {
      return this.queryAll(predicate)[0] ?? null;
    }
  }

  const doc = {
    createElement(tagName) {
      return new MockElement(tagName);
    },
  };
  return doc;
}

test('SHIP_CHASSIS_SLOTS exposes canonical SWG explicit slot indices', () => {
  assert.equal(SHIP_CHASSIS_SLOTS.length, 23);
  assert.equal(SHIP_CHASSIS_SLOTS[0].slotKey, 'reactor');
  assert.equal(SHIP_CHASSIS_SLOTS[0].index, 0);
  assert.equal(SHIP_CHASSIS_SLOTS[1].slotKey, 'engine');
  assert.equal(SHIP_CHASSIS_SLOTS[15].slotKey, 'weapon_0');
  assert.equal(SHIP_CHASSIS_SLOTS[15].isWeapon, true);
  assert.equal(SHIP_CHASSIS_SLOTS[22].slotKey, 'weapon_7');
  assert.equal(Object.isFrozen(SHIP_CHASSIS_SLOTS), true);
  assert.equal(Object.isFrozen(SHIP_CHASSIS_SLOTS[0]), true);
});

test('computeLoadoutStats computes exact mass, reactor headroom, and stat deltas', () => {
  const chassis = {
    id: 'test_fighter',
    name: 'Test Fighter',
    maxMass: 50_000,
    reactorOutput: 5_000,
    baseSpeed: 80,
    baseTurnRate: 50,
    baseShieldFront: 300,
    baseShieldBack: 250,
    baseArmor: 1_000,
    baseCapacitor: 600,
    baseBooster: 400,
  };
  const components = {
    reactor: { key: 'r1', name: 'Reactor', mass: 8_000, energyDrain: 0, energyGeneration: 3_000 },
    engine: { key: 'e1', name: 'Engine', mass: 9_000, energyDrain: 2_500, speedDelta: 15, turnDelta: 6 },
    shield_0: { key: 's1', name: 'Shield', mass: 7_000, energyDrain: 3_000, shieldFrontDelta: 200, shieldBackDelta: 150 },
    armor_0: { key: 'a1', name: 'Armor', mass: 12_000, energyDrain: 500, armorDelta: 500, speedDelta: -5, turnDelta: -4 },
    weapon_0: { key: 'w1', name: 'Blaster', mass: 4_000, energyDrain: 1_000, energyPerShot: 25, turnDelta: -1 },
  };

  const res = computeLoadoutStats(chassis, components);
  assert.equal(res.valid, true);
  assert.equal(res.overMass, false);
  assert.equal(res.overDrain, false);
  assert.equal(res.mass.total, 40_000);
  assert.equal(res.mass.max, 50_000);
  assert.equal(res.mass.headroom, 10_000);
  assert.equal(res.mass.ratio, 0.8);

  assert.equal(res.reactor.baseOutput, 5_000);
  assert.equal(res.reactor.bonusOutput, 3_000);
  assert.equal(res.reactor.totalOutput, 8_000);
  assert.equal(res.reactor.drain, 7_000);
  assert.equal(res.reactor.headroom, 1_000);
  assert.equal(res.reactor.surplus, 1_000);

  assert.equal(res.deltas.shieldFront, 200);
  assert.equal(res.deltas.shieldBack, 150);
  assert.equal(res.deltas.shieldTotal, 350);
  assert.equal(res.deltas.armor, 500);
  assert.equal(res.deltas.speed, 10);
  assert.equal(res.deltas.turnRate, 1);
  assert.equal(res.totals.speed, 90);
  assert.equal(res.totals.turnRate, 51);
  assert.equal(res.totals.armor, 1_500);
  assert.equal(res.totals.shieldTotal, 900);
  assert.equal(res.balance.chassisKey, 'test_fighter');
});

test('computeLoadoutStats rejects over-mass, over-drain, NaN, Infinity, and negative values', () => {
  const baseChassis = { id: 'c1', maxMass: 10_000, reactorOutput: 2_000, baseSpeed: 70, baseTurnRate: 40 };

  // Over mass
  const overMass = computeLoadoutStats(baseChassis, [
    { slot: 'armor_0', key: 'heavy', mass: 12_500, energyDrain: 100 },
  ]);
  assert.equal(overMass.valid, false);
  assert.equal(overMass.overMass, true);
  assert.ok(overMass.errors.some((e) => e.code === 'over_mass'));

  // Over drain
  const overDrain = computeLoadoutStats(baseChassis, [
    { slot: 'weapon_0', key: 'hungry', mass: 2_000, energyDrain: 2_500 },
  ]);
  assert.equal(overDrain.valid, false);
  assert.equal(overDrain.overDrain, true);
  assert.ok(overDrain.errors.some((e) => e.code === 'over_drain'));

  // NaN / Infinity / -Infinity in chassis and component
  for (const badVal of [NaN, Infinity, -Infinity]) {
    const badChassis = computeLoadoutStats({ ...baseChassis, maxMass: badVal }, []);
    assert.equal(badChassis.valid, false, `maxMass=${badVal} must be rejected`);
    assert.ok(badChassis.errors.some((e) => e.code === 'invalid_number'));
    assert.equal(Number.isFinite(badChassis.mass.max), true);

    const badMass = computeLoadoutStats(baseChassis, [
      { slot: 'engine', key: 'bad_m', mass: badVal, energyDrain: 10 },
    ]);
    assert.equal(badMass.valid, false, `component mass=${badVal} must be rejected`);
    assert.ok(badMass.errors.some((e) => e.code === 'invalid_number'));
    assert.equal(Number.isFinite(badMass.mass.total), true);

    const badDrain = computeLoadoutStats(baseChassis, [
      { slot: 'engine', key: 'bad_d', mass: 100, energyDrain: badVal },
    ]);
    assert.equal(badDrain.valid, false, `component energyDrain=${badVal} must be rejected`);
    assert.ok(badDrain.errors.some((e) => e.code === 'invalid_number'));
    assert.equal(Number.isFinite(badDrain.reactor.drain), true);

    const badDelta = computeLoadoutStats(baseChassis, [
      { slot: 'engine', key: 'bad_s', mass: 100, energyDrain: 10, speedDelta: badVal },
    ]);
    assert.equal(badDelta.valid, false, `speedDelta=${badVal} must be rejected`);
    assert.ok(badDelta.errors.some((e) => e.code === 'invalid_number'));
    assert.equal(Number.isFinite(badDelta.totals.speed), true);
  }

  // Negative mass rejected
  const negMass = computeLoadoutStats(baseChassis, [
    { slot: 'engine', key: 'neg', mass: -5, energyDrain: 0 },
  ]);
  assert.equal(negMass.valid, false);
  assert.ok(negMass.errors.some((e) => e.code === 'negative_value'));

  // Disallowed and duplicate slots rejected
  const restricted = { ...baseChassis, allowedSlots: ['engine'] };
  const badSlot = computeLoadoutStats(restricted, [
    { slot: 'weapon_0', key: 'w1', mass: 100, energyDrain: 10 },
  ]);
  assert.equal(badSlot.valid, false);
  assert.ok(badSlot.errors.some((e) => e.code === 'slot_disallowed'));

  const dup = computeLoadoutStats(baseChassis, [
    { slot: 'engine', key: 'e1', mass: 100, energyDrain: 10 },
    { slot: 'engine', key: 'e2', mass: 100, energyDrain: 10 },
  ]);
  assert.equal(dup.valid, false);
  assert.ok(dup.errors.some((e) => e.code === 'duplicate_slot'));
});

test('runtime ingests real binary SHIP baselines, deltas, and destroy messages', () => {
  const runtime = createShipyardRuntime();
  const shipId = '7001001';

  const r1 = runtime.applyPacket(buildShipPkg1Baseline(shipId, {
    maxMass: 95_000,
    reactorOutput: 15_000,
    massEntries: [[0, 12_000], [1, 10_000], [15, 6_000]],
    drainEntries: [[1, 3_000], [15, 2_000]],
    nameEntries: [[0, 'Wire Reactor'], [1, 'Wire Engine'], [15, 'Wire Laser']],
    weaponEnergyEntries: [[15, 30]],
  }));
  assert.equal(r1.ok, true);
  assert.equal(r1.chassisId, `ship_${shipId}`);

  const r3 = runtime.applyPacket(buildShipPkg3Baseline(shipId, {
    name: 'Rogue Leader',
    shieldFrontMax: 420,
    shieldBackMax: 360,
    armorMaxEntries: [[4, 800], [5, 600]],
    armorCurEntries: [[4, 800], [5, 600]],
    hpMaxEntries: [[0, 500], [1, 400], [15, 250]],
    hpCurEntries: [[0, 500], [1, 400], [15, 250]],
  }));
  assert.equal(r3.ok, true);

  const r6 = runtime.applyPacket(buildShipPkg6Baseline(shipId, {
    speedMax: 96,
    pitchRate: 56,
    yawRate: 60,
    rollRate: 70,
  }));
  assert.equal(r6.ok, true);

  let snap = runtime.getSnapshot();
  assert.equal(snap.activeChassisId, `ship_${shipId}`);
  assert.equal(snap.chassis.name, 'Rogue Leader');
  assert.equal(snap.chassis.source, 'wire');
  assert.equal(snap.loadout.valid, true);
  assert.equal(snap.loadout.mass.total, 28_000);
  assert.equal(snap.loadout.mass.max, 95_000);
  assert.equal(snap.loadout.reactor.drain, 5_000);
  assert.equal(snap.loadout.reactor.totalOutput, 15_000);
  assert.equal(snap.loadout.base.shieldFront, 420);
  assert.equal(snap.loadout.base.shieldBack, 360);
  assert.equal(snap.loadout.base.armor, 1_400);
  assert.equal(snap.loadout.base.speed, 96);
  assert.equal(snap.loadout.base.turnRate, 58);

  // Delta updates shieldFrontMax (pkg 3 idx 22) and mass map (pkg 1 idx 5) to trigger over-mass
  const d3 = runtime.applyPacket(wrapDelta(shipId, BASELINE_PACKAGE_IDS.SHARED, [
    [22, (w) => w.f32(550)],
  ]));
  assert.equal(d3.ok, true);
  assert.equal(runtime.getSnapshot().loadout.base.shieldFront, 550);

  const d1 = runtime.applyPacket(wrapDelta(shipId, BASELINE_PACKAGE_IDS.CLIENT_SERVER, [
    [5, (w) => w.packedFloatMap([[0, 12_000], [1, 10_000], [15, 80_000]])],
  ]));
  assert.equal(d1.ok, true);
  const invalidCheck = runtime.validateLoadout();
  assert.equal(invalidCheck.valid, false);
  assert.equal(invalidCheck.overMass, true);

  // DestroyShipComponentMessage marks slot 15 (weapon_0) destroyed
  const destroyCompPkt = makeWireMsg(
    'DestroyShipComponentMessage',
    4,
    new Writer().id(shipId).i32(15).f32(1.0).build(),
  );
  const dc = runtime.applyPacket(destroyCompPkt);
  assert.equal(dc.ok, true);
  assert.equal(runtime.getSnapshot().slots[15].component.destroyed, true);

  // DestroyShipMessage via applyMessage
  const ds = runtime.applyMessage({ type: 'DestroyShipMessage', shipId, severity: 1.0 });
  assert.equal(ds.ok, true);
  assert.equal(runtime.getSnapshot().shipDestroyed, true);

  // Truncated packet is rejected cleanly without throwing
  const trunc = runtime.applyPacket(buildShipPkg1Baseline(shipId).subarray(0, 12));
  assert.equal(trunc.ok, false);
  assert.equal(trunc.code, 'protocol');

  // Reset restores preset state
  runtime.reset();
  snap = runtime.getSnapshot();
  assert.equal(snap.activeChassisId, 'xwing');
  assert.equal(snap.shipDestroyed, false);
  assert.equal(snap.chassisList.some((c) => c.id === `ship_${shipId}`), false);
});

test('runtime install/remove/weapon groups reject invalid loadouts without mutating state', () => {
  const runtime = createShipyardRuntime({ chassisId: 'z95' }); // maxMass 65000, reactor 8000
  const events = [];
  const unsub = runtime.subscribe((s) => events.push(s.loadout.mass.total));

  assert.equal(runtime.selectChassis('__proto__').ok, false);
  assert.equal(runtime.selectChassis('missing_ship').ok, false);

  // Over-mass rejected cleanly
  const tooHeavy = runtime.installComponent('armor_0', {
    key: 'mega_plate',
    name: 'Mega Plate',
    mass: 90_000,
    energyDrain: 100,
  });
  assert.equal(tooHeavy.ok, false);
  assert.equal(tooHeavy.code, 'over_mass');
  assert.equal(runtime.getSnapshot().loadout.mass.total, 0);

  // Over-drain rejected cleanly
  const tooHungry = runtime.installComponent('weapon_0', {
    key: 'death_beam',
    name: 'Death Beam',
    mass: 5_000,
    energyDrain: 9_500,
    energyPerShot: 100,
  });
  assert.equal(tooHungry.ok, false);
  assert.equal(tooHungry.code, 'over_drain');
  assert.equal(runtime.getSnapshot().loadout.mass.total, 0);

  // NaN / Infinity rejected cleanly
  assert.equal(runtime.installComponent('engine', { key: 'bad', mass: NaN, energyDrain: 0 }).code, 'invalid_number');
  assert.equal(runtime.installComponent('engine', { key: 'bad', mass: 100, energyDrain: Infinity }).code, 'invalid_number');

  // Install reactor boosting output so the high-drain weapon fits
  assert.equal(runtime.installComponent('reactor', {
    key: 'big_reactor',
    name: 'Big Reactor',
    mass: 10_000,
    energyDrain: 0,
    energyGeneration: 4_000,
  }).ok, true);
  assert.equal(runtime.installComponent('weapon_0', {
    key: 'death_beam',
    name: 'Death Beam',
    mass: 5_000,
    energyDrain: 9_500,
    energyPerShot: 100,
  }).ok, true);

  assert.equal(runtime.getSnapshot().loadout.reactor.totalOutput, 12_000);
  assert.equal(runtime.getSnapshot().loadout.reactor.drain, 9_500);
  assert.equal(runtime.getSnapshot().loadout.reactor.headroom, 2_500);

  // Weapon group assignment
  assert.equal(runtime.assignWeaponGroup(0, 'reactor').code, 'not_weapon_slot');
  assert.equal(runtime.assignWeaponGroup(0, 'weapon_1').code, 'slot_empty');
  assert.equal(runtime.assignWeaponGroup(0, 'weapon_0').ok, true);
  assert.deepEqual(runtime.getSnapshot().weapons.groups[0].weapons, ['weapon_0']);

  // Removing weapon clears it from weapon groups
  assert.equal(runtime.removeComponent('weapon_0').ok, true);
  assert.deepEqual(runtime.getSnapshot().weapons.groups[0].weapons, []);

  unsub();
  assert.ok(events.length >= 3);
  assert.equal(runtime.getSnapshot().stats.rejectedLoadouts, 4);
});

test('public/parity-jtl-shipyard.js contains zero unsafe DOM or eval sinks', () => {
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-jtl-shipyard.js'), 'utf8');
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(panelSrc.includes(sink), false, `public/parity-jtl-shipyard.js must not use ${sink}`);
  }
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-jtl-shipyard.js'), 'utf8');
  for (const sink of ['document.write', 'eval(', 'new Function']) {
    assert.equal(runtimeSrc.includes(sink), false, `lib/parity/live-jtl-shipyard.js must not use ${sink}`);
  }
});

test('mountShipyardPanel renders pure DOM controls, updates live, shows rejections, and destroys cleanly', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createShipyardRuntime({ chassisId: 'xwing' });

  const panel = mountShipyardPanel(container, runtime);
  assert.equal(panel.el.dataset.parityFeature, 'jtl-shipyard');
  assert.equal(container.children.length, 1);

  const banner = panel.el.queryOne((n) => n.getAttribute('data-shipyard-section') === 'validation');
  const chassisSelect = panel.el.queryOne((n) => n.getAttribute('data-shipyard-control') === 'chassis-select');
  const massBar = panel.el.queryOne((n) => n.getAttribute('data-shipyard-metric') === 'mass');
  const reactorBar = panel.el.queryOne((n) => n.getAttribute('data-shipyard-metric') === 'reactor');
  assert.ok(banner && chassisSelect && massBar && reactorBar);
  assert.equal(banner.getAttribute('data-valid'), 'true');
  assert.equal(chassisSelect.children.length, 4);

  // Switch chassis via selector
  chassisSelect.value = 'yt1300';
  chassisSelect.dispatchEvent('change');
  assert.equal(runtime.getSnapshot().activeChassisId, 'yt1300');

  // Install engine via slot table button
  const installEngineBtn = panel.el.queryOne(
    (n) => n.getAttribute('data-shipyard-action') === 'install' && n.getAttribute('data-slot') === 'engine',
  );
  assert.ok(installEngineBtn);
  installEngineBtn.dispatchEvent('click');
  assert.ok(runtime.getSnapshot().loadout.mass.total > 0);
  const speedDeltaEl = panel.el.queryOne((n) => n.getAttribute('data-shipyard-delta') === 'speed');
  assert.match(speedDeltaEl.textContent, /\+18/);

  // Install weapon & assign to G1
  const installWeaponBtn = panel.el.queryOne(
    (n) => n.getAttribute('data-shipyard-action') === 'install' && n.getAttribute('data-slot') === 'weapon_0',
  );
  assert.ok(installWeaponBtn);
  installWeaponBtn.dispatchEvent('click');
  const weaponSelect = panel.el.queryOne((n) => n.getAttribute('data-shipyard-control') === 'weapon-slot');
  weaponSelect.value = 'weapon_0';
  const g1Btn = panel.el.queryOne((n) => n.getAttribute('data-weapon-group') === '0');
  g1Btn.dispatchEvent('click');
  assert.match(g1Btn.textContent, /G1: weapon_0/);

  // Remove engine via slot table Remove button
  const removeEngineBtn = panel.el.queryOne(
    (n) => n.getAttribute('data-shipyard-action') === 'remove' && n.getAttribute('data-slot') === 'engine',
  );
  assert.ok(removeEngineBtn);
  removeEngineBtn.dispatchEvent('click');
  assert.match(speedDeltaEl.textContent, /\(0\)/);

  // Push an invalid snapshot via update() and verify banner flags invalid
  panel.update({
    ...runtime.getSnapshot(),
    loadout: {
      ...runtime.getSnapshot().loadout,
      valid: false,
      errors: [{ code: 'over_mass', message: 'Total mass exceeds limit.' }],
      mass: { total: 999_999, max: 220_000, headroom: -779_999, ratio: 4.5, overload: true },
    },
  });
  assert.equal(banner.getAttribute('data-valid'), 'false');
  assert.match(banner.textContent || banner.children[0].textContent, /Total mass exceeds limit/);
  assert.equal(massBar.getAttribute('data-overload'), 'true');

  // Destroy cleans up DOM and listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(chassisSelect.listenerCount('change'), 0);
  assert.equal(g1Btn.listenerCount('click'), 0);

  // Mutations after destroy do not throw or re-attach UI
  runtime.selectChassis('xwing');
  assert.equal(container.children.length, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from '../lib/parity/index.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  SET_DELTA_CMDS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import {
  CM_CODES,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeDetachRiderForMount,
  encodeEmergencyDismountForRider,
} from '../lib/parity/controller-wave7.js';
import { encodeSceneDestroyObject } from '../lib/parity/core-world-messages.js';
import {
  MOUNTS_VEHICLES_LIMITS,
  VEHO_TAG,
  VEHICLE_CM_CODES,
  VEHICLE_CONDITION_BITS,
  VEHICLE_KINDS,
  VEHICLE_RADIAL_MENU_TYPES,
  createMountsVehiclesRuntime,
} from '../lib/parity/live-mounts-vehicles.js';
import { mountMountsVehiclesPanel } from '../public/parity-mounts-vehicles.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  bool(v) { return this.u8(v ? 1 : 0); }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v >>> 0); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  text(s = '') {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.parts.push(raw);
    return this;
  }
  wide(s = '') {
    const raw = Buffer.from(s, 'utf16le');
    this.u32(s.length);
    this.parts.push(raw);
    return this;
  }
  stringId(table = '', wireTextIndex = 0, text = '') {
    return this.text(table).u32(wireTextIndex).text(text);
  }
  emptyContainer() {
    return this.u32(0).u32(0);
  }
  build() { return Buffer.concat(this.parts); }
}

function makeObjectHeader(targetId, wireTag, packageId, payloadLen, isDelta = false) {
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode(isDelta ? 'DeltasMessage' : 'BaselinesMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(wireTag, 14, 4, 'ascii');
  header.writeUInt8(packageId, 18);
  header.writeUInt32LE(payloadLen, 19);
  return header;
}

function makeVehoPkg3Baseline(targetId, {
  name = 'X-34 Landspeeder',
  appearanceData = 'appearance/landspeeder_x34.apt',
  condition = 0,
  damageTaken = 0,
  maxHitPoints = 1000,
  visible = true,
  complexity = 1.0,
  volume = 1,
  pvpFactionId = 0,
  pvpType = 0,
  count = 0,
  components = [],
} = {}) {
  const w = new WireWriter()
    .u16(13)
    .f32(complexity)
    .stringId('monster_name', 0, 'landspeeder')
    .wide(name)
    .i32(volume)
    .u32(pvpFactionId)
    .i32(pvpType)
    .text(appearanceData)
    .u32(components.length)
    .u32(1);
  for (const c of components) w.i32(c);
  w.i32(condition)
    .i32(count)
    .i32(damageTaken)
    .i32(maxHitPoints)
    .bool(visible);
  const payload = w.build();
  return Buffer.concat([
    makeObjectHeader(targetId, SHIP_OBJECT_TAGS.VEHO, BASELINE_PACKAGE_IDS.SHARED, payload.length, false),
    payload,
  ]);
}

function makeVehoPkg1Baseline(targetId, { bankBalance = 100, cashBalance = 50 } = {}) {
  const payload = new WireWriter().u16(2).i32(bankBalance).i32(cashBalance).build();
  return Buffer.concat([
    makeObjectHeader(targetId, SHIP_OBJECT_TAGS.VEHO, BASELINE_PACKAGE_IDS.CLIENT_SERVER, payload.length, false),
    payload,
  ]);
}

function makeVehoPkg6Baseline(targetId, {
  authServerProcessId = 4,
  inCombat = false,
  mapColorOverride = 0x00ff00,
  effectKey = 'thruster',
  effectAppearance = 'clienteffect/hover.cef',
} = {}) {
  const w = new WireWriter()
    .u16(8)
    .u32(authServerProcessId)
    .stringId('desc', 0, 'speeder')
    .bool(inCombat)
    .emptyContainer() // passiveRevealPlayerCharacter
    .u32(mapColorOverride)
    .emptyContainer() // accessList
    .emptyContainer(); // guildAccessList
  if (effectKey) {
    w.u32(1).u32(1)
      .u8(MAP_DELTA_CMDS.ADD)
      .text(effectKey)
      .text(effectAppearance)
      .text('engine_0')
      .f32(0).f32(0.5).f32(-1.2)
      .f32(1.0);
  } else {
    w.emptyContainer();
  }
  const payload = w.build();
  return Buffer.concat([
    makeObjectHeader(targetId, SHIP_OBJECT_TAGS.VEHO, BASELINE_PACKAGE_IDS.SHARED_NP, payload.length, false),
    payload,
  ]);
}

function makeVehoPkg3Delta(targetId, updates) {
  const w = new WireWriter().u16(updates.length);
  for (const [index, writeFn] of updates) {
    w.u16(index);
    writeFn(w);
  }
  const payload = w.build();
  return Buffer.concat([
    makeObjectHeader(targetId, SHIP_OBJECT_TAGS.VEHO, BASELINE_PACKAGE_IDS.SHARED, payload.length, true),
    payload,
  ]);
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected frozen object: ${JSON.stringify(value)}`);
  for (const key of Reflect.ownKeys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.type = '';
    this.disabled = false;
    this._textContent = '';
    this.dataset = {};
    this.attributes = new Map();
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }
  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this._textContent = String(v);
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
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(type) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) fn({ type, target: this, currentTarget: this });
  }
  countListeners() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    for (const child of this.children) total += child.countListeners();
    return total;
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const child of this.children) child.findAll(pred, out);
    return out;
  }
  findOne(pred) {
    return this.findAll(pred)[0] ?? null;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

test('wires VEHO (OHEV) to close 17/17 object tags, CM_* 540/541, and radial menu types', () => {
  assert.equal(VEHO_TAG, 'OHEV');
  assert.equal(SHIP_OBJECT_TAGS.VEHO, 'OHEV');
  assert.equal(PARITY_OBJECT_TAGS.includes('OHEV'), true);
  assert.equal(getParityCoverageSummary().objectTags, 17);
  assert.equal(VEHICLE_CM_CODES.CM_emergencyDismountForRider, CONTROLLER_WAVE7_CODES.CM_emergencyDismountForRider);
  assert.equal(VEHICLE_CM_CODES.CM_emergencyDismountForRider, 540);
  assert.equal(VEHICLE_CM_CODES.CM_detachRiderForMount, CONTROLLER_WAVE7_CODES.CM_detachRiderForMount);
  assert.equal(VEHICLE_CM_CODES.CM_detachRiderForMount, 541);
  assert.equal(VEHICLE_CM_CODES.CM_detachAllRidersForMount, CM_CODES.CM_detachAllRidersForMount);
  assert.equal(VEHICLE_CM_CODES.CM_detachAllRidersForMount, 1205);
  assert.equal(VEHICLE_RADIAL_MENU_TYPES.VEHICLE_GENERATE, 61);
  assert.equal(VEHICLE_RADIAL_MENU_TYPES.VEHICLE_STORE, 62);
  assert.equal(VEHICLE_RADIAL_MENU_TYPES.SERVER_PET_MOUNT, 288);
  assert.equal(VEHICLE_RADIAL_MENU_TYPES.SERVER_VEHICLE_ENTER_EXIT, 293);
});

test('decodes real binary VEHO (OHEV) baselines pkg 1/3/6 and deltas including condition/disabled/effects/sets', () => {
  const rt = createMountsVehiclesRuntime({ ownerId: '100', nowMs: 1000 });
  const vehId = '9001';

  const r1 = rt.applyPacket(makeVehoPkg1Baseline(vehId, { bankBalance: 250, cashBalance: 75 }));
  assert.equal(r1.ok, true);
  assert.equal(r1.handled, true);
  assert.equal(r1.kind, 'veho_baseline');

  const r3 = rt.applyPacket(makeVehoPkg3Baseline(vehId, {
    name: 'AV-21 Landspeeder',
    appearanceData: 'appearance/av21.apt',
    condition: 0,
    damageTaken: 100,
    maxHitPoints: 1200,
    components: [11, 22],
  }));
  assert.equal(r3.ok, true);
  assert.equal(r3.handled, true);

  const r6 = rt.applyPacket(makeVehoPkg6Baseline(vehId, { effectKey: 'glow' }));
  assert.equal(r6.ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.vehoTagsSeen, 3);
  assert.equal(snap.objectTagCount, 17);
  assert.equal(snap.vehicles.length, 1);
  let v = snap.vehicles[0];
  assert.equal(v.name, 'AV-21 Landspeeder');
  assert.equal(v.bankBalance, 250);
  assert.equal(v.cashBalance, 75);
  assert.equal(v.maxHitPoints, 1200);
  assert.equal(v.damageTaken, 100);
  assert.equal(v.currentHitPoints, 1100);
  assert.equal(v.disabled, false);
  assert.deepEqual(v.components, [11, 22]);
  assert.equal(v.effects.length, 1);
  assert.equal(v.effects[0].key, 'glow');
  assertDeepFrozen(snap);

  // Mount, then apply binary delta setting damageTaken=1200 and C_disabled bit -> auto-dismount!
  assert.equal(rt.mountVehicle(vehId).ok, true);
  assert.equal(rt.getSnapshot().isMounted, true);

  const dRes = rt.applyPacket(makeVehoPkg3Delta(vehId, [
    [7, (w) => w.u32(1).u32(2).u8(SET_DELTA_CMDS.INSERT).i32(33)],
    [8, (w) => w.i32(VEHICLE_CONDITION_BITS.DISABLED)],
    [10, (w) => w.i32(1200)],
  ]));
  assert.equal(dRes.ok, true);
  assert.equal(dRes.kind, 'veho_delta');

  snap = rt.getSnapshot();
  assert.equal(snap.isMounted, false);
  assert.equal(snap.lastDismountReason, 'vehicle_disabled');
  v = snap.vehicles[0];
  assert.equal(v.disabled, true);
  assert.equal(v.currentHitPoints, 0);
  assert.deepEqual(v.components, [11, 22, 33]);
  assert.equal(snap.disabledCount, 1);

  // Non-VEHO object packet is ignored cleanly.
  const otherHeader = makeObjectHeader('555', 'OATS', BASELINE_PACKAGE_IDS.SHARED, 2, false);
  const ignored = rt.applyPacket(Buffer.concat([otherHeader, Buffer.from([0, 0])]));
  assert.equal(ignored.ok, true);
  assert.equal(ignored.handled, false);

  // SceneDestroyObject removes vehicle cleanly.
  const destroyPkt = encodeSceneDestroyObject({ networkId: '9001', hyperspace: false });
  const destroyRes = rt.applyPacket(destroyPkt);
  assert.equal(destroyRes.ok, true);
  assert.equal(destroyRes.kind, 'SceneDestroyObject');
  assert.equal(rt.getSnapshot().totalVehicles, 0);
});

test('handles binary CM_* 540, 541, and 1205 controller packets', () => {
  const rt = createMountsVehiclesRuntime({ ownerId: '42', nowMs: 0 });
  rt.registerVehicle({
    id: '200',
    name: 'Dewback',
    kind: VEHICLE_KINDS.PET_MOUNT,
    maxHitPoints: 800,
    maxSpeed: 14,
    maxPassengers: 2,
  });

  assert.equal(rt.mountVehicle('200').ok, true);
  assert.equal(rt.applyMessage({ type: 'passenger_board', vehicleId: '200', passengerId: '77', name: 'Scout' }).ok, true);
  assert.equal(rt.applyMessage({ type: 'passenger_board', vehicleId: '200', passengerId: '88', name: 'Medic' }).ok, true);
  assert.equal(rt.getSnapshot().mounted.passengerCount, 2);

  // Binary CM_emergencyDismountForRider (540)
  const pkt540 = encodeObjControllerMessage({
    code: 540,
    target: '200',
    rawPayload: encodeEmergencyDismountForRider(),
  });
  const res540 = rt.applyPacket(pkt540);
  assert.equal(res540.ok, true);
  assert.equal(res540.code, 540);
  assert.equal(res540.dismounted, true);
  assert.equal(rt.getSnapshot().isMounted, false);
  assert.equal(rt.getSnapshot().cm540Count, 1);
  assert.equal(rt.getSnapshot().lastDismountReason, 'emergency_dismount');

  // Re-mount and send binary CM_detachRiderForMount (541)
  assert.equal(rt.mountVehicle('200').ok, true);
  const pkt541 = encodeObjControllerMessage({
    code: 541,
    target: '200',
    rawPayload: encodeDetachRiderForMount(),
  });
  const res541 = rt.applyPacket(pkt541);
  assert.equal(res541.ok, true);
  assert.equal(res541.code, 541);
  assert.equal(res541.detached, true);
  assert.equal(rt.getSnapshot().isMounted, false);
  assert.equal(rt.getSnapshot().cm541Count, 1);
  assert.equal(rt.getSnapshot().lastDismountReason, 'detached_by_mount');

  // Detach all riders via 1205
  assert.equal(rt.mountVehicle('200').ok, true);
  const res1205 = rt.applyMessage({ type: 'CM_detachAllRidersForMount', target: '200' });
  assert.equal(res1205.ok, true);
  assert.equal(res1205.code, 1205);
  assert.equal(rt.getSnapshot().isMounted, false);
  assert.equal(rt.getSnapshot().cm1205Count, 1);
  assert.equal(rt.getSnapshot().vehicles[0].passengerCount, 0);

  // Verify ObjController opcode sanity
  assert.equal(typeof OBJ_CONTROLLER_MESSAGE_OPCODE, 'number');
});

test('enforces mount/dismount/repair/disabled rules, boost & call cooldowns, passengers, and pet-mount toggle', () => {
  let now = 5000;
  const rt = createMountsVehiclesRuntime({ ownerId: '7', clock: () => now });

  const reg = rt.registerVehicle({
    id: '301',
    name: 'BARC Speeder',
    kind: VEHICLE_KINDS.VEHICLE,
    maxHitPoints: 1000,
    damageTaken: 1000,
    condition: VEHICLE_CONDITION_BITS.DISABLED,
    maxSpeed: 20,
    walkSpeed: 6,
    maxPassengers: 1,
    boostCooldownMs: 10000,
    boostDurationMs: 3000,
    boostMultiplier: 1.5,
    callCooldownMs: 4000,
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.vehicle.disabled, true);

  // Cannot mount disabled vehicle
  const mFail = rt.mountVehicle('301');
  assert.equal(mFail.ok, false);
  assert.equal(mFail.code, 'vehicle_disabled');

  // Repair invalid amounts rejected
  assert.equal(rt.repairVehicle('301', 0).ok, false);
  assert.equal(rt.repairVehicle('301', -10).ok, false);
  assert.equal(rt.repairVehicle('301', Number.NaN).ok, false);
  assert.equal(rt.repairVehicle('301', Number.POSITIVE_INFINITY).ok, false);

  // Repair restores HP and clears disabled bit
  const rep = rt.repairVehicle('301', 400);
  assert.equal(rep.ok, true);
  assert.equal(rep.currentHitPoints, 400);
  assert.equal(rep.disabled, false);

  // Mount succeeds & cruise speed clamps to maxSpeed
  assert.equal(rt.mountVehicle('301').ok, true);
  assert.equal(rt.setCruiseSpeed(999).speed, 20);
  assert.equal(rt.setCruiseSpeed(-5).speed, 0);
  assert.equal(rt.setCruiseSpeed(12).speed, 12);

  // Boost activates and enforces cooldown
  const b1 = rt.applyMessage({ type: 'vehicle_boost', vehicleId: '301' });
  assert.equal(b1.ok, true);
  assert.equal(rt.getSnapshot().boostActive, true);
  assert.equal(rt.getSnapshot().effectiveMaxSpeed, 30);
  assert.equal(rt.setCruiseSpeed(28).speed, 28);

  const bFail = rt.applyMessage({ type: 'vehicle_boost', vehicleId: '301' });
  assert.equal(bFail.ok, false);
  assert.equal(bFail.code, 'boost_cooldown');

  // Advance past boost duration (speed clamps back to 20)
  now = 8500;
  let snap = rt.tick(now);
  assert.equal(snap.boostActive, false);
  assert.equal(snap.effectiveMaxSpeed, 20);
  assert.equal(snap.cruiseSpeed, 20);
  assert.equal(snap.boostCooldownRemainingMs, 6500);

  // Advance past boost cooldown
  now = 15500;
  snap = rt.tick(now);
  assert.equal(snap.boostCooldownRemainingMs, 0);

  // Passenger seat cap
  assert.equal(rt.applyMessage({ type: 'passenger_board', vehicleId: '301', passengerId: 'p1', name: 'A' }).ok, true);
  const fullRes = rt.applyMessage({ type: 'passenger_board', vehicleId: '301', passengerId: 'p2', name: 'B' });
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.code, 'vehicle_full');
  assert.equal(rt.applyMessage({ type: 'passenger_exit', vehicleId: '301', passengerId: 'p1' }).ok, true);

  // Toggle mount mode
  const toggleRes = rt.applyMessage({ type: 'toggle_mount_mode', vehicleId: '301' });
  assert.equal(toggleRes.ok, true);
  assert.equal(toggleRes.vehicleKind, VEHICLE_KINDS.PET_MOUNT);

  // Store & call cooldown
  assert.equal(rt.applyMessage({ type: 'vehicle_store', vehicleId: '301' }).ok, true);
  assert.equal(rt.getSnapshot().isMounted, false);
  assert.equal(rt.mountVehicle('301').code, 'vehicle_stored');
  assert.equal(rt.applyMessage({ type: 'vehicle_call', vehicleId: '301', nowMs: 16000 }).ok, true);
  assert.equal(rt.applyMessage({ type: 'vehicle_call', vehicleId: '301', nowMs: 17000 }).code, 'call_cooldown');
  now = 21000;
  assert.equal(rt.tick(now).callCooldownRemainingMs, 0);

  // Backward tick is safely ignored
  const before = rt.getSnapshot().nowMs;
  assert.equal(rt.tick(100).nowMs, before);

  // Reset clears everything cleanly
  const resetSnap = rt.reset();
  assert.equal(resetSnap.totalVehicles, 0);
  assert.equal(resetSnap.isMounted, false);
  assertDeepFrozen(resetSnap);
});

test('guards against prototype keys, non-finite inputs, bounded garage cap, and malformed packets', () => {
  const rt = createMountsVehiclesRuntime({ maxVehicles: 2, nowMs: 0 });

  for (const key of ['__proto__', 'constructor', 'prototype', 'toString']) {
    assert.equal(rt.registerVehicle({ id: key, name: 'Bad' }).ok, false);
    assert.equal(rt.selectVehicle(key).ok, false);
    assert.equal(rt.mountVehicle(key).ok, false);
    assert.equal(rt.repairVehicle(key, 50).ok, false);
  }

  assert.equal(rt.registerVehicle({ id: 'v1', maxSpeed: Number.NaN, maxHitPoints: Number.POSITIVE_INFINITY }).ok, true);
  assert.equal(rt.registerVehicle({ id: 'v2' }).ok, true);
  assert.equal(rt.registerVehicle({ id: 'v3' }).code, 'garage_full');
  assert.equal(rt.getSnapshot().totalVehicles, 2);

  assert.equal(rt.mountVehicle('v1').ok, true);
  assert.equal(rt.setCruiseSpeed(Number.NaN).ok, false);
  assert.equal(rt.setCruiseSpeed(Number.POSITIVE_INFINITY).ok, false);

  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array(3)).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array(40)).ok, true); // unknown opcode ignored cleanly
  assert.equal(rt.applyPacket(makeObjectHeader('1', 'OHEV', 3, 2, false)).ok, false); // truncated VEHO
  assert.equal(MOUNTS_VEHICLES_LIMITS.maxAllowedVehicles >= 2, true);
});

test('mounts pure-DOM panel, renders XSS-safely with textContent, dispatches actions, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const rt = createMountsVehiclesRuntime({ ownerId: '50', nowMs: 0 });

  const xssName = '<img src=x onerror="alert(1)">';
  rt.registerVehicle({
    id: '500',
    name: xssName,
    kind: VEHICLE_KINDS.VEHICLE,
    maxHitPoints: 1000,
    damageTaken: 500,
    maxSpeed: 20,
    maxPassengers: 1,
  });

  const panel = mountMountsVehiclesPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'mounts-vehicles');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'mounts-vehicles');

  // Verify XSS string rendered literally as textContent with zero <img> elements created.
  assert.equal(panel.el.findAll((e) => e.tagName === 'IMG').length, 0);
  const activeName = panel.el.findOne((e) => e.dataset.role === 'active-name');
  assert.equal(activeName.textContent.includes(xssName), true);

  // Condition bar starts at 50%
  const condBar = panel.el.findOne((e) => e.dataset.role === 'condition-bar');
  assert.equal(condBar.dataset.percent, '50');
  assert.equal(condBar.style.width, '50%');

  // Mount button works
  const mountBtn = panel.el.findOne((e) => e.dataset.action === 'mount');
  mountBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().isMounted, true);

  // Repair button increases HP from 500 -> 750 (75%)
  const repairBtn = panel.el.findOne((e) => e.dataset.action === 'repair');
  repairBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().vehicles[0].currentHitPoints, 750);
  assert.equal(condBar.dataset.percent, '75');

  // Dismount button works
  const dismountBtn = panel.el.findOne((e) => e.dataset.action === 'dismount');
  dismountBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().isMounted, false);

  // Destroy is idempotent and cleans up all listeners & DOM node
  assert.ok(panel.el.countListeners() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.countListeners(), 0);

  // Subsequent updates & button clicks are safe no-ops
  panel.update(rt.getSnapshot());
  mountBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().isMounted, false);
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero forbidden terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-mounts-vehicles.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-mounts-vehicles.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-mounts-vehicles.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*(?:=|\()|\bnew\s+Function\b/;
  const nodeImportRe = /from\s+['"]node:/;
  const bufferRe = /\bBuffer\b/;
  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public/parity-mounts-vehicles.js contains unsafe sink');
  assert.equal(nodeImportRe.test(libSrc), false, 'lib/parity/live-mounts-vehicles.js imports node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public/parity-mounts-vehicles.js imports node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib/parity/live-mounts-vehicles.js references Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'public/parity-mounts-vehicles.js references Buffer');
  assert.equal(forbiddenWordRe.test(libSrc), false, 'lib contains forbidden term');
  assert.equal(forbiddenWordRe.test(uiSrc), false, 'public contains forbidden term');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'test contains forbidden term');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test must be deterministic');
});

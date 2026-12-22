import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from '../lib/parity/object-baselines.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import { CONTROLLER_WAVE7_CODES } from '../lib/parity/controller-wave7.js';
import {
  PROJECTILE_EVENT_MESSAGE_NAMES,
  PROJECTILE_EVENT_CM_CODES,
  createProjectilesEventsRuntime,
} from '../lib/parity/live-projectiles-events.js';
import { mountProjectilesEventsPanel } from '../public/parity-projectiles-events.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  i8(v) { const b = Buffer.alloc(1); b.writeInt8(v); this.parts.push(b); return this; }
  bool(v) { return this.u8(v ? 1 : 0); }
  i16(v) { const b = Buffer.alloc(2); b.writeInt16LE(v); this.parts.push(b); return this; }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  ascii4(s) { this.parts.push(Buffer.from(s, 'ascii')); return this; }
  text(s = '') {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.parts.push(raw);
    return this;
  }
  wide(s = '') {
    this.u32(s.length);
    this.parts.push(Buffer.from(s, 'utf16le'));
    return this;
  }
  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }
  vec3(v) { return this.f32(v.x).f32(v.y).f32(v.z); }
  packedPos(v) {
    const scale = 32767 / 8000;
    const pack = (c) => Math.trunc(Math.max(-8000, Math.min(8000, c)) * scale);
    return this.i16(pack(v.x)).i16(pack(v.y)).i16(pack(v.z));
  }
  bytes(buf) { this.parts.push(buf); return this; }
  build() { return Buffer.concat(this.parts); }
}

function wireMessage(name, memberCount, writeBody) {
  const w = new WireWriter().u16(memberCount).u32(opcode(name));
  writeBody(w);
  return w.build();
}

function asOffsetView(bytes, pad = 7) {
  const backing = new Uint8Array(bytes.byteLength + pad + 3);
  backing.fill(0xab);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

function buildBaselineEnvelope(targetId, wireTag, packageId, payloadBuf) {
  return wireMessage('BaselinesMessage', 5, (w) => {
    w.id(targetId).ascii4(wireTag).u8(packageId).u32(payloadBuf.length).bytes(payloadBuf);
  });
}

function buildDeltaEnvelope(targetId, wireTag, packageId, payloadBuf) {
  return wireMessage('DeltasMessage', 5, (w) => {
    w.id(targetId).ascii4(wireTag).u8(packageId).u32(payloadBuf.length).bytes(payloadBuf);
  });
}

function buildWeaoBaseline3({
  objectId = '5001',
  attackSpeed = 1.8,
  accuracy = 15,
  minRange = 4,
  maxRange = 45,
  damageType = 2,
  elementalType = 32,
  elementalValue = 25,
} = {}) {
  // WEAO_SHARED has 20 fields (CLIENT 4 + TANO 9 + WEAO 7)
  const payload = new WireWriter()
    .u16(20)
    // CLIENT_SHARED
    .f32(1.0) // complexity
    .stringId('weapon_n', 0, 'dl44') // nameStringId
    .wide('DL-44 Blaster') // objectName
    .i32(1) // volume
    // TANGIBLE_SHARED
    .u32(0) // pvpFactionId
    .i32(0) // pvpType
    .text('object/weapon/ranged/pistol/shared_pistol_dl44.iff') // appearanceData
    .i32(0).u32(0) // components AutoDeltaSet (size, updateCount)
    .i32(0) // condition
    .i32(1) // count
    .i32(10) // damageTaken
    .i32(1000) // maxHitPoints
    .bool(true) // visible
    // WEAO_SHARED (indices 13..19)
    .f32(attackSpeed)
    .i32(accuracy)
    .f32(minRange)
    .f32(maxRange)
    .i32(damageType)
    .i32(elementalType)
    .i32(elementalValue)
    .build();
  return buildBaselineEnvelope(objectId, OBJECT_TAGS.WEAO, BASELINE_PACKAGE_IDS.SHARED, payload);
}

function buildWeaoDelta3(objectId, updates) {
  const w = new WireWriter().u16(updates.length);
  for (const [index, writeValue] of updates) {
    w.u16(index);
    writeValue(w);
  }
  return buildDeltaEnvelope(objectId, OBJECT_TAGS.WEAO, BASELINE_PACKAGE_IDS.SHARED, w.build());
}

function buildWeaoBaseline6(objectId, weaponType = 3, inCombat = true) {
  // WEAO_SHARED_NP has 9 fields (CLIENT_NP 2 + TANO_NP 6 + WEAO_NP 1)
  const payload = new WireWriter()
    .u16(9)
    // CLIENT_SHARED_NP
    .u32(42) // authServerProcessId
    .stringId('weapon_d', 0, 'dl44') // descriptionStringId
    // TANGIBLE_SHARED_NP
    .bool(inCombat) // inCombat
    .i32(0).u32(0) // passiveRevealPlayerCharacter set
    .u32(0) // mapColorOverride
    .i32(0).u32(0) // accessList set
    .i32(0).u32(0) // guildAccessList set
    .i32(0).u32(0) // effectsMap map
    // WEAO_SHARED_NP
    .i32(weaponType)
    .build();
  return buildBaselineEnvelope(objectId, OBJECT_TAGS.WEAO, BASELINE_PACKAGE_IDS.SHARED_NP, payload);
}

function buildObjControllerPacket(code, targetId, rawPayload) {
  return encodeObjControllerMessage({
    code,
    target: targetId,
    value: 0,
    rawPayload,
  });
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.hidden = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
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
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) { set = new Set(); this._listeners.set(type, set); }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
    queryByRole(role) {
      const out = [];
      const walk = (node) => {
        if (node.dataset?.role === role) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    collectText() {
      let out = this.textContent || '';
      for (const c of this.children) out += `\n${c.collectText()}`;
      return out;
    }
  }
  const doc = { createElement: (tag) => new MockElement(tag) };
  const container = new MockElement('div');
  container.ownerDocument = doc;
  return { doc, container };
}

test('all 7 projectile and PlayClientEvent wire packets decode cleanly via offset Uint8Array views', () => {
  let clockMs = 1000;
  const runtime = createProjectilesEventsRuntime({
    now: () => clockMs,
    getObjectPosition: (id) => {
      if (id === '101') return { x: 10, y: 2, z: 20 };
      if (id === '202') return { x: 50, y: 2, z: 20 };
      return null;
    },
  });

  // 1. CreateProjectileMessage (space projectile with packed positions)
  const pkt1 = wireMessage('CreateProjectileMessage', 8, (w) => {
    w.u16(77).i8(1).i8(2).i8(3)
      .packedPos({ x: 100, y: 200, z: 300 })
      .packedPos({ x: 0, y: 0, z: 1000 })
      .u32(999);
  });
  const r1 = runtime.applyPacket(asOffsetView(pkt1));
  assert.equal(r1.applied, true);
  assert.equal(r1.type, 'CreateProjectileMessage');

  // 2. CreateClientProjectileMessage
  const pkt2 = wireMessage('CreateClientProjectileMessage', 13, (w) => {
    w.text('object/weapon/ranged/rifle/e11.iff')
      .vec3({ x: 0, y: 1, z: 0 })
      .id('0')
      .vec3({ x: 40, y: 1, z: 0 })
      .f32(20)
      .f32(3.0)
      .bool(true)
      .u32(0xffff3300);
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt2)).applied, true);

  // 3. CreateClientProjectileObjectToObjectMessage
  const pkt3 = wireMessage('CreateClientProjectileObjectToObjectMessage', 11, (w) => {
    w.text('object/weapon/ranged/pistol/dl44.iff')
      .id('101').text('muzzle')
      .id('202').text('torso')
      .id('0')
      .f32(40).f32(2.0).bool(true).u32(0xff00ff00);
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt3)).applied, true);

  // 4. CreateClientProjectileObjectToLocationMessage
  const pkt4 = wireMessage('CreateClientProjectileObjectToLocationMessage', 10, (w) => {
    w.text('object/weapon/ranged/carbine/ee3.iff')
      .id('101').text('muzzle').id('0')
      .vec3({ x: 30, y: 2, z: 20 })
      .f32(20).f32(2.0).bool(false).u32(0);
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt4)).applied, true);

  // 5. CreateClientProjectileLocationToObjectMessage
  const pkt5 = wireMessage('CreateClientProjectileLocationToObjectMessage', 10, (w) => {
    w.text('object/weapon/ranged/heavy/launcher.iff')
      .vec3({ x: 0, y: 2, z: 20 })
      .id('202').text('hull').id('0')
      .f32(25).f32(4.0).bool(true).u32(0xff0088ff);
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt5)).applied, true);

  // 6. PlayClientEventObjectMessage
  const pkt6 = wireMessage('PlayClientEventObjectMessage', 4, (w) => {
    w.text('clienteffect/fire_muzzle.cef').text('muzzle').id('101');
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt6)).applied, true);

  // 7. PlayClientEventLocMessage
  const pkt7 = wireMessage('PlayClientEventLocMessage', 9, (w) => {
    w.text('clienteffect/impact_src.cef')
      .text('clienteffect/impact_dst.cef')
      .text('tatooine')
      .vec3({ x: 50, y: 2, z: 20 })
      .id('0')
      .f32(0.25);
  });
  assert.equal(runtime.applyPacket(asOffsetView(pkt7)).applied, true);

  assert.equal(PROJECTILE_EVENT_MESSAGE_NAMES.length, 7);
  const snap = runtime.getSnapshot();
  assert.equal(snap.projectiles.length, 5);
  assert.equal(snap.events.length, 2);
  assert.equal(snap.events[0].kind, 'event-object');
  assert.equal(snap.events[0].eventName, 'clienteffect/fire_muzzle.cef');
  assert.equal(snap.events[1].kind, 'event-loc');
  assert.equal(snap.events[1].planet, 'tatooine');
  assert.equal(snap.stats.packetsApplied, 7);
  assert.equal(snap.stats.projectilesSpawned, 5);
  assert.equal(snap.stats.eventsQueued, 2);

  // Snapshot is deeply frozen
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.projectiles), true);
  assert.equal(Object.isFrozen(snap.projectiles[0].position), true);
  assert.equal(Object.isFrozen(snap.events), true);

  // Object-to-object resolved source & target coordinates
  const o2o = snap.projectiles.find((p) => p.type === 'CreateClientProjectileObjectToObjectMessage');
  assert.deepEqual(o2o.origin, { x: 10, y: 2, z: 20 });
  assert.deepEqual(o2o.target, { x: 50, y: 2, z: 20 });
  assert.equal(o2o.travelDistance, 40);
});

test('trajectory linear interpolation and expiration sweep with deterministic clock', () => {
  const runtime = createProjectilesEventsRuntime({ initialNowMs: 100 });
  runtime.applyMessage({
    type: 'CreateClientProjectileMessage',
    weaponObjectTemplateName: 'object/weapon/test_bolt.iff',
    startLocation: { x: 0, y: 10, z: 0 },
    startCell: '0',
    endLocation: { x: 100, y: 30, z: 50 },
    speed: 50, // travelDistance ~111.8 -> or use straight axis for exact numbers
    expiration: 2.0,
    trail: true,
    trailArgb: 0xffffffff,
  });
  runtime.reset();

  // Exact axis-aligned flight: 100m at 50 m/s = 2000ms flight, expires at t = 2500ms
  runtime.applyMessage({
    type: 'CreateClientProjectileMessage',
    weaponObjectTemplateName: 'object/weapon/linear.iff',
    startLocation: { x: 0, y: 10, z: 20 },
    startCell: '0',
    endLocation: { x: 100, y: 10, z: 20 },
    speed: 50,
    expiration: 2.5,
    trail: true,
    trailArgb: 0xff00ff00,
  }, 1000);

  // Non-mutating snapshot interpolation at t=1000, 1500, 2000, 3000
  const s0 = runtime.getSnapshot(1000);
  assert.equal(s0.projectiles.length, 1);
  assert.deepEqual(s0.projectiles[0].position, { x: 0, y: 10, z: 20 });
  assert.equal(s0.projectiles[0].progress, 0);

  const sQuarter = runtime.getSnapshot(1500);
  assert.deepEqual(sQuarter.projectiles[0].position, { x: 25, y: 10, z: 20 });
  assert.equal(sQuarter.projectiles[0].progress, 0.25);

  const sHalf = runtime.getSnapshot(2000);
  assert.deepEqual(sHalf.projectiles[0].position, { x: 50, y: 10, z: 20 });
  assert.equal(sHalf.projectiles[0].progress, 0.5);

  const sArrived = runtime.getSnapshot(3000);
  assert.deepEqual(sArrived.projectiles[0].position, { x: 100, y: 10, z: 20 });
  assert.equal(sArrived.projectiles[0].progress, 1);

  // tick(2000) advances clock, keeps active projectile at midpoint
  const t1 = runtime.tick(2000);
  assert.equal(t1.expiredCount, 0);
  assert.equal(t1.activeCount, 1);
  assert.deepEqual(runtime.getActiveProjectiles()[0].position, { x: 50, y: 10, z: 20 });

  // tick(3500) sweeps expired projectile (expiresAtMs = 3500)
  const t2 = runtime.tick(3500);
  assert.equal(t2.expiredCount, 1);
  assert.equal(t2.activeCount, 0);
  assert.equal(runtime.getActiveProjectiles().length, 0);
  assert.equal(runtime.getSnapshot().stats.projectilesExpired, 1);
});

test('WEAO baseline and delta packets update and freeze weapon profiles', () => {
  const runtime = createProjectilesEventsRuntime({ initialNowMs: 500 });

  const b3 = buildWeaoBaseline3({
    objectId: '5001',
    attackSpeed: 2.0,
    accuracy: 20,
    minRange: 5,
    maxRange: 50,
    damageType: 2,
    elementalType: 32,
    elementalValue: 30,
  });
  assert.equal(runtime.applyPacket(asOffsetView(b3)).applied, true);

  let wp = runtime.getWeaponProfile('5001');
  assert.ok(wp);
  assert.equal(Object.isFrozen(wp), true);
  assert.equal(wp.objectName, 'DL-44 Blaster');
  assert.equal(wp.attackSpeed, 2.0);
  assert.equal(wp.minRange, 5);
  assert.equal(wp.maxRange, 50);
  assert.equal(wp.element, 'heat');
  assert.equal(wp.elementalValue, 30);

  // Package 6 baseline adds weaponType and inCombat
  const b6 = buildWeaoBaseline6('5001', 4, true);
  assert.equal(runtime.applyPacket(asOffsetView(b6)).applied, true);
  wp = runtime.getWeaponProfile('5001');
  assert.equal(wp.weaponType, 4);
  assert.equal(wp.inCombat, true);

  // DeltasMessage updates maxRange (index 16) and elementalType (index 18 = cold 64)
  const d3 = buildWeaoDelta3('5001', [
    [16, (w) => w.f32(65)],
    [18, (w) => w.i32(64)],
  ]);
  assert.equal(runtime.applyPacket(asOffsetView(d3)).applied, true);
  wp = runtime.getWeaponProfile('5001');
  assert.equal(wp.maxRange, 65);
  assert.equal(wp.minRange, 5); // preserved from baseline
  assert.equal(wp.element, 'cold');
  assert.equal(wp.weaponType, 4); // preserved from package 6

  // Direct message update with min/max damage
  assert.equal(runtime.applyMessage({
    type: 'WeaponDelta',
    objectId: '5001',
    minDamage: 120,
    maxDamage: 240,
  }).applied, true);
  wp = runtime.getWeaponProfile('5001');
  assert.equal(wp.minDamage, 120);
  assert.equal(wp.maxDamage, 240);
});

test('CM_* 295, 1094, 1221 decode through ObjControllerMessage and update combat state', () => {
  const runtime = createProjectilesEventsRuntime({ initialNowMs: 100 });

  assert.equal(PROJECTILE_EVENT_CM_CODES.CM_combatAimToClient, CONTROLLER_WAVE7_CODES.CM_combatAimToClient);
  assert.equal(PROJECTILE_EVENT_CM_CODES.CM_removeSlowDownEffect, CONTROLLER_WAVE7_CODES.CM_removeSlowDownEffect);
  assert.equal(PROJECTILE_EVENT_CM_CODES.CM_clientIntendedTarget, CONTROLLER_WAVE7_CODES.CM_clientIntendedTarget);

  // Seed an active SlowDownEffectMessage on target 9001
  const sdPkt = wireMessage('SlowDownEffectMessage', 7, (w) => {
    w.id('8001').id('9001').f32(15).f32(0.4).f32(0.1).u32(5000);
  });
  assert.equal(runtime.applyPacket(asOffsetView(sdPkt)).applied, true);
  assert.equal(runtime.getSnapshot().slowDowns.length, 1);

  // CM_combatAimToClient (295)
  const aimPayload = new WireWriter().id('7777').build();
  const aimPkt = buildObjControllerPacket(295, '9001', aimPayload);
  const aimRes = runtime.applyPacket(asOffsetView(aimPkt));
  assert.equal(aimRes.applied, true);
  assert.equal(aimRes.code, 295);

  // CM_clientIntendedTarget (1221)
  const targetPayload = new WireWriter().id('8888').build();
  const targetPkt = buildObjControllerPacket(1221, '9001', targetPayload);
  const targetRes = runtime.applyPacket(asOffsetView(targetPkt));
  assert.equal(targetRes.applied, true);
  assert.equal(targetRes.code, 1221);

  // CM_removeSlowDownEffect (1094) - empty payload
  const removePkt = buildObjControllerPacket(1094, '9001', Buffer.alloc(0));
  const removeRes = runtime.applyPacket(asOffsetView(removePkt));
  assert.equal(removeRes.applied, true);
  assert.equal(removeRes.code, 1094);
  assert.equal(removeRes.removedCount, 1);

  const snap = runtime.getSnapshot();
  assert.equal(snap.aimTargets.length, 1);
  assert.equal(snap.aimTargets[0].aimTargetId, '7777');
  assert.equal(snap.intendedTargets.length, 1);
  assert.equal(snap.intendedTargets[0].intendedTargetId, '8888');
  assert.equal(snap.slowDowns.length, 0);
  assert.equal(snap.stats.slowDownsRemoved, 1);
  assert.equal(snap.events.length, 3);
});

test('guards reject prototype keys, non-finite values, malformed packets, and enforce caps', () => {
  const runtime = createProjectilesEventsRuntime({
    maxProjectiles: 2,
    maxEventLog: 2,
    maxWeapons: 2,
    initialNowMs: 0,
  });

  // Prototype-key rejection
  assert.equal(runtime.applyMessage({ type: 'WeaponBaseline', objectId: '__proto__', attackSpeed: 1 }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'WeaponBaseline', objectId: 'constructor', attackSpeed: 1 }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'PlayClientEventObjectMessage', objectId: 'prototype', eventName: 'x' }).applied, false);
  assert.equal(runtime.getWeaponProfile('__proto__'), null);

  // Non-finite rejection
  assert.equal(runtime.applyMessage({
    type: 'CreateClientProjectileMessage',
    startLocation: { x: Number.NaN, y: 0, z: 0 },
    endLocation: { x: 1, y: 0, z: 0 },
    speed: 10,
    expiration: 1,
  }).applied, false);
  assert.equal(runtime.applyMessage({
    type: 'CreateClientProjectileMessage',
    startLocation: { x: 0, y: 0, z: 0 },
    endLocation: { x: 10, y: 0, z: 0 },
    speed: Number.POSITIVE_INFINITY,
    expiration: 1,
  }).applied, false);
  assert.equal(runtime.applyMessage({
    type: 'WeaponBaseline',
    objectId: '10',
    maxRange: Number.NaN,
  }).applied, false);
  assert.equal(runtime.applyMessage({
    type: 'PlayClientEventLocMessage',
    eventSourceName: 'a',
    eventDestName: 'b',
    planet: 'naboo',
    location: { x: 0, y: Number.NEGATIVE_INFINITY, z: 0 },
    cell: '0',
    terrainDelta: 0,
  }).applied, false);

  // Malformed / truncated packets
  assert.equal(runtime.applyPacket(null).applied, false);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2, 3])).applied, false);
  assert.equal(runtime.applyPacket(new Uint8Array(24).fill(0xff)).applied, false);

  // Bounded caps
  for (let i = 1; i <= 4; i += 1) {
    runtime.applyMessage({
      type: 'CreateClientProjectileMessage',
      weaponObjectTemplateName: `p${i}`,
      startLocation: { x: 0, y: 0, z: 0 },
      endLocation: { x: 10, y: 0, z: 0 },
      speed: 10,
      expiration: 5,
    });
    runtime.applyMessage({
      type: 'PlayClientEventObjectMessage',
      eventName: `ev${i}`,
      hardpoint: 'hp',
      objectId: String(i),
    });
    runtime.applyMessage({
      type: 'WeaponBaseline',
      objectId: String(100 + i),
      attackSpeed: i,
    });
  }

  const snap = runtime.getSnapshot();
  assert.equal(snap.projectiles.length, 2);
  assert.deepEqual(snap.projectiles.map((p) => p.weaponObjectTemplateName), ['p3', 'p4']);
  assert.equal(snap.events.length, 2);
  assert.deepEqual(snap.events.map((e) => e.eventName), ['ev3', 'ev4']);
  assert.equal(snap.weapons.length, 2);
  assert.deepEqual(snap.weapons.map((w) => w.objectId), ['103', '104']);

  runtime.clearLog();
  assert.equal(runtime.getEventLog().length, 0);
});

test('mock-DOM panel mounts, updates live, renders XSS safely via textContent, clears log, and destroys idempotently', () => {
  const { container } = createMockDom();
  const runtime = createProjectilesEventsRuntime({ initialNowMs: 1000 });
  const panel = mountProjectilesEventsPanel(container, runtime);

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'projectiles-events');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'projectiles-events');
  assert.equal(container.children.length, 1);

  const xssPayload = '<img src=x onerror="alert(1)">';
  runtime.applyMessage({
    type: 'CreateClientProjectileMessage',
    weaponObjectTemplateName: xssPayload,
    startLocation: { x: 0, y: 0, z: 0 },
    endLocation: { x: 100, y: 0, z: 0 },
    speed: 50,
    expiration: 4,
  }, 1000);
  runtime.applyMessage({
    type: 'WeaponBaseline',
    objectId: '555',
    objectName: '<script>alert(2)</script>',
    minRange: 2,
    maxRange: 35,
    minDamage: 50,
    maxDamage: 90,
    attackSpeed: 1.5,
    elementalType: 64,
    accuracy: 10,
  }, 1000);
  runtime.applyMessage({
    type: 'PlayClientEventObjectMessage',
    eventName: xssPayload,
    hardpoint: 'root',
    objectId: '555',
  }, 1000);

  const text = panel.el.collectText();
  assert.ok(text.includes(xssPayload));
  assert.ok(text.includes('<script>alert(2)</script>'));
  assert.ok(text.includes('50-90'));
  assert.ok(text.includes('2.0-35.0m'));
  assert.ok(text.includes('1 proj | 1 weao | 1 events'));

  // Clear button invokes runtime.clearLog()
  const clearBtn = panel.el.queryByRole('clear-log')[0];
  clearBtn.dispatchEvent('click');
  assert.equal(runtime.getEventLog().length, 0);
  assert.ok(panel.el.collectText().includes('1 proj | 1 weao | 0 events'));

  // Idempotent destroy unsubscribes and detaches
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  runtime.applyMessage({
    type: 'PlayClientEventObjectMessage',
    eventName: 'after-destroy-event',
    hardpoint: 'root',
    objectId: '1',
  });
  assert.equal(panel.el.collectText().includes('after-destroy-event'), false);
});

test('static safety: zero unsafe sinks, zero node:* or Buffer in runtime/UI, zero Math.random, zero host paths', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-projectiles-events.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-projectiles-events.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-projectiles-events.test.js'), 'utf8');

  const forbiddenSinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(forbiddenSinks.test(rtSrc), false, 'runtime contains unsafe sink');
  assert.equal(forbiddenSinks.test(uiSrc), false, 'UI contains unsafe sink');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'UI must have zero imports');
  assert.deepEqual(scanNodeOnlyUsage(rtSrc), [], 'runtime must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'UI must have zero Node-only usage');
  assert.equal(/\bMath\.random\s*\(/.test(rtSrc), false, 'runtime uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false, 'UI uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');
  assert.equal(hostPathRe.test(rtSrc), false, 'runtime contains host path');
  assert.equal(hostPathRe.test(uiSrc), false, 'UI contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test contains host path');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  CREATURE_VITALS_CM_CODES,
  LOCOMOTIONS,
  MENTAL_STATES,
  createCreatureVitalsStateRuntime,
} from '../lib/parity/live-creature-vitals-state.js';
import { mountCreatureVitalsStatePanel } from '../public/parity-creature-vitals-state.js';
import {
  encodeAddPlayerToSpawnQueue,
  encodeRemovePlayerFromSpawnQueue,
  encodeSetAttribute,
  encodeSetAutoAttack,
  encodeSetCombatAttitude,
  encodeSetCover,
  encodeSetInvulnerable,
  encodeSetLocomotion,
  encodeSetMaxAttribute,
  encodeSetMaxHitPoints,
  encodeSetMaxMentalState,
  encodeSetMentalState,
  encodeSetMentalStateToward,
} from '../lib/parity/controller-wave6.js';
import {
  encodeAttributesDirty,
  encodeObjectMenuDirty,
  encodeSetMentalStateDecay,
  encodeSetMentalStateTowardClampBehavior,
  encodeSetOwnerId,
} from '../lib/parity/controller-wave7.js';
import {
  encodeUpdatePostureMessage,
  encodeUpdatePvpStatusMessage,
} from '../lib/parity/hud-messages.js';
import { encodeSceneDestroyObject } from '../lib/parity/core-world-messages.js';
import {
  ATTRIBUTES,
  CREATURE_STATES,
  POSTURES,
  PVP_FACTIONS,
  PVP_FLAGS,
} from '../lib/parity/combat-state-rules.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  VECTOR_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const cat = (...parts) => Buffer.concat(parts);
const u8 = (n) => Buffer.of(n & 0xff);
const i8 = (n) => {
  const b = Buffer.alloc(1);
  b.writeInt8(n);
  return b;
};
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n >>> 0);
  return b;
};
const i16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const i32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n | 0);
  return b;
};
const f32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(n);
  return b;
};
const id64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(n));
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const str = (s) => {
  const bytes = Buffer.from(s, 'utf8');
  return cat(u16(bytes.length), bytes);
};
const wide = (s) => cat(u32(s.length), Buffer.from(s, 'utf16le'));
const stringId = (table, index, key) => cat(str(table), u32(index), str(key));
const adVec = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adSet = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adMap = (rev, entries) => cat(u32(entries.length), u32(rev), ...entries);

function makeClock(start = 1_000, step = 10) {
  let t = start;
  return () => {
    t += step;
    return t;
  };
}

function wrapController(code, targetId, payload = Buffer.alloc(0), flags = 0x23) {
  const header = Buffer.alloc(26);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('ObjControllerMessage'), 2);
  header.writeUInt32LE(flags, 6);
  header.writeInt32LE(code, 10);
  header.writeBigInt64LE(BigInt(targetId), 14);
  header.writeFloatLE(0, 22);
  return Buffer.concat([header, payload]);
}

function buildObjectEnvelope(msgName, target, wireTag, packageId, payload) {
  return cat(
    u16(5),
    u32(opcode(msgName)),
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  );
}

function buildBaselinesPacket(target, wireTag, packageId, fields) {
  return buildObjectEnvelope(
    'BaselinesMessage',
    target,
    wireTag,
    packageId,
    cat(u16(fields.length), ...fields),
  );
}

function buildDeltasPacket(target, wireTag, packageId, entries) {
  return buildObjectEnvelope(
    'DeltasMessage',
    target,
    wireTag,
    packageId,
    cat(u16(entries.length), ...entries.map(([idx, buf]) => cat(u16(idx), buf))),
  );
}

function buildCreoSharedBaseline({
  target,
  name,
  pvpFactionId = PVP_FACTIONS.Neutral,
  posture = POSTURES.Upright,
  shockWounds = 0,
  states = 0n,
  maxHitPoints = 1500,
}) {
  const fields = [
    f32(1.0), // complexity
    stringId('mob/creature_names', 0, 'test_creature'), // nameStringId
    wide(name), // objectName
    i32(1), // volume
    u32(pvpFactionId), // pvpFactionId
    i32(0), // pvpType
    str(''), // appearanceData
    adSet(1, []), // components
    i32(1000), // condition
    i32(0), // count
    i32(0), // damageTaken
    i32(maxHitPoints), // maxHitPoints
    u8(1), // visible
    i8(posture), // serverPosture
    u8(0), // rank
    id64(0n), // masterId
    f32(1.0), // scaleFactor
    i32(shockWounds), // shockWounds
    u64(states), // states
  ];
  return buildBaselinesPacket(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED, fields);
}

function buildCreoSharedNpBaseline({
  target,
  level = 10,
  animatingSkillData = '',
  animationMood = 'neutral',
  mood = 0,
  attributes = [1000, 500, 800, 400, 600, 300],
  maxAttributes = [1200, 600, 900, 500, 700, 400],
  rev = 1,
}) {
  const fields = [
    u32(1), // authServerProcessId
    stringId('', 0, ''), // descriptionStringId
    u8(0), // inCombat
    adSet(1, []), // passiveRevealPlayerCharacter
    u32(0), // mapColorOverride
    adSet(1, []), // accessList
    adSet(1, []), // guildAccessList
    adMap(1, []), // effectsMap
    i16(level), // level
    i32(0), // levelHealthGranted
    str(animatingSkillData), // animatingSkillData
    str(animationMood), // animationMood
    id64(0n), // currentWeapon
    id64(0n), // group
    cat(id64(0n), str(''), id64(0n)), // groupInviter (id, name, shipId)
    i32(0), // guildId
    id64(0n), // lookAtTarget
    id64(0n), // intendedTarget
    u8(mood), // mood
    i32(0), // performanceStartTime
    i32(0), // performanceType
    adVec(rev, attributes.map(i32)), // attributes
    adVec(rev, maxAttributes.map(i32)), // maxAttributes
  ];
  return buildBaselinesPacket(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, fields);
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.dataset = {};
      this.style = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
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
    addEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    click() {
      const list = [...(this._listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
    }
    dispatchInput(nextValue) {
      this.value = nextValue;
      const list = [...(this._listeners.get('input') ?? [])];
      for (const fn of list) fn({ type: 'input', target: this });
    }
    listenerCount(type) {
      if (type) return (this._listeners.get(type) ?? []).length;
      let total = 0;
      for (const list of this._listeners.values()) total += list.length;
      return total;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) child.findAll(pred, out);
      return out;
    }
    textAll() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const child of this.children) parts.push(child.textAll());
      return parts.join(' ');
    }
  }
  return {
    createElement: (tag) => new MockNode(tag),
  };
}

test('binary round-trip handles ALL 18 CM_* codes (329-340, 342-345, 555, 556)', () => {
  const expectedCodes = [
    329, 330, 331, 332, 333, 334, 335, 336, 337, 338, 339, 340, 342, 343, 344, 345, 555, 556,
  ];
  assert.deepEqual(
    Object.values(CREATURE_VITALS_CM_CODES).sort((a, b) => a - b),
    expectedCodes,
  );

  const rt = createCreatureVitalsStateRuntime({ clock: makeClock(10_000, 100) });
  const cid = 100001n;
  const targetToward = 200002n;
  const owner = 300003n;
  const queuedPlayerA = 400004n;
  const queuedPlayerB = 500005n;

  const packets = [
    wrapController(330, cid, encodeSetMaxAttribute({ attribute: ATTRIBUTES.Health, value: 1500 })),
    wrapController(329, cid, encodeSetAttribute({ attribute: ATTRIBUTES.Health, value: 950 })),
    wrapController(330, cid, encodeSetMaxAttribute({ attribute: ATTRIBUTES.Action, value: 1100 })),
    wrapController(329, cid, encodeSetAttribute({ attribute: ATTRIBUTES.Action, value: 700 })),
    wrapController(330, cid, encodeSetMaxAttribute({ attribute: ATTRIBUTES.Mind, value: 900 })),
    wrapController(329, cid, encodeSetAttribute({ attribute: ATTRIBUTES.Mind, value: 650 })),
    wrapController(331, cid, encodeSetMentalState({ mentalState: MENTAL_STATES.Fear, value: 0.75 })),
    wrapController(332, cid, encodeSetMentalStateToward({ targetId: targetToward, mentalState: MENTAL_STATES.Anger, value: 0.5 })),
    wrapController(333, cid, encodeSetCover({ value: 2 })),
    wrapController(334, cid, encodeSetMentalStateTowardClampBehavior({ targetId: targetToward, mentalState: MENTAL_STATES.Fear, value: 0.25, behavior: 3 })),
    wrapController(335, cid, encodeSetMaxMentalState({ mentalState: MENTAL_STATES.Fear, value: 2.0 })),
    wrapController(336, cid, encodeSetMentalStateDecay({ mentalState: MENTAL_STATES.Fear, decay: 0.125 })),
    wrapController(337, cid, encodeSetLocomotion({ locomotion: LOCOMOTIONS.Running })),
    wrapController(338, cid, encodeSetAutoAttack({ value: true })),
    wrapController(339, cid, encodeSetOwnerId({ id: owner })),
    wrapController(340, cid, encodeSetMaxHitPoints({ value: 4200 })),
    wrapController(342, cid, encodeSetInvulnerable({ value: true })),
    wrapController(343, cid, encodeSetCombatAttitude({ value: 3 })),
    wrapController(344, 0n, encodeAddPlayerToSpawnQueue({ playerId: queuedPlayerA, spawnTime: 12345 })),
    wrapController(344, 0n, encodeAddPlayerToSpawnQueue({ playerId: queuedPlayerB, spawnTime: 67890 })),
    wrapController(345, 0n, encodeRemovePlayerFromSpawnQueue({ id: queuedPlayerA })),
    wrapController(555, cid, encodeObjectMenuDirty()),
    wrapController(556, cid, encodeAttributesDirty()),
  ];

  for (const pkt of packets) {
    const res = rt.applyPacket(pkt);
    assert.equal(res.ok, true, `Failed on packet code: ${JSON.stringify(res)}`);
  }

  const v = rt.getVitals(cid);
  assert.ok(v);
  assert.equal(v.ham.health.current, 950);
  assert.equal(v.ham.health.max, 1500);
  assert.equal(v.ham.action.current, 700);
  assert.equal(v.ham.action.max, 1100);
  assert.equal(v.ham.mind.current, 650);
  assert.equal(v.ham.mind.max, 900);

  assert.equal(v.mentalStates[MENTAL_STATES.Fear].value, 0.75);
  assert.equal(v.mentalStates[MENTAL_STATES.Fear].max, 2.0);
  assert.equal(v.mentalStates[MENTAL_STATES.Fear].decay, 0.125);
  assert.equal(v.mentalToward.length, 2);
  const fearToward = v.mentalToward.find((e) => e.mentalState === MENTAL_STATES.Fear);
  assert.equal(fearToward.targetId, targetToward.toString());
  assert.equal(fearToward.value, 0.25);
  assert.equal(fearToward.behavior, 3);

  assert.equal(v.combat.cover, 2);
  assert.equal(v.locomotion.id, LOCOMOTIONS.Running);
  assert.equal(v.locomotion.name, 'running');
  assert.equal(v.combat.autoAttack, true);
  assert.equal(v.ownerId, owner.toString());
  assert.equal(v.maxHitPoints, 4200);
  assert.equal(v.combat.invulnerable, true);
  assert.equal(v.con.tier, 'invulnerable');
  assert.equal(v.combat.attitude, 3);
  assert.equal(v.combat.attitudeName, 'aggressive');

  assert.equal(v.dirty.objectMenu, true);
  assert.equal(v.dirty.objectMenuCount, 1);
  assert.equal(v.dirty.attributes, true);
  assert.equal(v.dirty.attributesCount, 1);
  assert.equal(v.dirty.any, true);

  const snap = rt.getSnapshot();
  assert.deepEqual(snap.cmCodes, expectedCodes);
  assert.equal(snap.spawnQueue.length, 1);
  assert.equal(snap.spawnQueue[0].playerId, queuedPlayerB.toString());
  assert.equal(snap.spawnQueue[0].spawnTime, 67890);
  assert.equal(snap.dirtySummary.objectMenuDirtyCount, 1);
  assert.equal(snap.dirtySummary.attributesDirtyCount, 1);
  assert.equal(snap.dirtySummary.dirtyCreatureCount, 1);
  assert.equal(snap.counts.packetsApplied, packets.length);
  assert.equal(snap.counts.rejected, 0);
});

test('effectiveMax wound clamping, encumbrance, shockWounds, and incapacity computation', () => {
  const rt = createCreatureVitalsStateRuntime({ clock: makeClock(500, 5) });
  const cid = '9001';

  rt.applyMessage({ type: 'CM_setMaxAttribute', target: cid, attribute: ATTRIBUTES.Health, value: 1000 });
  rt.applyMessage({ type: 'CM_setAttribute', target: cid, attribute: ATTRIBUTES.Health, value: 900 });
  rt.applyMessage({ type: 'setWounds', objectId: cid, attribute: 'health', value: 350 });
  rt.applyMessage({ type: 'setEncumbrance', objectId: cid, attribute: 'health', value: 150 });
  rt.applyMessage({ type: 'setVitals', objectId: cid, shockWounds: 200 });

  let v = rt.getVitals(cid);
  assert.equal(v.ham.health.max, 1000);
  assert.equal(v.ham.health.wounds, 350);
  assert.equal(v.ham.health.effectiveMax, 650);
  assert.equal(v.ham.health.clampedCurrent, 650);
  assert.equal(v.ham.health.encumbrance, 150);
  assert.equal(v.ham.health.effectiveAfterEncumbrance, 500);
  assert.equal(v.ham.health.woundRatio, 0.35);
  assert.equal(v.ham.health.encumbranceRatio, 0.15);
  assert.equal(v.shockWounds, 200);
  assert.equal(v.incapacitated, false);

  // Wounds >= max forces effectiveMax = 0, clampedCurrent = 0, incapacitated = true.
  rt.applyMessage({ type: 'setWounds', objectId: cid, attribute: 'health', value: 1200 });
  v = rt.getVitals(cid);
  assert.equal(v.ham.health.effectiveMax, 0);
  assert.equal(v.ham.health.clampedCurrent, 0);
  assert.equal(v.ham.health.effectiveRatio, 0);
  assert.equal(v.incapacitated, true);
});

test('CREO baselines/deltas, UpdatePostureMessage, UpdatePvpStatusMessage, posture checks, and SceneDestroyObject', () => {
  const rt = createCreatureVitalsStateRuntime({
    clock: makeClock(2_000, 10),
    playerLevel: 20,
    selfObjectId: '11',
  });
  const cid = 7777n;
  const combatMask = 1n << BigInt(CREATURE_STATES.Combat);
  const frozenMask = 1n << BigInt(CREATURE_STATES.Frozen);

  // Apply CREO3 + CREO6 baselines
  assert.equal(
    rt.applyPacket(
      buildCreoSharedBaseline({
        target: cid,
        name: 'Sand Raider',
        pvpFactionId: PVP_FACTIONS.Imperial,
        posture: POSTURES.Upright,
        shockWounds: 40,
        states: combatMask,
      }),
    ).ok,
    true,
  );
  assert.equal(
    rt.applyPacket(
      buildCreoSharedNpBaseline({
        target: cid,
        level: 25,
        animationMood: 'combat_aggressive',
        animatingSkillData: 'skl_rifle_shot',
        mood: 7,
        attributes: [1100, 500, 750, 400, 550, 300],
        maxAttributes: [1200, 600, 900, 500, 700, 400],
        rev: 1,
      }),
    ).ok,
    true,
  );

  // Dirty flags then CREO6 baseline clears attributes dirty flag
  rt.applyPacket(wrapController(556, cid, encodeAttributesDirty()));
  assert.equal(rt.getVitals(cid).dirty.attributes, true);
  rt.applyPacket(
    buildCreoSharedNpBaseline({
      target: cid,
      level: 25,
      animationMood: 'combat_aggressive',
      animatingSkillData: 'skl_rifle_shot',
      mood: 7,
      rev: 2,
    }),
  );
  assert.equal(rt.getVitals(cid).dirty.attributes, false);
  assert.equal(rt.getVitals(cid).dirty.attributesCount, 1);

  // Apply CREO6 delta to update Health attribute (index 0)
  const deltaPkt = buildDeltasPacket(cid, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [
      21, // attributes field index in CREATURE_SHARED_NP_FIELDS
      adVec(3, [cat(u8(VECTOR_DELTA_CMDS.SET), u16(ATTRIBUTES.Health), i32(432))]),
    ],
  ]);
  assert.equal(rt.applyPacket(deltaPkt).ok, true);
  assert.equal(rt.getVitals(cid).ham.health.current, 432);

  // UpdatePvpStatusMessage round-trip
  assert.equal(
    rt.applyPacket(
      encodeUpdatePvpStatusMessage({
        flags: PVP_FLAGS.Declared | PVP_FLAGS.YouCanAttack | PVP_FLAGS.HasEnemies,
        factionId: PVP_FACTIONS.Rebel,
        target: cid,
      }),
    ).ok,
    true,
  );
  let v = rt.getVitals(cid);
  assert.equal(v.pvp.overt, true);
  assert.equal(v.pvp.attackable, true);
  assert.equal(v.pvp.tef, true);
  assert.equal(v.pvp.alignedFaction, true);
  assert.equal(v.pvp.factionName, 'rebel');
  assert.equal(v.con.tier, 'red');
  assert.equal(v.inCombat, true);
  assert.equal(v.mood.id, 7);
  assert.equal(v.mood.animationMood, 'combat_aggressive');
  assert.equal(v.mood.animatingSkillData, 'skl_rifle_shot');

  // Client-side posture transition blocked while Frozen
  rt.applyMessage({ type: 'setVitals', objectId: cid, states: frozenMask });
  const blocked = rt.applyMessage({
    type: 'UpdatePostureMessage',
    target: cid,
    posture: POSTURES.Prone,
    serverOverride: false,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'frozen');

  // Server UpdatePostureMessage overrides client lock
  assert.equal(
    rt.applyPacket(encodeUpdatePostureMessage({ target: cid, posture: POSTURES.Prone })).ok,
    true,
  );
  v = rt.getVitals(cid);
  assert.equal(v.posture.id, POSTURES.Prone);
  assert.equal(v.posture.name, 'prone');
  assert.equal(v.posture.lastTransition.clientAllowed, false);
  assert.equal(v.posture.lastTransition.clientBlockedReason, 'frozen');

  // Locomotion Dead implies Dead posture
  rt.applyPacket(wrapController(337, cid, encodeSetLocomotion({ locomotion: LOCOMOTIONS.Dead })));
  v = rt.getVitals(cid);
  assert.equal(v.posture.id, POSTURES.Dead);
  assert.equal(v.dead, true);
  assert.equal(v.incapacitated, true);

  // SceneDestroyObject removes creature
  assert.equal(rt.applyPacket(encodeSceneDestroyObject({ networkId: cid, hyperspace: false })).ok, true);
  assert.equal(rt.getVitals(cid), null);
});

test('security guards, non-finite guards, bounded caps, filtering, subscription, reset, and immutability', () => {
  const rt = createCreatureVitalsStateRuntime({
    clock: makeClock(0, 1),
    maxCreatures: 2,
    maxSpawnQueue: 2,
    maxMentalTargets: 2,
    maxHistory: 3,
    maxListeners: 2,
  });

  // Prototype-key rejection
  assert.equal(rt.applyMessage({ type: 'CM_setCover', target: '__proto__', value: 1 }).ok, false);
  assert.equal(rt.applyMessage({ type: 'CM_setCover', target: 'constructor', value: 1 }).ok, false);
  assert.equal(rt.applyMessage({ type: 'CM_setCover', target: 'prototype', value: 1 }).ok, false);
  assert.equal(rt.selectCreature('__proto__').ok, false);
  assert.equal(rt.getVitals('__proto__'), null);
  assert.equal(rt.setFilter(JSON.parse('{"__proto__":{"polluted":true}}')).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite numeric guards
  assert.equal(rt.applyMessage({ code: 329, target: '10', attribute: 0, value: Number.NaN }).ok, false);
  assert.equal(rt.applyMessage({ code: 331, target: '10', mentalState: 0, value: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.applyMessage({ code: 336, target: '10', mentalState: 0, decay: -Infinity }).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket('not-bytes').ok, false);

  // Detached backing buffer safety
  const ab = new ArrayBuffer(32);
  const view = new Uint8Array(ab);
  structuredClone(ab, { transfer: [ab] });
  assert.equal(rt.applyPacket(view).ok, false);

  // Bounded caps: creatures (max 2), spawnQueue (max 2), mentalTargets (max 2), history (max 3)
  rt.applyMessage({ type: 'setVitals', objectId: '1', name: 'Alpha', states: 1n << BigInt(CREATURE_STATES.Combat) });
  rt.applyMessage({ type: 'setVitals', objectId: '2', name: 'Beta' });
  rt.applyMessage({ type: 'setVitals', objectId: '3', name: 'Gamma' });
  const snapCap = rt.getSnapshot();
  assert.equal(snapCap.counts.totalCreatures, 2);
  assert.equal(snapCap.recentEvents.length, 3);
  assert.equal(rt.getVitals('1') !== null, true); // selected creature preserved over LRU eviction

  rt.applyMessage({ code: 344, playerId: '10', spawnTime: 1 });
  rt.applyMessage({ code: 344, playerId: '20', spawnTime: 2 });
  rt.applyMessage({ code: 344, playerId: '30', spawnTime: 3 });
  assert.deepEqual(
    rt.getSnapshot().spawnQueue.map((e) => e.playerId),
    ['20', '30'],
  );

  rt.applyMessage({ code: 332, target: '1', targetId: '101', mentalState: 0, value: 0.2 });
  rt.applyMessage({ code: 332, target: '1', targetId: '102', mentalState: 0, value: 0.3 });
  rt.applyMessage({ code: 332, target: '1', targetId: '103', mentalState: 0, value: 0.4 });
  assert.deepEqual(
    rt.getVitals('1').mentalToward.map((e) => e.targetId),
    ['102', '103'],
  );

  // Filtering
  rt.setFilter({ combatOnly: true, query: 'alp' });
  assert.equal(rt.getSnapshot().filteredCreatures.length, 1);
  assert.equal(rt.getSnapshot().filteredCreatures[0].objectId, '1');
  rt.setFilter(null);
  assert.equal(rt.getSnapshot().filteredCreatures.length, 2);

  // Subscription + listener isolation
  let calls = 0;
  const unsub = rt.subscribe(() => {
    calls += 1;
  });
  rt.subscribe(() => {
    throw new Error('boom');
  });
  rt.applyMessage({ code: 555, target: '1' });
  assert.equal(calls, 1);
  unsub();
  unsub();
  rt.applyMessage({ code: 556, target: '1' });
  assert.equal(calls, 1);

  // Deep immutability
  assert.equal(Object.isFrozen(rt), true);
  const frozenSnap = rt.getSnapshot();
  assert.equal(Object.isFrozen(frozenSnap), true);
  assert.equal(Object.isFrozen(frozenSnap.creatures), true);
  assert.equal(Object.isFrozen(frozenSnap.selected.ham.health), true);
  assert.throws(() => {
    frozenSnap.selected.ham.health.current = 999999;
  }, TypeError);

  // Reset
  const resetSnap = rt.reset();
  assert.equal(resetSnap.counts.totalCreatures, 0);
  assert.equal(resetSnap.counts.spawnQueue, 0);
  assert.equal(resetSnap.selectedCreatureId, null);
  assert.equal(resetSnap.seq, 0);
});

test('mock DOM panel mount, selector, filter toggles, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createCreatureVitalsStateRuntime({ clock: makeClock(100, 1) });
  const xssName = '<img src=x onerror=alert(1)>';
  const xssMood = '<script>alert("xss")</script>';

  rt.applyMessage({
    type: 'setVitals',
    objectId: '101',
    name: xssName,
    animationMood: xssMood,
    attributes: {
      health: { current: 500, max: 1000, wounds: 200, encumbrance: 100 },
      action: { current: 400, max: 800, wounds: 0, encumbrance: 0 },
      mind: { current: 300, max: 600, wounds: 50, encumbrance: 25 },
    },
    states: 1n << BigInt(CREATURE_STATES.Combat),
  });
  rt.applyMessage({ type: 'setVitals', objectId: '202', name: 'Clean Target' });
  rt.applyPacket(wrapController(555, 202n, encodeObjectMenuDirty()));
  rt.applyPacket(wrapController(556, 202n, encodeAttributesDirty()));
  rt.applyPacket(wrapController(344, 0n, encodeAddPlayerToSpawnQueue({ playerId: 999n, spawnTime: 42 })));

  const panel = mountCreatureVitalsStatePanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'creature-vitals-state');
  assert.equal(container.children.length, 1);

  // Verify HAM bars, pills, spawn queue, and XSS text rendered strictly via textContent.
  const fullText = panel.el.textAll();
  assert.ok(fullText.includes(xssName));
  assert.ok(fullText.includes(xssMood));
  assert.ok(fullText.includes('500/800 (max 1000, wounds 200, enc 100)'));
  assert.ok(fullText.includes('player 999 @ 42'));
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Select second creature via button click and check dirty indicators flip to DIRTY.
  const btn202 = panel.el.findAll((n) => n.dataset?.creatureId === '202')[0];
  assert.ok(btn202);
  btn202.click();
  const menuBadge = panel.el.findAll((n) => n.dataset?.dirtyFlag === 'objectMenu')[0];
  const attrBadge = panel.el.findAll((n) => n.dataset?.dirtyFlag === 'attributes')[0];
  assert.equal(menuBadge.dataset.dirty, 'true');
  assert.equal(attrBadge.dataset.dirty, 'true');

  // Filter toggle & query input
  const dirtyBtn = panel.el.findAll((n) => n.dataset?.action === 'toggle-dirty-filter')[0];
  dirtyBtn.click();
  assert.equal(rt.getSnapshot().filteredCreatures.length, 1);
  assert.equal(rt.getSnapshot().filteredCreatures[0].objectId, '202');

  const queryInput = panel.el.findAll((n) => n.dataset?.field === 'query')[0];
  queryInput.dispatchInput('nonexistent');
  assert.equal(rt.getSnapshot().filteredCreatures.length, 0);
  assert.ok(panel.el.textAll().includes('No matching creatures'));

  // Idempotent destroy cleans up DOM and stops reacting to updates.
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.update(rt.getSnapshot());
  assert.equal(queryInput.listenerCount(), 0);
  assert.equal(dirtyBtn.listenerCount(), 0);
});

test('static security check: pure DOM has zero unsafe sinks and runtime has zero Node-only APIs', () => {
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-creature-vitals-state.js'), 'utf8');
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-creature-vitals-state.js'), 'utf8');

  assert.equal(
    /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/.test(panelSrc),
    false,
    'public/parity-creature-vitals-state.js must contain zero unsafe HTML/eval sinks',
  );
  assert.equal(/\bfrom\s+['"]node:/.test(runtimeSrc), false, 'Runtime must not import node:* modules');
  assert.equal(/\bBuffer\b/.test(runtimeSrc), false, 'Runtime must not reference Buffer');
  assert.deepEqual(
    scanNodeOnlyUsage(runtimeSrc),
    [],
    'Runtime must pass scanNodeOnlyUsage with zero findings',
  );
  assert.deepEqual(
    scanNodeOnlyUsage(panelSrc),
    [],
    'Panel must pass scanNodeOnlyUsage with zero findings',
  );
});

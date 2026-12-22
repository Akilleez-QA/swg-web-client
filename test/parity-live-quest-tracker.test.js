import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import { createQuestTrackerRuntime } from '../lib/parity/live-quest-tracker.js';
import {
  CM_CODES,
  CM_FLAGS,
  encodeObjControllerMessage,
  parseObjControllerMessage,
  encodeQuestTaskTimerData,
  encodeQuestTaskLocationData,
} from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE2_CODES,
  encodeMissionListResponse,
  encodeMissionDetailsResponse,
  encodeQuestTaskCounter,
} from '../lib/parity/controller-wave2.js';
import {
  CONTROLLER_WAVE3_CODES,
  encodeMissionAcceptResponse,
  parseMissionAcceptRequest,
  parseMissionAbort,
} from '../lib/parity/controller-wave3.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeMissionRemoveResponse,
  encodeMissionCreateResponse,
  encodeSetCurrentQuest,
} from '../lib/parity/controller-wave4.js';
import {
  CONTROLLER_WAVE5_CODES,
  parseGetWaypointForObject,
} from '../lib/parity/controller-wave5.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeRequestActivateQuest,
  encodeRequestCompleteQuest,
  encodeForceActivateQuest,
  encodeAbandonPlayerQuest,
} from '../lib/parity/controller-wave7.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { mountQuestTrackerPanel } from '../public/parity-quest-tracker.js';

function i32(v) {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v, 0);
  return b;
}

function u32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function u16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
}

function f32(v) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v, 0);
  return b;
}

function u8(v) {
  return Buffer.of(v & 0xff);
}

function id64(v) {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(v), 0);
  return b;
}

function text(s) {
  const raw = Buffer.from(s, 'utf8');
  return Buffer.concat([u16(raw.length), raw]);
}

function wide(s) {
  const raw = Buffer.from(s, 'utf16le');
  return Buffer.concat([u32(s.length), raw]);
}

function stringId(table, index, key) {
  return Buffer.concat([text(table), u32(index), text(key)]);
}

function locationBytes(x, y, z, cell, sceneName) {
  return Buffer.concat([f32(x), f32(y), f32(z), id64(cell), u32(opcode(sceneName))]);
}

function waypointBytes({ appearanceCrc = 0, x, y, z, cell = 0, sceneName = 'tatooine', name = 'Target', networkId = 555, color = 1, active = true }) {
  return Buffer.concat([
    u32(appearanceCrc),
    locationBytes(x, y, z, cell, sceneName),
    wide(name),
    id64(networkId),
    u8(color),
    u8(active ? 1 : 0),
  ]);
}

function writeWireMessage(name, memberCount, parts = []) {
  return Buffer.concat([u16(memberCount), u32(opcode(name)), ...parts]);
}

function objCtrl(code, target, rawPayload) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value: 0,
    rawPayload,
  });
}

function buildObjectEnvelope(msgName, target, wireTag, packageId, payload) {
  return writeWireMessage(msgName, 5, [
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  ]);
}

function buildMisoBaseline(target, opts = {}) {
  const fields = [
    f32(1.0), // complexity
    stringId('mission/mission_npc_destroy', 1, 'title'), // nameStringId
    wide(opts.objectName ?? 'Mission'), // objectName
    i32(1), // volume
    i32(0), // count (IntangibleObject)
    i32(opts.difficulty ?? 25), // difficulty
    locationBytes(opts.endX ?? 120, 0, opts.endZ ?? -240, 0, opts.planet ?? 'tatooine'), // endLocation
    wide(opts.creator ?? 'Rebel Liaison'), // missionCreator
    i32(opts.reward ?? 15000), // reward
    locationBytes(0, 0, 0, 0, opts.planet ?? 'tatooine'), // startLocation
    u32(0), // targetAppearanceCrc
    stringId('mission/mission_npc_destroy', 2, opts.descriptionKey ?? 'desc_bounty'), // description
    stringId('mission/mission_npc_destroy', 3, opts.titleKey ?? 'title_bounty'), // title
    i32(opts.status ?? 1), // status
    u32(opcode(opts.missionType ?? 'destroy')), // missionType CRC
    text(opts.targetName ?? 'Tusken Raider'), // targetName
    waypointBytes({
      x: opts.endX ?? 120,
      y: 0,
      z: opts.endZ ?? -240,
      sceneName: opts.planet ?? 'tatooine',
      name: opts.waypointName ?? 'Lair',
      networkId: opts.waypointId ?? 9001,
      color: 2,
      active: true,
    }),
  ];
  const payload = Buffer.concat([u16(fields.length), ...fields]);
  return buildObjectEnvelope('BaselinesMessage', target, OBJECT_TAGS.MISO, BASELINE_PACKAGE_IDS.SHARED, payload);
}

function buildMisoDeltaReward(target, newReward) {
  // MISO_SHARED index 8 is reward (0..3 ClientObject, 4 count, 5 difficulty, 6 endLocation, 7 missionCreator, 8 reward).
  const payload = Buffer.concat([u16(1), u16(8), i32(newReward)]);
  return buildObjectEnvelope('DeltasMessage', target, OBJECT_TAGS.MISO, BASELINE_PACKAGE_IDS.SHARED, payload);
}

function buildWaypBaseline(target, opts = {}) {
  const fields = [
    f32(1.0), // complexity
    stringId('waypoint', 0, 'wp'), // nameStringId
    wide(opts.objectName ?? 'Camp'), // objectName
    i32(1), // volume
    i32(0), // count
    Buffer.concat([f32(opts.x ?? 350), f32(opts.y ?? 12), f32(opts.z ?? -750)]), // location
    u8(opts.active === false ? 0 : 1), // waypointActive
    id64(opts.cell ?? 0), // cell
    text(opts.planet ?? 'naboo'), // planetName
    wide(opts.regionName ?? 'Theed Outskirts'), // regionName
    u8(opts.visible === false ? 0 : 1), // waypointVisible
    text(opts.color ?? 'green'), // waypointColor
  ];
  const payload = Buffer.concat([u16(fields.length), ...fields]);
  return buildObjectEnvelope('BaselinesMessage', target, OBJECT_TAGS.WAYP, BASELINE_PACKAGE_IDS.SHARED, payload);
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Snapshot objects/arrays must be deeply frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeMockDocument() {
  const forbid = (prop) => () => {
    throw new Error(`Forbidden DOM sink accessed: ${prop}`);
  };
  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const c of next) this.appendChild(c);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, target: this });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      totalListeners() {
        let count = 0;
        for (const set of listeners.values()) count += set.size;
        for (const c of this.children) count += c.totalListeners();
        return count;
      },
      findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const c of this.children) c.findAll(predicate, out);
        return out;
      },
    };
    Object.defineProperty(node, 'innerHTML', { get: forbid('innerHTML'), set: forbid('innerHTML') });
    Object.defineProperty(node, 'outerHTML', { get: forbid('outerHTML'), set: forbid('outerHTML') });
    Object.defineProperty(node, 'insertAdjacentHTML', { get: forbid('insertAdjacentHTML') });
    return node;
  }
  return {
    createElement(tag) {
      return makeNode(tag);
    },
  };
}

test('quest lifecycle: activation, counter/timer/location tasks, pinning, completion, abandon', () => {
  let now = 1000;
  const runtime = createQuestTrackerRuntime({ clock: () => now });
  const events = [];
  const unsub = runtime.subscribe((s) => events.push(s));

  runtime.applyPacket(objCtrl(CONTROLLER_WAVE7_CODES.CM_requestActivateQuest, 100, encodeRequestActivateQuest({ value: 42 })));
  runtime.applyPacket(objCtrl(CONTROLLER_WAVE4_CODES.CM_setCurrentQuest, 100, encodeSetCurrentQuest({ value: 42 })));
  runtime.applyPacket(objCtrl(CONTROLLER_WAVE7_CODES.CM_forceActivateQuest, 100, encodeForceActivateQuest({ value: 99 })));

  // Counter task (wave2 wins for 1089)
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_questTaskCounterData,
    100,
    encodeQuestTaskCounter({
      questName: 'quest_42',
      taskId: 1,
      sourceName: 'Womp Rats',
      counter: 3,
      counterMax: 5,
    }),
  ));

  // Timer task (wave1 unwrapped for 1092)
  runtime.applyPacket(objCtrl(
    CM_CODES.CM_questTaskTimerData,
    100,
    encodeQuestTaskTimerData({
      questName: 'quest_42',
      taskId: 2,
      sourceName: 'Return Beacon',
      timerLength: 15, // expires at 1000 + 15000 = 16000
    }),
  ));

  // Location task (wave1 unwrapped for 1213)
  runtime.applyPacket(objCtrl(
    CM_CODES.CM_questTaskLocationData,
    100,
    encodeQuestTaskLocationData({
      questName: 'quest_42',
      taskId: 3,
      location: {
        coordinates: { x: 100, y: 5, z: -250 },
        cell: 0,
        sceneIdCrc: opcode('tatooine'),
      },
    }),
  ));

  assert.equal(runtime.toggleTracked('quest_42'), true);
  runtime.applyMessage({
    type: 'QuestUpsert',
    key: 'quest_42',
    title: 'Clear the Canyon',
    level: 12,
    planet: 'tatooine',
    rewards: { credits: 2500, xp: 800, items: ['Bacta Pack'] },
  });

  // Advance clock into flashing threshold (<= 10_000 ms remaining)
  now = 8000;
  let snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.selectedQuestId, 'quest_42');
  assert.equal(snap.activeQuests.length, 2);
  const q42 = snap.activeQuests.find((q) => q.id === 'quest_42');
  assert.equal(q42.title, 'Clear the Canyon');
  assert.equal(q42.pinned, true);
  assert.equal(q42.selected, true);
  assert.equal(q42.rewards.credits, 2500);
  assert.equal(q42.rewards.xp, 800);
  assert.equal(q42.tasks.find((t) => t.key === 'task_1').currentCount, 3);
  assert.equal(q42.tasks.find((t) => t.key === 'task_1').targetCount, 5);
  assert.equal(q42.tasks.find((t) => t.key === 'task_2').flashing, true);
  assert.equal(q42.tasks.find((t) => t.key === 'task_2').expired, false);
  assert.equal(q42.tasks.find((t) => t.key === 'task_3').location.planet, 'tatooine');
  assert.equal(snap.waypoints.length, 1);
  assert.equal(snap.pinnedObjectives.length, 1);
  assert.equal(snap.helper.questKey, 'quest_42');
  assert.equal(snap.rewards.activeQuestCredits, 2500);
  assert.equal(snap.rewards.totalPendingCredits, 2500);

  // Advance past expiry
  now = 20000;
  snap = runtime.getSnapshot();
  assert.equal(snap.activeQuests.find((q) => q.id === 'quest_42').tasks.find((t) => t.key === 'task_2').expired, true);

  // Complete quest_42 -> moves to completed, auto-unpins, updates earned rewards
  runtime.applyPacket(objCtrl(CONTROLLER_WAVE7_CODES.CM_requestCompleteQuest, 100, encodeRequestCompleteQuest({ value: 42 })));
  snap = runtime.getSnapshot();
  assert.equal(snap.activeQuests.length, 1);
  assert.equal(snap.completedQuests.length, 1);
  assert.equal(snap.completedQuests[0].id, 'quest_42');
  assert.equal(snap.pinnedIds.length, 0);
  assert.equal(snap.rewards.totalEarnedCredits, 2500);
  assert.equal(snap.rewards.completedQuestXp, 800);
  assert.equal(snap.helper, null);

  // Abandon quest_99
  runtime.applyPacket(objCtrl(CONTROLLER_WAVE7_CODES.CM_abandonPlayerQuest, 100, encodeAbandonPlayerQuest({ id: 99 })));
  assert.equal(runtime.getSnapshot().activeQuests.length, 1); // quest_99 is string key 'quest_99', not '99'
  runtime.applyMessage({ type: 'QuestRemove', key: 'quest_99' });
  assert.equal(runtime.getSnapshot().activeQuests.length, 0);

  assert.ok(events.length >= 6);
  unsub();
});

test('mission browser, filtering, active mission MISO/WAYP tracking, and outbound CM packet builders', () => {
  const runtime = createQuestTrackerRuntime({ clock: () => 5000 });

  // PopulateMissionBrowserMessage
  runtime.applyPacket(writeWireMessage('PopulateMissionBrowserMessage', 2, [u32(1), id64(5001)]));

  // CM_missionListResponse (246)
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_missionListResponse,
    777,
    encodeMissionListResponse({
      sequenceId: 7,
      bountyTerminal: false,
      entries: [
        {
          bond: 0,
          creatorName: 'Jabba Agent',
          targetName: 'Valarian Thug',
          description: { table: 'mission', index: 1, name: 'Eliminate thugs' },
          difficulty: 20,
          endLocationPlanetName: 'tatooine',
          endLocationRegionName: 'Mos Eisley',
          missionData: 1001,
          missionType: 'destroy',
          reward: 8000,
          startLocationPlanetName: 'tatooine',
          startLocationRegionName: 'Bestine',
          title: { table: 'mission', index: 2, name: 'Valarian Hideout' },
        },
        {
          bond: 500,
          creatorName: 'Naboo Courier',
          targetName: 'Parcel',
          description: { table: 'mission', index: 3, name: 'Deliver crates' },
          difficulty: 5,
          endLocationPlanetName: 'naboo',
          endLocationRegionName: 'Theed',
          missionData: 1002,
          missionType: 'deliver',
          reward: 3500,
          startLocationPlanetName: 'naboo',
          startLocationRegionName: 'Moenia',
          title: { table: 'mission', index: 4, name: 'Royal Delivery' },
        },
      ],
    }),
  ));

  const makeToken = (objectName, planetName = 'tatooine', x = 0, y = 0, z = 0) => ({
    objectName,
    objectStringId: { table: 'mission', index: 0, name: '' },
    targetTemplateName: 'object/creature/npc/base/base_npc.iff',
    location: { x, y, z },
    planetName,
  });

  // CM_missionDetailsResponse (248) enriches 1001
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_missionDetailsResponse,
    777,
    encodeMissionDetailsResponse({
      sequenceId: 8,
      missionType: 'bounty',
      idMissionData: 1001,
      tokenOwner: makeToken('Guild Broker', 'tatooine', 10, 0, 20),
      tokenTarget: makeToken('Fugitive', 'tatooine', 500, 0, -600),
      tokenStart: makeToken('Bestine', 'tatooine', -1290, 0, -3590),
      tokenEnd: makeToken('Dune Sea', 'tatooine', 500, 0, -600),
      targetCount: 1,
      reward: 12000,
      bond: 100,
      timeExpiration: 3600,
      timeLimit: 1800,
      profession: 'bounty_hunter',
      rankMinimum: 1,
      successRateMinimum: 0,
      friendsList: false,
      tokenPlayerAssociation: makeToken('', 'tatooine', 0, 0, 0),
      factionName: 'neutral',
      factionDeclared: false,
    }),
  ));

  // CM_missionCreateResponse (256)
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE4_CODES.CM_missionCreateResponse,
    777,
    encodeMissionCreateResponse({ missionObjectId: 1003, success: true, sequenceId: 9 }),
  ));

  let snap = runtime.getSnapshot();
  assert.equal(snap.missionBrowser.total, 4); // 5001, 1001, 1002, 1003
  assert.equal(snap.missionBrowser.listings.find((m) => m.id === '1001').payment, 12000);
  assert.equal(snap.missionBrowser.listings.find((m) => m.id === '1001').type, 'bounty');

  // Filters: type, payout, planet, search
  runtime.setFilter({ type: 'bounty' });
  assert.deepEqual(runtime.getSnapshot().missionBrowser.listings.map((m) => m.id), ['1001']);

  runtime.setFilter({ reset: true });
  runtime.setFilter({ planet: 'naboo', minPayout: 3000, search: 'royal' });
  assert.deepEqual(runtime.getSnapshot().missionBrowser.listings.map((m) => m.id), ['1002']);

  runtime.setFilter({ reset: true });
  runtime.setFilter({ minReward: 10000 });
  assert.deepEqual(runtime.getSnapshot().missionBrowser.listings.map((m) => m.id), ['1001']);
  runtime.setFilter({ reset: true });

  // Outbound packet builders round-trip cleanly through real parsers
  const acceptPkt = runtime.buildAcceptMission('1001', { terminalId: '777', sequenceId: 12 });
  const acceptEnv = parseObjControllerMessage(acceptPkt);
  assert.equal(acceptEnv.code, CONTROLLER_WAVE3_CODES.CM_missionAcceptRequest);
  const acceptParsed = parseMissionAcceptRequest(acceptEnv.rawPayload);
  assert.equal(String(acceptParsed.missionObjectId), '1001');
  assert.equal(String(acceptParsed.terminalId), '777');
  assert.equal(acceptParsed.sequenceId, 12);

  // Accept response moves 1001 from browser to activeMissions
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_missionAcceptResponse,
    777,
    encodeMissionAcceptResponse({ missionObjectId: 1001, success: true, sequenceId: 12 }),
  ));
  assert.equal(runtime.getSnapshot().activeMissions.length, 1);
  assert.equal(runtime.getSnapshot().missionBrowser.listings.some((m) => m.id === '1001'), false);

  // MISO baseline + delta reward update + WAYP baseline
  runtime.applyPacket(buildMisoBaseline(2001, { reward: 15000, planet: 'tatooine', missionType: 'destroy', waypointId: 9101 }));
  runtime.applyPacket(buildMisoDeltaReward(2001, 18500));
  runtime.applyPacket(buildWaypBaseline(9201, { planet: 'naboo', regionName: 'Lakeside' }));

  snap = runtime.getSnapshot();
  assert.equal(snap.activeMissions.length, 2);
  assert.equal(snap.activeMissions.find((m) => m.id === '2001').payment, 18500);
  assert.equal(snap.activeMissions.find((m) => m.id === '2001').type, 'destroy');
  assert.equal(snap.activeMissions.find((m) => m.id === '2001').planet, 'tatooine');
  assert.equal(snap.rewards.activeMissionCredits, 12000 + 18500);
  assert.equal(snap.waypoints.length, 2);
  assert.equal(snap.waypoints.find((w) => w.id === '9201').name, 'Lakeside');

  // Abort & Waypoint builders
  const abortPkt = runtime.buildAbortMission('2001');
  const abortEnv = parseObjControllerMessage(abortPkt);
  assert.equal(abortEnv.code, CONTROLLER_WAVE3_CODES.CM_missionAbort);
  assert.equal(String(parseMissionAbort(abortEnv.rawPayload).id), '2001');

  const wpPkt = runtime.buildCreateWaypoint('2001');
  const wpEnv = parseObjControllerMessage(wpPkt);
  assert.equal(wpEnv.code, CONTROLLER_WAVE5_CODES.CM_getWaypointForObject);
  assert.equal(String(parseGetWaypointForObject(wpEnv.rawPayload).id), '2001');

  // Pin active mission and verify remove clears it
  assert.equal(runtime.toggleTracked('2001'), true);
  assert.equal(runtime.getSnapshot().pinnedObjectives.length, 1);
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE4_CODES.CM_missionRemoveResponse,
    777,
    encodeMissionRemoveResponse({ missionObjectId: 2001, success: true, sequenceId: 13 }),
  ));
  assert.equal(runtime.getSnapshot().activeMissions.length, 1);
  assert.equal(runtime.getSnapshot().pinnedIds.length, 0);
});

test('security guards, non-finite rejection, bounded caps, immutability, unknown packets, and reset', () => {
  const runtime = createQuestTrackerRuntime({
    clock: () => 1000,
    maxActiveQuests: 2,
    maxMissions: 2,
    maxPinned: 2,
  });

  // Forbidden keys & invalid IDs
  assert.equal(runtime.selectQuest(null), true);
  for (const bad of ['__proto__', 'constructor', 'prototype', '', '   ', '../etc', undefined, {}, NaN, Infinity, -Infinity]) {
    assert.equal(runtime.selectQuest(bad), false);
    assert.equal(runtime.toggleTracked(bad), false);
    assert.throws(() => runtime.buildAcceptMission(bad), LoginError);
    assert.throws(() => runtime.buildAbortMission(bad), LoginError);
    assert.throws(() => runtime.buildCreateWaypoint(bad), LoginError);
  }
  assert.equal(runtime.toggleTracked(null), false);
  assert.throws(() => runtime.buildAcceptMission(null), LoginError);
  assert.throws(() => runtime.buildAbortMission(null), LoginError);
  assert.throws(() => runtime.buildCreateWaypoint(null), LoginError);
  assert.equal(runtime.applyMessage({ type: 'QuestUpsert', key: '__proto__', title: 'bad' }), false);
  assert.equal(runtime.applyMessage({ type: 'QuestUpsert', key: 'constructor', title: 'bad' }), false);
  assert.equal(runtime.applyMessage({ type: 'QuestUpsert', key: 'prototype', title: 'bad' }), false);
  assert.equal(({}).polluted, undefined);

  // Non-finite numbers sanitize cleanly
  runtime.applyMessage({
    type: 'QuestUpsert',
    key: 'q_num',
    title: 'Numeric Guard',
    level: NaN,
    rewards: { credits: Infinity, xp: -Infinity },
    tasks: [{ key: 't1', currentCount: Infinity, targetCount: NaN }],
  });
  const qNum = runtime.getSnapshot().activeQuests[0];
  assert.equal(qNum.level, 1);
  assert.equal(qNum.rewards.credits, 0);
  assert.equal(qNum.rewards.xp, 0);
  assert.equal(qNum.tasks[0].currentCount, 0);
  assert.equal(qNum.tasks[0].targetCount, 1);

  // Bounded caps eviction
  runtime.applyMessage({ type: 'QuestUpsert', key: 'q_2', title: 'Two' });
  runtime.applyMessage({ type: 'QuestUpsert', key: 'q_3', title: 'Three' });
  assert.equal(runtime.getSnapshot().activeQuests.length, 2);

  runtime.applyMessage({ type: 'MissionUpsert', key: 'm1', title: 'M1', payment: 100 });
  runtime.applyMessage({ type: 'MissionUpsert', key: 'm2', title: 'M2', payment: 200 });
  runtime.applyMessage({ type: 'MissionUpsert', key: 'm3', title: 'M3', payment: 300 });
  assert.equal(runtime.getSnapshot().missionBrowser.total, 2);

  // Unknown and malformed packets
  assert.equal(runtime.applyPacket(writeWireMessage('UnknownFakeMessage_R7', 1, [])), undefined);
  assert.equal(runtime.getSnapshot().stats.unknownPackets, 1);
  assert.throws(() => runtime.applyPacket(new Uint8Array([1, 2])), LoginError);

  // Deep immutability
  const snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.throws(() => {
    snap.activeQuests.push({});
  }, TypeError);

  // Reset clears everything
  runtime.reset();
  const cleared = runtime.getSnapshot();
  assert.equal(cleared.activeQuests.length, 0);
  assert.equal(cleared.completedQuests.length, 0);
  assert.equal(cleared.missionBrowser.total, 0);
  assert.equal(cleared.activeMissions.length, 0);
  assert.equal(cleared.waypoints.length, 0);
  assert.equal(cleared.pinnedIds.length, 0);
  assert.equal(cleared.stats.packetsApplied, 0);
});

test('mountQuestTrackerPanel renders all 4 tabs, handles actions, blocks XSS, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const runtime = createQuestTrackerRuntime({ clock: () => 2000 });
  const sent = [];
  const accepted = [];
  const aborted = [];
  const waypoints = [];

  const xssTitle = '<img src=x onerror=alert(1)> Evil Quest';
  const xssMission = '<script>alert("xss")</script> Bounty';

  runtime.applyMessage({
    type: 'QuestUpsert',
    key: 'q_xss',
    title: xssTitle,
    level: 10,
    planet: 'tatooine',
    rewards: { credits: 500, xp: 200 },
    tasks: [{ key: 't1', title: 'Scan', currentCount: 1, targetCount: 3 }],
  });
  runtime.applyMessage({
    type: 'QuestUpsert',
    key: 'q_done',
    title: 'Finished Quest',
    completed: true,
    rewards: { credits: 1000, xp: 400 },
  });
  runtime.applyMessage({
    type: 'MissionUpsert',
    key: '3001',
    networkId: '3001',
    missionType: 'bounty',
    title: xssMission,
    creator: 'Fixer',
    planet: 'naboo',
    payment: 9000,
    difficulty: 30,
    terminalId: '888',
  });
  runtime.applyMessage({
    type: 'MissionUpsert',
    key: '3002',
    networkId: '3002',
    missionType: 'deliver',
    title: 'Active Cargo',
    planet: 'corellia',
    payment: 4000,
    active: true,
  });

  const panel = mountQuestTrackerPanel(container, runtime, {
    document: doc,
    onSendPacket: (pkt) => sent.push(pkt),
    onAcceptMission: (id) => accepted.push(id),
    onAbortMission: (id) => aborted.push(id),
    onCreateWaypoint: (id) => waypoints.push(id),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'quest-tracker');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'quest-tracker');
  assert.equal(container.children.length, 1);

  // Check all 4 tab labels exist
  const tabBtns = panel.el.findAll((n) => n.dataset?.role === 'tab');
  assert.deepEqual(
    tabBtns.map((b) => b.textContent),
    ['Active Quests', 'Completed', 'Mission Browser', 'Pinned Helper'],
  );

  // XSS title rendered safely via textContent
  const questBtn = panel.el.findAll((n) => n.dataset?.role === 'select-quest' && n.dataset?.questId === 'q_xss')[0];
  assert.ok(questBtn.textContent.includes(xssTitle));

  // Select, pin, waypoint on active quest
  questBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().selectedQuestId, 'q_xss');
  const pinQuestBtn = panel.el.findAll((n) => n.dataset?.role === 'pin' && n.dataset?.itemId === 'q_xss')[0];
  pinQuestBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().pinnedIds.includes('q_xss'), true);

  // Abort active mission
  const abortBtn = panel.el.findAll((n) => n.dataset?.role === 'abort' && n.dataset?.itemId === '3002')[0];
  abortBtn.dispatchEvent('click');
  assert.deepEqual(aborted, ['3002']);

  // Switch to Completed tab
  tabBtns.find((b) => b.dataset.tabId === 'completed').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset?.questId === 'q_done').length > 0, true);

  // Switch to Mission Browser tab, test filter + accept + waypoint
  tabBtns.find((b) => b.dataset.tabId === 'browser').dispatchEvent('click');
  const missionRow = panel.el.findAll((n) => n.dataset?.role === 'mission-row')[0];
  assert.ok(missionRow.findAll((n) => n.textContent.includes(xssMission)).length > 0);

  const search = panel.el.findAll((n) => n.dataset?.role === 'filter-search')[0];
  search.value = 'bounty';
  search.dispatchEvent('input');
  assert.equal(runtime.getSnapshot().missionBrowser.filter.query, 'bounty');

  const acceptBtn = panel.el.findAll((n) => n.dataset?.role === 'accept' && n.dataset?.itemId === '3001')[0];
  acceptBtn.dispatchEvent('click');
  assert.deepEqual(accepted, ['3001']);

  const wpBtn = panel.el.findAll((n) => n.dataset?.role === 'waypoint' && n.dataset?.itemId === '3001')[0];
  wpBtn.dispatchEvent('click');
  assert.deepEqual(waypoints, ['3001']);
  assert.equal(sent.length, 3); // abort + accept + waypoint

  // Switch to Pinned Helper tab
  tabBtns.find((b) => b.dataset.tabId === 'pinned').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset?.role === 'pinned-row' && n.dataset?.itemId === 'q_xss').length, 1);

  // Idempotent destroy removes all listeners and detaches from container
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  // Updating after destroy is a no-op
  panel.update(runtime.getSnapshot());
});

test('static hygiene check: zero unsafe sinks, zero host paths, zero node imports', () => {
  const uiPath = fileURLToPath(new URL('../public/parity-quest-tracker.js', import.meta.url));
  const rtPath = fileURLToPath(new URL('../lib/parity/live-quest-tracker.js', import.meta.url));
  const uiSrc = readFileSync(uiPath, 'utf8');
  const rtSrc = readFileSync(rtPath, 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public/parity-quest-tracker.js contains unsafe sink');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const nodeImportRe = /\bfrom\s+['"]node:/;
  for (const [label, src] of [['public/parity-quest-tracker.js', uiSrc], ['lib/parity/live-quest-tracker.js', rtSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(nodeImportRe.test(src), false, `${label} imports node:* built-in`);
  }
});

// Browser-pure regression tests (zero node:* imports) for W5 Cluster B (RT-57) fixes:
//   1. lib/parity/live-city-shuttleport-schedule.js
//   2. lib/parity/live-droid-pet.js
//   3. lib/parity/live-interior-cells-portal.js
//   4. lib/parity/live-faction-gcw-bases.js
//   5. lib/parity/live-treasure-map-digging.js
//   6. lib/parity/live-roadmap-rewards-track.js
//   7. lib/parity/live-quest-tracker.js
//   8. lib/parity/live-waypoints-pathing.js
//   9. lib/parity/live-space-group-launch.js
//  10. lib/parity/live-static-loot-scripts.js

import { createCityShuttleportScheduleRuntime } from '../lib/parity/live-city-shuttleport-schedule.js';
import { createDroidPetRuntime } from '../lib/parity/live-droid-pet.js';
import {
  createInteriorCellsPortalRuntime,
  INTERIOR_CM_CODES,
} from '../lib/parity/live-interior-cells-portal.js';
import { createFactionGcwBasesRuntime } from '../lib/parity/live-faction-gcw-bases.js';
import { createTreasureMapDiggingRuntime } from '../lib/parity/live-treasure-map-digging.js';
import { createRoadmapRewardsTrackRuntime } from '../lib/parity/live-roadmap-rewards-track.js';
import { createQuestTrackerRuntime } from '../lib/parity/live-quest-tracker.js';
import { createWaypointsPathingRuntime } from '../lib/parity/live-waypoints-pathing.js';
import {
  createSpaceGroupLaunchRuntime,
  SPACE_GROUP_LAUNCH_CM_CODES,
} from '../lib/parity/live-space-group-launch.js';
import {
  createStaticLootScriptsRuntime,
  STATIC_LOOT_SCRIPTS_CODES,
} from '../lib/parity/live-static-loot-scripts.js';
import { encodeObjControllerMessage, CM_FLAGS } from '../lib/parity/controller-messages.js';

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertEqual(actual, expected, msg = '') {
  if (!Object.is(actual, expected)) {
    throw new Error(`${msg ? `${msg}: ` : ''}expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertThrows(fn, expectedType, msg = '') {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    if (expectedType && !(err instanceof expectedType)) {
      throw new Error(`${msg ? `${msg}: ` : ''}expected ${expectedType.name}, got ${err?.name ?? err}`);
    }
  }
  if (!threw) {
    throw new Error(`${msg ? `${msg}: ` : ''}expected function to throw`);
  }
}

function buildInteriorPacket(code, payloadBytes) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target: '1001',
    value: 0,
    payloadBytes,
  });
}

function encodePushCreaturePayload(attackerId, defenderId, distance) {
  const bytes = new Uint8Array(8 + 8 + 12 + 12 + 4);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(0, attackerId, true);
  view.setBigInt64(8, defenderId, true);
  view.setFloat32(40, distance, true);
  return bytes;
}

// 1. live-city-shuttleport-schedule
{
  // (a) bestByNode keyed by nodeId:hops preserves shorter-hop route within maxHops
  const rt = createCityShuttleportScheduleRuntime({ includeDefaults: false, maxHops: 2 });
  assert(rt.registerPort({ id: 'a', name: 'A', planet: 'p1', type: 'starport' }).ok, 'register a');
  assert(rt.registerPort({ id: 'b', name: 'B', planet: 'p2', type: 'starport', connections: [{ toPortId: 'a', baseFare: 10, mode: 'starport' }] }).ok, 'register b');
  assert(rt.registerPort({ id: 'c', name: 'C', planet: 'p3', type: 'starport', connections: [{ toPortId: 'a', baseFare: 1, mode: 'starport' }, { toPortId: 'b', baseFare: 1, mode: 'starport' }] }).ok, 'register c');
  assert(rt.registerPort({ id: 'd', name: 'D', planet: 'p4', type: 'starport', connections: [{ toPortId: 'b', baseFare: 1, mode: 'starport' }] }).ok, 'register d');

  const route = rt.planRoute({ fromPortId: 'a', toPortId: 'd', mode: 'cheapest' });
  assertEqual(route.ok, true, 'shuttleport maxHops route should be found');
  assertEqual(route.hops, 2, 'shuttleport route hops');
  assertEqual(route.totalCost, 11, 'shuttleport route totalCost');
}

{
  // (b) purchaseTicket expires stale tickets before enforcing maxTickets
  let now = 1_000;
  const rt = createCityShuttleportScheduleRuntime({
    includeDefaults: false,
    maxTickets: 1,
    ticketTtlMs: 5_000,
    clock: () => now,
  });
  rt.registerPort({ id: 'a', name: 'A', planet: 'p1', type: 'starport' });
  rt.registerPort({ id: 'b', name: 'B', planet: 'p2', type: 'starport', connections: [{ toPortId: 'a', baseFare: 10, mode: 'starport' }] });

  const t1 = rt.purchaseTicket({ fromPortId: 'a', toPortId: 'b' });
  assertEqual(t1.ok, true, 'first ticket ok');

  // Advance clock past TTL without explicit tick()
  now = 10_000;
  const t2 = rt.purchaseTicket({ fromPortId: 'a', toPortId: 'b' });
  assertEqual(t2.ok, true, 'second ticket ok after expiring stale ticket');
  const snap = rt.getSnapshot();
  assertEqual(snap.counts.validTickets, 1, 'new ticket stored after evicting expired ticket');
  assert(snap.history.some((h) => h.type === 'ticket_expired' && h.ticketId === t1.ticket.id), 'old ticket expired before eviction');

  // (c) customTtl / expiresAtMs bounded so never Infinity
  const rtNearMax = createCityShuttleportScheduleRuntime({
    includeDefaults: false,
    initialNowMs: Number.MAX_SAFE_INTEGER - 10,
    ticketTtlMs: 1_000,
  });
  rtNearMax.registerPort({ id: 'a', name: 'A', planet: 'p1', type: 'starport' });
  rtNearMax.registerPort({ id: 'b', name: 'B', planet: 'p2', type: 'starport', connections: [{ toPortId: 'a', baseFare: 10, mode: 'starport' }] });
  const hugeTtl = rtNearMax.purchaseTicket({ fromPortId: 'a', toPortId: 'b', ticketTtlMs: Number.MAX_VALUE });
  assertEqual(hugeTtl.ok, false, 'huge ticketTtlMs rejected');
  assertEqual(hugeTtl.code, 'invalid_ttl', 'huge ticketTtlMs error code');
  const t3 = rtNearMax.purchaseTicket({ fromPortId: 'a', toPortId: 'b' });
  assertEqual(t3.ok, true, 'near-max timestamp ticket ok');
  assert(Number.isFinite(t3.ticket.expiresAtMs), 'expiresAtMs must be finite');
  assertEqual(t3.ticket.expiresAtMs, Number.MAX_SAFE_INTEGER, 'expiresAtMs clamped at MAX_SAFE_INTEGER');
}

// 2. live-droid-pet
{
  let now = 1_000;
  const rt = createDroidPetRuntime({ clock: () => now, maxSubscribers: 2 });
  rt.applyMessage({ type: 'companion', id: 'droid-alpha', name: 'R2', kind: 'droid' });
  rt.applyMessage({ type: 'companion', id: '501', name: 'R3', kind: 'droid' });

  const badRes = rt.issueCommand('droid-alpha', 'follow');
  assertEqual(badRes.ok, false, 'non-numeric companion id fails');
  assertEqual(badRes.code, 'invalid_network_id', 'returns invalid_network_id');
  const badComp = rt.getSnapshot().companions.find((c) => c.id === 'droid-alpha');
  const followSlot = badComp.trainedCommands.find((c) => c.slot === 'follow');
  assertEqual(followSlot.ready, true, 'cooldown must not start when packet encoding fails');

  // Subscriber isolation and maxSubscribers cap
  let goodCalls = 0;
  let overflowCalls = 0;
  rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { goodCalls += 1; });
  rt.subscribe(() => { overflowCalls += 1; });

  const okRes = rt.issueCommand('501', 'follow');
  assertEqual(okRes.ok, true, 'valid numeric companion command succeeds');
  assert(goodCalls > 0, 'good subscriber still notified despite throwing subscriber');
  assertEqual(overflowCalls, 0, 'subscriber past maxSubscribers cap ignored');
  unsubGood();
}

// 3. live-interior-cells-portal
{
  const rt = createInteriorCellsPortalRuntime({ maxSubscribers: 2 });
  rt.registerBuilding({
    id: 'bldg_1',
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    cells: [{ id: 'cell_1', bounds: { minX: -10, maxX: 10, minY: -5, maxY: 5, minZ: -10, maxZ: 10 } }],
  });

  // Transfer into cell_1 so activeBuildingId is 'bldg_1'
  const enterRes = rt.applyMessage({
    type: 'ObjControllerMessage',
    code: INTERIOR_CM_CODES.CM_transferObjectToCell,
    payload: {
      cellId: 'cell_1',
      position: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
    },
  });
  assertEqual(enterRes.ok, true, 'enter cell_1 ok');
  assertEqual(rt.getSnapshot().buildingId, 'bldg_1', 'activeBuildingId set');

  // Sit in unregistered cell clears activeBuildingId
  const sitRes = rt.applyMessage({
    type: 'ObjControllerMessage',
    code: INTERIOR_CM_CODES.CM_sitOnObject,
    payload: {
      chairCellId: 'cell_unregistered',
      chairPosition: { x: 1, y: 0, z: 2 },
    },
  });
  assertEqual(sitRes.ok, true, 'sit in unregistered cell ok');
  assertEqual(rt.getSnapshot().cellId, 'cell_unregistered', 'cellId updated');
  assertEqual(rt.getSnapshot().buildingId, null, 'activeBuildingId cleared for unregistered cell');

  // packetsApplied increments only when applyMessage() succeeds
  const badPush = encodePushCreaturePayload(3003n, 1001n, NaN);
  const beforeApplied = rt.getSnapshot().stats.packetsApplied;
  const pktRes = rt.applyPacket(buildInteriorPacket(INTERIOR_CM_CODES.CM_pushCreature, badPush));
  assertEqual(pktRes.ok, false, 'invalid push packet rejected');
  assertEqual(rt.getSnapshot().stats.packetsApplied, beforeApplied, 'packetsApplied unchanged on failed applyMessage');

  // Subscriber isolation and maxSubscribers cap
  let goodCalls = 0;
  let overflowCalls = 0;
  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe(() => { goodCalls += 1; });
  rt.subscribe(() => { overflowCalls += 1; });
  rt.applyMessage({ type: 'ObjControllerMessage', code: INTERIOR_CM_CODES.CM_jump, payload: {} });
  assert(goodCalls > 0, 'interior good subscriber notified despite throwing subscriber');
  assertEqual(overflowCalls, 0, 'interior subscriber past cap ignored');
}

// 4. live-faction-gcw-bases
{
  const rt = createFactionGcwBasesRuntime({ nowMs: 1_000 });
  const before = rt.getSnapshot().standing;

  const r1 = rt.recordFactionPoints({ imperial: 500, rebel: NaN });
  assertEqual(r1.ok, false, 'mixed non-finite delta rejected');
  assertEqual(r1.code, 'non_finite_delta', 'non_finite_delta code');
  assertEqual(rt.getSnapshot().standing.imperial, before.imperial, 'imperial unchanged on rejected rebel delta');

  const r2 = rt.recordFactionPoints({ imperial: 500, npc: { name: '__proto__', value: 50 } });
  assertEqual(r2.ok, false, 'mixed invalid npc delta rejected');
  assertEqual(r2.code, 'invalid_npc_delta', 'invalid_npc_delta code');
  assertEqual(rt.getSnapshot().standing.imperial, before.imperial, 'imperial unchanged on rejected npc delta');

  // Vulnerability window overflow guard
  rt.upsertBase({
    id: 'hq_extreme',
    name: 'Extreme Base',
    planet: 'tatooine',
    faction: 'imperial',
    coordinates: { x: 0, y: 0, z: 0 },
    vulnerability: {
      windowStartMs: -1e308,
      durationMs: 60_000,
      cycleMs: 120_000,
      cooldownMs: 30_000,
    },
  });
  const timer = rt.getSnapshot(1e308).vulnerabilityTimers.find((t) => t.baseId === 'hq_extreme');
  assertEqual(timer.state, 'unscheduled', 'overflowing offset/currentStart yields unscheduled');
  assertEqual(timer.windowStartMs, null, 'overflowing windowStartMs is null');
}

// 5. live-treasure-map-digging
{
  const rt = createTreasureMapDiggingRuntime({ maxSubscribers: 2, nowMs: 100 });
  const add1 = rt.addMap({
    id: 'm1',
    planetName: 'tatooine',
    coords: { x: 0, y: 0, z: 0 },
    encrypted: false,
    credits: 1e30,
    guardians: [],
  });
  assertEqual(add1.ok, true, 'addMap with huge credits ok');
  assertEqual(add1.map.credits, Number.MAX_SAFE_INTEGER, 'customCredits capped at MAX_SAFE_INTEGER');

  const add2 = rt.addMap({
    id: 'm2',
    planetName: 'tatooine',
    coords: { x: 0, y: 0, z: 0 },
    encrypted: false,
    credits: 1e30,
    guardians: [],
  });
  assertEqual(add2.ok, true, 'add second max-credit map ok');

  // Loot both and ensure totalCreditsEarned stays safe integer
  for (const id of ['m1', 'm2']) {
    rt.selectMap(id);
    rt.updatePlayerPosition({ x: 0, y: 0, z: 0, planetName: 'tatooine' });
    rt.digChest(id);
    for (let step = 0; step < 8; step += 1) {
      const map = rt.getSnapshot().maps.find((m) => m.id === id);
      if (map.state !== 'guarded') break;
      const alive = map.guardians.filter((g) => !g.defeated);
      if (alive.length === 0) break;
      for (const g of alive) rt.recordGuardianDefeated(id, g.id);
    }
    const lootRes = rt.lootChest(id);
    assertEqual(lootRes.ok, true, `lootChest ${id} ok`);
  }
  assert(Number.isSafeInteger(rt.getSnapshot().stats.totalCreditsEarned), 'totalCreditsEarned stays safe integer');
  assertEqual(rt.getSnapshot().stats.totalCreditsEarned, Number.MAX_SAFE_INTEGER, 'totalCreditsEarned clamped at MAX_SAFE_INTEGER');

  // tick() caps timestamp to MAX_SAFE_INTEGER
  const tickRes = rt.tick(1e30);
  assertEqual(tickRes.ok, true, 'tick huge timestamp ok');
  assertEqual(tickRes.nowMs, Number.MAX_SAFE_INTEGER, 'tick capped at MAX_SAFE_INTEGER');

  // Subscriber isolation + re-subscribe at cap allowed + new fn throws RangeError
  let goodCalls = 0;
  const badSub = () => { throw new Error('boom'); };
  const goodSub = () => { goodCalls += 1; };
  rt.subscribe(badSub);
  rt.subscribe(goodSub);
  rt.subscribe(goodSub); // already present: must not throw
  assertThrows(() => rt.subscribe(() => {}), RangeError, 'new subscriber at cap throws RangeError');
  rt.selectMap('m1');
  assert(goodCalls > 0, 'treasure map good subscriber notified despite throwing subscriber');
}

// 6. live-roadmap-rewards-track
{
  const rt = createRoadmapRewardsTrackRuntime({ maxResetCost: 25_000 });
  const overCap = rt.recordRespec(25_001);
  assertEqual(overCap.ok, false, 'respec above maxResetCost rejected');
  assertEqual(overCap.code, 'invalid_cost', 'invalid_cost code above maxResetCost');

  const unsafe = rt.recordRespec(1e20);
  assertEqual(unsafe.ok, false, 'unsafe int respec rejected');
  assertEqual(unsafe.code, 'invalid_cost', 'invalid_cost code for unsafe int');

  const atCap = rt.recordRespec(25_000);
  assertEqual(atCap.ok, true, 'respec at maxResetCost succeeds');
}

// 7. live-quest-tracker
{
  const rt = createQuestTrackerRuntime({ maxSubscribers: 2 });
  rt.applyMessage({
    type: 'QuestUpsert',
    key: 'q_big_1',
    title: 'Big Quest 1',
    level: 10,
    rewards: { credits: 1e20, xp: 10n ** 30n },
  });
  rt.applyMessage({
    type: 'QuestUpsert',
    key: 'q_big_2',
    title: 'Big Quest 2',
    level: 10,
    rewards: { credits: 1e20, xp: 1e20 },
  });
  const snap = rt.getSnapshot();
  const q1 = snap.activeQuests.find((q) => q.id === 'q_big_1');
  assertEqual(q1.rewards.credits, 1_000_000_000, 'quest credits capped at reward max');
  assertEqual(q1.rewards.xp, 1_000_000_000, 'quest bigint xp capped at reward max');
  assert(Number.isSafeInteger(snap.rewards.activeQuestCredits), 'activeQuestCredits sum is safe integer');
  assert(Number.isSafeInteger(snap.rewards.activeQuestXp), 'activeQuestXp sum is safe integer');
  assertEqual(snap.rewards.activeQuestCredits, 2_000_000_000, 'sum of two capped quest credits');

  // Subscriber isolation and maxSubscribers cap
  let goodCalls = 0;
  let overflowCalls = 0;
  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe(() => { goodCalls += 1; });
  rt.subscribe(() => { overflowCalls += 1; });
  rt.selectQuest('q_big_1');
  assert(goodCalls > 0, 'quest tracker good subscriber notified despite throwing subscriber');
  assertEqual(overflowCalls, 0, 'quest tracker subscriber past cap ignored');
}

// 8. live-waypoints-pathing
{
  const rt = createWaypointsPathingRuntime({ maxSubscribers: 2 });
  const overflowPath = rt.applyMessage({
    type: 'CreateClientPathMessage',
    pointList: [
      { x: 0, y: 0, z: 0 },
      { x: 1e308, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ],
  });
  assertEqual(overflowPath.applied, false, 'overflowing totalLength rejected');
  assertEqual(overflowPath.reason, 'invalidCoordinates', 'invalidCoordinates reason on totalLength overflow');

  let goodCalls = 0;
  let overflowCalls = 0;
  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe(() => { goodCalls += 1; });
  rt.subscribe(() => { overflowCalls += 1; });
  rt.applyMessage({
    type: 'CreateClientPathMessage',
    pointList: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }],
  });
  assert(goodCalls > 0, 'waypoints good subscriber notified despite throwing subscriber');
  assertEqual(overflowCalls, 0, 'waypoints subscriber past cap ignored');
}

// 9. live-space-group-launch
{
  const rt = createSpaceGroupLaunchRuntime({ maxSubscribers: 2 });
  const move1 = rt.applyMessage({
    code: SPACE_GROUP_LAUNCH_CM_CODES.CM_updateShipOnCollision,
    deltaToMove: { x: 1e308, y: 0, z: 0 },
    newVelocity: { x: 0, y: 0, z: 0 },
    clampedStrengthOfImpact: 0.5,
  });
  assertEqual(move1, true, 'first finite collision move accepted');

  const move2 = rt.applyMessage({
    code: SPACE_GROUP_LAUNCH_CM_CODES.CM_updateShipOnCollision,
    deltaToMove: { x: 1e308, y: 0, z: 0 },
    newVelocity: { x: 0, y: 0, z: 0 },
    clampedStrengthOfImpact: 0.5,
  });
  assertEqual(move2, false, 'overflowing nextPos rejected');
  assert(Number.isFinite(rt.getSnapshot().telemetry.position.x), 'ship position stays finite');

  // Snapshot iteration safety + maxSubscribers cap
  let goodCalls = 0;
  let overflowCalls = 0;
  let unsubGood = () => {};
  rt.subscribe(() => { unsubGood(); throw new Error('boom'); });
  unsubGood = rt.subscribe(() => { goodCalls += 1; });
  rt.subscribe(() => { overflowCalls += 1; });
  rt.reset();
  assert(goodCalls > 0, 'space launch snapshot iteration notified listener despite unsubscribe+throw');
  assertEqual(overflowCalls, 0, 'space launch subscriber past cap ignored');
}

// 10. live-static-loot-scripts
{
  const rt = createStaticLootScriptsRuntime({ maxObjects: 2, maxSubscribers: 1 });
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, target: '10', text: 's.one' });
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, target: '20', text: 's.two' });
  assertEqual(rt.selectObject('10').ok, true, 'select object 10');

  // Evicting selected object 10 clears stale selectedObjectId (auto-selecting newly attached 30)
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, target: '30', text: 's.three' });
  assertEqual(rt.getSnapshot().selectedObjectId, '30', 'selectedObjectId cleared from evicted 10 and replaced by 30');

  // Detaching last script of selected object 20 clears selectedObjectId
  assertEqual(rt.selectObject('20').ok, true, 'select object 20');
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript, target: '20', text: 's.two' });
  assertEqual(rt.getSnapshot().selectedObjectId, null, 'selectedObjectId cleared on last script detach');

  // Re-subscribing same fn at cap works and returns active unsubscribe
  let calls = 0;
  const listener = () => { calls += 1; };
  rt.subscribe(listener);
  const unsubSame = rt.subscribe(listener);
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, target: '40', text: 's.four' });
  assertEqual(calls, 1, 'listener notified once');
  unsubSame();
  rt.applyMessage({ code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, target: '40', text: 's.five' });
  assertEqual(calls, 1, 're-subscribe returned live unsubscribe function');
}

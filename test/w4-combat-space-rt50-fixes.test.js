import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSpacePobInteriorRuntime,
  POB_LIMITS,
} from '../lib/parity/live-space-pob-interior.js';
import { createSpaceGunnerTurretsRuntime } from '../lib/parity/live-space-gunner-turrets.js';
import {
  createGcwInvasionSiegeRuntime,
} from '../lib/parity/live-gcw-invasion-siege.js';
import { createCombatDpsMeterRuntime } from '../lib/parity/live-combat-dps-meter.js';
import {
  createHeroicInstanceLockoutsRuntime,
  HEROIC_LOCKOUT_LIMITS,
} from '../lib/parity/live-heroic-instance-lockouts.js';
import {
  createBountyHunterTrackingRuntime,
  BOUNTY_TRACKING_LIMITS,
} from '../lib/parity/live-bounty-hunter-tracking.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { BASELINE_PACKAGE_IDS as SHIP_PKG_IDS } from '../lib/parity/object-baselines-ship.js';

// =============================================================================
// 1. live-space-pob-interior.js
// =============================================================================

test('pob interior normalizes huge initialPower weights without NaN and guards routePower/tick', () => {
  const rt = createSpacePobInteriorRuntime({
    powerTotal: 100,
    shieldRechargeRate: 10,
    shieldTotalCurrent: 100,
    initialPower: {
      weapons: 1e308,
      shields: 1e308,
      engines: 1e308,
      capacitor: 0,
      booster: 0,
    },
  });

  const snap = rt.getSnapshot();
  assert.equal(Number.isFinite(snap.power.total), true);
  for (const sys of Object.keys(snap.power.systems)) {
    const val = snap.power.systems[sys];
    assert.equal(Number.isFinite(val), true, `system ${sys} must be finite`);
  }
  assert.equal(snap.power.conservationDelta, 0);

  // Huge routePower amount overflows amount * POWER_SCALE -> rejected cleanly.
  const badRoute = rt.routePower('weapons', 'shields', Number.MAX_VALUE);
  assert.equal(badRoute.ok, false);
  assert.equal(badRoute.code, 'invalid_amount');
  assert.equal(rt.getSnapshot().power.conservationDelta, 0);

  // Huge tick jump still keeps shields finite and bounded.
  const tickRes = rt.tick(1e30);
  assert.equal(tickRes.ok, true);
  const afterTick = rt.getSnapshot();
  assert.equal(Number.isFinite(afterTick.shields.front), true);
  assert.equal(Number.isFinite(afterTick.shields.back), true);
  assert.equal(Number.isFinite(afterTick.shields.total), true);
  assert.equal(afterTick.shields.total, afterTick.shields.totalMax);
});

test('pob interior restores destroyed stations back to vacant when mapped components are repaired', () => {
  const rt = createSpacePobInteriorRuntime({
    droidCommands: {
      comp_repair: {
        label: 'Field Component Repair',
        kind: 'component_repair',
        cooldownMs: 0,
        repairAmount: 200,
      },
      hull_patch: {
        label: 'Hull Patch',
        kind: 'repair',
        cooldownMs: 0,
        repairAmount: 100,
      },
    },
  });

  // Destroy upper turret (slot 15 -> weapon_0 -> upper_turret).
  const destroyUpper = rt.applyMessage({
    type: 'DestroyShipComponentMessage',
    chassisSlot: 15,
  });
  assert.equal(destroyUpper.ok, true);
  assert.equal(
    rt.getSnapshot().stations.find((s) => s.id === 'turret_upper').status,
    'destroyed',
  );

  // Repair via droid component_repair command -> upper turret station restored to vacant.
  const repairCmd = rt.runDroidCommand('comp_repair', 1_000);
  assert.equal(repairCmd.ok, true);
  assert.equal(repairCmd.effect.slotKey, 'weapon_0');
  assert.ok(repairCmd.effect.hpCurrent > 0);
  assert.equal(
    rt.getSnapshot().stations.find((s) => s.id === 'turret_upper').status,
    'vacant',
  );
  assert.equal(rt.assignCrew('turret_upper', 'gunner_1').ok, true);

  // Destroy droid interface (slot 8 -> droid_interface -> droid) via delta message.
  const destroyDroid = rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'SHIP',
    packageId: SHIP_PKG_IDS.SHARED,
    decoded: true,
    updates: [
      {
        name: 'componentHitpointsCurrent',
        value: { entries: [{ key: 8, value: 0 }] },
      },
      {
        name: 'componentFlags',
        value: { entries: [{ key: 8, value: 1 }] },
      },
    ],
  });
  assert.equal(destroyDroid.ok, true);
  assert.equal(
    rt.getSnapshot().stations.find((s) => s.id === 'droid_bay').status,
    'destroyed',
  );
  assert.equal(rt.runDroidCommand('hull_patch', 2_000).code, 'droid_offline');

  // Repair droid interface via delta message -> droid station restored to vacant & commands work again.
  const repairDroid = rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'SHIP',
    packageId: SHIP_PKG_IDS.SHARED,
    decoded: true,
    updates: [
      {
        name: 'componentHitpointsCurrent',
        value: { entries: [{ key: 8, value: 150 }] },
      },
      {
        name: 'componentFlags',
        value: { entries: [{ key: 8, value: 0 }] },
      },
    ],
  });
  assert.equal(repairDroid.ok, true);
  assert.equal(
    rt.getSnapshot().stations.find((s) => s.id === 'droid_bay').status,
    'vacant',
  );
  const compDroid = rt.getSnapshot().components.find((c) => c.slotKey === 'droid_interface');
  assert.equal(compDroid.destroyed, false);
  assert.equal(rt.runDroidCommand('hull_patch', 3_000).ok, true);

  // If the entire ship is destroyed, repairing a component must NOT restore stations.
  assert.equal(rt.applyMessage({ type: 'DestroyShipMessage', severity: 1 }).ok, true);
  rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'SHIP',
    packageId: SHIP_PKG_IDS.SHARED,
    decoded: true,
    updates: [{ name: 'componentHitpointsCurrent', value: { entries: [{ key: 8, value: 200 }] } }],
  });
  assert.equal(
    rt.getSnapshot().stations.find((s) => s.id === 'droid_bay').status,
    'destroyed',
  );
});

test('pob interior enforces maxSubscribers cap', () => {
  const rt = createSpacePobInteriorRuntime({ maxSubscribers: 2 });
  let count1 = 0;
  let count2 = 0;
  let count3 = 0;

  const u1 = rt.subscribe(() => { count1 += 1; });
  const u2 = rt.subscribe(() => { count2 += 1; });
  const u3 = rt.subscribe(() => { count3 += 1; });

  rt.routePower('weapons', 'shields', 1);
  assert.equal(count1, 1);
  assert.equal(count2, 1);
  assert.equal(count3, 0);

  // Freeing a slot lets a new subscriber attach.
  u1();
  const u4 = rt.subscribe(() => { count3 += 1; });
  rt.routePower('weapons', 'shields', 1);
  assert.equal(count1, 1);
  assert.equal(count2, 2);
  assert.equal(count3, 1);
  u2();
  u3();
  u4();
  assert.ok(POB_LIMITS.maxSubscribers >= 1);
});

// =============================================================================
// 2. live-space-gunner-turrets.js
// =============================================================================

test('gunner turrets reload queue steps per-slot events without skipping slot 1 or inverting FIFO', () => {
  const rt = createSpaceGunnerTurretsRuntime({
    hullId: 'gunship',
    reloadConcurrency: 2,
    initialNowMs: 0,
  });

  // Assign gunners & fire 1 shot from aft (2200ms reload), port (2400ms), upper (2800ms).
  rt.assignGunner('aft', 'G1', 0.8);
  rt.assignGunner('port', 'G2', 0.8);
  rt.assignGunner('upper', 'G3', 0.8);

  assert.equal(rt.fireTurret('aft', { targetAzimuthDeg: 180, targetElevationDeg: 0 }).ok, true);
  assert.equal(rt.fireTurret('port', { targetAzimuthDeg: -90, targetElevationDeg: 0 }).ok, true);
  assert.equal(rt.fireTurret('upper', { targetAzimuthDeg: 0, targetElevationDeg: 45 }).ok, true);

  // Queue aft (slot 0, 2200ms), port (slot 1, 2400ms), upper (queued, 2800ms).
  assert.equal(rt.startReload('aft').job.status, 'active');
  assert.equal(rt.startReload('port').job.status, 'active');
  assert.equal(rt.startReload('upper').job.status, 'queued');

  // Advance 2600ms:
  //   - aft completes at 2200ms (400ms left on slot 0)
  //   - port completes at 2400ms (200ms left on slot 1)
  //   - upper promotes into slot 0 at 2200ms and runs for 400ms -> 2400ms remaining
  const res = rt.tick(2600);
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.completedReloads.map((r) => r.stationId),
    ['aft', 'port'],
  );

  const snap = rt.getSnapshot();
  assert.equal(snap.reloadQueue.length, 1);
  assert.equal(snap.reloadQueue[0].stationId, 'upper');
  assert.equal(snap.reloadQueue[0].status, 'active');
  assert.equal(snap.reloadQueue[0].remainingMs, 2400);
  assert.equal(snap.ammoSummary.conservationDelta, 0);

  // Complete remaining 2400ms for upper.
  const res2 = rt.tick(5000);
  assert.deepEqual(res2.completedReloads.map((r) => r.stationId), ['upper']);
  assert.equal(rt.getSnapshot().reloadQueue.length, 0);
  assert.equal(rt.getSnapshot().ammoSummary.conservationDelta, 0);
});

// =============================================================================
// 3. live-gcw-invasion-siege.js
// =============================================================================

test('gcw invasion caps phaseDurationsMs and timestamps and ticks ALL cities', () => {
  const MAX_PHASE_MS = 7 * 24 * 3600_000;
  const rtCapped = createGcwInvasionSiegeRuntime({
    phaseDurationsMs: {
      construction: 1e20,
      combat: 1e20,
      general: 1e20,
      cooling_down: 1e20,
    },
    nowMs: 1e25,
  });
  const capSnap = rtCapped.getSnapshot();
  assert.equal(capSnap.limits.phaseDurationsMs.construction, MAX_PHASE_MS);
  assert.equal(capSnap.limits.phaseDurationsMs.combat, MAX_PHASE_MS);
  assert.equal(capSnap.limits.phaseDurationsMs.general, MAX_PHASE_MS);
  assert.equal(capSnap.limits.phaseDurationsMs.cooling_down, MAX_PHASE_MS);
  assert.equal(capSnap.nowMs, Number.MAX_SAFE_INTEGER);

  const tickCapped = rtCapped.tick(1e30);
  assert.equal(tickCapped.ok, true);
  assert.equal(tickCapped.nowMs, Number.MAX_SAFE_INTEGER);

  // Start invasion in Bestine and switch to Dearic -> tick() must advance Bestine too.
  const rt = createGcwInvasionSiegeRuntime({
    nowMs: 0,
    phaseDurationsMs: {
      construction: 1000,
      combat: 1000,
      general: 1000,
      cooling_down: 1000,
    },
  });
  assert.equal(rt.startInvasion('bestine', 'rebel').ok, true);
  assert.equal(rt.startInvasion('dearic', 'imperial').ok, true);
  assert.equal(rt.getSnapshot().selectedCity, 'dearic');

  const t1 = rt.tick(1000);
  assert.equal(t1.ok, true);
  const cities = new Map(t1.snapshot.cities.map((c) => [c.id, c]));
  assert.equal(cities.get('bestine').phase, 'combat');
  assert.equal(cities.get('dearic').phase, 'combat');
  assert.equal(t1.transitions.length, 2);

  // Verify Bestine reaches idle even while Dearic remains selected.
  const t2 = rt.tick(5000);
  const citiesAfter = new Map(t2.snapshot.cities.map((c) => [c.id, c]));
  assert.equal(citiesAfter.get('bestine').phase, 'idle');
  assert.equal(citiesAfter.get('dearic').phase, 'idle');
});

// =============================================================================
// 4. live-combat-dps-meter.js
// =============================================================================

test('combat dps meter guards safeRate, clamps applyCombatDamage totals, prevents out-of-order window stalls, and namespaces dmg:: vs heal::', () => {
  const rt = createCombatDpsMeterRuntime({
    playerId: 'hero',
    windowMs: 5_000,
    initialNowMs: 0,
  });

  // Extremely small positive durationMs must never yield Infinity DPS/HPS/XPH.
  rt.recordHit({ actorId: 'hero', targetId: 'mob', ability: 'Strike', amount: 1e308, nowMs: 0 });
  rt.recordHit({ actorId: 'hero', targetId: 'mob', ability: 'Strike', amount: 100, nowMs: 1e-305 });
  const rateSnap = rt.getSnapshot();
  assert.equal(Number.isFinite(rateSnap.encounter.dps), true);
  assert.equal(Number.isFinite(rateSnap.dps.encounterDps), true);
  assert.equal(Number.isFinite(rateSnap.dps.sessionDps), true);
  assert.equal(Number.isFinite(rateSnap.dps.windowDps), true);
  assert.equal(Number.isFinite(rateSnap.kills.xpPerHour), true);

  // applyCombatDamage clamps summed totalDamage/totalHeal to MAX_SAFE_VALUE and propagates failure.
  const dmgRt = createCombatDpsMeterRuntime({ playerId: 'hero', windowMs: 5_000, initialNowMs: 0 });
  const bigRes = dmgRt.applyMessage({
    type: 'CM_combatDamage',
    actionId: 7,
    defenderId: 'boss',
    attributes: [
      { attribute: 0, value: -1e308 },
      { attribute: 0, value: -1e308 },
      { attribute: 0, value: 1e308 },
      { attribute: 0, value: 1e308 },
    ],
    nowMs: 1000,
  });
  assert.equal(bigRes.ok, true);
  assert.equal(bigRes.totalDamage, 1_000_000_000_000);
  assert.equal(bigRes.totalHeal, 1_000_000_000_000);
  assert.equal(Number.isFinite(bigRes.snapshot.encounter.damageDone), true);
  assert.equal(Number.isFinite(bigRes.snapshot.encounter.healingDone), true);

  // Propagate failure if attackerId is invalid/forbidden from a prior recordHit? Test invalid defenderId or recordHit failure:
  // Direct ability collision check: dmg 'heal::Burst' vs heal 'Burst'.
  const colRt = createCombatDpsMeterRuntime({ playerId: 'hero', windowMs: 5_000, initialNowMs: 0 });
  colRt.recordHit({ actorId: 'hero', targetId: 'mob', ability: 'heal::Burst', amount: 300, nowMs: 1000 });
  colRt.recordHeal({ actorId: 'hero', targetId: 'hero', ability: 'Burst', amount: 500, nowMs: 1000 });
  const abilities = colRt.getSnapshot().abilities;
  assert.equal(abilities.length, 2);
  const dmgAb = abilities.find((a) => a.kind === 'damage');
  const healAb = abilities.find((a) => a.kind === 'heal');
  assert.ok(dmgAb && healAb);
  assert.equal(dmgAb.key, 'hero::dmg::heal::Burst');
  assert.equal(healAb.key, 'hero::heal::Burst');
  assert.equal(dmgAb.total, 300);
  assert.equal(healAb.total, 500);

  // Out-of-order explicitNowMs (< currentNowMs) clamps to currentNowMs so FIFO window pruning cannot stall.
  const winRt = createCombatDpsMeterRuntime({ playerId: 'hero', windowMs: 5_000, initialNowMs: 0 });
  winRt.recordHit({ actorId: 'hero', targetId: 'mob', ability: 'A', amount: 100, nowMs: 10_000 });
  winRt.recordHit({ actorId: 'hero', targetId: 'mob', ability: 'B', amount: 200, nowMs: 1_000 }); // out-of-order
  assert.equal(winRt.getSnapshot(10_000).dps.windowDamageDone, 300);
  const pruned = winRt.tick(15_000);
  assert.equal(pruned.snapshot.dps.windowDamageDone, 0);
});

// =============================================================================
// 5. live-heroic-instance-lockouts.js
// =============================================================================

test('heroic instance lockouts cap accepted timestamps to MAX_SAFE_INTEGER - maxLockoutDurationMs', () => {
  const maxAllowed = Number.MAX_SAFE_INTEGER - HEROIC_LOCKOUT_LIMITS.maxLockoutDurationMs;

  const rtTooHighInit = createHeroicInstanceLockoutsRuntime({
    initialNowMs: maxAllowed + 1,
  });
  assert.equal(rtTooHighInit.getSnapshot().nowMs, 0);

  const rt = createHeroicInstanceLockoutsRuntime({ initialNowMs: 0 });
  const rejectedTick = rt.tick(maxAllowed + 1);
  assert.equal(rejectedTick.ok, false);
  assert.equal(rejectedTick.error, 'invalid_time');

  const okTick = rt.tick(maxAllowed);
  assert.equal(okTick.ok, true);
  assert.equal(okTick.nowMs, maxAllowed);

  const run = rt.startRun('ig88', [{ key: 'p1', name: 'Hero', level: 90, online: true }]);
  assert.equal(run.ok, true);
  assert.equal(Number.isSafeInteger(run.lockout.expiresAtMs), true);
  assert.ok(run.lockout.expiresAtMs <= Number.MAX_SAFE_INTEGER);
  assert.equal(run.lockout.locked, true);
});

// =============================================================================
// 6. live-bounty-hunter-tracking.js
// =============================================================================

test('bounty hunter tracking enforces maxSubscribers, isolates throwing listeners, and cleans evicted bounty waypoints/probes', () => {
  const rt = createBountyHunterTrackingRuntime({
    maxBounties: 2,
    maxSubscribers: 2,
    initialNowMs: 0,
  });

  let goodCalls = 0;
  let overflowCalls = 0;
  const uBad = rt.subscribe(() => { throw new Error('listener_boom'); });
  const uGood = rt.subscribe(() => { goodCalls += 1; });
  const uOverflow = rt.subscribe(() => { overflowCalls += 1; });

  // Add bounty b1 with unique waypoint wp_b1.
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: OBJECT_TAGS.MISO,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'b1',
    fields: {
      missionType: 'bounty',
      targetName: 'Target One',
      waypoint: { id: 'wp_b1', planet: 'tatooine', x: 100, y: 0, z: 200 },
    },
  });
  assert.equal(goodCalls, 1);
  assert.equal(overflowCalls, 0);

  // Dispatch probe on b1.
  const p1 = rt.dispatchProbeDroid('b1', 'arakyd');
  assert.equal(p1.ok, true);
  assert.equal(rt.getSnapshot().inFlightProbes.length, 1);

  // Add bounty b2 sharing wp_shared and b3 triggering eviction of b1.
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: OBJECT_TAGS.MISO,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'b2',
    fields: {
      missionType: 'bounty',
      targetName: 'Target Two',
      waypoint: { id: 'wp_shared', planet: 'naboo', x: 10, y: 0, z: 20 },
    },
  });
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: OBJECT_TAGS.MISO,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'b3',
    fields: {
      missionType: 'bounty',
      targetName: 'Target Three',
      waypoint: { id: 'wp_b3', planet: 'corellia', x: 30, y: 0, z: 40 },
    },
  });

  // b1 was evicted -> its in-flight probe must be spliced out.
  const snap = rt.getSnapshot();
  assert.deepEqual(snap.bounties.map((b) => b.id), ['b2', 'b3']);
  assert.equal(snap.inFlightProbes.length, 0);

  // b1's waypointId wp_b1 must be deleted from waypointsById (partial update without coords fails).
  const staleWayp = rt.applyMessage({
    type: 'DeltasMessage',
    wireTag: OBJECT_TAGS.WAYP,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'wp_b1',
    fields: {
      objectName: 'Stale Name Only',
    },
  });
  assert.equal(staleWayp.ok, false);
  assert.equal(staleWayp.reason, 'invalid_waypoint_coords');

  // If b2 shares a waypoint with b4 and b2 is evicted, the shared waypoint stays intact.
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: OBJECT_TAGS.MISO,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'b4',
    fields: {
      missionType: 'bounty',
      targetName: 'Target Four',
      waypoint: { id: 'wp_shared', planet: 'naboo', x: 10, y: 0, z: 20 },
    },
  });
  const sharedWayp = rt.applyMessage({
    type: 'DeltasMessage',
    wireTag: OBJECT_TAGS.WAYP,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: 'wp_shared',
    fields: {
      objectName: 'Still Shared',
    },
  });
  assert.equal(sharedWayp.ok, true);

  uBad();
  uGood();
  uOverflow();
  assert.ok(BOUNTY_TRACKING_LIMITS.maxSubscribers >= 1);
});

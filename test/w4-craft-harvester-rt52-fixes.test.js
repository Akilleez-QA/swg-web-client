import test from 'node:test';
import assert from 'node:assert/strict';

import { createHousingRuntime } from '../lib/parity/live-housing-structures.js';
import { createHarvesterFactoryRuntime } from '../lib/parity/live-harvester-factory.js';
import {
  createHarvesterPowerGridRuntime,
  HARVESTER_POWER_GRID_LIMITS,
} from '../lib/parity/live-harvester-power-grid.js';
import { createCraftingBenchRuntime } from '../lib/parity/live-crafting-bench.js';
import { createHarvesterTelemetryRuntime } from '../lib/parity/live-harvester-telemetry.js';
import { createWeaponExperimentationCalcRuntime } from '../lib/parity/live-weapon-experimentation-calc.js';
import {
  ARCHITECT_DEED_LIMITS,
  createArchitectHarvesterDeedsRuntime,
} from '../lib/parity/live-architect-harvester-deeds.js';
import { createCraftingStageModsRuntime } from '../lib/parity/live-crafting-stage-mods.js';
import {
  createResourceSpawnAlertsRuntime,
  extractSurveyResourceSpawns,
} from '../lib/parity/live-resource-spawn-alerts.js';
import { createPlayerCityZoningRuntime } from '../lib/parity/live-player-city-zoning.js';
import { createDroidCraftingBenchRuntime } from '../lib/parity/live-droid-crafting-bench.js';

test('1. live-housing-structures: safe integer crate count, maxCrateCount cap, <=64 split ID, collision loop', () => {
  const rt = createHousingRuntime({
    maxCrates: 16,
    maxCrateCount: 1000,
    crates: [{ id: 'unsafe_crate', count: 1e20 }],
  });
  const unsafe = rt.inspectFactoryCrate('unsafe_crate');
  assert.ok(unsafe);
  assert.equal(Number.isSafeInteger(unsafe.count), true);
  assert.equal(unsafe.count, 0);

  const rt2 = createHousingRuntime({
    maxCrates: 16,
    maxCrateCount: 500,
    crates: [{ id: 'capped_crate', count: 999999 }],
  });
  assert.equal(rt2.inspectFactoryCrate('capped_crate').count, 500);

  const longId = 'c'.repeat(62);
  const rt3 = createHousingRuntime({
    maxCrates: 16,
    crates: [
      { id: longId, count: 10, serial: 'S1' },
      { id: 'short', count: 10 },
      { id: 'short_split_1', count: 2 },
    ],
  });
  const splitNonSafe = rt3.splitFactoryCrate(longId, 1e20);
  assert.equal(splitNonSafe.ok, false);
  assert.equal(splitNonSafe.error, 'invalid_count');

  const splitLong = rt3.splitFactoryCrate(longId, 3);
  assert.equal(splitLong.ok, true);
  assert.ok(splitLong.created.id.length <= 64);
  assert.equal(splitLong.source.count, 7);
  assert.equal(splitLong.created.count, 3);

  const splitLong2 = rt3.splitFactoryCrate(longId, 2);
  assert.equal(splitLong2.ok, true);
  assert.ok(splitLong2.created.id.length <= 64);
  assert.notEqual(splitLong2.created.id, splitLong.created.id);

  // Collision loop when short_split_1 already exists
  const rt4 = createHousingRuntime({
    maxCrates: 16,
    crates: [
      { id: 'short', count: 10 },
      { id: 'short_split_1', count: 2 },
    ],
  });
  const s = rt4.splitFactoryCrate('short', 4);
  assert.equal(s.ok, true);
  assert.equal(s.created.id, 'short_split_2');
  assert.equal(rt4.inspectFactoryCrate('short_split_1').count, 2);
});

test('2. live-harvester-factory: outputCrateCount delta checks safe integer and clamps to maxOutputCrates', () => {
  const rt = createHarvesterFactoryRuntime();
  assert.equal(rt.applyMessage({ type: 'FactoryOutput', factoryId: 'f1', outputCrateCount: 2, maxOutputCrates: 10 }), true);
  assert.equal(rt.applyMessage({ type: 'FactoryOutput', factoryId: 'f1', delta: 1e20 }), false);
  assert.equal(rt.applyMessage({ type: 'FactoryOutput', factoryId: 'f1', delta: 50 }), true);
  const f1 = rt.getSnapshot().factories.list.find((f) => f.id === 'f1');
  assert.equal(f1.outputCrateCount, 10);
  assert.equal(rt.applyMessage({ type: 'FactoryOutput', factoryId: 'f1', delta: -50 }), true);
  assert.equal(rt.getSnapshot().factories.list.find((f) => f.id === 'f1').outputCrateCount, 0);
});

test('3. live-harvester-power-grid: totalAllocated sums applied (clamped) amounts, not requested', () => {
  const rt = createHarvesterPowerGridRuntime({ nowMs: 1000 });
  const nearCap = HARVESTER_POWER_GRID_LIMITS.maxBalance - 10;
  rt.addUnit({ id: 'h1', name: 'H1', credits: nearCap, maintenanceRatePerHour: 10 });
  rt.addUnit({ id: 'h2', name: 'H2', credits: nearCap, maintenanceRatePerHour: 10 });
  const res = rt.allocateCredits(100, 'equal');
  assert.equal(res.ok, true);
  assert.equal(res.totalAllocated, 20);
  assert.equal(res.remainder, 80);
});

test('4. live-crafting-bench: rejects huge stats, bounds collections, clamps negatives, checks session ok', () => {
  assert.throws(() => createCraftingBenchRuntime({
    resources: [{ id: 'bad', name: 'Bad', stats: { OQ: 1e308 } }],
  }), RangeError);

  const rt = createCraftingBenchRuntime({
    maxSchematics: 2,
    maxHopperItems: 2,
    maxBuffComponents: 2,
    maxSubscribers: 2,
    schematics: [
      {
        id: 'sch1',
        name: 'Test Schem',
        experimentBudget: 4,
        slots: [{ key: 'metal', name: 'Metal', required: true, maxQuantity: 10 }],
        properties: [{ label: 'Damage' }],
      },
    ],
    resources: [{ id: 'r1', name: 'Iron', stats: { OQ: 800 } }],
  });

  // Bound schematics
  rt.applyMessage({
    type: 'CM_draftSchematicsMessage',
    schematics: [
      { sharedCrc: 101 },
      { sharedCrc: 102 },
      { sharedCrc: 103 },
    ],
  });
  assert.equal(rt.getSnapshot().schematics.length, 2);

  // Bound ingredientsHopper and clamp negative quantity
  rt.applyMessage({
    type: 'CM_ingredientsHopperMessage',
    ingredients: [
      { name: 'a', ingredientType: 1, quantity: -5 },
      { name: 'b', ingredientType: 1, quantity: 3 },
      { name: 'c', ingredientType: 1, quantity: 9 },
    ],
  });
  const hopper = rt.getSnapshot().ingredientsHopper;
  assert.equal(hopper.length, 2);
  assert.equal(hopper[0].quantity, 0);
  assert.equal(hopper[1].quantity, 3);

  // Bound buff components and clamp negative count
  rt.applyMessage({
    type: 'BuffBuilderChangeMessage',
    bufferRequiredCredits: 100,
    accepted: false,
    components: [
      { name: 'c1', count: -2, expertiseModifier: 1 },
      { name: 'c2', count: 4, expertiseModifier: 0 },
      { name: 'c3', count: 7, expertiseModifier: 0 },
    ],
  });
  const comps = rt.getSnapshot().buffs.components;
  assert.equal(comps.length, 2);
  assert.equal(comps[0].count, 0);
  assert.equal(comps[1].count, 4);

  // Bound subscribers
  const u1 = rt.subscribe(() => {});
  const u2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  u1();
  u2();

  // Normal draft + experimentation works cleanly
  const sel = rt.selectSchematic('sch1');
  assert.equal(sel.ok, true);
  assert.equal(rt.fillSlot(0, 'r1', 10).ok, true);
  assert.equal(rt.setExperimentation(0, 2).ok, true);
  assert.equal(rt.getSnapshot().experimentation.spent, 2);
  assert.ok(Number.isFinite(rt.getSnapshot().preview.overallScore));
});

test('5. live-harvester-telemetry: pendingRequests keyed by harvesterId:seq, no phantom drain, clamped deposit totals, finite runways', () => {
  const rt = createHarvesterTelemetryRuntime({ nowMs: 10_000 });
  rt.applyMessage({
    type: 'HarvesterStatus',
    id: '1001',
    name: 'H1',
    hopperCurrent: 500,
    hopperMax: 1000,
    power: 900,
    powerMax: 1000,
    powerRate: 1e-308,
    maintenance: 950,
    maintenanceMax: 1000,
    maintenanceRate: 1e-308,
  });
  rt.applyMessage({
    type: 'HarvesterStatus',
    id: '1002',
    name: 'H2',
    hopperCurrent: 600,
    hopperMax: 1000,
  });

  // Same seq=5 on both harvesters must not collide
  rt.applyMessage({
    type: 'CM_clientResourceHarvesterEmptyHopper',
    harvesterId: '1001',
    sequenceId: 5,
    amount: 100,
    discard: false,
  });
  rt.applyMessage({
    type: 'CM_clientResourceHarvesterEmptyHopper',
    harvesterId: '1002',
    sequenceId: 5,
    amount: 250,
    discard: false,
  });
  assert.equal(rt.getSnapshot().pendingRequests.length, 2);

  rt.applyMessage({
    type: 'CM_clientResourceHarvesterEmptyHopperResponse',
    harvesterId: '1001',
    sequenceId: 5,
    success: true,
    requestId: 1,
  });
  assert.equal(rt.getSnapshot().harvesters.find((h) => h.id === '1001').hopperCurrent, 400);
  assert.equal(rt.getSnapshot().harvesters.find((h) => h.id === '1002').hopperCurrent, 600);

  // Missing pending request must NOT drain full hopper
  rt.applyMessage({
    type: 'CM_clientResourceHarvesterEmptyHopperResponse',
    harvesterId: '1001',
    sequenceId: 99,
    success: true,
    requestId: 2,
  });
  assert.equal(rt.getSnapshot().harvesters.find((h) => h.id === '1001').hopperCurrent, 400);

  // Clamped deposit & maintenance totals accumulate actual delta only
  rt.applyMessage({ type: 'HarvesterPowerDeposit', harvesterId: '1001', units: 500 });
  rt.applyMessage({ type: 'HarvesterMaintenancePayment', harvesterId: '1001', credits: 500 });
  const h1 = rt.getSnapshot().harvesters.find((h) => h.id === '1001');
  assert.equal(h1.totalPowerDeposited, 100);
  assert.equal(h1.totalMaintenancePaid, 50);

  // Projected runway overflow yields null instead of Infinity
  const depPower = rt.buildDepositPower('1001', 1000);
  assert.equal(depPower.ok, true);
  assert.equal(depPower.projectedPowerRunwayMs, null);
  const payMaint = rt.buildPayMaintenance('1001', 1000);
  assert.equal(payMaint.ok, true);
  assert.equal(payMaint.projectedMaintenanceRunwayMs, null);
});

test('6. live-weapon-experimentation-calc: setSkillBonus commits atomically', () => {
  const rt = createWeaponExperimentationCalcRuntime();
  const before = rt.getSnapshot().bonuses;
  const res = rt.setSkillBonus({ skillBonus: 25, invalidField: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'invalid_field');
  assert.deepEqual(rt.getSnapshot().bonuses, before);

  const res2 = rt.setSkillBonus({ foodBonus: 15, tapeBonus: NaN });
  assert.equal(res2.ok, false);
  assert.equal(res2.error, 'non_finite');
  assert.deepEqual(rt.getSnapshot().bonuses, before);

  const okRes = rt.setSkillBonus({ foodBonus: 2, tapeBonus: 3 });
  assert.equal(okRes.ok, true);
  assert.equal(rt.getSnapshot().bonuses.foodBonus, 2);
  assert.equal(rt.getSnapshot().bonuses.tapeBonus, 3);
});

test('7. live-architect-harvester-deeds: derived default treasury/reserve across multiple max plans pass simulateDays', () => {
  const rt = createArchitectHarvesterDeedsRuntime({ nowMs: 1000, maxLots: 100 });
  const p1 = rt.addDeedPlan({
    deedId: 'small_house',
    escrowCredits: ARCHITECT_DEED_LIMITS.maxCredits,
    powerReserve: ARCHITECT_DEED_LIMITS.maxPowerReserve,
  });
  const p2 = rt.addDeedPlan({
    deedId: 'small_house',
    escrowCredits: ARCHITECT_DEED_LIMITS.maxCredits,
    powerReserve: ARCHITECT_DEED_LIMITS.maxPowerReserve,
  });
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);

  const sim = rt.simulateDays(30);
  assert.equal(sim.ok, true);
  assert.equal(sim.startingTreasury, ARCHITECT_DEED_LIMITS.maxCredits * 2);
  assert.equal(sim.startingPowerReserve, ARCHITECT_DEED_LIMITS.maxPowerReserve * 2);
  assert.equal(rt.getSnapshot().defaultEscrow.ok, true);
});

test('8. live-crafting-stage-mods: negative bufferRequiredCredits rejected, atomic attribute patch, resolveLimits swaps min>max', () => {
  const rt = createCraftingStageModsRuntime({
    limits: { minComplexity: 80, maxComplexity: 20, minModValue: 50, maxModValue: -50 },
  });
  // Swapped min/max complexity clamps cleanly to [20, 80]
  assert.equal(rt.setComplexity(1).complexity, 20);
  assert.equal(rt.setComplexity(999).complexity, 80);
  // Swapped min/max modValue clamps cleanly to [-50, 50]
  const lowMod = rt.applyMod('test_mod_low', -999);
  assert.equal(lowMod.ok, true);
  assert.equal(lowMod.value, -50);
  const highMod = rt.applyMod('test_mod_high', 999);
  assert.equal(highMod.ok, true);
  assert.equal(highMod.value, 50);

  const badBuff = rt.applyMessage({
    type: 'BuffBuilderChangeMessage',
    bufferId: '100',
    recipientId: '200',
    accepted: false,
    bufferRequiredCredits: -5,
    components: [],
  });
  assert.equal(badBuff.ok, false);
  assert.equal(badBuff.code, 'invalid_credits');

  const beforeRow = rt.getSnapshot().attributes.find((r) => r.code === 'OQ');
  const badPatch = rt.applyMessage({
    type: 'attribute',
    key: 'OQ',
    value: 777,
    weight: NaN,
  });
  assert.equal(badPatch.ok, false);
  assert.equal(badPatch.code, 'non_finite_value');
  const afterRow = rt.getSnapshot().attributes.find((r) => r.code === 'OQ');
  assert.equal(afterRow.value, beforeRow.value);
  assert.equal(afterRow.weight, beforeRow.weight);
});

test('9. live-resource-spawn-alerts: expired upsert clears fired pairs and invalid survey packet returns error', () => {
  const parsedBad = extractSurveyResourceSpawns(new Uint8Array([1, 2, 3]));
  assert.equal(parsedBad.ok, false);
  assert.equal(parsedBad.error, 'invalid_survey_message');

  const rt = createResourceSpawnAlertsRuntime({ nowMs: 1000 });
  assert.equal(rt.addWatchRule({
    id: 'rule1',
    name: 'High OQ',
    conditions: [{ stat: 'OQ', op: '>=', value: 800 }],
  }).ok, true);

  const first = rt.upsertSpawn({
    id: 'sp1',
    name: 'Iron Alpha',
    planets: ['naboo'],
    stats: { OQ: 900 },
    spawnedAtMs: 1000,
    expiresAtMs: 2000,
  });
  assert.equal(first.ok, true);
  assert.equal(first.triggeredAlerts.length, 1);

  // Advance past expiry WITHOUT calling tick() so existing.despawned is still false
  rt.tick(2500);
  // Also test directly via upsertSpawn where existing.expiresAtMs <= nowMs on a fresh spawn
  const rt2 = createResourceSpawnAlertsRuntime({ nowMs: 5000 });
  rt2.addWatchRule({
    id: 'rule2',
    name: 'High OQ 2',
    conditions: [{ stat: 'OQ', op: '>=', value: 800 }],
  });
  const s1 = rt2.upsertSpawn({
    id: 'sp2',
    name: 'Steel Beta',
    planets: ['naboo'],
    stats: { OQ: 900 },
    spawnedAtMs: 5000,
    expiresAtMs: 5000, // immediately expired? Use active with nowMs=5000
  });
  assert.equal(s1.ok, true);

  // Re-upsert after tick expiry fires again cleanly
  const resp = rt.upsertSpawn({
    id: 'sp1',
    name: 'Iron Alpha Reborn',
    planets: ['naboo'],
    stats: { OQ: 920 },
    spawnedAtMs: 2500,
    expiresAtMs: 5000,
  });
  assert.equal(resp.ok, true);
  assert.equal(resp.triggeredAlerts.length, 1);
});

test('10. live-player-city-zoning: demoting mayor clears mayorId/mayorName and setCityInfo rejects non-citizen mayor', () => {
  const rt = createPlayerCityZoningRuntime({ nowMs: 1000 });
  assert.equal(rt.upsertCitizen({ id: 'alice', name: 'Alice', role: 'mayor' }).ok, true);
  assert.equal(rt.getSnapshot().city.mayorId, 'alice');
  assert.equal(rt.getSnapshot().city.mayorName, 'Alice');

  const badMayor = rt.setCityInfo({ mayorId: 'outsider' });
  assert.equal(badMayor.ok, false);
  assert.equal(badMayor.code, 'not_citizen');
  assert.equal(rt.getSnapshot().city.mayorId, 'alice');

  const demote = rt.upsertCitizen({ id: 'alice', name: 'Alice', role: 'citizen' });
  assert.equal(demote.ok, true);
  assert.equal(rt.getSnapshot().city.mayorId, '');
  assert.equal(rt.getSnapshot().city.mayorName, '');
});

test('11. live-droid-crafting-bench: high tick rate (36000 x 100ms) drains battery without round3 stalling', () => {
  const rt = createDroidCraftingBenchRuntime({ nowMs: 0 });
  const initialSnap = rt.getSnapshot();
  const initialCharge = initialSnap.derived.batteryCharge;
  const drainRate = initialSnap.derived.batteryDrainRate;
  assert.ok(drainRate > 0);

  let now = 0;
  for (let i = 0; i < 36_000; i += 1) {
    now += 100;
    const t = rt.tick(now);
    assert.equal(t.ok, true);
  }
  const expectedAfter1Hr = Math.max(0, initialCharge - drainRate * 1.0);
  const actualAfter1Hr = rt.getSnapshot().derived.batteryCharge;
  assert.ok(actualAfter1Hr < initialCharge);
  assert.ok(Math.abs(actualAfter1Hr - expectedAfter1Hr) < 0.05, `expected ~${expectedAfter1Hr}, got ${actualAfter1Hr}`);
});

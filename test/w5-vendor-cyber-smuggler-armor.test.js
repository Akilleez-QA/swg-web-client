import test from 'node:test';
import assert from 'node:assert/strict';
import { createVendorMarketplaceMgmtRuntime } from '../lib/parity/live-vendor-marketplace-mgmt.js';
import { createCyberneticsImplantsRuntime } from '../lib/parity/live-cybernetics-implants.js';
import {
  INSPECTION_OUTCOMES,
  createSmugglerContrabandRoutesRuntime,
} from '../lib/parity/live-smuggler-contraband-routes.js';
import { createArmorSocketsSealingRuntime } from '../lib/parity/live-armor-sockets-sealing.js';

const HOUR_MS = 3_600_000;

test('vendor marketplace drains maintenance in recordSale and depositMaintenance before mutating', () => {
  let now = 0;
  const rt = createVendorMarketplaceMgmtRuntime({
    nowMs: () => now,
  });

  assert.equal(rt.registerVendor({
    id: 'v1',
    name: 'Drain Test Vendor',
    maintenanceBalance: 1_000,
    maintenanceRatePerHour: 250,
  }).ok, true);
  assert.equal(rt.listItem('v1', {
    id: 'item1',
    name: 'Carbine',
    category: 'weapons',
    price: 500,
    stock: 5,
  }).ok, true);

  // Advance 5h without calling tick() -> vendor should deplete (1000 - 1250 = 0).
  now = 5 * HOUR_MS;
  const saleRes = rt.recordSale('v1', 'item1', 1);
  assert.equal(saleRes.ok, false);
  assert.equal(saleRes.code, 'vendor_inactive');

  let v = rt.getSnapshot().vendors.find((x) => x.id === 'v1');
  assert.equal(v.maintenanceBalance, 0);
  assert.equal(v.active, false);
  assert.equal(v.deactivatedReason, 'maintenance_depleted');
  assert.equal(v.totalMaintenanceSpent, 1_000);

  // Deposit reactivates vendor cleanly.
  assert.equal(rt.depositMaintenance('v1', 2_000).ok, true);
  v = rt.getSnapshot().vendors.find((x) => x.id === 'v1');
  assert.equal(v.maintenanceBalance, 2_000);
  assert.equal(v.active, true);

  // Advance 3h without tick() -> 750 maintenance should drain BEFORE deposit adds 500.
  now += 3 * HOUR_MS;
  const depRes = rt.depositMaintenance('v1', 500);
  assert.equal(depRes.ok, true);
  assert.equal(depRes.maintenanceBalance, 1_750);
  v = rt.getSnapshot().vendors.find((x) => x.id === 'v1');
  assert.equal(v.totalMaintenanceSpent, 1_750);

  // Advance 1h without tick() -> recordSale drains 250 before succeeding.
  now += 1 * HOUR_MS;
  const okSale = rt.recordSale('v1', 'item1', 1);
  assert.equal(okSale.ok, true);
  v = rt.getSnapshot().vendors.find((x) => x.id === 'v1');
  assert.equal(v.maintenanceBalance, 1_500);
});

test('vendor marketplace caps categoryStats unique keys at 64 by bucketing overflow into other', () => {
  const rt = createVendorMarketplaceMgmtRuntime({
    nowMs: () => 0,
    defaultListingCap: 120,
  });

  assert.equal(rt.registerVendor({
    id: 'vcat',
    name: 'Many Categories Vendor',
    maintenanceBalance: 100_000,
    maintenanceRatePerHour: 100,
  }).ok, true);

  for (let i = 0; i < 80; i += 1) {
    const id = `it_${i}`;
    assert.equal(rt.listItem('vcat', {
      id,
      name: `Item ${i}`,
      category: `cat_${i}`,
      price: 100,
      stock: 1,
    }).ok, true);
    assert.equal(rt.recordSale('vcat', id, 1).ok, true);
  }

  const v = rt.getSnapshot().vendors.find((x) => x.id === 'vcat');
  assert.equal(v.topCategories.length, 64);
  const other = v.topCategories.find((c) => c.category === 'other');
  assert.ok(other, 'Expected overflow sales to bucket into "other"');
  // First 63 categories kept directly; remaining 17 (80 - 63) bucketed into 'other'.
  assert.equal(other.salesCount, 17);
  assert.equal(other.revenue, 1_700);
  assert.equal(v.totalRevenue, 8_000);
  assert.equal(v.totalSalesCount, 80);
});

test('vendor marketplace emit and tick isolate throwing subscribers', () => {
  let now = 0;
  const rt = createVendorMarketplaceMgmtRuntime({ nowMs: () => now });
  rt.registerVendor({ id: 'vs', name: 'Sub Vendor', maintenanceBalance: 5_000 });

  let seenEmit = 0;
  let seenTick = 0;
  const unsubBad = rt.subscribe(() => {
    throw new Error('boom');
  });
  const unsubGood = rt.subscribe((snap) => {
    seenEmit += 1;
    if (snap.nowMs > 0) seenTick += 1;
  });

  assert.doesNotThrow(() => rt.depositMaintenance('vs', 100));
  assert.equal(seenEmit, 1);

  now = 1_000;
  assert.doesNotThrow(() => rt.tick(now));
  assert.equal(seenTick, 1);

  unsubBad();
  unsubGood();
});

test('cybernetics split repair cannot bypass destroyed repair multiplier and clock stays monotonic', () => {
  let now = 5_000;
  const rt = createCyberneticsImplantsRuntime({
    nowMs: () => now,
    repairCostPerPoint: 10,
    destroyedRepairMultiplier: 2,
    initialCredits: 10_000,
    enforceCredits: true,
  });

  assert.equal(rt.installImplant('arm_left', {
    key: 'cyb_arm_split',
    name: 'Split Test Arm',
    condition: 0,
    maxCondition: 100,
  }).ok, true);

  // First partial repair (1 pt) costs 1 * 10 * 2 = 20.
  const r1 = rt.repairImplant('arm_left', 1);
  assert.equal(r1.ok, true);
  assert.equal(r1.wasDestroyed, true);
  assert.equal(r1.condition, 1);
  assert.equal(r1.cost, 20);

  // Remaining 99 pts MUST still pay the 2x destroyed overhaul multiplier (1980, not 990).
  const snapMid = rt.getSnapshot();
  const slotMid = snapMid.slots.find((s) => s.id === 'arm_left');
  assert.equal(slotMid.implant.estimatedFullRepairCost, 1_980);

  const r2 = rt.repairImplant('arm_left', 99);
  assert.equal(r2.ok, true);
  assert.equal(r2.condition, 100);
  assert.equal(r2.cost, 1_980);
  assert.equal(r2.totalRepairSpent, 2_000);

  // Once fully repaired, subsequent damage uses the normal 1x rate.
  assert.equal(rt.applyMessage({ type: 'CyberneticsWear', slot: 'arm_left', amount: 10 }).ok, true);
  const r3 = rt.repairImplant('arm_left', 10);
  assert.equal(r3.ok, true);
  assert.equal(r3.cost, 100);

  // Negative or backwards clock must not reset timestamp to 0.
  now = 25_000;
  assert.equal(rt.getSnapshot().nowMs, 25_000);
  now = -999;
  assert.equal(rt.getSnapshot().nowMs, 25_000);
  now = 1_000;
  assert.equal(rt.getSnapshot().nowMs, 25_000);
  now = 30_000;
  assert.equal(rt.getSnapshot().nowMs, 30_000);
});

test('cybernetics emit isolates throwing subscribers', () => {
  const rt = createCyberneticsImplantsRuntime({ nowMs: () => 1_000 });
  let calls = 0;
  const uBad = rt.subscribe(() => {
    throw new Error('listener failure');
  });
  const uGood = rt.subscribe(() => {
    calls += 1;
  });

  assert.doesNotThrow(() => rt.setFeeQuote(250));
  assert.equal(calls, 1);

  uBad();
  uGood();
});

test('smuggler runtime snapshots seizure loss credits at scan time and clears bribe on delivery', () => {
  let seizureSeed = null;
  let scanResult = null;
  let highValueGross = 0;

  // Find a deterministic seed where the first scan on high-value cargo produces SEIZED.
  for (let i = 0; i < 500; i += 1) {
    const candidateSeed = `seize-find-${i}`;
    const probe = createSmugglerContrabandRoutesRuntime({
      seed: candidateSeed,
      initialNowMs: 0,
    });
    probe.selectRoute('corellia_dathomir');
    probe.loadCargo('illegal_weapons', 4);
    const s = probe.triggerScanCheck('Imperial Orbital');
    if (s.ok && s.scan.outcome === INSPECTION_OUTCOMES.SEIZED) {
      seizureSeed = candidateSeed;
      scanResult = s;
      highValueGross = s.snapshot.economics.grossPayout;
      break;
    }
  }
  assert.ok(seizureSeed, 'Expected to find a deterministic seed producing SEIZED');

  const expectedLoss = Math.round(highValueGross * scanResult.scan.seizureDeltaPct);
  assert.ok(expectedLoss > 0);
  assert.equal(scanResult.scan.seizureLossApplied, expectedLoss);

  // Swap expensive cargo for cheap cargo and switch to a lower-multiplier route before delivery.
  const rt = createSmugglerContrabandRoutesRuntime({
    seed: seizureSeed,
    initialNowMs: 0,
  });
  rt.selectRoute('corellia_dathomir');
  rt.loadCargo('illegal_weapons', 4);
  const seized = rt.triggerScanCheck('Imperial Orbital');
  assert.equal(seized.scan.outcome, INSPECTION_OUTCOMES.SEIZED);
  assert.equal(seized.snapshot.pendingPenalties.seizureLoss, expectedLoss);

  rt.unloadCargo('illegal_weapons');
  rt.selectRoute('tatooine_corellia');
  rt.loadCargo('forged_permits', 1);

  const delivery = rt.completeDelivery();
  assert.equal(delivery.ok, true);
  assert.equal(delivery.delivery.seizureLoss, expectedLoss);
  assert.equal(delivery.delivery.outcome, INSPECTION_OUTCOMES.SEIZED);
  assert.equal(delivery.snapshot.pendingPenalties.seizureLoss, 0);
  assert.equal(delivery.snapshot.pendingPenalties.seizureRatePct, 0);

  // Bribe must be cleared on completeDelivery so it cannot carry over to a subsequent run.
  let now = 10_000;
  const rtBribe = createSmugglerContrabandRoutesRuntime({
    seed: 'bribe-clear-seed',
    clock: () => now,
    initialNowMs: now,
  });
  assert.equal(rtBribe.activateBribe().ok, true);
  assert.equal(rtBribe.getSnapshot().bribe.active, true);
  assert.equal(rtBribe.loadCargo('forged_permits', 1).ok, true);
  const d1 = rtBribe.completeDelivery();
  assert.equal(d1.ok, true);
  assert.equal(d1.snapshot.bribe.active, false);
  assert.equal(d1.snapshot.bribe.activeUntilMs, 0);
});

test('armor sockets consumes referenced power bit id on successful combineSea and isolates throwing listeners', () => {
  const rt = createArmorSocketsSealingRuntime();
  let calls = 0;
  const uBad = rt.subscribe(() => {
    throw new Error('armor listener failure');
  });
  const uGood = rt.subscribe(() => {
    calls += 1;
  });

  const pb = rt.createPowerBit('precision', 20);
  assert.equal(pb.ok, true);
  assert.equal(calls, 1);

  // Failed validation must NOT consume the power bit.
  const badCombine = rt.combineSea([{ modKey: 'rifle_speed', value: 5 }], pb.powerBit.id, 0);
  assert.equal(badCombine.ok, false);
  assert.equal(badCombine.code, 'invalid_ratio');
  assert.equal(rt.getSnapshot().powerBits.some((p) => p.id === pb.powerBit.id), true);

  // Successful combine by string id consumes the power bit.
  const okCombine = rt.combineSea(
    [{ modKey: 'rifle_speed', value: 5 }],
    pb.powerBit.id,
    10,
    { id: 'sea_once', kind: 'clothing' },
  );
  assert.equal(okCombine.ok, true);
  assert.equal(okCombine.snapshot.powerBits.some((p) => p.id === pb.powerBit.id), false);

  // Reusing the same power bit id fails.
  const reuse = rt.combineSea(
    [{ modKey: 'rifle_accuracy', value: 5 }],
    pb.powerBit.id,
    10,
    { id: 'sea_twice', kind: 'clothing' },
  );
  assert.equal(reuse.ok, false);
  assert.equal(reuse.code, 'power_bit_not_found');

  uBad();
  uGood();
});

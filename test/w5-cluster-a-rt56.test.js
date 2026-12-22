import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FACTION_PERK_LIMITS,
  FACTION_PERK_STANDING_TIERS,
  createFactionPerkRequisitionsRuntime,
} from '../lib/parity/live-faction-perk-requisitions.js';
import { createDatapadPcdManagerRuntime } from '../lib/parity/live-datapad-pcd-manager.js';
import { createShipyardRuntime } from '../lib/parity/live-jtl-shipyard.js';
import {
  HOUSE_DECO_DEFAULTS,
  createHouseDecoEditorRuntime,
} from '../lib/parity/live-house-deco-editor.js';
import { createCollectionsBadgesRuntime } from '../lib/parity/live-collections-badges.js';
import {
  BASELINE_PACKAGE_IDS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import { BASELINE_PACKAGE_IDS as CORE_PKG_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';

// ---------------------------------------------------------------------------
// 1. live-faction-perk-requisitions.js
// ---------------------------------------------------------------------------
test('faction-perk: tick advances lastDecayMs by stepsToApply, not rawSteps', () => {
  const intervalMs = 1_000;
  const maxSteps = FACTION_PERK_LIMITS.maxDecayStepsPerTick; // 100
  const decayAmount = 10;
  let now = 0;

  const rt = createFactionPerkRequisitionsRuntime({
    clock: () => now,
    initialFaction: 'rebel',
    initialPoints: 5_000,
    initialRank: 5,
    decayEnabled: true,
    decayIntervalMs: intervalMs,
    decayAmount,
  });

  // Jump forward 150 intervals in one tick (exceeds maxDecayStepsPerTick = 100).
  now = 150 * intervalMs;
  const firstTick = rt.tick(now);
  assert.equal(firstTick.ok, true);
  assert.equal(firstTick.decayStepsApplied, maxSteps);
  assert.equal(firstTick.decayed, maxSteps * decayAmount);

  // Subsequent tick at the same timestamp must apply the remaining 50 steps
  // rather than having skipped them permanently.
  const secondTick = rt.tick(now);
  assert.equal(secondTick.ok, true);
  assert.equal(secondTick.decayStepsApplied, 50);
  assert.equal(secondTick.decayed, 50 * decayAmount);
  assert.equal(rt.getSnapshot().points, 5_000 - 150 * decayAmount);
});

test('faction-perk: switching aligned factions unconditionally resets standing, tier, and discountBps', () => {
  const rt = createFactionPerkRequisitionsRuntime({
    initialFaction: 'rebel',
    initialPoints: 5_000,
    initialRank: 6,
  });

  const standingRes = rt.setStandingDiscount({ standing: 10_000, discountBps: 2_500 });
  assert.equal(standingRes.ok, true);
  assert.equal(rt.getSnapshot().standing, 10_000);
  assert.equal(rt.getSnapshot().discountBps, 2_500);

  // Switch directly rebel -> imperial (both aligned).
  const sw = rt.setFaction('imperial');
  assert.equal(sw.ok, true);
  assert.equal(sw.changed, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.faction, 'imperial');
  assert.equal(snap.standing, 0);
  assert.equal(snap.standingTier, FACTION_PERK_STANDING_TIERS[0].tier);
  assert.equal(snap.discountBps, 0);
});

// ---------------------------------------------------------------------------
// 2. live-datapad-pcd-manager.js
// ---------------------------------------------------------------------------
test('datapad-pcd: clockFn is sampled once during init', () => {
  let calls = 0;
  const rt = createDatapadPcdManagerRuntime({
    nowMs: () => {
      calls += 1;
      return 2_500;
    },
    initialNowMs: 0,
  });
  assert.equal(calls, 1);
  assert.equal(rt.getSnapshot().nowMs, 2_500);
});

test('datapad-pcd: overrideNowMs is clamped to at least lastNowMs', () => {
  const rt = createDatapadPcdManagerRuntime({
    initialNowMs: 5_000,
    cooldownMs: 4_000,
  });
  rt.upsertPcd({ id: 'veh_1', name: 'Swoop', category: 'vehicle' });
  assert.equal(rt.callPcd('veh_1', 5_000).ok, true);
  assert.equal(rt.storePcd('veh_1', 6_000).ok, true);

  // Passing an earlier overrideNowMs must clamp up to lastNowMs (6000).
  const snapEarly = rt.getSnapshot(1_000);
  assert.equal(snapEarly.nowMs, 6_000);
  assert.equal(snapEarly.cooldowns[0].remainingMs, 4_000);

  const callEarly = rt.callPcd('veh_1', 1_000);
  assert.equal(callEarly.ok, false);
  assert.equal(callEarly.code, 'on-cooldown');
  assert.equal(callEarly.remainingMs, 4_000);
});

test('datapad-pcd: cooldownUntilMs is preserved across category swap', () => {
  const rt = createDatapadPcdManagerRuntime({
    initialNowMs: 1_000,
    cooldownMs: 5_000,
  });
  rt.upsertPcd({ id: 'swappable_1', name: 'Speeder', category: 'vehicle' });
  assert.equal(rt.callPcd('swappable_1', 1_000).ok, true);
  const stored = rt.storePcd('swappable_1', 2_000);
  assert.equal(stored.ok, true);
  assert.equal(stored.cooldownUntilMs, 7_000);

  // Swap vehicle -> pet (different callable category): cooldown must persist.
  const swapToPet = rt.upsertPcd({ id: 'swappable_1', name: 'Ronto', category: 'pet' });
  assert.equal(swapToPet.ok, true);
  assert.equal(swapToPet.pcd.cooldownUntilMs, 7_000);

  // Swap pet -> data (non-callable): cooldown must persist.
  const swapToData = rt.upsertPcd({ id: 'swappable_1', name: 'Note', category: 'data' });
  assert.equal(swapToData.ok, true);
  assert.equal(swapToData.pcd.cooldownUntilMs, 7_000);

  // Swap data -> ship (callable again while still on cooldown): must stay blocked.
  const swapToShip = rt.upsertPcd({ id: 'swappable_1', name: 'X-Wing', category: 'ship' });
  assert.equal(swapToShip.ok, true);
  assert.equal(swapToShip.pcd.cooldownUntilMs, 7_000);
  const callAgain = rt.callPcd('swappable_1', 3_000);
  assert.equal(callAgain.ok, false);
  assert.equal(callAgain.code, 'on-cooldown');
});

// ---------------------------------------------------------------------------
// 3. live-jtl-shipyard.js
// ---------------------------------------------------------------------------
test('jtl-shipyard: caps wireShips at 64 by evicting oldest non-active wire ship', () => {
  const rt = createShipyardRuntime();

  for (let i = 1; i <= 70; i += 1) {
    const res = rt.applyMessage({
      type: 'BaselinesMessage',
      objectType: 'SHIP',
      wireTag: SHIP_OBJECT_TAGS.SHIP,
      packageId: BASELINE_PACKAGE_IDS.SHARED,
      target: String(1000 + i),
      decoded: true,
      fields: {
        complexity: 100 + i,
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.applied, true);
  }

  const snap = rt.getSnapshot();
  const wireChassis = snap.chassisList.filter((c) => c.source === 'wire');
  assert.equal(wireChassis.length, 64);

  // First wire ship (1001) became active when applied, so it must stay protected;
  // oldest non-active ships (1002..1007) must be evicted.
  const wireIds = new Set(wireChassis.map((c) => c.id));
  assert.equal(snap.activeChassisId, 'ship_1001');
  assert.equal(wireIds.has('ship_1001'), true);
  assert.equal(wireIds.has('ship_1002'), false);
  assert.equal(wireIds.has('ship_1007'), false);
  assert.equal(wireIds.has('ship_1070'), true);
});

test('jtl-shipyard: recursively deep-freezes custom options.catalog entries', () => {
  const rt = createShipyardRuntime({
    catalog: [
      {
        key: 'custom_eng',
        name: 'Custom Engine',
        kind: 'engine',
        mass: 5_000,
        energyDrain: 500,
        meta: { tier: 4, tags: ['rare', 'tuned'] },
      },
    ],
  });

  const entry = rt.getSnapshot().catalog[0];
  assert.equal(Object.isFrozen(entry), true);
  assert.equal(Object.isFrozen(entry.meta), true);
  assert.equal(Object.isFrozen(entry.meta.tags), true);
  assert.throws(() => {
    entry.meta.tier = 9;
  }, TypeError);
  assert.throws(() => {
    entry.meta.tags.push('hacked');
  }, TypeError);
});

test('jtl-shipyard: pre-validates ship message fields before mutating state', () => {
  const rt = createShipyardRuntime();

  const init = rt.applyMessage({
    type: 'BaselinesMessage',
    objectType: 'SHIP',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: '777',
    decoded: true,
    fields: {
      complexity: 123,
      volume: 10,
    },
  });
  assert.equal(init.ok, true);
  assert.equal(rt.getSnapshot().stats.shipBaselines, 1);
  assert.equal(rt.getSnapshot().stats.messagesApplied, 1);

  // Valid field followed by non-finite field must reject atomically without incrementing stats.
  const bad = rt.applyMessage({
    type: 'BaselinesMessage',
    objectType: 'SHIP',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: '777',
    decoded: true,
    fields: {
      complexity: 999,
      volume: Number.NaN,
    },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.applied, false);
  assert.equal(bad.code, 'invalid_number');
  assert.equal(rt.getSnapshot().stats.shipBaselines, 1);
  assert.equal(rt.getSnapshot().stats.messagesApplied, 1);
  assert.equal(rt.getSnapshot().stats.errors, 1);
});

test('jtl-shipyard: increments messagesApplied and packetsApplied only when applied === true', () => {
  const rt = createShipyardRuntime();

  const unsupported = rt.applyMessage({ type: 'CompletelyUnknownMessage' });
  assert.equal(unsupported.applied, false);
  assert.equal(rt.getSnapshot().stats.messagesApplied, 0);

  const badTarget = rt.applyMessage({
    type: 'BaselinesMessage',
    objectType: 'SHIP',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    packageId: BASELINE_PACKAGE_IDS.SHARED,
    target: '',
    decoded: true,
    fields: {},
  });
  assert.equal(badTarget.applied, false);
  assert.equal(rt.getSnapshot().stats.messagesApplied, 0);

  // Build a non-SHIP valid packet bytes (ignored object) to verify packetsApplied stays 0.
  const ignoredObj = new Uint8Array([
    0x05, 0x00, // operandCount = 5
    0x9b, 0xfb, 0xa7, 0x68, // BaselinesMessage opcode (little-endian)
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // targetId = 1
    0x4f, 0x4e, 0x41, 0x54, // 'ONAT' reversed TANO tag
    CORE_PKG_IDS.SHARED,
    0x02, 0x00, 0x00, 0x00, // payloadLen = 2
    0x00, 0x00, // fieldCount = 0
  ]);
  const pktRes = rt.applyPacket(ignoredObj);
  assert.equal(pktRes.applied, false);
  assert.equal(rt.getSnapshot().stats.packetsApplied, 0);
});

test('jtl-shipyard: overwriting a slot with a non-weapon removes it from weaponGroups', () => {
  const rt = createShipyardRuntime();
  rt.selectChassis('xwing');

  // Install a weapon in weapon_0 and assign to group 0.
  const wRes = rt.installComponent('weapon_0', {
    key: 'blaster_1',
    name: 'Blaster',
    kind: 'weapon',
    mass: 1_000,
    energyDrain: 100,
    energyPerShot: 10,
  });
  assert.equal(wRes.ok, true);
  assert.equal(rt.assignWeaponGroup(0, 'weapon_0').ok, true);
  assert.deepEqual(rt.getSnapshot().weapons.groups[0].weapons, ['weapon_0']);

  // Also test a non-weapon slot carrying a weapon-kind component overwritten by a non-weapon.
  rt.selectChassis('tie_interceptor');
  // Switch back to a custom chassis with modification_0 allowed.
  const customRt = createShipyardRuntime({
    chassisList: [
      {
        id: 'mod_ship',
        name: 'Mod Test Ship',
        maxMass: 50_000,
        reactorOutput: 10_000,
        allowedSlots: ['modification_0'],
      },
    ],
  });
  assert.equal(customRt.installComponent('modification_0', {
    key: 'mod_gun',
    name: 'Pod Gun',
    kind: 'weapon',
    mass: 500,
    energyDrain: 100,
    energyPerShot: 5,
  }).ok, true);
  assert.equal(customRt.assignWeaponGroup(0, 'modification_0').ok, true);
  assert.deepEqual(customRt.getSnapshot().weapons.groups[0].weapons, ['modification_0']);

  assert.equal(customRt.installComponent('modification_0', {
    key: 'mod_plate',
    name: 'Trim Plate',
    kind: 'modification',
    mass: 500,
    energyDrain: 0,
  }).ok, true);
  assert.deepEqual(customRt.getSnapshot().weapons.groups[0].weapons, []);
});

test('jtl-shipyard: enforces maxSubscribers limit', () => {
  const rt = createShipyardRuntime({ maxSubscribers: 2 });
  let count = 0;
  const unsub1 = rt.subscribe(() => { count += 1; });
  const unsub2 = rt.subscribe(() => { count += 1; });
  const unsub3 = rt.subscribe(() => { count += 100; });

  rt.selectChassis('xwing');
  assert.equal(count, 2);

  unsub1();
  const unsub4 = rt.subscribe(() => { count += 10; });
  rt.selectChassis('tie_interceptor');
  assert.equal(count, 2 + 1 + 10);

  unsub2();
  unsub3();
  unsub4();
});

// ---------------------------------------------------------------------------
// 4. live-house-deco-editor.js
// ---------------------------------------------------------------------------
test('house-deco: caps rooms at maxRooms (default 32)', () => {
  assert.equal(HOUSE_DECO_DEFAULTS.maxRooms, 32);
  const rt = createHouseDecoEditorRuntime({ roomId: 'room_1' });

  for (let i = 2; i <= 32; i += 1) {
    const res = rt.setRoom(`room_${i}`);
    assert.equal(res.ok, true);
  }
  assert.equal(rt.getSnapshot().rooms.length, 32);

  const overflow = rt.setRoom('room_33');
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'room_limit');
  assert.equal(rt.getSnapshot().rooms.length, 32);

  // Updating an existing room still succeeds at cap.
  assert.equal(rt.setRoom('room_1', { maxItems: 50 }).ok, true);
});

test('house-deco: isolates throwing subscribers and enforces maxSubscribers', () => {
  const rt = createHouseDecoEditorRuntime({ maxSubscribers: 2 });
  let goodCalls = 0;

  const unsubBad = rt.subscribe(() => {
    throw new Error('boom');
  });
  const unsubGood = rt.subscribe(() => {
    goodCalls += 1;
  });

  assert.throws(() => {
    rt.subscribe(() => {});
  }, RangeError);

  assert.doesNotThrow(() => {
    const placed = rt.placeItem({ id: 'chair_1', x: 1, y: 0, z: 1 });
    assert.equal(placed.ok, true);
  });
  assert.equal(goodCalls, 1);

  unsubBad();
  unsubGood();
});

// ---------------------------------------------------------------------------
// 5. live-collections-badges.js
// ---------------------------------------------------------------------------
test('collections-badges: rebinding slot and badge bitIndex deletes stale bit mappings', () => {
  const playerId = '420001';
  const rt = createCollectionsBadgesRuntime({
    characterId: playerId,
    slotCatalog: [
      {
        collectionKey: 'relics',
        book: 'exploration',
        page: 'tatooine',
        title: 'Relics',
        slotKey: 'pearl',
        slotLabel: 'Pearl',
        bitIndex: 5,
        bank: 0,
      },
    ],
    badgeCatalog: [
      {
        id: 'badge_scout',
        name: 'Scout Badge',
        category: 'exploration',
        bitIndex: 7,
        bank: 0,
      },
    ],
  });

  // Rebind slot pearl from 0:5 -> 1:9 and badge_scout from 0:7 -> 1:11.
  rt.applyMessage({
    type: 'CollectionSlotUpdate',
    collectionKey: 'relics',
    slotKey: 'pearl',
    label: 'Pearl',
    bitIndex: 9,
    bank: 1,
    current: 0,
    target: 1,
  });
  rt.applyMessage({
    type: 'BadgeUpdate',
    id: 'badge_scout',
    name: 'Scout Badge',
    category: 'exploration',
    bitIndex: 11,
    bank: 1,
    earned: false,
  });

  // Setting the OLD bits (0:5 and 0:7) must NOT mark them complete/earned.
  const oldBitsRes = rt.applyMessage({
    type: 'DeltasMessage',
    supported: true,
    wireTag: OBJECT_TAGS.PLAY,
    objectType: 'PLAY',
    target: playerId,
    packageId: CORE_PKG_IDS.SHARED,
    fields: {
      collections: { numInUseBits: 16, bytes: new Uint8Array([0xa0, 0x00]) }, // bits 5 and 7
    },
  });
  assert.equal(oldBitsRes.applied, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.collections[0].isComplete, false);
  assert.equal(snap.badges.find((b) => b.id === 'badge_scout').earned, false);

  // Setting the NEW bits (1:9 and 1:11) MUST mark them complete/earned.
  const newBitsRes = rt.applyMessage({
    type: 'DeltasMessage',
    supported: true,
    wireTag: OBJECT_TAGS.PLAY,
    objectType: 'PLAY',
    target: playerId,
    packageId: CORE_PKG_IDS.SHARED,
    fields: {
      collections2: { numInUseBits: 16, bytes: new Uint8Array([0x00, 0x0a]) }, // bits 9 and 11
    },
  });
  assert.equal(newBitsRes.applied, true);

  snap = rt.getSnapshot();
  assert.equal(snap.collections[0].isComplete, true);
  assert.equal(snap.badges.find((b) => b.id === 'badge_scout').earned, true);
});

test('collections-badges: setFilter category filters both collections and badges', () => {
  const rt = createCollectionsBadgesRuntime({
    badgeCatalog: [
      { id: 'b_combat', name: 'Fighter', category: 'combat', earned: true },
      { id: 'b_explore', name: 'Wanderer', category: 'exploration', earned: true },
    ],
  });

  rt.applyMessage({
    type: 'CollectionUpdate',
    key: 'col_combat',
    book: 'combat',
    page: 'bounties',
    title: 'Combat Log',
    completed: 1,
    total: 2,
  });
  rt.applyMessage({
    type: 'CollectionUpdate',
    key: 'col_explore',
    book: 'exploration',
    page: 'dunes',
    title: 'Dune Tour',
    completed: 0,
    total: 2,
  });

  rt.setFilter({ category: 'combat' });
  const filtered = rt.getSnapshot();
  assert.deepEqual(filtered.collections.map((c) => c.key), ['col_combat']);
  assert.deepEqual(filtered.badges.map((b) => b.id), ['b_combat']);
  // Summary keeps full category list and total counts.
  assert.equal(filtered.badgesSummary.total, 2);
  assert.deepEqual(filtered.badgesSummary.categories, ['combat', 'exploration']);

  rt.setFilter({ category: 'all' });
  assert.equal(rt.getSnapshot().collections.length, 2);
  assert.equal(rt.getSnapshot().badges.length, 2);
});

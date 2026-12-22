// Regression tests for verified RT-21 and RT-22 fixes across live parity runtimes.
// Run with: node --test test/parity-live-rt-fixes.test.js

import test from 'node:test';
import assert from 'node:assert/strict';

import { createVendorTaxEconomicsRuntime } from '../lib/parity/live-vendor-tax-economics.js';
import { createEconomyRuntime } from '../lib/parity/live-economy.js';
import { createCraftingBenchRuntime } from '../lib/parity/live-crafting-bench.js';
import { createCharacterRuntime } from '../lib/parity/live-character.js';
import {
  createSecureTradeHandshakeRuntime,
  SECURE_TRADE_MESSAGE_IDS,
} from '../lib/parity/live-secure-trade-handshake.js';
import { createBuffCooldownHudRuntime } from '../lib/parity/live-buff-cooldown-hud.js';
import { createInventoryPaperdollRuntime } from '../lib/parity/live-inventory-paperdoll.js';
import { createCombatRuntime } from '../lib/parity/live-combat.js';
import { createCombatDpsMeterRuntime } from '../lib/parity/live-combat-dps-meter.js';
import { computeMaintenanceRunway } from '../lib/parity/live-housing-structures.js';
import { createVendorMarketplaceMgmtRuntime } from '../lib/parity/live-vendor-marketplace-mgmt.js';
import {
  createGuildWarDiplomacyRuntime,
  DIPLOMACY_STATES,
} from '../lib/parity/live-guild-war-diplomacy.js';
import { createGuildHallMaintenanceRuntime } from '../lib/parity/live-guild-hall-maintenance.js';
import { createProjectilesEventsRuntime } from '../lib/parity/live-projectiles-events.js';
import { createGroupLootRuntime } from '../lib/parity/live-group-loot.js';
import { createHeroicInstanceLockoutsRuntime } from '../lib/parity/live-heroic-instance-lockouts.js';
import { createBountyHunterTrackingRuntime } from '../lib/parity/live-bounty-hunter-tracking.js';
import { createGalaxyRuntime } from '../lib/parity/live-galaxy.js';

const HOUR_MS = 3_600_000;

test('RT-21-01: live-vendor-tax-economics guards fractional timestamps before BigInt', () => {
  let now = 0;
  const rt = createVendorTaxEconomicsRuntime({ clock: () => now });
  const added = rt.addVendorProfile({
    id: 'v1',
    name: 'Frac Shop',
    city: 'coronet',
    maintenancePerHour: 3600,
    maintenanceBalance: 5000,
  });
  assert.equal(added.ok, true);

  assert.doesNotThrow(() => rt.tick(100.5));
  now = 2500.75;
  assert.doesNotThrow(() => rt.tick());
  assert.equal(rt.getSnapshot().nowMs, 2500);
});

test('RT-21-02/07/08: live-economy null guards, deep-frozen bazaar.lists, and PlayerMoneyResponse bounds', () => {
  const rt = createEconomyRuntime();

  assert.doesNotThrow(() => {
    rt.applyMessage({
      type: 'CM_clientResourceHarvesterResourceData',
      harvesterId: '1',
      resources: [null, { id: 'r1', name: 'Iron', parentName: 'metal', efficiency: 90 }],
    });
    rt.applyMessage({
      type: 'CM_draftSchematicsMessage',
      toolId: '1',
      stationId: '2',
      schematics: [null, { serverCrc: 1, sharedCrc: 2, category: 3 }],
    });
    rt.applyMessage({
      type: 'CM_experimentMessage',
      experiments: [null, { attributeIndex: 0, experimentPoints: 1 }],
    });
    rt.applyMessage({
      type: 'CM_setCustomizationData',
      customizations: [null, { property: 1, value: 42 }],
    });
  });

  // Negative & overflowing PlayerMoneyResponse rejected without mutating state.
  assert.equal(rt.applyMessage({ type: 'PlayerMoneyResponse', cash: 500, bank: 1000 }), true);
  assert.equal(rt.applyMessage({ type: 'PlayerMoneyResponse', cash: -500, bank: 0 }), false);
  assert.equal(rt.applyMessage({ type: 'PlayerMoneyResponse', cash: 0, bank: -1 }), false);
  assert.equal(
    rt.applyMessage({ type: 'PlayerMoneyResponse', cash: Number.MAX_SAFE_INTEGER, bank: 100 }),
    false,
  );
  assert.equal(rt.getSnapshot().money.cash, 500);
  assert.equal(rt.getSnapshot().money.bank, 1000);
  assert.equal(rt.getSnapshot().money.total, 1500);

  // bazaar.lists nested objects/arrays deeply frozen.
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap.bazaar.lists), true);
  if (snap.bazaar.lists.all) {
    assert.equal(Object.isFrozen(snap.bazaar.lists.all), true);
    if (Array.isArray(snap.bazaar.lists.all.items)) {
      assert.equal(Object.isFrozen(snap.bazaar.lists.all.items), true);
    }
  }
});

test('RT-21-03/09: live-crafting-bench null guards and negative bufferRequiredCredits rejection', () => {
  const rt = createCraftingBenchRuntime();

  assert.doesNotThrow(() => {
    rt.applyMessage({
      type: 'CM_ingredientsHopperMessage',
      ingredients: [null, { name: 'Steel', ingredientType: 1, quantity: 10 }],
    });
    rt.applyMessage({
      type: 'CM_setCustomizationData',
      customizations: [null, { property: 2, value: 128 }],
    });
    rt.applyMessage({
      type: 'BuffBuilderChangeMessage',
      bufferRequiredCredits: 1000,
      components: [null, { name: 'Constitution', count: 1, expertiseModifier: 0 }],
    });
  });

  assert.equal(
    rt.applyMessage({
      type: 'BuffBuilderChangeMessage',
      bufferRequiredCredits: -5000,
      components: [],
    }),
    false,
  );
  assert.equal(rt.getSnapshot().buffs.credits, 1000);
});

test('RT-21-09: live-character rejects negative bufferRequiredCredits', () => {
  const rt = createCharacterRuntime();
  assert.equal(
    rt.applyMessage({
      type: 'BuffBuilderChangeMessage',
      bufferRequiredCredits: 2500,
      components: [{ name: 'health', count: 1, expertiseModifier: 0 }],
    }).ok,
    true,
  );
  const bad = rt.applyMessage({
    type: 'BuffBuilderChangeMessage',
    bufferRequiredCredits: -9999,
    components: [],
  });
  assert.equal(bad.ok, false);
  assert.equal(rt.getSnapshot().buffBuilder.requiredCredits, 2500);
});

test('RT-21-04: TMI_RequestTradeReversed blocked during active verifying trade with anti-scam tracking', () => {
  let now = 1000;
  const rt = createSecureTradeHandshakeRuntime({ selfId: '1001', clock: () => now });
  rt.initiateTrade('2002');
  rt.applyMessage({
    type: 'CM_secureTrade',
    tradeMessageId: SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade,
    initiator: '1001',
    recipient: '2002',
  });
  rt.addOfferedItem({ id: '5001', name: 'Rifle' });
  rt.setOfferedCredits(10000);
  rt.toggleAccept(true);
  rt.applyMessage({ type: 'AcceptTransactionMessage', playerId: '2002' });
  rt.applyMessage({ type: 'BeginVerificationMessage' });
  assert.equal(rt.getSnapshot().phase, 'verifying');
  assert.equal(rt.getSnapshot().selfItems.length, 1);

  const beforeInv = rt.getSnapshot().antiScamInvalidations;
  const res = rt.applyMessage({
    type: 'CM_secureTrade',
    tradeMessageId: SECURE_TRADE_MESSAGE_IDS.TMI_RequestTradeReversed,
    initiator: '2002',
    recipient: '1001',
  });
  assert.equal(res.applied, false);
  assert.equal(res.error, 'busy');
  const after = rt.getSnapshot();
  assert.equal(after.phase, 'verifying');
  assert.equal(after.selfItems.length, 1);
  assert.equal(after.selfCredits, 10000);
  assert.equal(after.antiScamInvalidations, beforeInv + 1);
});

test('RT-21-05: live-buff-cooldown-hud preserves kind, dotType, and duration on stack update', () => {
  let now = 0;
  const rt = createBuffCooldownHudRuntime({ clock: () => now });

  rt.upsertBuff({
    id: 'bleed1',
    dotType: 'bleed',
    durationMs: 10_000,
    stacks: 1,
    damagePerTick: 50,
  });
  rt.upsertBuff({ id: 'bleed1', addStacks: 1 });

  const snap = rt.getSnapshot();
  const bleed = [...snap.debuffs, ...snap.dots].find((b) => b.id === 'bleed1');
  assert.ok(bleed, 'bleed1 should stay in debuffs/dots');
  assert.equal(bleed.kind, 'debuff');
  assert.equal(bleed.dotType, 'bleed');
  assert.equal(bleed.stacks, 2);
  assert.equal(bleed.expiresAtMs, 10_000);
  assert.equal(snap.buffs.some((b) => b.id === 'bleed1'), false);

  rt.upsertBuff({ id: 'b1', durationMs: 5000, stacks: 1 });
  rt.upsertBuff({ id: 'b1', addStacks: 2 });
  const b1 = rt.getSnapshot().buffs.find((b) => b.id === 'b1');
  assert.equal(b1.expiresAtMs, 5000);
  assert.equal(b1.stacks, 3);

  now = 999_999;
  rt.tick(now);
  assert.equal(rt.getSnapshot().dots.length, 0);
  assert.equal(rt.getSnapshot().buffs.length, 0);
});

test('RT-21-06: live-inventory-paperdoll rejects cycles deeper than maxTreeDepth', () => {
  const rt = createInventoryPaperdollRuntime({ maxTreeDepth: 16 });
  rt.applyMessage({ type: 'UpdateContainmentMessage', networkId: 'c1', containerId: 'bag' });
  for (let i = 2; i <= 20; i += 1) {
    rt.applyMessage({
      type: 'UpdateContainmentMessage',
      networkId: `c${i}`,
      containerId: `c${i - 1}`,
    });
  }
  const cycle = rt.applyMessage({
    type: 'UpdateContainmentMessage',
    networkId: 'c1',
    containerId: 'c20',
  });
  assert.equal(cycle.ok, false);
  assert.equal(cycle.code, 'circular_move');
});

test('RT-21-13: live-combat CM_netDeath updates posture to dead', () => {
  const rt = createCombatRuntime();
  const res = rt.applyMessage({ type: 'CM_netDeath' });
  assert.equal(res.applied, true);
  const snap = rt.getSnapshot();
  assert.equal(snap.respawn.state, 'dead');
  assert.equal(snap.posture.name, 'dead');
});

test('RT-21-20: live-combat-dps-meter clamps playerLevel to CL 1..90', () => {
  const high = createCombatDpsMeterRuntime({ playerLevel: 999 });
  high.recordKill({ victimName: 'Krayt', targetLevel: 90, nowMs: 100 });
  const highKill = high.getSnapshot().kills.recent[0];
  assert.ok(highKill);
  assert.equal(highKill.conTier, 'white');

  const low = createCombatDpsMeterRuntime({ playerLevel: -5 });
  low.recordKill({ victimName: 'Womp', targetLevel: 1, nowMs: 100 });
  const lowKill = low.getSnapshot().kills.recent[0];
  assert.ok(lowKill);
  assert.equal(lowKill.conTier, 'white');
});

test('RT-21-14: computeMaintenanceRunway avoids Infinity when rate is 0', () => {
  const runway = computeMaintenanceRunway(1000, 0);
  assert.equal(runway.hours, null);
  assert.equal(runway.days, null);
  assert.equal(runway.infinite, true);
  assert.equal(runway.depleted, false);
  assert.equal(JSON.parse(JSON.stringify(runway)).hours, null);
});

test('RT-21-12: live-vendor-marketplace-mgmt maintenance drain, inactive sale guard, atomic filter', () => {
  let now = 0;
  const rt = createVendorMarketplaceMgmtRuntime({ clock: () => now });
  rt.registerVendor({
    id: 'v1',
    name: 'Shop',
    maintenanceBalance: 1000,
    maintenanceRatePerHour: 100,
    active: true,
  });
  rt.listItem('v1', { id: 'i1', name: 'Sword', price: 500, stock: 5 });

  // Renaming after 1 hour must drain accrued maintenance instead of resetting lastTickMs.
  now = HOUR_MS;
  rt.registerVendor({ id: 'v1', name: 'Shop Renamed' });
  let v1 = rt.getSnapshot().vendors.find((v) => v.id === 'v1');
  assert.equal(v1.maintenanceBalance, 900);
  assert.equal(v1.totalMaintenanceSpent, 100);

  // Deplete vendor and verify recordSale is rejected.
  rt.tick(12 * HOUR_MS);
  v1 = rt.getSnapshot().vendors.find((v) => v.id === 'v1');
  assert.equal(v1.active, false);
  const sale = rt.recordSale('v1', 'i1', 1);
  assert.equal(sale.ok, false);
  assert.equal(sale.code, 'vendor_inactive');

  // setFilter validates atomically before mutating.
  const beforeSearch = rt.getSnapshot().filter.search;
  const badFilter = rt.setFilter({ search: 'hacked', status: 'NOT_A_STATUS' });
  assert.equal(badFilter.ok, false);
  assert.equal(rt.getSnapshot().filter.search, beforeSearch);
});

test('RT-22-01: live-guild-war-diplomacy blocks self-accepting outgoing war/peace offers', () => {
  const rt = createGuildWarDiplomacyRuntime();

  rt.declareWar('FOE');
  const selfWar = rt.acceptWar('FOE');
  assert.equal(selfWar.ok, false);
  assert.equal(selfWar.reason, 'cannot-accept-own-offer');

  // Incoming war offer can be accepted.
  rt.applyMessage({ type: 'GuildWarDeclared', tag: 'IMP', direction: 'incoming' });
  const incWar = rt.acceptWar('IMP');
  assert.equal(incWar.ok, true);
  assert.equal(incWar.state, DIPLOMACY_STATES.AT_WAR);

  // Outgoing peace offer cannot be self-accepted locally.
  rt.offerPeace('IMP');
  const selfPeace = rt.acceptPeace('IMP');
  assert.equal(selfPeace.ok, false);
  assert.equal(selfPeace.reason, 'cannot-accept-own-offer');

  // Authoritative server confirmation transitions cleanly.
  const srvPeace = rt.applyMessage({ type: 'GuildPeaceAccepted', tag: 'IMP' });
  assert.equal(srvPeace.handled, true);
  assert.equal(srvPeace.result.state, DIPLOMACY_STATES.NEUTRAL);
});

test('RT-22-03: live-guild-hall-maintenance does not decay 1h on 0ms elapsed', () => {
  const rt = createGuildHallMaintenanceRuntime();
  rt.registerStructure({
    id: 'h1',
    kind: 'guildHall',
    maintenanceBalance: 0,
    condition: 100,
    decayRatePerHour: 10,
    createdAtMs: 1000,
  });

  const sameTime = rt.recordDecayTick(1000);
  assert.equal(sameTime.decayedCount, 0);
  assert.equal(rt.getSnapshot().structures[0].condition, 100);

  const earlier = rt.recordDecayTick(500);
  assert.equal(earlier.decayedCount, 0);
  assert.equal(rt.getSnapshot().structures[0].condition, 100);

  const afterHour = rt.recordDecayTick(1000 + HOUR_MS);
  assert.equal(afterHour.decayedCount, 1);
  assert.equal(rt.getSnapshot().structures[0].condition, 90);
});

test('RT-22-04: live-projectiles-events clamps negative SlowDownEffectMessage expireTime to 0', () => {
  const rt = createProjectilesEventsRuntime();
  rt.applyMessage({
    type: 'SlowDownEffectMessage',
    source: '1',
    target: '2',
    coneLength: 10,
    coneAngle: 30,
    slopeAngle: 15,
    expireTime: -1,
  });
  assert.equal(rt.getSnapshot().slowDowns[0].expireTime, 0);
});

test('RT-22-05: live-group-loot resets lottery on reopen, clears activeLotteryId, bounds Map, clamps CL 1..90', () => {
  let now = 0;
  const rt = createGroupLootRuntime({ clock: () => now, maxLotteries: 8 });

  // Open lottery with 1 item and let it expire.
  rt.openLottery('c1', [{ id: 'it1', name: 'Loot' }], 5000);
  now = 10_000;
  assert.equal(rt.toggleLotteryItem('c1', 'it1', true).ok, false);

  // Reopen via CM_groupOpenLotteryWindowOnClient clears stale deadline.
  rt.applyMessage({ type: 'CM_groupOpenLotteryWindowOnClient', id: 'c1' });
  assert.equal(rt.toggleLotteryItem('c1', 'it1', true).ok, true);

  // Close results clears activeLotteryId.
  rt.applyMessage({
    type: 'CM_groupLotteryWindowCloseResults',
    containerId: 'c1',
    selectedItems: ['it1'],
  });
  assert.equal(rt.getSnapshot().activeLotteryId, null);

  // LootLotteryResolve also clears activeLotteryId.
  rt.openLottery('c2', [{ id: 'it2', name: 'Loot2' }], now + 30_000);
  assert.equal(rt.getSnapshot().activeLotteryId, 'c2');
  rt.applyMessage({ type: 'LootLotteryResolve', containerId: 'c2' });
  assert.equal(rt.getSnapshot().activeLotteryId, null);

  // lotteries Map bounded to maxLotteries.
  for (let i = 0; i < 20; i += 1) {
    rt.openLottery(`lot_${i}`, [], now + 30_000);
  }
  assert.ok(rt.getSnapshot().lotteries.length <= 8);

  // Level clamps to CL 1..90.
  rt.applyMessage({ type: 'GroupUpdate', groupLevel: 250 });
  assert.equal(rt.getSnapshot().groupLevel, 90);
  rt.applyMessage({ type: 'GroupUpdate', groupLevel: -10 });
  assert.equal(rt.getSnapshot().groupLevel, 1);
  rt.applyMessage({ type: 'GroupMemberAdd', id: 'm1', name: 'Over', level: 120 });
  const m1 = rt.getSnapshot().members.find((m) => m.id === 'm1');
  assert.equal(m1.level, 90);
});

test('RT-22-06: live-heroic-instance-lockouts rejects out-of-order boss defeats', () => {
  const rt = createHeroicInstanceLockoutsRuntime();
  assert.equal(rt.startRun('axkva_min').ok, true);
  const early = rt.recordBossDefeat('boss_axkva_min');
  assert.equal(early.ok, false);
  assert.equal(early.error, 'boss_not_active');
});

test('RT-22-07: live-bounty-hunter-tracking ignores display-name-only WAYP hijack', () => {
  const rt = createBountyHunterTrackingRuntime();
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: 'MISO',
    target: 'b1',
    fields: {
      objectName: 'Bob',
      targetName: 'Bob',
      planetName: 'tatooine',
      waypoint: {
        id: 'wp_real',
        name: 'Bob',
        planet: 'tatooine',
        x: 100,
        y: 0,
        z: 100,
      },
    },
  });
  // Unrelated WAYP sharing display name must NOT overwrite tracked bounty.
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: 'WAYP',
    target: 'wp_spoof',
    fields: {
      objectName: 'Bob',
      planetName: 'endor',
      location: { x: 9999, y: 0, z: 9999 },
    },
  });
  const bounty = rt.getSnapshot().bounties.find((b) => b.id === 'b1');
  assert.ok(bounty);
  assert.equal(bounty.waypointId, 'wp_real');
  assert.equal(bounty.lastKnownPlanet, 'tatooine');
  assert.equal(bounty.waypoint.x, 100);
  assert.equal(bounty.waypoint.z, 100);
});

test('RT-22-10: live-galaxy getSnapshot deeply freezes nested voice, support, and holocron objects', () => {
  const rt = createGalaxyRuntime();
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap.chat.voice), true);
  assert.equal(Object.isFrozen(snap.chat.voice.channels), true);
  assert.equal(Object.isFrozen(snap.support.summary), true);
  assert.equal(Object.isFrozen(snap.support.summary.activity), true);
  assert.equal(Object.isFrozen(snap.support.activity), true);
  assert.equal(Object.isFrozen(snap.holocron.hudElements), true);
  assert.equal(Object.isFrozen(snap.holocron.toolbarSlots), true);
});

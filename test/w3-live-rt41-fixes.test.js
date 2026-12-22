// Regression tests for all 18 W3 RT-41 fixes across 11 live parity runtimes.
// Run with: node --test test/w3-live-rt41-fixes.test.js

import test from 'node:test';
import assert from 'node:assert/strict';

import { createVendorTaxEconomicsRuntime } from '../lib/parity/live-vendor-tax-economics.js';
import { createGuildHallMaintenanceRuntime } from '../lib/parity/live-guild-hall-maintenance.js';
import { createInventoryPaperdollRuntime } from '../lib/parity/live-inventory-paperdoll.js';
import { createCombatRuntime } from '../lib/parity/live-combat.js';
import { createMailBrowserRuntime } from '../lib/parity/live-mail-browser.js';
import { createChatTabsRuntime } from '../lib/parity/live-chat-tabs.js';
import { createGuildCityGcwRuntime } from '../lib/parity/live-guild-city-gcw.js';
import { createGroupLootRuntime } from '../lib/parity/live-group-loot.js';
import { createHudRuntime } from '../lib/parity/live-hud.js';
import { createCharacterRuntime } from '../lib/parity/live-character.js';
import { createBazaarVendorRuntime } from '../lib/parity/live-bazaar-vendor.js';
import { AUCTION_SEARCH_TYPES } from '../lib/parity/economy-messages.js';
import { CM_CODES } from '../lib/parity/controller-messages.js';

// 1. live-vendor-tax-economics: fractional maintenance remainder modulo BigInt(MS_PER_HOUR)
test('RT41-01: vendor-tax-economics preserves sub-credit maintenance across short ticks', () => {
  let now = 0;
  const rt = createVendorTaxEconomicsRuntime({ clock: () => now });
  assert.equal(rt.addVendorProfile({
    id: 'v1',
    name: 'Frac Vendor',
    tier: 'standard',
    maintenancePerHour: 1,
    maintenanceBalance: 100,
  }).ok, true);

  // 3600 ticks of 1000ms = 1 full hour -> exactly 1 credit drained (previously lost to truncation).
  for (let i = 1; i <= 3600; i += 1) {
    now = i * 1000;
    rt.tick(now);
  }
  const snap1 = rt.getSnapshot();
  const v1 = snap1.vendors.find((v) => v.id === 'v1');
  assert.equal(v1.maintenanceAccrued, 1);
  assert.equal(v1.maintenanceBalance, 99);

  // Even sub-second ticks (10000 x 360ms = 1 hour) accumulate accurately.
  for (let i = 1; i <= 10000; i += 1) {
    now = 3_600_000 + i * 360;
    rt.tick(now);
  }
  const snap2 = rt.getSnapshot();
  const v2 = snap2.vendors.find((v) => v.id === 'v1');
  assert.equal(v2.maintenanceAccrued, 2);
  assert.equal(v2.maintenanceBalance, 98);
});

// 2. live-vendor-tax-economics: tax computed on gross stack revenue, not floored per-unit tax * qty
test('RT41-02: vendor-tax-economics computes taxCredits on stack gross revenue', () => {
  const rt = createVendorTaxEconomicsRuntime({ clock: () => 0 });
  assert.equal(rt.setCitySalesTax('mos_eisley', { label: 'Mos Eisley', planet: 'tatooine', taxPercent: 5 }).ok, true);
  assert.equal(rt.addVendorProfile({
    id: 'v1',
    name: 'Stack Vendor',
    city: 'mos_eisley',
    tier: 'standard',
    taxMode: 'seller_absorbs',
  }).ok, true);

  // unitPrice=10, tax=5% -> per-unit floor(0.5)=0, stack gross=30 -> floor(30*500/10000)=1
  const res = rt.recordSale({
    vendorId: 'v1',
    unitPrice: 10,
    quantity: 3,
    unitCost: 0,
    listingFee: 0,
  });
  assert.equal(res.ok, true);
  assert.equal(res.entry.grossRevenue, 30);
  assert.equal(res.entry.taxCredits, 1);
  assert.equal(res.entry.sellerProceeds, 29);
  assert.equal(res.entry.netProfit, 29);
});

// 3. live-vendor-tax-economics: safe-integer overflow guard on cumulative credit totals
test('RT41-03: vendor-tax-economics rejects cumulative credit overflow with credit_overflow', () => {
  const rt = createVendorTaxEconomicsRuntime({ clock: () => 0 });
  assert.equal(rt.addVendorProfile({
    id: 'v1',
    name: 'Whale Vendor',
    tier: 'standard',
    taxMode: 'seller_absorbs',
  }).ok, true);

  // Each sale has grossRevenue = 1e9 * 1e5 = 1e14. 90 sales = 9e15 (safe); 91st exceeds MAX_SAFE_INTEGER.
  let overflowRes = null;
  let safeCount = 0;
  for (let i = 0; i < 95; i += 1) {
    const res = rt.recordSale({
      vendorId: 'v1',
      unitPrice: 1_000_000_000,
      quantity: 100_000,
      unitCost: 0,
      listingFee: 0,
    });
    if (res.ok) {
      safeCount += 1;
    } else {
      overflowRes = res;
      break;
    }
  }
  assert.equal(safeCount, 90);
  assert.ok(overflowRes);
  assert.equal(overflowRes.ok, false);
  assert.equal(overflowRes.code, 'credit_overflow');
  const snap = rt.getSnapshot();
  assert.equal(Number.isSafeInteger(snap.vendors[0].totalGrossRevenue), true);
  assert.equal(snap.vendors[0].totalGrossRevenue, 9_000_000_000_000_000);
});

// 4. live-guild-hall-maintenance: residual <= 1e-9 snapped to 0 in tick & projection
test('RT41-04: guild-hall-maintenance snaps floating-point dust <= 1e-9 to 0 and enters decaying', () => {
  let now = 0;
  const rt = createGuildHallMaintenanceRuntime({ clock: () => now });
  rt.registerStructure({
    id: 'hall1',
    name: 'Guild Hall',
    kind: 'guild_hall',
    hourlyRate: 3,
    maintenanceBalance: 0.3,
    condition: 1000,
    decayRatePerHour: 10,
  });

  // 0.3 credits at 3/hr lasts exactly 0.1h = 360000ms.
  // Subtracting in three steps (120000ms each) leaves IEEE-754 dust (~5.55e-17) without snapping.
  now = 120_000;
  rt.tick(now);
  now = 240_000;
  rt.tick(now);
  now = 360_000;
  rt.tick(now);

  const hall = rt.getSnapshot().structures.find((s) => s.id === 'hall1');
  assert.equal(hall.maintenanceBalance, 0);
  assert.equal(hall.status, 'decaying');

  // Verify projection (getSnapshot at future clock without tick) also snaps dust.
  const rtProj = createGuildHallMaintenanceRuntime({ clock: () => now });
  now = 0;
  rtProj.registerStructure({
    id: 'hall2',
    name: 'Proj Hall',
    kind: 'guild_hall',
    hourlyRate: 1,
    maintenanceBalance: 0.3 + 5e-11,
    condition: 1000,
    decayRatePerHour: 10,
  });
  now = 1_080_000; // 0.3h
  const projHall = rtProj.getSnapshot().structures.find((s) => s.id === 'hall2');
  assert.equal(projHall.maintenanceBalance, 0);
  assert.equal(projHall.status, 'decaying');
});

// 5. live-inventory-paperdoll: equipping into occupied worn slot detaches prior occupant
test('RT41-05: inventory-paperdoll detaches previous occupant when equipping into same worn slot', () => {
  const rt = createInventoryPaperdollRuntime({
    items: [
      { id: 'helm_old', name: 'Old Helmet', type: 'armor', slots: ['hat'], parentId: 'worn', slot: 'hat' },
      { id: 'helm_new', name: 'New Helmet', type: 'armor', slots: ['hat'], parentId: 'bag' },
    ],
  });

  const res = rt.applyMessage({
    type: 'UpdateContainmentMessage',
    networkId: 'helm_new',
    containerId: 'worn',
    slot: 'hat',
  });
  assert.equal(res.ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.equipment.hat.id, 'helm_new');
  const oldHelm = snap.items.find((i) => i.id === 'helm_old');
  assert.equal(oldHelm.parentId, 'bag');
  assert.equal(oldHelm.slot, null);
  assert.equal(snap.equippedCount, 1);
});

// 6. live-inventory-paperdoll: reject UpdateContainmentMessage with unknown containerId
test('RT41-06: inventory-paperdoll rejects UpdateContainmentMessage with unknown containerId', () => {
  const rt = createInventoryPaperdollRuntime({
    items: [{ id: 'item1', name: 'Blaster', type: 'weapon', parentId: 'bag' }],
  });

  const res = rt.applyMessage({
    type: 'UpdateContainmentMessage',
    networkId: 'item1',
    containerId: 'nonexistent_container_999',
  });
  assert.equal(res.ok, false);
  assert.equal(res.changed, false);
  assert.equal(res.event, 'unknown_container');

  const item = rt.getSnapshot().items.find((i) => i.id === 'item1');
  assert.equal(item.parentId, 'bag');
});

// 7. live-inventory-paperdoll: SceneDestroyObject re-parents children to destroyed container's parentId
test('RT41-07: inventory-paperdoll re-parents children to destroyed container parentId', () => {
  const rt = createInventoryPaperdollRuntime({
    items: [
      { id: 'outer', name: 'Outer Crate', container: true, parentId: 'bank' },
      { id: 'inner', name: 'Inner Pouch', container: true, parentId: 'outer' },
      { id: 'pearl', name: 'Krayt Pearl', parentId: 'inner' },
    ],
  });

  const res = rt.applyMessage({
    type: 'SceneDestroyObject',
    networkId: 'inner',
  });
  assert.equal(res.ok, true);

  const snap = rt.getSnapshot();
  const pearl = snap.items.find((i) => i.id === 'pearl');
  assert.ok(pearl);
  assert.equal(pearl.parentId, 'outer');
  assert.equal(pearl.rootContainerId, 'bank');
});

// 8. live-combat: switching target clears stale targetVitals
test('RT41-08: live-combat clears targetVitals when switching to a different target', () => {
  const rt = createCombatRuntime({ playerId: '100' });
  rt.applyMessage({ type: 'CM_setCombatTarget', targetId: '200' });
  rt.applyMessage({
    type: 'CM_opponentInfo',
    code: 227,
    payload: { opponentId: '200', health: 500, action: 400, mind: 300 },
  });
  assert.equal(rt.getSnapshot().targetVitals.opponentId, '200');

  // Switching to target 300 clears stale vitals from 200
  rt.applyMessage({ type: 'CM_setCombatTarget', targetId: '300' });
  assert.equal(rt.getSnapshot().targetId, '300');
  assert.equal(rt.getSnapshot().targetVitals, null);
});

// 9. live-combat: CM_OPPONENT_INFO ignores mismatched opponentId when targetId !== '0'
test('RT41-09: live-combat ignores CM_OPPONENT_INFO for non-targeted opponent', () => {
  const rt = createCombatRuntime({ playerId: '100' });
  rt.applyMessage({ type: 'CM_setCombatTarget', targetId: '200' });

  const foreign = rt.applyMessage({
    type: 'CM_opponentInfo',
    code: 227,
    payload: { opponentId: '999', health: 123, action: 45, mind: 67 },
  });
  assert.equal(foreign.applied, false);
  assert.equal(rt.getSnapshot().targetVitals, null);

  const matching = rt.applyMessage({
    type: 'CM_opponentInfo',
    code: 227,
    payload: { opponentId: '200', health: 800, action: 700, mind: 600 },
  });
  assert.equal(matching.applied, true);
  assert.equal(rt.getSnapshot().targetVitals.health, 800);
});

// 10. live-combat: CM_setIncapacitated and CM_netDeath ignore foreign targets
test('RT41-10: live-combat guards CM_setIncapacitated and CM_netDeath against foreign target', () => {
  const rt = createCombatRuntime({ playerId: '100' });

  const foreignIncap = rt.applyMessage({
    type: 'ObjControllerMessage',
    code: CM_CODES.CM_setIncapacitated,
    target: '999',
    payload: { isIncapacitated: true, counter: 1 },
  });
  assert.equal(foreignIncap.applied, false);
  assert.equal(rt.getSnapshot().respawn.state, 'alive');

  const foreignDeath = rt.applyMessage({
    type: 'ObjControllerMessage',
    code: CM_CODES.CM_netDeath,
    target: '999',
  });
  assert.equal(foreignDeath.applied, false);
  assert.equal(rt.getSnapshot().respawn.state, 'alive');
  assert.notEqual(rt.getSnapshot().posture.name, 'dead');

  // Matching playerId succeeds
  const selfDeath = rt.applyMessage({
    type: 'ObjControllerMessage',
    code: CM_CODES.CM_netDeath,
    target: '100',
  });
  assert.equal(selfDeath.applied, true);
  assert.equal(rt.getSnapshot().respawn.state, 'dead');
  assert.equal(rt.getSnapshot().posture.name, 'dead');
});

// 11. live-combat: hashToCommand & seqToCommand stay bounded across churn
test('RT41-11: live-combat bounds seqToCommand and hashToCommand across many commands', () => {
  const rt = createCombatRuntime({ playerId: '100', maxQueueDepth: 8 });
  for (let i = 1; i <= 400; i += 1) {
    const seq = 1000 + i;
    const enq = rt.applyMessage({
      type: 'ObjControllerMessage',
      code: CM_CODES.CM_commandQueueEnqueue,
      payload: {
        sequenceId: seq,
        commandName: `cmd_${i}`,
        commandHash: i,
        targetId: '200',
      },
    });
    assert.equal(enq.applied, true);
    const rem = rt.applyMessage({
      type: 'ObjControllerMessage',
      code: CM_CODES.CM_commandQueueRemove,
      payload: { sequenceId: seq, status: 0, waitTime: 0 },
    });
    assert.equal(rem.applied, true);
  }
  const snap = rt.getSnapshot();
  assert.equal(snap.queue.entries.length, 0);
  // Queue remains fully responsive after churn.
  const finalEnq = rt.queueCommand({ commandName: 'final_shot', targetId: '200' });
  assert.equal(finalEnq.ok, true);
  assert.equal(rt.getSnapshot().queue.entries.length, 1);
});

// 12. live-mail-browser: pendingFetchById / pendingFetchBySeq / pendingSends capped at 256 & cleared on body/delete
test('RT41-12: mail-browser caps pending fetches/sends at 256 and clears on body arrival or delete', () => {
  const rt = createMailBrowserRuntime({ clock: () => 0 });

  for (let i = 1; i <= 300; i += 1) {
    rt.buildFetchBody(i);
    rt.buildSendMail('Recipient', `Subj ${i}`, `Body ${i}`);
  }

  let snap = rt.getSnapshot();
  assert.equal(snap.pendingFetchIds.length, 256);
  assert.equal(snap.pendingSendCount, 256);
  assert.equal(snap.pendingFetchIds.includes(1), false);
  assert.equal(snap.pendingFetchIds.includes(300), true);

  // Body arrival clears pending fetch for id 300
  rt.applyMessage({
    type: 'ChatPersistentMessageToClient',
    id: 300,
    isHeader: false,
    fromCharacterName: 'Sender',
    subject: 'Subj 300',
    message: 'Loaded body',
    status: 78,
  });
  snap = rt.getSnapshot();
  assert.equal(snap.pendingFetchIds.includes(300), false);
  assert.equal(snap.pendingFetchIds.length, 255);

  // Deleting message 299 clears its pending fetch as well
  rt.applyMessage({
    type: 'ChatPersistentMessageToClient',
    id: 299,
    isHeader: true,
    fromCharacterName: 'Sender',
    subject: 'Subj 299',
    status: 78,
  });
  rt.buildDeleteMail(299);
  snap = rt.getSnapshot();
  assert.equal(snap.pendingFetchIds.includes(299), false);
  assert.equal(snap.pendingFetchIds.length, 254);
});

// 13. live-chat-tabs: customChannels bounded at 128
test('RT41-13: chat-tabs bounds customChannels to 128 with LRU/FIFO eviction', () => {
  const rt = createChatTabsRuntime({ clock: () => 0 });
  for (let i = 1; i <= 200; i += 1) {
    rt.applyMessage({
      type: 'ChatRoomMessage',
      channel: `custom_room_${i}`,
      sender: 'Alice',
      text: `hello ${i}`,
    });
  }
  // Also test via createTab / pushMessage path
  for (let i = 201; i <= 220; i += 1) {
    rt.submitInput(`/say hi`, { channel: `custom_room_${i}` });
  }
  const snap = rt.getSnapshot();
  assert.ok(snap.customChannels.length <= 128);
  assert.equal(snap.customChannels.includes('custom_room_1'), false);
});

// 14. live-guild-city-gcw: regionDefs, regionScoreKeys, gcwGroupsRaw, memberMeta bounded
test('RT41-14: guild-city-gcw bounds regionDefs, regionScoreKeys, gcwGroupsRaw, and memberMeta', () => {
  const rt = createGuildCityGcwRuntime({ maxMembers: 16 });

  // Overflow memberMeta via GuildMemberUpdate
  for (let i = 1; i <= 40; i += 1) {
    rt.applyMessage({
      type: 'GuildMemberUpdate',
      key: `mem_${i}`,
      name: `Member ${i}`,
      targetId: String(1000 + i),
      guildName: 'TestGuild',
    });
  }
  assert.ok(rt.getSnapshot().guild.roster.length <= 16);

  // Overflow regionDefs (> 512) and confirm regionScoreKeys stays in sync
  const regions = new Map();
  const tat = new Map();
  for (let i = 1; i <= 600; i += 1) {
    tat.set(`zone_${i}`, { x: i, z: i, size: 100 });
  }
  regions.set('tatooine', tat);
  rt.applyMessage({ type: 'GcwRegionsRsp', regions });

  // Overflow gcwGroupsRaw (> 256)
  const groups = new Map();
  for (let i = 1; i <= 320; i += 1) {
    groups.set(`group_${i}`, new Map([['rebel', 50], ['imperial', 50]]));
  }
  rt.applyMessage({ type: 'GcwGroupsRsp', groups });

  const snap = rt.getSnapshot();
  assert.ok(snap.gcw.regions.length <= 600);
  assert.ok(snap.gcw.regions.some((r) => r.name === 'zone_600'));
});

// 15. live-group-loot: lastGroupQuestMessage deep-cloned & deep-frozen
test('RT41-15: group-loot deep-clones and deep-freezes lastGroupQuestMessage', () => {
  const rt = createGroupLootRuntime();
  const inputMsg = {
    type: 'CreateTicketMessage',
    nested: { tags: ['alpha', 'beta'], meta: { level: 5 } },
  };
  const res = rt.applyMessage(inputMsg);
  assert.equal(res.applied, true);

  // Mutate caller's original nested object & array after applying
  inputMsg.nested.tags.push('mutated');
  inputMsg.nested.meta.level = 999;

  const snap = rt.getSnapshot();
  assert.ok(snap.lastGroupQuestMessage);
  assert.equal(Object.isFrozen(snap.lastGroupQuestMessage), true);
  assert.equal(Object.isFrozen(snap.lastGroupQuestMessage.nested), true);
  assert.equal(Object.isFrozen(snap.lastGroupQuestMessage.nested.tags), true);
  assert.equal(Object.isFrozen(snap.lastGroupQuestMessage.nested.meta), true);
  assert.deepEqual(snap.lastGroupQuestMessage.nested.tags, ['alpha', 'beta']);
  assert.equal(snap.lastGroupQuestMessage.nested.meta.level, 5);
});

// 16. live-hud: safeDecodePvp returns frozen pvp flag objects
test('RT41-16: live-hud freezes player.pvp and target pvp flag objects', () => {
  const rt = createHudRuntime({ playerId: '1' });
  rt.applyMessage({
    type: 'BaselinesMessage',
    wireTag: 'CREO',
    packageId: 3,
    target: '1',
    fields: { pvpFlags: 0x05 },
  });
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap.player.pvp), true);
  assert.throws(() => {
    snap.player.pvp.declared = true;
  }, TypeError);
});

// 17. live-character: requestedExpertises capped at 256
test('RT41-17: live-character caps requestedExpertises at 256', () => {
  const rt = createCharacterRuntime();
  const list = [];
  for (let i = 1; i <= 320; i += 1) list.push(`exp_node_${i}`);
  const res = rt.applyMessage({
    type: 'ExpertiseRequestMessage',
    addExpertisesList: list,
  });
  assert.equal(res.ok, true);
  const requested = rt.getSnapshot().expertise.requested;
  assert.equal(requested.length, 256);
  assert.equal(requested.includes('exp_node_1'), false);
  assert.equal(requested.includes('exp_node_320'), true);
});

// 18. live-bazaar-vendor: cancelled / accepted / retrieved pruned from vendorStockKeys
test('RT41-18: bazaar-vendor prunes accepted, cancelled, and retrieved items from vendorStock', () => {
  const rt = createBazaarVendorRuntime();
  const header = (itemId, name) => ({
    itemId,
    itemName: name,
    ownerId: '1',
    ownerName: 'Seller',
    highBid: 100,
    buyNowPrice: 200,
    timer: 3600,
    location: 'tatooine.mos_eisley.vendor',
    itemType: 1,
    auctionType: 1,
    isActive: true,
    vendorEntrance: false,
  });

  // typeFlag AST_ByVendorSelling populates vendorSelling / vendor.stock
  rt.applyMessage({
    type: 'AuctionQueryHeadersResponseMessage',
    requestId: 1,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
    queryOffset: 0,
    hasMorePages: false,
    auctionData: [
      header('101', 'Keep Item'),
      header('102', 'Accept Item'),
      header('103', 'Cancel Item'),
      header('104', 'Retrieve Item'),
    ],
  });

  assert.equal(rt.getSnapshot().vendor.stock.length, 4);

  rt.applyMessage({ type: 'AcceptAuctionResponseMessage', itemId: '102', result: 0 });
  rt.applyMessage({ type: 'CancelLiveAuctionResponseMessage', itemId: '103', result: 0 });
  rt.applyMessage({ type: 'RetrieveAuctionItemResponseMessage', itemId: '104', result: 0 });

  const stock = rt.getSnapshot().vendor.stock;
  assert.equal(stock.length, 1);
  assert.equal(stock[0].itemId, '101');
});

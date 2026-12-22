// Regression tests for Wave 5 emit/notify isolation, subscriber caps, and
// module-specific RT-54..57 fixes across 21 live parity runtimes.
// Run with: node --test test/w5-emit-caps-rt54-57.test.js

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BAZAAR_PRICE_TRACKER_LIMITS,
  createBazaarPriceTrackerRuntime,
} from '../lib/parity/live-bazaar-price-tracker.js';
import {
  DROID_MODULE_LIMITS,
  createDroidModuleProgrammingRuntime,
} from '../lib/parity/live-droid-module-programming.js';
import { createExpertiseBuilderRuntime } from '../lib/parity/live-expertise-builder.js';
import {
  LFG_COMMUNITY_LIMITS,
  createLfgCommunitySearchRuntime,
} from '../lib/parity/live-lfg-community-search.js';
import { createMacrosHotbarsRuntime } from '../lib/parity/live-macros-hotbars.js';
import {
  MINIMAP_LIMITS,
  createMinimapRuntime,
} from '../lib/parity/live-minimap-canvas.js';
import { createMissionTerminalRuntime } from '../lib/parity/live-mission-terminal.js';
import {
  MOUNTS_VEHICLES_LIMITS,
  createMountsVehiclesRuntime,
} from '../lib/parity/live-mounts-vehicles.js';
import { createNpcConversationRuntime } from '../lib/parity/live-npc-conversation.js';
import { createOptionsKeybindsRuntime } from '../lib/parity/live-options-keybinds.js';
import { createProjectilesEventsRuntime } from '../lib/parity/live-projectiles-events.js';
import {
  RADIAL_CONTEXT_LIMITS,
  createRadialContextRuntime,
} from '../lib/parity/live-radial-context.js';
import { createSessionLifecycleRuntime } from '../lib/parity/live-session-lifecycle.js';
import {
  SPACE_CHASSIS_PAINT_LIMITS,
  createSpaceChassisPaintRuntime,
} from '../lib/parity/live-space-chassis-paint.js';
import {
  DOCK_LIMITS,
  createSpaceStationDockRuntime,
} from '../lib/parity/live-space-station-dock.js';
import {
  SUI_ENGINE_LIMITS,
  createSuiFormsEngineRuntime,
} from '../lib/parity/live-sui-forms-engine.js';
import { createWorldClockRegionsRuntime } from '../lib/parity/live-world-clock-regions.js';
import {
  MUSEUM_LIMITS,
  createMuseumCuratorDisplaysRuntime,
} from '../lib/parity/live-museum-curator-displays.js';
import {
  MERCHANT_BARKER_LIMITS,
  createMerchantTentBarkerRuntime,
} from '../lib/parity/live-merchant-tent-barker.js';
import {
  GUILD_SPONSOR_MENTOR_LIMITS,
  createGuildSponsorMentorRuntime,
} from '../lib/parity/live-guild-sponsor-mentor.js';
import {
  DIPLOMACY_LIMITS,
  createGuildWarDiplomacyRuntime,
} from '../lib/parity/live-guild-war-diplomacy.js';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
  encodeObjectMenuRequest,
} from '../lib/parity/controller-messages.js';
import { encodeStartNpcConversation } from '../lib/parity/controller-wave2.js';
import { encodeCharacterMatchRetrieved } from '../lib/parity/controller-wave7.js';
import { encodeSuiUpdatePageMessage } from '../lib/parity/core-world-messages.js';

const RUNTIMES = [
  {
    name: 'bazaar-price-tracker',
    cap: BAZAAR_PRICE_TRACKER_LIMITS.maxSubscribers,
    create: () => createBazaarPriceTrackerRuntime({ clock: () => 1000 }),
  },
  {
    name: 'droid-module-programming',
    cap: DROID_MODULE_LIMITS.maxSubscribers,
    create: () => createDroidModuleProgrammingRuntime({ clock: () => 1000 }),
  },
  {
    name: 'expertise-builder',
    cap: 64,
    create: () => createExpertiseBuilderRuntime({ clock: () => 1000 }),
  },
  {
    name: 'lfg-community-search',
    cap: LFG_COMMUNITY_LIMITS.maxSubscribers,
    create: () => createLfgCommunitySearchRuntime({ clock: () => 1000 }),
  },
  {
    name: 'macros-hotbars',
    cap: 64,
    create: () => createMacrosHotbarsRuntime({ clock: () => 1000 }),
  },
  {
    name: 'minimap-canvas',
    cap: MINIMAP_LIMITS.maxSubscribers,
    create: () => createMinimapRuntime({ clock: () => 1000 }),
  },
  {
    name: 'mission-terminal',
    cap: 64,
    create: () => createMissionTerminalRuntime({ clock: () => 1000 }),
  },
  {
    name: 'mounts-vehicles',
    cap: MOUNTS_VEHICLES_LIMITS.maxSubscribers,
    create: () => createMountsVehiclesRuntime({ clock: () => 1000 }),
  },
  {
    name: 'npc-conversation',
    cap: 64,
    create: () => createNpcConversationRuntime({ clock: () => 1000 }),
  },
  {
    name: 'options-keybinds',
    cap: 64,
    create: () => createOptionsKeybindsRuntime({ clock: () => 1000 }),
  },
  {
    name: 'projectiles-events',
    cap: 64,
    create: () => createProjectilesEventsRuntime({ clock: () => 1000 }),
  },
  {
    name: 'radial-context',
    cap: RADIAL_CONTEXT_LIMITS.MAX_SUBSCRIBERS,
    create: () => createRadialContextRuntime({ clock: () => 1000 }),
  },
  {
    name: 'session-lifecycle',
    cap: 64,
    create: () => createSessionLifecycleRuntime({ clock: () => 1000 }),
  },
  {
    name: 'space-chassis-paint',
    cap: SPACE_CHASSIS_PAINT_LIMITS.maxSubscribers,
    create: () => createSpaceChassisPaintRuntime({ clock: () => 1000 }),
  },
  {
    name: 'space-station-dock',
    cap: DOCK_LIMITS.maxSubscribers,
    create: () => createSpaceStationDockRuntime({ clock: () => 1000 }),
  },
  {
    name: 'sui-forms-engine',
    cap: SUI_ENGINE_LIMITS.maxSubscribers,
    create: () => createSuiFormsEngineRuntime({ clock: () => 1000 }),
  },
  {
    name: 'world-clock-regions',
    cap: 64,
    create: () => createWorldClockRegionsRuntime({ clock: () => 1000 }),
  },
  {
    name: 'museum-curator-displays',
    cap: MUSEUM_LIMITS.maxSubscribers,
    create: () => createMuseumCuratorDisplaysRuntime({ clock: () => 1000 }),
  },
  {
    name: 'merchant-tent-barker',
    cap: MERCHANT_BARKER_LIMITS.maxSubscribers,
    create: () => createMerchantTentBarkerRuntime({ clock: () => 1000 }),
  },
  {
    name: 'guild-sponsor-mentor',
    cap: GUILD_SPONSOR_MENTOR_LIMITS.maxSubscribers,
    create: () => createGuildSponsorMentorRuntime({ clock: () => 1000 }),
  },
  {
    name: 'guild-war-diplomacy',
    cap: DIPLOMACY_LIMITS.defaultMaxSubscribers,
    create: () => createGuildWarDiplomacyRuntime({ clock: () => 1000 }),
  },
];

for (const entry of RUNTIMES) {
  test(`${entry.name}: isolates throwing listeners and snapshots Set during emit`, () => {
    const rt = entry.create();
    let goodCalls = 0;
    let lateCalls = 0;
    let addedLate = false;
    let unsubLate = () => {};

    const unsubBad = rt.subscribe(() => {
      throw new Error(`${entry.name} listener failure`);
    });
    const unsubMutator = rt.subscribe(() => {
      if (!addedLate) {
        addedLate = true;
        unsubLate = rt.subscribe(() => {
          lateCalls += 1;
        });
      }
    });
    const unsubGood = rt.subscribe(() => {
      goodCalls += 1;
    });

    assert.doesNotThrow(() => rt.reset());
    assert.equal(goodCalls, 1);
    assert.equal(lateCalls, 0, 'newly-added listener must not fire in the same emit cycle');

    assert.doesNotThrow(() => rt.reset());
    assert.equal(goodCalls, 2);
    assert.equal(lateCalls, 1, 'newly-added listener fires on the next emit cycle');

    unsubBad();
    unsubMutator();
    unsubGood();
    unsubLate();
  });

  test(`${entry.name}: caps subscribe() at ${entry.cap} and allows re-subscribe of existing listener`, () => {
    const rt = entry.create();
    const fns = [];
    const unsubs = [];
    for (let i = 0; i < entry.cap; i += 1) {
      let count = 0;
      const fn = () => {
        count += 1;
      };
      fn.getCount = () => count;
      fns.push(fn);
      unsubs.push(rt.subscribe(fn));
    }

    // Re-registering an already-subscribed listener while at cap must succeed.
    let reSubUnsub;
    assert.doesNotThrow(() => {
      reSubUnsub = rt.subscribe(fns[0]);
    });
    assert.equal(typeof reSubUnsub, 'function');

    // A brand-new listener beyond the cap must not be registered.
    let overflowCalls = 0;
    const overflowFn = () => {
      overflowCalls += 1;
    };
    let rejected = false;
    let overflowUnsub = () => {};
    try {
      overflowUnsub = rt.subscribe(overflowFn);
    } catch (err) {
      assert.ok(err instanceof RangeError, `expected RangeError, got ${err}`);
      rejected = true;
    }

    rt.reset();
    assert.equal(overflowCalls, 0, `overflow listener must not be called (rejected=${rejected})`);
    assert.equal(fns[0].getCount(), 1, 'existing listener must still fire exactly once');

    // Unsubscribing one slot frees space for the new listener.
    unsubs[entry.cap - 1]();
    overflowUnsub();
    const freedUnsub = rt.subscribe(overflowFn);
    rt.reset();
    assert.equal(overflowCalls, 1, 'listener must be accepted after freeing a slot');

    freedUnsub();
    for (let i = 0; i < unsubs.length - 1; i += 1) {
      unsubs[i]();
    }
    reSubUnsub();
  });
}

test('RT54: live-droid-module-programming preserves cooldowns across rebuildCommandModel', () => {
  let now = 1000;
  const rt = createDroidModuleProgrammingRuntime({ clock: () => now });
  rt.tick(now);

  // Install a module that grants extra command slots so slot_01 survives then gets trimmed cleanly.
  const modRes = rt.installModule(0, { type: 'medical', cooldownMs: 5000 });
  assert.equal(modRes.ok, true);
  assert.equal(rt.programCommand(0, 'follow me').ok, true);
  const before = rt.getSnapshot();
  assert.equal(before.commands.length, 1);

  // Removing the module triggers rebuildCommandModel() without losing command metadata or breaking cooldown fields.
  const rmRes = rt.removeModule(0);
  assert.equal(rmRes.ok, true);
  const after = rt.getSnapshot();
  assert.ok(Array.isArray(after.commands));
  assert.equal(after.commands[0].cooldownMs, 2000);
  assert.equal(typeof after.commands[0].remainingMs, 'number');
  assert.equal(after.commands[0].ready, true);
});

test('RT55: live-lfg-community-search bumps packetsApplied only after applyMessage succeeds', () => {
  const rt = createLfgCommunitySearchRuntime({ clock: () => 1000 });
  const payload = encodeCharacterMatchRetrieved({
    matchingCharacterData: [
      {
        characterId: 1001n,
        characterName: 'Ahsoka',
        species: 2,
        profession: 7,
        level: 85,
        faction: 1,
        guildName: 'Fulcrum',
        guildAbbrev: 'FLC',
        groupId: 9001n,
        locationPlanet: 'Naboo',
        locationRegion: 'Theed',
        locationPlayerCity: '',
        ctsSourceGalaxy: ['Corellia'],
        characterInterests: { numInUseBytes: 1, numInUseBits: 4, bytes: [0b00000011] },
      },
    ],
    matchingCharacterBiography: [],
    matchingCharacterGroup: [],
    hasMoreMatches: false,
  });
  const pkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code: 487,
    target: 1001n,
    value: 0,
    rawPayload: payload,
  });
  const res = rt.applyPacket(pkt);
  assert.equal(res.ok, true);
  assert.equal(res.applied, true);
  assert.equal(rt.getSnapshot().stats.packetsApplied, 1);
});

test('RT55: live-npc-conversation applyPacket notifies exactly once (no double notify)', () => {
  const rt = createNpcConversationRuntime({ clock: () => 1000 });
  let notifications = 0;
  rt.subscribe(() => {
    notifications += 1;
  });

  const payload = encodeStartNpcConversation({
    npcId: 5001n,
    starter: 1,
    conversationName: 'conversation/greeter',
    appearanceOverrideTemplateCrc: 0x12345678,
  });
  const pkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code: 221,
    target: 5001n,
    value: 0,
    rawPayload: payload,
  });

  const res = rt.applyPacket(pkt, { now: 1000 });
  assert.equal(res.ok, true);
  assert.equal(notifications, 1, 'applyPacket must notify exactly once');
});

test('RT56: live-radial-context bumps packetsApplied only when applyMessage applies', () => {
  const rt = createRadialContextRuntime({ clock: () => 1000 });
  // Build a CM_objectMenuResponse packet with targetId '0' (valid wire encoding, rejected by runtime).
  const body = encodeObjectMenuRequest({
    targetId: '0',
    requestorId: '1001',
    entries: [],
    sequence: 1,
  });
  const pkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code: 327,
    target: 1001n,
    value: 0,
    rawPayload: body,
  });
  const res = rt.applyPacket(pkt);
  const snap = rt.getSnapshot();
  if (res.applied) {
    assert.equal(snap.stats.packetsApplied, 1);
  } else {
    assert.equal(snap.stats.packetsApplied, 0);
    assert.ok(snap.stats.packetsRejected >= 1);
  }
});

test('RT56: live-sui-forms-engine bumps packetCount only when packet applies', () => {
  const rt = createSuiFormsEngineRuntime({ clock: () => 1000 });
  // Update for a missing page returns { applied: false, missing: true }.
  const missingUpd = rt.applyPacket(encodeSuiUpdatePageMessage({
    pageId: 99999,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));
  assert.equal(missingUpd.applied, false);
  assert.equal(rt.getSnapshot().packetCount, 0, 'unapplied packet must not increment packetCount');

  // Unsupported ObjControllerMessage code must not increment packetCount.
  const unsupportedCtrl = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code: 9999,
    target: 1n,
    value: 0,
    rawPayload: new Uint8Array(0),
  });
  const ignoredRes = rt.applyPacket(unsupportedCtrl);
  assert.equal(ignoredRes.applied, false);
  assert.equal(rt.getSnapshot().packetCount, 0, 'ignored ObjControllerMessage must not increment packetCount');
});

test('RT56: live-world-clock-regions tick() routes through notify() with error isolation', () => {
  const rt = createWorldClockRegionsRuntime({ clock: () => 1000 });
  let goodCalls = 0;
  rt.subscribe(() => {
    throw new Error('tick listener failure');
  });
  rt.subscribe(() => {
    goodCalls += 1;
  });

  rt.tick(1000);
  assert.doesNotThrow(() => rt.tick(2000));
  assert.equal(goodCalls, 1, 'good listener must still receive tick notification after throwing sibling');
});

test('RT57: live-guild-war-diplomacy rejects 1e18 msg.nowMs and tick(1e18) without poisoning lastNowMs', () => {
  let now = 5_000;
  const rt = createGuildWarDiplomacyRuntime({ clock: () => now });
  assert.equal(rt.getSnapshot().nowMs, 5_000);

  // Poison attempt via applyMessage with nowMs = 1e18.
  rt.applyMessage({
    type: 'GuildResponseMessage',
    guildName: 'Test Guild',
    guildTag: 'TST',
    nowMs: 1e18,
  });
  assert.equal(rt.getSnapshot().nowMs, 5_000, '1e18 msg.nowMs must not poison lastNowMs');

  // Poison attempt via direct tick(1e18).
  rt.tick(1e18);
  assert.equal(rt.getSnapshot().nowMs, 5_000, '1e18 tick(nowMs) must not poison lastNowMs');

  // Normal monotonic advance still works afterward.
  now = 7_500;
  rt.tick(now);
  assert.equal(rt.getSnapshot().nowMs, 7_500);
});

// Adversarial fuzz test suite for the 17 Tier-3B public/parity-*.js UI panels.
// Exercises every panel across {}, [null], [undefined], [42], 'bad', 123, NaN, Infinity
// (both as top-level snapshots and inside array/object container fields), clicks through
// all tabs so every render path executes, checks targeted edge cases, and verifies destroy().
import test from 'node:test';
import assert from 'node:assert/strict';

import { mountCityShuttleportSchedulePanel } from '../public/parity-city-shuttleport-schedule.js';
import { mountDroidPetPanel } from '../public/parity-droid-pet.js';
import { mountExpertiseBuilderPanel } from '../public/parity-expertise-builder.js';
import { mountGcwPerkVendorPanel } from '../public/parity-gcw-perk-vendor.js';
import { mountGroupLootPanel } from '../public/parity-group-loot.js';
import { mountGuildRaffleLedgerPanel } from '../public/parity-guild-raffle-ledger.js';
import { mountHeroicInstanceLockoutsPanel } from '../public/parity-heroic-instance-lockouts.js';
import { mountIncubatorBeastPanel } from '../public/parity-incubator-beast.js';
import { mountJediLightsaberCraftingPanel } from '../public/parity-jedi-lightsaber-crafting.js';
import { mountQuestTrackerPanel } from '../public/parity-quest-tracker.js';
import { mountRoadmapRewardsTrackPanel } from '../public/parity-roadmap-rewards-track.js';
import { mountSpaceDutyMissionsPanel } from '../public/parity-space-duty-missions.js';
import { mountSpaceNebulaHazardsPanel } from '../public/parity-space-nebula-hazards.js';
import { mountBazaarVendorPanel } from '../public/parity-bazaar-vendor.js';
import { mountDatapadPcdManagerPanel } from '../public/parity-datapad-pcd-manager.js';
import { mountExamineTooltipPanel } from '../public/parity-examine-tooltip.js';
import { mountFactionPerkRequisitionsPanel } from '../public/parity-faction-perk-requisitions.js';

function makeMockDom() {
  class MockElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.placeholder = '';
      this.min = '';
      this.max = '';
      this.checked = false;
      this.selected = false;
      this.disabled = false;
      this.hidden = false;
      this.dataset = {};
      this.style = {};
      this.attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    setAttribute(name, value) {
      const str = String(value);
      this.attrs.set(name, str);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = str;
      }
    }

    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }

    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && child.parentNode !== this && typeof child.parentNode.removeChild === 'function') {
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

    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }

    contains(node) {
      if (node === this) return true;
      for (const child of this.children) {
        if (child === node || (typeof child.contains === 'function' && child.contains(node))) return true;
      }
      return false;
    }

    remove() {
      if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
        this.parentNode.removeChild(this);
      }
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }

    dispatchEvent(type) {
      const list = [...(this.listeners.get(type) ?? [])];
      for (const fn of list) fn({ type, target: this, preventDefault() {} });
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  const container = doc.createElement('div');
  return { doc, container };
}

function collectNodes(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
  }
  return out;
}

function collectText(root) {
  let text = root.textContent || '';
  for (const child of root.children ?? []) {
    text += ` ${collectText(child)}`;
  }
  return text;
}

function clickAllTabs(el) {
  const tabs = collectNodes(el, (n) => n.getAttribute('role') === 'tab' || n.dataset?.role === 'tab-button');
  for (const tab of tabs) {
    tab.dispatchEvent('click');
  }
}

const TOP_LEVEL_FUZZ_VALUES = [
  {},
  [null],
  [undefined],
  [42],
  'bad',
  123,
  NaN,
  Infinity,
  null,
  undefined,
];

const BAD_ARRAY_ENTRIES = [null, undefined, 42, 'bad', 123, NaN, Infinity, []];
const BAD_CONTAINERS = [null, undefined, [null], [undefined], [42], 'bad', 123, NaN, Infinity];

function makeRuntime(initialSnapshot = {}) {
  let snap = initialSnapshot;
  const subs = new Set();
  return {
    getSnapshot() {
      return snap;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    setSnapshot(next) {
      snap = next;
      for (const fn of subs) fn(next);
    },
  };
}

const PANEL_SPECS = [
  {
    name: 'city-shuttleport-schedule',
    mount: mountCityShuttleportSchedulePanel,
    arrayKeys: ['planets', 'ports', 'tickets'],
    objKeys: ['counts', 'totals'],
    nestedFuzz: (bad) => ({
      planets: bad,
      ports: [{ id: 'p1', name: 'Port', planet: 'tat', schedule: bad }, ...BAD_ARRAY_ENTRIES],
      tickets: [{ id: 't1', status: bad }, ...BAD_ARRAY_ENTRIES],
      counts: bad,
      totals: bad,
      nowMs: bad,
    }),
  },
  {
    name: 'droid-pet',
    mount: mountDroidPetPanel,
    arrayKeys: ['companions', 'commands'],
    objKeys: ['selected', 'lastError'],
    nestedFuzz: (bad) => ({
      companions: [
        { id: 'c1', name: 'R2', kind: 'droid', mode: 'follow', health: bad, maxHealth: bad, condition: bad, maxHitPoints: bad, trainedCommands: bad },
        ...BAD_ARRAY_ENTRIES,
      ],
      selected: { id: 'c1', trainedCommands: [{ slot: 'f', phrase: 'go', remainingMs: bad }, ...BAD_ARRAY_ENTRIES] },
      commands: bad,
      lastError: bad,
    }),
  },
  {
    name: 'expertise-builder',
    mount: mountExpertiseBuilderPanel,
    arrayKeys: ['trees', 'tracks'],
    objKeys: ['activeTree', 'roadmap', 'skillMods', 'plan', 'points', 'character'],
    nestedFuzz: (bad) => ({
      trees: [{ id: 't1', label: 'T1', spentPoints: bad }, ...BAD_ARRAY_ENTRIES],
      activeTree: {
        nodes: [
          { id: 'n1', label: 'N1', tier: bad, prereqs: bad, skillModEntries: bad },
          { id: 'n2', label: 'N2', tier: 1, prereqs: BAD_ARRAY_ENTRIES, skillModEntries: BAD_ARRAY_ENTRIES },
          ...BAD_ARRAY_ENTRIES,
        ],
      },
      tracks: BAD_ARRAY_ENTRIES,
      roadmap: { milestones: bad, progressRatio: bad, plannedLevel: bad },
      skillMods: { entries: bad },
      plan: { committedExpertises: bad, hasCycle: false },
      points: bad,
      character: { skills: bad },
    }),
  },
  {
    name: 'gcw-perk-vendor',
    mount: mountGcwPerkVendorPanel,
    arrayKeys: ['categories', 'filteredCatalog', 'purchases'],
    objKeys: ['categoryLabels', 'profile', 'lastAction', 'stats'],
    nestedFuzz: (bad) => ({
      categories: BAD_ARRAY_ENTRIES,
      categoryLabels: bad,
      filteredCatalog: [{ id: 'p1', category: bad, ineligibleReason: bad, eligible: false }, ...BAD_ARRAY_ENTRIES],
      purchases: [{ purchaseId: 'tx1', category: bad, faction: bad }, ...BAD_ARRAY_ENTRIES],
      profile: bad,
      lastAction: bad,
    }),
  },
  {
    name: 'group-loot',
    mount: mountGroupLootPanel,
    arrayKeys: ['members', 'lotteries'],
    objKeys: [],
    nestedFuzz: (bad) => ({
      members: BAD_ARRAY_ENTRIES,
      lotteries: [
        { containerId: 'l1', remainingMs: bad, items: BAD_ARRAY_ENTRIES },
        { containerId: 'l2', items: bad },
        ...BAD_ARRAY_ENTRIES,
      ],
      lootRule: bad,
      lootCode: bad,
    }),
  },
  {
    name: 'guild-raffle-ledger',
    mount: mountGuildRaffleLedgerPanel,
    arrayKeys: ['raffles', 'ledger'],
    objKeys: ['treasury'],
    nestedFuzz: (bad) => ({
      treasury: bad,
      raffles: [
        { id: 'r1', title: 'R', status: 'open', remainingMs: bad, buyers: BAD_ARRAY_ENTRIES },
        { id: 'r2', title: 'R2', status: bad, remainingMs: bad, buyers: bad },
        ...BAD_ARRAY_ENTRIES,
      ],
      ledger: BAD_ARRAY_ENTRIES,
    }),
  },
  {
    name: 'heroic-instance-lockouts',
    mount: mountHeroicInstanceLockoutsPanel,
    arrayKeys: ['instances'],
    objKeys: ['activeRun', 'tokenLedger'],
    nestedFuzz: (bad) => ({
      instances: [{ id: 'i1', lockout: bad }, ...BAD_ARRAY_ENTRIES],
      activeRun: {
        name: 'Run',
        status: 'active',
        phaseIndex: bad,
        totalPhases: 2,
        readiness: { issues: bad },
        objectives: [{ id: 'o1', phase: bad }, ...BAD_ARRAY_ENTRIES],
        bosses: [{ id: 'b1', phase: bad, mechanics: bad }, ...BAD_ARRAY_ENTRIES],
        alerts: BAD_ARRAY_ENTRIES,
      },
      tokenLedger: {
        totalTokens: bad,
        totals: BAD_ARRAY_ENTRIES,
        entries: BAD_ARRAY_ENTRIES,
      },
    }),
  },
  {
    name: 'incubator-beast',
    mount: mountIncubatorBeastPanel,
    arrayKeys: ['history', 'roster'],
    objKeys: ['session', 'slots', 'metrics', 'attributes', 'mutation', 'selectedBeast'],
    nestedFuzz: (bad) => ({
      session: bad,
      slots: { dna: bad, hydrolase: bad, isomerase: bad, lyase: bad },
      metrics: bad,
      attributes: { initial: bad, allocated: bad, enzymeBonus: bad, total: bad },
      mutation: { predictedStats: bad, predictedTraits: BAD_ARRAY_ENTRIES },
      history: BAD_ARRAY_ENTRIES,
      roster: BAD_ARRAY_ENTRIES,
      selectedBeast: { name: 'Beast', gauges: bad },
    }),
  },
  {
    name: 'jedi-lightsaber-crafting',
    mount: mountJediLightsaberCraftingPanel,
    arrayKeys: ['inventory'],
    objKeys: ['hilt', 'slots', 'stats'],
    nestedFuzz: (bad) => ({
      hilt: bad,
      slots: {
        color: { crystal: bad },
        power: [{ index: bad, unlocked: true, crystal: bad }, ...BAD_ARRAY_ENTRIES],
      },
      inventory: BAD_ARRAY_ENTRIES,
      stats: { weao: bad, durability: bad, slotCounts: bad },
    }),
  },
  {
    name: 'quest-tracker',
    mount: mountQuestTrackerPanel,
    arrayKeys: ['activeQuests', 'activeMissions', 'completedQuests', 'pinnedObjectives'],
    objKeys: ['rewards', 'missionBrowser'],
    nestedFuzz: (bad) => ({
      rewards: bad,
      activeQuests: [{ id: 'q1', tasks: BAD_ARRAY_ENTRIES }, ...BAD_ARRAY_ENTRIES],
      activeMissions: BAD_ARRAY_ENTRIES,
      completedQuests: [{ id: 'q2', tasks: bad }, ...BAD_ARRAY_ENTRIES],
      missionBrowser: { listings: BAD_ARRAY_ENTRIES },
      pinnedObjectives: [{ id: 'p1', tasks: BAD_ARRAY_ENTRIES }, ...BAD_ARRAY_ENTRIES],
    }),
  },
  {
    name: 'roadmap-rewards-track',
    mount: mountRoadmapRewardsTrackPanel,
    arrayKeys: ['professions', 'milestones', 'rewards', 'respecHistory'],
    objKeys: ['milestoneSummary'],
    nestedFuzz: (bad) => ({
      professions: BAD_ARRAY_ENTRIES,
      milestones: BAD_ARRAY_ENTRIES,
      rewards: BAD_ARRAY_ENTRIES,
      respecHistory: BAD_ARRAY_ENTRIES,
      milestoneSummary: bad,
      levelProgressRatio: bad,
    }),
  },
  {
    name: 'space-duty-missions',
    mount: mountSpaceDutyMissionsPanel,
    arrayKeys: ['missionCatalog', 'zones', 'payoutHistory'],
    objKeys: ['activeDuty', 'totals'],
    nestedFuzz: (bad) => ({
      status: bad,
      missionCatalog: BAD_ARRAY_ENTRIES,
      zones: BAD_ARRAY_ENTRIES,
      activeDuty: {
        currentTier: bad,
        tierInfo: bad,
        hullPct: bad,
        waveHistory: BAD_ARRAY_ENTRIES,
      },
      payoutHistory: BAD_ARRAY_ENTRIES,
      totals: bad,
    }),
  },
  {
    name: 'space-nebula-hazards',
    mount: mountSpaceNebulaHazardsPanel,
    arrayKeys: ['zones', 'log'],
    objKeys: ['warning', 'activeZone', 'ship', 'totals'],
    nestedFuzz: (bad) => ({
      warning: bad,
      activeZone: bad,
      ship: bad,
      totals: bad,
      zones: BAD_ARRAY_ENTRIES,
      log: BAD_ARRAY_ENTRIES,
    }),
  },
  {
    name: 'bazaar-vendor',
    mount: mountBazaarVendorPanel,
    arrayKeys: [],
    objKeys: ['vendor', 'pageView', 'selectedListing'],
    nestedFuzz: (bad) => ({
      vendor: { ownership: bad },
      pageView: { items: BAD_ARRAY_ENTRIES },
      selectedListing: { name: 'Item', details: { propertyList: BAD_ARRAY_ENTRIES } },
    }),
  },
  {
    name: 'datapad-pcd-manager',
    mount: mountDatapadPcdManagerPanel,
    arrayKeys: ['items'],
    objKeys: ['lastError'],
    nestedFuzz: (bad) => ({
      items: BAD_ARRAY_ENTRIES,
      lastError: bad,
      capacity: bad,
      usedSlots: bad,
    }),
  },
  {
    name: 'examine-tooltip',
    mount: mountExamineTooltipPanel,
    arrayKeys: ['windows'],
    objKeys: ['stats', 'tooltip'],
    nestedFuzz: (bad) => ({
      windows: [
        {
          id: 'w1',
          rows: [{ key: 'dmg', label: 'Dmg', value: '10' }, ...BAD_ARRAY_ENTRIES],
          compare: { byKey: { dmg: bad } },
        },
        ...BAD_ARRAY_ENTRIES,
      ],
      compareTargetId: 'w0',
      stats: bad,
      tooltip: {
        visible: true,
        anchor: bad,
        lines: BAD_ARRAY_ENTRIES,
        compareCounts: bad,
      },
    }),
  },
  {
    name: 'faction-perk-requisitions',
    mount: mountFactionPerkRequisitionsPanel,
    arrayKeys: ['catalog', 'ledger'],
    objKeys: ['quota', 'ledgerTotals'],
    nestedFuzz: (bad) => ({
      faction: bad,
      aligned: true,
      catalog: BAD_ARRAY_ENTRIES,
      quota: { entries: BAD_ARRAY_ENTRIES },
      ledgerTotals: bad,
      ledger: BAD_ARRAY_ENTRIES,
    }),
  },
];

test('W3 Tier-3B: all 17 panels survive top-level, container, and nested fuzzing across all tabs and destroy cleanly', () => {
  assert.equal(PANEL_SPECS.length, 17);

  for (const spec of PANEL_SPECS) {
    const { doc, container } = makeMockDom();
    const runtime = makeRuntime({});
    const panel = spec.mount(container, runtime, { document: doc });

    assert.ok(panel && panel.el, `${spec.name}: should return panel handle with el`);
    assert.equal(typeof panel.update, 'function', `${spec.name}: update should be a function`);
    assert.equal(typeof panel.destroy, 'function', `${spec.name}: destroy should be a function`);

    // 1. Top-level fuzz values across all tabs
    for (const val of TOP_LEVEL_FUZZ_VALUES) {
      assert.doesNotThrow(() => panel.update(val), `${spec.name}: update(${String(val)}) threw`);
      assert.doesNotThrow(() => clickAllTabs(panel.el), `${spec.name}: tab click after update(${String(val)}) threw`);
    }

    // 2. Non-array / non-object container fuzzing
    for (const bad of BAD_CONTAINERS) {
      const snap = {};
      for (const k of spec.arrayKeys) snap[k] = bad;
      for (const k of spec.objKeys) snap[k] = bad;
      assert.doesNotThrow(() => panel.update(snap), `${spec.name}: container fuzz threw`);
      assert.doesNotThrow(() => clickAllTabs(panel.el), `${spec.name}: container fuzz tab click threw`);
    }

    // 3. Array entry & nested object fuzzing
    for (const bad of BAD_CONTAINERS) {
      const snap = spec.nestedFuzz(bad);
      assert.doesNotThrow(() => panel.update(snap), `${spec.name}: nested fuzz threw`);
      assert.doesNotThrow(() => clickAllTabs(panel.el), `${spec.name}: nested fuzz tab click threw`);
    }

    // 4. Mount directly on bad runtime initial snapshot
    for (const initial of [{}, [null], [undefined], [42], 'bad', 123, NaN, Infinity]) {
      const freshDom = makeMockDom();
      const freshRt = makeRuntime(initial);
      let mounted = null;
      assert.doesNotThrow(() => {
        mounted = spec.mount(freshDom.container, freshRt, { document: freshDom.doc });
      }, `${spec.name}: mount with initial ${String(initial)} threw`);
      assert.doesNotThrow(() => clickAllTabs(mounted.el), `${spec.name}: tab click with initial ${String(initial)} threw`);
      assert.doesNotThrow(() => mounted.destroy(), `${spec.name}: destroy after initial ${String(initial)} threw`);
    }

    // 5. Destroy is idempotent and stops further updates
    assert.doesNotThrow(() => panel.destroy(), `${spec.name}: destroy() threw`);
    assert.doesNotThrow(() => panel.destroy(), `${spec.name}: second destroy() threw`);
    assert.doesNotThrow(() => panel.update(spec.nestedFuzz(NaN)), `${spec.name}: post-destroy update() threw`);
    assert.equal(container.contains(panel.el), false, `${spec.name}: root should be detached after destroy()`);
  }
});

test('W3 Tier-3B: targeted edge cases preserve valid rendering and guard non-finite values', () => {
  // city-shuttleport-schedule: missing/invalid schedule vs valid schedule
  {
    const { doc, container } = makeMockDom();
    const rt = makeRuntime({
      planets: ['tatooine', null, 42],
      ports: [
        null,
        { id: 'p-bad', name: 'Bad Port', planet: 'tatooine', type: 'starport', status: 'open', schedule: null },
        { id: 'p-num', name: 'Num Port', planet: 'tatooine', type: 'starport', status: 'open', schedule: { state: 123, nextDepartureInMs: NaN } },
        { id: 'p-ok', name: 'Mos Eisley', planet: 'tatooine', type: 'starport', status: 'open', schedule: { state: 'boarding', nextDepartureInMs: 45000 } },
      ],
    });
    const panel = mountCityShuttleportSchedulePanel(container, rt, { document: doc });
    const text = collectText(panel.el);
    assert.match(text, /UNKNOWN \(--:--\)/);
    assert.match(text, /BOARDING \(00:45\)/);
    assert.match(text, /Mos Eisley/);
    panel.destroy();
  }

  // droid-pet: Number.isFinite guard on remainingMs
  {
    const { doc, container } = makeMockDom();
    const rt = makeRuntime({
      companions: [null, { id: 'd1', name: 'R2-D2', kind: 'droid', mode: 'follow', health: 100, maxHealth: 200 }],
      selected: {
        id: 'd1',
        name: 'R2-D2',
        kind: 'droid',
        mode: 'follow',
        trainedCommands: [
          null,
          undefined,
          42,
          { slot: 'a', label: 'A', phrase: 'stay', remainingMs: NaN },
          { slot: 'b', label: 'B', phrase: 'go', remainingMs: Infinity },
          { slot: 'c', label: 'C', phrase: 'heal', remainingMs: 'bad' },
          { slot: 'd', label: 'D', phrase: 'zap', remainingMs: 1500 },
        ],
      },
    });
    const panel = mountDroidPetPanel(container, rt, { document: doc });
    const text = collectText(panel.el);
    assert.match(text, /a: "stay" \(ready\)/);
    assert.match(text, /b: "go" \(ready\)/);
    assert.match(text, /c: "heal" \(ready\)/);
    assert.match(text, /d: "zap" \(1\.5s\)/);
    assert.match(text, /HP 100\/200/);
    panel.destroy();
  }

  // guild-raffle-ledger: non-string status handled without crashing formatRemaining
  {
    const { doc, container } = makeMockDom();
    const rt = makeRuntime({
      raffles: [
        null,
        { id: 'r1', title: 'Bad Status', status: 123, ticketsSold: 0, ticketCap: 10, perPlayerLimit: 1, ticketPrice: 100, totalPot: 0, prizePool: 0, guildCut: 0, guildCutPct: 10 },
        { id: 'r2', title: 'Drawn Raffle', status: 'paid_out', ticketsSold: 1, ticketCap: 10, perPlayerLimit: 1, ticketPrice: 100, totalPot: 100, prizePool: 90, guildCut: 10, guildCutPct: 10 },
      ],
    });
    const panel = mountGuildRaffleLedgerPanel(container, rt, { document: doc });
    const text = collectText(panel.el);
    assert.match(text, /unknown/);
    assert.match(text, /paid out/);
    panel.destroy();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { mountProtocolHarnessPanel } from '../public/parity-protocol-harness.js';
import { mountSpaceGunnerTurretsPanel } from '../public/parity-space-gunner-turrets.js';
import { mountSpacePilotTrainingPanel } from '../public/parity-space-pilot-training.js';
import { mountArmorSocketsSealingPanel } from '../public/parity-armor-sockets-sealing.js';
import { mountEntertainerMedicPanel } from '../public/parity-entertainer-medic.js';
import { mountArchitectHarvesterDeedsPanel } from '../public/parity-architect-harvester-deeds.js';
import { mountCollectionsBadgesPanel } from '../public/parity-collections-badges.js';
import { mountDroidModuleProgrammingPanel } from '../public/parity-droid-module-programming.js';
import { mountEntertainerPropsStagePanel } from '../public/parity-entertainer-props-stage.js';
import { mountFishingMinigamePanel } from '../public/parity-fishing-minigame.js';
import { mountGuildCityGcwPanel } from '../public/parity-guild-city-gcw.js';
import { mountHarvesterFactoryPanel } from '../public/parity-harvester-factory.js';
import { mountLfgCommunitySearchPanel } from '../public/parity-lfg-community-search.js';
import { mountMahjongTcgPanel } from '../public/parity-mahjong-tcg.js';
import { mountVendorMarketplaceMgmtPanel } from '../public/parity-vendor-marketplace-mgmt.js';

const FUZZ_VALUES = Object.freeze([{}, [null], [undefined], [42], 'bad', 123]);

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
      this.rows = 0;
      this.checked = false;
      this.selected = false;
      this.disabled = false;
      this.hidden = false;
      this.width = 0;
      this.height = 0;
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

    getContext() {
      return {
        fillStyle: '',
        strokeStyle: '',
        clearRect() {},
        fillRect() {},
        strokeRect() {},
        beginPath() {},
        arc() {},
        fill() {},
      };
    }

    textDump() {
      let out = this.textContent ? `${this.textContent}\n` : '';
      for (const child of this.children) {
        out += child.textDump();
      }
      return out;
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

function makeRuntime(initial = {}) {
  let snapshot = initial;
  const subs = new Set();
  return {
    getSnapshot() {
      return snapshot;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    emit(next) {
      snapshot = next;
      for (const fn of subs) fn(next);
    },
    setLotBudget: () => ({ ok: true, maxLots: 10 }),
    setCityTaxRate: () => ({ ok: true, cityTaxRate: 0 }),
    addDeedPlan: () => ({ ok: true }),
    updateDeedPlan: () => ({ ok: true }),
    removeDeedPlan: () => ({ ok: true }),
    compareDeeds: () => ({ ok: true, entries: [] }),
    simulateDays: () => ({ ok: true, days: 30, schedule: [] }),
  };
}

function mixedArray(validItem) {
  return [null, undefined, 42, 'bad', validItem];
}

const PANELS = [
  {
    name: 'protocol-harness',
    mount: mountProtocolHarnessPanel,
    nestedFuzz: (v) => ({
      activeScene: v,
      stats: v,
      lastRoundTrip: v,
      scenarios: v,
      history: v,
      objects: v,
      archiveHistory: v,
      iffHistory: v,
      stfHistory: v,
    }),
    mixedValid: {
      activeScene: 'corellia',
      stats: { decodedPackets: 1, totalPackets: 2 },
      lastRoundTrip: { name: 'login', decoded: 1, total: 1, failed: 0 },
      scenarios: mixedArray({ name: 'login', packetCount: 2, description: 'ok', objectTags: ['TANO'] }),
      history: mixedArray({ seq: 1, ok: true, name: 'pkt', byteLength: 8 }),
      objects: mixedArray({
        id: '100',
        tagName: 'TANO',
        fields: {
          pos: { x: 1.5, y: 2.5, z: 3.5 },
          badPos: { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: 0 },
          badPos2: { x: -Infinity, y: 1, z: 2 },
          arr: [1, 2],
        },
        gaps: [],
      }),
      archiveHistory: mixedArray({ ok: true, byteLength: 4, fields: ['a'], hex: '00' }),
      iffHistory: mixedArray({ ok: true, validation: 'bad', formType: 'TEST', byteLength: 12 }),
      stfHistory: mixedArray({ ok: true, version: 1, count: 2, preview: 'hi' }),
    },
    expectText: '(1.5, 2.5, 3.5)',
  },
  {
    name: 'space-gunner-turrets',
    mount: mountSpaceGunnerTurretsPanel,
    nestedFuzz: (v) => ({
      hull: v,
      capacitor: v,
      ammoSummary: v,
      availableHulls: v,
      stations: v,
      arcCoverage: v,
      target: v,
      reloadQueue: v,
      fireLog: v,
    }),
    mixedValid: {
      hull: { id: 'yt1300', chassisLabel: 'YT-1300', stationCount: 2 },
      availableHulls: mixedArray({ id: 'yt1300', name: 'YT-1300', stationCount: 2 }),
      stations: mixedArray({
        id: 'st1',
        label: 'Dorsal',
        weaponName: 'Laser',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 180,
        minElevationDeg: 0,
        maxElevationDeg: 90,
        inArc: true,
        manned: true,
        gunner: { name: 'Ace', skill: 0.75 },
        ammoCurrent: 10,
        ammoMax: 20,
        reserveAmmo: 50,
        estimatedHitRatePct: 80,
      }),
      arcCoverage: {
        totalCoveragePct: 90,
        mannedCoveragePct: 50,
        blindSpotSamples: 1,
        totalSamples: 10,
        sectors: mixedArray({
          id: 'sec1',
          label: 'Port',
          azimuthDeg: 90,
          elevationDeg: 0,
          isBlindSpot: false,
          isUnmannedGap: true,
          coveringStations: 'bad',
          mannedCoveringStations: 123,
        }),
      },
      target: { isBlindSpot: false, isUnmannedGap: false, mannedCoveringStations: 'bad' },
      reloadQueue: mixedArray({ jobId: 'j1', stationLabel: 'Dorsal', amount: 5, status: 'queued', remainingMs: 1000 }),
      fireLog: mixedArray({ atMs: 100, kind: 'fire', summary: 'Shot fired' }),
    },
    expectText: 'Dorsal — Laser',
  },
  {
    name: 'space-pilot-training',
    mount: mountSpacePilotTrainingPanel,
    nestedFuzz: (v) => ({
      faction: v,
      squadron: v,
      factions: v,
      branches: v,
      masterNode: v,
      chassisAccess: v,
      wire: v,
      xp: v,
      certifications: v,
      xpLedger: v,
    }),
    mixedValid: {
      faction: { id: 'reb', label: 'Rebel' },
      squadron: { id: 'red', name: 'Red Squadron' },
      factions: mixedArray({ id: 'reb', label: 'Rebel', squadrons: mixedArray({ id: 'red', name: 'Red Squadron' }) }),
      branches: mixedArray({
        id: 'b1',
        label: 'Piloting',
        trainedTier: 1,
        maxTier: 4,
        nodes: mixedArray({ id: 'n1', label: 'Node 1', tier: 1, description: 'ok', xpCost: 100, status: 'trained' }),
      }),
      masterNode: { id: 'm1', label: 'Master Pilot', tier: 5, description: 'top', xpCost: 500, status: 'locked' },
      chassisAccess: {
        unlockedCount: 1,
        totalCount: 1,
        entries: mixedArray({
          chassis: { id: 'xwing', name: 'X-Wing', tier: 2 },
          accessible: false,
          isPob: false,
          missingBranches: mixedArray({ branch: 'Piloting', required: 2 }),
        }),
      },
      xp: { earned: 100, spent: 50, remaining: 50 },
      xpLedger: mixedArray({ seq: 1, type: 'grant', source: 'quest', amount: 100, balanceAfter: 100 }),
    },
    expectText: 'X-Wing',
  },
  {
    name: 'armor-sockets-sealing',
    mount: mountArmorSocketsSealingPanel,
    nestedFuzz: (v) => ({
      garments: v,
      attachments: v,
      powerBits: v,
      statTotals: v,
    }),
    mixedValid: {
      garments: mixedArray({ id: 'g1', name: 'Chestplate', kind: 'armor', socketsUsed: 1, sockets: 2, socketedAttachmentIds: 'bad' }),
      attachments: mixedArray({ id: 'a1', name: 'SEA Tape', kind: 'armor', mods: { rifle_speed: 5 }, socketedInto: null }),
      powerBits: mixedArray({ id: 'pb1', modKey: 'precision', value: 12 }),
      statTotals: {
        perStatCap: 25,
        totalCap: 150,
        rawTotal: 5,
        effectiveTotal: 5,
        stats: { rifle_speed: { effective: 5, cap: 25, raw: 5, capped: false }, bad: 'oops' },
        warnings: mixedArray({ message: 'Cap warning', scope: 'stat' }),
      },
    },
    expectText: 'Chestplate',
  },
  {
    name: 'entertainer-medic',
    mount: mountEntertainerMedicPanel,
    nestedFuzz: (v) => ({
      buffBuilder: v,
      imageDesigner: v,
      buffs: v,
      medic: v,
    }),
    mixedValid: {
      buffBuilder: {
        active: true,
        components: mixedArray({ name: 'bm_strength', points: 4, expertiseModifier: 1 }),
      },
      imageDesigner: {
        active: true,
        stagedVars: mixedArray({ key: 'height', kind: 'float', value: 0.7 }),
        committedVars: mixedArray({ key: 'hair', kind: 'color', value: 3 }),
      },
      buffs: {
        buffs: mixedArray({ name: 'Agility', stacks: 1, kind: 'buff', remainingMs: 5000 }),
        debuffs: mixedArray({ name: 'Snare', stacks: 1, kind: 'debuff', remainingMs: 'bad' }),
        states: mixedArray({ name: 'Stun', stacks: 1, kind: 'state', remainingMs: null }),
      },
      medic: {
        pools: { health: { current: 90, max: 100, healed: 10 }, action: 'bad' },
        history: mixedArray({ pool: 'health', appliedHeal: 10, overheal: 0 }),
      },
    },
    expectText: 'bm_strength',
  },
  {
    name: 'architect-harvester-deeds',
    mount: mountArchitectHarvesterDeedsPanel,
    nestedFuzz: (v) => ({
      catalog: v,
      lotBudget: v,
      totals: v,
      plans: v,
      defaultComparison: v,
      defaultEscrow: v,
    }),
    mixedValid: {
      catalog: mixedArray({ id: 'small_house', name: 'Small House', lots: 1, objectTag: 'BUIO' }),
      plans: mixedArray({ id: 'p1', label: 'Main Base', quantity: 1, name: 'Small House', objectTag: 'BUIO', metrics: 'bad' }),
      defaultComparison: {
        ok: true,
        bestBy: 'bad',
        entries: mixedArray({ id: 'd1', name: 'Harvester', objectTag: 'HINO', lots: 1 }),
      },
      defaultEscrow: {
        ok: true,
        days: 1,
        schedule: mixedArray({ day: 1, funded: true, dailyTotalCredits: 10 }),
      },
    },
    expectText: 'Main Base',
  },
  {
    name: 'collections-badges',
    mount: mountCollectionsBadgesPanel,
    nestedFuzz: (v) => ({
      collectionsSummary: v,
      books: v,
      collections: v,
      serverFirsts: v,
      badgesSummary: v,
      badges: v,
      biography: v,
    }),
    mixedValid: {
      books: mixedArray({ key: 'bk1', title: 'Exploration', completed: 1, total: 2 }),
      collections: mixedArray({
        key: 'c1',
        title: 'Naboo Relics',
        book: 'bk1',
        page: 'p1',
        completed: 1,
        total: 2,
        ratio: 0.5,
        serverFirst: { claimantName: 'Hero' },
        slots: mixedArray({ label: 'Slot A', completed: true, current: 1, target: 1 }),
      }),
      serverFirsts: {
        version: 1,
        count: 1,
        entries: mixedArray({ collectionName: 'Naboo Relics', claimantName: 'Hero', claimTime: 10 }),
      },
      badges: mixedArray({ id: 'bd1', name: 'Pioneer', category: 'exploration', earned: true }),
    },
    expectText: 'Naboo Relics',
  },
  {
    name: 'droid-module-programming',
    mount: mountDroidModuleProgrammingPanel,
    nestedFuzz: (v) => ({
      chassis: v,
      chassisCatalog: v,
      moduleTypes: v,
      modules: v,
      commands: v,
      lastError: v,
    }),
    mixedValid: {
      chassisCatalog: mixedArray({ id: 'r2', name: 'R2 Unit', moduleSlots: 2 }),
      moduleTypes: mixedArray({ type: 'repair', label: 'Repair Kit', powerDraw: 1 }),
      modules: mixedArray({ slot: 0, installed: true, module: { name: 'Repair Kit', type: 'repair', rating: 50, powerDraw: 1 } }),
      commands: mixedArray({ slotKey: '0', phrase: 'follow', ready: true }),
      lastError: { code: 'ERR', error: 'Low battery' },
    },
    expectText: 'R2 Unit',
  },
  {
    name: 'entertainer-props-stage',
    mount: mountEntertainerPropsStagePanel,
    nestedFuzz: (v) => ({
      limits: v,
      show: v,
      hype: v,
      props: v,
      effects: v,
      cues: v,
    }),
    mixedValid: {
      props: mixedArray({ id: 'pr1', label: 'Spot', type: 'spotlight', x: 1, y: 2, z: 3, rotationDeg: 0, color: 'blue' }),
      effects: {
        active: mixedArray({ label: 'Wash', color: 'cyan', remainingMs: 500, intensity: 1, source: 'stage' }),
        cooldowns: mixedArray({ type: 'color_wash', label: 'Color Wash', ready: false, remainingMs: 'bad' }),
      },
      cues: {
        items: mixedArray({ id: 'cu1', status: 'pending', label: 'Intro', scheduleMode: 'beat', beatOffset: 2, scheduledAtMs: 1000 }),
      },
    },
    expectText: 'Spot (spotlight)',
  },
  {
    name: 'fishing-minigame',
    mount: mountFishingMinigamePanel,
    nestedFuzz: (v) => ({
      lastCatch: v,
      history: v,
      stats: v,
      trophyRecords: v,
      rod: v,
      bait: v,
      availableRods: v,
      availableBaits: v,
    }),
    mixedValid: {
      lastCatch: { name: 'Bluefish', lengthCm: 30, weightKg: 2, score: 150 },
      history: mixedArray({ state: 'caught', message: 'Reeled in Bluefish' }),
      trophyRecords: {
        longest: { name: 'Bluefish', lengthCm: 30 },
        heaviest: 'bad',
        highestScore: [42],
        bySpecies: mixedArray({ speciesId: 'bf', name: 'Bluefish', planet: 'naboo', rarity: 'common', bestLengthCm: 30, bestWeightKg: 2, catchCount: 1 }),
      },
      availableRods: mixedArray({ id: 'rod1', label: 'Bamboo Rod' }),
      availableBaits: mixedArray({ id: 'bait1', label: 'Insect' }),
    },
    expectText: 'Bluefish',
  },
  {
    name: 'guild-city-gcw',
    mount: mountGuildCityGcwPanel,
    nestedFuzz: (v) => ({
      guild: v,
      gcw: v,
    }),
    mixedValid: {
      guild: {
        summary: { guildName: 'Alpha', memberCount: 1, rankCounts: { 1: 1 } },
        city: { name: 'Mos Eisley', rank: 3, citizens: 20 },
        roster: mixedArray({ key: 'm1', name: 'Luke', rank: 2, online: true, permissionNames: ['MAIL', 42, null] }),
        sponsored: mixedArray({ name: 'Han', status: 'pending', sponsorName: 'Luke' }),
      },
      gcw: {
        planet: 'tatooine',
        summary: { rebelPercent: 55, imperialPercent: 45, controller: 'rebel' },
        galaxyAverage: { regionCount: 2, contestedCount: 1, rebelPercent: 50, imperialPercent: 50 },
        selectedRegion: { planet: 'tatooine', name: 'Bestine', rebelPercent: 55, imperialPercent: 45, controller: 'rebel' },
        regions: mixedArray({ key: 'r1', planet: 'tatooine', name: 'Bestine', rebelPercent: 55, imperialPercent: 45, controller: 'rebel' }),
        groups: mixedArray({ key: 'g1', group: 'Core', rebelPercent: 50, imperialPercent: 50, controller: 'neutral', scores: mixedArray({ key: 'a', score: 10 }) }),
      },
    },
    expectText: 'Mos Eisley',
  },
  {
    name: 'harvester-factory',
    mount: mountHarvesterFactoryPanel,
    nestedFuzz: (v) => ({
      survey: v,
      harvesters: v,
      factories: v,
    }),
    mixedValid: {
      survey: {
        hasSurvey: true,
        stats: { pointCount: 2, peak: { x: 10, z: 20, efficiency: 0.8 } },
        points: mixedArray({ nx: 0.2, ny: 0.3, x: 10, z: 20, efficiency: 0.8, aboveThreshold: true }),
        resources: mixedArray({ resourceId: 'res1', resourceName: 'Iron' }),
      },
      harvesters: {
        list: mixedArray({ id: 'h1', name: 'Mineral Rig', active: true }),
        selected: {
          id: 'h1',
          name: 'Mineral Rig',
          active: true,
          resources: mixedArray({ name: 'Iron', parentName: 'Ore', efficiency: 80 }),
        },
      },
      factories: {
        list: mixedArray({ id: 'f1', name: 'Equipment Factory', outputCrateCount: 2, runQueue: 1 }),
        selected: {
          id: 'f1',
          name: 'Equipment Factory',
          active: true,
          schematics: mixedArray({ schematicId: 's1', name: 'Blaster Crate', outputPerRun: 5 }),
          ingredientStatus: mixedArray({ name: 'Iron', available: 10, required: 5, sufficient: true }),
        },
      },
    },
    expectText: 'Equipment Factory',
  },
  {
    name: 'lfg-community-search',
    mount: mountLfgCommunitySearchPanel,
    nestedFuzz: (v) => ({
      friends: v,
      ignored: v,
      lfgFlags: v,
      searchCriteria: v,
      searchResults: v,
      history: v,
    }),
    mixedValid: {
      friends: mixedArray({ name: 'Leia', online: true, planet: 'naboo' }),
      ignored: mixedArray({ name: 'Jabba' }),
      searchResults: mixedArray({ characterId: 'c1', characterName: 'Chewie', level: 80, locationPlanet: 'kashyyyk' }),
      history: mixedArray({ seq: 1, action: 'add', playerName: 'Leia' }),
    },
    expectText: 'Chewie',
  },
  {
    name: 'mahjong-tcg',
    mount: mountMahjongTcgPanel,
    nestedFuzz: (v) => ({
      mahjong: v,
      tcg: v,
      packs: v,
    }),
    mixedValid: {
      mahjong: {
        status: 'playing',
        tiles: mixedArray({ id: 't1', label: 'Bam1', z: 0, free: true, removed: false }),
        activeHint: 'bad',
      },
      tcg: {
        validation: {
          valid: false,
          totalCards: 1,
          maxDeckSize: 50,
          errors: mixedArray({ code: 'E1', message: 'Too few cards' }),
        },
        catalog: mixedArray({ id: 'card1', name: 'X-Wing Pilot', faction: 'rebel', archetype: 'ace', cost: 2, rarity: 'rare' }),
      },
      packs: {
        totalOpened: 1,
        maxPacks: 5,
        history: mixedArray({ packId: 'pack1', cards: mixedArray({ name: 'Bonus Card' }) }),
      },
    },
    expectText: 'X-Wing Pilot',
  },
  {
    name: 'vendor-marketplace-mgmt',
    mount: mountVendorMarketplaceMgmtPanel,
    nestedFuzz: (v) => ({
      filteredVendors: v,
      categories: v,
      selectedVendor: v,
      filteredListings: v,
      analytics: v,
      filter: v,
      lastError: v,
    }),
    mixedValid: {
      filteredVendors: mixedArray({ id: 'v1', name: 'Cantina Shop', planet: 'tatooine', location: 'Mos Eisley', listingsCount: 1, listingCap: 10, maintenanceStatus: 'ok', maintenanceRatio: 0.9, maintenanceBalance: 5000, runwayHours: 72 }),
      categories: [null, undefined, 42, {}, 'weapons'],
      selectedVendor: { name: 'Cantina Shop', listingsCount: 1, listingCap: 10, lowStockCount: 0 },
      filteredListings: mixedArray({ id: 'i1', vendorId: 'v1', name: 'Carbine', category: 'weapons', stock: 3, price: 2500, unitsSold: 1, revenue: 2500 }),
      analytics: {
        totalRevenue: 2500,
        topCategories: mixedArray({ category: 'weapons', revenue: 2500, unitsSold: 1, share: 1 }),
        recentSales: mixedArray({ id: 's1', itemName: 'Carbine', quantity: 1, totalPrice: 2500, vendorName: 'Cantina Shop' }),
      },
    },
    expectText: 'Cantina Shop',
  },
];

for (const spec of PANELS) {
  test(`tier2b fuzz: ${spec.name} handles malformed snapshots and destroy()`, () => {
    const { doc, container } = makeMockDom();
    const runtime = makeRuntime({});
    const panel = spec.mount(container, runtime, { document: doc });

    assert.ok(panel && panel.el, `${spec.name} must return { el, update, destroy }`);
    assert.equal(typeof panel.update, 'function');
    assert.equal(typeof panel.destroy, 'function');

    // Top-level malformed inputs
    for (const val of FUZZ_VALUES) {
      assert.doesNotThrow(() => panel.update(val), `${spec.name} threw on top-level ${String(val)}`);
      assert.doesNotThrow(() => runtime.emit(val), `${spec.name} threw on subscribe ${String(val)}`);
    }

    // Nested malformed container/array fields
    for (const val of FUZZ_VALUES) {
      const nested = spec.nestedFuzz(val);
      assert.doesNotThrow(() => panel.update(nested), `${spec.name} threw on nested ${String(val)}`);
    }

    // Mixed arrays with nulls/primitives alongside valid object records
    assert.doesNotThrow(() => panel.update(spec.mixedValid), `${spec.name} threw on mixedValid`);
    const dump = panel.el.textDump();
    assert.ok(
      dump.includes(spec.expectText),
      `${spec.name} valid output missing "${spec.expectText}"`,
    );

    // Protocol harness NaN/Infinity guard verification
    if (spec.name === 'protocol-harness') {
      assert.ok(!dump.includes('(NaN,'), 'protocol-harness must not format NaN vector');
      assert.ok(!dump.includes('(-Infinity,'), 'protocol-harness must not format -Infinity vector');
    }

    // Lifecycle cleanup
    assert.doesNotThrow(() => panel.destroy(), `${spec.name} destroy() threw`);
    assert.equal(container.children.length, 0, `${spec.name} destroy() should detach root`);
    assert.doesNotThrow(() => panel.destroy(), `${spec.name} second destroy() threw`);
    assert.doesNotThrow(() => panel.update(spec.mixedValid), `${spec.name} post-destroy update() threw`);
  });
}

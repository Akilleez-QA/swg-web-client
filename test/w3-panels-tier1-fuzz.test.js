import test from 'node:test';
import assert from 'node:assert/strict';

import { mountDroidCraftingBenchPanel } from '../public/parity-droid-crafting-bench.js';
import { mountSurveySampleHeatmapPanel } from '../public/parity-survey-sample-heatmap.js';
import { mountGalacticEventCalendarPanel } from '../public/parity-galactic-event-calendar.js';
import { mountAvatarCreatePanel } from '../public/parity-avatar-create.js';
import { mountEconomyPanel } from '../public/parity-economy.js';
import { mountSpacePobInteriorPanel } from '../public/parity-space-pob-interior.js';
import { mountGcwInvasionSiegePanel } from '../public/parity-gcw-invasion-siege.js';
import { mountTailorWearablesDyesPanel } from '../public/parity-tailor-wearables-dyes.js';
import { mountCreatureVitalsStatePanel } from '../public/parity-creature-vitals-state.js';
import { mountGuildHallMaintenancePanel } from '../public/parity-guild-hall-maintenance.js';
import { mountFactionGcwBasesPanel } from '../public/parity-faction-gcw-bases.js';
import { mountHousingPanel } from '../public/parity-housing-structures.js';
import { mountCraftingBenchPanel } from '../public/parity-crafting-bench.js';
import { mountCraftingStageModsPanel } from '../public/parity-crafting-stage-mods.js';
import { mountHolocronTutorialPanel } from '../public/parity-holocron-tutorial.js';
import { mountSpaceChassisPaintPanel } from '../public/parity-space-chassis-paint.js';

function createMockElement(tag, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: String(tag).toUpperCase(),
    ownerDocument,
    parentNode: null,
    children: [],
    childNodes: [],
    className: '',
    textContent: '',
    value: '',
    type: '',
    placeholder: '',
    min: '',
    max: '',
    step: '',
    hidden: false,
    disabled: false,
    selected: false,
    dataset: {},
    style: {},
    get firstChild() {
      return this.children[0] ?? null;
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      this.childNodes = this.children;
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        this.childNodes = this.children;
        child.parentNode = null;
      }
      return child;
    },
    replaceChildren(...next) {
      for (const ch of this.children) {
        ch.parentNode = null;
      }
      this.children = [];
      this.childNodes = this.children;
      for (const ch of next) {
        this.appendChild(ch);
      }
    },
    remove() {
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    },
    setAttribute(name, value) {
      attrs.set(String(name), String(value));
    },
    getAttribute(name) {
      return attrs.get(String(name)) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(String(name));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event);
      }
    },
    _attrs: attrs,
    _listeners: listeners,
  };
  return node;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  return doc;
}

function createRuntime(initialSnap) {
  let snap = initialSnap;
  const subs = new Set();
  let unsubscribed = 0;
  return {
    getSnapshot() {
      return snap;
    },
    subscribe(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
        unsubscribed += 1;
      };
    },
    estimateYieldPerHour() {
      return null;
    },
    _emit(next) {
      snap = next;
      for (const cb of [...subs]) cb(next);
    },
    _subCount() {
      return subs.size;
    },
    _unsubCount() {
      return unsubscribed;
    },
  };
}

function findButtons(root, predicate) {
  const out = [];
  function walk(node) {
    if (!node) return;
    if (node.tagName === 'BUTTON' && predicate(node)) out.push(node);
    for (const ch of node.children ?? []) walk(ch);
  }
  walk(root);
  return out;
}

function collectText(node) {
  if (!node) return '';
  let out = node.textContent ? String(node.textContent) : '';
  for (const ch of node.children ?? []) {
    out += ' ' + collectText(ch);
  }
  return out;
}

const BAD_ARRAY = [null, undefined, 42, 'bad', NaN, Infinity, [], {}];

const PRIMITIVE_FUZZ_VALUES = [
  {},
  [null],
  [undefined],
  [42],
  'bad',
  123,
  NaN,
  Infinity,
  -Infinity,
  null,
  undefined,
];

const PANEL_SPECS = [
  {
    name: 'parity-droid-crafting-bench',
    mount: mountDroidCraftingBenchPanel,
    tabs: ['chassis', 'stats', 'builds'],
    nestedFuzz: [
      {
        chassis: null,
        derived: { slotUsage: 'bad', warnings: BAD_ARRAY, totalMass: NaN, maxMass: Infinity },
        installedComponentIds: 'bad',
        parity: 42,
        savedBuilds: [...BAD_ARRAY, { id: 'b1', name: null, chassisName: 42, componentIds: 'bad', summary: null }],
        limits: null,
      },
      {
        chassis: 123,
        derived: null,
        installedComponentIds: [null, 42, undefined],
        savedBuilds: 'bad',
      },
    ],
  },
  {
    name: 'parity-survey-sample-heatmap',
    mount: mountSurveySampleHeatmapPanel,
    tabs: ['heatmap', 'samples', 'estimator'],
    nestedFuzz: [
      {
        planet: 123,
        resourceClass: {},
        grid: { gridSize: NaN, range: Infinity, cells: [...BAD_ARRAY, { concentration: NaN, row: null, col: undefined }] },
        bestSpot: { found: true, x: NaN, z: Infinity, concentration: 'bad' },
        cooldown: { ready: false, remainingMs: NaN },
        pings: 'bad',
        sampleLog: [...BAD_ARRAY, { id: 's1', x: NaN, z: Infinity, concentration: null }],
      },
      { grid: 'bad', bestSpot: null, cooldown: 42, sampleLog: null },
    ],
  },
  {
    name: 'parity-galactic-event-calendar',
    mount: mountGalacticEventCalendarPanel,
    tabs: ['upcoming', 'create', 'rsvps'],
    nestedFuzz: [
      {
        counts: 'bad',
        events: [...BAD_ARRAY, { id: 'e1', title: null, rsvpCounts: null, partyRoster: 'bad' }],
        allEvents: [...BAD_ARRAY, { id: 'e1', title: 'Test', status: null, rsvpCounts: 42, partyRoster: { members: BAD_ARRAY }, rsvps: BAD_ARRAY }],
        reminders: [...BAD_ARRAY, { status: 'starting_now', title: null, timeUntilStartMs: NaN }],
      },
      { events: 'bad', allEvents: null, reminders: 123 },
    ],
  },
  {
    name: 'parity-avatar-create',
    mount: mountAvatarCreatePanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        speciesList: BAD_ARRAY,
        professionList: BAD_ARRAY,
        appearanceVars: BAD_ARRAY,
        appearance: 'bad',
        scale: NaN,
        validation: { ok: false, errors: BAD_ARRAY },
        roster: BAD_ARRAY,
        lastError: 'bad',
        lastCreateResult: 42,
        lastDeleteResult: [],
      },
      {
        speciesList: 'bad',
        professionList: 123,
        appearanceVars: null,
        validation: { ok: false, errors: 'bad' },
        lastNameCheck: 'bad',
        roster: null,
      },
    ],
  },
  {
    name: 'parity-economy',
    mount: mountEconomyPanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        money: 'bad',
        bazaar: { lastResponses: { bid: 'bad' }, pageView: { items: [...BAD_ARRAY, { key: 'k1', name: null, price: NaN, highBid: Infinity }] } },
        vendor: { ownership: 'bad' },
        survey: { hasSurvey: true, resources: BAD_ARRAY, maxEfficiency: NaN, samples: 'bad', lastToolSurvey: { points: [...BAD_ARRAY, { nx: NaN, ny: 0, efficiency: Infinity }] } },
        harvester: { status: 'bad', resources: BAD_ARRAY },
        crafting: { slots: BAD_ARRAY },
      },
      { bazaar: null, vendor: 42, survey: 'bad', harvester: null, crafting: 123 },
    ],
  },
  {
    name: 'parity-space-pob-interior',
    mount: mountSpacePobInteriorPanel,
    tabs: ['stations', 'engineering', 'droid'],
    nestedFuzz: [
      {
        ship: 'bad',
        stationCounts: 42,
        stations: [...BAD_ARRAY, { id: 's1', status: null, type: 123, deck: NaN }],
        shields: { front: NaN, back: Infinity, balanceFrontPct: 'bad', conservationDelta: NaN },
        power: { total: 0, allocated: NaN, systems: { eng: NaN, wpn: 'bad' } },
        components: [...BAD_ARRAY, { slotKey: null, healthState: 42, hpCurrent: NaN, hpMax: Infinity }],
        droid: { activeBoosts: BAD_ARRAY, commands: [...BAD_ARRAY, { id: null, ready: true, remainingMs: NaN }] },
      },
      { stations: 'bad', shields: null, power: 'bad', components: null, droid: 42 },
    ],
  },
  {
    name: 'parity-gcw-invasion-siege',
    mount: mountGcwInvasionSiegePanel,
    tabs: ['status', 'defenses', 'scoreboard'],
    nestedFuzz: [
      {
        invasion: { phase: 42, name: null, planet: 123, phaseRemainingMs: NaN, phaseProgressRatio: Infinity },
        cities: BAD_ARRAY,
        events: BAD_ARRAY,
        defenses: [...BAD_ARRAY, { id: 'd1', status: null, faction: 42, pos: 'bad', hp: NaN, maxHp: Infinity, hpRatio: NaN }],
        defenseSummary: 'bad',
        scoreboard: { imperialPoints: NaN, rebelPoints: Infinity, victoryThreshold: 'bad' },
      },
      { invasion: 'bad', cities: null, events: 42, defenses: 'bad', scoreboard: null },
    ],
  },
  {
    name: 'parity-tailor-wearables-dyes',
    mount: mountTailorWearablesDyesPanel,
    tabs: ['wardrobe', 'sea', 'outfits'],
    nestedFuzz: [
      {
        slotOrder: [null, undefined, 42, 'chest', 'shirt', {}],
        palette: BAD_ARRAY,
        slots: {
          chest: { name: 'Jacket', sockets: 2, tapes: [null, undefined, 42, 'bad', { id: 't1', name: 'Tape', mods: 'bad' }], primaryDye: 'bad', secondaryDye: null, condition: NaN, maxCondition: Infinity, durabilityPct: NaN },
          shirt: 'bad',
        },
        sea: { perStatCap: 0, rawStats: { precision: NaN }, effectiveStats: { precision: Infinity }, cappedStats: BAD_ARRAY },
        durability: 'bad',
        outfits: BAD_ARRAY,
      },
      { slotOrder: 'bad', slots: null, sea: 'bad', outfits: 123 },
    ],
  },
  {
    name: 'parity-creature-vitals-state',
    mount: mountCreatureVitalsStatePanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        counts: 'bad',
        dirtySummary: null,
        filter: 42,
        filteredCreatures: [...BAD_ARRAY, { objectId: 'c1', posture: 'bad', dirty: null }],
        selected: {
          objectId: 'c1',
          con: 'bad',
          dirty: 42,
          attributes: [...BAD_ARRAY, { name: 'health', clampedCurrent: NaN, max: 0, ratio: Infinity }],
          posture: null,
          locomotion: 42,
          mood: 'bad',
          combat: null,
          pvp: 'bad',
          states: { names: BAD_ARRAY },
          mentalStates: [...BAD_ARRAY, { name: 'fear', value: NaN, max: Infinity, decay: 'bad' }],
          mentalToward: 'bad',
        },
        spawnQueue: BAD_ARRAY,
      },
      { creatures: BAD_ARRAY, selected: 'bad', spawnQueue: 'bad' },
    ],
  },
  {
    name: 'parity-guild-hall-maintenance',
    mount: mountGuildHallMaintenancePanel,
    tabs: ['structures', 'maintenance', 'permissions'],
    nestedFuzz: [
      {
        usedLots: NaN,
        maxLots: Infinity,
        lotUtilization: 'bad',
        totalBalance: NaN,
        totalHourlyBurn: Infinity,
        totalDailyBurn: 'bad',
        structures: [
          ...BAD_ARRAY,
          {
            id: 'h1',
            name: null,
            status: 42,
            condition: NaN,
            maintenanceBalance: Infinity,
            hourlyRate: 'bad',
            dailyRate: null,
            runway: { hourlyRate: 5, daysRemaining: NaN, hoursRemaining: Infinity, low: true },
            permissions: { admin: 'bad' },
          },
          {
            id: 'h2',
            runway: { hourlyRate: 5, daysRemaining: 5, hoursRemaining: NaN },
            condition: undefined,
          },
        ],
      },
      { structures: 'bad' },
    ],
  },
  {
    name: 'parity-faction-gcw-bases',
    mount: mountFactionGcwBasesPanel,
    tabs: ['standing', 'bases', 'timers'],
    nestedFuzz: [
      {
        activePlanetBonus: { multiplier: NaN },
        standing: {
          imperialRank: 'bad',
          rebelRank: null,
          pvpFlags: 42,
          npcFactions: [...BAD_ARRAY, { name: 'jabba', value: NaN }],
        },
        planets: [...BAD_ARRAY, { planet: 'tatooine', regionCount: 1, bonus: { multiplier: Infinity, controlFaction: null } }],
        bases: [...BAD_ARRAY, { id: 'b1', defenses: 'bad', vulnerability: null, hpRemaining: NaN, maxHitPoints: Infinity }],
        selectedBase: { id: 'b1', coordinates: 'bad', objectTag: 'INSO' },
        vulnerabilityTimers: [...BAD_ARRAY, { baseId: 'b1', state: 42, remainingMs: NaN, progressRatio: Infinity }],
      },
      { standing: 'bad', planets: 'bad', bases: null, vulnerabilityTimers: 123, activePlanetBonus: 'bad' },
    ],
  },
  {
    name: 'parity-housing-structures',
    mount: mountHousingPanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        lotUsage: { used: NaN, max: Infinity, ratio: 'bad' },
        permissionLists: [null, 42, 'ADMIN'],
        structures: [
          ...BAD_ARRAY,
          { id: 's1', name: null, maintenanceRunway: { ratePerHour: 10, hours: 72, days: NaN }, powerRunway: { ratePerHour: 1, hours: Infinity } },
        ],
        crates: [...BAD_ARRAY, { id: 'c1', count: NaN, maxCount: Infinity, attributes: BAD_ARRAY }],
      },
      { structures: 'bad', crates: null, lotUsage: 'bad', permissionLists: 42 },
    ],
  },
  {
    name: 'parity-crafting-bench',
    mount: mountCraftingBenchPanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        schematics: BAD_ARRAY,
        slots: BAD_ARRAY,
        preview: { maxStat: 0, overallScore: NaN, percent: undefined, attributes: 'bad', weights: null },
        activeWeights: 'bad',
        experimentation: { properties: BAD_ARRAY, budget: NaN, spent: Infinity },
        result: 'bad',
      },
      { schematics: 'bad', slots: null, preview: { maxStat: -5, overallScore: Infinity, percent: NaN }, experimentation: 42 },
    ],
  },
  {
    name: 'parity-crafting-stage-mods',
    mount: mountCraftingStageModsPanel,
    tabs: ['default'],
    nestedFuzz: [
      {
        stage: 'assembly',
        probabilities: { weightedQuality: NaN, assembly: Infinity, experiment: 'bad', critical: null, failure: {}, active: NaN },
        attributes: [...BAD_ARRAY, { code: 'OQ', normalized: NaN, value: Infinity, weight: 'bad' }],
        mods: BAD_ARRAY,
        stats: { cmCounts: 'bad' },
        lastExperimentResult: 'bad',
        lastStageResult: 42,
        commodityVersions: null,
      },
      { probabilities: 'bad', attributes: null, mods: 'bad', stats: 42 },
    ],
  },
  {
    name: 'parity-holocron-tutorial',
    mount: mountHolocronTutorialPanel,
    tabs: ['holocron', 'tutorial', 'hud', 'cutscenes'],
    nestedFuzz: [
      {
        holocron: { open: true, history: BAD_ARRAY },
        tutorialSteps: BAD_ARRAY,
        hudElements: { chatbox: 'bad', custom: null },
        highlights: [...BAD_ARRAY, { element: null, source: 42, time: 1, remaining: NaN }],
        toolbarSlots: { 0: null, 1: 'bad', 2: 42 },
        debugTransform: { transform: { position: 'bad', orientation: null } },
        cutscenes: { active: 'bad', queue: BAD_ARRAY, history: BAD_ARRAY },
      },
      { holocron: 'bad', tutorialSteps: null, hudElements: 42, toolbarSlots: 'bad', cutscenes: null, debugTransform: 'bad' },
    ],
  },
  {
    name: 'parity-space-chassis-paint',
    mount: mountSpaceChassisPaintPanel,
    tabs: ['chassis', 'presets', 'schemes'],
    nestedFuzz: [
      {
        catalog: { chassis: BAD_ARRAY, slots: [...BAD_ARRAY, { key: 'primary', label: null }], presets: BAD_ARRAY, decalSlots: [...BAD_ARRAY, { key: 'wing', label: 42 }], decals: BAD_ARRAY },
        colors: { primary: 'bad' },
        decals: { wing: 'bad' },
        selectedChassis: 'bad',
        schema: 42,
        savedSchemes: [...BAD_ARRAY, { id: 'sc1', name: null, chassisId: 42, colors: 'bad', decals: null }],
        maxCustomSchemes: NaN,
      },
      { catalog: 'bad', colors: null, decals: 42, savedSchemes: 'bad' },
    ],
  },
];

for (const spec of PANEL_SPECS) {
  test(`fuzz tier1: ${spec.name} handles malformed snapshots across all tabs without throwing`, () => {
    assert.equal(typeof spec.mount, 'function', `${spec.name} mount export must be a function`);

    for (const tab of spec.tabs) {
      const doc = createMockDocument();
      const container = doc.createElement('div');
      const runtime = createRuntime(spec.nestedFuzz[0]);
      const opts = { document: doc };
      if (tab !== 'default') opts.initialTab = tab;

      const panel = spec.mount(container, runtime, opts);
      assert.ok(panel && panel.el, `${spec.name} must return { el, update, destroy }`);
      assert.equal(container.children.length, 1, `${spec.name} should mount into container`);

      for (const bad of PRIMITIVE_FUZZ_VALUES) {
        assert.doesNotThrow(() => panel.update(bad), `${spec.name} (${tab}) update(${String(bad)})`);
        assert.doesNotThrow(() => runtime._emit(bad), `${spec.name} (${tab}) emit(${String(bad)})`);
      }

      for (const nested of spec.nestedFuzz) {
        assert.doesNotThrow(() => panel.update(nested), `${spec.name} (${tab}) update(nested)`);
        assert.doesNotThrow(() => runtime._emit(nested), `${spec.name} (${tab}) emit(nested)`);
      }

      // Click every tab button to verify tab-switched renders on last fuzz state
      const tabButtons = findButtons(
        panel.el,
        (btn) => btn.getAttribute('role') === 'tab' || Boolean(btn.dataset?.tabId) || Boolean(btn.dataset?.tab),
      );
      for (const btn of tabButtons) {
        assert.doesNotThrow(() => btn.dispatchEvent('click'), `${spec.name} tab click`);
      }

      assert.doesNotThrow(() => panel.destroy(), `${spec.name} (${tab}) destroy()`);
      assert.equal(runtime._subCount(), 0, `${spec.name} (${tab}) must unsubscribe on destroy()`);
      assert.equal(container.children.length, 0, `${spec.name} (${tab}) must detach on destroy()`);

      // Idempotent destroy and no-op post-destroy update
      assert.doesNotThrow(() => panel.destroy(), `${spec.name} (${tab}) second destroy()`);
      assert.doesNotThrow(() => panel.update({}), `${spec.name} (${tab}) update after destroy()`);
    }
  });

  test(`fuzz tier1: ${spec.name} mounts cleanly with each primitive fuzz snapshot`, () => {
    for (const bad of PRIMITIVE_FUZZ_VALUES) {
      const doc = createMockDocument();
      const container = doc.createElement('div');
      const runtime = createRuntime(bad);
      let panel;
      assert.doesNotThrow(() => {
        panel = spec.mount(container, runtime, { document: doc });
      }, `${spec.name} mount with snapshot=${String(bad)}`);
      assert.ok(panel?.el);
      assert.doesNotThrow(() => panel.destroy());
      assert.equal(container.children.length, 0);
    }
  });
}

test('fuzz tier1: numeric panels avoid NaN/Infinity text from finite-guarded formatters', () => {
  const doc = createMockDocument();
  const c1 = doc.createElement('div');
  const p1 = mountGuildHallMaintenancePanel(c1, createRuntime({
    usedLots: NaN,
    maxLots: Infinity,
    lotUtilization: NaN,
    totalBalance: NaN,
    totalHourlyBurn: Infinity,
    totalDailyBurn: NaN,
    structures: [{
      id: 'h1',
      name: 'Hall',
      status: null,
      condition: NaN,
      maintenanceBalance: Infinity,
      hourlyRate: NaN,
      dailyRate: Infinity,
      runway: { hourlyRate: 5, daysRemaining: NaN, hoursRemaining: Infinity },
    }],
  }), { document: doc });
  const text1 = collectText(p1.el);
  assert.ok(!text1.includes('NaN') && !text1.includes('Infinity'), `guild hall leaked non-finite text: ${text1}`);
  p1.destroy();

  const c2 = doc.createElement('div');
  const p2 = mountCreatureVitalsStatePanel(c2, createRuntime({
    selected: {
      objectId: 'c1',
      name: 'Test',
      mentalStates: [{ name: 'fear', value: NaN, max: Infinity, decay: NaN }],
    },
  }), { document: doc });
  const text2 = collectText(p2.el);
  assert.ok(!text2.includes('NaN') && !text2.includes('Infinity'), `creature vitals leaked non-finite text: ${text2}`);
  p2.destroy();

  const c3 = doc.createElement('div');
  const p3 = mountFactionGcwBasesPanel(c3, createRuntime({
    activePlanetBonus: { multiplier: NaN },
    standing: { npcFactions: [{ name: 'jabba', value: Infinity }] },
  }), { document: doc });
  const text3 = collectText(p3.el);
  assert.ok(!text3.includes('NaN') && !text3.includes('Infinity'), `faction bases leaked non-finite text: ${text3}`);
  p3.destroy();

  const c4 = doc.createElement('div');
  const p4 = mountCraftingStageModsPanel(c4, createRuntime({
    probabilities: { active: NaN, weightedQuality: Infinity, assembly: NaN, experiment: Infinity, critical: NaN, failure: Infinity },
    attributes: [{ code: 'OQ', normalized: NaN, value: Infinity, weight: NaN }],
  }), { document: doc });
  const text4 = collectText(p4.el);
  assert.ok(!text4.includes('NaN') && !text4.includes('Infinity'), `crafting stage mods leaked non-finite text: ${text4}`);
  p4.destroy();
});

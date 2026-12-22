// Fuzz suite for all 21 Tier-3C public/parity-*.js UI panels.
// Exercises malformed top-level snapshots, non-array/non-object nested containers,
// nullable/non-object array entries, NaN/Infinity numeric edge cases, tab switching,
// and idempotent destroy().
import test from 'node:test';
import assert from 'node:assert/strict';

import { mountGuildWarDiplomacyPanel } from '../public/parity-guild-war-diplomacy.js';
import { mountHarvesterPowerGridPanel } from '../public/parity-harvester-power-grid.js';
import { mountHouseDecoEditorPanel } from '../public/parity-house-deco-editor.js';
import { mountMacrosHotbarsPanel } from '../public/parity-macros-hotbars.js';
import { mountMailBrowserPanel } from '../public/parity-mail-browser.js';
import { mountMerchantTentBarkerPanel } from '../public/parity-merchant-tent-barker.js';
import { mountMissionTerminalPanel } from '../public/parity-mission-terminal.js';
import { mountMountsVehiclesPanel } from '../public/parity-mounts-vehicles.js';
import { mountMuseumCuratorDisplaysPanel } from '../public/parity-museum-curator-displays.js';
import { mountPilotSquadronAccoladesPanel } from '../public/parity-pilot-squadron-accolades.js';
import { mountPlanetMapMarkersPanel } from '../public/parity-planet-map-markers.js';
import { mountProjectilesEventsPanel } from '../public/parity-projectiles-events.js';
import { mountRadialContextPanel } from '../public/parity-radial-context.js';
import { mountResourceSpawnAlertsPanel } from '../public/parity-resource-spawn-alerts.js';
import { mountSessionLifecyclePanel } from '../public/parity-session-lifecycle.js';
import { mountShipSalvageRecyclePanel } from '../public/parity-ship-salvage-recycle.js';
import { mountSpaceMiningSalvagePanel } from '../public/parity-space-mining-salvage.js';
import { mountSuiFormsEnginePanel } from '../public/parity-sui-forms-engine.js';
import { mountTreasureMapDiggingPanel } from '../public/parity-treasure-map-digging.js';
import { mountWeaponExperimentationCalcPanel } from '../public/parity-weapon-experimentation-calc.js';
import { mountZoneTransitionStartlocPanel } from '../public/parity-zone-transition-startloc.js';

function createMockElement(tag, ownerDocument) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    ownerDocument,
    className: '',
    textContent: '',
    value: '',
    type: '',
    placeholder: '',
    hidden: false,
    disabled: false,
    selected: false,
    tabIndex: 0,
    dataset: {},
    style: {},
    parentNode: null,
    children: [],
    get firstChild() {
      return this.children[0] ?? null;
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    setAttribute(name, val) {
      attrs.set(String(name), String(val));
    },
    getAttribute(name) {
      return attrs.has(String(name)) ? attrs.get(String(name)) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const set = listeners.get(event?.type);
      if (!set) return;
      for (const fn of [...set]) fn(event);
    },
    click() {
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
    },
    focus() {},
  };
  return el;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  return doc;
}

function collectNodes(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
  }
  return out;
}

function getAllText(node) {
  let out = node.textContent ?? '';
  for (const child of node.children ?? []) {
    out += ' ' + getAllText(child);
  }
  return out;
}

function makeRuntime(initial = {}) {
  const subscribers = new Set();
  return {
    getSnapshot() {
      return initial;
    },
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
    findNearest() {
      return [null, undefined, 42, 'bad', []];
    },
  };
}

const BAD_VALUES = [
  {},
  [null],
  [undefined],
  [42],
  'bad',
  123,
  NaN,
  Infinity,
];

const PANEL_SPECS = [
  {
    name: 'parity-guild-war-diplomacy',
    mount: mountGuildWarDiplomacyPanel,
    tabs: ['wars', 'alliances', 'killboard'],
    keys: ['diplomacy', 'alliances', 'neutralGuilds', 'killboard', 'summary'],
    nestedFactories: [
      (bad) => ({
        diplomacy: [null, undefined, 42, 'bad', [], bad],
        alliances: [null, undefined, 42, 'bad', [], bad],
        neutralGuilds: [null, undefined, 42, 'bad', [], bad],
        killboard: { combatants: [null, undefined, 42, bad], entries: [null, undefined, 42, bad], totalKills: NaN },
        summary: bad,
      }),
    ],
  },
  {
    name: 'parity-harvester-power-grid',
    mount: mountHarvesterPowerGridPanel,
    tabs: ['grid', 'refill', 'alerts'],
    keys: ['summary', 'units', 'lastAllocation', 'alerts', 'schema'],
    nestedFactories: [
      (bad) => ({
        summary: bad,
        schema: bad,
        units: [null, undefined, 42, 'bad', [], { id: 'u1', credits: NaN, power: Infinity, creditsRunwayHours: NaN }],
        lastAllocation: { allocations: [null, undefined, 42, 'bad', [], bad], totalAllocated: NaN, totalRequested: Infinity },
        alerts: [null, undefined, 42, 'bad', [], {}],
      }),
    ],
  },
  {
    name: 'parity-house-deco-editor',
    mount: mountHouseDecoEditorPanel,
    tabs: ['items', 'transform', 'io'],
    keys: ['items', 'selectedItem', 'bounds', 'lastCommands'],
    nestedFactories: [
      (bad) => ({
        items: [null, undefined, 42, 'bad', [], bad],
        selectedItem: bad,
        bounds: bad,
        lastCommands: bad,
      }),
    ],
  },
  {
    name: 'parity-macros-hotbars',
    mount: mountMacrosHotbarsPanel,
    tabs: [],
    keys: ['slots', 'petSlots', 'macros', 'lastRun'],
    nestedFactories: [
      (bad) => ({
        slots: [null, undefined, 42, 'bad', [], { binding: bad, cooldown: bad }],
        petSlots: [null, undefined, 42, 'bad', [], { binding: bad }],
        macros: [null, undefined, 42, 'bad', [], bad],
        lastRun: { plan: [null, undefined, 42, 'bad', [], bad], totalDurationMs: NaN },
      }),
    ],
  },
  {
    name: 'parity-mail-browser',
    mount: mountMailBrowserPanel,
    tabs: [],
    keys: ['messages', 'selectedMessage'],
    nestedFactories: [
      (bad) => ({
        messages: [null, undefined, 42, 'bad', [], bad],
        selectedMessage: {
          hasAttachment: true,
          oobSummary: {
            waypoints: [null, undefined, 42, bad],
            prose: [null, undefined, 42, bad],
            attributes: [null, undefined, 42, bad],
          },
        },
      }),
    ],
  },
  {
    name: 'parity-merchant-tent-barker',
    mount: mountMerchantTentBarkerPanel,
    tabs: ['rotation', 'funnel', 'log'],
    keys: ['waypoint', 'messages', 'funnel', 'rankings', 'broadcastLog', 'counts'],
    nestedFactories: [
      (bad) => ({
        waypoint: bad,
        messages: [null, undefined, 42, 'bad', [], bad],
        funnel: bad,
        rankings: [null, undefined, 42, 'bad', [], bad],
        broadcastLog: [null, undefined, 42, 'bad', [], bad],
        counts: bad,
      }),
    ],
  },
  {
    name: 'parity-mission-terminal',
    mount: mountMissionTerminalPanel,
    tabs: ['available', 'active', 'details'],
    keys: ['available', 'active', 'selected', 'filter', 'lastEvent'],
    nestedFactories: [
      (bad) => ({
        open: true,
        available: [null, undefined, 42, 'bad', [], bad],
        active: [null, undefined, 42, 'bad', [], bad],
        selected: { id: 'm1', startLocation: bad, endLocation: bad, waypoint: bad, details: bad },
        filter: bad,
        lastEvent: bad,
      }),
    ],
  },
  {
    name: 'parity-mounts-vehicles',
    mount: mountMountsVehiclesPanel,
    tabs: [],
    keys: ['vehicles', 'mounted', 'selected', 'lastError'],
    nestedFactories: [
      (bad) => ({
        vehicles: [null, undefined, 42, 'bad', [], { id: 'v1', maxPassengers: 2, passengers: [null, undefined, 42, bad] }],
        mounted: bad,
        selected: bad,
        lastError: bad,
      }),
    ],
  },
  {
    name: 'parity-museum-curator-displays',
    mount: mountMuseumCuratorDisplaysPanel,
    tabs: ['halls', 'tour', 'ledger'],
    keys: ['wings', 'wingCounts', 'exhibits', 'guestbook', 'finance', 'ledger', 'visitorStats'],
    nestedFactories: [
      (bad) => ({
        wings: bad,
        wingCounts: bad,
        exhibits: [null, undefined, 42, 'bad', [], { id: 'e1', provenance: bad }],
        guestbook: [null, undefined, 42, 'bad', [], bad],
        finance: bad,
        ledger: [null, undefined, 42, 'bad', [], bad],
        visitorStats: bad,
      }),
    ],
  },
  {
    name: 'parity-pilot-squadron-accolades',
    mount: mountPilotSquadronAccoladesPanel,
    tabs: ['squadron', 'kills', 'medals'],
    keys: ['squadron', 'formation', 'wingmen', 'kills', 'ace'],
    nestedFactories: [
      (bad) => ({
        squadron: bad,
        formation: { bonuses: bad },
        wingmen: [null, undefined, 42, 'bad', [], { id: 'w1', offset: bad }],
        kills: { byTier: bad, recent: [null, undefined, 42, 'bad', [], bad] },
        ace: { rank: bad, nextRank: bad, medals: [null, undefined, 42, 'bad', [], bad] },
      }),
    ],
  },
  {
    name: 'parity-planet-map-markers',
    mount: mountPlanetMapMarkersPanel,
    tabs: ['map-markers', 'nearest-services', 'add-import'],
    keys: ['planets', 'enabledCategories', 'categoryCounts', 'filteredMarkers', 'nearest'],
    nestedFactories: [
      (bad) => ({
        planets: [null, undefined, 42, 'tatooine'],
        enabledCategories: bad,
        categoryCounts: bad,
        filteredMarkers: [null, undefined, 42, 'bad', [], bad],
        nearest: [null, undefined, 42, 'bad', [], bad],
      }),
    ],
  },
  {
    name: 'parity-projectiles-events',
    mount: mountProjectilesEventsPanel,
    tabs: [],
    keys: ['projectiles', 'weapons', 'events', 'aimTargets', 'intendedTargets', 'slowDowns'],
    nestedFactories: [
      (bad) => ({
        projectiles: [null, undefined, 42, 'bad', [], { position: bad }],
        weapons: [null, undefined, 42, 'bad', [], bad],
        events: [null, undefined, 42, 'bad', [], { kind: 'event-loc', location: bad }],
        aimTargets: bad,
        intendedTargets: bad,
        slowDowns: bad,
      }),
    ],
  },
  {
    name: 'parity-radial-context',
    mount: mountRadialContextPanel,
    tabs: [],
    keys: ['anchor', 'itemsBySource', 'stack', 'visibleItems', 'navigation', 'lastTriggered'],
    nestedFactories: [
      (bad) => ({
        open: true,
        anchor: bad,
        itemsBySource: bad,
        stack: [null, undefined, 42, 'bad', [], bad],
        visibleItems: [null, undefined, 42, 'bad', [], bad],
        navigation: bad,
        lastTriggered: bad,
      }),
    ],
  },
  {
    name: 'parity-resource-spawn-alerts',
    mount: mountResourceSpawnAlertsPanel,
    tabs: ['spawns', 'rules', 'alerts'],
    keys: ['planets', 'rankings', 'activeSpawns', 'rules', 'alerts', 'counts', 'activeWeights'],
    nestedFactories: [
      (bad) => ({
        planets: [null, undefined, 42, 'tatooine'],
        rankings: [null, undefined, 42, 'bad', [], { id: 's1', score: NaN }, { id: 's2', score: Infinity }],
        activeSpawns: [null, undefined, 42, 'bad', [], bad],
        rules: [null, undefined, 42, 'bad', [], bad],
        alerts: [null, undefined, 42, 'bad', [], bad],
        counts: bad,
        activeWeights: bad,
      }),
    ],
  },
  {
    name: 'parity-session-lifecycle',
    mount: mountSessionLifecyclePanel,
    tabs: [],
    keys: ['logout', 'session', 'clientIdMismatch', 'lastError', 'inactivity', 'loopTimes', 'transitionLog'],
    nestedFactories: [
      (bad) => ({
        logout: bad,
        session: bad,
        clientIdMismatch: bad,
        lastError: bad,
        inactivity: bad,
        loopTimes: bad,
        transitionLog: [null, undefined, 42, 'bad', [], bad],
      }),
    ],
  },
  {
    name: 'parity-ship-salvage-recycle',
    mount: mountShipSalvageRecyclePanel,
    tabs: ['queue', 'scrap', 'insurance'],
    keys: ['queue', 'scrapByType', 'ledger', 'policies'],
    nestedFactories: [
      (bad) => ({
        queue: [null, undefined, 42, 'bad', [], { id: 'p1', estimate: bad }],
        scrapByType: bad,
        ledger: [null, undefined, 42, 'bad', [], bad],
        policies: [null, undefined, 42, 'bad', [], bad],
      }),
    ],
  },
  {
    name: 'parity-space-mining-salvage',
    mount: mountSpaceMiningSalvagePanel,
    tabs: ['asteroids', 'chunks', 'cargo'],
    keys: ['asteroids', 'tractor', 'chunks', 'stations', 'cargo', 'miningSale'],
    nestedFactories: [
      (bad) => ({
        asteroids: [null, undefined, 42, 'bad', [], bad],
        tractor: bad,
        chunks: [null, undefined, 42, 'bad', [], bad],
        stations: [null, undefined, 42, 'bad', [], bad],
        cargo: { items: [null, undefined, 42, 'bad', [], bad] },
        miningSale: { sales: [null, undefined, 42, 'bad', [], bad] },
      }),
    ],
  },
  {
    name: 'parity-sui-forms-engine',
    mount: mountSuiFormsEnginePanel,
    tabs: [],
    keys: ['pages', 'selectedPage'],
    nestedFactories: [
      (bad) => ({
        pages: [null, undefined, 42, 'bad', [], bad],
        selectedPage: {
          pageId: 1,
          listItems: [null, undefined, 42, 'bad', [], bad],
          inputFields: [null, undefined, 42, 'bad', [], bad],
          transferControls: [null, undefined, 42, 'bad', [], bad],
          colorPicker: bad,
          buttons: [null, undefined, 42, 'bad', [], bad],
        },
      }),
    ],
  },
  {
    name: 'parity-treasure-map-digging',
    mount: mountTreasureMapDiggingPanel,
    tabs: ['maps', 'radar', 'guardians'],
    keys: ['maps', 'selectedMap', 'player', 'stats'],
    nestedFactories: [
      (bad) => ({
        maps: [null, undefined, 42, 'bad', [], bad],
        selectedMap: {
          id: 't1',
          waypoint: bad,
          coords: bad,
          radar: bad,
          guardians: [null, undefined, 42, 'bad', [], bad],
          loot: [null, undefined, 42, 'bad', [], bad],
        },
        player: bad,
        stats: bad,
      }),
    ],
  },
  {
    name: 'parity-weapon-experimentation-calc',
    mount: mountWeaponExperimentationCalcPanel,
    tabs: ['resources', 'experimentation', 'dps'],
    keys: ['schematic', 'weighted', 'pool', 'allocation', 'lastSimulation', 'drafts', 'output', 'parity'],
    nestedFactories: [
      (bad) => ({
        schematic: bad,
        weighted: { contributions: { OQ: bad, SR: bad } },
        pool: bad,
        allocation: bad,
        lastSimulation: { chances: bad },
        drafts: [null, undefined, 42, 'bad', [], bad],
        output: bad,
        parity: bad,
      }),
    ],
  },
  {
    name: 'parity-zone-transition-startloc',
    mount: mountZoneTransitionStartlocPanel,
    tabs: [],
    keys: ['startLocations', 'currentPosition', 'pendingTransfer'],
    nestedFactories: [
      (bad) => ({
        startLocations: [null, undefined, 42, 'bad', [], bad],
        currentPosition: bad,
        pendingTransfer: bad,
      }),
    ],
  },
];

for (const spec of PANEL_SPECS) {
  test(`tier-3c fuzz: ${spec.name} handles malformed snapshots, containers, array entries, and destroy()`, () => {
    const doc = createMockDocument();
    const container = createMockElement('div', doc);
    const runtime = makeRuntime({});
    const panel = spec.mount(container, runtime, { document: doc });

    assert.ok(panel && typeof panel.update === 'function' && typeof panel.destroy === 'function');

    // Collect tab buttons so every tab render path gets exercised
    const tabButtons = collectNodes(panel.el, (n) => n.tagName === 'BUTTON' && n.dataset?.tab);

    // 1. Top-level bad values
    for (const bad of BAD_VALUES) {
      assert.doesNotThrow(() => panel.update(bad), `${spec.name} threw on top-level ${String(bad)}`);
      for (const btn of tabButtons) {
        assert.doesNotThrow(() => btn.click(), `${spec.name} tab click threw on top-level ${String(bad)}`);
      }
    }

    // 2. Every known key set directly to each bad value
    for (const bad of BAD_VALUES) {
      const snap = {};
      for (const key of spec.keys) snap[key] = bad;
      assert.doesNotThrow(() => panel.update(snap), `${spec.name} threw on keyed bad ${String(bad)}`);
      for (const btn of tabButtons) {
        assert.doesNotThrow(() => btn.click(), `${spec.name} tab click threw on keyed bad ${String(bad)}`);
      }
    }

    // 3. Deeply nested malformed array entries & objects
    for (const factory of spec.nestedFactories) {
      for (const bad of BAD_VALUES) {
        assert.doesNotThrow(() => panel.update(factory(bad)), `${spec.name} threw on nested ${String(bad)}`);
        for (const btn of tabButtons) {
          assert.doesNotThrow(() => btn.click(), `${spec.name} tab click threw on nested ${String(bad)}`);
        }
      }
    }

    // 4. Clean idempotent destroy()
    assert.doesNotThrow(() => panel.destroy());
    assert.doesNotThrow(() => panel.destroy());
    assert.doesNotThrow(() => panel.update({}));
  });
}

test('tier-3c: resource-spawn-alerts formats NaN and Infinity scores as 0.00', () => {
  const doc = createMockDocument();
  const container = createMockElement('div', doc);
  const panel = mountResourceSpawnAlertsPanel(container, makeRuntime({}), { document: doc });

  panel.update({
    rankings: [
      { id: 'r1', name: 'Iron', score: NaN, planets: ['tatooine'] },
      { id: 'r2', name: 'Steel', score: Infinity, planets: ['naboo'] },
      { id: 'r3', name: 'Copper', score: -Infinity, planets: ['corellia'] },
      { id: 'r4', name: 'Valid', score: 912.345, planets: ['rori'] },
    ],
  });

  const scoreCells = collectNodes(panel.el, (n) => n.className === 'parity-rsa-score');
  assert.deepEqual(
    scoreCells.map((c) => c.textContent),
    ['0.00', '0.00', '0.00', '912.35'],
  );

  const text = getAllText(panel.el);
  assert.equal(/\bNaN\b/.test(text), false);
  assert.equal(/\bInfinity\b/.test(text), false);

  panel.destroy();
});

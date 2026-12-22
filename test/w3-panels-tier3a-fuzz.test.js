import test from 'node:test';
import assert from 'node:assert/strict';

import { mountBountyHunterTrackingPanel } from '../public/parity-bounty-hunter-tracking.js';
import { mountCyberneticsImplantsPanel } from '../public/parity-cybernetics-implants.js';
import { mountEntertainerBandPanel } from '../public/parity-entertainer-band.js';
import { mountGuildCityElectionsPanel } from '../public/parity-guild-city-elections.js';
import { mountGuildSponsorMentorPanel } from '../public/parity-guild-sponsor-mentor.js';
import { mountHarvesterTelemetryPanel } from '../public/parity-harvester-telemetry.js';
import { mountInteriorCellsPortalPanel } from '../public/parity-interior-cells-portal.js';
import { mountInventoryPaperdollPanel } from '../public/parity-inventory-paperdoll.js';
import { mountShipyardPanel } from '../public/parity-jtl-shipyard.js';
import { mountOptionsKeybindsPanel } from '../public/parity-options-keybinds.js';
import { mountPlayerCityZoningPanel } from '../public/parity-player-city-zoning.js';
import { mountResourceSplitterCratesPanel } from '../public/parity-resource-splitter-crates.js';
import { mountSmugglerContrabandRoutesPanel } from '../public/parity-smuggler-contraband-routes.js';
import { mountSpacePanel } from '../public/parity-space.js';
import { mountStaticLootScriptsPanel } from '../public/parity-static-loot-scripts.js';
import { mountStorytellerEventsPanel } from '../public/parity-storyteller-events.js';
import { mountSupportKbBrowserPanel } from '../public/parity-support-kb-browser.js';
import { mountTicketTravelMapPanel } from '../public/parity-ticket-travel-map.js';
import { mountVendorTaxEconomicsPanel } from '../public/parity-vendor-tax-economics.js';
import { mountWorldClockRegionsPanel } from '../public/parity-world-clock-regions.js';
import { mountAppearanceTabWardrobePanel } from '../public/parity-appearance-tab-wardrobe.js';
import { mountChatTabsPanel } from '../public/parity-chat-tabs.js';

function makeMockDom() {
  class MockElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.name = '';
      this.placeholder = '';
      this.rows = 0;
      this.disabled = false;
      this.hidden = false;
      this.checked = false;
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

    removeAttribute(name) {
      this.attrs.delete(name);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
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

    dispatch(type, extra = {}) {
      const list = [...(this.listeners.get(type) ?? [])];
      const evt = { type, target: this, preventDefault() {}, ...extra };
      for (const fn of list) fn(evt);
    }

    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) child.findAll(predicate, out);
      return out;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    createTextNode(text) {
      const el = new MockElement('#text', doc);
      el.textContent = String(text);
      return el;
    },
  };

  return { doc, container: doc.createElement('div') };
}

function makeRuntime(initialSnap = {}) {
  let snap = initialSnap;
  const subs = new Set();
  return {
    getSnapshot() {
      return snap;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    push(next) {
      snap = next;
      for (const fn of subs) fn(next);
    },
    get subscriberCount() {
      return subs.size;
    },
  };
}

const FUZZ_CONTAINERS = [[null], [undefined], [42], 'bad', 123, {}];
const FUZZ_TOP_LEVEL = [{}, [null], [undefined], [42], 'bad', 123, null, undefined];

function setPath(target, path, value) {
  const parts = path.split('.');
  let cur = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') {
      cur[key] = {};
    }
    cur = cur[key];
  }
  cur[parts[parts.length - 1]] = value;
}

const PANEL_SPECS = [
  {
    name: 'parity-bounty-hunter-tracking',
    mount: mountBountyHunterTrackingPanel,
    paths: ['bounties', 'inFlightProbes', 'pingHistory', 'probes', 'probes.arakyd', 'probes.seeker', 'counts'],
    extraSnaps: (v) => [{ pingHistory: [{ seq: 1, coordinates: v }] }],
  },
  {
    name: 'parity-cybernetics-implants',
    mount: mountCyberneticsImplantsPanel,
    paths: ['slots', 'catalog', 'history', 'terminal', 'lastAction'],
    extraSnaps: (v) => [{ slots: [{ id: 's1', label: 'Arm', implant: v }], selectedSlot: 's1' }],
  },
  {
    name: 'parity-entertainer-band',
    mount: mountEntertainerBandPanel,
    paths: ['flourishes', 'performance', 'band', 'band.members', 'audience', 'audience.listeners', 'tips', 'tips.ledger'],
  },
  {
    name: 'parity-guild-city-elections',
    mount: mountGuildCityElectionsPanel,
    paths: ['candidates', 'citizens', 'termHistory', 'cycle', 'quorum', 'upkeep', 'electionResult'],
  },
  {
    name: 'parity-guild-sponsor-mentor',
    mount: mountGuildSponsorMentorPanel,
    paths: ['applications', 'pairings', 'motdHistory', 'currentMotd', 'stats'],
  },
  {
    name: 'parity-harvester-telemetry',
    mount: mountHarvesterTelemetryPanel,
    paths: ['summary', 'alerts', 'harvesters', 'selected', 'selected.resources', 'selected.estimate', 'recentEvents'],
    extraSnaps: (v) => [{ harvesters: [{ id: 'h1', name: 'Harv', estimate: v }] }],
  },
  {
    name: 'parity-interior-cells-portal',
    mount: mountInteriorCellsPortalPanel,
    paths: ['buildings', 'ignoreIntersectIds', 'history', 'stats', 'cameraPose'],
    extraSnaps: (v) => [{ buildingId: 'b1', buildings: [{ id: 'b1', name: 'House', cells: v, portals: v }] }],
  },
  {
    name: 'parity-inventory-paperdoll',
    mount: mountInventoryPaperdollPanel,
    paths: ['filteredItems', 'equipment', 'containerTree', 'bankItems', 'datapadItems', 'containers', 'selectedItem', 'capacity', 'capacity.inventory', 'capacity.bank', 'capacity.datapad', 'encumbrance'],
    extraSnaps: (v) => [{ containerTree: [{ id: 'c1', name: 'Bag', depth: 0, itemCount: 0, capacity: v, containers: v }] }],
  },
  {
    name: 'parity-jtl-shipyard',
    mount: mountShipyardPanel,
    paths: ['chassis', 'chassisList', 'slots', 'catalog', 'loadout', 'loadout.mass', 'loadout.reactor', 'loadout.totals', 'loadout.deltas', 'weapons', 'weapons.groups'],
    extraSnaps: (v) => [{ weapons: { groups: [{ groupId: 0, weapons: v }] } }],
  },
  {
    name: 'parity-options-keybinds',
    mount: mountOptionsKeybindsPanel,
    paths: ['schema', 'schema.network', 'options', 'derived', 'derived.flora', 'derived.audio', 'derived.camera', 'actions', 'conflicts', 'lastConflict', 'keybinds'],
    extraSnaps: (v) => [{ conflicts: [{ combo: 'F1', actions: v }] }],
  },
  {
    name: 'parity-player-city-zoning',
    mount: mountPlayerCityZoningPanel,
    paths: ['city', 'taxes', 'election', 'election.candidates', 'treasury', 'treasury.ledger', 'citizens'],
  },
  {
    name: 'parity-resource-splitter-crates',
    mount: mountResourceSplitterCratesPanel,
    paths: ['conservation', 'stacks', 'filteredStacks', 'filteredCrates', 'unpackedItems'],
  },
  {
    name: 'parity-smuggler-contraband-routes',
    mount: mountSmugglerContrabandRoutesPanel,
    paths: ['bay', 'economics', 'cargo', 'catalog', 'routes', 'factionHeat', 'bribe', 'slicer', 'lastScan', 'stats', 'ledger'],
    clickTabs: true,
  },
  {
    name: 'parity-space',
    mount: mountSpacePanel,
    paths: ['ship', 'ship.components', 'ship.componentBalance', 'flight', 'scene', 'radar', 'radar.contacts', 'missiles', 'missiles.active', 'weapons', 'weapons.registeredWeapons', 'weapons.groups', 'hyperspace', 'hyperspace.zones', 'miningSale', 'spaceGroup', 'spaceGroup.launchInvites', 'spaceGroup.terminals', 'msco'],
  },
  {
    name: 'parity-static-loot-scripts',
    mount: mountStaticLootScriptsPanel,
    paths: ['filteredCatalog', 'tiers', 'objects', 'selectedObjectScripts', 'filteredHistory', 'stats'],
  },
  {
    name: 'parity-storyteller-events',
    mount: mountStorytellerEventsPanel,
    paths: ['events', 'budget', 'budget.ledger', 'choreographyLog'],
    extraSnaps: (v) => [{ events: [{ id: 'e1', title: 'Evt', phase: 'active', radius: 10, entityCount: 0, remainingMs: 0, props: v, actors: v, effects: v }] }],
  },
  {
    name: 'parity-support-kb-browser',
    mount: mountSupportKbBrowserPanel,
    paths: ['categories', 'flatCategories', 'searchFilter', 'tickets', 'selectedTicket', 'selectedComments', 'searchResults', 'selectedArticle'],
    extraSnaps: (v) => [{ categories: [{ categoryId: 1, categoryName: 'Help', subCategories: v }], selectedTicketId: 1, selectedTicket: { ticketId: 1, status: 'open', categoryId: 1 } }],
  },
  {
    name: 'parity-ticket-travel-map',
    mount: mountTicketTravelMapPanel,
    paths: ['terminal', 'travelPoints', 'origin', 'destination', 'quote', 'lastPurchase', 'purchaseHistory', 'sectors', 'selectedSector', 'lastJump'],
    extraSnaps: (v) => [{ purchaseHistory: [{ ticketId: 't1', origin: v, destination: v, totalFare: 100 }] }],
  },
  {
    name: 'parity-vendor-tax-economics',
    mount: mountVendorTaxEconomicsPanel,
    paths: ['totals', 'vendors', 'skus', 'ledger', 'comparison', 'comparison.cities', 'comparison.vendors'],
  },
  {
    name: 'parity-world-clock-regions',
    mount: mountWorldClockRegionsPanel,
    paths: ['clock', 'sky', 'sky.solar', 'sky.moons', 'weather', 'weather.wind', 'weather.targetWind', 'regions', 'buildoutAreas', 'lastQuery', 'lastQuery.regions', 'lastQuery.buildoutAreas', 'lastQuery.exclusion'],
    extraSnaps: (v) => [{ regions: [{ key: 'r1', name: 'R', planet: 'tat', shape: 'rect', bounds: v }], buildoutAreas: [{ key: 'a1', scene: 'tat', area: 'a', bounds: v }] }],
  },
  {
    name: 'parity-appearance-tab-wardrobe',
    mount: mountAppearanceTabWardrobePanel,
    paths: ['slots', 'outfits'],
    extraSnaps: (v) => [{ slots: [{ slot: 'chest', label: 'Chest', category: 'top', item: v, hue: v }] }],
  },
  {
    name: 'parity-chat-tabs',
    mount: mountChatTabsPanel,
    paths: ['tabs', 'messages'],
    extraSnaps: (v) => [{ tabs: [{ id: 't1', title: 'Main', active: true, unread: 0, channels: v, messages: v }] }],
  },
];

for (const spec of PANEL_SPECS) {
  test(`tier3a fuzz: ${spec.name} survives malformed snapshots and destroys cleanly`, () => {
    const { doc, container } = makeMockDom();
    const runtime = makeRuntime({});
    const panel = spec.mount(container, runtime, { document: doc });

    assert.equal(typeof panel.update, 'function');
    assert.equal(typeof panel.destroy, 'function');

    // Top-level fuzz inputs
    for (const payload of FUZZ_TOP_LEVEL) {
      assert.doesNotThrow(
        () => panel.update(payload),
        `${spec.name} threw on top-level payload ${JSON.stringify(payload)}`,
      );
      assert.doesNotThrow(
        () => runtime.push(payload),
        `${spec.name} threw on subscribed top-level payload ${JSON.stringify(payload)}`,
      );
    }

    // Per-field array/container fuzz inputs
    const tabButtons = spec.clickTabs
      ? panel.el.findAll((el) => el.getAttribute('role') === 'tab')
      : [];

    const runAcrossTabs = (snap, label) => {
      assert.doesNotThrow(() => panel.update(snap), `${spec.name} threw on ${label}`);
      for (const btn of tabButtons) {
        assert.doesNotThrow(() => btn.dispatch('click'), `${spec.name} tab click threw on ${label}`);
        assert.doesNotThrow(() => panel.update(snap), `${spec.name} post-tab update threw on ${label}`);
      }
    };

    for (const path of spec.paths) {
      for (const val of FUZZ_CONTAINERS) {
        const snap = {};
        setPath(snap, path, val);
        runAcrossTabs(snap, `${path}=${JSON.stringify(val)}`);
      }
    }

    if (typeof spec.extraSnaps === 'function') {
      for (const val of FUZZ_CONTAINERS) {
        for (const snap of spec.extraSnaps(val)) {
          runAcrossTabs(snap, `extra(${JSON.stringify(val)})`);
        }
      }
    }

    // Also verify mounting directly with each top-level fuzz snapshot survives and destroys cleanly
    for (const payload of FUZZ_TOP_LEVEL) {
      const m = makeMockDom();
      const rt = makeRuntime(payload);
      const p = spec.mount(m.container, rt, { document: m.doc });
      assert.doesNotThrow(() => p.destroy(), `${spec.name} destroy threw for initial ${JSON.stringify(payload)}`);
    }

    // Verify destroy unsubscribes, detaches, is idempotent, and post-destroy update is a no-op
    assert.doesNotThrow(() => panel.destroy());
    assert.equal(runtime.subscriberCount, 0, `${spec.name} leaked subscriber after destroy()`);
    assert.equal(container.children.length, 0, `${spec.name} did not detach root element on destroy()`);
    assert.doesNotThrow(() => panel.update({}));
    assert.doesNotThrow(() => panel.destroy());
  });
}

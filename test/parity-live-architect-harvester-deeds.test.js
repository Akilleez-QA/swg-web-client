import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARCHITECT_DEED_BUIO_SCHEMA_READY,
  ARCHITECT_DEED_CATALOG,
  ARCHITECT_DEED_CATEGORIES,
  ARCHITECT_DEED_INSO_SCHEMA_READY,
  ARCHITECT_DEED_LIMITS,
  ARCHITECT_DEFAULT_COMPARE_IDS,
  createArchitectHarvesterDeedsRuntime,
} from '../lib/parity/live-architect-harvester-deeds.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from '../lib/parity/object-baselines-ext.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import { mountArchitectHarvesterDeedsPanel } from '../public/parity-architect-harvester-deeds.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    type: '',
    value: '',
    checked: false,
    hidden: false,
    textContent: '',
    dataset: {},
    parentNode: null,
    childNodes: [],
    ownerDocument,
    get firstChild() {
      return this.childNodes[0] ?? null;
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeEventListener(event, fn) {
      const list = listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event) ?? [])];
      for (const fn of list) fn({ type: event, target: this });
    },
    listenerCount(event) {
      return listeners.get(event)?.length ?? 0;
    },
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.childNodes) {
        child.findAll(pred, out);
      }
      return out;
    },
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    },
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

test('wires INSO/BUIO schemas, index tags, SAFE_KEY_RE, and full classic deed catalog', () => {
  assert.equal(ARCHITECT_DEED_INSO_SCHEMA_READY, true);
  assert.equal(ARCHITECT_DEED_BUIO_SCHEMA_READY, true);
  assert.ok(EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO][BASELINE_PACKAGE_IDS.UI]);
  assert.ok(EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO][BASELINE_PACKAGE_IDS.SHARED]);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.INSO), true);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.BUIO), true);

  assert.deepEqual(ARCHITECT_DEED_CATEGORIES, ['housing', 'civic', 'harvester', 'factory']);
  assert.equal(ARCHITECT_DEED_LIMITS.defaultMaxLots, 10);
  assert.ok(ARCHITECT_DEED_CATALOG.length >= 25);

  const ids = new Set(ARCHITECT_DEED_CATALOG.map((d) => d.id));
  for (const requiredId of [
    'small_house',
    'medium_house',
    'large_house',
    'guild_hall',
    'city_hall',
    'cantina',
    'shuttleport',
    'merchant_tent',
    'personal_mineral_harvester',
    'heavy_mineral_harvester',
    'elite_mineral_harvester',
    'personal_chemical_harvester',
    'heavy_chemical_harvester',
    'elite_chemical_harvester',
    'personal_gas_harvester',
    'heavy_gas_harvester',
    'elite_gas_harvester',
    'personal_flora_harvester',
    'heavy_flora_harvester',
    'elite_flora_harvester',
    'personal_water_harvester',
    'heavy_water_harvester',
    'elite_water_harvester',
    'solar_harvester',
    'wind_harvester',
    'equipment_factory',
    'food_chemical_factory',
    'structure_factory',
    'wearables_factory',
  ]) {
    assert.equal(ids.has(requiredId), true, `Missing catalog deed: ${requiredId}`);
    assert.equal(SAFE_KEY_RE.test(requiredId), true, `Deed ID failed SAFE_KEY_RE: ${requiredId}`);
  }

  const rt = createArchitectHarvesterDeedsRuntime();
  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.insoTag, OBJECT_TAGS.INSO);
  assert.equal(snap.parity.buioTag, OBJECT_TAGS.BUIO);
  assert.equal(snap.parity.insoSchemaReady, true);
  assert.equal(snap.parity.buioSchemaReady, true);
  assert.ok(snap.parity.insoUiFields.includes('extractionRateMax'));
  assert.ok(snap.parity.insoUiFields.includes('hopperContentsMax'));
  assertDeepFrozen(snap);
});

test('lot budget enforcement, civic lot exemptions, update validation, and overBudget detection', () => {
  const rt = createArchitectHarvesterDeedsRuntime();
  assert.equal(rt.getSnapshot().lotBudget.maxLots, 10);

  // Add medium house (2 lots) + elite mineral (5 lots) + city hall (0 lots exempt)
  const r1 = rt.addDeedPlan({ id: 'h1', deedId: 'medium_house', quantity: 1 });
  assert.equal(r1.ok, true);
  assert.equal(r1.usedLots, 2);
  assert.equal(r1.remainingLots, 8);

  const r2 = rt.addDeedPlan({ id: 'm1', deedId: 'elite_mineral_harvester', quantity: 1 });
  assert.equal(r2.ok, true);
  assert.equal(r2.usedLots, 7);

  const r3 = rt.addDeedPlan({ id: 'ch1', deedId: 'city_hall', quantity: 1 });
  assert.equal(r3.ok, true);
  assert.equal(r3.usedLots, 7);

  // Adding guild hall (5 lots) would hit 12 > 10 -> rejected cleanly
  const rOver = rt.addDeedPlan({ id: 'gh1', deedId: 'guild_hall', quantity: 1 });
  assert.equal(rOver.ok, false);
  assert.equal(rOver.code, 'lot_budget_exceeded');
  assert.equal(rt.getSnapshot().plans.length, 3);

  // Updating medium house to qty 3 would hit 11 > 10 -> rejected cleanly
  const uOver = rt.updateDeedPlan('h1', { quantity: 3 });
  assert.equal(uOver.ok, false);
  assert.equal(uOver.code, 'lot_budget_exceeded');
  assert.equal(rt.getSnapshot().lotBudget.usedLots, 7);

  // Updating medium house to qty 2 hits 9 <= 10 -> ok
  const uOk = rt.updateDeedPlan('h1', { quantity: 2 });
  assert.equal(uOk.ok, true);
  assert.equal(uOk.usedLots, 9);
  assert.equal(uOk.remainingLots, 1);

  // Lowering lot budget below used lots flags overBudget without deleting plans
  const bLow = rt.setLotBudget(5);
  assert.equal(bLow.ok, true);
  assert.equal(bLow.overBudget, true);
  assert.equal(rt.getSnapshot().lotBudget.overBudget, true);
  assert.equal(rt.getSnapshot().lotBudget.remainingLots, -4);

  // Remove plan and confirm lot recovery
  const rem = rt.removeDeedPlan('m1');
  assert.equal(rem.ok, true);
  assert.equal(rem.usedLots, 4);
  assert.equal(rt.getSnapshot().lotBudget.overBudget, false);
});

test('maintenance, power burn, BER extraction, hopper fill, and power depletion math', () => {
  const rt = createArchitectHarvesterDeedsRuntime({ maxLots: 20 });

  // Heavy Mineral Harvester: 2 lots, 30 cr/hr, 50 pwr/hr, BER 7, hopper 65000
  const h = rt.addDeedPlan({
    id: 'heavy_min',
    deedId: 'heavy_mineral_harvester',
    quantity: 2,
    berMultiplier: 1.5,
    concentrationPct: 80,
    powerReserve: 1000,
    escrowCredits: 1440,
  });
  assert.equal(h.ok, true);
  const m = h.plan.metrics;
  assert.equal(m.lotsUsed, 4);
  assert.equal(m.baseMaintPerHour, 60);
  assert.equal(m.effectiveMaintPerHour, 60);
  assert.equal(m.maintPerDay, 1440);
  assert.equal(m.maintPerWeek, 10080);
  assert.equal(m.powerPerHour, 100);
  assert.equal(m.powerPerDay, 2400);
  assert.equal(m.powerPerWeek, 16800);
  assert.equal(m.effectiveBer, 10.5);
  // 10.5 * 60 * 0.8 * 2 = 1008 units/hr
  assert.equal(m.extractionPerHour, 1008);
  assert.equal(m.extractionPerDay, 24192);
  assert.equal(m.powerDepletionHours, 10);
  assert.equal(m.escrowRunwayHours, 24);
  // 130000 / 1008 = 128.97 hours
  assert.equal(m.hopperFillHours, 128.97);

  // Solar generator is self-powered (0 power draw)
  const s = rt.addDeedPlan({ id: 'sol', deedId: 'solar_harvester', quantity: 1 });
  assert.equal(s.ok, true);
  assert.equal(s.plan.selfPowered, true);
  assert.equal(s.plan.metrics.powerPerHour, 0);
  assert.equal(s.plan.metrics.extractionPerHour, 360);

  // Deactivating heavy harvester stops power burn & extraction, maintenance continues
  rt.updateDeedPlan('heavy_min', { active: false });
  const snap = rt.getSnapshot();
  assert.equal(snap.totals.powerPerHour, 0);
  assert.equal(snap.totals.extractionPerHour, 360);
  assert.equal(snap.totals.effectiveMaintPerHour, 75);
});

test('city tax and discount scaling updates maintenance accurately and rejects out-of-range values', () => {
  const rt = createArchitectHarvesterDeedsRuntime();
  rt.addDeedPlan({ id: 'f1', deedId: 'equipment_factory', quantity: 1 }); // 40 cr/hr

  assert.equal(rt.setCityTaxRate(15).ok, true);
  assert.equal(rt.getSnapshot().taxMultiplier, 1.15);
  assert.equal(rt.getSnapshot().totals.effectiveMaintPerHour, 46);
  assert.equal(rt.getSnapshot().totals.maintPerDay, 1104);
  assert.equal(rt.getSnapshot().totals.maintPerWeek, 7728);

  // City discount (-10%)
  assert.equal(rt.setCityTaxRate(-10).ok, true);
  assert.equal(rt.getSnapshot().taxMultiplier, 0.9);
  assert.equal(rt.getSnapshot().totals.effectiveMaintPerHour, 36);
  assert.equal(rt.getSnapshot().totals.maintPerDay, 864);

  // Out of range & non-finite rejected without mutating state
  assert.equal(rt.setCityTaxRate(51).code, 'invalid_tax_rate');
  assert.equal(rt.setCityTaxRate(-26).code, 'invalid_tax_rate');
  assert.equal(rt.setCityTaxRate(Number.NaN).code, 'invalid_tax_rate');
  assert.equal(rt.getSnapshot().cityTaxRate, -10);
});

test('compareDeeds produces exact matrix, efficiency leaders, and guards invalid IDs', () => {
  const rt = createArchitectHarvesterDeedsRuntime({ cityTaxRate: 20 });
  const cmp = rt.compareDeeds([
    'personal_mineral_harvester',
    'heavy_mineral_harvester',
    'elite_mineral_harvester',
    'wind_harvester',
    'small_house',
  ]);
  assert.equal(cmp.ok, true);
  assert.equal(cmp.taxMultiplier, 1.2);
  assert.equal(cmp.entries.length, 5);
  assert.equal(cmp.bestBy.highestBerPerLot, 'wind_harvester');
  assert.equal(cmp.bestBy.highestBerPerPower, 'elite_mineral_harvester');
  assert.equal(cmp.bestBy.lowestMaintPerLot, 'elite_mineral_harvester');
  assertDeepFrozen(cmp);

  // Default compare works
  const def = rt.compareDeeds();
  assert.equal(def.ok, true);
  assert.equal(def.entries.length, ARCHITECT_DEFAULT_COMPARE_IDS.length);

  // Guards
  assert.equal(rt.compareDeeds('not_array').code, 'invalid_deed_list');
  assert.equal(rt.compareDeeds([]).code, 'empty_deed_list');
  assert.equal(rt.compareDeeds(['__proto__']).code, 'invalid_deed_id');
  assert.equal(rt.compareDeeds(['no_such_deed']).code, 'unknown_deed');
});

test('simulateDays calculates N-day escrow projection, shortfalls, energy cost, and power depletion', () => {
  const rt = createArchitectHarvesterDeedsRuntime({ maxLots: 20 });
  // Maint: 30 cr/hr -> 720 cr/day. Power: 50 pwr/hr -> 1200 pwr/day.
  rt.addDeedPlan({
    id: 'hm1',
    deedId: 'heavy_mineral_harvester',
    quantity: 1,
    escrowCredits: 3000,
    powerReserve: 4000,
    concentrationPct: 100,
  });

  // 10-day forecast with energy cost 0.5 cr/unit -> daily energy = 600, total = 1320/day
  const sim = rt.simulateDays(10, { energyUnitCost: 0.5 });
  assert.equal(sim.ok, true);
  assert.equal(sim.days, 10);
  assert.equal(sim.dailyMaintCredits, 720);
  assert.equal(sim.dailyEnergyCredits, 600);
  assert.equal(sim.dailyTotalCredits, 1320);
  assert.equal(sim.daysFunded, 2); // day 1: 1680 left, day 2: 360 left, day 3: -960
  assert.equal(sim.firstShortfallDay, 3);
  assert.equal(sim.totalCredits, 13200);
  assert.equal(sim.endingTreasury, -10200);
  assert.equal(sim.shortfallCredits, 10200);
  // Power: 4000 / 1200 -> day 3 has 400 left, day 4 depletes to 0
  assert.equal(sim.firstPowerDepletionDay, 4);
  assert.equal(sim.endingPowerUnits, 0);
  assert.equal(sim.schedule.length, 10);
  assertDeepFrozen(sim);

  // Override treasury to fully fund 10 days
  const funded = rt.simulateDays(10, { startingTreasury: 10000, energyUnitCost: 0 });
  assert.equal(funded.ok, true);
  assert.equal(funded.daysFunded, 10);
  assert.equal(funded.firstShortfallDay, null);
  assert.equal(funded.endingTreasury, 2800);
  assert.equal(funded.shortfallCredits, 0);

  // Bounds guards
  assert.equal(rt.simulateDays(0).code, 'invalid_days');
  assert.equal(rt.simulateDays(366).code, 'invalid_days');
  assert.equal(rt.simulateDays(Number.NaN).code, 'invalid_days');
  assert.equal(rt.simulateDays(5, { startingTreasury: Number.POSITIVE_INFINITY }).code, 'invalid_treasury');
});

test('prototype-key, non-finite, cap guards, monotonic clock, subscribe, and reset', () => {
  let fakeNow = 0;
  const rt = createArchitectHarvesterDeedsRuntime({
    maxLots: 50,
    maxPlans: 3,
    clock: () => fakeNow,
  });

  // Prototype-key guards
  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString']) {
    assert.equal(rt.addDeedPlan({ id: badKey, deedId: 'small_house' }).code, 'invalid_plan_id');
    assert.equal(rt.addDeedPlan({ deedId: badKey }).code, 'invalid_deed_id');
    assert.equal(rt.removeDeedPlan(badKey).code, 'invalid_plan_id');
    assert.equal(rt.updateDeedPlan(badKey, { active: false }).code, 'invalid_plan_id');
  }
  const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"deedId":"small_house"}');
  assert.equal(rt.addDeedPlan(protoPayload).code, 'forbidden_key');
  assert.equal(({}).polluted, undefined);

  // Non-finite guards
  assert.equal(rt.addDeedPlan({ deedId: 'small_house', quantity: Number.NaN }).code, 'invalid_quantity');
  assert.equal(rt.addDeedPlan({ deedId: 'small_house', escrowCredits: Number.POSITIVE_INFINITY }).code, 'invalid_escrow');
  assert.equal(rt.addDeedPlan({ deedId: 'small_house', powerReserve: Number.NEGATIVE_INFINITY }).code, 'invalid_power_reserve');
  assert.equal(rt.setLotBudget(Number.NaN).code, 'invalid_lot_budget');

  // Monotonic tick
  assert.equal(rt.getSnapshot().nowMs, 0);
  fakeNow = 5000;
  assert.equal(rt.tick().nowMs, 5000);
  const tBack = rt.tick(2000);
  assert.equal(tBack.advanced, false);
  assert.equal(tBack.nowMs, 5000);
  const tNan = rt.tick(Number.NaN);
  assert.equal(tNan.advanced, false);
  assert.equal(tNan.nowMs, 5000);

  // Plan cap enforcement + subscribe notifications
  let notifyCount = 0;
  const unsub = rt.subscribe(() => {
    notifyCount += 1;
  });
  assert.equal(rt.addDeedPlan({ id: 'p1', deedId: 'small_house' }).ok, true);
  assert.equal(rt.addDeedPlan({ id: 'p2', deedId: 'small_house' }).ok, true);
  assert.equal(rt.addDeedPlan({ id: 'p3', deedId: 'small_house' }).ok, true);
  assert.equal(rt.addDeedPlan({ id: 'p4', deedId: 'small_house' }).code, 'plan_limit_reached');
  assert.equal(notifyCount, 3);

  unsub();
  unsub();
  rt.reset();
  assert.equal(notifyCount, 3);
  assert.equal(rt.getSnapshot().plans.length, 0);
  assert.equal(rt.getSnapshot().nowMs, 5000);

  // Explicit resetClock with fixed initialNowMs
  const rt2 = createArchitectHarvesterDeedsRuntime({ initialNowMs: 100 });
  assert.equal(rt2.tick(900).nowMs, 900);
  rt2.reset({ resetClock: true });
  assert.equal(rt2.getSnapshot().nowMs, 100);
});

test('panel mounts with 3 tabs, renders XSS verbatim via textContent, drives interactions, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createArchitectHarvesterDeedsRuntime({ maxLots: 10 });
  const panel = mountArchitectHarvesterDeedsPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'architect-harvester-deeds');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'architect-harvester-deeds');
  assert.equal(panel.el.parentNode, container);

  const tabBtns = panel.el.findAll((n) => n.dataset.tab !== undefined);
  assert.deepEqual(
    tabBtns.map((b) => b.textContent),
    ['Lot Planner', 'Deed Compare', 'Escrow Forecast'],
  );

  // Initial tab visibility
  const plannerTab = panel.el.findOne((n) => n.dataset.tabPanel === 'lot-planner');
  const compareTab = panel.el.findOne((n) => n.dataset.tabPanel === 'deed-compare');
  const escrowTab = panel.el.findOne((n) => n.dataset.tabPanel === 'escrow-forecast');
  assert.equal(plannerTab.hidden, false);
  assert.equal(compareTab.hidden, true);
  assert.equal(escrowTab.hidden, true);

  // Add deed plan with XSS payload
  const xssLabel = '<img src=x onerror=alert(1)>';
  panel.el.findOne((n) => n.dataset.role === 'deed-select').value = 'personal_mineral_harvester';
  panel.el.findOne((n) => n.dataset.role === 'deed-quantity-input').value = '2';
  panel.el.findOne((n) => n.dataset.role === 'deed-label-input').value = xssLabel;
  panel.el.findOne((n) => n.dataset.role === 'deed-escrow-input').value = '1500';
  panel.el.findOne((n) => n.dataset.role === 'deed-power-input').value = '1000';
  panel.el.findOne((n) => n.dataset.role === 'add-deed-plan').dispatchEvent('click');

  assert.equal(rt.getSnapshot().plans.length, 1);
  assert.equal(rt.getSnapshot().lotBudget.usedLots, 2);
  const renderedLabel = panel.el.findOne((n) => n.dataset.role === 'plan-label');
  assert.ok(renderedLabel.textContent.includes(xssLabel), 'XSS payload must stay literal textContent');

  // Switch to Deed Compare tab & run compare
  panel.el.findOne((n) => n.dataset.tab === 'deed-compare').dispatchEvent('click');
  assert.equal(compareTab.hidden, false);
  assert.equal(plannerTab.hidden, true);
  panel.el.findOne((n) => n.dataset.role === 'run-compare').dispatchEvent('click');
  assert.ok(panel.el.findAll((n) => n.dataset.role === 'compare-row').length >= 1);

  // Switch to Escrow Forecast tab & run 14-day forecast
  panel.el.findOne((n) => n.dataset.tab === 'escrow-forecast').dispatchEvent('click');
  assert.equal(escrowTab.hidden, false);
  panel.el.findOne((n) => n.dataset.role === 'forecast-days-input').value = '14';
  panel.el.findOne((n) => n.dataset.role === 'run-forecast').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset.role === 'escrow-row').length, 14);

  // Idempotent destroy removes listeners & detaches
  const applyBudgetBtn = panel.el.findOne((n) => n.dataset.role === 'apply-lot-budget');
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  assert.equal(applyBudgetBtn.listenerCount('click'), 0);
  panel.update(rt.getSnapshot());
});

test('static purity and branding audit across all 3 files', () => {
  const files = [
    'lib/parity/live-architect-harvester-deeds.js',
    'public/parity-architect-harvester-deeds.js',
    'test/parity-live-architect-harvester-deeds.test.js',
  ];
  const forbiddenBrand1 = new RegExp('leg' + 'ends', 'i');
  const forbiddenBrand2 = new RegExp('led' + 'gend', 'i');
  const nodeBufWord = new RegExp('\\b' + 'Buf' + 'fer' + '\\b');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const rngRe = new RegExp('\\bMath\\.' + 'random\\s*\\(');
  const dateNowRe = new RegExp('\\bDate\\.' + 'now\\s*\\(');

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(forbiddenBrand1.test(src), false, `${rel} contains forbidden brand term`);
    assert.equal(forbiddenBrand2.test(src), false, `${rel} contains forbidden brand typo`);
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(rngRe.test(src), false, `${rel} uses non-deterministic RNG`);
    assert.equal(dateNowRe.test(src), false, `${rel} uses wall-clock fallback`);
    assert.equal(nodeBufWord.test(src), false, `${rel} mentions forbidden global word`);
  }

  for (const rel of files.slice(0, 2)) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(/['"]node:/.test(src), false, `${rel} imports node:*`);
  }

  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-architect-harvester-deeds.js'), 'utf8');
  const unsafeSinks = [
    new RegExp('\\b' + 'inner' + 'HTML\\b'),
    new RegExp('\\b' + 'outer' + 'HTML\\b'),
    new RegExp('\\b' + 'insertAdjacent' + 'HTML\\b'),
    new RegExp('\\b' + 'document\\.' + 'write\\b'),
    new RegExp('\\b' + 'ev' + 'al\\s*\\('),
    new RegExp('\\bnew\\s+' + 'Func' + 'tion\\b'),
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-architect-harvester-deeds.js matched unsafe sink ${re}`);
  }
});

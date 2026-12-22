import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTRABAND_CATALOG,
  CONTRABAND_CATEGORIES,
  CONTRABAND_FACTIONS,
  CONTRABAND_ROUTE_CATALOG,
  INSPECTION_OUTCOMES,
  SLICER_RANKS,
  SMUGGLER_ROUTE_LIMITS,
  SMUGGLER_ROUTE_MEDIATOR_MODELS,
  SMUGGLER_ROUTE_WIRE_MESSAGES,
  computeDeterministicScanScore,
  computeEffectiveInspectionRisk,
  computeRouteEconomics,
  createSmugglerContrabandRoutesRuntime,
} from '../lib/parity/live-smuggler-contraband-routes.js';
import { SMUGGLER_SLICING_LIMITS } from '../lib/parity/live-smuggler-slicing.js';
import { mountSmugglerContrabandRoutesPanel } from '../public/parity-smuggler-contraband-routes.js';

function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }

    getAttribute(name) {
      return this.attributes.get(String(name)) ?? null;
    }

    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.push(child);
      child.parentNode = this;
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

    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }

    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }

    addEventListener(type, fn) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }

    removeEventListener(type, fn) {
      const set = this.listeners.get(type);
      if (set) set.delete(fn);
    }

    dispatch(type, event = {}) {
      if (this.disabled && type === 'click') return;
      const set = this.listeners.get(type);
      if (!set) return;
      const ev = { type, target: this, preventDefault() {}, ...event };
      for (const fn of [...set]) fn(ev);
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

function totalListeners(node) {
  let count = 0;
  for (const set of node.listeners?.values?.() ?? []) count += set.size;
  for (const child of node.children ?? []) count += totalListeners(child);
  return count;
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected nested snapshot value to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => now,
    advance: (delta) => {
      now += delta;
      return now;
    },
  };
}

test('parity wiring aligns with ui-mediators, parity index, and slicing heat limits', () => {
  assert.ok(SMUGGLER_ROUTE_WIRE_MESSAGES.length >= 6);
  const byName = new Map(SMUGGLER_ROUTE_WIRE_MESSAGES.map((m) => [m.name, m.owner]));
  assert.equal(byName.get('BeginTradeMessage'), 'trade-messages');
  assert.equal(byName.get('EnterTicketPurchaseModeMessage'), 'galaxy-messages');
  assert.equal(byName.get('PlanetTravelPointListRequest'), 'client-request-messages');
  assert.equal(byName.get('FactionResponseMessage'), 'character-messages');
  assert.equal(byName.get('SuiCreatePageMessage'), 'core-world-messages');

  assert.ok(SMUGGLER_ROUTE_MEDIATOR_MODELS.includes('HudCooldownTracker'));
  assert.ok(SMUGGLER_ROUTE_MEDIATOR_MODELS.includes('PlanetMapModel'));
  assert.ok(SMUGGLER_ROUTE_MEDIATOR_MODELS.includes('TicketTravelModel'));

  assert.equal(SMUGGLER_ROUTE_LIMITS.maxHeat, SMUGGLER_SLICING_LIMITS.maxHeat);
  assert.equal(SMUGGLER_ROUTE_LIMITS.heatFlagThreshold, SMUGGLER_SLICING_LIMITS.inspectionFlagThreshold);
  assertDeepFrozen(CONTRABAND_CATALOG);
  assertDeepFrozen(CONTRABAND_ROUTE_CATALOG);
  assertDeepFrozen(SLICER_RANKS);
  assertDeepFrozen(SMUGGLER_ROUTE_LIMITS);
});

test('contraband catalog covers all 5 categories and enforces bay weight/slot caps', () => {
  const categories = new Set(CONTRABAND_CATALOG.map((c) => c.category));
  for (const required of CONTRABAND_CATEGORIES) {
    assert.equal(categories.has(required), true, `Missing category ${required}`);
  }

  const rt = createSmugglerContrabandRoutesRuntime({
    maxBayWeight: 20,
    maxBaySlots: 2,
    initialNowMs: 0,
  });
  assert.equal(rt.getSnapshot().nowMs, 0);

  // Load 1 weapon (12 wt) -> ok
  const r1 = rt.loadCargo('illegal_weapons', 1);
  assert.equal(r1.ok, true);
  assert.equal(r1.snapshot.bay.usedWeight, 12);
  assert.equal(r1.snapshot.bay.usedSlots, 1);

  // Loading another weapon (24 wt) exceeds maxBayWeight 20
  assert.equal(rt.loadCargo('illegal_weapons', 1).reason, 'bay_weight_exceeded');

  // Fill 2nd slot with forged permits (2 wt)
  const r2 = rt.loadCargo({ cargoId: 'forged_permits', quantity: 2 });
  assert.equal(r2.ok, true);
  assert.equal(r2.snapshot.bay.usedWeight, 14);
  assert.equal(r2.snapshot.bay.usedSlots, 2);

  // 3rd distinct cargo hits bay_slots_full
  assert.equal(rt.loadCargo('black_market_stims', 1).reason, 'bay_slots_full');

  // Stacking inside existing slot still allowed within weight cap
  const r3 = rt.loadCargo('forged_permits', 3);
  assert.equal(r3.ok, true);
  assert.equal(r3.snapshot.bay.usedWeight, 17);

  // Unload partial and full
  const u1 = rt.unloadCargo('forged_permits', 2);
  assert.equal(u1.ok, true);
  assert.equal(u1.remaining, 3);
  const u2 = rt.unloadCargo('forged_permits');
  assert.equal(u2.ok, true);
  assert.equal(u2.remaining, 0);
  assert.equal(u2.snapshot.bay.usedSlots, 1);
  assert.equal(rt.unloadCargo('forged_permits').reason, 'cargo_not_loaded');
});

test('route catalog spans SWG Source planets and scan outcomes are deterministic', () => {
  const planets = new Set();
  for (const r of CONTRABAND_ROUTE_CATALOG) {
    planets.add(r.originPlanet);
    planets.add(r.destinationPlanet);
  }
  for (const p of ['Tatooine', 'Corellia', 'Naboo', 'Lok', 'Dantooine', 'Talus', 'Dathomir', 'Rori', 'Endor', 'Yavin 4']) {
    assert.equal(planets.has(p), true, `Expected planet ${p}`);
  }

  const s1 = computeDeterministicScanScore({
    seed: 'alpha-seed',
    scanSeq: 1,
    routeId: 'corellia_dathomir',
    cargoSignature: 'spice_glitterstim:2',
    nowMs: 1000,
    checkpointLabel: 'Checkpoint A',
  });
  const s2 = computeDeterministicScanScore({
    seed: 'alpha-seed',
    scanSeq: 1,
    routeId: 'corellia_dathomir',
    cargoSignature: 'spice_glitterstim:2',
    nowMs: 1000,
    checkpointLabel: 'Checkpoint A',
  });
  assert.deepEqual(s1, s2);

  // Two runtimes with identical seed, clock, cargo, and route yield identical scan outcomes.
  const rtA = createSmugglerContrabandRoutesRuntime({ seed: 'det-seed', initialNowMs: 0 });
  const rtB = createSmugglerContrabandRoutesRuntime({ seed: 'det-seed', initialNowMs: 0 });
  for (const rt of [rtA, rtB]) {
    assert.equal(rt.selectRoute('corellia_dathomir').ok, true);
    assert.equal(rt.loadCargo('spice_ryll', 2).ok, true);
    assert.equal(rt.loadCargo('restricted_datadiscs', 1).ok, true);
  }
  const scanA = rtA.triggerScanCheck('Orbital Customs');
  const scanB = rtB.triggerScanCheck('Orbital Customs');
  assert.equal(scanA.ok, true);
  assert.deepEqual(scanA.scan, scanB.scan);
  assert.ok(Object.values(INSPECTION_OUTCOMES).includes(scanA.scan.outcome));
});

test('bribe and slicer cooldown mitigation reduce risk and expire via monotonic tick', () => {
  const clock = makeClock(0);
  const rt = createSmugglerContrabandRoutesRuntime({
    clock: clock.now,
    seed: 'mitigate-seed',
    initialNowMs: 0,
  });

  rt.selectRoute('corellia_dathomir');
  rt.loadCargo('illegal_weapons', 1);
  const baseRisk = rt.getSnapshot().effectiveRiskPct;

  // Raise slicer rank to 3 -> lowers risk and starts slicer cooldown.
  const sr = rt.setSlicerRank(3);
  assert.equal(sr.ok, true);
  assert.equal(sr.cooldownMs, SMUGGLER_ROUTE_LIMITS.slicerCooldownMs);
  assert.ok(sr.snapshot.effectiveRiskPct < baseRisk);
  assert.equal(sr.snapshot.effectiveRiskPct, Math.round((baseRisk - 18) * 10) / 10);

  // Slicer rank change blocked while on cooldown.
  assert.equal(rt.setSlicerRank(4).reason, 'slicer_cooldown_active');

  // Activate bribe -> further lowers risk and starts scaled bribe cooldown.
  const bribe = rt.activateBribe();
  assert.equal(bribe.ok, true);
  assert.equal(bribe.bribeCostCredits, SMUGGLER_ROUTE_LIMITS.bribeCostCredits);
  assert.equal(bribe.cooldownMs, Math.round(SMUGGLER_ROUTE_LIMITS.bribeCooldownMs * 0.76));
  assert.equal(bribe.snapshot.bribe.active, true);
  assert.ok(bribe.snapshot.effectiveRiskPct < sr.snapshot.effectiveRiskPct);

  // Bribe blocked while on cooldown.
  assert.equal(rt.activateBribe().reason, 'bribe_cooldown_active');

  // Advance past bribe duration (30s) but before bribe cooldown (34.2s).
  clock.advance(30_000);
  const afterDuration = rt.tick(clock.now());
  assert.equal(afterDuration.bribe.active, false);
  assert.equal(afterDuration.bribe.ready, false);

  // Advance past bribe cooldown.
  clock.advance(5_000);
  const afterBribeCd = rt.tick(clock.now());
  assert.equal(afterBribeCd.bribe.ready, true);
  assert.equal(afterBribeCd.slicer.ready, false);

  // Advance past slicer cooldown (60s total).
  clock.advance(25_000);
  const afterSlicerCd = rt.tick(clock.now());
  assert.equal(afterSlicerCd.slicer.ready, true);
  assert.equal(rt.setSlicerRank(4).ok, true);
});

test('faction heat accumulates on deliveries/scans and decays monotonically via tick', () => {
  const clock = makeClock(0);
  const rt = createSmugglerContrabandRoutesRuntime({
    clock: clock.now,
    seed: 'heat-decay-seed',
    initialNowMs: 0,
  });

  // Neutral route has heatDecayMod = 1.2
  rt.selectRoute('naboo_lok');
  rt.loadCargo('spice_glitterstim', 5); // 5 * 6 = 30 heat
  const d1 = rt.completeDelivery();
  assert.equal(d1.ok, true);
  assert.equal(d1.snapshot.heat, 30);
  assert.equal(d1.snapshot.factionHeat.neutral, 30);
  assert.equal(d1.snapshot.factionHeat.imperial, 0);

  // Pure future snapshot does not mutate internal state.
  const futureView = rt.getSnapshot(10_000);
  assert.equal(futureView.heat, 12); // 30 - (10 * 1.5 * 1.2)
  assert.equal(rt.getSnapshot().heat, 30);

  // Real monotonic tick decays global and faction heat.
  clock.advance(10_000);
  const afterTick = rt.tick(clock.now());
  assert.equal(afterTick.heat, 12);
  assert.equal(afterTick.factionHeat.neutral, 12);

  // Backwards tick is rejected and logs warning without changing heat.
  const backTick = rt.tick(2_000);
  assert.equal(backTick.heat, 12);
  assert.ok(backTick.warnings.some((w) => w.code === 'non_monotonic_clock'));

  // Push above heatFlagThreshold (70) on imperial route (decayMod = 1.0 -> 0.5/s flagged decay).
  rt.selectRoute('tatooine_corellia');
  rt.loadCargo('illegal_weapons', 3); // 36 wt, 33 heat
  rt.loadCargo('restricted_datadiscs', 5); // 10 wt, 45 heat (total 78 heat)
  const d2 = rt.completeDelivery();
  assert.equal(d2.ok, true);
  assert.equal(d2.snapshot.heat, 90);
  assert.equal(d2.snapshot.heatLevel, 'critical');
  assert.equal(d2.snapshot.factionHeat.imperial, 78);

  clock.advance(10_000);
  const flaggedDecay = rt.tick(clock.now());
  assert.equal(flaggedDecay.heat, 85); // 90 - 10*0.5
  assert.equal(flaggedDecay.factionHeat.imperial, 73); // 78 - 10*0.5
});

test('exact net profit, risk-adjusted EV math, and bounded delivery ledger caps', () => {
  const route = CONTRABAND_ROUTE_CATALOG.find((r) => r.id === 'tatooine_corellia');
  const cargoEntries = [
    { cargoId: 'spice_glitterstim', quantity: 2 }, // wt 8, cost 2400, basePayout 4200, penaltyRate 0.35, risk 3
  ];
  const econ = computeRouteEconomics({
    cargoEntries,
    route,
    heat: 0,
    bribeActive: false,
    bribeCost: 0,
    slicerRank: 0,
  });

  // gross = Math.round(4200 * 1.15) = 4830
  assert.equal(econ.grossPayout, 4830);
  assert.equal(econ.cargoCost, 2400);
  assert.equal(econ.fuelCost, 450);
  assert.equal(econ.netProfit, 4830 - 2400 - 450);
  const expectedRisk = computeEffectiveInspectionRisk({ route, cargoEntries, heat: 0 });
  assert.equal(econ.effectiveRiskPct, expectedRisk);
  const p = expectedRisk / 100;
  const successProfit = 4830 - 2400 - 450;
  const detectedProfit = 4830 * (1 - 0.35) - 2400 - 450;
  const expectedEv = Math.round(((1 - p) * successProfit + p * detectedProfit) * 100) / 100;
  assert.equal(econ.riskAdjustedEv, expectedEv);

  // Bounded delivery ledger cap = 2.
  const rt = createSmugglerContrabandRoutesRuntime({
    maxLedgerEntries: 2,
    initialNowMs: 0,
  });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(rt.loadCargo('black_market_stims', 1).ok, true);
    assert.equal(rt.completeDelivery({ note: `Run ${i + 1}` }).ok, true);
  }
  const snap = rt.getSnapshot();
  assert.equal(snap.ledger.length, 2);
  assert.equal(snap.ledger[0].deliveryId, 'delivery_2');
  assert.equal(snap.ledger[1].deliveryId, 'delivery_3');
  assert.equal(snap.stats.deliveriesCompleted, 3);
  assertDeepFrozen(snap);
});

test('prototype-key, non-finite, malformed input, subscriber limits, and reset guards', () => {
  const rt = createSmugglerContrabandRoutesRuntime({
    maxWarnings: 4,
    maxSubscribers: 2,
    initialNowMs: 0,
  });

  const protoCargo = JSON.parse('{"cargoId":"spice_glitterstim","__proto__":{"polluted":true}}');
  assert.equal(rt.loadCargo(protoCargo).ok, false);
  assert.equal(rt.loadCargo('__proto__', 1).ok, false);
  assert.equal(rt.loadCargo('constructor', 1).ok, false);
  assert.equal(rt.loadCargo('prototype', 1).ok, false);
  assert.equal(rt.unloadCargo('__proto__').ok, false);
  assert.equal(rt.selectRoute('__proto__').ok, false);
  assert.equal(({}).polluted, undefined);

  assert.equal(rt.loadCargo('spice_glitterstim', Number.NaN).ok, false);
  assert.equal(rt.loadCargo('spice_glitterstim', Number.POSITIVE_INFINITY).ok, false);
  assert.equal(rt.loadCargo('spice_glitterstim', 0).ok, false);
  assert.equal(rt.loadCargo('spice_glitterstim', 1.5).ok, false);
  assert.equal(rt.setSlicerRank(Number.NaN).ok, false);
  assert.equal(rt.setSlicerRank(99).ok, false);
  assert.equal(rt.completeDelivery().reason, 'no_cargo');
  assert.equal(rt.completeDelivery(JSON.parse('{"__proto__":{"bad":1}}')).ok, false);
  assert.equal(rt.tick(Number.NaN).nowMs, 0);

  assert.ok(rt.getSnapshot().warnings.length <= 4);

  assert.throws(() => rt.subscribe('bad'), TypeError);
  let calls = 0;
  const u1 = rt.subscribe(() => { calls += 1; });
  const u2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  u1();
  u1();

  rt.loadCargo('forged_permits', 1);
  rt.completeDelivery();
  const resetSnap = rt.reset();
  assert.equal(resetSnap.cargo.length, 0);
  assert.equal(resetSnap.heat, 0);
  assert.equal(resetSnap.ledger.length, 0);
  assert.equal(resetSnap.warnings.length, 0);
  assert.equal(resetSnap.stats.deliveriesCompleted, 0);
  assert.equal(calls, 0);
  u2();
  assertDeepFrozen(resetSnap);
});

test('mock-DOM mountSmugglerContrabandRoutesPanel handles 3 tabs, actions, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createSmugglerContrabandRoutesRuntime({ seed: 'ui-route-seed', initialNowMs: 0 });
  const xssNote = '<script>alert(1)</script><img src=x onerror=alert(2)>';

  const panel = mountSmugglerContrabandRoutesPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'smuggler-contraband-routes');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'smuggler-contraband-routes');
  assert.equal(container.children.length, 1);

  // Verify exact 3 tab labels.
  const tabLabels = findAll(panel.el, (n) => n.dataset?.action === 'switch-tab').map((n) => n.textContent);
  assert.deepEqual(tabLabels, ['Cargo & Routes', 'Checkpoints & Heat', 'Delivery Ledger']);

  // Cargo & Routes tab interactions.
  findOne(panel.el, (n) => n.dataset?.action === 'load-cargo' && n.dataset?.cargoId === 'spice_glitterstim').dispatch('click');
  assert.equal(rt.getSnapshot().bay.totalUnits, 1);

  findOne(panel.el, (n) => n.dataset?.action === 'select-route' && n.dataset?.routeId === 'naboo_lok').dispatch('click');
  assert.equal(rt.getSnapshot().selectedRouteId, 'naboo_lok');

  // Checkpoints & Heat tab interactions.
  findOne(panel.el, (n) => n.dataset?.action === 'switch-tab' && n.dataset?.tabId === 'checkpoints-heat').dispatch('click');
  findOne(panel.el, (n) => n.dataset?.action === 'set-slicer-rank' && n.dataset?.slicerRank === '2').dispatch('click');
  assert.equal(rt.getSnapshot().slicer.rank, 2);

  findOne(panel.el, (n) => n.dataset?.action === 'activate-bribe').dispatch('click');
  assert.equal(rt.getSnapshot().bribe.active, true);

  findOne(panel.el, (n) => n.dataset?.action === 'trigger-scan').dispatch('click');
  assert.ok(findOne(panel.el, (n) => n.dataset?.role === 'last-scan'));

  // Complete delivery with XSS note and verify literal textContent in Delivery Ledger tab.
  rt.completeDelivery({ note: xssNote });
  findOne(panel.el, (n) => n.dataset?.action === 'switch-tab' && n.dataset?.tabId === 'delivery-ledger').dispatch('click');
  const ledgerItem = findOne(panel.el, (n) => n.dataset?.role === 'ledger-item');
  assert.ok(ledgerItem);
  assert.ok(ledgerItem.textContent.includes(xssNote));
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Idempotent destroy removes DOM and detaches all listeners.
  assert.ok(totalListeners(panel.el) > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(totalListeners(panel.el), 0);

  rt.reset();
  assert.equal(container.children.length, 0);
});

test('static purity, zero unsafe sinks, zero Node APIs, and branding checks', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  const nodeOnlyPatterns = [
    /from\s+['"]node:/,
    /\bBuffer\b/,
    /\brequire\s*\(/,
    /\bprocess\.env\b/,
    /\bMath\.random\s*\(/,
    /\bDate\.now\s*\(/,
  ];
  const forbiddenBrand = new RegExp(`\\b(?:${'leg' + 'ends'}|${'led' + 'gend'})\\b`, 'i');

  for (const rel of [
    '../lib/parity/live-smuggler-contraband-routes.js',
    '../public/parity-smuggler-contraband-routes.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
    for (const re of nodeOnlyPatterns) {
      assert.equal(re.test(src), false, `${rel} matched disallowed token ${re}`);
    }
    assert.equal(forbiddenBrand.test(src), false, `${rel} contains forbidden brand term`);
  }

  const panelSrc = readFileSync(new URL('../public/parity-smuggler-contraband-routes.js', import.meta.url), 'utf8');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'panel module must have zero imports');
  assert.equal(CONTRABAND_FACTIONS.length, 3);
});

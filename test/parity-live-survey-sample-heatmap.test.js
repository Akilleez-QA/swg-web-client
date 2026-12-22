import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ECONOMY_MESSAGE_NAMES,
  SURVEY_MAP_BUFFER,
  SURVEY_THRESHOLD_MIN,
} from '../lib/parity/economy-messages.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  UI_MEDIATOR_MODEL_NAMES,
  getParityWireOwner,
} from '../lib/parity/index.js';
import {
  SURVEY_HEATMAP_DEFAULTS,
  SURVEY_HEATMAP_LIMITS,
  SURVEY_HEATMAP_TABS,
  SURVEY_PLANETS,
  SURVEY_RESOURCE_CLASSES,
  computeYieldEstimate,
  createSurveySampleHeatmapRuntime,
  interpolateIdwConcentration,
} from '../lib/parity/live-survey-sample-heatmap.js';
import { mountSurveySampleHeatmapPanel } from '../public/parity-survey-sample-heatmap.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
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
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(event, fn) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(fn);
    }
    removeEventListener(event, fn) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(event) {
      const list = this.listeners.get(event);
      if (!list) return;
      for (const fn of [...list]) fn({ type: event, target: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    findOne(pred) {
      if (pred(this)) return this;
      for (const c of this.children) {
        const hit = c.findOne(pred);
        if (hit) return hit;
      }
      return null;
    }
    totalListenerCount() {
      let count = 0;
      for (const list of this.listeners.values()) count += list.length;
      for (const c of this.children) count += c.totalListenerCount();
      return count;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return doc;
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('parity module wiring and exported constants', () => {
  assert.deepEqual(SURVEY_HEATMAP_TABS, ['heatmap', 'samples', 'estimator']);
  assert.deepEqual(SURVEY_RESOURCE_CLASSES, [
    'mineral',
    'chemical',
    'gas',
    'flora',
    'water',
    'solar',
    'wind',
  ]);
  assert.ok(SURVEY_PLANETS.includes('tatooine'));
  assert.ok(SURVEY_PLANETS.includes('naboo'));
  assert.equal(SURVEY_HEATMAP_LIMITS.surveyThresholdMin, SURVEY_THRESHOLD_MIN);
  assert.equal(SURVEY_HEATMAP_LIMITS.surveyMapBuffer, SURVEY_MAP_BUFFER);
  assert.equal(SURVEY_HEATMAP_LIMITS.surveyWireOwner, getParityWireOwner('SurveyMessage'));
  assert.equal(SURVEY_HEATMAP_LIMITS.surveyWirePresent, true);
  assert.equal(SURVEY_HEATMAP_LIMITS.hudCooldownPresent, UI_MEDIATOR_MODEL_NAMES.includes('HudCooldownTracker'));
  assert.equal(ECONOMY_MESSAGE_NAMES.includes('SurveyMessage'), true);
  assert.equal(PARITY_WIRE_MESSAGE_NAMES.includes('ResourceListForSurveyMessage'), true);
  assert.equal(SURVEY_HEATMAP_DEFAULTS.planet, 'tatooine');
  assert.equal(SURVEY_HEATMAP_DEFAULTS.resourceClass, 'mineral');

  const rt = createSurveySampleHeatmapRuntime({ initialNowMs: 0 });
  rt.recordSurveyPing({ x: 10, z: 20, concentration: 72 });
  rt.recordSurveyPing({ x: 50, z: 60, concentration: 5 });
  const snap = rt.getSnapshot();
  assert.equal(snap.wiring.economySurveyMessagePresent, true);
  assert.equal(snap.wiring.mediatorHudCooldownPresent, true);
  assert.equal(snap.surveyModel.hasSurvey, true);
  assert.equal(snap.surveyModel.foundAny, true);
  assert.equal(snap.surveyModel.sampleCount, 2);
  assert.equal(snap.surveyModel.visibleSampleCount, 1);
});

test('IDW interpolation preserves exact sample points and strict distance monotonicity', () => {
  const pings = [
    { x: 0, z: 0, concentration: 90 },
    { x: 100, z: 0, concentration: 10 },
  ];
  assert.equal(interpolateIdwConcentration(pings, 0, 0, 2), 90);
  assert.equal(interpolateIdwConcentration(pings, 100, 0, 2), 10);
  assert.equal(interpolateIdwConcentration(pings, 50, 0, 2), 50);

  const c10 = interpolateIdwConcentration(pings, 10, 0, 2);
  const c25 = interpolateIdwConcentration(pings, 25, 0, 2);
  const c50 = interpolateIdwConcentration(pings, 50, 0, 2);
  const c75 = interpolateIdwConcentration(pings, 75, 0, 2);
  const c90 = interpolateIdwConcentration(pings, 90, 0, 2);
  assert.ok(90 > c10 && c10 > c25 && c25 > c50 && c50 > c75 && c75 > c90 && c90 > 10);

  assert.equal(interpolateIdwConcentration([], 0, 0, 2), 0);
  assert.equal(interpolateIdwConcentration(pings, NaN, 0, 2), 0);
  assert.equal(interpolateIdwConcentration(pings, 0, Infinity, 2), 0);
});

test('planet and resource-class tracking isolates grids across all 7 classes', () => {
  const rt = createSurveySampleHeatmapRuntime({ initialNowMs: 0 });
  for (let i = 0; i < SURVEY_RESOURCE_CLASSES.length; i += 1) {
    const cls = SURVEY_RESOURCE_CLASSES[i];
    assert.equal(rt.setResourceClass(cls).ok, true);
    const res = rt.recordSurveyPing({ x: i * 10, z: 0, concentration: 20 + i * 10 });
    assert.equal(res.ok, true);
  }
  assert.equal(rt.getSnapshot().allPingCount, 7);
  assert.equal(rt.getSnapshot().trackedScopes.length, 7);

  rt.setResourceClass('mineral');
  assert.equal(rt.getSnapshot().pings.length, 1);
  assert.equal(rt.getSnapshot().pings[0].concentration, 20);

  rt.setPlanet('naboo');
  assert.equal(rt.getSnapshot().pings.length, 0);
  assert.equal(rt.findBestSpot().found, false);

  assert.equal(rt.setPlanet('mustafar_invalid').ok, false);
  assert.equal(rt.setResourceClass('plasma_invalid').ok, false);
});

test('best-spot finder selects highest concentration with deterministic tie-breaking', () => {
  const rt = createSurveySampleHeatmapRuntime({
    initialNowMs: 0,
    centerX: 0,
    centerZ: 0,
    range: 400,
    gridSize: 8,
  });
  rt.recordSurveyPing({ x: -50, z: -20, concentration: 82 });
  rt.recordSurveyPing({ x: 50, z: 20, concentration: 82 });
  rt.recordSurveyPing({ x: 10, z: 10, concentration: 40 });
  rt.recordSurveyPing({ x: 500, z: 500, concentration: 99 }); // outside grid range

  const spot = rt.findBestSpot();
  assert.equal(spot.found, true);
  assert.equal(spot.concentration, 82);
  assert.equal(spot.source, 'ping');
  assert.equal(spot.x, -50);
  assert.equal(spot.z, -20);

  const unbounded = rt.findBestSpot({ withinGrid: false });
  assert.equal(unbounded.concentration, 99);
  assert.equal(unbounded.x, 500);
});

test('sample cooldown enforcement, monotonic tick, and yield-per-hour estimation', () => {
  let now = 0;
  const rt = createSurveySampleHeatmapRuntime({
    clock: () => now,
    initialNowMs: 0,
    sampleCooldownMs: 10_000,
  });
  rt.recordSurveyPing({ x: 20, z: -15, concentration: 80, resourceName: 'Copper' });

  const first = rt.recordSampleResult({ skillLevel: 50, buffBonus: 20, fatigue: 10 });
  assert.equal(first.ok, true);
  assert.equal(first.cooldown.ready, false);
  assert.equal(first.cooldown.remainingMs, 10_000);

  // Blocked while on cooldown
  const blocked = rt.recordSampleResult({});
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown_active');

  // Monotonic tick ignores backward timestamps
  rt.tick(5_000);
  assert.equal(rt.tick(2_000).nowMs, 5_000);
  assert.equal(rt.getSnapshot().cooldown.remainingMs, 5_000);

  rt.tick(10_000);
  assert.equal(rt.getSnapshot().cooldown.ready, true);
  assert.equal(rt.recordSampleResult({ units: 42, note: 'good vein' }).ok, true);
  assert.equal(rt.getSnapshot().sampleCount, 2);

  // Yield math monotonicity
  const base = computeYieldEstimate({ concentration: 60, skillLevel: 0, buffBonus: 0, fatigue: 0, cooldownMs: 15_000 });
  const skilled = computeYieldEstimate({ concentration: 60, skillLevel: 80, buffBonus: 0, fatigue: 0, cooldownMs: 15_000 });
  const buffed = computeYieldEstimate({ concentration: 60, skillLevel: 80, buffBonus: 50, fatigue: 0, cooldownMs: 15_000 });
  const fatigued = computeYieldEstimate({ concentration: 60, skillLevel: 80, buffBonus: 50, fatigue: 80, cooldownMs: 15_000 });
  assert.ok(skilled.effectiveYieldPerHour > base.effectiveYieldPerHour);
  assert.ok(buffed.effectiveYieldPerHour > skilled.effectiveYieldPerHour);
  assert.ok(fatigued.effectiveYieldPerHour < buffed.effectiveYieldPerHour);
  assert.equal(rt.estimateYieldPerHour({ skillLevel: 50 }).concentration, 80);
});

test('ping history cap eviction, TTL expiry, and scoped clearPings', () => {
  const rt = createSurveySampleHeatmapRuntime({
    initialNowMs: 0,
    maxPings: 3,
    defaultPingTtlMs: 5_000,
  });
  rt.recordSurveyPing({ x: 0, z: 0, concentration: 10, ttlMs: 2_000 });
  rt.recordSurveyPing({ x: 10, z: 0, concentration: 20, ttlMs: 5_000 });
  rt.recordSurveyPing({ x: 20, z: 0, concentration: 30, ttlMs: 5_000 });
  const capped = rt.recordSurveyPing({ x: 30, z: 0, concentration: 40, ttlMs: 10_000 });
  assert.equal(capped.evictedCount, 1);
  assert.equal(rt.getSnapshot().pings.length, 3);

  const t = rt.tick(6_000);
  assert.equal(t.expiredCount, 2);
  assert.equal(rt.getSnapshot().pings.length, 1);
  assert.equal(rt.getSnapshot().expiredCount, 2);

  rt.recordSurveyPing({ planet: 'corellia', resourceClass: 'gas', x: 0, z: 0, concentration: 50 });
  assert.equal(rt.clearPings({ planet: 'tatooine' }).clearedCount, 1);
  assert.equal(rt.getSnapshot().allPingCount, 1);
  assert.equal(rt.clearPings().clearedCount, 1);
  assert.equal(rt.getSnapshot().allPingCount, 0);
});

test('prototype-key guards, non-finite guards, subscribe/reset, and deep-freeze', () => {
  const rt = createSurveySampleHeatmapRuntime({ initialNowMs: 0 });
  const poisoned = JSON.parse('{"__proto__":{"polluted":true},"x":0,"z":0,"concentration":50}');
  assert.equal(rt.recordSurveyPing(poisoned).reason, 'forbidden_key');
  assert.equal(rt.setPlanet('__proto__').reason, 'forbidden_key');
  assert.equal(rt.setResourceClass('constructor').reason, 'forbidden_key');
  assert.equal(rt.setGridRange(JSON.parse('{"prototype":{}}')).reason, 'forbidden_key');
  assert.equal(rt.recordSurveyPing({ x: NaN, z: 0, concentration: 50 }).reason, 'invalid_x');
  assert.equal(rt.recordSurveyPing({ x: 0, z: Infinity, concentration: 50 }).reason, 'invalid_z');
  assert.equal(rt.recordSurveyPing({ x: 0, z: 0, concentration: -1 }).reason, 'concentration_out_of_range');
  assert.equal(rt.recordSurveyPing({ x: 0, z: 0, concentration: 101 }).reason, 'concentration_out_of_range');
  assert.equal(rt.setGridRange({ range: Infinity }).reason, 'invalid_range');
  assert.equal(rt.tick(NaN).reason, 'invalid_now_ms');
  assert.equal(rt.estimateYieldPerHour({ skillLevel: Infinity }).reason, 'invalid_estimate_input');
  assert.equal(({}).polluted, undefined);

  let notifications = 0;
  const unsub = rt.subscribe(() => {
    notifications += 1;
  });
  rt.recordSurveyPing({ x: 0, z: 0, concentration: 77 });
  assert.equal(notifications, 1);
  unsub();
  unsub();
  rt.recordSurveyPing({ x: 10, z: 10, concentration: 55 });
  assert.equal(notifications, 1);

  assertDeepFrozen(rt);
  assertDeepFrozen(rt.getSnapshot());
  assertDeepFrozen(rt.findBestSpot());
  assertDeepFrozen(rt.estimateYieldPerHour());

  const resetSnap = rt.reset();
  assert.equal(resetSnap.allPingCount, 0);
  assert.equal(resetSnap.sampleCount, 0);
  assert.equal(resetSnap.nowMs, 0);
});

test('mock-DOM mount, CSS grid cells, 3 tabs, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createSurveySampleHeatmapRuntime({ initialNowMs: 0, gridSize: 6 });

  const handle = mountSurveySampleHeatmapPanel(container, rt, { document: doc });
  assert.equal(handle.el.dataset.parityFeature, 'survey-sample-heatmap');
  assert.equal(handle.el.findAll((n) => n.tagName === 'CANVAS').length, 0);

  const tabs = handle.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Heatmap Grid', 'Sample Log', 'Yield Estimator'],
  );

  // CSS grid cells present with backgroundColor
  const cells = handle.el.findAll((n) => n.className === 'parity-ssh-cell');
  assert.equal(cells.length, 36);
  assert.ok(cells[0].style.backgroundColor);

  // Record ping with XSS payload via UI
  const xInput = handle.el.findOne((n) => n.dataset?.field === 'pingX');
  const zInput = handle.el.findOne((n) => n.dataset?.field === 'pingZ');
  const concInput = handle.el.findOne((n) => n.dataset?.field === 'pingConcentration');
  const nameInput = handle.el.findOne((n) => n.dataset?.field === 'pingResourceName');
  const recordBtn = handle.el.findOne((n) => n.dataset?.action === 'record-ping');
  const sampleBtn = handle.el.findOne((n) => n.dataset?.action === 'record-sample');

  const xssPayload = '<img src=x onerror=alert(1)>';
  xInput.value = '0';
  zInput.value = '0';
  concInput.value = '88';
  nameInput.value = xssPayload;
  recordBtn.dispatch('click');

  const bestSpot = handle.el.findOne((n) => n.dataset?.role === 'best-spot');
  assert.ok(bestSpot.textContent.includes('88.0%'));

  sampleBtn.dispatch('click');
  assert.equal(sampleBtn.disabled, true);

  // Switch to Sample Log tab and verify XSS payload is literal textContent
  tabs[1].dispatch('click');
  const sampleLabel = handle.el.findOne((n) => n.className === 'parity-ssh-sample-label');
  assert.ok(sampleLabel.textContent.includes(xssPayload));

  // Switch to Yield Estimator tab and recompute
  tabs[2].dispatch('click');
  const skillInput = handle.el.findOne((n) => n.dataset?.field === 'skillLevel');
  const estBtn = handle.el.findOne((n) => n.dataset?.action === 'compute-estimate');
  skillInput.value = '75';
  estBtn.dispatch('click');
  const estReadout = handle.el.findOne((n) => n.dataset?.role === 'estimator-readout');
  assert.ok(estReadout.textContent.includes('Effective/hr:'));

  // Idempotent destroy removes node and listeners
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
});

test('static purity and branding checks across all 3 files', () => {
  const forbiddenSinks = [
    new RegExp(`\\b${'inner' + 'HTML'}\\b`),
    new RegExp(`\\b${'outer' + 'HTML'}\\b`),
    new RegExp(`\\b${'insertAdjacent' + 'HTML'}\\b`),
    new RegExp(`\\b${'document' + '\\.write'}\\b`),
    new RegExp(`\\b${'ev' + 'al'}\\s*\\(`),
    new RegExp(`\\bnew\\s+${'Func' + 'tion'}\\b`),
    new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`),
    new RegExp(`\\b${'Date'}\\.${'now'}\\s*\\(`),
    new RegExp(`\\b${'Buf' + 'fer'}\\b`),
    /['"]node:/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`(?:${'leg' + 'ends'}|${'led' + 'gend'})`, 'i');

  const prodFiles = [
    'lib/parity/live-survey-sample-heatmap.js',
    'public/parity-survey-sample-heatmap.js',
  ];
  for (const rel of prodFiles) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${rel} contains forbidden brand term`);
  }

  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-survey-sample-heatmap.test.js'), 'utf8');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test file contains forbidden brand term');
  assert.equal(hostPathRe.test(testSrc), false, 'test file contains host path');
  assert.equal(new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`).test(testSrc), false, 'test file uses random');
  assert.equal(new RegExp(`\\b${'Date'}\\.${'now'}\\s*\\(`).test(testSrc), false, 'test file uses Date now');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ECONOMY_MESSAGE_NAMES, SURVEY_THRESHOLD_MIN } from '../lib/parity/economy-messages.js';
import { PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner } from '../lib/parity/index.js';
import {
  WEAPON_CALC_LIMITS,
  WEAPON_CALC_PARITY_WIRING,
  WEAPON_EXP_ATTRS,
  WEAPON_EXP_PRESETS,
  WEAPON_OUTCOME_TIERS,
  WEAPON_RESOURCE_ATTRS,
  WEAPON_SCHEMATIC_CATALOG,
  WEAPON_SCHEMATIC_IDS,
  computeWeightedAssemblyQuality,
  createWeaponExperimentationCalcRuntime,
  inspectResourceCatalogWire,
  projectDeterministicRoll,
} from '../lib/parity/live-weapon-experimentation-calc.js';
import { mountWeaponExperimentationCalcPanel } from '../public/parity-weapon-experimentation-calc.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this._text = '';
    this._listeners = new Map();
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this._text = String(v ?? '');
    this.children = [];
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
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    for (const n of nodes) this.appendChild(n);
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(event, handler) {
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(handler);
  }
  removeEventListener(event, handler) {
    this._listeners.get(event)?.delete(handler);
  }
  dispatch(event) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) fn({ type: event, target: this });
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
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    for (const c of this.children) total += c.totalListenerCount();
    return total;
  }
}

function makeMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'expected nested object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('parity wiring links economy-messages, ui-mediators, and parity index', () => {
  assert.equal(WEAPON_CALC_PARITY_WIRING.economyMessageCount, ECONOMY_MESSAGE_NAMES.length);
  assert.equal(WEAPON_CALC_PARITY_WIRING.resourceListMessage, 'CommoditiesResourceTypeListResponse');
  assert.equal(
    WEAPON_CALC_PARITY_WIRING.resourceListIndexed,
    PARITY_WIRE_MESSAGE_NAMES.includes('CommoditiesResourceTypeListResponse'),
  );
  assert.equal(
    WEAPON_CALC_PARITY_WIRING.resourceListOwner,
    getParityWireOwner('CommoditiesResourceTypeListResponse'),
  );
  assert.equal(WEAPON_CALC_PARITY_WIRING.surveyThresholdMin, SURVEY_THRESHOLD_MIN);
  assert.equal(WEAPON_CALC_PARITY_WIRING.auctionOkResult, 'ar_OK');

  assert.equal(inspectResourceCatalogWire('not-bytes').ok, false);
  assert.equal(inspectResourceCatalogWire(new Uint8Array([1, 2, 3])).ok, false);
});

test('classic 8-schematic catalog and 11-attribute weighted quality math', () => {
  assert.deepEqual(WEAPON_SCHEMATIC_IDS, [
    'rifle',
    'carbine',
    'pistol',
    'sword_1h',
    'sword_2h',
    'polearm',
    'knuckler',
    'heavy_weapon',
  ]);
  assert.deepEqual(WEAPON_RESOURCE_ATTRS, [
    'CR', 'CD', 'DR', 'FL', 'HR', 'MA', 'OQ', 'PE', 'SR', 'UT', 'ER',
  ]);

  const maxStats = Object.fromEntries(WEAPON_RESOURCE_ATTRS.map((k) => [k, 1000]));
  const zeroStats = Object.fromEntries(WEAPON_RESOURCE_ATTRS.map((k) => [k, 0]));
  for (const id of WEAPON_SCHEMATIC_IDS) {
    assert.ok(WEAPON_SCHEMATIC_CATALOG[id]);
    const hi = computeWeightedAssemblyQuality(id, maxStats);
    const lo = computeWeightedAssemblyQuality(id, zeroStats);
    assert.equal(hi.qualityPct, 100);
    assert.equal(hi.maxExpCap, 100);
    assert.equal(hi.maxExpPointsPerBar, 10);
    assert.equal(lo.qualityPct, 0);
    assert.equal(lo.maxExpCap, 10);
    assert.equal(lo.maxExpPointsPerBar, 1);
  }

  // Weight-specific check for rifle: OQ=0.34, CD=0.14, SR=0.12, UT=0.10, MA=0.10, HR=0.08, DR=0.06, PE=0.06.
  const rifleCustom = computeWeightedAssemblyQuality('rifle', {
    ...zeroStats,
    OQ: 900,
    CD: 800,
  });
  // (0.9*0.34 + 0.8*0.14) / 1.0 * 100 = (0.306 + 0.112) * 100 = 41.8
  assert.equal(rifleCustom.qualityPct, 41.8);
  assert.equal(rifleCustom.maxExpCap, 41.8);
  assert.equal(rifleCustom.maxExpPointsPerBar, 4);
});

test('experimentation point pool, bonuses, caps, allocation, presets, and reset', () => {
  let fakeNow = 0;
  const rt = createWeaponExperimentationCalcRuntime({ clock: () => fakeNow });
  assert.equal(rt.getSnapshot().nowMs, 0);
  assert.equal(rt.getSnapshot().pool.total, WEAPON_CALC_LIMITS.baseExpPoints);

  // Add bonuses and verify cap clamping.
  const bonusRes = rt.setSkillBonus({
    skillBonus: 99,
    foodBonus: 99,
    tapeBonus: 99,
  });
  assert.equal(bonusRes.ok, true);
  assert.equal(bonusRes.pool.skillBonus, WEAPON_CALC_LIMITS.maxSkillBonus);
  assert.equal(bonusRes.pool.foodBonus, WEAPON_CALC_LIMITS.maxFoodBonus);
  assert.equal(bonusRes.pool.tapeBonus, WEAPON_CALC_LIMITS.maxTapeBonus);
  assert.equal(bonusRes.pool.total, WEAPON_CALC_LIMITS.maxPointPool);

  // Lower resources so per-bar cap shrinks; verify bar cap enforced.
  rt.setResourceStats({ OQ: 500, CD: 500, SR: 500, UT: 500, MA: 500, HR: 500, DR: 500, PE: 500 });
  const snapLow = rt.getSnapshot();
  assert.equal(snapLow.weighted.maxExpPointsPerBar, 5);
  const allocRes = rt.allocatePoint('damage', 8);
  assert.equal(allocRes.ok, true);
  assert.equal(allocRes.points, 5);
  assert.equal(rt.allocatePoint('damage', 1).error, 'bar_capped');

  // Remove points and apply preset.
  assert.equal(rt.allocatePoint('damage', -2).points, 3);
  assert.equal(rt.allocatePoint('speed', -1).error, 'bar_empty');
  assert.equal(rt.applyPresetAllocation('max_dps').ok, true);
  assert.equal(rt.getSnapshot().allocation.damage, 5);
  assert.equal(rt.getSnapshot().allocation.speed, 4);

  // Reset points.
  rt.resetPoints();
  for (const attr of WEAPON_EXP_ATTRS) {
    assert.equal(rt.getSnapshot().allocation[attr], 0);
  }
  assert.equal(rt.getSnapshot().pool.spent, 0);

  // Decreasing bonus trims spent points cleanly.
  rt.applyPresetAllocation('balanced');
  rt.setSkillBonus({ skillBonus: 0, foodBonus: 0, tapeBonus: 0 });
  assert.ok(rt.getSnapshot().pool.spent <= rt.getSnapshot().pool.total);

  // Verify preset catalog has expected keys.
  assert.ok(WEAPON_EXP_PRESETS.max_dps);
  assert.ok(WEAPON_EXP_PRESETS.action_efficient);
});

test('deterministic outcome projection and derived DPS / Action efficiency math', () => {
  const highRoll = projectDeterministicRoll({ qualityPct: 95, experimentationSkill: 125, assemblySkill: 125, pointsAllocated: 1, rollIndex: 2 });
  const lowRoll = projectDeterministicRoll({ qualityPct: 95, experimentationSkill: 125, assemblySkill: 125, pointsAllocated: 1, rollIndex: 99.5 });
  assert.equal(highRoll.selectedTier, 'amazing_success');
  assert.equal(lowRoll.selectedTier, 'critical_failure');
  const sum = WEAPON_OUTCOME_TIERS.reduce((acc, t) => acc + highRoll.chances[t], 0);
  assert.ok(Math.abs(sum - 100) < 0.05, `expected chance sum ~100, got ${sum}`);

  const rt = createWeaponExperimentationCalcRuntime({ initialSchematic: 'heavy_weapon' });
  rt.setResourceStats(Object.fromEntries(WEAPON_RESOURCE_ATTRS.map((k) => [k, 1000])));
  const baseOut = rt.getSnapshot().output;

  rt.applyPresetAllocation('max_dps');
  const dpsOut = rt.getSnapshot().output;
  assert.ok(dpsOut.minDamage > baseOut.minDamage);
  assert.ok(dpsOut.maxDamage > baseOut.maxDamage);
  assert.ok(dpsOut.dps > baseOut.dps);
  assert.equal(dpsOut.avgDamage, (dpsOut.minDamage + dpsOut.maxDamage) / 2);
  assert.equal(dpsOut.dps, Math.round((dpsOut.avgDamage / dpsOut.speed) * 100) / 100);
  assert.equal(dpsOut.dpsPerAction, Math.round((dpsOut.dps / dpsOut.actionCost) * 10000) / 10000);

  rt.applyPresetAllocation('action_efficient');
  const effOut = rt.getSnapshot().output;
  assert.ok(effOut.actionCost < baseOut.actionCost);
  assert.ok(effOut.dpsPerAction > baseOut.dpsPerAction);

  // Critical simulation boosts output; failure lowers it.
  rt.simulateRollOutcome({ rollIndex: 0 });
  const critDps = rt.getSnapshot().output.dps;
  rt.simulateRollOutcome({ rollIndex: 99.9 });
  const failDps = rt.getSnapshot().output.dps;
  assert.ok(critDps > effOut.dps);
  assert.ok(failDps < effOut.dps);
});

test('draft save, overwrite, delete, cap, monotonic tick, and subscriptions', () => {
  const rt = createWeaponExperimentationCalcRuntime({ initialNowMs: 0, maxDrafts: 2 });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap.revision));

  assert.equal(rt.tick(100), 100);
  assert.equal(rt.tick(50), 100); // monotonic clamp
  assert.equal(rt.tick(NaN), 100);

  assert.equal(rt.saveDraft('d1', 'First Draft').ok, true);
  assert.equal(rt.saveDraft('d2', 'Second Draft').ok, true);
  assert.equal(rt.saveDraft('d3', 'Over Cap').error, 'draft_cap_reached');
  assert.equal(rt.saveDraft('d1', 'Updated First').ok, true); // overwrite allowed
  assert.equal(rt.getSnapshot().drafts.length, 2);
  assert.equal(rt.getSnapshot().drafts[0].label, 'Updated First');

  assert.equal(rt.deleteDraft('missing').error, 'not_found');
  assert.equal(rt.deleteDraft('d1').ok, true);
  assert.equal(rt.getSnapshot().drafts.length, 1);
  assert.equal(rt.saveDraft('d3', 'Fits Now').ok, true);
  assert.ok(events.length > 0);

  const countBefore = events.length;
  unsub();
  rt.reset();
  assert.equal(events.length, countBefore);
  assert.equal(rt.getSnapshot().drafts.length, 0);
});

test('prototype-key guards, non-finite guards, and deep-freeze immutability', () => {
  const rt = createWeaponExperimentationCalcRuntime();
  assert.equal(rt.selectSchematic('__proto__').ok, false);
  assert.equal(rt.selectSchematic('constructor').ok, false);
  assert.equal(rt.selectSchematic('prototype').ok, false);
  assert.equal(rt.setResourceStats(JSON.parse('{"__proto__": 500}')).ok, false);
  assert.equal(rt.setResourceStats({ OQ: NaN }).error, 'non_finite');
  assert.equal(rt.setResourceStats({ OQ: Infinity }).error, 'non_finite');
  assert.equal(rt.setResourceStats({ ZZ: 500 }).error, 'invalid_attribute');
  assert.equal(rt.setSkillBonus({ skillBonus: Infinity }).error, 'non_finite');
  assert.equal(rt.setSkillBonus(JSON.parse('{"constructor": 1}')).ok, false);
  assert.equal(rt.allocatePoint('__proto__', 1).ok, false);
  assert.equal(rt.allocatePoint('damage', 1.5).ok, false);
  assert.equal(rt.allocatePoint('damage', 0).ok, false);
  assert.equal(rt.simulateRollOutcome({ rollIndex: NaN }).error, 'non_finite');
  assert.equal(rt.saveDraft('__proto__', 'bad').ok, false);
  assert.equal(rt.deleteDraft('constructor').ok, false);
  assert.equal(Object.prototype.polluted, undefined);

  rt.saveDraft('snap1', 'Freeze Check');
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assertDeepFrozen(WEAPON_SCHEMATIC_CATALOG);
  assertDeepFrozen(WEAPON_CALC_PARITY_WIRING);
});

test('mock-DOM panel mount, 3 tabs, XSS-safe textContent, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createWeaponExperimentationCalcRuntime();
  const xssLabel = '<img src=x onerror=alert(1)>';
  rt.saveDraft('xss_draft', xssLabel);

  const handle = mountWeaponExperimentationCalcPanel(container, rt, { document: doc });
  assert.equal(handle.el.dataset.parityFeature, 'weapon-experimentation-calc');
  assert.equal(container.children.length, 1);

  const tabs = handle.el.findAll((n) => n.attributes?.get('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Resource Mix', 'Experimentation', 'DPS Output']);

  // Select schematic via button in Resource Mix tab.
  const carbineBtn = handle.el.findOne((n) => n.dataset?.action === 'select-schematic' && n.dataset?.schematicId === 'carbine');
  carbineBtn.dispatch('click');
  assert.equal(rt.getSnapshot().schematic.id, 'carbine');

  // Switch to Experimentation tab and verify draft text is safely rendered as plain textContent.
  tabs[1].dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.panel === 'experimentation').hidden, false);
  const draftRow = handle.el.findOne((n) => n.dataset?.draftId === 'xss_draft');
  assert.ok(draftRow.textContent.includes(xssLabel));

  // Allocate via button and simulate roll via button.
  handle.el.findOne((n) => n.dataset?.action === 'alloc-add' && n.dataset?.attr === 'damage').dispatch('click');
  assert.equal(rt.getSnapshot().allocation.damage, 1);
  handle.el.findOne((n) => n.dataset?.action === 'simulate' && n.dataset?.rollIndex === '5').dispatch('click');
  assert.ok(rt.getSnapshot().lastSimulation !== null);

  // Switch to DPS Output tab and verify live readout.
  tabs[2].dispatch('click');
  const dpsStat = handle.el.findOne((n) => n.dataset?.stat === 'dps');
  assert.ok(dpsStat.textContent.includes(String(rt.getSnapshot().output.dps)));

  // Delete draft via UI button.
  handle.el.findOne((n) => n.dataset?.action === 'delete-draft' && n.dataset?.draftId === 'xss_draft').dispatch('click');
  assert.equal(rt.getSnapshot().drafts.length, 0);

  // Idempotent destroy removes element and listeners.
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
  rt.reset();
});

test('static purity, zero unsafe sinks, zero node deps, zero wall-clock fallback, and branding audit', () => {
  const mathRandRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  const dateNowRe = new RegExp(`\\bDate\\.${'no' + 'w'}\\s*\\(`);
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    mathRandRe,
    dateNowRe,
    /\bBuffer\b/,
    /from\s+['"]node:/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrand1 = new RegExp(`${'leg' + 'ends'}`, 'i');
  const forbiddenBrand2 = new RegExp(`${'led' + 'gend'}`, 'i');

  const files = [
    'lib/parity/live-weapon-experimentation-calc.js',
    'public/parity-weapon-experimentation-calc.js',
  ];
  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenBrand1.test(src), false, `${rel} contains forbidden brand term`);
    assert.equal(forbiddenBrand2.test(src), false, `${rel} contains forbidden brand term`);
  }

  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-weapon-experimentation-calc.test.js'), 'utf8');
  assert.equal(mathRandRe.test(testSrc), false, 'test uses disallowed random call');
  assert.equal(dateNowRe.test(testSrc), false, 'test uses disallowed clock call');
  assert.equal(hostPathRe.test(testSrc), false, 'test contains host path');
  assert.equal(forbiddenBrand1.test(testSrc), false, 'test contains forbidden brand term');
  assert.equal(forbiddenBrand2.test(testSrc), false, 'test contains forbidden brand term');
});

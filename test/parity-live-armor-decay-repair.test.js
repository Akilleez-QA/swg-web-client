import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARMOR_LIMITS,
  ARMOR_PRESETS,
  ARMOR_SLOTS,
  ARMOR_SLOT_IDS,
  DAMAGE_TYPES,
  REPAIR_KIT_TIERS,
  computeEffectiveResists,
  computeEffectivenessFactor,
  createArmorDecayRepairRuntime,
} from '../lib/parity/live-armor-decay-repair.js';
import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from '../lib/parity/object-baselines.js';
import { ATTRIBUTES } from '../lib/parity/combat-state-rules.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from '../lib/parity/index.js';
import { mountArmorDecayRepairPanel } from '../public/parity-armor-decay-repair.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.value = '';
      this.selected = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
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
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    listenerCount(type) {
      if (type) return this._listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
  }

  function findAll(root, predicate, out = []) {
    if (predicate(root)) out.push(root);
    for (const child of root.children) findAll(child, predicate, out);
    return out;
  }

  function countListeners(root) {
    let total = root.listenerCount();
    for (const child of root.children) total += countListeners(child);
    return total;
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  return { doc, container: new MockElement('div'), findAll, countListeners };
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected snapshot object to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('constants, parity wiring, and frozen runtime API', () => {
  assert.equal(ARMOR_SLOTS.length, 9);
  assert.deepEqual(ARMOR_SLOT_IDS, [
    'helmet',
    'chest',
    'biceps_l',
    'biceps_r',
    'bracer_l',
    'bracer_r',
    'gloves',
    'leggings',
    'boots',
  ]);
  const weightSum = ARMOR_SLOTS.reduce((acc, s) => acc + s.hitWeight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9);

  assert.equal(DAMAGE_TYPES.length, 9);
  assert.deepEqual(DAMAGE_TYPES, [
    'kinetic',
    'energy',
    'blast',
    'heat',
    'cold',
    'electricity',
    'acid',
    'stun',
    'lightsaber',
  ]);
  assert.equal(REPAIR_KIT_TIERS.length, 4);
  assert.equal(ARMOR_LIMITS.tanoWireTag, OBJECT_TAGS.TANO);

  assertDeepFrozen(ARMOR_SLOTS);
  assertDeepFrozen(DAMAGE_TYPES);
  assertDeepFrozen(REPAIR_KIT_TIERS);
  assertDeepFrozen(ARMOR_PRESETS);

  const rt = createArmorDecayRepairRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const method of [
    'equipPiece',
    'unequipPiece',
    'applyDamageHit',
    'repairPiece',
    'simulateHits',
    'setRepairSkill',
    'tick',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[method], 'function');
  }

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.tanoTag, OBJECT_TAGS.TANO);
  assert.equal(snap.parity.tanoName, WIRE_TAG_TO_NAME[OBJECT_TAGS.TANO]);
  assert.equal(snap.parity.objectTagCount, PARITY_OBJECT_TAGS.length);
  assert.deepEqual(snap.parity.coverageSummary, getParityCoverageSummary());
  assert.equal(snap.parity.attributes.health, ATTRIBUTES.Health);
  assert.equal(snap.parity.attributes.action, ATTRIBUTES.Action);
  assert.equal(snap.parity.attributes.mind, ATTRIBUTES.Mind);
});

test('9-slot loadout equip/unequip, coverage averages, and alert thresholds', () => {
  const rt = createArmorDecayRepairRuntime();
  for (const slotId of ARMOR_SLOT_IDS) {
    const res = rt.equipPiece(slotId, { preset: 'composite' });
    assert.equal(res.ok, true);
    assert.equal(res.piece.objectTag, OBJECT_TAGS.TANO);
    assert.equal(res.piece.wireTagName, 'TANO');
  }

  let snap = rt.getSnapshot();
  assert.equal(snap.coverage.equippedCount, 9);
  assert.equal(snap.coverage.averageEffectiveness, 1);
  assert.equal(snap.coverage.averageResists.kinetic, 60);
  assert.equal(snap.coverage.averageResists.energy, 60);
  assert.equal(snap.coverage.alertCounts.ok, 9);
  assert.equal(snap.alerts.length, 0);

  // Equip damaged pieces to test all alert levels
  rt.equipPiece('helmet', { preset: 'composite', maxCondition: 45_000, condition: 20_000 }); // decay (<50%)
  rt.equipPiece('boots', { preset: 'composite', maxCondition: 45_000, condition: 8_000 }); // critical (<=25%)
  rt.equipPiece('gloves', { preset: 'composite', originalMaxCondition: 45_000, maxCondition: 15_000, condition: 15_000 }); // replace (<=35%)
  rt.equipPiece('bracer_l', { preset: 'composite', maxCondition: 45_000, condition: 0 }); // broken

  snap = rt.getSnapshot();
  assert.equal(snap.coverage.alertCounts.decay, 1);
  assert.equal(snap.coverage.alertCounts.critical, 1);
  assert.equal(snap.coverage.alertCounts.replace, 1);
  assert.equal(snap.coverage.alertCounts.broken, 1);
  assert.equal(snap.coverage.alertCounts.ok, 5);
  assert.equal(snap.alerts.length, 4);

  assert.equal(rt.unequipPiece('bracer_l').ok, true);
  assert.equal(rt.unequipPiece('bracer_l').reason, 'slot_empty');
  assert.equal(rt.getSnapshot().coverage.equippedCount, 8);
});

test('condition-to-effectiveness curve falls sharply below 50% threshold', () => {
  const full = computeEffectivenessFactor(1000, 1000);
  const at75 = computeEffectivenessFactor(750, 1000);
  const at50 = computeEffectivenessFactor(500, 1000);
  const at25 = computeEffectivenessFactor(250, 1000);
  const at10 = computeEffectivenessFactor(100, 1000);
  const zero = computeEffectivenessFactor(0, 1000);

  assert.equal(full, 1);
  assert.equal(at75, 0.95);
  assert.equal(at50, 0.9);
  assert.equal(at25, 0.225);
  assert.ok(at10 > 0 && at10 < 0.05);
  assert.equal(zero, 0);

  // Drop from 100->50 is only 0.10; drop from 50->25 is 0.675 (much steeper!).
  assert.ok((at50 - at25) > (full - at50) * 5);

  const resists = computeEffectiveResists({ kinetic: 80, lightsaber: 20 }, 250, 1000);
  assert.equal(resists.kinetic, 18); // 80 * 0.225
  assert.equal(resists.lightsaber, 4.5); // 20 * 0.225
  assert.equal(resists.energy, 0);
  assert.equal(Object.isFrozen(resists), true);
});

test('damage hits mitigate via effective resist, degrade condition, and compute HAM pool state', () => {
  const rt = createArmorDecayRepairRuntime();

  // Unarmored hit passes 100% through
  const bare = rt.applyDamageHit('chest', 'kinetic', 300, { hamMax: 1000, hamCurrent: 1000 });
  assert.equal(bare.ok, true);
  assert.equal(bare.unarmored, true);
  assert.equal(bare.mitigatedDamage, 0);
  assert.equal(bare.netDamage, 300);
  assert.equal(bare.hamState.current, 700);

  // Equipped chest piece absorbs 60% energy at 100% condition
  rt.equipPiece('chest', { preset: 'composite' });
  const hit = rt.applyDamageHit('chest', 'energy', 1000, { hamMax: 1200, hamCurrent: 1200, hamWounds: 100 });
  assert.equal(hit.ok, true);
  assert.equal(hit.unarmored, false);
  assert.equal(hit.attributeIndex, ATTRIBUTES.Health);
  assert.equal(hit.effectiveResist, 60);
  assert.equal(hit.mitigatedDamage, 600);
  assert.equal(hit.netDamage, 400);
  assert.ok(hit.conditionLoss > 0);
  assert.equal(hit.hamState.effectiveMax, 1100);
  assert.equal(hit.hamState.current, 800);
});

test('repair kit tiers, Armorsmith skill efficiency, and permanent max-condition wear floor', () => {
  const rtLow = createArmorDecayRepairRuntime({ repairSkill: 0 });
  const rtHigh = createArmorDecayRepairRuntime({ repairSkill: 100 });

  rtLow.equipPiece('chest', { preset: 'composite', maxCondition: 45_000, condition: 10_000 });
  rtHigh.equipPiece('chest', { preset: 'composite', maxCondition: 45_000, condition: 10_000 });

  // Skill 0 cannot use tier 2+ kits
  assert.equal(rtLow.repairPiece('chest', 'kit_standard').reason, 'insufficient_skill');
  assert.equal(rtLow.repairPiece('chest', 4).reason, 'insufficient_skill');

  // Compare tier 1 repair at skill 0 vs skill 100
  const lowRep = rtLow.repairPiece('chest', 1);
  const highRep = rtHigh.repairPiece('chest', 1);
  assert.equal(lowRep.ok, true);
  assert.equal(highRep.ok, true);
  assert.ok(highRep.restored > lowRep.restored, 'Higher skill restores more condition');
  assert.ok(highRep.maxConditionLoss < lowRep.maxConditionLoss, 'Higher skill reduces permanent wear');

  // Repeated damage & repair eventually hits the 20% permanent wear floor
  const rtWear = createArmorDecayRepairRuntime({ repairSkill: 50 });
  rtWear.equipPiece('helmet', { preset: 'chitin', maxCondition: 10_000, condition: 10_000 });
  const floor = 2_000;
  let reachedFloor = false;
  for (let i = 0; i < 40; i += 1) {
    rtWear.applyDamageHit('helmet', 'kinetic', 5_000);
    const rep = rtWear.repairPiece('helmet', 'kit_basic');
    if (rep.reason === 'at_wear_floor') {
      reachedFloor = true;
      break;
    }
    assert.equal(rep.ok, true);
    assert.ok(rep.maxCondition >= floor);
  }
  assert.equal(reachedFloor, true);
  const snap = rtWear.getSnapshot();
  const helmet = snap.slots.find((s) => s.slot === 'helmet');
  assert.equal(helmet.piece.maxCondition, floor);
  assert.equal(helmet.alertLevel, 'replace');

  // Undamaged piece returns no_damage
  const rtClean = createArmorDecayRepairRuntime();
  rtClean.equipPiece('gloves', { preset: 'ris' });
  assert.equal(rtClean.repairPiece('gloves', 1).reason, 'no_damage');
});

test('deterministic hit simulator matches live progression without mutating state', () => {
  const rt = createArmorDecayRepairRuntime();
  rt.equipPiece('chest', { preset: 'ubese', maxCondition: 10_000, condition: 10_000 });

  const sim = rt.simulateHits({
    slot: 'chest',
    damageType: 'energy',
    hitDamage: 1_000,
    hitCount: 60,
  });
  assert.equal(sim.ok, true);
  assertDeepFrozen(sim);
  assert.ok(sim.hitsUntilThreshold !== null && sim.hitsUntilThreshold > 0);
  assert.ok(sim.hitsUntilBreak !== null && sim.hitsUntilBreak >= sim.hitsUntilThreshold);

  // Live state must remain untouched by simulateHits
  const beforeLive = rt.getSnapshot();
  const chestBefore = beforeLive.slots.find((s) => s.slot === 'chest');
  assert.equal(chestBefore.piece.condition, 10_000);
  assert.equal(beforeLive.totals.hitsTaken, 0);

  // Replay exact hits live and confirm final condition matches simulator
  for (let i = 0; i < 60; i += 1) {
    rt.applyDamageHit('chest', 'energy', 1_000);
  }
  const chestAfter = rt.getSnapshot().slots.find((s) => s.slot === 'chest');
  assert.equal(chestAfter.piece.condition, sim.endCondition);
  assert.equal(rt.getSnapshot().totals.totalMitigated, sim.totalMitigated);
});

test('monotonic clock, prototype-key guards, non-finite guards, bounded caps, and reset', () => {
  let fakeNow = 100;
  const rt = createArmorDecayRepairRuntime({
    clock: () => fakeNow,
    maxHistory: 5,
    maxSubscribers: 2,
  });
  assert.equal(rt.getSnapshot().nowMs, 100);
  assert.equal(rt.tick(50).reason, 'non_monotonic');
  assert.equal(rt.tick(Number.NaN).reason, 'invalid_time');
  assert.equal(rt.tick(Number.POSITIVE_INFINITY).reason, 'invalid_time');
  const advanced = rt.tick(250);
  assert.equal(advanced.ok, true);
  assert.equal(advanced.deltaMs, 150);
  fakeNow = 400;
  assert.equal(rt.tick().nowMs, 400);

  // Prototype-key guards
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.equipPiece(bad, { preset: 'composite' }).reason, 'forbidden_key');
    assert.equal(rt.unequipPiece(bad).reason, 'forbidden_key');
    assert.equal(rt.applyDamageHit('chest', bad, 100).reason, 'forbidden_key');
    assert.equal(rt.repairPiece('chest', bad).reason, 'forbidden_key');
    assert.equal(rt.simulateHits({ slot: bad, damageType: 'kinetic', hitDamage: 100, hitCount: 5 }).reason, 'forbidden_key');
  }

  // Non-finite guards
  assert.equal(rt.equipPiece('chest', { maxCondition: Number.NaN }).reason, 'invalid_max_condition');
  assert.equal(rt.equipPiece('chest', { condition: Number.POSITIVE_INFINITY }).reason, 'invalid_condition');
  assert.equal(rt.equipPiece('chest', { resists: { kinetic: Number.NaN } }).reason, 'invalid_resist_value');
  assert.equal(rt.applyDamageHit('chest', 'kinetic', Number.NaN).reason, 'invalid_damage_amount');
  assert.equal(rt.applyDamageHit('chest', 'kinetic', -10).reason, 'invalid_damage_amount');
  assert.equal(rt.setRepairSkill(Number.POSITIVE_INFINITY).reason, 'invalid_skill');
  assert.equal(rt.simulateHits({ slot: 'chest', damageType: 'kinetic', hitDamage: Number.NaN, hitCount: 1 }).reason, 'invalid_damage_amount');

  // Bounded history & subscriber cap
  const unsub1 = rt.subscribe(() => {});
  const unsub2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  unsub1();
  unsub2();

  rt.equipPiece('chest', { preset: 'composite' });
  for (let i = 0; i < 12; i += 1) {
    rt.applyDamageHit('chest', 'kinetic', 50);
  }
  const snap = rt.getSnapshot();
  assert.equal(snap.history.length, 5);
  assertDeepFrozen(snap);

  // Reset clears loadout and totals while keeping monotonic clock unless requested
  assert.equal(rt.reset().ok, true);
  assert.equal(rt.getSnapshot().coverage.equippedCount, 0);
  assert.equal(rt.getSnapshot().totals.hitsTaken, 0);
  assert.equal(rt.getSnapshot().nowMs, 400);
});

test('panel mounts 3 pure-DOM tabs, neutralizes XSS, drives interactions, and destroys idempotently', () => {
  const { doc, container, findAll, countListeners } = createMockDom();
  const rt = createArmorDecayRepairRuntime();
  const xssTitle = '<img src=x onerror=alert(1)>Armor';
  const xssName = '<script>alert(2)</script>Vest';

  rt.equipPiece('chest', { preset: 'composite', name: xssName, maxCondition: 20_000, condition: 8_000 });

  const panel = mountArmorDecayRepairPanel(container, rt, {
    document: doc,
    title: xssTitle,
  });

  assert.equal(panel.el.dataset.parityFeature, 'armor-decay-repair');
  assert.equal(container.children.length, 1);

  const tabBtns = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), [
    'Armor Loadout',
    'Damage & Decay',
    'Repair Planner',
  ]);

  // XSS check: strings rendered strictly via textContent, zero IMG or SCRIPT nodes
  const titleNode = findAll(panel.el, (n) => n.className === 'padr-title')[0];
  assert.equal(titleNode.textContent, xssTitle);
  const chestName = findAll(panel.el, (n) => n.dataset?.slot === 'chest')[0];
  assert.ok(chestName.children[0].textContent.includes(xssName));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT').length, 0);

  // Switch to Damage & Decay tab, apply hit, simulate hits
  const damageTab = tabBtns.find((b) => b.dataset.tab === 'damage');
  damageTab.dispatchEvent('click');
  const applyHitBtn = findAll(panel.el, (n) => n.className === 'padr-btn-apply-hit')[0];
  applyHitBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().totals.hitsTaken, 1);

  const simBtn = findAll(panel.el, (n) => n.className === 'padr-btn-simulate')[0];
  simBtn.dispatchEvent('click');
  const simSummary = findAll(panel.el, (n) => n.className === 'padr-sim-summary')[0];
  assert.ok(simSummary);
  assert.match(simSummary.textContent, /Sim chest/);

  // Switch to Repair Planner tab, set skill, repair chest
  const repairTab = tabBtns.find((b) => b.dataset.tab === 'repair');
  repairTab.dispatchEvent('click');
  const skillInput = findAll(panel.el, (n) => n.className === 'padr-skill-input')[0];
  skillInput.value = '90';
  findAll(panel.el, (n) => n.className === 'padr-btn-set-skill')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().repairSkill, 90);

  const repairBtn = findAll(panel.el, (n) => n.className === 'padr-btn-repair' && n.dataset.slot === 'chest')[0];
  repairBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().totals.totalRepairs, 1);

  // Idempotent destroy removes element and detaches every listener
  assert.ok(countListeners(panel.el) > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(countListeners(panel.el), 0);

  // Post-destroy updates are safely ignored
  panel.update(rt.getSnapshot());
});

test('static purity: zero unsafe sinks, zero Node deps, zero random/wall-clock, clean branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-armor-decay-repair.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-armor-decay-repair.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-armor-decay-repair.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new\s+Function\s*\()/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must not use unsafe sinks');

  const nodeOnlyRe = new RegExp(`(?:from\\s+['"]node:|import\\s*\\(\\s*['"]node:|\\b${'Buf' + 'fer'}\\b|\\brequire\\s*\\(|\\bprocess\\.env\\b|\\bprocess\\.cwd\\b)`);
  assert.equal(nodeOnlyRe.test(libSrc), false, 'lib runtime must not reference Node APIs or byte-container global');
  assert.equal(nodeOnlyRe.test(pubSrc), false, 'public panel must not reference Node APIs or byte-container global');

  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(pubSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
  assert.equal(/\bDate\.now\s*\(/.test(libSrc), false);
  assert.equal(/\bDate\.now\s*\(/.test(pubSrc), false);

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  const bannedBrandRe = new RegExp(`(?:${'leg' + 'ends'}|${'led' + 'gend'})`, 'i');
  assert.equal(bannedBrandRe.test(libSrc), false);
  assert.equal(bannedBrandRe.test(pubSrc), false);
  assert.equal(bannedBrandRe.test(testSrc), false);
});

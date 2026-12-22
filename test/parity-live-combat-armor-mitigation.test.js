import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ARMOR_PIERCING_TIERS,
  ARMOR_RATING_TIERS,
  AP_VS_ARMOR_MULTIPLIERS,
  DAMAGE_TYPES,
  DEFAULT_ARMOR,
  DEFAULT_MODIFIERS,
  DEFAULT_TARGET_POOL,
  DEFAULT_WEAPON,
  DEFENDER_STATE_MODIFIERS,
  HIT_LOCATIONS,
  MAX_ARMOR_RESIST_PCT,
  MAX_SCENARIOS,
  POSTURE_DAMAGE_MODIFIERS,
  createCombatArmorMitigationRuntime,
  getApVsArmorMultiplier,
} from '../lib/parity/live-combat-armor-mitigation.js';
import {
  CREATURE_STATES,
  POSTURES,
} from '../lib/parity/combat-state-rules.js';
import {
  getParityControllerOwner,
  getParityCoverageSummary,
  getParityWireOwner,
} from '../lib/parity/index.js';
import { mountCombatArmorMitigationPanel } from '../public/parity-combat-armor-mitigation.js';

// --- Deterministic injectable clock ---
function createClock(startMs = 0) {
  let now = startMs;
  return {
    read: () => now,
    set: (next) => { now = next; return now; },
    advance: (delta) => { now += delta; return now; },
  };
}

// --- Minimal deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._textContent = '';
    this.listeners = new Map();
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    this._textContent = String(value);
  }

  get firstChild() {
    return this.children[0] ?? null;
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
    if (idx === -1) throw new Error('Node not found');
    this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this, currentTarget: this });
    }
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) {
      child.queryAll(predicate, out);
    }
    return out;
  }

  queryOne(predicate) {
    return this.queryAll(predicate)[0] ?? null;
  }
}

function createMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag, this);
    },
  };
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

// ---------------------------------------------------------------------------
// 1. Parity module wiring & exported constants
// ---------------------------------------------------------------------------
test('wires combat-state-rules, ui-mediators, and parity index accurately', () => {
  const rt = createCombatArmorMitigationRuntime();
  const snap = rt.getSnapshot();

  assert.deepEqual(snap.parity.wiredModules, [
    'lib/parity/combat-state-rules.js',
    'lib/parity/ui-mediators.js',
    'lib/parity/index.js',
  ]);
  assert.equal(snap.parity.controllerOwners.combatAction, getParityControllerOwner(204));
  assert.equal(snap.parity.controllerOwners.combatSpam, getParityControllerOwner(308));
  assert.equal(snap.parity.controllerOwners.showCombatText, getParityControllerOwner(1114));
  assert.equal(snap.parity.wireOwners.createProjectile, getParityWireOwner('CreateProjectileMessage'));
  assert.deepEqual(snap.parity.coverageSummary, getParityCoverageSummary());

  assert.equal(POSTURE_DAMAGE_MODIFIERS.standing.posture, POSTURES.Upright);
  assert.equal(POSTURE_DAMAGE_MODIFIERS.kneeling.posture, POSTURES.Crouched);
  assert.equal(POSTURE_DAMAGE_MODIFIERS.prone.posture, POSTURES.Prone);
  assert.equal(POSTURE_DAMAGE_MODIFIERS.knockedDown.posture, POSTURES.KnockedDown);
  assert.equal(DEFENDER_STATE_MODIFIERS.dizzy.bit, CREATURE_STATES.Dizzy);
  assert.equal(DEFENDER_STATE_MODIFIERS.stunned.bit, CREATURE_STATES.Stunned);
  assert.equal(DEFENDER_STATE_MODIFIERS.blinded.bit, CREATURE_STATES.Blinded);
  assert.equal(DEFENDER_STATE_MODIFIERS.intimidated.bit, CREATURE_STATES.Intimidated);

  assert.equal(Object.isFrozen(rt), true);
  assert.equal(Object.isFrozen(ARMOR_PIERCING_TIERS), true);
  assert.equal(Object.isFrozen(ARMOR_RATING_TIERS), true);
  assert.equal(Object.isFrozen(DAMAGE_TYPES), true);
  assert.equal(Object.isFrozen(HIT_LOCATIONS), true);
  assert.equal(DEFAULT_WEAPON.damageType, 'energy');
  assert.equal(DEFAULT_ARMOR.rating, ARMOR_RATING_TIERS.medium);
  assert.equal(DEFAULT_MODIFIERS.attackerPosture, 'standing');
  assert.equal(DEFAULT_TARGET_POOL.max, 1200);
});

// ---------------------------------------------------------------------------
// 2. AP vs Armor Rating tier multipliers (all 16 combos)
// ---------------------------------------------------------------------------
test('AP vs Armor Rating matrix matches classic SWG multipliers across all 16 pairs', () => {
  for (let ap = 0; ap <= 3; ap += 1) {
    for (let ar = 0; ar <= 3; ar += 1) {
      const delta = ap - ar;
      const expected = delta < 0 ? 0.5 ** (-delta) : 1 + 0.25 * delta;
      assert.equal(AP_VS_ARMOR_MULTIPLIERS[ap][ar], expected);
      assert.equal(getApVsArmorMultiplier(ap, ar), expected);
    }
  }
  assert.equal(getApVsArmorMultiplier('heavy', 'none'), 1.75);
  assert.equal(getApVsArmorMultiplier('none', 'heavy'), 0.125);
  assert.equal(getApVsArmorMultiplier('medium', 'medium'), 1.0);
  assert.equal(getApVsArmorMultiplier('invalid', 'medium'), null);
  assert.equal(getApVsArmorMultiplier(4, 0), null);
  assert.equal(getApVsArmorMultiplier(-1, 0), null);

  const rt = createCombatArmorMitigationRuntime();
  rt.setAttackerWeapon({ minDamage: 100, maxDamage: 200, armorPiercing: 'heavy', damageType: 'kinetic' });
  rt.setDefenderArmor({ rating: 'none', resistPct: 0 });
  const bdHigh = rt.computeHitBreakdown();
  assert.deepEqual(bdHigh.stages.postAp, { min: 175, avg: 262.5, max: 350 });
  assert.deepEqual(bdHigh.stages.weightedFinal, { min: 175, avg: 262.5, max: 350 });

  rt.setAttackerWeapon({ armorPiercing: 'none' });
  rt.setDefenderArmor({ rating: 'heavy' });
  const bdLow = rt.computeHitBreakdown();
  assert.equal(bdLow.apVsArmor.multiplier, 0.125);
  assert.deepEqual(bdLow.stages.postAp, { min: 12.5, avg: 18.75, max: 25 });
});

// ---------------------------------------------------------------------------
// 3. Elemental resist % mitigation, hard cap, per-type resist, shred
// ---------------------------------------------------------------------------
test('elemental resist mitigation enforces 90% cap, per-type lookup, and armor shred', () => {
  const rt = createCombatArmorMitigationRuntime();
  rt.setAttackerWeapon({ minDamage: 200, maxDamage: 200, armorPiercing: 'medium', damageType: 'energy' });
  rt.setDefenderArmor({
    rating: 'medium',
    resistPct: 40,
    resists: { energy: 120, kinetic: 75 },
  });

  const capped = rt.computeHitBreakdown();
  assert.equal(capped.resist.baseResistPct, MAX_ARMOR_RESIST_PCT);
  assert.equal(capped.resist.effectiveResistPct, 90);
  assert.equal(capped.stages.postResist.avg, 20);
  assert.equal(capped.summary.totalMitigationPct, 90);

  rt.setAttackerWeapon({ damageType: 'kinetic' });
  assert.equal(rt.computeHitBreakdown().resist.effectiveResistPct, 75);
  assert.equal(rt.computeHitBreakdown().stages.postResist.avg, 50);

  rt.setAttackerWeapon({ damageType: 'acid' });
  assert.equal(rt.computeHitBreakdown().resist.effectiveResistPct, 40);
  assert.equal(rt.computeHitBreakdown().stages.postResist.avg, 120);

  rt.setCombatModifiers({ armorShredPct: 15 });
  assert.equal(rt.computeHitBreakdown().resist.effectiveResistPct, 25);
  assert.equal(rt.computeHitBreakdown().stages.postResist.avg, 150);
});

// ---------------------------------------------------------------------------
// 4. Posture & Defender state modifiers
// ---------------------------------------------------------------------------
test('posture and state modifiers apply deterministically from names and bitmasks', () => {
  const rt = createCombatArmorMitigationRuntime();
  rt.setAttackerWeapon({ minDamage: 100, maxDamage: 100, armorPiercing: 'light', damageType: 'kinetic' });
  rt.setDefenderArmor({ rating: 'light', resistPct: 50 });

  assert.equal(rt.computeHitBreakdown().stages.finalBase.avg, 50);

  rt.setCombatModifiers({ attackerPosture: 'prone', defenderPosture: 'kneeling' });
  const proneVsKneel = rt.computeHitBreakdown();
  assert.equal(proneVsKneel.modifiers.attackerPostureSwg, 'prone');
  assert.equal(proneVsKneel.modifiers.defenderPostureSwg, 'crouched');
  assert.equal(proneVsKneel.stages.finalBase.avg, 38.25); // 50 * 0.85 * 0.9

  rt.setCombatModifiers({ attackerPosture: 'standing', defenderPosture: 'knockedDown' });
  assert.equal(rt.computeHitBreakdown().stages.finalBase.avg, 67.5); // 50 * 1.35

  // Knocked down attacker cannot deal damage
  rt.setCombatModifiers({ attackerPosture: 'knockedDown', defenderPosture: 'standing' });
  const kdAtk = rt.computeHitBreakdown();
  assert.equal(kdAtk.stages.weightedFinal.avg, 0);
  assert.equal(kdAtk.summary.killable, false);
  assert.equal(kdAtk.summary.hitsToKill, null);
  assert.equal(kdAtk.summary.ttkSeconds, null);

  // Defender states via bitmask (Dizzy + Stunned)
  const mask = (1n << BigInt(CREATURE_STATES.Dizzy)) | (1n << BigInt(CREATURE_STATES.Stunned));
  rt.setCombatModifiers({
    attackerPosture: 'standing',
    defenderPosture: 'standing',
    defenderStates: mask,
  });
  const stunnedBd = rt.computeHitBreakdown();
  assert.deepEqual(stunnedBd.modifiers.defenderStateNames, ['stunned', 'dizzy']);
  assert.equal(stunnedBd.resist.stateMitigationPenaltyPct, 5);
  assert.equal(stunnedBd.resist.effectiveResistPct, 45);
  // 100 * 1.0 * 0.55 * (1.1 * 1.25) = 75.625 -> 75.63
  assert.equal(stunnedBd.stages.finalBase.avg, 75.63);

  // Attacker intimidated halves outgoing damage
  rt.setCombatModifiers({ defenderStates: [], attackerIntimidated: true });
  assert.equal(rt.computeHitBreakdown().stages.finalBase.avg, 25);
});

// ---------------------------------------------------------------------------
// 5. Hit location distribution & per-location resists
// ---------------------------------------------------------------------------
test('hit location distribution weights body/head/legs (60/20/20) with per-location resists', () => {
  const rt = createCombatArmorMitigationRuntime();
  rt.setAttackerWeapon({ minDamage: 100, maxDamage: 100, armorPiercing: 'light', damageType: 'energy', woundChancePct: 10 });
  rt.setDefenderArmor({
    rating: 'light',
    resistPct: 0,
    locationResists: { body: 50, head: 25, legs: 75 },
  });

  const bd = rt.computeHitBreakdown();
  assert.equal(bd.hitLocations.body.weightPct, 60);
  assert.equal(bd.hitLocations.head.weightPct, 20);
  assert.equal(bd.hitLocations.legs.weightPct, 20);
  assert.equal(bd.hitLocations.body.pool, 'health');
  assert.equal(bd.hitLocations.head.pool, 'mind');
  assert.equal(bd.hitLocations.legs.pool, 'action');

  assert.equal(bd.hitLocations.body.final.avg, 50);
  assert.equal(bd.hitLocations.head.final.avg, 75);
  assert.equal(bd.hitLocations.legs.final.avg, 25);
  // Weighted: 0.6*50 + 0.2*75 + 0.2*25 = 30 + 15 + 5 = 50
  assert.equal(bd.stages.weightedFinal.avg, 50);
  assert.equal(bd.hitLocations.head.woundMultiplier, 1.25);
});

// ---------------------------------------------------------------------------
// 6. Wounds, battle fatigue & TTK estimator
// ---------------------------------------------------------------------------
test('wounds, battle fatigue, haste, and TTK compute accurately including incapacitated target', () => {
  const rt = createCombatArmorMitigationRuntime();
  rt.setAttackerWeapon({
    minDamage: 100,
    maxDamage: 100,
    speedSeconds: 2.0,
    armorPiercing: 'light',
    damageType: 'energy',
    woundChancePct: 20,
  });
  rt.setDefenderArmor({ rating: 'light', resistPct: 0 });
  rt.setTargetPool({ current: 1000, max: 1000, wounds: 250, battleFatiguePct: 50 });

  const bd = rt.computeHitBreakdown();
  assert.equal(bd.woundsAndFatigue.effectiveMax, 750);
  assert.equal(bd.woundsAndFatigue.effectiveCurrent, 750);
  assert.equal(bd.woundsAndFatigue.battleFatigueMultiplier, 1.5);
  // Weighted wound per hit: (0.6*1 + 0.2*1.25 + 0.2*1) = 1.05 * (100 * 0.20 * 1.5) = 31.5
  assert.equal(bd.woundsAndFatigue.estimatedWoundPerHit, 31.5);
  assert.equal(bd.summary.dps, 50);
  assert.equal(bd.summary.hitsToKill, 8); // ceil(750 / 100)
  assert.equal(bd.summary.ttkSeconds, 16);

  rt.setCombatModifiers({ attackerHastePct: 50 });
  const hasted = rt.computeHitBreakdown();
  assert.equal(hasted.summary.effectiveSpeedSeconds, 1);
  assert.equal(hasted.summary.dps, 100);
  assert.equal(hasted.summary.ttkSeconds, 8);

  // Fully wounded target is incapacitated
  rt.setTargetPool({ wounds: 1000 });
  const incap = rt.computeHitBreakdown();
  assert.equal(incap.woundsAndFatigue.incapacitated, true);
  assert.equal(incap.summary.hitsToKill, 0);
  assert.equal(incap.summary.ttkSeconds, 0);
});

// ---------------------------------------------------------------------------
// 7. Scenarios CRUD, comparison & cap enforcement
// ---------------------------------------------------------------------------
test('scenario recording, comparison, removal, and cap enforcement work deterministically', () => {
  const clock = createClock(100);
  const rt = createCombatArmorMitigationRuntime({ clock: clock.read, initialNowMs: 100, maxScenarios: 2 });

  assert.equal(MAX_SCENARIOS, 16);

  rt.setAttackerWeapon({ minDamage: 100, maxDamage: 200, speedSeconds: 2.0, armorPiercing: 'light' });
  rt.setDefenderArmor({ rating: 'heavy', resistPct: 60 });
  const s1 = rt.recordScenario('Light vs Heavy', { id: 'light-vs-heavy' });
  assert.equal(s1.ok, true);
  assert.equal(s1.scenario.savedAtMs, 100);

  rt.tick(500);
  rt.setAttackerWeapon({ armorPiercing: 'heavy' });
  const s2 = rt.recordScenario('Heavy vs Heavy', { id: 'heavy-vs-heavy' });
  assert.equal(s2.ok, true);
  assert.equal(s2.scenario.savedAtMs, 500);

  // Cap enforced at 2
  const s3 = rt.recordScenario('Overflow Scenario', { id: 'overflow' });
  assert.equal(s3.ok, false);
  assert.equal(s3.reason, 'scenario_cap_reached');

  // Compare
  const cmp = rt.compareScenarios('light-vs-heavy', 'heavy-vs-heavy');
  assert.equal(cmp.ok, true);
  assert.equal(cmp.winnerByDps, 'heavy-vs-heavy');
  assert.ok(cmp.deltas.dps > 0);
  assert.ok(cmp.deltas.finalAvg > 0);
  assertDeepFrozen(cmp);

  // Remove frees slot
  assert.equal(rt.removeScenario('light-vs-heavy').ok, true);
  assert.equal(rt.removeScenario('light-vs-heavy').ok, false);
  assert.equal(rt.getSnapshot().scenarioCount, 1);
  assert.equal(rt.recordScenario('Replacement', { id: 'replacement' }).ok, true);
  assert.equal(rt.compareScenarios('missing', 'replacement').ok, false);
});

// ---------------------------------------------------------------------------
// 8. Prototype-key & non-finite guards
// ---------------------------------------------------------------------------
test('rejects prototype keys and non-finite numeric values safely', () => {
  const rt = createCombatArmorMitigationRuntime();
  const protoWeapon = JSON.parse('{"__proto__":{"polluted":true},"minDamage":10}');
  assert.equal(rt.setAttackerWeapon(protoWeapon).reason, 'forbidden_key');
  assert.equal(Object.prototype.polluted, undefined);

  const ctorArmor = JSON.parse('{"constructor":{"x":1}}');
  assert.equal(rt.setDefenderArmor(ctorArmor).reason, 'forbidden_key');

  const protoMod = JSON.parse('{"prototype":{"x":1}}');
  assert.equal(rt.setCombatModifiers(protoMod).reason, 'forbidden_key');

  const protoPool = JSON.parse('{"__proto__":{"x":1}}');
  assert.equal(rt.setTargetPool(protoPool).reason, 'forbidden_key');

  assert.equal(rt.setAttackerWeapon({ minDamage: NaN }).ok, false);
  assert.equal(rt.setAttackerWeapon({ maxDamage: Infinity }).ok, false);
  assert.equal(rt.setAttackerWeapon({ speedSeconds: -Infinity }).ok, false);
  assert.equal(rt.setAttackerWeapon({ speedSeconds: 0 }).ok, false);
  assert.equal(rt.setAttackerWeapon({ minDamage: 500, maxDamage: 100 }).reason, 'max_below_min');
  assert.equal(rt.setAttackerWeapon({ damageType: '__proto__' }).ok, false);
  assert.equal(rt.setDefenderArmor({ resistPct: NaN }).ok, false);
  assert.equal(rt.setDefenderArmor({ resists: JSON.parse('{"__proto__":50}') }).reason, 'forbidden_key');
  assert.equal(rt.setDefenderArmor({ locationResists: { arm: 50 } }).reason, 'invalid_hit_location');
  assert.equal(rt.setCombatModifiers({ defenderStates: ['__proto__'] }).ok, false);
  assert.equal(rt.setTargetPool({ battleFatiguePct: Infinity }).ok, false);
  assert.equal(rt.recordScenario('__proto__').ok, false);
  assert.equal(rt.recordScenario('   ').ok, false);
});

// ---------------------------------------------------------------------------
// 9. Monotonic clock, subscribe, reset, deep-freeze
// ---------------------------------------------------------------------------
test('monotonic tick, subscribe, reset, and deep-frozen snapshots behave deterministically', () => {
  const clock = createClock(0);
  const rt = createCombatArmorMitigationRuntime({ clock: clock.read, initialNowMs: 0 });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap));

  assert.equal(rt.getSnapshot().nowMs, 0);
  assert.equal(rt.tick(250).advanced, true);
  assert.equal(rt.getSnapshot().nowMs, 250);
  // Reject backward jump
  const back = rt.tick(100);
  assert.equal(back.advanced, false);
  assert.equal(back.nowMs, 250);
  // Reject NaN
  const nanTick = rt.tick(NaN);
  assert.equal(nanTick.advanced, false);
  assert.equal(nanTick.nowMs, 250);
  // Advance via clock
  clock.set(900);
  assert.equal(rt.tick().nowMs, 900);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assertDeepFrozen(rt.computeHitBreakdown());
  assert.throws(() => { snap.attackerWeapon.minDamage = 9999; }, TypeError);

  assert.throws(() => rt.subscribe('not-a-fn'), TypeError);

  const countBeforeUnsub = events.length;
  unsub();
  unsub(); // idempotent
  rt.setAttackerWeapon({ minDamage: 200 });
  assert.equal(events.length, countBeforeUnsub);

  const resetSnap = rt.reset();
  assert.equal(resetSnap.attackerWeapon.minDamage, DEFAULT_WEAPON.minDamage);
  assert.equal(resetSnap.tickCount, 0);
  assert.equal(resetSnap.scenarioCount, 0);
  assert.equal(resetSnap.nowMs, 900); // monotonic clock never regresses
});

// ---------------------------------------------------------------------------
// 10. Mock-DOM panel mount, 3 tabs, XSS safety, idempotent destroy
// ---------------------------------------------------------------------------
test('panel mounts with 3 tabs, switches tabs, escapes XSS via textContent, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createCombatArmorMitigationRuntime();

  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.setAttackerWeapon({ name: xssPayload });

  const panel = mountCombatArmorMitigationPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'combat-armor-mitigation');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'combat-armor-mitigation');

  // Verify 3 tabs with exact labels
  const tabs = panel.el.queryAll((n) => n.getAttribute('role') === 'tab');
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => t.textContent), ['Pipeline Setup', 'Hit Breakdown', 'Scenarios']);

  // Verify XSS payload stays plain text with no IMG elements created
  assert.equal(panel.el.queryAll((n) => n.tagName === 'IMG').length, 0);
  assert.ok(panel.el.textContent.includes(xssPayload));

  // Click AP chip inside Pipeline Setup
  const heavyApBtn = panel.el.queryOne((n) => n.dataset.action === 'set-ap' && n.dataset.value === '3');
  assert.ok(heavyApBtn);
  heavyApBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().attackerWeapon.armorPiercing, 3);

  // Switch to Hit Breakdown tab
  tabs[1].dispatchEvent('click');
  assert.equal(panel.el.queryOne((n) => n.dataset.tabPane === 'hit-breakdown') !== null, true);
  assert.ok(panel.el.textContent.includes('Hit Location Distribution'));

  // Switch to Scenarios tab, record two, compare
  tabs[2].dispatchEvent('click');
  assert.equal(panel.el.queryOne((n) => n.dataset.tabPane === 'scenarios') !== null, true);
  const recordBtn = panel.el.queryOne((n) => n.dataset.action === 'record-scenario');
  recordBtn.dispatchEvent('click');
  rt.setDefenderArmor({ rating: 'none', resistPct: 0 });
  const recordBtn2 = panel.el.queryOne((n) => n.dataset.action === 'record-scenario');
  recordBtn2.dispatchEvent('click');
  assert.equal(rt.getSnapshot().scenarioCount, 2);

  const cmpBtns = panel.el.queryAll((n) => n.dataset.action === 'select-compare');
  assert.equal(cmpBtns.length, 2);
  cmpBtns[0].dispatchEvent('click');
  const cmpBtnsAfter = panel.el.queryAll((n) => n.dataset.action === 'select-compare');
  cmpBtnsAfter[1].dispatchEvent('click');
  assert.ok(panel.el.queryOne((n) => n.dataset.role === 'scenario-comparison') !== null);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.update(); // safe no-op after destroy
});

// ---------------------------------------------------------------------------
// 11. Static purity & branding checks
// ---------------------------------------------------------------------------
test('source files satisfy browser purity, safe-sink, and branding invariants', () => {
  const libSrc = readFileSync(new URL('../lib/parity/live-combat-armor-mitigation.js', import.meta.url), 'utf8');
  const uiSrc = readFileSync(new URL('../public/parity-combat-armor-mitigation.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./parity-live-combat-armor-mitigation.test.js', import.meta.url), 'utf8');

  const nodeImportRe = new RegExp(`['"]${'node'}:`);
  const bufWordRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const mathRandRe = new RegExp(`Math\\.${'ran' + 'dom'}`);
  const dateNowRe = new RegExp(`Date\\.${'no' + 'w'}`);
  const unsafeSinkRe = new RegExp(`\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'})`);
  const brandRe = new RegExp(`${'leg' + 'ends'}|${'ledg' + 'end'}`, 'i');

  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc]]) {
    assert.equal(nodeImportRe.test(src), false, `${label} must not import node:*`);
    assert.equal(bufWordRe.test(src), false, `${label} must not reference Node buffer global`);
    assert.equal(mathRandRe.test(src), false, `${label} must not use PRNG`);
    assert.equal(dateNowRe.test(src), false, `${label} must not call wall clock`);
    assert.equal(unsafeSinkRe.test(src), false, `${label} must not use unsafe DOM/eval sinks`);
    assert.equal(brandRe.test(src), false, `${label} must not contain forbidden branding words`);
  }
  assert.equal(brandRe.test(testSrc), false, 'test must not contain forbidden branding words');
});

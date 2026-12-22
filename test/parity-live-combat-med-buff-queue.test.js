import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CREATURE_STATES,
  HAM_POOL_INDICES,
  POSTURES,
} from '../lib/parity/combat-state-rules.js';
import {
  CM_DEFAULT_SKILL_MODS,
  CM_QUEUE_LIMITS,
  DEFAULT_DISPENSER_SPECS,
  DISPENSER_KINDS,
  DISPENSER_POOL_BY_KIND,
  DISPENSER_POOL_INDEX_BY_NAME,
  DISPENSER_STATE_BY_KIND,
  createCombatMedBuffQueueRuntime,
} from '../lib/parity/live-combat-med-buff-queue.js';
import { mountCombatMedBuffQueuePanel } from '../public/parity-combat-med-buff-queue.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

// --- Minimal deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.type = '';
    this.value = '';
    this.hidden = false;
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
    for (const fn of Array.from(set)) fn({ type, target: this });
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findByData(root, key, value) {
  return findAll(root, (n) => n.dataset && n.dataset[key] === String(value))[0] ?? null;
}

test('exports expected constants, canonical parity wiring, and frozen runtime API', () => {
  assert.deepEqual(DISPENSER_KINDS, [
    'poison',
    'disease',
    'mind-disease',
    'area-heal',
    'area-buff',
  ]);
  assert.equal(DISPENSER_POOL_BY_KIND.poison, 'health');
  assert.equal(DISPENSER_POOL_BY_KIND.disease, 'action');
  assert.equal(DISPENSER_POOL_BY_KIND['mind-disease'], 'mind');
  assert.equal(DISPENSER_POOL_INDEX_BY_NAME.health, HAM_POOL_INDICES[0]);
  assert.equal(DISPENSER_POOL_INDEX_BY_NAME.action, HAM_POOL_INDICES[1]);
  assert.equal(DISPENSER_POOL_INDEX_BY_NAME.mind, HAM_POOL_INDICES[2]);
  assert.equal(DISPENSER_STATE_BY_KIND.poison, CREATURE_STATES.Poisoned);
  assert.equal(DISPENSER_STATE_BY_KIND.disease, CREATURE_STATES.Diseased);
  assert.equal(DISPENSER_STATE_BY_KIND['mind-disease'], CREATURE_STATES.Diseased);
  assert.equal(DISPENSER_STATE_BY_KIND['area-heal'], null);
  assert.equal(DISPENSER_STATE_BY_KIND['area-buff'], CREATURE_STATES.Rallied);
  assert.equal(CM_DEFAULT_SKILL_MODS.medEffectiveness, CM_QUEUE_LIMITS.defaultMedEffectiveness);
  assert.ok(DEFAULT_DISPENSER_SPECS.poison.basePotency > 0);

  const rt = createCombatMedBuffQueueRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const fn of [
    'loadDispenser',
    'removeDispenser',
    'queueCast',
    'cancelCast',
    'setSkillMods',
    'setTargets',
    'triggerNextCast',
    'tick',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[fn], 'function');
  }

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.creoSupported, true);
  assert.ok(snap.parity.coverage.wireMessages > 0);
  assert.equal(snap.parity.stateBits.poisoned, CREATURE_STATES.Poisoned);
  assert.equal(snap.parity.stateBits.diseased, CREATURE_STATES.Diseased);
  assert.equal(snap.parity.stateBits.rallied, CREATURE_STATES.Rallied);
});

test('dispenser charges, per-dispenser cooldowns, monotonic tick, and removeDispenser', () => {
  let clockNow = 1000;
  const rt = createCombatMedBuffQueueRuntime({ clock: () => clockNow });

  const loadRes = rt.loadDispenser({
    id: 'p-1',
    kind: 'poison',
    charges: 2,
    maxCharges: 2,
    cooldownMs: 4_000,
    basePotency: 100,
    mindCost: 50,
    actionCost: 25,
  });
  assert.equal(loadRes.ok, true);
  assert.equal(loadRes.refreshed, false);

  rt.setTargets([
    { id: 'npc-1', role: 'enemy', distanceMeters: 20, health: 1000, maxHealth: 1000 },
  ]);

  assert.equal(rt.queueCast({ id: 'c1', dispenserId: 'p-1' }).ok, true);
  assert.equal(rt.queueCast({ id: 'c2', dispenserId: 'p-1' }).ok, true);
  assert.equal(rt.queueCast({ id: 'c3', dispenserId: 'p-1' }).ok, true);

  const first = rt.triggerNextCast();
  assert.equal(first.ok, true);
  assert.equal(first.chargesRemaining, 1);
  assert.equal(first.hits.length, 1);
  assert.equal(first.hits[0].stateBit, CREATURE_STATES.Poisoned);

  // Immediately firing again is blocked by cooldown without consuming charge.
  const blocked = rt.triggerNextCast();
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'on_cooldown');
  assert.equal(blocked.remainingMs, 4_000);
  assert.equal(rt.getSnapshot().dispensers[0].charges, 1);

  // Backward tick must remain monotonic.
  const backward = rt.tick(500);
  assert.equal(backward.ok, true);
  assert.equal(backward.nowMs, 1000);
  assert.equal(backward.advancedMs, 0);

  // Partial advance leaves cooldown active.
  clockNow = 3500;
  const mid = rt.tick(3500);
  assert.equal(mid.nowMs, 3500);
  assert.equal(rt.getSnapshot().dispensers[0].cooldownRemainingMs, 1500);

  // Full cooldown expires at 5000ms.
  clockNow = 5000;
  const ready = rt.tick(5000);
  assert.equal(ready.ok, true);
  assert.equal(rt.getSnapshot().dispensers[0].cooldownReady, true);

  const second = rt.triggerNextCast();
  assert.equal(second.ok, true);
  assert.equal(second.chargesRemaining, 0);

  // Advance past cooldown; third cast fails with no_charges.
  clockNow = 10_000;
  rt.tick(10_000);
  const emptyCharges = rt.triggerNextCast();
  assert.equal(emptyCharges.ok, false);
  assert.equal(emptyCharges.code, 'no_charges');

  // Removing dispenser cancels its remaining queued cast.
  const removed = rt.removeDispenser('p-1');
  assert.equal(removed.ok, true);
  assert.equal(removed.cancelledQueued, 1);
  assert.equal(removed.snapshot.queue.length, 0);
  assert.equal(removed.snapshot.dispensers.length, 0);
});

test('AoE target cap, range/role/dead filtering, and falloff scaling', () => {
  const rt = createCombatMedBuffQueueRuntime({ initialNowMs: 0 });
  rt.loadDispenser({
    id: 'dis-aoe',
    kind: 'disease',
    aoeTargetCap: 3,
    rangeMeters: 30,
    basePotency: 100,
    falloffPct: 20,
    mindCost: 40,
    actionCost: 20,
  });

  rt.setTargets([
    { id: 'e-1', role: 'enemy', distanceMeters: 5 },
    { id: 'e-2', role: 'enemy', distanceMeters: 10 },
    { id: 'e-3', role: 'enemy', distanceMeters: 15 },
    { id: 'e-4', role: 'enemy', distanceMeters: 20 },
    { id: 'e-far', role: 'enemy', distanceMeters: 45 },
    { id: 'e-dead', role: 'enemy', distanceMeters: 3, posture: POSTURES.Dead },
    { id: 'ally-1', role: 'ally', distanceMeters: 2 },
  ]);

  rt.queueCast({ dispenserId: 'dis-aoe' });
  const cast = rt.triggerNextCast();
  assert.equal(cast.ok, true);
  assert.equal(cast.hits.length, 3);
  assert.equal(cast.cappedOutCount, 1);
  assert.deepEqual(
    cast.hits.map((h) => h.targetId),
    ['e-1', 'e-2', 'e-3'],
  );
  assert.equal(cast.hits[0].appliedPotency, 100);
  assert.equal(cast.hits[1].appliedPotency, 80);
  assert.equal(cast.hits[2].appliedPotency, 60);

  // Area heal only hits allies and clamps at effectiveMax (maxHealth - wounds).
  rt.loadDispenser({
    id: 'heal-1',
    kind: 'area-heal',
    basePotency: 500,
    falloffPct: 0,
    rangeMeters: 32,
  });
  rt.setTargets([
    { id: 'ally-wounded', role: 'ally', distanceMeters: 8, health: 400, maxHealth: 1000, healthWounds: 200 },
    { id: 'enemy-hurt', role: 'enemy', distanceMeters: 5, health: 100, maxHealth: 1000 },
  ]);
  rt.queueCast({ dispenserId: 'heal-1' });
  const heal = rt.triggerNextCast();
  assert.equal(heal.ok, true);
  assert.equal(heal.hits.length, 1);
  assert.equal(heal.hits[0].targetId, 'ally-wounded');
  assert.equal(heal.hits[0].healedAmount, 400);
  const healedTarget = heal.snapshot.targets.find((t) => t.id === 'ally-wounded');
  assert.equal(healedTarget.ham.health.clampedCurrent, 800);
});

test('potency, duration, and mind/action HAM cost scaling plus insufficient HAM guard', () => {
  const rt = createCombatMedBuffQueueRuntime({
    initialNowMs: 0,
    casterPools: { mind: 120, maxMind: 120, action: 200, maxAction: 200 },
  });

  rt.loadDispenser({
    id: 'buff-1',
    kind: 'area-buff',
    basePotency: 100,
    baseDurationMs: 60_000,
    mindCost: 100,
    actionCost: 50,
    falloffPct: 0,
  });

  const before = rt.getSnapshot().dispensers[0];
  assert.equal(before.scaledPotency, 100);
  assert.equal(before.effectiveDurationMs, 60_000);
  assert.equal(before.mindCost, 100);
  assert.equal(before.actionCost, 50);

  const modRes = rt.setSkillMods({
    combatMedicineSkill: 100,
    medicineUse: 100,
    buffDurationBonus: 50,
    medEffectiveness: 100,
    mindCostReduction: 20,
    actionCostReduction: 10,
  });
  assert.equal(modRes.ok, true);

  const after = rt.getSnapshot().dispensers[0];
  // potencyScale = 1 + 100/200 + 100/400 = 1.75; effScale = 100/50 = 2.0 => 350
  assert.equal(after.scaledPotency, 350);
  // durationScale = 1 + 100/250 + 50/100 = 1.9 => 114000ms
  assert.equal(after.effectiveDurationMs, 114_000);
  // potencyCostFactor = 1 + (100 - 50)/200 = 1.25; mindCost = 100 * 1.25 * 0.8 = 100
  assert.equal(after.mindCost, 100);
  assert.equal(after.actionCost, 56.25);

  rt.setTargets([{ id: 'ally-1', role: 'ally', distanceMeters: 10 }]);
  rt.queueCast({ dispenserId: 'buff-1' });
  rt.queueCast({ dispenserId: 'buff-1' });

  const okCast = rt.triggerNextCast();
  assert.equal(okCast.ok, true);
  assert.equal(okCast.snapshot.casterPools.mind.clampedCurrent, 20);
  assert.equal(okCast.snapshot.casterPools.action.clampedCurrent, 143.75);
  assert.equal(okCast.snapshot.effects.buffs.length, 1);

  // Advance past cooldown; second cast fails due to insufficient mind (20 < 100).
  rt.tick(20_000);
  const lowMind = rt.triggerNextCast();
  assert.equal(lowMind.ok, false);
  assert.equal(lowMind.code, 'insufficient_mind');
  assert.equal(lowMind.snapshot.dispensers[0].charges, 5);
});

test('rotation queue priority ordering, cancelCast, mind-disease, bounded caps, subscribe, and reset', () => {
  const rt = createCombatMedBuffQueueRuntime({
    initialNowMs: 0,
    maxDispensers: 2,
    maxQueueLength: 3,
    maxTargets: 2,
    maxLogEntries: 5,
  });

  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap.revision));

  rt.loadDispenser({ id: 'd-mind', kind: 'mind-disease', basePotency: 90 });
  rt.loadDispenser({ id: 'd-heal', kind: 'area-heal', basePotency: 200 });
  const overDisp = rt.loadDispenser({ id: 'd-over', kind: 'poison' });
  assert.equal(overDisp.ok, false);
  assert.equal(overDisp.code, 'dispenser_cap_reached');

  rt.setTargets([{ id: 'mob-1', role: 'enemy', distanceMeters: 12 }]);
  assert.equal(rt.setTargets([{ id: 'a' }, { id: 'b' }, { id: 'c' }]).code, 'target_cap_reached');

  assert.equal(rt.queueCast({ id: 'low', dispenserId: 'd-heal', priority: 1 }).ok, true);
  assert.equal(rt.queueCast({ id: 'high', dispenserId: 'd-mind', priority: 10 }).ok, true);
  assert.equal(rt.queueCast({ id: 'mid', dispenserId: 'd-heal', priority: 5 }).ok, true);
  assert.equal(rt.queueCast({ id: 'full', dispenserId: 'd-heal', priority: 2 }).code, 'queue_cap_reached');

  assert.deepEqual(
    rt.getSnapshot().queue.map((q) => q.id),
    ['high', 'mid', 'low'],
  );

  const cancelled = rt.cancelCast('mid');
  assert.equal(cancelled.ok, true);
  assert.deepEqual(
    cancelled.snapshot.queue.map((q) => q.id),
    ['high', 'low'],
  );

  const exec = rt.triggerNextCast();
  assert.equal(exec.ok, true);
  assert.equal(exec.castId, 'high');
  assert.equal(exec.kind, 'mind-disease');
  assert.equal(exec.hits[0].pool, 'mind');
  assert.equal(exec.hits[0].stateBit, CREATURE_STATES.Diseased);
  assert.ok(rt.getSnapshot().log.length <= 5);
  assert.ok(events.length > 0);

  unsub();
  const prevLen = events.length;
  const resetSnap = rt.reset();
  assert.equal(resetSnap.dispensers.length, 0);
  assert.equal(resetSnap.queue.length, 0);
  assert.equal(resetSnap.revision, 0);
  assert.equal(events.length, prevLen);
});

test('prototype-key guards, non-finite guards, and deep-frozen snapshots', () => {
  const rt = createCombatMedBuffQueueRuntime({ initialNowMs: 0 });

  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.loadDispenser({ id: bad, kind: 'poison' }).ok, false);
    assert.equal(rt.removeDispenser(bad).ok, false);
    assert.equal(rt.queueCast({ id: bad, dispenserId: 'x' }).ok, false);
    assert.equal(rt.cancelCast(bad).ok, false);
    assert.equal(rt.setTargets([{ id: bad }]).ok, false);
  }
  assert.equal(
    rt.setSkillMods(JSON.parse('{"__proto__":{"polluted":1}}')).ok,
    false,
  );
  assert.equal(({}).polluted, undefined);

  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(rt.loadDispenser({ id: 'd1', kind: 'poison', basePotency: badNum }).ok, false);
    assert.equal(rt.setSkillMods({ combatMedicineSkill: badNum }).ok, false);
    assert.equal(rt.setTargets([{ id: 't1', distanceMeters: badNum }]).ok, false);
    assert.equal(rt.tick(badNum).ok, false);
    assert.equal(rt.triggerNextCast({ nowMs: badNum }).ok, false);
  }

  rt.loadDispenser({ id: 'd1', kind: 'poison' });
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.dispensers), true);
  assert.equal(Object.isFrozen(snap.dispensers[0]), true);
  assert.equal(Object.isFrozen(snap.skillMods), true);
  assert.equal(Object.isFrozen(snap.totals), true);
  assert.equal(Object.isFrozen(snap.totals.byKind), true);
  assert.throws(() => {
    snap.dispensers[0].charges = 999;
  }, TypeError);
  assert.throws(() => {
    snap.totals.castsExecuted = 999;
  }, TypeError);
});

test('mock-DOM mount, 3 tabs, interactive controls, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createCombatMedBuffQueueRuntime({ initialNowMs: 0 });
  const panel = mountCombatMedBuffQueuePanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'combat-med-buff-queue');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'combat-med-buff-queue');
  assert.equal(container.children.length, 1);

  const tabButtons = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabButtons.map((b) => b.textContent),
    ['Dispensers', 'Rotation Queue', 'Targets & Log'],
  );

  // Switch tabs
  findByData(panel.el, 'tab', 'queue').dispatchEvent('click');
  assert.equal(panel.el.dataset.activeTab, 'queue');
  assert.equal(findByData(panel.el, 'panel', 'queue').hidden, false);
  assert.equal(findByData(panel.el, 'panel', 'dispensers').hidden, true);

  // Load dispenser with XSS label payload
  const xssLabel = '<img src=x onerror=alert(1)>';
  findByData(panel.el, 'role', 'dispenser-id').value = 'disp-xss';
  findByData(panel.el, 'role', 'dispenser-kind').value = 'poison';
  findByData(panel.el, 'role', 'dispenser-label').value = xssLabel;
  findByData(panel.el, 'action', 'load-dispenser').dispatchEvent('click');

  const dispList = findByData(panel.el, 'role', 'dispensers-list');
  assert.equal(dispList.children.length, 1);
  assert.ok(dispList.children[0].textContent.includes(xssLabel));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG').length, 0);

  // Add target, queue cast, trigger next, tick
  findByData(panel.el, 'role', 'target-id').value = 'mob-x';
  findByData(panel.el, 'role', 'target-label').value = '<script>bad()</script>';
  findByData(panel.el, 'action', 'add-target').dispatchEvent('click');
  assert.equal(findAll(panel.el, (n) => n.tagName === 'SCRIPT').length, 0);

  findByData(panel.el, 'role', 'queue-dispenser-id').value = 'disp-xss';
  findByData(panel.el, 'action', 'queue-cast').dispatchEvent('click');
  assert.equal(findByData(panel.el, 'role', 'queue-list').children.length, 1);

  findByData(panel.el, 'action', 'trigger-next').dispatchEvent('click');
  assert.equal(findByData(panel.el, 'role', 'queue-list').children.length, 0);
  assert.ok(findByData(panel.el, 'role', 'totals-summary').textContent.includes('Casts: 1'));

  findByData(panel.el, 'action', 'tick').dispatchEvent('click');
  assert.equal(rt.getSnapshot().nowMs, 3000);

  // Idempotent destroy detaches DOM and silences further actions/updates.
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  findByData(panel.el, 'action', 'load-dispenser').dispatchEvent('click');
  assert.equal(rt.getSnapshot().dispensers.length, 1);
});

test('static purity, safe DOM sinks, and branding checks', () => {
  const libSrc = readFileSync(new URL('../lib/parity/live-combat-med-buff-queue.js', import.meta.url), 'utf8');
  const uiSrc = readFileSync(new URL('../public/parity-combat-med-buff-queue.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./parity-live-combat-med-buff-queue.test.js', import.meta.url), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), []);

  const nodeBufRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  for (const [name, src] of [
    ['lib', libSrc],
    ['ui', uiSrc],
  ]) {
    assert.equal(/\bnode:/.test(src), false, `${name} must not import node:*`);
    assert.equal(nodeBufRe.test(src), false, `${name} must not reference Node binary global`);
    assert.equal(/\bMath\.random\b/.test(src), false, `${name} must not use Math.random`);
    assert.equal(/\bDate\.now\b/.test(src), false, `${name} must not use Date.now`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(sink), false, `UI must not contain unsafe sink ${sink}`);
  }

  // Construct branding pattern dynamically so this test stays clean.
  const banned = new RegExp(`(?:${'leg' + 'ends'}|${'led' + 'gend'})`, 'i');
  assert.equal(banned.test(libSrc), false, 'lib violates branding rule');
  assert.equal(banned.test(uiSrc), false, 'ui violates branding rule');
  assert.equal(banned.test(testSrc), false, 'test violates branding rule');
});

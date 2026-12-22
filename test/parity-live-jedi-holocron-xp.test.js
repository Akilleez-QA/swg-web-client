import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORCE_POSTURES,
  FORCE_POSTURE_REGEN_MULTIPLIERS,
  HOLOCRON_SPECS,
  HOLOCRON_TYPES,
  JEDI_DISCIPLINES,
  JEDI_HOLOCRON_PARITY_WIRING,
  JEDI_HOLOCRON_XP_LIMITS,
  JEDI_XP_TREES,
  MEDITATION_STATES,
  PROFESSION_MASTERY_HINTS,
  calculateRankCost,
  computeForceRegenRate,
  createJediHolocronXpRuntime,
} from '../lib/parity/live-jedi-holocron-xp.js';
import { mountJediHolocronXpPanel } from '../public/parity-jedi-holocron-xp.js';
import {
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
  getParityWireOwner,
} from '../lib/parity/index.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.disabled = false;
      this.hidden = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
      this._unsafeHtmlUsed = false;
    }
    set innerHTML(_v) {
      this._unsafeHtmlUsed = true;
      throw new Error('innerHTML is forbidden');
    }
    set outerHTML(_v) {
      this._unsafeHtmlUsed = true;
      throw new Error('outerHTML is forbidden');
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
      for (let i = 0; i < this.children.length; i += 1) this.children[i].parentNode = null;
      this.children = [];
      for (let i = 0; i < nodes.length; i += 1) this.appendChild(nodes[i]);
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
    click() {
      if (this.disabled) return;
      const list = [...(this.listeners.get('click') ?? [])];
      for (let i = 0; i < list.length; i += 1) {
        list[i]({ type: 'click', target: this, currentTarget: this });
      }
    }
    countListeners() {
      let total = 0;
      for (const list of this.listeners.values()) total += list.length;
      for (let i = 0; i < this.children.length; i += 1) total += this.children[i].countListeners();
      return total;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (let i = 0; i < this.children.length; i += 1) this.children[i].findAll(pred, out);
      return out;
    }
    allText() {
      const parts = this.textContent ? [this.textContent] : [];
      for (let i = 0; i < this.children.length; i += 1) parts.push(this.children[i].allText());
      return parts.join(' ');
    }
  }

  const doc = {
    createElement: (tag) => new MockNode(tag),
  };
  const container = new MockNode('div');
  return { doc, container };
}

test('parity wiring links canonical lib/parity/index.js and ui-mediators.js exports', () => {
  assert.equal(JEDI_HOLOCRON_PARITY_WIRING.holocronMessagesIndexed, true);
  assert.equal(
    JEDI_HOLOCRON_PARITY_WIRING.openHolocronOwner,
    getParityWireOwner('OpenHolocronToPageMessage'),
  );
  assert.equal(
    JEDI_HOLOCRON_PARITY_WIRING.closeHolocronOwner,
    getParityWireOwner('CloseHolocronMessage'),
  );
  assert.equal(JEDI_HOLOCRON_PARITY_WIRING.cooldownTrackerIndexed, true);
  assert.equal(UI_MEDIATOR_MODEL_NAMES.includes('HudCooldownTracker'), true);
  assert.deepEqual(JEDI_HOLOCRON_PARITY_WIRING.coverage, getParityCoverageSummary());
  assert.deepEqual(HOLOCRON_TYPES, ['jedi', 'sith']);
  assert.deepEqual(JEDI_DISCIPLINES, ['lightsaber', 'enhancer', 'healer', 'defender', 'powers']);
  assert.deepEqual(FORCE_POSTURES, ['standing', 'sitting', 'meditating']);
  assert.deepEqual(MEDITATION_STATES, ['idle', 'channeling', 'completed', 'interrupted']);
  assert.ok(PROFESSION_MASTERY_HINTS.length >= 12);
});

test('runtime starts deterministically at 0ms with injectable clock and frozen API', () => {
  const rt = createJediHolocronXpRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.equal(rt.getSnapshot().nowMs, 0);

  let now = 5000;
  const clocked = createJediHolocronXpRuntime({ clock: () => now });
  assert.equal(clocked.getSnapshot().nowMs, 5000);
  now = 9000;
  assert.equal(clocked.tick().nowMs, 9000);
  now = 4000;
  assert.equal(clocked.tick().nowMs, 9000);
});

test('holocron charges, independent Jedi/Sith cooldowns, and hint queue FIFO/targeted consume', () => {
  const rt = createJediHolocronXpRuntime({
    initialNowMs: 0,
    jediCharges: 2,
    sithCharges: 1,
    jediCooldownMs: 10_000,
    sithCooldownMs: 5_000,
    forcePower: 500,
    maxForcePower: 1000,
    baseRegenPerSec: 0,
  });

  const j1 = rt.activateHolocron('jedi');
  assert.equal(j1.ok, true);
  assert.equal(j1.chargesRemaining, 1);
  assert.equal(j1.cooldownMs, 10_000);
  assert.equal(j1.hint.holocronType, 'jedi');

  const jBlocked = rt.activateHolocron('jedi');
  assert.equal(jBlocked.ok, false);
  assert.equal(jBlocked.reason, 'cooldown');
  assert.equal(jBlocked.remainingMs, 10_000);

  const s1 = rt.activateHolocron('sith');
  assert.equal(s1.ok, true);
  assert.equal(s1.chargesRemaining, 0);
  assert.equal(s1.hint.holocronType, 'sith');

  rt.tick(5_000);
  assert.equal(rt.getSnapshot().holocrons.sith.ready, true);
  assert.equal(rt.getSnapshot().holocrons.jedi.ready, false);

  const sEmpty = rt.activateHolocron('sith');
  assert.equal(sEmpty.ok, false);
  assert.equal(sEmpty.reason, 'no_charges');

  rt.tick(10_000);
  assert.equal(rt.getSnapshot().holocrons.jedi.ready, true);
  const j2 = rt.activateHolocron('jedi');
  assert.equal(j2.ok, true);
  assert.equal(j2.chargesRemaining, 0);

  assert.equal(rt.getSnapshot().hints.queueLength, 3);
  const consumedSpecific = rt.consumeHint(s1.hint.id);
  assert.equal(consumedSpecific.ok, true);
  assert.equal(consumedSpecific.hint.id, s1.hint.id);

  const consumedFifo = rt.consumeHint();
  assert.equal(consumedFifo.ok, true);
  assert.equal(consumedFifo.hint.id, j1.hint.id);

  assert.equal(rt.consumeHint('missing_hint_id').ok, false);
  assert.equal(rt.consumeHint().ok, true);
  assert.equal(rt.consumeHint().ok, false);
  assert.equal(rt.getSnapshot().hints.consumedCount, 3);
  assert.equal(rt.getSnapshot().xp.available, s1.hint.xpReward + j1.hint.xpReward + j2.hint.xpReward);
});

test('XP ledger tracks all 5 trees, calculates rank costs, enforces cap, and rejects overspend', () => {
  const rt = createJediHolocronXpRuntime({ xpCap: 100_000 });

  assert.equal(calculateRankCost('lightsaber', 1), 30_000);
  assert.equal(calculateRankCost('powers', 4), 190_000);
  assert.equal(calculateRankCost('invalid', 1), null);
  assert.equal(calculateRankCost('lightsaber', 0), null);
  assert.equal(calculateRankCost('lightsaber', 5), null);

  assert.equal(rt.setDiscipline('enhancer').ok, true);
  const g1 = rt.recordXpGain(70_000, 'combat_mission');
  assert.equal(g1.ok, true);
  assert.equal(g1.applied, 70_000);
  assert.equal(g1.overflow, 0);
  assert.equal(g1.capped, false);

  const g2 = rt.recordXpGain(50_000, { source: 'holocron_quest', discipline: 'powers' });
  assert.equal(g2.ok, true);
  assert.equal(g2.applied, 30_000);
  assert.equal(g2.overflow, 20_000);
  assert.equal(g2.capped, true);
  assert.equal(rt.getSnapshot().xp.available, 100_000);

  const overspend = rt.spendXp('powers', 2);
  assert.equal(overspend.ok, false);
  assert.equal(overspend.reason, 'insufficient_xp');
  assert.equal(overspend.cost, 105_000);

  const s1 = rt.spendXp('enhancer');
  assert.equal(s1.ok, true);
  assert.equal(s1.fromRank, 0);
  assert.equal(s1.toRank, 1);
  assert.equal(s1.cost, 25_000);

  const s2 = rt.spendXp('lightsaber', 2);
  assert.equal(s2.ok, false);
  assert.equal(s2.reason, 'insufficient_xp');
  assert.equal(s2.cost, 90_000);

  const s3 = rt.spendXp('lightsaber', 1);
  assert.equal(s3.ok, true);
  assert.equal(s3.cost, 30_000);
  assert.equal(rt.getSnapshot().xp.available, 45_000);
  assert.equal(rt.getSnapshot().xp.spent, 55_000);
});

test('Force power regen scales across postures, wounds, and visibility', () => {
  const standing = computeForceRegenRate({ baseRegenPerSec: 20, posture: 'standing' });
  const sitting = computeForceRegenRate({ baseRegenPerSec: 20, posture: 'sitting' });
  const meditating = computeForceRegenRate({ baseRegenPerSec: 20, posture: 'meditating' });
  assert.equal(standing.effectiveRegenPerSec, 20 * FORCE_POSTURE_REGEN_MULTIPLIERS.standing);
  assert.equal(sitting.effectiveRegenPerSec, 20 * FORCE_POSTURE_REGEN_MULTIPLIERS.sitting);
  assert.equal(meditating.effectiveRegenPerSec, 20 * FORCE_POSTURE_REGEN_MULTIPLIERS.meditating);
  assert.ok(standing.effectiveRegenPerSec < sitting.effectiveRegenPerSec);
  assert.ok(sitting.effectiveRegenPerSec < meditating.effectiveRegenPerSec);

  const wounded = computeForceRegenRate({
    baseRegenPerSec: 20,
    posture: 'standing',
    woundRatio: 0.5,
  });
  assert.equal(wounded.effectiveRegenPerSec, 10);

  const visible = computeForceRegenRate({
    baseRegenPerSec: 20,
    posture: 'standing',
    visibility: JEDI_HOLOCRON_XP_LIMITS.maxVisibility,
    maxVisibility: JEDI_HOLOCRON_XP_LIMITS.maxVisibility,
  });
  assert.equal(visible.effectiveRegenPerSec, 15);

  const rt = createJediHolocronXpRuntime({
    forcePower: 100,
    maxForcePower: 1000,
    baseRegenPerSec: 20,
  });
  rt.tick(1000);
  assert.equal(rt.getSnapshot().force.current, 120);

  rt.setForcePool({ posture: 'sitting' });
  rt.tick(2000);
  assert.equal(rt.getSnapshot().force.current, 155);

  rt.setForcePool(200, 500);
  assert.equal(rt.getSnapshot().force.current, 200);
  assert.equal(rt.getSnapshot().force.max, 500);
});

test('meditation FSM transitions idle -> channeling -> completed and interrupted via tick', () => {
  const rt = createJediHolocronXpRuntime({
    initialNowMs: 0,
    forcePower: 100,
    maxForcePower: 1000,
    baseRegenPerSec: 20,
  });

  assert.equal(rt.getSnapshot().meditation.state, 'idle');
  assert.equal(rt.stopMeditation().ok, false);

  const started = rt.startMeditation({ durationMs: 10_000, xpTickRatePerSec: 15 });
  assert.equal(started.ok, true);
  assert.equal(started.state, 'channeling');
  assert.equal(rt.startMeditation().ok, false);

  rt.tick(4_000);
  let snap = rt.getSnapshot();
  assert.equal(snap.meditation.state, 'channeling');
  assert.equal(snap.meditation.elapsedMs, 4_000);
  assert.equal(snap.meditation.xpAccrued, 60);
  assert.equal(snap.force.current, 100 + 4 * 60);

  // Backward tick must not regress state.
  snap = rt.tick(2_000);
  assert.equal(snap.nowMs, 4_000);
  assert.equal(snap.meditation.elapsedMs, 4_000);

  rt.tick(12_000);
  snap = rt.getSnapshot();
  assert.equal(snap.meditation.state, 'completed');
  assert.equal(snap.meditation.completedCount, 1);
  assert.equal(snap.meditation.xpAccrued, 150);
  assert.equal(snap.force.posture, 'standing');
  // 10s meditating (600) + 2s standing (40) = 640 restored
  assert.equal(snap.force.current, 740);

  // Interrupt via stopMeditation and via posture change
  assert.equal(rt.startMeditation({ durationMs: 10_000, xpTickRatePerSec: 10 }).ok, true);
  rt.tick(15_000);
  const stopped = rt.stopMeditation('combat_aggro');
  assert.equal(stopped.ok, true);
  assert.equal(stopped.state, 'interrupted');
  assert.equal(stopped.stopReason, 'combat_aggro');

  assert.equal(rt.startMeditation({ durationMs: 10_000, xpTickRatePerSec: 10 }).ok, true);
  const postureBreak = rt.setForcePool({ posture: 'standing' });
  assert.equal(postureBreak.ok, true);
  assert.equal(postureBreak.meditationInterrupted, true);
  assert.equal(rt.getSnapshot().meditation.state, 'interrupted');
  assert.equal(rt.getSnapshot().meditation.interruptedCount, 2);
});

test('prototype-key, non-finite guards, bounded caps, deep-freeze, and subscribe isolation', () => {
  const rt = createJediHolocronXpRuntime({
    maxHints: 3,
    maxHistory: 5,
    maxSubscribers: 2,
    jediMaxCharges: 10,
    jediCharges: 10,
    jediCooldownMs: 1_000,
    sithMaxCharges: 10,
    sithCharges: 10,
    sithCooldownMs: 1_000,
  });

  // Prototype-key guards
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.activateHolocron(bad).ok, false);
    assert.equal(rt.consumeHint(bad).ok, false);
    assert.equal(rt.setDiscipline(bad).ok, false);
    assert.equal(rt.spendXp(bad).ok, false);
    assert.equal(rt.recordXpGain(100, bad).ok, false);
  }
  const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"current":100}');
  assert.equal(rt.setForcePool(protoPayload).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite guards
  for (const badNum of [NaN, Infinity, -Infinity, -10, '100']) {
    assert.equal(rt.recordXpGain(badNum).ok, false);
  }
  assert.equal(rt.setForcePool(NaN, 1000).ok, false);
  assert.equal(rt.setForcePool(100, Infinity).ok, false);
  assert.equal(rt.setForcePool({ woundRatio: NaN }).ok, false);
  assert.equal(rt.setForcePool({ visibility: Infinity }).ok, false);
  assert.equal(rt.startMeditation({ durationMs: NaN }).ok, false);
  assert.equal(rt.startMeditation({ xpTickRatePerSec: -1 }).ok, false);
  assert.equal(rt.spendXp('lightsaber', NaN).ok, false);
  assert.equal(rt.tick(NaN).nowMs, 0);

  // Bounded hints & history caps
  for (let i = 0; i < 6; i += 1) {
    assert.equal(rt.activateHolocron('jedi', { nowMs: i * 1_500 }).ok, true);
  }
  const snap = rt.getSnapshot();
  assert.ok(snap.hints.queueLength <= 3);
  assert.ok(snap.history.length <= 5);

  // Deep freeze check
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.holocrons.jedi), true);
  assert.equal(Object.isFrozen(snap.hints.queue), true);
  assert.equal(Object.isFrozen(snap.xp.trees), true);
  assert.equal(Object.isFrozen(snap.xp.trees[0].rankCosts), true);
  assert.throws(() => { snap.xp.available = 999999; }, TypeError);
  assert.throws(() => { snap.xp.trees[0].rank = 99; }, TypeError);

  // Subscribe isolation & cap
  let calls = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubOk = rt.subscribe(() => { calls += 1; });
  const unsubExtra = rt.subscribe(() => { calls += 100; });
  assert.equal(rt.recordXpGain(500, 'test').ok, true);
  assert.equal(calls, 1);
  assert.equal(unsubExtra(), false);
  assert.equal(unsubBad(), true);
  assert.equal(unsubOk(), true);
  assert.equal(unsubOk(), false);

  rt.reset();
  assert.equal(rt.getSnapshot().xp.available, 0);
  assert.equal(rt.getSnapshot().hints.queueLength, 0);
});

test('mock DOM panel mounts with 3 tabs, handles interactions, escapes XSS, and destroys idempotently', () => {
  const { doc, container } = makeMockDocument();
  const rt = createJediHolocronXpRuntime({ initialNowMs: 0, jediCharges: 3, forcePower: 400 });
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.activateHolocron('jedi', { message: xssPayload });

  const mounted = mountJediHolocronXpPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(mounted), true);
  assert.equal(mounted.el.dataset.parityFeature, 'jedi-holocron-xp');

  const tabs = mounted.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Holocron Hints', 'Force & Meditation', 'XP Planner'],
  );

  // XSS strictly rendered via textContent
  assert.ok(mounted.el.allText().includes(xssPayload));
  const unsafeNodes = mounted.el.findAll((n) => n._unsafeHtmlUsed);
  assert.equal(unsafeNodes.length, 0);

  // Tab 1: consume hint
  const consumeBtns = mounted.el.findAll((n) => n.dataset?.action === 'consume-hint');
  assert.equal(consumeBtns.length, 1);
  consumeBtns[0].click();
  assert.equal(rt.getSnapshot().hints.consumedCount, 1);

  // Tab 2: Force & Meditation
  tabs[1].click();
  const startMedBtns = mounted.el.findAll((n) => n.dataset?.action === 'start-meditation');
  assert.equal(startMedBtns.length, 1);
  startMedBtns[0].click();
  assert.equal(rt.getSnapshot().meditation.state, 'channeling');

  const stopMedBtns = mounted.el.findAll((n) => n.dataset?.action === 'stop-meditation');
  assert.equal(stopMedBtns.length, 1);
  stopMedBtns[0].click();
  assert.equal(rt.getSnapshot().meditation.state, 'interrupted');

  // Tab 3: XP Planner (re-query after each click since update() re-renders body cleanly)
  tabs[2].click();
  for (let i = 0; i < 3; i += 1) {
    const gainBtns = mounted.el.findAll((n) => n.dataset?.action === 'record-xp');
    assert.equal(gainBtns.length, 1);
    gainBtns[0].click();
  }
  assert.ok(rt.getSnapshot().xp.available >= 30_000);

  const spendBtn = mounted.el.findAll((n) => n.dataset?.spendDiscipline === 'lightsaber')[0];
  assert.equal(spendBtn.disabled, false);
  spendBtn.click();
  assert.equal(rt.getSnapshot().xp.trees[0].rank, 1);

  // Idempotent destroy cleans listeners and detaches DOM
  mounted.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(mounted.el.countListeners(), 0);
  mounted.update();
  mounted.destroy();
  assert.equal(container.children.length, 0);
});

test('static purity and SWG Source branding invariants hold across all 3 created files', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-jedi-holocron-xp.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-jedi-holocron-xp.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-jedi-holocron-xp.test.js'), 'utf8');

  // Zero node:* imports, binary global name, Math.random, Date.now in runtime module
  assert.equal(/['"]node:/.test(libSrc), false);
  const forbiddenBinGlobal = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  assert.equal(forbiddenBinGlobal.test(libSrc), false);
  assert.equal(forbiddenBinGlobal.test(uiSrc), false);
  assert.equal(/\bMath\.random\b/.test(libSrc), false);
  assert.equal(/\bDate\.now\b/.test(libSrc), false);
  assert.equal(/\bMath\.random\b/.test(uiSrc), false);
  assert.equal(/\bDate\.now\b/.test(uiSrc), false);

  // Zero unsafe DOM sinks in UI module
  assert.equal(/\.(?:innerHTML|outerHTML)\s*=/.test(uiSrc), false);
  assert.equal(/insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/.test(uiSrc), false);

  // SWG Source branding rule (patterns assembled dynamically)
  const bannedBrandRe = new RegExp(`(?:${'leg' + 'ends'}|${'led' + 'gend'})`, 'i');
  assert.equal(bannedBrandRe.test(libSrc), false);
  assert.equal(bannedBrandRe.test(uiSrc), false);
  assert.equal(bannedBrandRe.test(testSrc), false);

  // Sanity check that HOLOCRON_SPECS and JEDI_XP_TREES remain deeply frozen
  assert.equal(Object.isFrozen(HOLOCRON_SPECS), true);
  assert.equal(Object.isFrozen(HOLOCRON_SPECS.jedi.hintIds), true);
  assert.equal(Object.isFrozen(JEDI_XP_TREES), true);
  assert.equal(Object.isFrozen(JEDI_XP_TREES.lightsaber.rankCosts), true);
});

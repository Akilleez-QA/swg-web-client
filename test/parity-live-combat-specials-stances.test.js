import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CM_COMBAT_ACTION_CODE,
  COMBAT_STANCES,
  DEFAULT_GCD_MS,
  DEFAULT_SPECIAL_CATALOG,
  MAX_COMBAT_QUEUE_SIZE,
  POSTURE_MODIFIERS,
  createCombatSpecialsStancesRuntime,
  getPostureModifiers,
  parseCombatActionWire,
  resolveCombatStance,
  resolvePostureInput,
} from '../lib/parity/live-combat-specials-stances.js';
import {
  CREATURE_STATES,
  POSTURES,
} from '../lib/parity/combat-state-rules.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeCombatAction,
} from '../lib/parity/controller-wave4.js';
import { getParityControllerOwner } from '../lib/parity/index.js';
import { mountCombatSpecialsStancesPanel } from '../public/parity-combat-specials-stances.js';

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
    this.type = '';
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

// ---------------------------------------------------------------------------
// 1. Posture transitions & classic SWG Source posture modifiers
// ---------------------------------------------------------------------------
test('posture transitions enforce combat-state-rules and expose posture modifiers', () => {
  const clock = createClock(1000);
  const rt = createCombatSpecialsStancesRuntime({ clock: clock.read, initialNowMs: 1000 });

  assert.equal(CM_COMBAT_ACTION_CODE, CONTROLLER_WAVE4_CODES.CM_combatAction);
  assert.equal(rt.getSnapshot().controller.owner, getParityControllerOwner(CM_COMBAT_ACTION_CODE));
  assert.equal(rt.getSnapshot().posture.key, 'standing');
  assert.deepEqual(rt.getSnapshot().posture.modifiers, POSTURE_MODIFIERS.standing);

  const kneel = rt.setPosture('kneeling');
  assert.equal(kneel.ok, true);
  assert.equal(kneel.posture, POSTURES.Crouched);
  assert.equal(kneel.modifiers.accuracyBonus, 10);
  assert.equal(kneel.modifiers.rangedDefenseMod, 15);
  assert.equal(kneel.modifiers.speedMultiplier, 0.5);

  const prone = rt.setPosture('prone');
  assert.equal(prone.ok, true);
  assert.equal(prone.posture, POSTURES.Prone);
  assert.equal(prone.modifiers.accuracyBonus, 20);
  assert.equal(prone.modifiers.meleeDefenseMod, -25);
  assert.equal(prone.modifiers.rangedDefenseMod, 30);

  // Server-only posture blocked without override
  const badKd = rt.setPosture(POSTURES.KnockedDown);
  assert.equal(badKd.ok, false);
  assert.equal(badKd.reason, 'server_only_posture');
  assert.equal(rt.getSnapshot().posture.id, POSTURES.Prone);

  // Server override can force KnockedDown, then voluntary stand-up is blocked
  const forcedKd = rt.setPosture(POSTURES.KnockedDown, { serverOverride: true });
  assert.equal(forcedKd.ok, true);
  assert.equal(rt.getSnapshot().posture.id, POSTURES.KnockedDown);
  const blockedStand = rt.setPosture('standing');
  assert.equal(blockedStand.ok, false);
  assert.equal(blockedStand.reason, 'knocked_down');

  // Helper checks
  assert.equal(resolvePostureInput('crouched').posture, POSTURES.Crouched);
  assert.equal(getPostureModifiers(POSTURES.Prone).accuracyBonus, 20);
});

// ---------------------------------------------------------------------------
// 2. Combat stances & combined modifiers + state bitmask sync
// ---------------------------------------------------------------------------
test('combat stances adjust modifiers, HAM cost multiplier, and state bitmask', () => {
  const rt = createCombatSpecialsStancesRuntime({ initialNowMs: 0 });
  assert.equal(rt.getSnapshot().stance.id, 'balanced');
  assert.ok(rt.getSnapshot().states.names.includes('combatAttitudeNormal'));

  const agg = rt.setCombatStance('aggressive');
  assert.equal(agg.ok, true);
  assert.equal(agg.stance, 'aggressive');
  assert.equal(rt.getSnapshot().combinedModifiers.damageMultiplier, COMBAT_STANCES.aggressive.damageMultiplier);
  assert.equal(rt.getSnapshot().combinedModifiers.actionCostMultiplier, 1.15);
  assert.ok(rt.getSnapshot().states.names.includes('combatAttitudeAggressive'));
  assert.equal(rt.getSnapshot().states.names.includes('combatAttitudeNormal'), false);

  // Combine kneeling + defensive
  rt.setPosture('kneeling');
  const def = rt.setCombatStance('defensive');
  assert.equal(def.ok, true);
  const combined = rt.getSnapshot().combinedModifiers;
  assert.equal(combined.damageMultiplier, 0.85);
  assert.equal(combined.accuracyBonus, 10 + -5);
  assert.equal(combined.defenseBonus, 10 + 20);
  assert.equal(combined.rangedDefenseMod, 15 + 20);
  assert.equal(combined.speedMultiplier, 0.475);
  assert.ok(rt.getSnapshot().states.names.includes('combatAttitudeEvasive'));

  // Effective HAM cost reflects stance multiplier
  const enq = rt.enqueueSpecial('headshot1');
  assert.equal(enq.ok, true);
  assert.equal(enq.entry.effectiveHamCost.mind, Math.round(120 * 0.9));
  assert.equal(enq.entry.effectiveHamCost.action, Math.round(60 * 0.9));

  assert.equal(resolveCombatStance('unknown').valid, false);
});

// ---------------------------------------------------------------------------
// 3. Queue FIFO ordering, cap (16), cancel, GCD & per-ability cooldowns
// ---------------------------------------------------------------------------
test('FIFO queue enforces cap of 16, supports cancel, GCD, and per-ability cooldowns', () => {
  const clock = createClock(1000);
  const rt = createCombatSpecialsStancesRuntime({
    clock: clock.read,
    initialNowMs: 1000,
    initialHam: { health: 5000, maxHealth: 5000, action: 5000, maxAction: 5000, mind: 5000, maxMind: 5000 },
  });

  const ids = [];
  for (let i = 0; i < MAX_COMBAT_QUEUE_SIZE; i += 1) {
    const specialId = DEFAULT_SPECIAL_CATALOG[i % DEFAULT_SPECIAL_CATALOG.length].id;
    const res = rt.enqueueSpecial(specialId);
    assert.equal(res.ok, true);
    assert.equal(res.position, i);
    ids.push(res.queueId);
  }
  assert.equal(rt.getSnapshot().queueSize, MAX_COMBAT_QUEUE_SIZE);

  // 17th entry rejected
  const overflow = rt.enqueueSpecial('warningShot');
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'queue_full');

  // Cancel second entry (index 1)
  const cancelRes = rt.cancelQueued(ids[1]);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.cancelled, true);
  assert.equal(rt.getSnapshot().queueSize, MAX_COMBAT_QUEUE_SIZE - 1);
  assert.equal(rt.getSnapshot().queue[0].queueId, ids[0]);
  assert.equal(rt.getSnapshot().queue[1].queueId, ids[2]);

  // Execute first entry (headshot1: CD 4000ms, GCD 1000ms)
  const exec1 = rt.executeNext(1000);
  assert.equal(exec1.ok, true);
  assert.equal(exec1.executed, true);
  assert.equal(exec1.result.queueId, ids[0]);
  assert.equal(exec1.result.id, 'headshot1');
  assert.equal(exec1.result.controllerCode, CM_COMBAT_ACTION_CODE);

  // Immediately blocked by GCD
  const blockedGcd = rt.executeNext(1500);
  assert.equal(blockedGcd.ok, false);
  assert.equal(blockedGcd.reason, 'gcd_active');
  assert.equal(blockedGcd.remainingMs, 500);

  // After GCD expires, next queued (bodyshot2) executes
  clock.set(1000 + DEFAULT_GCD_MS);
  const exec2 = rt.executeNext(2000);
  assert.equal(exec2.ok, true);
  assert.equal(exec2.result.queueId, ids[2]);
  assert.equal(exec2.result.id, 'bodyshot2');

  // Re-test per-ability cooldown using fresh runtime
  const rt2 = createCombatSpecialsStancesRuntime({
    initialNowMs: 0,
    initialHam: { health: 2000, maxHealth: 2000, action: 2000, maxAction: 2000, mind: 2000, maxMind: 2000 },
  });
  rt2.enqueueSpecial('headshot1');
  rt2.enqueueSpecial('headshot1');
  assert.equal(rt2.executeNext(0).ok, true);
  const cdBlocked = rt2.executeNext(1500);
  assert.equal(cdBlocked.ok, false);
  assert.equal(cdBlocked.reason, 'on_cooldown');
  assert.equal(cdBlocked.remainingMs, 2500);

  const tickRes = rt2.tick(4000);
  assert.equal(tickRes.ok, true);
  assert.ok(tickRes.prunedCooldowns >= 1);
  assert.equal(rt2.executeNext(4000).ok, true);
});

// ---------------------------------------------------------------------------
// 4. HAM cost gating & optional regen on tick
// ---------------------------------------------------------------------------
test('HAM pool checks block unaffordable specials and tick applies bounded regen', () => {
  const rt = createCombatSpecialsStancesRuntime({
    initialNowMs: 0,
    initialHam: {
      health: 500, maxHealth: 500, healthWounds: 0,
      action: 200, maxAction: 200, actionWounds: 0,
      mind: 150, maxMind: 200, mindWounds: 50,
    },
    hamRegenPerSec: { health: 0, action: 20, mind: 50 },
  });

  rt.enqueueSpecial('headshot1'); // mind 120, action 60
  rt.enqueueSpecial('headshot1');
  assert.equal(rt.executeNext(0).ok, true); // action 140, mind 30 left
  assert.equal(rt.getSnapshot().ham.mind.current, 30);
  // Calling tick applies bounded regen (mind capped at effectiveMax = 200 - 50 = 150)
  const tick5 = rt.tick(5000);
  assert.equal(tick5.ok, true);
  assert.equal(tick5.snapshot.ham.mind.current, 150);
  assert.equal(tick5.snapshot.ham.action.current, 200);
  const afterRegen = rt.executeNext(5000);
  assert.equal(afterRegen.ok, true);

  rt.enqueueSpecial('headshot1');
  rt.tick(10000);
  assert.equal(rt.executeNext(10000).ok, true);

  const noRegen = createCombatSpecialsStancesRuntime({
    initialNowMs: 0,
    initialHam: { health: 500, maxHealth: 500, action: 200, maxAction: 200, mind: 130, maxMind: 500 },
  });
  noRegen.enqueueSpecial('headshot1');
  noRegen.enqueueSpecial('headshot1');
  assert.equal(noRegen.executeNext(0).ok, true);
  assert.equal(noRegen.getSnapshot().ham.mind.current, 10);
  const insufficient = noRegen.executeNext(5000);
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.reason, 'insufficient_ham');
  assert.equal(insufficient.missing.mind, 110);
  assert.equal(noRegen.getSnapshot().stats.blockedHam, 1);
});

// ---------------------------------------------------------------------------
// 5. CC state gating (stunned, dizzy, knockedDown)
// ---------------------------------------------------------------------------
test('CC states stunned, dizzy, and knockedDown gate special execution', () => {
  const stunnedMask = 1n << BigInt(CREATURE_STATES.Stunned);
  const rtStun = createCombatSpecialsStancesRuntime({ initialStates: stunnedMask });
  rtStun.enqueueSpecial('warningShot');
  const stunExec = rtStun.executeNext(0);
  assert.equal(stunExec.ok, false);
  assert.equal(stunExec.reason, 'cc_blocked');
  assert.deepEqual(stunExec.ccStates, ['stunned']);
  assert.equal(rtStun.setPosture('prone').reason, 'stunned');

  const dizzyMask = 1n << BigInt(CREATURE_STATES.Dizzy);
  const rtDizzy = createCombatSpecialsStancesRuntime({ initialStates: dizzyMask });
  rtDizzy.enqueueSpecial('warningShot');
  const dizzyExec = rtDizzy.executeNext(0);
  assert.equal(dizzyExec.ok, false);
  assert.equal(dizzyExec.reason, 'cc_blocked');
  assert.deepEqual(dizzyExec.ccStates, ['dizzy']);

  const rtKd = createCombatSpecialsStancesRuntime({ initialPosture: POSTURES.KnockedDown });
  rtKd.enqueueSpecial('warningShot');
  const kdExec = rtKd.executeNext(0);
  assert.equal(kdExec.ok, false);
  assert.equal(kdExec.reason, 'cc_blocked');
  assert.deepEqual(kdExec.ccStates, ['knockedDown']);
});

// ---------------------------------------------------------------------------
// 6. Prototype-key, non-finite guards, immutability & wire codec helper
// ---------------------------------------------------------------------------
test('prototype-key and non-finite guards reject invalid inputs and snapshots are deep-frozen', () => {
  const rt = createCombatSpecialsStancesRuntime({ initialNowMs: 100 });

  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.setPosture(key).ok, false);
    assert.equal(rt.setCombatStance(key).ok, false);
    assert.equal(rt.enqueueSpecial(key).ok, false);
    assert.equal(rt.enqueueSpecial({ id: key }).ok, false);
    assert.equal(rt.cancelQueued(key).ok, false);
  }

  // Non-finite numbers rejected
  assert.equal(rt.enqueueSpecial({ id: 'bad1', hamCost: { health: NaN, action: 0, mind: 0 } }).reason, 'non_finite_cost');
  assert.equal(rt.enqueueSpecial({ id: 'bad2', hamCost: { health: Infinity, action: 0, mind: 0 } }).reason, 'non_finite_cost');
  assert.equal(rt.enqueueSpecial({ id: 'bad3', hamCost: { health: -5, action: 0, mind: 0 } }).reason, 'non_finite_cost');
  assert.equal(rt.enqueueSpecial({ id: 'bad4', cooldownMs: Number.POSITIVE_INFINITY }).reason, 'non_finite_cooldown');
  assert.equal(rt.enqueueSpecial({ id: 'bad5', gcdMs: NaN }).reason, 'non_finite_gcd');
  assert.equal(rt.enqueueSpecial({ id: 'bad6', damageMultiplier: Infinity }).reason, 'non_finite_modifier');
  assert.equal(rt.enqueueSpecial({ id: 'bad7', accuracyBonus: NaN }).reason, 'non_finite_modifier');

  assert.equal(rt.executeNext(NaN).reason, 'invalid_time');
  assert.equal(rt.executeNext(Infinity).reason, 'invalid_time');
  assert.equal(rt.tick(NaN).reason, 'invalid_time');

  // Deep-frozen snapshot immutability
  rt.enqueueSpecial('warningShot');
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.posture), true);
  assert.equal(Object.isFrozen(snap.posture.modifiers), true);
  assert.equal(Object.isFrozen(snap.stance), true);
  assert.equal(Object.isFrozen(snap.combinedModifiers), true);
  assert.equal(Object.isFrozen(snap.ham.health), true);
  assert.equal(Object.isFrozen(snap.queue), true);
  assert.equal(Object.isFrozen(snap.queue[0]), true);
  assert.equal(Object.isFrozen(snap.queue[0].effectiveHamCost), true);
  assert.equal(Object.isFrozen(snap.catalog), true);
  assert.throws(() => { snap.queueSize = 999; }, TypeError);

  // Wire codec reuse through parseCombatActionWire (wave4 + index)
  const wireBytes = encodeCombatAction({
    actionId: 42,
    attacker: {
      id: 1001n,
      weapon: 2002n,
      endPosture: POSTURES.Crouched,
      trailBits: 0,
      clientEffectId: 1,
      actionNameCrc: 0x1234,
      useLocation: false,
      targetLocation: null,
      targetCell: null,
    },
    defenders: [{
      id: 3003n,
      endPosture: POSTURES.Prone,
      defense: 1,
      clientEffectId: 2,
      hitLocation: 3,
      damageAmount: 250,
    }],
  });
  const parsed = parseCombatActionWire(new Uint8Array(wireBytes));
  assert.ok(parsed);
  assert.equal(parsed.code, CM_COMBAT_ACTION_CODE);
  assert.equal(parsed.actionId, 42);
  assert.equal(parsed.defenders[0].damageAmount, 250);
  assert.equal(parseCombatActionWire('not-bytes'), null);

  // Reset restores baseline
  const resetSnap = rt.reset();
  assert.equal(resetSnap.queueSize, 0);
  assert.equal(resetSnap.posture.key, 'standing');
  assert.equal(resetSnap.stance.id, 'balanced');
});

// ---------------------------------------------------------------------------
// 7. Pure-DOM panel mount, tab switching, controls, XSS safety, destroy()
// ---------------------------------------------------------------------------
test('panel mounts with tabs, Queue/Cancel/Execute controls, XSS-safe textContent, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const clock = createClock(0);
  const rt = createCombatSpecialsStancesRuntime({
    clock: clock.read,
    initialNowMs: 0,
    catalog: [
      {
        id: 'xss_special',
        label: '<img src=x onerror=alert(1)> Blast',
        category: 'ranged',
        hitLocation: 'chest',
        effect: 'stun',
        hamCost: { health: 0, action: 50, mind: 50 },
        cooldownMs: 3000,
        gcdMs: 1000,
        damageMultiplier: 1.5,
        accuracyBonus: 5,
      },
    ],
  });

  const panel = mountCombatSpecialsStancesPanel(container, rt, {
    document: doc,
    now: clock.read,
  });

  assert.equal(panel.el.dataset.parityFeature, 'combat-specials-stances');
  assert.equal(container.children.length, 1);

  // Posture & stance controls on initial tab (re-query after render-triggering clicks)
  const proneBtn = panel.el.queryOne((n) => n.dataset.action === 'set-posture' && n.dataset.posture === 'prone');
  assert.ok(proneBtn);
  proneBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().posture.key, 'prone');

  const aggBtn = panel.el.queryOne((n) => n.dataset.action === 'set-stance' && n.dataset.stance === 'aggressive');
  assert.ok(aggBtn);
  aggBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().stance.id, 'aggressive');

  // Switch to Specials Catalog tab and queue XSS-labeled special
  const catalogTabBtn = panel.el.queryOne((n) => n.dataset.tab === 'specials-catalog');
  catalogTabBtn.dispatchEvent('click');
  const catalogItem = panel.el.queryOne((n) => n.dataset.actionId === 'xss_special');
  assert.ok(catalogItem);
  assert.ok(catalogItem.textContent.includes('<img src=x onerror=alert(1)> Blast'));
  // Ensure no <img> element was injected into the DOM
  assert.equal(panel.el.queryOne((n) => n.tagName === 'IMG'), null);

  const queueBtn = panel.el.queryOne((n) => n.dataset.action === 'queue-special');
  queueBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().queueSize, 1);

  // Switch to Action Queue tab, verify item, execute, and verify cancel path
  const queueTabBtn = panel.el.queryOne((n) => n.dataset.tab === 'action-queue');
  queueTabBtn.dispatchEvent('click');
  assert.equal(panel.el.queryOne((n) => n.dataset.role === 'queue-depth').textContent, 'Queue: 1 / 16');

  const execBtn = panel.el.queryOne((n) => n.dataset.action === 'execute-next');
  execBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().queueSize, 0);
  assert.equal(rt.getSnapshot().stats.executed, 1);

  // Queue another and cancel via UI button
  rt.enqueueSpecial('xss_special');
  const cancelBtn = panel.el.queryOne((n) => n.dataset.action === 'cancel-queued');
  assert.ok(cancelBtn);
  cancelBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().queueSize, 0);
  assert.equal(rt.getSnapshot().stats.cancelled, 1);

  // Idempotent destroy stops updates and detaches root
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  rt.enqueueSpecial('xss_special');
  assert.equal(panel.el.queryOne((n) => n.dataset.role === 'queue-depth').textContent, 'Queue: 0 / 16');
});

// ---------------------------------------------------------------------------
// 8. Static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer
// ---------------------------------------------------------------------------
test('static checks enforce zero unsafe DOM sinks, zero node:* imports, zero Buffer, zero host paths, and clean branding', () => {
  const libSrc = readFileSync(new URL('../lib/parity/live-combat-specials-stances.js', import.meta.url), 'utf8');
  const pubSrc = readFileSync(new URL('../public/parity-combat-specials-stances.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./parity-live-combat-specials-stances.test.js', import.meta.url), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public module contains unsafe DOM sink');

  const nodeImportRe = /['"]node:[^'"]+['"]/;
  assert.equal(nodeImportRe.test(libSrc), false, 'lib module must not import node:*');
  assert.equal(nodeImportRe.test(pubSrc), false, 'public module must not import node:*');

  const bufferRe = /\bBuffer\b/;
  assert.equal(bufferRe.test(libSrc), false, 'lib module must not reference Buffer');
  assert.equal(bufferRe.test(pubSrc), false, 'public module must not reference Buffer');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test module contains host path');

  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}`, 'i');
  assert.equal(forbiddenBrandRe.test(libSrc), false, 'lib module contains forbidden brand term');
  assert.equal(forbiddenBrandRe.test(pubSrc), false, 'public module contains forbidden brand term');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test module contains forbidden brand term');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CREATURE_STATES, HAM_POOL_INDICES } from '../lib/parity/combat-state-rules.js';
import {
  DOT_KINDS,
  DOT_LIMITS,
  DOT_POOL_INDEX_BY_NAME,
  DOT_POOLS,
  DOT_STATE_BY_KIND,
  createCombatDotTrackerRuntime,
} from '../lib/parity/live-combat-dot-tracker.js';
import { mountCombatDotTrackerPanel } from '../public/parity-combat-dot-tracker.js';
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

test('exports expected constants, canonical wiring, and frozen runtime API', () => {
  assert.deepEqual(DOT_KINDS, ['bleed', 'poison', 'disease', 'fire']);
  assert.deepEqual(DOT_POOLS, ['health', 'action', 'mind']);
  assert.equal(DOT_POOL_INDEX_BY_NAME.health, HAM_POOL_INDICES[0]);
  assert.equal(DOT_POOL_INDEX_BY_NAME.action, HAM_POOL_INDICES[1]);
  assert.equal(DOT_POOL_INDEX_BY_NAME.mind, HAM_POOL_INDICES[2]);
  assert.equal(DOT_STATE_BY_KIND.bleed, CREATURE_STATES.Bleeding);
  assert.equal(DOT_STATE_BY_KIND.poison, CREATURE_STATES.Poisoned);
  assert.equal(DOT_STATE_BY_KIND.disease, CREATURE_STATES.Diseased);
  assert.equal(DOT_STATE_BY_KIND.fire, CREATURE_STATES.OnFire);

  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  assert.equal(Object.isFrozen(rt), true);
  for (const fn of [
    'applyDot',
    'cureDot',
    'clearTargetDots',
    'setResistance',
    'forecastDamage',
    'tick',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[fn], 'function');
  }

  const snap = rt.getSnapshot();
  assert.equal(snap.parity.creoSupported, true);
  assert.ok(snap.parity.coverage.wireMessages > 0);
});

test('DoT stacking, per-pool targeting, same-id refresh, and bounded caps', () => {
  const rt = createCombatDotTrackerRuntime({
    initialNowMs: 1000,
    maxDots: 4,
    maxDotsPerTarget: 3,
    maxTargets: 2,
  });

  const a = rt.applyDot({
    id: 'b-1',
    targetId: 'mob-1',
    kind: 'bleed',
    pool: 'health',
    strength: 100,
    durationMs: 15_000,
    tickIntervalMs: 3_000,
  });
  const b = rt.applyDot({
    targetId: 'mob-1',
    kind: 'poison',
    poolIndex: HAM_POOL_INDICES[1],
    strength: 80,
    durationMs: 12_000,
    tickIntervalMs: 3_000,
  });
  const c = rt.applyDot({
    targetId: 'mob-1',
    kind: 'disease',
    pool: 'mind',
    strength: 50,
    durationMs: 18_000,
    tickIntervalMs: 3_000,
  });

  assert.equal(a.ok, true);
  assert.equal(a.refreshed, false);
  assert.equal(b.ok, true);
  assert.equal(b.pool, 'action');
  assert.equal(c.ok, true);

  // Per-target cap reached (3)
  const overTarget = rt.applyDot({ targetId: 'mob-1', kind: 'fire', strength: 40 });
  assert.equal(overTarget.ok, false);
  assert.equal(overTarget.code, 'target_dot_cap_reached');

  // Refreshing same id updates in place without increasing count
  const refreshed = rt.applyDot({
    id: 'b-1',
    targetId: 'mob-1',
    kind: 'bleed',
    pool: 'health',
    strength: 120,
    durationMs: 15_000,
    nowMs: 2000,
  });
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.refreshed, true);
  assert.equal(refreshed.snapshot.activeCount, 3);
  assert.equal(refreshed.snapshot.byPool.health.damagePerTick, 120);
  assert.equal(refreshed.snapshot.byPool.action.damagePerTick, 80);
  assert.equal(refreshed.snapshot.byPool.mind.damagePerTick, 50);

  // Same id on another target fails
  const dup = rt.applyDot({ id: 'b-1', targetId: 'mob-2', kind: 'bleed', strength: 10 });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'duplicate_id');

  // 4th dot on mob-2 succeeds, hits global cap (4)
  const d = rt.applyDot({ targetId: 'mob-2', kind: 'fire', strength: 90 });
  assert.equal(d.ok, true);
  const overGlobal = rt.applyDot({ targetId: 'mob-2', kind: 'poison', strength: 10 });
  assert.equal(overGlobal.ok, false);
  assert.equal(overGlobal.code, 'dot_cap_reached');
});

test('resistance scaling dynamically mitigates active DoTs, ticks, and forecasts', () => {
  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  rt.applyDot({ targetId: 't1', kind: 'poison', pool: 'health', strength: 200, tickIntervalMs: 3000, durationMs: 9000 });

  const r1 = rt.setResistance('poison', 25);
  assert.equal(r1.ok, true);
  assert.equal(r1.resistancePct, 25);
  assert.equal(r1.clamped, false);
  assert.equal(r1.snapshot.byKind.poison.effectiveDamagePerTick, 150);

  const fc1 = rt.forecastDamage('t1', 9000);
  assert.equal(fc1.ok, true);
  assert.equal(fc1.totalTicks, 3);
  assert.equal(fc1.totalRawDamage, 600);
  assert.equal(fc1.totalDamage, 450);
  assert.equal(fc1.totalResistedDamage, 150);

  // Clamping over 100 and under 0
  const rHigh = rt.setResistance('poison', 150);
  assert.equal(rHigh.resistancePct, 100);
  assert.equal(rHigh.clamped, true);
  assert.equal(rt.forecastDamage('t1', 9000).totalDamage, 0);

  const rLow = rt.setResistance('poison', -20);
  assert.equal(rLow.resistancePct, 0);
  assert.equal(rLow.clamped, true);
  assert.equal(rt.forecastDamage('t1', 9000).totalDamage, 600);

  // Set back to 50% and tick once
  rt.setResistance('poison', 50);
  const t = rt.tick(3000);
  assert.equal(t.ticksFired, 1);
  assert.equal(t.damageDealt, 100);
});

test('potency-based curing clears oldest stacks and weakens partial remainder', () => {
  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  rt.applyDot({ id: 'p1', targetId: 't1', kind: 'poison', strength: 100, nowMs: 100 });
  rt.applyDot({ id: 'p2', targetId: 't1', kind: 'poison', strength: 150, nowMs: 200 });
  rt.applyDot({ id: 'b1', targetId: 't1', kind: 'bleed', strength: 90, nowMs: 300 });

  // Potency 140 clears p1 (100) and weakens p2 from 150 to 110; bleed untouched
  const c1 = rt.cureDot('poison', 140);
  assert.equal(c1.ok, true);
  assert.equal(c1.curedCount, 1);
  assert.equal(c1.weakenedCount, 1);
  assert.equal(c1.powerRemoved, 140);
  assert.equal(c1.remainingPotency, 0);
  assert.equal(c1.snapshot.activeCount, 2);
  const p2 = c1.snapshot.dots.find((d) => d.id === 'p2');
  assert.equal(p2.strength, 110);

  // Cure all with excess potency clears remaining poison & bleed
  const cAll = rt.cureDot('all', 500);
  assert.equal(cAll.ok, true);
  assert.equal(cAll.curedCount, 2);
  assert.equal(cAll.remainingPotency, 300);
  assert.equal(cAll.snapshot.activeCount, 0);
});

test('forecastDamage matches tick() damage math and expiry boundary with injectable clock', () => {
  let now = 1000;
  const rt = createCombatDotTrackerRuntime({ clock: () => now });

  // 15s duration, 3s tick -> 5 ticks at 4s, 7s, 10s, 13s, 16s
  rt.applyDot({ id: 'f1', targetId: 'boss', kind: 'fire', pool: 'health', strength: 100, tickIntervalMs: 3000, durationMs: 15_000 });
  // 10s duration, 3s tick -> 3 ticks at 4s, 7s, 10s (expires at 11s)
  rt.applyDot({ id: 'd1', targetId: 'boss', kind: 'disease', pool: 'mind', strength: 40, tickIntervalMs: 3000, durationMs: 10_000 });
  // Separate target should not leak into boss forecast
  rt.applyDot({ id: 'other', targetId: 'add', kind: 'bleed', pool: 'health', strength: 999, tickIntervalMs: 3000, durationMs: 15_000 });

  rt.setResistance('fire', 20); // 80/tick

  const fc = rt.forecastDamage('boss', 15_000);
  assert.equal(fc.ok, true);
  assert.equal(fc.totalTicks, 8);
  assert.equal(fc.totalDamage, 520); // 5*80 + 3*40
  assert.equal(fc.byPool.health, 400);
  assert.equal(fc.byPool.mind, 120);
  assert.equal(fc.byPool.action, 0);

  // Pure read: did not mutate ticksApplied or damageDealt
  assert.equal(rt.getSnapshot().totals.damageDealt, 0);

  // Advance clock to 11s: d1 ticks 3 times and expires; f1 ticks 3 times (4s, 7s, 10s);
  // separate target 'add' bleed also ticks 3 times (total 9 ticks across both targets).
  now = 11_000;
  const t1 = rt.tick(now);
  assert.equal(t1.ticksFired, 9);
  assert.equal(t1.expiredCount, 1);
  assert.equal(t1.poolDamage.health, 240 + 2997);
  assert.equal(t1.poolDamage.mind, 120);
  const f1AfterT1 = t1.snapshot.dots.find((d) => d.id === 'f1');
  assert.equal(f1AfterT1.ticksApplied, 3);
  assert.equal(f1AfterT1.damageDealt, 240);

  // Remaining boss forecast over 5s: f1 ticks twice more (13s, 16s) -> 160
  const fcRem = rt.forecastDamage('boss', 5_000);
  assert.equal(fcRem.totalTicks, 2);
  assert.equal(fcRem.totalDamage, 160);

  // Clear add target dots before advancing to 16s so only boss f1 ticks remain
  const clr = rt.clearTargetDots('add');
  assert.equal(clr.removedCount, 1);

  // Advance to 16s: f1 fires last 2 ticks and expires
  now = 16_000;
  const t2 = rt.tick(now);
  assert.equal(t2.ticksFired, 2);
  assert.equal(t2.expiredCount, 1);
  assert.equal(t2.poolDamage.health, 160);
  assert.equal(t2.snapshot.activeCount, 0);
});

test('prototype-key, invalid-key, and non-finite guards reject unsafe input', () => {
  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  for (const badKey of ['__proto__', 'constructor', 'prototype', '', 'bad key!', '<script>']) {
    assert.equal(rt.applyDot({ targetId: badKey, kind: 'bleed', strength: 10 }).ok, false);
    assert.equal(rt.applyDot({ id: badKey, kind: 'bleed', strength: 10 }).ok, false);
    assert.equal(rt.applyDot({ sourceId: badKey, kind: 'bleed', strength: 10 }).ok, false);
    assert.equal(rt.clearTargetDots(badKey).ok, false);
    assert.equal(rt.forecastDamage(badKey, 3000).ok, false);
  }
  assert.equal(rt.applyDot({ kind: '__proto__', strength: 10 }).ok, false);
  assert.equal(rt.applyDot({ kind: 'bleed', pool: 'constructor', strength: 10 }).ok, false);
  assert.equal(rt.cureDot('__proto__', 50).ok, false);
  assert.equal(rt.setResistance('prototype', 10).ok, false);

  for (const badNum of [NaN, Infinity, -Infinity, 0, -5, '10']) {
    assert.equal(rt.applyDot({ kind: 'bleed', strength: badNum }).ok, false);
    assert.equal(rt.cureDot('bleed', badNum).ok, false);
  }
  for (const badTime of [NaN, Infinity, -Infinity, '1000']) {
    assert.equal(rt.tick(badTime).ok, false);
    assert.equal(rt.applyDot({ kind: 'bleed', strength: 10, nowMs: badTime }).ok, false);
    assert.equal(rt.forecastDamage('target-1', badTime).ok, false);
  }
  assert.equal(rt.setResistance('bleed', NaN).ok, false);
  assert.equal(rt.setResistance('bleed', Infinity).ok, false);
  assert.equal(rt.applyDot({ kind: 'bleed', strength: 10, durationMs: DOT_LIMITS.maxDurationMs + 1 }).ok, false);
});

test('deep-frozen immutable snapshots, subscribe/unsubscribe, and reset', () => {
  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  const events = [];
  const off = rt.subscribe((s) => events.push(s.revision));

  rt.applyDot({ targetId: 't1', kind: 'bleed', strength: 50 });
  rt.setResistance('bleed', 10);
  assert.equal(events.length, 2);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.throws(() => {
    snap.resistances.bleed = 99;
  }, TypeError);
  assert.throws(() => {
    snap.dots[0].strength = 9999;
  }, TypeError);
  assert.throws(() => {
    snap.byPool.health.damagePerTick = 9999;
  }, TypeError);

  off();
  off(); // idempotent unsubscribe
  rt.reset();
  assert.equal(events.length, 2);
  assert.equal(rt.getSnapshot().activeCount, 0);
  assert.equal(rt.getSnapshot().resistances.bleed, 0);
});

test('mock-DOM mount, tab switching, controls, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createCombatDotTrackerRuntime({ initialNowMs: 0 });
  const panel = mountCombatDotTrackerPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'combat-dot-tracker');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'combat-dot-tracker');
  assert.equal(panel.el.dataset.activeTab, 'active');

  // Apply a DoT containing an XSS payload in label via UI controls
  const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  findByData(panel.el, 'role', 'apply-kind').value = 'poison';
  findByData(panel.el, 'role', 'apply-pool').value = 'action';
  findByData(panel.el, 'role', 'apply-strength').value = '200';
  findByData(panel.el, 'role', 'apply-duration').value = '15000';
  findByData(panel.el, 'role', 'apply-label').value = xss;
  findByData(panel.el, 'action', 'apply-dot').dispatchEvent('click');

  assert.equal(rt.getSnapshot().activeCount, 1);
  assert.equal(findAll(panel.el, (n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(findByData(panel.el, 'role', 'dots-list').textContent.includes('<script>alert(1)</script>'));

  // Switch tabs
  for (const tabId of ['resistances', 'forecast', 'active']) {
    findByData(panel.el, 'tab', tabId).dispatchEvent('click');
    assert.equal(panel.el.dataset.activeTab, tabId);
    assert.equal(findByData(panel.el, 'panel', tabId).hidden, false);
  }

  // Set resistance & verify forecast updates
  findByData(panel.el, 'role', 'resist-input-poison').value = '50';
  findAll(
    panel.el,
    (n) => n.dataset?.action === 'set-resistance' && n.dataset?.kind === 'poison',
  )[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().resistances.poison, 50);
  assert.ok(findByData(panel.el, 'role', 'forecast-summary').textContent.includes('500'));

  // Cure partially
  findByData(panel.el, 'role', 'cure-kind').value = 'poison';
  findByData(panel.el, 'role', 'cure-potency').value = '80';
  findByData(panel.el, 'action', 'cure-dot').dispatchEvent('click');
  assert.equal(rt.getSnapshot().dots[0].strength, 120);

  // Tick +3s and Clear Target
  findByData(panel.el, 'action', 'tick').dispatchEvent('click');
  assert.equal(rt.getSnapshot().totals.ticksApplied, 1);
  findByData(panel.el, 'action', 'clear-target').dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeCount, 0);

  // Idempotent destroy unsubscribes and detaches
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.destroy();
  rt.applyDot({ kind: 'fire', strength: 50 });
  assert.equal(findByData(panel.el, 'role', 'dots-list').children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only usage, and brand guard', () => {
  const pubSrc = readFileSync(new URL('../public/parity-combat-dot-tracker.js', import.meta.url), 'utf8');
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public module contains unsafe sink: ${sink}`);
  }

  const libSrc = readFileSync(new URL('../lib/parity/live-combat-dot-tracker.js', import.meta.url), 'utf8');
  const findings = scanNodeOnlyUsage(libSrc);
  assert.deepEqual(findings, [], `lib module has Node-only usage: ${JSON.stringify(findings)}`);
  assert.equal(/\bfrom\s+['"]node:/.test(libSrc), false, 'lib module imports node:*');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib module references Buffer');

  const testSrc = readFileSync(new URL('./parity-live-combat-dot-tracker.test.js', import.meta.url), 'utf8');
  const disallowed = ['leg', 'ends'].join('');
  assert.equal(libSrc.toLowerCase().includes(disallowed), false, 'disallowed brand name in lib');
  assert.equal(pubSrc.toLowerCase().includes(disallowed), false, 'disallowed brand name in public');
  assert.equal(testSrc.toLowerCase().includes(disallowed), false, 'disallowed brand name in test');
});

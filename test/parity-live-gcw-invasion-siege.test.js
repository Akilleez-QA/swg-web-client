import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GCW_DEFENSE_KINDS,
  GCW_INVASION_CITIES,
  GCW_INVASION_LIMITS,
  GCW_INVASION_PHASES,
  GCW_PARITY_WIRED,
  PVP_FACTIONS,
  SAFE_KEY_RE,
  createGcwInvasionSiegeRuntime,
} from '../lib/parity/live-gcw-invasion-siege.js';
import { mountGcwInvasionSiegePanel } from '../public/parity-gcw-invasion-siege.js';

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
    disabled: false,
    hidden: false,
    textContent: '',
    dataset: {},
    style: {},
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
    totalListeners() {
      let total = 0;
      for (const list of listeners.values()) total += list.length;
      for (const child of this.childNodes) total += child.totalListeners();
      return total;
    },
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.childNodes) child.findAll(pred, out);
      return out;
    },
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    },
    collectText() {
      let out = this.textContent || '';
      for (const child of this.childNodes) out += ` ${child.collectText()}`;
      return out;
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

test('wires existing lib/parity exports and exposes frozen constants', () => {
  assert.equal(GCW_PARITY_WIRED.combatStateRules, true);
  assert.equal(GCW_PARITY_WIRED.uiMediators, true);
  assert.equal(GCW_PARITY_WIRED.parityIndex, true);
  assert.ok(GCW_PARITY_WIRED.wireMessageCount >= 200);
  assert.ok(GCW_PARITY_WIRED.objectTags >= 10);
  assert.equal(SAFE_KEY_RE.test('turret'), true);
  assert.equal(PVP_FACTIONS.Imperial, 3679112276);
  assert.equal(PVP_FACTIONS.Rebel, 370444368);
  assert.deepEqual(GCW_INVASION_PHASES, [
    'idle',
    'construction',
    'combat',
    'general',
    'cooling_down',
  ]);
  assert.equal(GCW_INVASION_CITIES.length, 3);
  assertDeepFrozen(GCW_DEFENSE_KINDS, 'GCW_DEFENSE_KINDS');
  assertDeepFrozen(GCW_INVASION_LIMITS, 'GCW_INVASION_LIMITS');
});

test('phase FSM transitions manually and via deterministic clock ticks', () => {
  let now = 1_000_000;
  const rt = createGcwInvasionSiegeRuntime({
    clock: () => now,
    nowMs: now,
    phaseDurationsMs: {
      construction: 10_000,
      combat: 20_000,
      general: 15_000,
      cooling_down: 5_000,
    },
  });

  // Cannot advance when idle.
  assert.equal(rt.advancePhase().ok, false);

  const start = rt.startInvasion('bestine', PVP_FACTIONS.Rebel);
  assert.equal(start.ok, true);
  assert.equal(start.phase, 'construction');
  assert.equal(start.attacker, 'rebel');
  assert.equal(start.defender, 'imperial');
  assertDeepFrozen(start.snapshot, 'start.snapshot');

  // Cannot start while active.
  assert.equal(rt.startInvasion('bestine', 'imperial').code, 'invasion_active');

  // Mid-phase snapshot does not mutate clock or phase.
  const midSnap = rt.getSnapshot(now + 4_000);
  assert.equal(midSnap.invasion.phaseRemainingMs, 6_000);
  assert.equal(midSnap.invasion.phase, 'construction');
  assert.equal(rt.getSnapshot().nowMs, now);

  // Tick past construction -> combat.
  now += 10_000;
  const t1 = rt.tick(now);
  assert.equal(t1.ok, true);
  assert.equal(t1.snapshot.invasion.phase, 'combat');
  assert.equal(t1.transitions.length, 1);

  // Manual advance combat -> general -> cooling_down -> idle.
  assert.equal(rt.advancePhase().phase, 'general');
  const cooling = rt.advancePhase();
  assert.equal(cooling.phase, 'cooling_down');
  // Tie resolves in favor of defender (imperial).
  assert.equal(cooling.winner, 'imperial');

  const idle = rt.advancePhase();
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.snapshot.invasion.lastWinner, 'imperial');

  // Large clock jump advances across multiple phases cleanly.
  assert.equal(rt.startInvasion('keren', 'imperial').ok, true);
  now += 100_000;
  const multi = rt.tick(now);
  assert.equal(multi.ok, true);
  assert.equal(multi.snapshot.invasion.phase, 'idle');
  assert.equal(multi.transitions.length, 4);
});

test('defense deployment, HP damage, destruction, and cap enforcement', () => {
  let now = 5_000;
  const rt = createGcwInvasionSiegeRuntime({
    clock: () => now,
    nowMs: now,
    maxDefenses: 3,
  });

  // Cannot deploy when idle.
  assert.equal(rt.deployDefense('turret', { x: 10, y: 20 }).code, 'invalid_phase');

  assert.equal(rt.startInvasion('dearic', 'imperial').ok, true);

  const d1 = rt.deployDefense('turret', { x: 100, y: -50, label: 'North Turret' });
  const d2 = rt.deployDefense('barricade', { x: 0, y: 0 });
  const d3 = rt.deployDefense('pylon', { x: 12, y: 34 });
  assert.equal(d1.ok, true);
  assert.equal(d2.ok, true);
  assert.equal(d3.ok, true);
  assert.equal(rt.deployDefense('turret', { x: 1, y: 1 }).code, 'defense_cap_reached');

  // Damage turret -> damaged -> destroyed.
  const hit1 = rt.damageDefense(d1.defense.id, 600);
  assert.equal(hit1.ok, true);
  assert.equal(hit1.status, 'damaged');
  assert.equal(hit1.hp, GCW_DEFENSE_KINDS.turret.maxHp - 600);

  now += 1_000;
  const hit2 = rt.damageDefense(d1.defense.id, 5_000);
  assert.equal(hit2.ok, true);
  assert.equal(hit2.status, 'destroyed');
  assert.equal(hit2.hp, 0);
  assert.equal(hit2.destroyed, true);

  // Already destroyed cannot be damaged again.
  assert.equal(rt.damageDefense(d1.defense.id, 100).code, 'already_destroyed');

  const snap = rt.getSnapshot();
  assert.equal(snap.defenseSummary.total, 3);
  assert.equal(snap.defenseSummary.online, 2);
  assert.equal(snap.defenseSummary.destroyed, 1);
  assert.deepEqual(snap.defenseSummary.byKind, { turret: 1, barricade: 1, pylon: 1 });
  assertDeepFrozen(snap, 'defense.snapshot');
});

test('capture point scoring triggers victory threshold and resets cleanly', () => {
  let now = 20_000;
  const rt = createGcwInvasionSiegeRuntime({
    clock: () => now,
    nowMs: now,
    victoryThreshold: 500,
  });

  assert.equal(rt.startInvasion('bestine', 'rebel').ok, true);
  // Cannot score during construction.
  assert.equal(rt.recordCapturePoints('rebel', 100).code, 'invalid_phase');

  assert.equal(rt.advancePhase().phase, 'combat');

  const p1 = rt.recordCapturePoints('rebel', 200);
  assert.equal(p1.ok, true);
  assert.equal(p1.thresholdReached, false);
  assert.equal(p1.snapshot.scoreboard.leader, 'rebel');

  const p2 = rt.recordCapturePoints(PVP_FACTIONS.Imperial, 150);
  assert.equal(p2.ok, true);
  assert.equal(p2.totalPoints, 150);

  const p3 = rt.recordCapturePoints('rebel', 350);
  assert.equal(p3.ok, true);
  assert.equal(p3.thresholdReached, true);
  assert.equal(p3.winner, 'rebel');
  assert.equal(p3.phase, 'cooling_down');

  // Cannot score during cooling_down.
  assert.equal(rt.recordCapturePoints('imperial', 500).code, 'invalid_phase');

  const resetRes = rt.reset();
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.snapshot.invasion.phase, 'idle');
  assert.equal(resetRes.snapshot.scoreboard.rebelPoints, 0);
  assert.equal(resetRes.snapshot.scoreboard.imperialPoints, 0);
});

test('prototype-key, neutral faction, and non-finite guards reject bad inputs', () => {
  const rt = createGcwInvasionSiegeRuntime({ nowMs: 1_000 });

  for (const badKey of ['__proto__', 'constructor', 'prototype', '', 'bad key!']) {
    assert.equal(rt.selectCity(badKey).ok, false);
    assert.equal(rt.startInvasion(badKey, 'rebel').ok, false);
  }
  assert.equal(rt.selectCity('unknown_city').code, 'unknown_city');
  assert.equal(rt.startInvasion('bestine', 'neutral').code, 'invalid_faction');
  assert.equal(rt.startInvasion('bestine', PVP_FACTIONS.Neutral).code, 'invalid_faction');

  assert.equal(rt.startInvasion('bestine', 'rebel').ok, true);

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'unknown_kind']) {
    assert.equal(rt.deployDefense(badKey, { x: 0, y: 0 }).ok, false);
  }
  for (const badPos of [
    null,
    { x: NaN, y: 0 },
    { x: Infinity, y: 0 },
    { x: 0, y: -Infinity },
    { x: 999_999, y: 0 },
  ]) {
    assert.equal(rt.deployDefense('turret', badPos).ok, false);
  }

  const def = rt.deployDefense('turret', { x: 5, y: 6 });
  assert.equal(def.ok, true);

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'missing_id']) {
    assert.equal(rt.damageDefense(badKey, 100).ok, false);
  }
  for (const badNum of [NaN, Infinity, -Infinity, 0, -50, '100']) {
    assert.equal(rt.damageDefense(def.defense.id, badNum).ok, false);
  }

  assert.equal(rt.advancePhase().phase, 'combat');
  for (const badNum of [NaN, Infinity, -Infinity, 0, -10, '50']) {
    assert.equal(rt.recordCapturePoints('rebel', badNum).ok, false);
  }
  for (const badTime of [NaN, Infinity, -Infinity, '1234', null]) {
    assert.equal(rt.tick(badTime).ok, false);
  }
  assert.throws(() => rt.subscribe('not-a-fn'), TypeError);
});

test('panel mounts pure DOM, handles tabs/interactions, stays XSS-safe, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = createMockElement('div', doc);
  const rt = createGcwInvasionSiegeRuntime({ nowMs: 10_000, victoryThreshold: 500 });

  const panel = mountGcwInvasionSiegePanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'gcw-invasion-siege');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'gcw-invasion-siege');
  assert.equal(container.childNodes.length, 1);

  // Tab switching.
  const tabDefenses = panel.el.findOne((n) => n.dataset?.tab === 'defenses');
  const tabScore = panel.el.findOne((n) => n.dataset?.tab === 'scoreboard');
  const defensesPane = panel.el.findOne((n) => n.dataset?.tabPanel === 'defenses');
  const statusPane = panel.el.findOne((n) => n.dataset?.tabPanel === 'status');
  const scorePane = panel.el.findOne((n) => n.dataset?.tabPanel === 'scoreboard');

  assert.equal(statusPane.hidden, false);
  assert.equal(defensesPane.hidden, true);
  assert.equal(scorePane.hidden, true);

  tabDefenses.dispatchEvent('click');
  assert.equal(statusPane.hidden, true);
  assert.equal(defensesPane.hidden, false);

  // Start invasion via UI.
  const startBtn = panel.el.findOne((n) => n.dataset?.role === 'start-invasion');
  startBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().invasion.phase, 'construction');

  // Deploy defense via UI with XSS-like label via runtime to confirm textContent rendering.
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.deployDefense('turret', { x: 10, y: 20, label: xssPayload });
  const textAll = defensesPane.collectText();
  assert.ok(textAll.includes(xssPayload), 'XSS payload must be rendered literally via textContent');
  assert.equal(defensesPane.findOne((n) => n.tagName === 'IMG'), null);

  // Damage via dynamic button.
  const dmgBtn = defensesPane.findOne((n) => n.dataset?.role === 'damage-defense');
  assert.ok(dmgBtn);
  dmgBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().defenses[0].hp, GCW_DEFENSE_KINDS.turret.maxHp - 500);

  // Advance to combat & record capture points via scoreboard UI.
  const advBtn = panel.el.findOne((n) => n.dataset?.role === 'advance-phase');
  advBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().invasion.phase, 'combat');

  tabScore.dispatchEvent('click');
  assert.equal(scorePane.hidden, false);
  const capBtn = scorePane.findOne((n) => n.dataset?.role === 'record-capture');
  capBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().scoreboard.rebelPoints, 250);

  // Idempotent destroy removes listeners & detaches DOM node.
  panel.destroy();
  panel.destroy();
  assert.equal(container.childNodes.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  // Updating after destroy is a safe no-op.
  panel.update(rt.getSnapshot());
});

test('static security, zero-Node-dep, and SWG Source naming invariants', () => {
  const runtimeSrc = readFileSync(
    join(REPO_ROOT, 'lib/parity/live-gcw-invasion-siege.js'),
    'utf8',
  );
  const panelSrc = readFileSync(
    join(REPO_ROOT, 'public/parity-gcw-invasion-siege.js'),
    'utf8',
  );
  const testSrc = readFileSync(
    join(REPO_ROOT, 'test/parity-live-gcw-invasion-siege.test.js'),
    'utf8',
  );

  // Zero Node-only imports or Buffer in runtime & panel.
  for (const [name, src] of [
    ['runtime', runtimeSrc],
    ['panel', panelSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `${name} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${name} must not use Buffer`);
    assert.equal(/\bprocess\.env\b/.test(src), false, `${name} must not read process.env`);
  }

  // Zero unsafe markup/eval sinks in panel.
  const unsafeSinks = [
    'inner' + 'HTML',
    'outer' + 'HTML',
    'insertAdjacent' + 'HTML',
    'document.' + 'write',
    '\\be' + 'val\\s*\\(',
    'new\\s+Fun' + 'ction\\b',
  ];
  for (const pattern of unsafeSinks) {
    assert.equal(new RegExp(pattern).test(panelSrc), false, `panel matched unsafe sink: ${pattern}`);
  }

  // Never include the forbidden term anywhere in our 3 files.
  const forbidden = new RegExp('leg' + 'ends', 'i');
  assert.equal(forbidden.test(runtimeSrc), false, 'runtime contains forbidden term');
  assert.equal(forbidden.test(panelSrc), false, 'panel contains forbidden term');
  assert.equal(forbidden.test(testSrc), false, 'test contains forbidden term');
});

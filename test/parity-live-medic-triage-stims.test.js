import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  CREATURE_STATES,
  POSTURES,
  computeHamPoolState,
} from '../lib/parity/combat-state-rules.js';
import {
  HAM_POOLS,
  MEDIC_TRIAGE_LIMITS,
  STIMPACK_KINDS,
  createMedicTriageStimsRuntime,
} from '../lib/parity/live-medic-triage-stims.js';
import { mountMedicTriageStimsPanel } from '../public/parity-medic-triage-stims.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  class MockStyle {
    constructor() {
      this.width = '';
    }
  }

  class MockNode {
    constructor(tag, ownerDocument) {
      this.tagName = String(tag).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.className = '';
      this.type = '';
      this.disabled = false;
      this.dataset = {};
      this.style = new MockStyle();
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._textContent = '';
      this._listeners = new Map();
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
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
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
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    click() {
      if (this.disabled) return;
      const list = [...(this._listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
    }
    listenerCount(type) {
      if (type) return (this._listeners.get(type) ?? []).length;
      let total = 0;
      for (const list of this._listeners.values()) total += list.length;
      return total;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    totalListeners() {
      let total = this.listenerCount();
      for (const c of this.children) total += c.totalListeners();
      return total;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag, doc);
    },
    MockNode,
  };
  return doc;
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected nested object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('exports expected constants and sorts triage queue deterministically by severity', () => {
  assert.deepEqual(HAM_POOLS, ['health', 'action', 'mind']);
  assert.deepEqual(STIMPACK_KINDS, ['heal', 'wound', 'poison_cure', 'disease_cure', 'revive']);
  assert.equal(MEDIC_TRIAGE_LIMITS.maxPatients, 64);

  let now = 1000;
  const rt = createMedicTriageStimsRuntime({ clock: () => now });

  rt.upsertPatient({
    id: 'stable_a',
    name: 'Stable Trooper',
    pools: { health: { current: 1000, max: 1000, wounds: 0 } },
  });
  rt.upsertPatient({
    id: 'wounded_b',
    name: 'Wounded Scout',
    pools: { health: { current: 500, max: 1000, wounds: 200 } },
    battleFatigue: 250,
  });
  rt.upsertPatient({
    id: 'incap_c',
    name: 'Downed Medic',
    pools: { health: { current: 0, max: 1000, wounds: 100 } },
    poisoned: true,
  });
  rt.upsertPatient({
    id: 'tie_b',
    name: 'Tie B',
    pools: { health: { current: 1000, max: 1000, wounds: 0 } },
  });

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.triageQueue.length, 4);
  assert.deepEqual(
    snap.triageQueue.map((p) => p.id),
    ['incap_c', 'wounded_b', 'stable_a', 'tie_b'],
  );
  assert.equal(snap.triageQueue[0].incapacitated, true);
  assert.equal(snap.triageQueue[0].severityTier, 'critical');
  assert.equal(snap.triageQueue[2].severityTier, 'stable');
  assert.ok(snap.parityCoverage.wireMessages >= 250);
});

test('wound, shock, and battle-fatigue math aligns with computeHamPoolState', () => {
  let now = 2000;
  const rt = createMedicTriageStimsRuntime({ clock: () => now, globalCooldownMs: 0 });

  rt.upsertPatient({
    id: 'p1',
    name: 'Vanguard',
    pools: {
      health: { current: 300, max: 1000, wounds: 400 },
      action: { current: 800, max: 1000, wounds: 0 },
      mind: { current: 900, max: 1000, wounds: 0 },
    },
    shock: 300,
    battleFatigue: 500,
  });
  rt.addStimpack({ id: 'stim_a', name: 'Stimpack A', kind: 'heal', pool: 'health', power: 200, charges: 3, cooldownMs: 5000 });

  const before = rt.getSnapshot().patientsById.p1;
  const expectedBefore = computeHamPoolState(300, 1000, 400);
  assert.deepEqual(before.pools.health, expectedBefore);
  assert.equal(before.shock, 300);
  assert.equal(before.battleFatigue, 500);
  assert.equal(before.healEfficiency, 0.55);

  // Tend 150 wounds -> wounds become 250, effectiveMax rises to 750.
  const tendRes = rt.tendWound('p1', 'health', 150);
  assert.equal(tendRes.ok, true);
  assert.equal(tendRes.woundsHealed, 150);
  assert.equal(tendRes.remainingWounds, 250);
  assert.deepEqual(tendRes.poolState, computeHamPoolState(300, 1000, 250));

  // Heal with 500 BF (0.55 efficiency): 200 * 0.55 = 110 applied.
  const healRes = rt.applyStim('p1', 'stim_a');
  assert.equal(healRes.ok, true);
  assert.equal(healRes.effectivePower, 110);
  assert.equal(healRes.healed, 110);
  assert.equal(healRes.overheal, 0);
  assert.equal(healRes.patient.pools.health.clampedCurrent, 410);
  assert.deepEqual(healRes.patient.pools.health, computeHamPoolState(410, 1000, 250));
});

test('stimpack charges, poison/disease cures, and cooldowns follow injectable clock', () => {
  let now = 10_000;
  const rt = createMedicTriageStimsRuntime({ clock: () => now, globalCooldownMs: 1_500 });

  const poisonMask = 1n << BigInt(CREATURE_STATES.Poisoned);
  const diseaseMask = 1n << BigInt(CREATURE_STATES.Diseased);

  rt.upsertPatient({
    id: 'p1',
    name: 'Ranger',
    pools: { health: { current: 500, max: 1000, wounds: 0 } },
    stateMask: poisonMask | diseaseMask,
  });
  rt.addStimpack({ id: 'antidote', name: 'Antidote', kind: 'poison_cure', charges: 1, cooldownMs: 4_000 });
  rt.addStimpack({ id: 'cure_dis', name: 'Disease Cure', kind: 'disease_cure', charges: 1, cooldownMs: 4_000 });

  const pBefore = rt.getSnapshot().patientsById.p1;
  assert.equal(pBefore.poisoned, true);
  assert.equal(pBefore.diseased, true);

  const cureP = rt.applyStim('p1', 'antidote');
  assert.equal(cureP.ok, true);
  assert.equal(cureP.cured, true);
  assert.equal(cureP.patient.poisoned, false);
  assert.equal(cureP.patient.diseased, true);

  // Blocked by global cooldown on another stimpack immediately after.
  const gcdBlocked = rt.applyStim('p1', 'cure_dis');
  assert.equal(gcdBlocked.ok, false);
  assert.equal(gcdBlocked.code, 'on_cooldown');
  assert.equal(gcdBlocked.blockedByGlobal, true);
  assert.equal(gcdBlocked.remainingMs, 1_500);

  // Advance past GCD (1500ms) -> disease cure succeeds.
  now = 11_500;
  rt.tick(now);
  const cureD = rt.applyStim('p1', 'cure_dis');
  assert.equal(cureD.ok, true);
  assert.equal(cureD.cured, true);
  assert.equal(cureD.patient.diseased, false);
  assert.equal(rt.getSnapshot().totals.totalCures, 2);

  // Wait past antidote cooldown -> now out of charges.
  now = 20_000;
  rt.tick(now);
  const noCharges = rt.applyStim('p1', 'antidote');
  assert.equal(noCharges.ok, false);
  assert.equal(noCharges.code, 'no_charges');
});

test('revive restores incapacitated patient and clears revive sickness via tick(nowMs)', () => {
  let now = 5_000;
  const rt = createMedicTriageStimsRuntime({
    clock: () => now,
    reviveSicknessMs: 30_000,
  });

  rt.upsertPatient({ id: 'healthy', pools: { health: { current: 800, max: 1000, wounds: 0 } } });
  rt.upsertPatient({ id: 'dead_one', posture: POSTURES.Dead });
  rt.upsertPatient({
    id: 'downed',
    name: 'Downed Ally',
    pools: {
      health: { current: 0, max: 1000, wounds: 200 },
      action: { current: 100, max: 1000, wounds: 0 },
      mind: { current: 50, max: 1000, wounds: 0 },
    },
  });

  assert.equal(rt.applyRevive('healthy').code, 'not_incapacitated');
  assert.equal(rt.applyRevive('dead_one').code, 'patient_dead');

  const revived = rt.applyRevive('downed');
  assert.equal(revived.ok, true);
  assert.equal(revived.patient.incapacitated, false);
  assert.equal(revived.patient.posture, POSTURES.Upright);
  assert.equal(revived.patient.pools.health.clampedCurrent, 200); // 25% of 800 effectiveMax
  assert.equal(revived.patient.reviveSicknessActive, true);
  assert.equal(revived.patient.reviveSicknessRemainingMs, 30_000);

  // Midway tick still active.
  const mid = rt.tick(20_000);
  assert.equal(mid.expiredReviveSickness, 0);
  assert.equal(mid.snapshot.patientsById.downed.reviveSicknessRemainingMs, 15_000);

  // Expiry tick clears sickness.
  const done = rt.tick(35_000);
  assert.equal(done.expiredReviveSickness, 1);
  assert.equal(done.snapshot.patientsById.downed.reviveSicknessActive, false);
  assert.equal(done.snapshot.patientsById.downed.reviveSicknessRemainingMs, 0);
});

test('enforces prototype-key guards, non-finite guards, bounded caps, and reset', () => {
  const rt = createMedicTriageStimsRuntime({
    initialNowMs: 100,
    maxPatients: 2,
    maxStimpacks: 2,
    maxLogEntries: 3,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad key!', '']) {
    assert.equal(rt.upsertPatient({ id: badKey }).code, 'invalid_key');
    assert.equal(rt.addStimpack({ id: badKey }).code, 'invalid_key');
    assert.equal(rt.selectPatient(badKey).code, 'invalid_key');
    assert.equal(rt.applyStim(badKey, 's1').code, 'invalid_key');
    assert.equal(rt.tendWound(badKey, 'health', 10).code, 'invalid_key');
    assert.equal(rt.applyRevive(badKey).code, 'invalid_key');
  }

  for (const badNum of [NaN, Infinity, -Infinity, -5, '10']) {
    assert.equal(rt.upsertPatient({ id: 'p_bad', shock: badNum }).code, 'invalid_number');
    assert.equal(rt.upsertPatient({ id: 'p_bad', battleFatigue: badNum }).code, 'invalid_number');
    assert.equal(rt.upsertPatient({ id: 'p_bad', pools: { health: { current: badNum } } }).code, 'invalid_number');
    assert.equal(rt.addStimpack({ id: 's_bad', power: badNum }).code, 'invalid_number');
  }
  assert.equal(rt.tick(NaN).code, 'invalid_now');
  assert.equal(rt.tick(Infinity).code, 'invalid_now');

  assert.equal(rt.upsertPatient({ id: 'p1', pools: { health: { current: 500, max: 1000, wounds: 50 } } }).ok, true);
  assert.equal(rt.upsertPatient({ id: 'p2' }).ok, true);
  assert.equal(rt.upsertPatient({ id: 'p3' }).code, 'patient_cap_reached');

  assert.equal(rt.addStimpack({ id: 's1' }).ok, true);
  assert.equal(rt.addStimpack({ id: 's2' }).ok, true);
  assert.equal(rt.addStimpack({ id: 's3' }).code, 'stimpack_cap_reached');

  // Log cap stays bounded at 3.
  for (let i = 0; i < 6; i += 1) {
    rt.tendWound('p1', 'health', 5);
  }
  assert.equal(rt.getSnapshot().treatmentLog.length, 3);

  const afterReset = rt.reset();
  assert.equal(afterReset.totals.patients, 0);
  assert.equal(afterReset.totals.stimpacks, 0);
  assert.equal(afterReset.treatmentLog.length, 0);
  assert.equal(afterReset.selectedPatientId, null);
});

test('panel mounts pure DOM, switches tabs, handles interactions, resists XSS, and destroys idempotently', () => {
  let now = 1000;
  const rt = createMedicTriageStimsRuntime({ clock: () => now, globalCooldownMs: 0 });
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.upsertPatient({
    id: 'p1',
    name: xssPayload,
    pools: { health: { current: 0, max: 1000, wounds: 120 } },
    poisoned: true,
  });
  rt.addStimpack({ id: 's1', name: 'Stim B', kind: 'heal', pool: 'health', power: 300, charges: 2, cooldownMs: 1000 });

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountMedicTriageStimsPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'medic-triage-stims');
  assert.equal(container.children.length, 1);

  // XSS string rendered safely via textContent as literal text.
  const nameNodes = panel.el.findAll((n) => n.className.includes('pmts-patient-name'));
  assert.equal(nameNodes.length, 1);
  assert.equal(nameNodes[0].textContent, xssPayload);
  assert.equal(nameNodes[0].children.length, 0);

  // Severity bar rendered.
  const sevFills = panel.el.findAll((n) => n.className.includes('pmts-severity-fill'));
  assert.equal(sevFills.length, 1);
  assert.ok(sevFills[0].style.width.endsWith('%'));

  // Click Tend button.
  const tendBtn = panel.el.findAll((n) => n.dataset?.action === 'tend')[0];
  assert.ok(tendBtn);
  tendBtn.click();
  assert.equal(rt.getSnapshot().patientsById.p1.pools.health.wounds, 20);

  // Click Revive button -> patient stands up.
  const reviveBtn = panel.el.findAll((n) => n.dataset?.action === 'revive')[0];
  assert.ok(reviveBtn);
  assert.equal(reviveBtn.disabled, false);
  reviveBtn.click();
  assert.equal(rt.getSnapshot().patientsById.p1.incapacitated, false);

  // Click Heal button -> consumes charge.
  const healBtn = panel.el.findAll((n) => n.dataset?.action === 'heal')[0];
  assert.ok(healBtn);
  healBtn.click();
  assert.equal(rt.getSnapshot().stimpacks[0].charges, 1);

  // Switch to Stimpacks & Cures tab.
  const stimsTab = panel.el.findAll((n) => n.dataset?.tab === 'stims')[0];
  stimsTab.click();
  assert.equal(panel.el.dataset.activeTab, 'stims');
  assert.equal(
    panel.el.findAll((n) => n.className.includes('pmts-stim-row') && n.dataset?.stimId === 's1').length,
    1,
  );

  // Switch to Treatment Log tab.
  const logTab = panel.el.findAll((n) => n.dataset?.tab === 'log')[0];
  logTab.click();
  assert.equal(panel.el.dataset.activeTab, 'log');
  assert.equal(panel.el.findAll((n) => n.className === 'pmts-log-item').length, 3);

  // Idempotent destroy removes node and listeners.
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.destroy(); // no-op second call
  panel.update(rt.getSnapshot()); // no-op after destroy
  assert.equal(container.children.length, 0);
});

test('static hygiene checks: zero unsafe sinks, zero Node deps, zero host paths, zero forbidden words', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-medic-triage-stims.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-medic-triage-stims.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-medic-triage-stims.test.js'), 'utf8');

  const unsafeSinks = [
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'document.write',
    'new Function',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(pubSrc.includes(sink), false, `Unsafe sink '${sink}' found in public panel`);
  }
  assert.equal(/\beval\s*\(/.test(pubSrc), false, 'eval() found in public panel');

  for (const [label, src] of [['lib', libSrc], ['public', pubSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `node:* import found in ${label}`);
    assert.equal(/\bBuffer\b/.test(src), false, `Buffer reference found in ${label}`);
    assert.equal(/\bprocess\./.test(src), false, `process reference found in ${label}`);
    assert.equal(/(?:\/home\/|\/Users\/|\/mnt\/)[A-Za-z0-9_-]+/i.test(src), false, `host path found in ${label}`);
  }

  const forbiddenWordRe = new RegExp(`leg${'ends'}`, 'i');
  for (const [label, src] of [['lib', libSrc], ['public', pubSrc], ['test', testSrc]]) {
    assert.equal(forbiddenWordRe.test(src), false, `Forbidden word found in ${label}`);
  }
});

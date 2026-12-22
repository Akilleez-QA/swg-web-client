import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SLICE_TARGET_KINDS,
  SLICE_PHASES,
  PRECISION_CLAMPS,
  SMUGGLER_SLICING_LIMITS,
  SMUGGLER_SLICING_SUI_WIRE_MESSAGES,
  computeWireLayout,
  createSmugglerSlicingRuntime,
} from '../lib/parity/live-smuggler-slicing.js';
import { SUI_COMMAND_TYPES } from '../lib/parity/sui-page-model.js';
import { mountSmugglerSlicingPanel } from '../public/parity-smuggler-slicing.js';

// --- Minimal pure-JS mock DOM for node:test ---
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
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
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.push(child);
      child.parentNode = this;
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
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    }

    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }

    addEventListener(type, fn) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }

    removeEventListener(type, fn) {
      const set = this.listeners.get(type);
      if (set) set.delete(fn);
    }

    dispatch(type, event = {}) {
      if (this.disabled && type === 'click') return;
      const set = this.listeners.get(type);
      if (!set) return;
      const ev = { type, target: this, preventDefault() {}, ...event };
      for (const fn of [...set]) fn(ev);
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

function totalListeners(node) {
  let count = 0;
  for (const set of node.listeners?.values?.() ?? []) {
    count += set.size;
  }
  for (const child of node.children ?? []) {
    count += totalListeners(child);
  }
  return count;
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected nested snapshot value to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeClock(startMs = 1_000) {
  let now = startMs;
  return {
    now: () => now,
    advance: (delta) => {
      now += delta;
      return now;
    },
    set: (val) => {
      now = val;
      return now;
    },
  };
}

test('computeWireLayout is deterministic and always assigns exactly one trap and one bypass', () => {
  const a = computeWireLayout('carbine_1', 'weapon', 2, 4, 'seed-alpha');
  const b = computeWireLayout('carbine_1', 'weapon', 2, 4, 'seed-alpha');
  assert.deepEqual(a, b);
  assert.equal(a.wireCount, 4);
  assert.notEqual(a.trapIndex, a.bypassIndex);
  assert.equal(a.wires.filter((w) => w.role === 'trap').length, 1);
  assert.equal(a.wires.filter((w) => w.role === 'bypass').length, 1);
  assert.equal(a.wires.filter((w) => w.role === 'decoy').length, 2);
});

test('runtime starts all four target kinds with SUI page backing and wire ownership metadata', () => {
  assert.ok(SMUGGLER_SLICING_SUI_WIRE_MESSAGES.length >= 4);
  for (const entry of SMUGGLER_SLICING_SUI_WIRE_MESSAGES) {
    assert.equal(entry.owner, 'core-world-messages');
  }

  const clock = makeClock(5_000);
  const rt = createSmugglerSlicingRuntime({ clock: clock.now, seed: 'kind-test' });
  const kinds = Object.values(SLICE_TARGET_KINDS);
  assert.deepEqual(kinds, ['weapon', 'armor', 'container', 'terminal']);

  for (const kind of kinds) {
    const start = rt.startSlice({ kind, id: `target_${kind}`, label: `${kind} unit` });
    assert.equal(start.ok, true);
    assert.equal(start.snapshot.phase, SLICE_PHASES.ACTIVE);
    assert.equal(start.snapshot.activeSlice.target.kind, kind);
    assert.ok(start.snapshot.activeSlice.suiPage);
    assert.equal(start.snapshot.activeSlice.suiPage.subscriptionCount, 1);
    assert.ok(start.snapshot.activeSlice.suiPage.commandTypesUsed.includes(SUI_COMMAND_TYPES.SCT_addDataItem));
    assertDeepFrozen(start.snapshot);

    // Abort cleanly before cutting any wire (zero lockout).
    const aborted = rt.abortSlice();
    assert.equal(aborted.ok, true);
    assert.equal(aborted.lockoutMs, 0);
    assert.equal(aborted.snapshot.phase, SLICE_PHASES.ABORTED);
  }
});

test('wire-cut elimination logic, early resolve rejection, and bypass auto-elimination', () => {
  const clock = makeClock(10_000);
  const rt = createSmugglerSlicingRuntime({ clock: clock.now, seed: 'elim-seed', smugglerSkill: 60 });

  const start = rt.startSlice({ kind: 'weapon', id: 'dl44', label: 'DL-44 Pistol', wireCount: 5 });
  assert.equal(start.ok, true);

  // Cannot resolve before clearing circuit.
  const early = rt.resolveSlice();
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'circuit_incomplete');

  // Probe the trap wire with signal_bypass so we can test elimination deterministically.
  const probed = rt.applyPrecisionClamp('signal_bypass');
  assert.equal(probed.ok, true);
  assert.equal(probed.clampId, 'signal_bypass');
  const trapWireId = probed.affectedWireId;
  assert.ok(trapWireId);

  const trapWire = probed.snapshot.activeSlice.wires.find((w) => w.id === trapWireId);
  assert.equal(trapWire.hint, 'hazard');

  // Cutting every non-trap wire eliminates decoys or hits bypass, unlocking resolve.
  const nonTrapIds = probed.snapshot.activeSlice.wires
    .filter((w) => w.id !== trapWireId)
    .map((w) => w.id);

  let ready = false;
  for (const wireId of nonTrapIds) {
    const wireState = rt.getSnapshot().activeSlice.wires.find((w) => w.id === wireId);
    if (wireState.state !== 'intact') continue;
    const cut = rt.cutWire(wireId);
    assert.equal(cut.ok, true);
    assert.notEqual(cut.wireOutcome, 'trap');
    if (cut.readyToResolve) {
      ready = true;
      break;
    }
  }
  assert.equal(ready, true);

  const resolved = rt.resolveSlice();
  assert.equal(resolved.ok, true);
  assert.equal(resolved.outcome.outcome, 'success');
  assert.equal(resolved.outcome.kind, 'weapon');
  assert.ok(['standard', 'enhanced', 'exceptional', 'masterwork'].includes(resolved.outcome.bonusTier));
  assert.equal(resolved.snapshot.phase, SLICE_PHASES.RESOLVED);
  assert.equal(resolved.snapshot.history.length, 1);
  assert.equal(resolved.snapshot.stats.totalResolved, 1);
});

test('precision clamps boost bonus tier, eliminate decoys, enforce limits, and prevent duplicates', () => {
  const clock = makeClock(20_000);
  const rt = createSmugglerSlicingRuntime({
    clock: clock.now,
    seed: 'clamp-seed',
    smugglerSkill: 90,
    maxClampsPerSlice: 2,
  });

  rt.startSlice({ kind: 'armor', id: 'comp_chest', label: 'Composite Chestplate', wireCount: 4 });

  // Flow stabilizer eliminates one intact decoy safely.
  const c1 = rt.applyPrecisionClamp('flow_stabilizer');
  assert.equal(c1.ok, true);
  assert.ok(c1.affectedWireId);
  const elimWire = c1.snapshot.activeSlice.wires.find((w) => w.id === c1.affectedWireId);
  assert.equal(elimWire.state, 'eliminated');
  assert.equal(elimWire.hint, 'safe');

  // Cannot apply the same clamp twice.
  const dup = rt.applyPrecisionClamp('flow_stabilizer');
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'clamp_already_used');

  // Molecular clamp boosts score and outcome tier.
  const c2 = rt.applyPrecisionClamp('molecular_clamp');
  assert.equal(c2.ok, true);
  assert.equal(c2.snapshot.activeSlice.tierBoost, 1);
  assert.equal(c2.snapshot.activeSlice.projectedTier, 'exceptional');

  // Respects maxClampsPerSlice = 2.
  const c3 = rt.applyPrecisionClamp('thermal_shunt');
  assert.equal(c3.ok, false);
  assert.equal(c3.reason, 'clamp_limit_reached');

  // Complete using the expected deterministic layout for this slice.
  const layout = computeWireLayout('comp_chest', 'armor', 2, 4, 'clamp-seed|seq:1');
  const bypassWire = layout.wires[layout.bypassIndex];
  const cut = rt.cutWire(bypassWire.id);
  assert.equal(cut.ok, true);
  assert.equal(cut.wireOutcome, 'bypass');

  const resolved = rt.resolveSlice();
  assert.equal(resolved.ok, true);
  assert.equal(resolved.outcome.bonusTier, 'masterwork');
  assert.equal(resolved.outcome.bonus.effectivenessPct, 30);
});

test('trap wire lockout timers, thermal shunt dampening, backwards tick guard, and abort lockout', () => {
  const clock = makeClock(30_000);
  const rt = createSmugglerSlicingRuntime({
    clock: clock.now,
    seed: 'lockout-seed',
    defaultLockoutMs: 20_000,
  });

  // 1. Trigger trap on terminal with thermal shunt halving lockout duration.
  rt.startSlice({ kind: 'terminal', id: 'term_1', label: 'Imperial Terminal', difficulty: 4 });
  const probed = rt.applyPrecisionClamp('signal_bypass');
  const shunt = rt.applyPrecisionClamp('thermal_shunt');
  assert.equal(shunt.ok, true);
  assert.equal(shunt.snapshot.activeSlice.lockoutScale, 0.5);

  const trapRes = rt.cutWire(probed.affectedWireId);
  assert.equal(trapRes.ok, true);
  assert.equal(trapRes.wireOutcome, 'trap');
  assert.equal(trapRes.triggeredLockout, true);
  // terminal lockoutScale 1.5 * difficultyFactor (0.75 + 4*0.25 = 1.75) * shunt 0.5 * 20000 = 26250
  assert.equal(trapRes.lockoutMs, 26_250);
  assert.equal(trapRes.snapshot.lockedOut, true);
  assert.equal(trapRes.snapshot.phase, SLICE_PHASES.LOCKED_OUT);

  // Blocked while locked out.
  assert.equal(rt.startSlice({ kind: 'weapon' }).reason, 'locked_out');
  assert.equal(rt.cutWire('wire_red').reason, 'locked_out');
  assert.equal(rt.applyPrecisionClamp('signal_bypass').reason, 'locked_out');
  assert.equal(rt.resolveSlice().reason, 'locked_out');

  // Backwards tick cannot bypass lockout.
  const backSnap = rt.tick(1_000);
  assert.equal(backSnap.lockedOut, true);
  assert.ok(backSnap.warnings.some((w) => w.code === 'non_monotonic_clock'));

  // Pure future view via getSnapshot(nowMs) does not mutate internal state.
  const futureView = rt.getSnapshot(30_000 + 30_000);
  assert.equal(futureView.lockedOut, false);
  assert.equal(rt.getSnapshot().lockedOut, true);

  // Real monotonic tick expires lockout.
  clock.advance(26_250);
  const expired = rt.tick(clock.now());
  assert.equal(expired.lockedOut, false);
  assert.equal(expired.phase, SLICE_PHASES.IDLE);

  // 2. Abort after cutting one safe wire applies reduced lockout (25%).
  rt.startSlice({ kind: 'container', id: 'chest_1', label: 'Lockbox', wireCount: 4 });
  const layout2 = computeWireLayout('chest_1', 'container', 3, 4, 'lockout-seed|seq:2');
  const decoy = layout2.wires.find((w) => w.role === 'decoy');
  assert.equal(rt.cutWire(decoy.id).ok, true);
  const abortMid = rt.abortSlice();
  assert.equal(abortMid.ok, true);
  assert.equal(abortMid.lockoutMs, 5_000);
  assert.equal(abortMid.snapshot.lockedOut, true);
});

test('contraband inspection heat, faction check evasion/flagging, and monotonic decay', () => {
  const clock = makeClock(50_000);
  const rt = createSmugglerSlicingRuntime({
    clock: clock.now,
    seed: 'heat-seed',
    maxContraband: 3,
  });

  // Stashed without faction check.
  const s1 = rt.recordContraband({
    id: 'spice_1',
    label: 'Giggledust Crate',
    category: 'spice',
    quantity: 4,
    value: 5000,
    riskLevel: 3,
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.inspectionOutcome, 'stashed');
  assert.equal(s1.snapshot.heat, 14); // 3*4 + 4*0.5

  // Turn on faction check -> evaded when below flag threshold.
  assert.equal(rt.setFactionCheck(true).ok, true);
  const s2 = rt.recordContraband({
    id: 'data_1',
    label: 'Encrypted Ledger',
    category: 'imperial_data',
    quantity: 2,
    value: 12000,
    riskLevel: 4,
  });
  assert.equal(s2.ok, true);
  assert.equal(s2.inspectionOutcome, 'evaded');
  assert.equal(s2.snapshot.evadedCount, 1);
  assert.equal(s2.snapshot.inspectionCount, 1);

  // Push heat above threshold -> flagged!
  rt.recordContraband({ id: 'core_1', category: 'sliced_core', quantity: 10, riskLevel: 5 });
  const flagged = rt.recordContraband({ id: 'part_1', category: 'weapon_part', quantity: 12, riskLevel: 5 });
  assert.equal(flagged.ok, true);
  assert.equal(flagged.inspectionOutcome, 'flagged');
  assert.equal(flagged.snapshot.flaggedCount, 1);
  assert.ok(flagged.snapshot.heat >= SMUGGLER_SLICING_LIMITS.inspectionFlagThreshold);

  // Bounded contraband list cap (maxContraband = 3).
  assert.equal(flagged.snapshot.contraband.length, 3);

  // Decay is slower when faction check is active (0.5/s vs 2.0/s).
  const heatBefore = flagged.snapshot.heat;
  clock.advance(10_000);
  const afterFactionTick = rt.tick(clock.now());
  assert.equal(afterFactionTick.heat, Math.max(0, Math.round((heatBefore - 5) * 10) / 10));

  rt.setFactionCheck(false);
  clock.advance(10_000);
  const afterIdleTick = rt.tick(clock.now());
  assert.equal(afterIdleTick.heat, Math.max(0, Math.round((afterFactionTick.heat - 20) * 10) / 10));
});

test('prototype-key, non-finite, malformed input, bounds, subscriber, and reset guards', () => {
  const clock = makeClock(1_000);
  const rt = createSmugglerSlicingRuntime({
    clock: clock.now,
    maxHistory: 2,
    maxWarnings: 4,
    maxSubscribers: 2,
  });

  // Forbidden own keys & prototype keys.
  const protoTarget = JSON.parse('{"kind":"weapon","__proto__":{"polluted":true}}');
  assert.equal(rt.startSlice(protoTarget).ok, false);
  assert.equal(rt.startSlice({ kind: 'weapon', id: '__proto__' }).ok, false);
  assert.equal(rt.startSlice({ kind: 'weapon', id: 'constructor' }).ok, false);
  assert.equal(rt.startSlice({ kind: 'weapon', id: 'prototype' }).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite numbers.
  assert.equal(rt.startSlice({ kind: 'weapon', difficulty: Number.NaN }).ok, false);
  assert.equal(rt.startSlice({ kind: 'weapon', skillLevel: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.startSlice({ kind: 'weapon', wireCount: Number.NEGATIVE_INFINITY }).ok, false);
  assert.equal(rt.recordContraband({ category: 'spice', quantity: Number.NaN }).ok, false);
  assert.equal(rt.recordContraband({ category: 'spice', value: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.recordContraband({ category: 'spice', riskLevel: Number.NaN }).ok, false);
  assert.equal(rt.setFactionCheck('yes').ok, false);

  // Warnings capped.
  assert.ok(rt.getSnapshot().warnings.length <= 4);

  // Forbidden wireId and clampId while active.
  assert.equal(rt.startSlice({ kind: 'weapon', id: 'safe_1' }).ok, true);
  assert.equal(rt.cutWire('__proto__').ok, false);
  assert.equal(rt.applyPrecisionClamp('prototype').ok, false);
  assert.equal(rt.tick(Number.NaN).phase, SLICE_PHASES.ACTIVE);

  // Subscriber validation, cap, and idempotent unsubscribe.
  assert.throws(() => rt.subscribe('nope'), TypeError);
  let calls = 0;
  const unsub1 = rt.subscribe(() => { calls += 1; });
  const unsub2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  unsub1();
  unsub1(); // idempotent

  // Reset restores clean state and notifies active subscribers.
  const resetSnap = rt.reset();
  assert.equal(resetSnap.phase, SLICE_PHASES.IDLE);
  assert.equal(resetSnap.activeSlice, null);
  assert.equal(resetSnap.heat, 0);
  assert.equal(resetSnap.history.length, 0);
  assert.equal(resetSnap.contraband.length, 0);
  assert.equal(resetSnap.warnings.length, 0);
  assert.equal(calls, 0); // unsub1 was removed
  unsub2();
  assertDeepFrozen(resetSnap);
});

test('mock-DOM mountSmugglerSlicingPanel supports tabs, interactions, XSS-safe textContent, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const clock = makeClock(0);
  const rt = createSmugglerSlicingRuntime({ clock: clock.now, seed: 'ui-seed' });

  const xssLabel = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const xssItem = '<svg onload=alert(3)>Illegal Spice';

  const panel = mountSmugglerSlicingPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'smuggler-slicing');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'smuggler-slicing');
  assert.equal(container.children.length, 1);

  // Idle start buttons trigger runtime.startSlice.
  const startWeaponBtn = findOne(panel.el, (n) => n.dataset?.action === 'start-slice' && n.dataset?.targetKind === 'weapon');
  assert.ok(startWeaponBtn);
  startWeaponBtn.dispatch('click');
  assert.equal(rt.getSnapshot().phase, SLICE_PHASES.ACTIVE);

  // Abort and restart with XSS label to verify literal textContent rendering.
  findOne(panel.el, (n) => n.dataset?.action === 'abort-slice').dispatch('click');
  rt.startSlice({ kind: 'terminal', id: 'xss_term', label: xssLabel });

  const titleEl = findOne(panel.el, (n) => n.dataset?.role === 'target-label');
  assert.equal(titleEl.textContent, xssLabel);
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Click signal_bypass clamp and flow_stabilizer clamp via UI buttons.
  const probeBtn = findOne(panel.el, (n) => n.dataset?.action === 'apply-clamp' && n.dataset?.clampId === 'signal_bypass');
  probeBtn.dispatch('click');
  const flowBtn = findOne(panel.el, (n) => n.dataset?.action === 'apply-clamp' && n.dataset?.clampId === 'flow_stabilizer');
  flowBtn.dispatch('click');

  // Switch to Contraband & Heat tab, toggle faction check, record XSS contraband item.
  const contrabandTab = findOne(panel.el, (n) => n.dataset?.action === 'switch-tab' && n.dataset?.tabId === 'contraband');
  contrabandTab.dispatch('click');
  findOne(panel.el, (n) => n.dataset?.action === 'toggle-faction-check').dispatch('click');
  assert.equal(rt.getSnapshot().factionCheck, true);

  rt.recordContraband({ id: 'xss_c1', label: xssItem, category: 'spice', quantity: 1, riskLevel: 2 });
  const cItemEl = findOne(panel.el, (n) => n.dataset?.role === 'contraband-item');
  assert.ok(cItemEl);
  assert.match(cItemEl.textContent, /<svg onload=alert\(3\)>Illegal Spice/);
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Switch to History tab and verify aborted slice history row exists.
  const historyTab = findOne(panel.el, (n) => n.dataset?.action === 'switch-tab' && n.dataset?.tabId === 'history');
  historyTab.dispatch('click');
  const histRows = findAll(panel.el, (n) => n.dataset?.role === 'history-item');
  assert.equal(histRows.length, 1);

  // Idempotent destroy removes DOM nodes and detaches all listeners.
  assert.ok(totalListeners(panel.el) > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(totalListeners(panel.el), 0);

  // Subsequent runtime updates do not throw or re-attach DOM.
  rt.reset();
  assert.equal(container.children.length, 0);
});

test('static security sink, zero-Node-dep, pure-ESM, and naming checks', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  const nodeOnlyPatterns = [
    /from\s+['"]node:/,
    /\bBuffer\b/,
    /\brequire\s*\(/,
    /\bprocess\.env\b/,
    /\bMath\.random\s*\(/,
  ];
  const forbiddenBrand = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  for (const rel of [
    '../lib/parity/live-smuggler-slicing.js',
    '../public/parity-smuggler-slicing.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
    for (const re of nodeOnlyPatterns) {
      assert.equal(re.test(src), false, `${rel} matched Node-only/non-deterministic token ${re}`);
    }
    assert.equal(forbiddenBrand.test(src), false, `${rel} contains forbidden term`);
  }

  const panelSrc = readFileSync(new URL('../public/parity-smuggler-slicing.js', import.meta.url), 'utf8');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'public/parity-smuggler-slicing.js must have zero imports');
  assert.ok(PRECISION_CLAMPS.length === 4);
});

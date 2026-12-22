import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import {
  PILOT_BRANCHES,
  PILOT_CHASSIS_CATALOG,
  PILOT_FACTIONS,
  PILOT_FACTION_TRACKS,
  PILOT_MASTER_NODE_ID,
  PILOT_NODE_DEFS,
  PILOT_SHIP_WIRE_META,
  PILOT_TOTAL_TREE_XP,
  PILOT_TRAINING_LIMITS,
  createSpacePilotTrainingRuntime,
} from '../lib/parity/live-space-pilot-training.js';
import { mountSpacePilotTrainingPanel } from '../public/parity-space-pilot-training.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => now,
    advance: (deltaMs) => {
      now += deltaMs;
      return now;
    },
    set: (nextMs) => {
      now = nextMs;
      return now;
    },
  };
}

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function trainFullTree(rt) {
  const already = new Set(rt.getSnapshot().trainedNodeIds);
  for (const branch of PILOT_BRANCHES) {
    for (let tier = 1; tier <= 4; tier += 1) {
      const id = `${branch}_${tier}`;
      if (already.has(id)) continue;
      const res = rt.trainNode(id);
      assert.equal(res.ok, true, `expected ${id} to train: ${res.message}`);
    }
  }
  if (!already.has(PILOT_MASTER_NODE_ID)) {
    const master = rt.trainNode(PILOT_MASTER_NODE_ID);
    assert.equal(master.ok, true, `expected master to train: ${master.message}`);
  }
}

// --- Lightweight deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.disabled = false;
    this.hidden = false;
    this.selected = false;
    this.value = '';
    this._textContent = '';
  }

  get textContent() {
    return this._textContent;
  }

  set textContent(v) {
    this._textContent = String(v ?? '');
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (!child) return child;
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

  replaceChildren(...nextChildren) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const c of nextChildren) this.appendChild(c);
  }

  setAttribute(name, value) {
    const s = String(value);
    this.attributes.set(name, s);
    if (name === 'value') this.value = s;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  addEventListener(eventName, handler) {
    const list = this.listeners.get(eventName) ?? [];
    list.push(handler);
    this.listeners.set(eventName, list);
  }

  removeEventListener(eventName, handler) {
    const list = this.listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(eventName) {
    const list = [...(this.listeners.get(eventName) ?? [])];
    for (const fn of list) fn({ type: eventName, target: this });
  }
}

function makeMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children) findAll(child, predicate, out);
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

test('parity wiring, frozen API surface, and deep-frozen snapshots', () => {
  assert.equal(PILOT_SHIP_WIRE_META.objectType, 'SHIP');
  assert.equal(PILOT_SHIP_WIRE_META.wireTag, SHIP_OBJECT_TAGS.SHIP);
  assert.equal(PILOT_SHIP_WIRE_META.wireTag, 'PIHS');
  assert.equal(PILOT_SHIP_WIRE_META.shipTagRegistered, true);
  assert.equal(PARITY_OBJECT_TAGS.includes('PIHS'), true);
  assert.ok(PILOT_SHIP_WIRE_META.schemaPackages.includes(1));
  assert.ok(PILOT_SHIP_WIRE_META.schemaPackages.includes(3));
  assert.ok(PILOT_SHIP_WIRE_META.schemaPackages.includes(6));
  assert.ok(PILOT_SHIP_WIRE_META.coverageSummary.wireMessages > 0);
  assert.ok(PILOT_SHIP_WIRE_META.coverageSummary.uiMediatorModels > 0);

  const rt = createSpacePilotTrainingRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'addSpaceXp',
      'estimateChassisAccess',
      'getSnapshot',
      'reset',
      'resetBranch',
      'selectFaction',
      'selectSquadron',
      'subscribe',
      'tick',
      'trainNode',
      'untrainNode',
    ],
  );

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.totalNodes, 17);
  assert.equal(PILOT_NODE_DEFS.length, 17);
  assert.equal(snap.faction.id, 'rebel');
  assert.equal(snap.squadron.id, 'red');
  assertDeepFrozen(snap);
  assertDeepFrozen(PILOT_FACTION_TRACKS);
  assertDeepFrozen(PILOT_CHASSIS_CATALOG);
});

test('faction tracks, squadron assignments, and auto-respec on faction switch', () => {
  assert.deepEqual(PILOT_FACTIONS, ['rebel', 'imperial', 'neutral']);
  for (const fid of PILOT_FACTIONS) {
    assert.equal(PILOT_FACTION_TRACKS[fid].squadrons.length, 3);
  }

  const rt = createSpacePilotTrainingRuntime({ initialXp: 20_000 });
  assert.equal(rt.selectSquadron('green').ok, true);
  assert.equal(rt.getSnapshot().squadron.id, 'green');
  assert.equal(rt.selectSquadron('storm').ok, false);
  assert.equal(rt.selectSquadron('storm').error, 'squadron_faction_mismatch');

  assert.equal(rt.trainNode('starships_1').ok, true);
  assert.equal(rt.trainNode('starships_2').ok, true);
  assert.equal(rt.getSnapshot().xp.spent, 5_000);
  assert.equal(rt.getSnapshot().xp.remaining, 15_000);

  const switched = rt.selectFaction('imperial');
  assert.equal(switched.ok, true);
  assert.equal(switched.changed, true);
  assert.equal(switched.factionId, 'imperial');
  assert.equal(switched.squadronId, 'black_epsilon');
  assert.equal(switched.refunded, 5_000);
  assert.deepEqual(switched.removedNodeIds, ['starships_2', 'starships_1']);

  const snap = rt.getSnapshot();
  assert.equal(snap.xp.spent, 0);
  assert.equal(snap.xp.remaining, 20_000);
  assert.equal(snap.trainedCount, 0);
  assert.equal(snap.respecCount, 1);

  assert.equal(rt.selectSquadron('storm').ok, true);
  assert.equal(rt.selectSquadron('inquisitor').ok, true);
  assert.equal(rt.selectFaction('neutral').ok, true);
  assert.equal(rt.getSnapshot().squadron.id, 'corsec');
  assert.equal(rt.selectSquadron('smuggler').ok, true);
  assert.equal(rt.selectSquadron('privateer').ok, true);
});

test('prerequisite gating, exact XP ledger, partial refund rate, and branch reset', () => {
  const clock = makeClock(100);
  const rt = createSpacePilotTrainingRuntime({ clock: clock.now });

  // Cannot skip prerequisite tiers or jump to Master.
  const skip = rt.trainNode('starships_2');
  assert.equal(skip.ok, false);
  assert.equal(skip.error, 'missing_prerequisite');
  assert.deepEqual(skip.missingPrereqs, ['starships_1']);

  const earlyMaster = rt.trainNode(PILOT_MASTER_NODE_ID);
  assert.equal(earlyMaster.ok, false);
  assert.equal(earlyMaster.error, 'missing_prerequisite');
  assert.equal(earlyMaster.missingPrereqs.length, 4);

  // Insufficient XP blocked.
  const poor = rt.trainNode('starships_1');
  assert.equal(poor.ok, false);
  assert.equal(poor.error, 'insufficient_xp');
  assert.equal(poor.deficit, 1_000);

  // Add exact XP and train full tree.
  clock.advance(50);
  const grant = rt.addSpaceXp(PILOT_TOTAL_TREE_XP, 'jtl_sortie');
  assert.equal(grant.ok, true);
  assert.equal(grant.added, PILOT_TOTAL_TREE_XP);
  trainFullTree(rt);

  let snap = rt.getSnapshot();
  assert.equal(snap.isMasterPilot, true);
  assert.equal(snap.trainedCount, 17);
  assert.equal(snap.xp.spent, PILOT_TOTAL_TREE_XP);
  assert.equal(snap.xp.remaining, 0);

  // Cannot untrain a prerequisite while dependent exists.
  const blockedUntrain = rt.untrainNode('starships_4');
  assert.equal(blockedUntrain.ok, false);
  assert.equal(blockedUntrain.error, 'has_dependents');
  assert.deepEqual(blockedUntrain.dependents, [PILOT_MASTER_NODE_ID]);

  // Reset branch cascades Master + branch nodes cleanly with exact refund.
  clock.advance(100);
  const branchReset = rt.resetBranch('weapons');
  assert.equal(branchReset.ok, true);
  assert.deepEqual(branchReset.removedNodeIds, [
    'master',
    'weapons_4',
    'weapons_3',
    'weapons_2',
    'weapons_1',
  ]);
  assert.equal(branchReset.refunded, 90_000);
  snap = rt.getSnapshot();
  assert.equal(snap.isMasterPilot, false);
  assert.equal(snap.xp.spent + snap.xp.remaining, snap.xp.earned);
  assert.equal(snap.xp.remaining, 90_000);

  // Test partial refund rate accounting exactness.
  const partialRt = createSpacePilotTrainingRuntime({ initialXp: 10_000, refundRate: 0.75 });
  assert.equal(partialRt.trainNode('starships_1').ok, true);
  const untrain = partialRt.untrainNode('starships_1');
  assert.equal(untrain.ok, true);
  assert.equal(untrain.refunded, 750);
  assert.equal(untrain.forfeited, 250);
  const pSnap = partialRt.getSnapshot();
  assert.equal(pSnap.xp.earned - pSnap.xp.spent - pSnap.xp.forfeited, pSnap.xp.remaining);
  assert.equal(pSnap.xp.remaining, 9_750);
});

test('chassis unlock projection covers Tier 1..5 fighters and POB ships with PIHS wire metadata', () => {
  const rt = createSpacePilotTrainingRuntime({ initialFaction: 'rebel', initialXp: PILOT_TOTAL_TREE_XP });

  assert.equal(rt.estimateChassisAccess('z95_headhunter').accessible, false);
  assert.equal(rt.trainNode('starships_1').ok, true);
  assert.equal(rt.estimateChassisAccess('z95_headhunter').accessible, true);
  assert.equal(rt.estimateChassisAccess('tie_ln_fighter').accessible, false);
  assert.deepEqual(rt.estimateChassisAccess('tie_ln_fighter').reasonCodes, ['faction_restricted']);

  // Reach Tier 3 fighter + YT-1300 POB.
  assert.equal(rt.trainNode('starships_2').ok, true);
  assert.equal(rt.trainNode('starships_3').ok, true);
  assert.equal(rt.trainNode('procedures_1').ok, true);
  assert.equal(rt.trainNode('procedures_2').ok, true);
  assert.equal(rt.trainNode('droid_ops_1').ok, true);

  const yt1300 = rt.estimateChassisAccess('yt1300_freighter');
  assert.equal(yt1300.ok, true);
  assert.equal(yt1300.accessible, true);
  assert.equal(yt1300.isPob, true);
  assert.equal(yt1300.wireTag, 'PIHS');

  const pobProjection = rt.estimateChassisAccess({ pobOnly: true });
  assert.equal(pobProjection.ok, true);
  assert.equal(pobProjection.highestPobTier, 3);
  assert.equal(pobProjection.entries.every((e) => e.isPob), true);

  // Train remaining nodes up to Master for Tier 5.
  trainFullTree(rt);
  const full = rt.estimateChassisAccess();
  assert.equal(full.highestFighterTier, 5);
  assert.equal(full.highestPobTier, 5);
  assert.equal(rt.estimateChassisAccess('bwing_assault').accessible, true);
  assert.equal(rt.estimateChassisAccess('yt2400_transport').accessible, true);
  assert.equal(rt.estimateChassisAccess('vt49_decimator').accessible, false);
});

test('prototype-key guards, non-finite XP guards, XP pool cap, and monotonic tick()', () => {
  const clock = makeClock(100);
  const rt = createSpacePilotTrainingRuntime({ clock: clock.now });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty']) {
    assert.equal(rt.selectFaction(badKey).ok, false);
    assert.equal(rt.selectSquadron(badKey).ok, false);
    assert.equal(rt.trainNode(badKey).ok, false);
    assert.equal(rt.untrainNode(badKey).ok, false);
    assert.equal(rt.resetBranch(badKey).ok, false);
    assert.equal(rt.estimateChassisAccess(badKey).ok, false);
  }

  for (const badAmount of [NaN, Infinity, -Infinity, -100, 0, 0.4, '1000', null, undefined]) {
    assert.equal(rt.addSpaceXp(badAmount).ok, false);
  }

  assert.equal(rt.addSpaceXp(PILOT_TRAINING_LIMITS.maxXpGrant + 1).ok, false);
  for (let i = 0; i < 6; i += 1) {
    rt.addSpaceXp(PILOT_TRAINING_LIMITS.maxXpGrant, `batch_${i}`);
  }
  const snapCap = rt.getSnapshot();
  assert.equal(snapCap.xp.earned, PILOT_TRAINING_LIMITS.maxXpPool);
  assert.equal(rt.addSpaceXp(10).error, 'xp_cap_exceeded');

  // Monotonic tick() never moves backwards.
  const t1 = rt.tick(500);
  assert.equal(t1.nowMs, 500);
  assert.equal(t1.tickCount, 1);
  const tBack = rt.tick(250);
  assert.equal(tBack.nowMs, 500);
  assert.equal(tBack.tickCount, 1);
  const tNaN = rt.tick(NaN);
  assert.equal(tNaN.nowMs, 500);
  const t2 = rt.tick(750);
  assert.equal(t2.nowMs, 750);
  assert.equal(t2.tickCount, 2);

  // reset() keeps clock monotonic while clearing progress.
  const afterReset = rt.reset();
  assert.equal(afterReset.nowMs, 750);
  assert.equal(afterReset.xp.earned, 0);
  assert.equal(afterReset.trainedCount, 0);

  // subscribe() validation and idempotent unsubscribe.
  assert.throws(() => rt.subscribe('nope'), TypeError);
  let calls = 0;
  const unsub = rt.subscribe(() => { calls += 1; });
  rt.addSpaceXp(500, 'ping');
  assert.equal(calls, 1);
  unsub();
  unsub();
  rt.addSpaceXp(500, 'ping2');
  assert.equal(calls, 1);
});

test('panel mounts safely, switches tabs, handles XSS via textContent, and destroys idempotently', () => {
  const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';
  const rt = createSpacePilotTrainingRuntime({ initialXp: 5_000 });
  rt.addSpaceXp(1_000, xssPayload);

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountSpacePilotTrainingPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'space-pilot-training');
  assert.equal(container.children.length, 1);

  const tabBtns = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Pilot Tree', 'Ship Unlocks', 'XP Summary']);

  // Train Starships I via panel button.
  const trainBtn = findOne(
    panel.el,
    (n) => n.getAttribute('data-action') === 'train' && n.getAttribute('data-node-id') === 'starships_1',
  );
  assert.ok(trainBtn);
  assert.equal(trainBtn.disabled, false);
  trainBtn.dispatch('click');
  assert.equal(rt.getSnapshot().trainedNodeIds.includes('starships_1'), true);

  // Switch to Ship Unlocks tab and verify unlocked filter works.
  tabBtns[1].dispatch('click');
  assert.equal(tabBtns[1].getAttribute('aria-selected'), 'true');
  const unlockedFilter = findOne(panel.el, (n) => n.getAttribute('data-ship-filter') === 'unlocked');
  unlockedFilter.dispatch('click');
  const shipCards = findAll(panel.el, (n) => n.className === 'parity-spt-ship-card');
  assert.ok(shipCards.length >= 1);
  assert.equal(shipCards.every((c) => c.getAttribute('data-accessible') === 'true'), true);

  // Switch to XP Summary tab and verify XSS payload is rendered verbatim as textContent.
  tabBtns[2].dispatch('click');
  const ledgerRows = findAll(panel.el, (n) => n.className === 'parity-spt-ledger-row');
  assert.ok(ledgerRows.some((r) => r.textContent.includes(xssPayload)));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT').length, 0);

  // Destroy is idempotent and stops further updates.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const badgeBefore = findOne(panel.el, (n) => n.className === 'parity-spt-xp-badge').textContent;
  panel.update({ ...rt.getSnapshot(), xp: { ...rt.getSnapshot().xp, remaining: 999_999 } });
  assert.equal(findOne(panel.el, (n) => n.className === 'parity-spt-xp-badge').textContent, badgeBefore);
});

test('static purity, zero unsafe sinks, and branding checks', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-space-pilot-training.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-space-pilot-training.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-space-pilot-training.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*\(|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'panel must not use unsafe HTML/eval sinks');

  const nodeImportRe = /from\s+['"]node:/;
  const bufferWord = String.fromCharCode(66, 117, 102, 102, 101, 114);
  const bufferRe = new RegExp(`\\b${bufferWord}\\b`);
  const wallClockRe = /\bDate\.now\s*\(/;
  const mathRandomRe = /\bMath\.random\s*\(/;

  assert.equal(nodeImportRe.test(libSrc), false, 'runtime must not import node:*');
  assert.equal(nodeImportRe.test(pubSrc), false, 'panel must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'runtime must not mention Node buffer global');
  assert.equal(bufferRe.test(pubSrc), false, 'panel must not mention Node buffer global');
  assert.equal(wallClockRe.test(libSrc), false, 'runtime must not call Date.now');
  assert.equal(mathRandomRe.test(libSrc), false, 'runtime must not use Math.random');
  assert.equal(mathRandomRe.test(pubSrc), false, 'panel must not use Math.random');
  assert.equal(mathRandomRe.test(testSrc), false, 'test must be deterministic');

  const forbiddenA = String.fromCharCode(108, 101, 103, 101, 110, 100, 115);
  const forbiddenB = String.fromCharCode(108, 101, 100, 103, 101, 110, 100);
  const brandingRe = new RegExp(`(?:${forbiddenA}|${forbiddenB})`, 'i');
  assert.equal(brandingRe.test(libSrc), false, 'runtime violates branding rule');
  assert.equal(brandingRe.test(pubSrc), false, 'panel violates branding rule');
  assert.equal(brandingRe.test(testSrc), false, 'test violates branding rule');
});

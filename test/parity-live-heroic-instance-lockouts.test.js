import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HEROIC_INSTANCES,
  HEROIC_LOCKOUT_LIMITS,
  createHeroicInstanceLockoutsRuntime,
} from '../lib/parity/live-heroic-instance-lockouts.js';
import { mountHeroicInstanceLockoutsPanel } from '../public/parity-heroic-instance-lockouts.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

class MockNode {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.hidden = false;
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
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

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    const set = this.listeners.get(type);
    if (set) set.delete(fn);
  }

  click() {
    const set = this.listeners.get('click');
    if (!set) return;
    for (const fn of [...set]) fn({ type: 'click', target: this, currentTarget: this });
  }
}

class MockDocument {
  createElement(tag) {
    return new MockNode(tag, this);
  }
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function collectText(root) {
  let text = root.textContent ?? '';
  for (const child of root.children ?? []) {
    text += ` ${collectText(child)}`;
  }
  return text;
}

test('catalog models classic SWG Source heroic instances and wires GroupPartyModel', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({ initialNowMs: 1_000 });
  const snap = runtime.getSnapshot();

  assert.deepEqual(
    snap.instances.map((i) => i.id),
    ['axkva_min', 'ig88', 'tusken_army', 'exar_kun', 'star_destroyer', 'echo_base'],
  );
  assert.equal(HEROIC_INSTANCES.length, 6);
  assert.equal(snap.selectedInstanceId, 'axkva_min');
  assert.deepEqual(snap.wiredModels, ['GroupPartyModel']);
  assert.ok(snap.paritySummary.uiMediatorModels >= 30);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.instances), true);
  assert.equal(Object.isFrozen(snap.instances[0].lockout), true);
  assert.throws(() => {
    snap.selectedInstanceId = 'ig88';
  }, TypeError);
});

test('lockout timers track countdown deterministically and expire on tick', () => {
  let clockMs = 10_000;
  const runtime = createHeroicInstanceLockoutsRuntime({
    clock: () => clockMs,
    lockoutDurations: { ig88: 60_000 },
  });

  const started = runtime.startRun('ig88', [
    { key: 'tank_1', name: 'Vanguard', level: 90, profession: 'jedi' },
    { key: 'heal_1', name: 'Doc', level: 90, profession: 'medic' },
  ]);
  assert.equal(started.ok, true);
  assert.equal(started.lockout.locked, true);
  assert.equal(started.lockout.remainingMs, 60_000);
  assert.equal(started.readiness.ready, true);

  // Re-entry blocked while locked.
  const blocked = runtime.startRun('ig88');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'instance_locked');
  assert.equal(blocked.remainingMs, 60_000);

  // Non-mutating future snapshot preview.
  const preview = runtime.getSnapshot(40_000);
  const igPreview = preview.instances.find((i) => i.id === 'ig88');
  assert.equal(igPreview.lockout.locked, true);
  assert.equal(igPreview.lockout.remainingMs, 30_000);
  assert.equal(igPreview.lockout.progress, 0.5);
  assert.equal(runtime.getSnapshot().nowMs, 10_000);

  // Advance clock and tick to halfway.
  clockMs = 40_000;
  const midTick = runtime.tick(40_000);
  assert.equal(midTick.ok, true);
  assert.deepEqual(midTick.expiredInstanceIds, []);

  // Advance past expiry.
  clockMs = 70_000;
  const endTick = runtime.tick(70_000);
  assert.equal(endTick.ok, true);
  assert.deepEqual(endTick.expiredInstanceIds, ['ig88']);

  const after = runtime.getSnapshot();
  const igAfter = after.instances.find((i) => i.id === 'ig88');
  assert.equal(igAfter.lockout.locked, false);
  assert.equal(igAfter.lockout.remainingMs, 0);
  assert.equal(after.stats.totalLockoutsExpired, 1);

  // Re-entry now succeeds.
  const restarted = runtime.startRun('ig88');
  assert.equal(restarted.ok, true);
});

test('resetLockout clears cooldown immediately without waiting for expiry', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({ initialNowMs: 5_000 });
  assert.equal(runtime.startRun('axkva_min').ok, true);
  assert.equal(runtime.startRun('axkva_min').error, 'instance_locked');

  const cleared = runtime.resetLockout('axkva_min');
  assert.equal(cleared.ok, true);

  const snap = runtime.getSnapshot();
  const axkva = snap.instances.find((i) => i.id === 'axkva_min');
  assert.equal(axkva.lockout.locked, false);
  assert.equal(snap.stats.totalLockoutsReset, 1);

  assert.equal(runtime.startRun('axkva_min').ok, true);
});

test('phase progression advances objectives, activates bosses, emits alerts, and completes run', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({ initialNowMs: 1_000 });
  assert.equal(runtime.startRun('exar_kun').ok, true);

  let snap = runtime.getSnapshot();
  assert.equal(snap.activeRun.phaseIndex, 0);
  assert.equal(snap.activeRun.bosses[0].state, 'active');
  assert.equal(snap.activeRun.bosses[1].state, 'waiting');
  assert.equal(snap.activeRun.alerts.length, 1);

  // Complete phase 1 objective & boss.
  assert.equal(runtime.completeObjective('exar_open_seal').ok, true);
  assert.equal(runtime.completeObjective('exar_open_seal').error, 'already_completed');
  assert.equal(runtime.getSnapshot().activeRun.phaseIndex, 0);

  assert.equal(runtime.recordBossDefeat('boss_caretaker').ok, true);
  assert.equal(runtime.recordBossDefeat('boss_caretaker').error, 'already_defeated');

  snap = runtime.getSnapshot();
  assert.equal(snap.activeRun.phaseIndex, 1);
  assert.equal(snap.activeRun.bosses[1].state, 'active');

  // Phase 2 & 3 completion.
  assert.equal(runtime.completeObjective('exar_silence_echoes').ok, true);
  assert.equal(runtime.recordBossDefeat('boss_minder').ok, true);
  assert.equal(runtime.getSnapshot().activeRun.phaseIndex, 2);

  assert.equal(runtime.completeObjective('exar_confront_spirit').ok, true);
  const done = runtime.recordBossDefeat('boss_exar_kun');
  assert.equal(done.ok, true);
  assert.equal(done.runStatus, 'completed');

  snap = runtime.getSnapshot();
  assert.equal(snap.activeRun.status, 'completed');
  assert.equal(snap.instances.find((i) => i.id === 'exar_kun').clears, 1);
  assert.equal(snap.stats.totalRunsCompleted, 1);
  assert.equal(snap.stats.totalBossesDefeated, 3);
  assert.equal(snap.stats.totalObjectivesCompleted, 3);
});

test('token ledger accumulates balances, enforces caps, and bounds entry history', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({
    initialNowMs: 100,
    maxLedgerEntries: 3,
    maxTokenTypes: 2,
    maxTokenQty: 100,
  });

  assert.equal(runtime.recordTokenReward('axkva_min', 20).ok, true);
  assert.equal(runtime.recordTokenReward('axkva_min', 30).balance, 50);
  assert.equal(runtime.recordTokenReward('ig88', 10).ok, true);
  assert.equal(runtime.recordTokenReward('exar_kun', 5).error, 'token_type_cap_exceeded');
  assert.equal(runtime.recordTokenReward('axkva_min', 60).error, 'token_cap_exceeded');

  // Push 4th valid entry to verify ring cap of 3.
  assert.equal(runtime.recordTokenReward('ig88', 5).ok, true);
  const snap = runtime.getSnapshot();
  assert.equal(snap.tokenLedger.totalTokens, 65);
  assert.equal(snap.tokenLedger.entries.length, 3);
  assert.equal(snap.tokenLedger.entries[0].seq, 2);
  assert.equal(snap.tokenLedger.entries[2].seq, 4);
});

test('group readiness checks online state, level threshold, size bounds, and enforceReadiness', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({
    initialNowMs: 0,
    enforceReadiness: true,
  });

  // Under-sized / underleveled / offline.
  const badRoster = [
    { key: 'p1', name: 'Lead', level: 90, online: true },
    { key: 'p2', name: 'Alt', level: 70, online: false },
  ];
  const denied = runtime.startRun('echo_base', badRoster);
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'group_not_ready');
  assert.ok(denied.readiness.issues.includes('insufficient_members'));
  assert.ok(denied.readiness.issues.includes('underleveled_member'));
  assert.ok(denied.readiness.issues.includes('member_offline'));

  // Valid 4-member Lv 90 roster passes Echo Base readiness.
  const readyRoster = [
    { key: 'm1', name: 'Tank', level: 90 },
    { key: 'm2', name: 'Healer', level: 90 },
    { key: 'm3', name: 'DPS1', level: 90 },
    { key: 'm4', name: 'DPS2', level: 90 },
  ];
  const started = runtime.startRun('echo_base', readyRoster);
  assert.equal(started.ok, true);
  assert.equal(started.readiness.ready, true);
  assert.equal(started.readiness.memberCount, 4);

  // Over max size (9 members) flags invalid roster entry.
  const tooMany = Array.from({ length: HEROIC_LOCKOUT_LIMITS.maxGroupSize + 1 }, (_, idx) => ({
    key: `r_${idx}`,
    name: `Raider ${idx}`,
    level: 90,
  }));
  const overRes = runtime.startRun('star_destroyer', tooMany);
  assert.equal(overRes.ok, false);
  assert.equal(overRes.error, 'group_not_ready');
  assert.ok(overRes.readiness.issues.includes('invalid_roster_entry'));
});

test('prototype-key, non-finite, backwards-clock guards, subscribe, and reset behave safely', () => {
  const runtime = createHeroicInstanceLockoutsRuntime({ initialNowMs: 1_000 });
  const seen = [];
  const unsub = runtime.subscribe((s) => seen.push(s.nowMs));

  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(runtime.selectInstance(key).ok, false);
    assert.equal(runtime.startRun(key).ok, false);
    assert.equal(runtime.resetLockout(key).ok, false);
    assert.equal(runtime.recordTokenReward(key, 1).ok, false);
  }

  assert.equal(runtime.tick(NaN).error, 'invalid_time');
  assert.equal(runtime.tick(Infinity).error, 'invalid_time');
  assert.equal(runtime.tick(-1).error, 'invalid_time');
  assert.equal(runtime.tick(500).error, 'non_monotonic_time');

  assert.equal(runtime.recordTokenReward('ig88', NaN).error, 'invalid_qty');
  assert.equal(runtime.recordTokenReward('ig88', Infinity).error, 'invalid_qty');
  assert.equal(runtime.recordTokenReward('ig88', -5).error, 'invalid_qty');
  assert.equal(runtime.recordTokenReward('ig88', 1.5).error, 'invalid_qty');
  assert.equal(runtime.recordTokenReward('ig88', 0).error, 'invalid_qty');

  // Prototype keys inside roster are flagged safely.
  const protoRoster = runtime.startRun('tusken_army', [
    { key: '__proto__', name: 'Evil', level: 90 },
  ]);
  assert.equal(protoRoster.ok, true);
  assert.ok(protoRoster.readiness.issues.includes('invalid_roster_entry'));
  assert.equal(runtime.completeObjective('__proto__').ok, false);
  assert.equal(runtime.recordBossDefeat('constructor').ok, false);

  runtime.tick(2_000);
  const countBeforeUnsub = seen.length;
  assert.ok(countBeforeUnsub >= 1);
  unsub();
  unsub();
  runtime.tick(3_000);
  assert.equal(seen.length, countBeforeUnsub);

  runtime.reset();
  const afterReset = runtime.getSnapshot();
  assert.equal(afterReset.nowMs, 1_000);
  assert.equal(afterReset.activeRun, null);
  assert.equal(afterReset.tokenLedger.totalTokens, 0);
  assert.equal(afterReset.instances.every((i) => !i.lockout.locked), true);
});

test('mock-DOM panel mounts, switches tabs, handles controls, escapes XSS, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const runtime = createHeroicInstanceLockoutsRuntime({
    initialNowMs: 1_000,
    lockoutDurations: { ig88: 10_000 },
  });

  const panel = mountHeroicInstanceLockoutsPanel(container, runtime, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'heroic-instance-lockouts');
  assert.equal(container.children.length, 1);

  // Start IG-88 from Instances & Lockouts tab.
  const startIgBtn = findAll(
    panel.el,
    (n) => n.dataset?.action === 'start' && n.dataset?.instanceId === 'ig88',
  )[0];
  assert.ok(startIgBtn);
  startIgBtn.click();

  // Verify countdown bar reflects 100% lockout.
  const igCard = findAll(
    panel.el,
    (n) => n.dataset?.instanceId === 'ig88' && n.className === 'hil-instance-card',
  )[0];
  const barFill = findAll(igCard, (n) => n.className === 'hil-countdown-fill')[0];
  assert.equal(barFill.style.width, '100%');

  // Switch back to Instances & Lockouts and verify Reset Lockout.
  const instTabBtn = findAll(panel.el, (n) => n.dataset?.tab === 'instances')[0];
  instTabBtn.click();
  const resetIgBtn = findAll(
    panel.el,
    (n) => n.dataset?.action === 'reset-lockout' && n.dataset?.instanceId === 'ig88',
  )[0];
  resetIgBtn.click();
  const igAfterReset = findAll(
    panel.el,
    (n) => n.dataset?.instanceId === 'ig88' && n.className === 'hil-instance-card',
  )[0];
  assert.equal(igAfterReset.dataset.locked, 'false');

  // Switch to Active Run and complete an objective.
  const runTabBtn = findAll(panel.el, (n) => n.dataset?.tab === 'active-run')[0];
  runTabBtn.click();
  const completeBtn = findAll(
    panel.el,
    (n) => n.dataset?.action === 'complete-objective' && n.dataset?.objectiveId === 'ig88_disable_conduits',
  )[0];
  assert.ok(completeBtn);
  completeBtn.click();
  assert.equal(runtime.getSnapshot().stats.totalObjectivesCompleted, 1);

  // Switch to Token Ledger and record reward.
  const ledgerTabBtn = findAll(panel.el, (n) => n.dataset?.tab === 'token-ledger')[0];
  ledgerTabBtn.click();
  const qtyInput = findAll(panel.el, (n) => n.dataset?.role === 'token-qty')[0];
  const selectInput = findAll(panel.el, (n) => n.dataset?.role === 'token-select')[0];
  const recordBtn = findAll(panel.el, (n) => n.dataset?.action === 'record-token')[0];
  selectInput.value = 'ig88';
  qtyInput.value = '5';
  recordBtn.click();
  assert.equal(runtime.getSnapshot().tokenLedger.totalTokens, 5);

  // XSS strings are rendered strictly via textContent.
  const maliciousSnap = {
    ...runtime.getSnapshot(),
    activeRun: {
      ...runtime.getSnapshot().activeRun,
      name: '<script>alert(1)</script>',
      alerts: [{ seq: 99, kind: 'mechanic', message: '<img src=x onerror=alert(1)>', bossId: null, phaseIndex: 0, atMs: 1_000 }],
    },
  };
  panel.update(maliciousSnap);
  assert.ok(collectText(panel.el).includes('<script>alert(1)</script>'));
  assert.ok(collectText(panel.el).includes('<img src=x onerror=alert(1)>'));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Destroy is idempotent and detaches node + updates stop.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.update(runtime.getSnapshot());
});

test('static audit: zero unsafe sinks, zero node:* imports, zero Buffer, zero forbidden word', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-heroic-instance-lockouts.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-heroic-instance-lockouts.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-heroic-instance-lockouts.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI must not use unsafe HTML/JS sinks');

  const nodeDepRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:|\bBuffer\b)/;
  assert.equal(nodeDepRe.test(libSrc), false, 'lib module must have zero node:* imports or Buffer');
  assert.equal(nodeDepRe.test(uiSrc), false, 'public UI module must have zero node:* imports or Buffer');

  const forbiddenWord = ['l', 'e', 'g', 'e', 'n', 'd', 's'].join('');
  const forbiddenRe = new RegExp(forbiddenWord, 'i');
  assert.equal(forbiddenRe.test(libSrc), false, 'lib module must not contain forbidden word');
  assert.equal(forbiddenRe.test(uiSrc), false, 'UI module must not contain forbidden word');
  assert.equal(forbiddenRe.test(testSrc), false, 'test module must not contain forbidden word');
});

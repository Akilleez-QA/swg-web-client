import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSIST_DEFAULT_STALE_TIMEOUT_MS,
  ASSIST_PRIORITY_LABELS,
  ASSIST_PRIORITY_MODES,
  ASSIST_ROLES,
  COMBAT_ASSIST_LIMITS,
  createCombatTargetAssistRuntime,
} from '../lib/parity/live-combat-target-assist.js';
import { SWG_GROUP_LIMITS } from '../lib/parity/ui-mediators-wave2.js';
import { POSTURES } from '../lib/parity/combat-state-rules.js';
import { mountCombatTargetAssistPanel } from '../public/parity-combat-target-assist.js';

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

  replaceChildren(...nodes) {
    for (const child of [...this.children]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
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

function assertDeepFrozen(value, seen = new WeakSet(), path = 'root') {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], seen, `${path}[${i}]`);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen, `${path}.${key}`);
  }
}

test('exports constants, wires canonical parity modules, and returns frozen runtime API', () => {
  assert.deepEqual(ASSIST_PRIORITY_MODES, ['called', 'lowest_hp', 'highest_threat', 'closest']);
  assert.deepEqual(ASSIST_ROLES, ['main', 'secondary', 'member']);
  assert.equal(ASSIST_PRIORITY_LABELS.lowest_hp, 'Lowest HP');
  assert.equal(ASSIST_DEFAULT_STALE_TIMEOUT_MS, 15_000);
  assert.equal(COMBAT_ASSIST_LIMITS.maxGroupSize, SWG_GROUP_LIMITS.maxSize);
  assert.equal(COMBAT_ASSIST_LIMITS.maxGroupSize, 8);

  const runtime = createCombatTargetAssistRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(
    Object.keys(runtime).sort(),
    [
      'callTarget',
      'clearTarget',
      'cyclePriorityTarget',
      'getSnapshot',
      'recordTargetHp',
      'removeGroupMember',
      'reset',
      'setMainAssist',
      'setMemberTarget',
      'subscribe',
      'syncGroupMember',
      'tick',
    ],
  );

  const snap = runtime.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.priorityMode, 'called');
  assert.equal(snap.maxGroupSize, 8);
  assert.deepEqual(snap.wiredModels, ['GroupPartyModel', 'CombatTargetModel']);
  assert.ok(snap.wiredRules.includes('SWG_GROUP_LIMITS'));
  assert.ok(snap.wiredRules.includes('classifyConLevel'));
  assert.ok(snap.wiredRules.includes('computeHamPoolState'));
  assert.ok(snap.wiredRules.includes('safePoolRatio'));
  assert.ok(snap.paritySummary.uiMediatorModels >= 30);
  assert.ok(snap.availableMediatorModels >= 30);
  assertDeepFrozen(snap);
  assert.throws(() => {
    snap.priorityMode = 'closest';
  }, TypeError);
});

test('enforces 8-player group cap from SWG_GROUP_LIMITS and handles role cleanup on removal', () => {
  const runtime = createCombatTargetAssistRuntime({ initialNowMs: 100 });
  for (let i = 1; i <= 8; i += 1) {
    const res = runtime.syncGroupMember({
      key: `member_${i}`,
      name: `Trooper ${i}`,
      level: 80 + i,
      profession: 'commando',
    });
    assert.equal(res.ok, true);
    assert.equal(res.groupSize, i);
  }

  const ninth = runtime.syncGroupMember({ key: 'member_9', name: 'Overflow' });
  assert.equal(ninth.ok, false);
  assert.equal(ninth.code, 'group_full');
  assert.equal(runtime.getSnapshot().members.length, 8);

  // Updating an existing member preserves slot order and group size.
  const updated = runtime.syncGroupMember({
    key: 'member_2',
    name: 'Trooper Two Prime',
    level: 90,
    role: 'main',
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.member.slot, 1);
  assert.equal(updated.member.name, 'Trooper Two Prime');
  assert.equal(runtime.getSnapshot().mainAssistKey, 'member_2');

  assert.equal(runtime.setMainAssist('member_3', 'secondary').ok, true);
  assert.equal(runtime.getSnapshot().secondaryAssistKey, 'member_3');

  // Promoting secondary to main clears previous secondary slot cleanly.
  assert.equal(runtime.setMainAssist('member_3', 'main').ok, true);
  assert.equal(runtime.getSnapshot().mainAssistKey, 'member_3');
  assert.equal(runtime.getSnapshot().secondaryAssistKey, null);

  // Removing main clears mainAssistKey and frees a slot for member_9.
  assert.equal(runtime.removeGroupMember('member_3').ok, true);
  assert.equal(runtime.getSnapshot().mainAssistKey, null);
  assert.equal(runtime.syncGroupMember({ key: 'member_9', name: 'Replacement' }).ok, true);
  assert.equal(runtime.getSnapshot().members.length, 8);
});

test('tracks per-member targets, updates CombatTargetModel, and computes alignment %', () => {
  const runtime = createCombatTargetAssistRuntime({ initialNowMs: 0, playerLevel: 90 });
  runtime.syncGroupMember({ key: 'tank', name: 'Vanguard', level: 90, profession: 'jedi' });
  runtime.syncGroupMember({ key: 'dps1', name: 'Sniper', level: 90, profession: 'rifleman' });
  runtime.syncGroupMember({ key: 'dps2', name: 'Brawler', level: 90, profession: 'teraskasi' });
  runtime.syncGroupMember({ key: 'heal', name: 'Medic', level: 90, profession: 'medic' });

  runtime.setMainAssist('tank', 'main');
  runtime.setMainAssist('dps1', 'secondary');

  // No reference target yet -> 0% alignment.
  assert.equal(runtime.getSnapshot().alignmentPct, 0);

  // Main assist targets boss_krayt.
  runtime.setMemberTarget('tank', {
    key: 'boss_krayt',
    name: 'Krayt Dragon',
    level: 95,
    hp: 9000,
    maxHp: 10000,
    wounds: 1000,
    threat: 500,
    distance: 28,
    posture: POSTURES.Upright,
  });

  let snap = runtime.getSnapshot();
  assert.equal(snap.referenceTargetKey, 'boss_krayt');
  assert.equal(snap.alignment.alignedCount, 1);
  assert.equal(snap.alignment.eligibleCount, 4);
  assert.equal(snap.alignmentPct, 25);
  assert.equal(snap.targetModel.intended.key, 'boss_krayt');

  // Verify con level & HAM wound math wired from combat-state-rules.js.
  const krayt = snap.targets.find((t) => t.key === 'boss_krayt');
  assert.equal(krayt.con.tier, 'red');
  assert.equal(krayt.effectiveMax, 9000);
  assert.equal(krayt.postureName, 'upright');

  // Two more members assist main; one targets an add.
  runtime.setMemberTarget('dps1', 'boss_krayt');
  runtime.setMemberTarget('dps2', 'boss_krayt');
  runtime.setMemberTarget('heal', { key: 'add_1', name: 'Tusk Raider', hp: 500, maxHp: 500 });

  snap = runtime.getSnapshot();
  assert.equal(snap.alignment.alignedCount, 3);
  assert.equal(snap.alignmentPct, 75);
  assert.deepEqual(snap.alignment.divergentMembers, ['heal']);
  assert.equal(snap.alignment.mainAssistAligned, true);

  // All 4 aligned -> 100%.
  runtime.setMemberTarget('heal', 'boss_krayt');
  snap = runtime.getSnapshot();
  assert.equal(snap.alignmentPct, 100);
  assert.deepEqual(snap.alignment.divergentMembers, []);
  assertDeepFrozen(snap);
});

test('focus-fire queue sorts deterministically across all 4 priority modes and re-sorts on HP update', () => {
  let nowMs = 1_000;
  const runtime = createCombatTargetAssistRuntime({ clock: () => nowMs });

  runtime.callTarget({ key: 't_alpha', name: 'Alpha', hp: 800, maxHp: 1000, threat: 120, distance: 40 });
  nowMs = 1_100;
  runtime.callTarget({ key: 't_beta', name: 'Beta', hp: 300, maxHp: 1000, threat: 950, distance: 18 });
  nowMs = 1_200;
  runtime.callTarget({ key: 't_gamma', name: 'Gamma', hp: 600, maxHp: 1000, threat: 400, distance: 7 });

  // Mode: called (FIFO by callOrder).
  assert.deepEqual(
    runtime.getSnapshot().focusQueue.map((t) => t.key),
    ['t_alpha', 't_beta', 't_gamma'],
  );

  // Mode: lowest_hp.
  const lowRes = runtime.cyclePriorityTarget('lowest_hp');
  assert.equal(lowRes.ok, true);
  assert.equal(lowRes.activeTargetKey, 't_beta');
  assert.deepEqual(lowRes.focusQueue.map((t) => t.key), ['t_beta', 't_gamma', 't_alpha']);

  // Record lower HP on Alpha -> re-sorts ahead of Beta.
  nowMs = 1_300;
  const hpRes = runtime.recordTargetHp('t_alpha', 100, 1000, { threat: 200 });
  assert.equal(hpRes.ok, true);
  assert.deepEqual(
    runtime.getSnapshot().focusQueue.map((t) => t.key),
    ['t_alpha', 't_beta', 't_gamma'],
  );

  // Mode: highest_threat.
  const thrRes = runtime.cyclePriorityTarget('highest_threat');
  assert.equal(thrRes.ok, true);
  assert.equal(thrRes.activeTargetKey, 't_beta');
  assert.deepEqual(thrRes.focusQueue.map((t) => t.key), ['t_beta', 't_gamma', 't_alpha']);

  // Mode: closest.
  const clsRes = runtime.cyclePriorityTarget('closest');
  assert.equal(clsRes.ok, true);
  assert.equal(clsRes.activeTargetKey, 't_gamma');
  assert.deepEqual(clsRes.focusQueue.map((t) => t.key), ['t_gamma', 't_beta', 't_alpha']);

  // Step/cycle through living targets wrapping around.
  assert.equal(runtime.cyclePriorityTarget().activeTargetKey, 't_beta');
  assert.equal(runtime.cyclePriorityTarget().activeTargetKey, 't_alpha');
  assert.equal(runtime.cyclePriorityTarget().activeTargetKey, 't_gamma');

  // Killing Gamma promotes next living target in sorted order.
  const killRes = runtime.recordTargetHp('t_gamma', 0, 1000);
  assert.equal(killRes.ok, true);
  assert.equal(killRes.target.dead, true);
  assert.equal(killRes.target.postureName, 'dead');
  assert.equal(killRes.activeTargetKey, 't_beta');

  // Clearing a target removes it from queue and clears member references.
  runtime.syncGroupMember({ key: 'm1', name: 'P1' });
  runtime.setMemberTarget('m1', 't_beta');
  const cleared = runtime.clearTarget('t_beta');
  assert.equal(cleared.ok, true);
  assert.equal(cleared.clearedMembers, 1);
  assert.equal(runtime.getSnapshot().members[0].targetKey, null);

  // Clearing all empties the queue.
  const allCleared = runtime.clearTarget({ all: true });
  assert.equal(allCleared.ok, true);
  assert.equal(runtime.getSnapshot().focusQueue.length, 0);
});

test('tick(nowMs) is monotonic, expires stale targets, flags stale member targets, and previews cleanly', () => {
  const runtime = createCombatTargetAssistRuntime({
    initialNowMs: 0,
    targetStaleMs: 5_000,
    memberStaleMs: 3_000,
  });

  runtime.syncGroupMember({ key: 'lead', name: 'Lead', role: 'main' });
  runtime.setMemberTarget('lead', { key: 'boss_1', name: 'Boss 1', hp: 500, maxHp: 500 });
  runtime.callTarget({ key: 'boss_1', name: 'Boss 1', hp: 500, maxHp: 500 });

  // Non-mutating future preview.
  const preview = runtime.getSnapshot(4_000);
  assert.equal(preview.members[0].targetStale, true);
  assert.equal(preview.focusQueue[0].remainingMs, 1_000);
  assert.equal(runtime.getSnapshot().nowMs, 0);

  // Backwards tick clamps monotonically.
  const t1 = runtime.tick(2_000);
  assert.equal(t1.ok, true);
  assert.equal(t1.clamped, false);
  const back = runtime.tick(500);
  assert.equal(back.ok, true);
  assert.equal(back.clamped, true);
  assert.equal(back.nowMs, 2_000);

  // Non-finite tick rejected.
  assert.equal(runtime.tick(NaN).ok, false);
  assert.equal(runtime.tick(Infinity).ok, false);

  // At 3_000ms member target becomes stale.
  const t2 = runtime.tick(3_000);
  assert.deepEqual(t2.staleMembers, ['lead']);
  assert.deepEqual(t2.expiredTargets, []);
  assert.equal(runtime.getSnapshot().members[0].targetStale, true);

  // At 5_000ms focus queue target expires.
  const t3 = runtime.tick(5_000);
  assert.deepEqual(t3.expiredTargets, ['boss_1']);
  assert.equal(runtime.getSnapshot().focusQueue.length, 0);
  assert.equal(runtime.getSnapshot().stats.totalStaleTargetsExpired, 1);
  assert.equal(runtime.getSnapshot().stats.totalStaleMembers, 1);
});

test('guards against prototype keys, non-finite numbers, and enforces bounded caps', () => {
  const runtime = createCombatTargetAssistRuntime({
    initialNowMs: 0,
    maxFocusQueue: 2,
    maxTargets: 3,
    maxCallHistory: 2,
    maxSubscribers: 2,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(runtime.syncGroupMember({ key: badKey, name: 'Bad' }).code, 'invalid_key');
    assert.equal(runtime.removeGroupMember(badKey).code, 'invalid_key');
    assert.equal(runtime.setMainAssist(badKey).code, 'invalid_key');
    assert.equal(runtime.setMemberTarget(badKey, 'ok_target').code, 'invalid_key');
    assert.equal(runtime.callTarget({ key: badKey }).code, 'invalid_key');
    assert.equal(runtime.recordTargetHp(badKey, 10, 100).code, 'invalid_key');
    assert.equal(runtime.clearTarget(badKey).code, 'invalid_key');
  }

  runtime.syncGroupMember({ key: 'p1', name: 'One' });
  assert.equal(runtime.syncGroupMember({ key: 'p2', level: NaN }).code, 'invalid_number');
  assert.equal(runtime.callTarget({ key: 'x1', hp: Infinity, maxHp: 100 }).code, 'invalid_number');
  assert.equal(runtime.callTarget({ key: 'x2', hp: 50, maxHp: 100, threat: -1 }).code, 'invalid_number');
  assert.equal(runtime.callTarget({ key: 'x3', hp: 50, maxHp: 100, distance: -5 }).code, 'invalid_number');
  assert.equal(runtime.recordTargetHp('x1', NaN, 100).code, 'invalid_number');
  assert.equal(runtime.recordTargetHp('x1', -10, 100).code, 'invalid_number');
  assert.equal(runtime.cyclePriorityTarget('bogus').code, 'invalid_priority_mode');
  assert.equal(runtime.cyclePriorityTarget({ step: Infinity }).code, 'invalid_number');
  assert.equal(runtime.setMainAssist('p1', 'warlord').code, 'invalid_role');

  // Focus queue cap = 2.
  assert.equal(runtime.callTarget({ key: 'q1', hp: 100, maxHp: 100 }).ok, true);
  assert.equal(runtime.callTarget({ key: 'q2', hp: 100, maxHp: 100 }).ok, true);
  assert.equal(runtime.callTarget({ key: 'q3', hp: 100, maxHp: 100 }).code, 'queue_full');

  // History cap = 2.
  assert.equal(runtime.getSnapshot().history.length, 2);

  // Target catalog cap = 3.
  runtime.recordTargetHp('cat_1', 10, 100);
  runtime.recordTargetHp('cat_2', 10, 100);
  assert.ok(runtime.getSnapshot().targets.length <= 3);

  // Subscriber cap = 2 and unsubscribe works.
  let c1 = 0;
  let c2 = 0;
  let c3 = 0;
  const u1 = runtime.subscribe(() => { c1 += 1; });
  const u2 = runtime.subscribe(() => { c2 += 1; });
  const u3 = runtime.subscribe(() => { c3 += 1; });
  runtime.tick(100);
  assert.equal(c1, 1);
  assert.equal(c2, 1);
  assert.equal(c3, 0);
  u1();
  u1();
  u2();
  u3();
  runtime.tick(200);
  assert.equal(c1, 1);
  assert.equal(c2, 1);

  // Reset clears state while preserving monotonic clock.
  assert.equal(runtime.reset().ok, true);
  const afterReset = runtime.getSnapshot();
  assert.equal(afterReset.nowMs, 200);
  assert.equal(afterReset.members.length, 0);
  assert.equal(afterReset.focusQueue.length, 0);
  assert.equal(afterReset.stats.totalCalls, 0);
});

test('mock-DOM panel mounts, switches 3 tabs, handles controls, escapes XSS, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const runtime = createCombatTargetAssistRuntime({ initialNowMs: 0 });

  const panel = mountCombatTargetAssistPanel(container, runtime, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'combat-target-assist');
  assert.equal(container.children.length, 1);

  // Exact 3 tabs.
  const tabBtns = findAll(panel.el, (n) => n.dataset?.tab !== undefined);
  assert.deepEqual(
    tabBtns.map((b) => b.textContent),
    ['Assist Board', 'Focus Queue', 'Group Roster'],
  );

  // Switch to Group Roster and add 2 members, promote first to Main Assist.
  tabBtns[2].click();
  const memberKeyInput = findAll(panel.el, (n) => n.dataset?.role === 'member-key')[0];
  const memberNameInput = findAll(panel.el, (n) => n.dataset?.role === 'member-name')[0];
  const addMemberBtn = findAll(panel.el, (n) => n.dataset?.action === 'add-member')[0];
  memberKeyInput.value = 'tank_1';
  memberNameInput.value = 'Aegis';
  addMemberBtn.click();
  memberKeyInput.value = 'dps_1';
  memberNameInput.value = 'Viper';
  addMemberBtn.click();
  assert.equal(runtime.getSnapshot().members.length, 2);

  const setMainBtn = findAll(
    panel.el,
    (n) => n.dataset?.action === 'set-main' && n.dataset?.memberKey === 'tank_1',
  )[0];
  setMainBtn.click();
  assert.equal(runtime.getSnapshot().mainAssistKey, 'tank_1');

  // Switch to Focus Queue, call target, switch mode to closest.
  tabBtns[1].click();
  const callKeyInput = findAll(panel.el, (n) => n.dataset?.role === 'call-key')[0];
  const callNameInput = findAll(panel.el, (n) => n.dataset?.role === 'call-name')[0];
  const callBtn = findAll(panel.el, (n) => n.dataset?.action === 'call-target')[0];
  callKeyInput.value = 'boss_1';
  callNameInput.value = 'Axkva Min';
  callBtn.click();
  assert.equal(runtime.getSnapshot().focusQueue.length, 1);

  const closestBtn = findAll(
    panel.el,
    (n) => n.dataset?.action === 'set-mode' && n.dataset?.mode === 'closest',
  )[0];
  closestBtn.click();
  assert.equal(runtime.getSnapshot().priorityMode, 'closest');

  // XSS payloads rendered strictly via textContent.
  const xssSnap = {
    ...runtime.getSnapshot(),
    activeTarget: {
      ...runtime.getSnapshot().activeTarget,
      name: '<script>alert(1)</script>',
    },
    members: [
      {
        ...runtime.getSnapshot().members[0],
        name: '<img src=x onerror=alert(1)>',
      },
    ],
  };
  panel.update(xssSnap);
  const text = collectText(panel.el);
  assert.ok(text.includes('<script>alert(1)</script>'));
  assert.ok(text.includes('<img src=x onerror=alert(1)>'));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Switch back to Assist Board and clear active target.
  tabBtns[0].click();
  const clearActiveBtn = findAll(panel.el, (n) => n.dataset?.action === 'clear-active')[0];
  clearActiveBtn.click();
  assert.equal(runtime.getSnapshot().focusQueue.length, 0);

  // Destroy is idempotent and detaches node.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.update(runtime.getSnapshot());
});

test('static purity and branding audit: zero unsafe sinks, zero node:*, zero forbidden word', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-combat-target-assist.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-combat-target-assist.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-combat-target-assist.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI must not use unsafe HTML/JS sinks');

  const bufWord = ['B', 'u', 'f', 'f', 'e', 'r'].join('');
  const nodeDepRe = new RegExp(`(?:from\\s+['"]node:|import\\s*\\(\\s*['"]node:|\\b${bufWord}\\b)`);
  assert.equal(nodeDepRe.test(libSrc), false, 'lib module must have zero node:* imports or node binary helper');
  assert.equal(nodeDepRe.test(uiSrc), false, 'UI module must have zero node:* imports or node binary helper');

  const randNowRe = /\bMath\.random\s*\(|\bDate\.now\s*\(/;
  assert.equal(randNowRe.test(libSrc), false, 'lib module must not call Math.random or Date.now');
  assert.equal(randNowRe.test(uiSrc), false, 'UI module must not call Math.random or Date.now');

  const forbiddenWord = ['l', 'e', 'g', 'e', 'n', 'd', 's'].join('');
  const forbiddenAlt = ['l', 'e', 'd', 'g', 'e', 'n', 'd'].join('');
  const forbiddenRe = new RegExp(`${forbiddenWord}|${forbiddenAlt}`, 'i');
  assert.equal(forbiddenRe.test(libSrc), false, 'lib module must obey branding rule');
  assert.equal(forbiddenRe.test(uiSrc), false, 'UI module must obey branding rule');
  assert.equal(forbiddenRe.test(testSrc), false, 'test module must obey branding rule');
});

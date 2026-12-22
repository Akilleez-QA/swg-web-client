import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SWG_GROUP_LIMITS } from '../lib/parity/ui-mediators-wave2.js';
import { ATTRIBUTES, CREATURE_STATES, HAM_POOL_INDICES, POSTURES } from '../lib/parity/combat-state-rules.js';
import { getParityCoverageSummary } from '../lib/parity/index.js';
import {
  SQUAD_LEADER_AURA_IDS,
  SQUAD_LEADER_AURAS,
  SQUAD_LEADER_COMMAND_IDS,
  SQUAD_LEADER_COMMANDS,
  SQUAD_LEADER_FORMATION_IDS,
  SQUAD_LEADER_LIMITS,
  SQUAD_LEADER_POOL_INDICES,
  SQUAD_LEADER_TERRAIN_IDS,
  SQUAD_LEADER_TERRAIN_TYPES,
  createSquadLeaderTacticsRuntime,
} from '../lib/parity/live-squad-leader-tactics.js';
import { mountSquadLeaderTacticsPanel } from '../public/parity-squad-leader-tactics.js';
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

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('exports constants, wires canonical parity modules, and returns frozen runtime API', () => {
  assert.deepEqual(SQUAD_LEADER_COMMAND_IDS, [
    'rally',
    'retreat',
    'steady_aim',
    'volley_fire',
    'boost_morale',
    'form_up',
  ]);
  assert.equal(SQUAD_LEADER_LIMITS.maxGroupSize, SWG_GROUP_LIMITS.maxSize);
  assert.equal(SQUAD_LEADER_POOL_INDICES.health, HAM_POOL_INDICES[0]);
  assert.equal(SQUAD_LEADER_POOL_INDICES.action, HAM_POOL_INDICES[1]);
  assert.equal(SQUAD_LEADER_POOL_INDICES.mind, HAM_POOL_INDICES[2]);
  assert.equal(SQUAD_LEADER_COMMANDS.rally.creatureState, CREATURE_STATES.Rallied);
  assert.equal(SQUAD_LEADER_COMMANDS.steady_aim.creatureState, CREATURE_STATES.Aiming);
  assert.equal(SQUAD_LEADER_COMMANDS.form_up.creatureState, CREATURE_STATES.Cover);
  assert.ok(SQUAD_LEADER_FORMATION_IDS.length >= 5);
  assert.ok(SQUAD_LEADER_TERRAIN_IDS.length >= 7);
  assert.ok(SQUAD_LEADER_AURA_IDS.length >= 5);

  const rt = createSquadLeaderTacticsRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(Object.keys(rt).sort(), [
    'activateCommand',
    'getSnapshot',
    'removeMember',
    'reset',
    'setFormation',
    'setSquadLeaderRank',
    'setTerrainType',
    'subscribe',
    'syncMember',
    'tick',
    'toggleAura',
  ]);

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.maxGroupSize, SWG_GROUP_LIMITS.maxSize);
  assert.equal(snap.parity.attributes.action, ATTRIBUTES.Action);
  assert.equal(snap.parity.attributes.mind, ATTRIBUTES.Mind);
  assert.deepEqual(snap.parity.coverage, getParityCoverageSummary());
  assertDeepFrozen(snap);
});

test('enforces 8-player group cap via GroupPartyModel and computes range attenuation', () => {
  const rt = createSquadLeaderTacticsRuntime({ rank: 0, formation: 'wedge' });
  // Rank 0 wedge => effectiveAuraRangeM = 48m, falloffStartM = 24m
  for (let i = 1; i <= 8; i += 1) {
    const res = rt.syncMember({
      key: `p${i}`,
      name: `Trooper ${i}`,
      distanceM: i === 1 ? 0 : i === 2 ? 24 : i === 3 ? 36 : i === 4 ? 48 : i === 5 ? 60 : 10,
      posture: POSTURES.Upright,
    });
    assert.equal(res.ok, true);
  }

  const overflow = rt.syncMember({ key: 'p9', name: 'Overflow', distanceM: 5 });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'group_full');

  // Updating existing member while full is allowed and preserves cap
  const update = rt.syncMember({ key: 'p1', name: 'Lead Trooper', distanceM: 12 });
  assert.equal(update.ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.group.size, 8);
  assert.equal(snap.effectiveAuraRangeM, 48);
  assert.equal(snap.falloffStartM, 24);

  const byKey = new Map(snap.group.members.map((m) => [m.key, m]));
  assert.equal(byKey.get('p1').attenuation, 1);
  assert.equal(byKey.get('p1').name, 'Lead Trooper');
  assert.equal(byKey.get('p2').attenuation, 1);
  assert.equal(byKey.get('p3').attenuation, 0.5);
  assert.equal(byKey.get('p3').effectiveDefenseBonus, snap.totalBonuses.defense * 0.5);
  assert.equal(byKey.get('p4').attenuation, 0);
  assert.equal(byKey.get('p4').inRange, false);
  assert.equal(byKey.get('p5').attenuation, 0);
  assert.equal(byKey.get('p5').inRange, false);

  // Offline member receives zero attenuation even at 0m
  rt.syncMember({ key: 'p1', distanceM: 0, online: false });
  assert.equal(
    rt.getSnapshot().group.members.find((m) => m.key === 'p1').attenuation,
    0,
  );

  // Removing frees a slot for p9
  assert.equal(rt.removeMember('p8').ok, true);
  assert.equal(rt.syncMember({ key: 'p9', name: 'Joined', distanceM: 5 }).ok, true);
  assert.equal(rt.getSnapshot().group.size, 8);
});

test('terrain negotiation and formation modifiers scale passive bonuses accurately', () => {
  const rt = createSquadLeaderTacticsRuntime({ rank: 0, formation: 'wedge', terrainType: 'swamp' });
  const r0 = rt.getSnapshot();
  // Swamp penalty 28, rank 0 base terrain 4 + wedge 0 + terrain_negotiation aura 10 = 14 => net 14
  assert.equal(r0.terrainBasePenalty, SQUAD_LEADER_TERRAIN_TYPES.swamp.basePenalty);
  assert.equal(r0.passiveBonuses.terrainNegotiation, 14);
  assert.equal(r0.passiveBonuses.netTerrainPenalty, 14);

  assert.equal(rt.setTerrainType('mountain').ok, true);
  assert.equal(rt.setFormation('column').ok, true);
  assert.equal(rt.setSquadLeaderRank(4).ok, true);
  const r4 = rt.getSnapshot();
  // Rank 4 terrain 20 + column 14 + terrain_negotiation 10 = 44 >= mountain 25 => net 0
  assert.equal(r4.passiveBonuses.terrainNegotiation, 44);
  assert.equal(r4.passiveBonuses.netTerrainPenalty, 0);
  assert.ok(r4.passiveBonuses.defense > r0.passiveBonuses.defense);
});

test('commands enforce rank, HAM costs, cooldowns, active expiry, and aura drain via monotonic tick', () => {
  const rt = createSquadLeaderTacticsRuntime({
    rank: 0,
    actionMax: 200,
    mindMax: 200,
  });
  rt.syncMember({ key: 'm1', name: 'Alpha', distanceM: 10 });
  rt.syncMember({ key: 'm2', name: 'Bravo', distanceM: 120 });

  // Rank-gated command rejected at rank 0
  const locked = rt.activateCommand('volley_fire');
  assert.equal(locked.ok, false);
  assert.equal(locked.code, 'insufficient_rank');

  // Rally succeeds at rank 0
  const rally = rt.activateCommand('rally');
  assert.equal(rally.ok, true);
  assert.equal(rally.affectedMembers, 1);
  assert.equal(rally.snapshot.leaderHam.action.current, 140);
  assert.equal(rally.snapshot.leaderHam.mind.current, 60);
  assert.equal(rally.snapshot.activeCommands.length, 1);
  assert.equal(rally.snapshot.buffs.some((b) => b.id === 'cmd:rally'), true);

  // Immediately re-activating hits cooldown
  const onCd = rt.activateCommand('rally');
  assert.equal(onCd.ok, false);
  assert.equal(onCd.code, 'on_cooldown');

  // Retreat fails due to insufficient Mind (needs 60, has 60 -> actually ok; test at higher drain)
  const retreat = rt.activateCommand('retreat');
  assert.equal(retreat.ok, true);
  assert.equal(retreat.snapshot.leaderHam.mind.current, 0);
  assert.equal(retreat.snapshot.leaderHam.action.current, 20);

  // Advance clock monotonically; backward tick clamps cleanly
  const back = rt.tick(-5);
  assert.equal(back.ok, false);
  assert.equal(back.code, 'invalid_time');

  const t10 = rt.tick(10_000);
  assert.equal(t10.ok, true);
  assert.equal(t10.dtMs, 10_000);
  assert.equal(t10.clamped, false);

  const backValid = rt.tick(5_000);
  assert.equal(backValid.ok, true);
  assert.equal(backValid.clamped, true);
  assert.equal(backValid.nowMs, 10_000);
  assert.equal(backValid.dtMs, 0);

  // At 20_000ms both retreat (15_000ms) and rally (20_000ms) have expired
  const t20 = rt.tick(20_000);
  assert.equal(t20.ok, true);
  assert.deepEqual([...t20.expiredCommands].sort(), ['rally', 'retreat']);
  assert.equal(t20.snapshot.activeCommands.length, 0);

  // After cooldown (45_000ms), rally still fails if action (20 < 60) or mind (0 < 140) is insufficient
  rt.tick(50_000);
  const noHam = rt.activateCommand('rally');
  assert.equal(noHam.ok, false);
  assert.equal(noHam.code, 'insufficient_ham');
  assert.equal(noHam.pool, 'action');

  // Mind-only insufficiency check (action 500 >= 60, mind 50 < 140)
  const rtMindLow = createSquadLeaderTacticsRuntime({ rank: 0, actionMax: 500, mindMax: 50 });
  const noMind = rtMindLow.activateCommand('rally');
  assert.equal(noMind.ok, false);
  assert.equal(noMind.code, 'insufficient_ham');
  assert.equal(noMind.pool, 'mind');

  // Test continuous aura drain & auto-disable
  const rtAura = createSquadLeaderTacticsRuntime({
    rank: 4,
    actionMax: 20,
    mindMax: 100,
  });
  assert.equal(rtAura.toggleAura('steady_stance', true).ok, true);
  assert.equal(rtAura.getSnapshot().drainPerSec.action, SQUAD_LEADER_AURAS.steady_stance.actionDrainPerSec);
  // 4 action/sec * 6s = 24 > 20 => auto-disables steady_stance
  const drainTick = rtAura.tick(6_000);
  assert.equal(drainTick.ok, true);
  assert.equal(drainTick.hamDrained.action, 24);
  assert.equal(drainTick.snapshot.leaderHam.action.current, 0);
  assert.deepEqual(drainTick.disabledAuras, ['steady_stance']);

  // Lowering rank disables unlocked higher-rank auras
  const rtDemote = createSquadLeaderTacticsRuntime({ rank: 4, actionMax: 100, mindMax: 100 });
  assert.equal(rtDemote.toggleAura('ranged_discipline', true).ok, true);
  const demote = rtDemote.setSquadLeaderRank(1);
  assert.equal(demote.ok, true);
  assert.deepEqual(demote.disabledAuras, ['ranged_discipline']);
});

test('guards prototype-pollution keys, non-finite inputs, and keeps snapshots bounded and deep-frozen', () => {
  const rt = createSquadLeaderTacticsRuntime({ maxLogEntries: 5 });

  for (const badKey of ['__proto__', 'constructor', 'prototype', '', '   ']) {
    assert.equal(rt.syncMember({ key: badKey }).ok, false);
    assert.equal(rt.removeMember(badKey).ok, false);
    assert.equal(rt.setFormation(badKey).ok, false);
    assert.equal(rt.setTerrainType(badKey).ok, false);
    assert.equal(rt.toggleAura(badKey, true).ok, false);
    assert.equal(rt.activateCommand(badKey).ok, false);
  }

  assert.equal(rt.setSquadLeaderRank(NaN).ok, false);
  assert.equal(rt.setSquadLeaderRank(Infinity).ok, false);
  assert.equal(rt.setSquadLeaderRank(1.5).ok, false);
  assert.equal(rt.setSquadLeaderRank(9).ok, false);
  assert.equal(rt.syncMember({ key: 'ok', distanceM: NaN }).ok, false);
  assert.equal(rt.syncMember({ key: 'ok', distanceM: Infinity }).ok, false);
  assert.equal(rt.syncMember({ key: 'ok', distanceM: -1 }).ok, false);
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);

  for (let i = 0; i < 12; i += 1) {
    rt.setFormation(SQUAD_LEADER_FORMATION_IDS[i % SQUAD_LEADER_FORMATION_IDS.length]);
  }
  const snap = rt.getSnapshot();
  assert.equal(snap.commandLog.length, 5);
  assertDeepFrozen(snap);
});

test('mounts panel with 3 tabs, textContent-safe XSS handling, interactions, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createSquadLeaderTacticsRuntime({ rank: 2 });

  const mounted = mountSquadLeaderTacticsPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(mounted), true);
  assert.equal(mounted.el.dataset.parityFeature, 'squad-leader-tactics');
  assert.equal(container.children.length, 1);

  const tabTactics = findByData(mounted.el, 'tab', 'tactics');
  const tabRange = findByData(mounted.el, 'tab', 'range');
  const tabLog = findByData(mounted.el, 'tab', 'log');
  assert.equal(tabTactics.textContent, 'Tactics & Auras');
  assert.equal(tabRange.textContent, 'Group Range');
  assert.equal(tabLog.textContent, 'Command Log');

  // Switch tabs
  tabRange.dispatchEvent('click');
  assert.equal(mounted.el.dataset.activeTab, 'range');
  assert.equal(findByData(mounted.el, 'panel', 'range').hidden, false);
  assert.equal(findByData(mounted.el, 'panel', 'tactics').hidden, true);

  // Sync member with XSS payload — must stay literal textContent, no injected elements
  const xssName = '<img src=x onerror=alert(1)>';
  rt.syncMember({ key: 'xss1', name: xssName, distanceM: 12 });
  const membersList = findByData(mounted.el, 'role', 'members-list');
  assert.ok(membersList.textContent.includes(xssName));
  assert.equal(findAll(membersList, (n) => n.tagName === 'IMG').length, 0);

  // Trigger command activation button
  tabTactics.dispatchEvent('click');
  const rallyBtn = findAll(
    mounted.el,
    (n) => n.dataset?.action === 'activate-command' && n.dataset?.commandId === 'rally',
  )[0];
  rallyBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeCommands.length, 1);

  // Command log tab reflects event
  tabLog.dispatchEvent('click');
  const logList = findByData(mounted.el, 'role', 'log-list');
  assert.ok(logList.children.length > 0);

  // Idempotent destroy removes element and detaches subscriber
  mounted.destroy();
  mounted.destroy();
  assert.equal(container.children.length, 0);
  rt.setFormation('circle');
  assert.equal(mounted.el.dataset.activeTab, 'log');
});

test('static purity, browser safety, zero unsafe DOM sinks, and branding checks', () => {
  const runtimeSrc = readFileSync(
    new URL('../lib/parity/live-squad-leader-tactics.js', import.meta.url),
    'utf8',
  );
  const panelSrc = readFileSync(
    new URL('../public/parity-squad-leader-tactics.js', import.meta.url),
    'utf8',
  );
  const testSrc = readFileSync(new URL(import.meta.url), 'utf8');

  const nodeOnlyHits = [
    ...scanNodeOnlyUsage(runtimeSrc, 'lib/parity/live-squad-leader-tactics.js'),
    ...scanNodeOnlyUsage(panelSrc, 'public/parity-squad-leader-tactics.js'),
  ];
  assert.deepEqual(nodeOnlyHits, [], `Unexpected Node-only usage: ${JSON.stringify(nodeOnlyHits)}`);

  const forbiddenNodeWord = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const forbiddenBrand = new RegExp(`${'leg' + 'ends'}|${'ledg' + 'end'}`, 'i');
  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;

  for (const [name, src] of [
    ['runtime', runtimeSrc],
    ['panel', panelSrc],
  ]) {
    assert.equal(/\bnode:/.test(src), false, `${name} must not import node:*`);
    assert.equal(forbiddenNodeWord.test(src), false, `${name} must not reference Node binary class`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${name} must not call Math.random`);
    assert.equal(/\bDate\.now\s*\(/.test(src), false, `${name} must not call Date.now`);
    assert.equal(unsafeSinkRe.test(src), false, `${name} must not use unsafe sinks`);
    assert.equal(forbiddenBrand.test(src), false, `${name} must obey SWG Source branding`);
  }

  assert.equal(forbiddenBrand.test(testSrc), false, 'test file must obey SWG Source branding');
});

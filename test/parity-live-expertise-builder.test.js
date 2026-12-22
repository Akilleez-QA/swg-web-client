import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import {
  SWG_EXPERTISE_DEFAULTS,
  SWG_PROFESSION_TRACKS,
  SWG_DEFAULT_EXPERTISE_TREES,
  createExpertiseBuilderRuntime,
  getLevelFromXp,
  getRoadmapSkillPointsForLevel,
  getXpForLevel,
} from '../lib/parity/live-expertise-builder.js';
import { SWG_ROADMAP_CONSTANTS } from '../lib/parity/ui-mediators-space-custom.js';
import { encodeExpertiseRequestMessage } from '../lib/parity/client-misc-messages.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeSetCurrentWorkingSkill,
  encodeSetProfessionTemplate,
} from '../lib/parity/controller-wave5.js';
import { mountExpertiseBuilderPanel } from '../public/parity-expertise-builder.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class BufWriter {
  chunks = [];
  u8(v) {
    this.chunks.push(Buffer.of(v & 0xff));
    return this;
  }
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatLE(v);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(v));
    this.chunks.push(b);
    return this;
  }
  tag(ascii) {
    this.chunks.push(Buffer.from(ascii, 'ascii'));
    return this;
  }
  text(s) {
    const bytes = Buffer.from(s, 'utf8');
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  wide(s) {
    const bytes = Buffer.from(s, 'utf16le');
    this.u32(bytes.length / 2);
    this.chunks.push(bytes);
    return this;
  }
  bytes(buf) {
    this.chunks.push(Buffer.from(buf));
    return this;
  }
  header(name, memberCount) {
    return this.u16(memberCount).u32(opcode(name));
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function wrapController(controllerId, receiverId, payload) {
  return Buffer.concat([
    new BufWriter()
      .header('ObjControllerMessage', 5)
      .u32(0x23)
      .u32(controllerId)
      .id(receiverId)
      .u32(0)
      .build(),
    payload,
  ]);
}

function buildBaselinesPacket(targetId, wireTag, packageId, payloadBuf) {
  return new BufWriter()
    .header('BaselinesMessage', 5)
    .id(targetId)
    .tag(wireTag)
    .u8(packageId)
    .u32(payloadBuf.length)
    .bytes(payloadBuf)
    .build();
}

function buildDeltasPacket(targetId, wireTag, packageId, payloadBuf) {
  return new BufWriter()
    .header('DeltasMessage', 5)
    .id(targetId)
    .tag(wireTag)
    .u8(packageId)
    .u32(payloadBuf.length)
    .bytes(payloadBuf)
    .build();
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected nested object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeMockDocument() {
  let activeListenerCount = 0;

  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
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
    addEventListener(type, fn) {
      let list = this._listeners.get(type);
      if (!list) {
        list = [];
        this._listeners.set(type, list);
      }
      list.push(fn);
      activeListenerCount += 1;
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) {
        list.splice(idx, 1);
        activeListenerCount -= 1;
      }
    }
    dispatch(type, event = {}) {
      const list = this._listeners.get(type);
      if (!list) return;
      for (const fn of [...list]) {
        fn({ type, target: this, currentTarget: this, preventDefault() {}, ...event });
      }
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
    getListenerCount() {
      return activeListenerCount;
    },
  };
}

function collectNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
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

test('runtime API contract, 9 profession tracks, and deterministic XP curve', () => {
  assert.equal(SWG_PROFESSION_TRACKS.length, SWG_ROADMAP_CONSTANTS.numProfessions);
  assert.equal(SWG_EXPERTISE_DEFAULTS.maxSkillPoints, 45);
  assert.ok(SWG_DEFAULT_EXPERTISE_TREES.length >= 6);

  const rt = createExpertiseBuilderRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(Object.keys(rt).sort(), [
    'allocateRank',
    'applyMessage',
    'applyPacket',
    'commitPlan',
    'deallocateRank',
    'getSnapshot',
    'reset',
    'resetTree',
    'selectTree',
    'setPlannedLevel',
    'setRoadmapTrack',
    'subscribe',
  ]);

  assert.equal(getXpForLevel(1), 0);
  let prev = -1;
  for (let lv = 1; lv <= 90; lv += 1) {
    const xp = getXpForLevel(lv);
    assert.ok(Number.isFinite(xp) && xp > prev, `XP curve must strictly increase at lv ${lv}`);
    assert.equal(getLevelFromXp(xp), lv);
    prev = xp;
  }
  assert.equal(getLevelFromXp(-100), 1);
  assert.equal(getLevelFromXp(NaN), 1);
  assert.equal(getLevelFromXp(1e12), 90);
  assert.equal(getRoadmapSkillPointsForLevel(1), 0);
  assert.equal(getRoadmapSkillPointsForLevel(9), 0);
  assert.ok(getRoadmapSkillPointsForLevel(50) > 0);
  assert.equal(getRoadmapSkillPointsForLevel(90), 45);
  assert.equal(getRoadmapSkillPointsForLevel(NaN), 0);
});

test('DAG prereq validation, multi-parent diamond, reverse-DAG dealloc guard, and cycle detection', () => {
  const rt = createExpertiseBuilderRuntime();

  // Tier 2 / 3 / 4 blocked until prereqs met.
  assert.equal(rt.allocateRank('bh_carbine_focus').code, 'prereq_unmet');
  assert.equal(rt.allocateRank('bh_mark_prey').code, 'prereq_unmet');
  assert.equal(rt.allocateRank('bh_relentless').code, 'prereq_unmet');

  // Allocate rank 1 of bh_precision_1 -> still unmet for bh_carbine_focus (needs minRank 2).
  assert.equal(rt.allocateRank('bh_precision_1').ok, true);
  assert.equal(rt.allocateRank('bh_carbine_focus').code, 'prereq_unmet');

  // Rank 2 unlocks bh_carbine_focus.
  assert.equal(rt.allocateRank('bh_precision_1').ok, true);
  assert.equal(rt.allocateRank('bh_carbine_focus').ok, true);
  assert.equal(rt.allocateRank('bh_carbine_focus').ok, true);

  // Diamond prereq bh_mark_prey still needs bh_ambush_tactics >= 1.
  assert.equal(rt.allocateRank('bh_mark_prey').code, 'prereq_unmet');
  assert.equal(rt.allocateRank('bh_armor_break_1').ok, true);
  assert.equal(rt.allocateRank('bh_armor_break_1').ok, true);
  assert.equal(rt.allocateRank('bh_ambush_tactics').ok, true);

  // Now diamond prereq satisfied; bh_mark_prey costs 2 pts/rank.
  const mark1 = rt.allocateRank('bh_mark_prey');
  assert.equal(mark1.ok, true);
  assert.equal(mark1.rank, 1);

  // Reverse-DAG safety: cannot drop bh_precision_1 below 2 while bh_carbine_focus is allocated.
  assert.equal(rt.deallocateRank('bh_precision_1').code, 'dependent_allocated');
  assert.equal(rt.deallocateRank('bh_ambush_tactics').code, 'dependent_allocated');

  // Can allocate bh_mark_prey rank 2 -> unlocks bh_relentless.
  assert.equal(rt.allocateRank('bh_mark_prey').ok, true);
  assert.equal(rt.allocateRank('bh_mark_prey').code, 'max_rank');
  assert.equal(rt.allocateRank('bh_relentless').ok, true);

  // Skill mod aggregation combines across allocated nodes.
  const snap = rt.getSnapshot();
  assert.equal(snap.skillMods.totals.weapon_precision, 10);
  assert.equal(snap.skillMods.totals.damage_bonus, 12);
  assert.equal(snap.skillMods.totals.movement_speed, 8);
  assert.equal(snap.skillMods.totals.critical_damage, 10);
  assertDeepFrozen(snap);

  // Cyclic custom DAG blocks allocation and commit.
  const cyclic = createExpertiseBuilderRuntime({
    trees: [{
      id: 'cycle_tree',
      label: 'Cycle',
      nodes: [
        { id: 'n_a', label: 'A', tier: 1, maxRank: 1, costPerRank: 1, prereqs: [{ nodeKey: 'n_b', minRank: 1 }] },
        { id: 'n_b', label: 'B', tier: 1, maxRank: 1, costPerRank: 1, prereqs: [{ nodeKey: 'n_a', minRank: 1 }] },
      ],
    }],
  });
  assert.equal(cyclic.getSnapshot().plan.hasCycle, true);
  assert.equal(cyclic.allocateRank('n_a').code, 'invalid_dag');
  assert.equal(cyclic.commitPlan().code, 'invalid_dag');
});

test('budget cap, level-gated cap, single-tree reset cross-tree guard, commit, and full reset', () => {
  const capped = createExpertiseBuilderRuntime({ maxSkillPoints: 3 });
  assert.equal(capped.allocateRank('bh_precision_1').ok, true);
  assert.equal(capped.allocateRank('bh_precision_1').ok, true);
  assert.equal(capped.allocateRank('bh_precision_1').ok, true);
  assert.equal(capped.allocateRank('bh_precision_1').code, 'insufficient_points');
  assert.equal(capped.getSnapshot().points.remaining, 0);

  // Enforce level-gated points.
  const gated = createExpertiseBuilderRuntime({ initialLevel: 5, enforceLevelPoints: true });
  assert.equal(gated.getSnapshot().points.enforcedCap, 0);
  assert.equal(gated.allocateRank('bh_precision_1').code, 'insufficient_points');
  assert.equal(gated.setPlannedLevel(30).ok, true);
  assert.ok(gated.getSnapshot().points.enforcedCap > 0);
  assert.equal(gated.allocateRank('bh_precision_1').ok, true);

  // Cross-tree dependency prevents resetting parent tree alone.
  const cross = createExpertiseBuilderRuntime({
    trees: [
      {
        id: 'tree_parent',
        label: 'Parent',
        nodes: [{ id: 'p_root', label: 'Root', tier: 1, maxRank: 1, costPerRank: 1, prereqs: [] }],
      },
      {
        id: 'tree_child',
        label: 'Child',
        nodes: [{ id: 'c_leaf', label: 'Leaf', tier: 2, maxRank: 1, costPerRank: 1, prereqs: [{ nodeKey: 'p_root', minRank: 1 }] }],
      },
    ],
  });
  assert.equal(cross.allocateRank('p_root').ok, true);
  assert.equal(cross.allocateRank('c_leaf').ok, true);
  assert.equal(cross.resetTree('tree_parent').code, 'dependent_allocated');
  assert.equal(cross.resetTree('tree_child').ok, true);
  assert.equal(cross.resetTree('tree_parent').ok, true);

  // Commit and full reset lifecycle.
  const rt = createExpertiseBuilderRuntime();
  rt.allocateRank('gen_endurance');
  rt.allocateRank('bh_precision_1');
  assert.equal(rt.getSnapshot().plan.dirty, true);
  const committed = rt.commitPlan();
  assert.equal(committed.ok, true);
  assert.equal(committed.commitCount, 1);
  assert.deepEqual(committed.addExpertisesList, ['bh_precision_1_r1', 'gen_endurance_r1']);
  assert.equal(rt.getSnapshot().plan.dirty, false);

  const r1 = rt.resetTree('all');
  assert.equal(r1.ok, true);
  assert.equal(r1.clearedPoints, 2);
  assert.equal(r1.resetCost, 20_000);
  assert.equal(rt.getSnapshot().points.spent, 0);

  const afterReset = rt.reset();
  assert.equal(afterReset.plan.commitCount, 0);
  assert.equal(afterReset.points.resetCount, 0);
  assert.equal(afterReset.points.resetCost, 10_000);
});

test('prototype-key, non-finite, malformed packet, and snapshot immutability guards', () => {
  const rt = createExpertiseBuilderRuntime();

  for (const badKey of ['__proto__', 'constructor', 'prototype', '', null, 42]) {
    assert.equal(rt.selectTree(badKey).ok, false);
    assert.equal(rt.allocateRank(badKey).ok, false);
    assert.equal(rt.deallocateRank(badKey).ok, false);
    assert.equal(rt.setRoadmapTrack(badKey).ok, false);
    if (badKey !== null) {
      assert.equal(rt.resetTree(badKey).ok, false);
    }
  }

  for (const badLevel of [NaN, Infinity, -Infinity, '90', null, {}]) {
    assert.equal(rt.setPlannedLevel(badLevel).code, 'invalid_level');
  }
  assert.equal(rt.setPlannedLevel(-50).plannedLevel, 1);
  assert.equal(rt.setPlannedLevel(999).plannedLevel, 90);

  assert.equal(rt.applyMessage(null).ok, false);
  assert.equal(rt.applyMessage([]).ok, false);
  assert.equal(rt.applyMessage({ type: '__proto__' }).ok, false);
  assert.equal(rt.applyMessage({ type: 'ExperienceUpdate', amount: NaN }).code, 'invalid_xp');
  assert.equal(rt.applyMessage({ type: 'ExperienceUpdate', delta: Infinity }).code, 'invalid_xp');
  assert.equal(rt.applyMessage({ type: 'CM_grantSkill', skillName: 'constructor' }).code, 'invalid_skill');
  assert.equal(rt.applyMessage({ type: 'RoadmapMilestone', key: 'prototype', target: 10 }).code, 'invalid_milestone');

  // Prototype keys in custom tree skillMods are stripped.
  const custom = createExpertiseBuilderRuntime({
    trees: [{
      id: 'safe_tree',
      label: 'Safe',
      nodes: [{
        id: 'safe_node',
        label: 'Safe Node',
        tier: 1,
        maxRank: 1,
        costPerRank: 1,
        skillMods: JSON.parse('{"__proto__":{"polluted":true},"damage_bonus":5,"bad":null}'),
      }],
    }],
  });
  custom.allocateRank('safe_node');
  assert.equal(({}).polluted, undefined);
  assert.equal(custom.getSnapshot().skillMods.totals.damage_bonus, 5);
  assert.deepEqual(Object.keys(custom.getSnapshot().skillMods.totals), ['damage_bonus']);

  // Malformed packets throw LoginError('protocol'); unknown opcodes return applied: false.
  assert.throws(() => rt.applyPacket('not-bytes'), LoginError);
  assert.throws(() => rt.applyPacket(new Uint8Array([1, 2, 3])), LoginError);
  assert.equal(rt.applyPacket(new Uint8Array(new ArrayBuffer(10))).applied, false);
  const truncObjCtrl = new BufWriter().header('ObjControllerMessage', 5).u32(0).build();
  assert.throws(() => rt.applyPacket(truncObjCtrl), LoginError);
  const truncBase = new BufWriter().header('BaselinesMessage', 5).u32(0).build();
  assert.throws(() => rt.applyPacket(truncBase), LoginError);

  const ab = new ArrayBuffer(12);
  const view = new Uint8Array(ab);
  structuredClone(ab, { transfer: [ab] }); // detaches ab deterministically
  assert.throws(() => rt.applyPacket(view), LoginError);

  // Subscribe & idempotent unsubscribe.
  let calls = 0;
  const unsub = rt.subscribe(() => { calls += 1; });
  rt.allocateRank('bh_precision_1');
  assert.equal(calls, 1);
  unsub();
  unsub();
  rt.allocateRank('bh_precision_1');
  assert.equal(calls, 1);

  assertDeepFrozen(rt.getSnapshot());
});

test('real wire codec integration: ExpertiseRequestMessage, CM_setProfessionTemplate/WorkingSkill, PLAY, CREO, CharacterSheet', () => {
  const rt = createExpertiseBuilderRuntime();

  // 1. ExpertiseRequestMessage wire bytes (clear + allocate valid chain + reject invalid/forbidden).
  const expPacket = encodeExpertiseRequestMessage({
    clearAllExpertisesFirst: true,
    addExpertisesList: ['bh_precision_1', 'bh_precision_1', 'bh_carbine_focus', '__proto__', 'unknown_node'],
  });
  const expRes = rt.applyPacket(expPacket);
  assert.equal(expRes.ok, true);
  assert.equal(expRes.applied, true);
  assert.deepEqual(expRes.added, ['bh_precision_1', 'bh_precision_1', 'bh_carbine_focus']);
  assert.equal(expRes.rejected.length, 2);
  assert.equal(rt.getSnapshot().points.spent, 3);

  // 2. ObjControllerMessage CM_setProfessionTemplate (1116) & CM_setCurrentWorkingSkill (1115).
  const profPacket = wrapController(
    CONTROLLER_WAVE5_CODES.CM_setProfessionTemplate,
    1001n,
    encodeSetProfessionTemplate({ text: 'jedi_1a' }),
  );
  const profRes = rt.applyPacket(profPacket);
  assert.equal(profRes.ok, true);
  assert.equal(rt.getSnapshot().activeTrackId, 'jedi');
  assert.equal(rt.getSnapshot().selectedTreeId, 'jedi_path');

  const workSkillPacket = wrapController(
    CONTROLLER_WAVE5_CODES.CM_setCurrentWorkingSkill,
    1001n,
    encodeSetCurrentWorkingSkill({ text: 'class_forcesensitive_phase1_01' }),
  );
  assert.equal(rt.applyPacket(workSkillPacket).applied, true);
  assert.equal(rt.getSnapshot().character.workingSkill, 'class_forcesensitive_phase1_01');

  // 3. PLAY (YALP) SHARED baseline (package 3) with skillTitle & skillTemplate.
  // Build exact PLAYER_SHARED_FIELDS baseline up to skillTemplate (12 fields: 0..11).
  // 0: complexity, 1: nameStringId, 2: objectName, 3: volume, 4: count,
  // 5: matchMakingCharacterProfileId, 6: matchMakingPersonalProfileId,
  // 7: skillTitle, 8: bornDate, 9: playedTime, 10: roleIconChoice, 11: skillTemplate
  const exactPlayPayload = new BufWriter()
    .u16(12)
    .f32(1.0)
    .text('tbl').u32(0).text('key')
    .wide('Player')
    .u32(1)
    .i32(0)
    .i32(0)
    .i32(0)
    .text('Grand Healer')
    .i32(1000)
    .u32(500)
    .i32(2)
    .text('medic_1a')
    .build();
  const playPkt = buildBaselinesPacket(42n, 'YALP', 3, exactPlayPayload);
  const playRes = rt.applyPacket(playPkt);
  assert.equal(playRes.applied, true);
  assert.equal(rt.getSnapshot().character.skillTitle, 'Grand Healer');
  assert.equal(rt.getSnapshot().activeTrackId, 'medic');

  // 4. CREO (OERC) CLIENT_SERVER (package 1) baseline & delta for skills set (field index 3).
  const creoBasePayload = new BufWriter()
    .u16(4)
    .i32(5000) // bankBalance
    .i32(2500) // cashBalance
    .u32(0).u32(1) // unmodifiedMaxAttributes empty vec (count, rev)
    .u32(2).u32(1) // skills set baseline (count=2, rev=1)
    .text('medic_novice')
    .text('medic_healing_01')
    .build();
  const creoBasePkt = buildBaselinesPacket(42n, 'OERC', 1, creoBasePayload);
  assert.equal(rt.applyPacket(creoBasePkt).applied, true);
  assert.deepEqual(rt.getSnapshot().character.skills, ['medic_healing_01', 'medic_novice']);

  const creoDeltaPayload = new BufWriter()
    .u16(1) // 1 changed field
    .u16(3) // fieldIndex 3 = skills
    .u32(2).u32(3) // count=2 ops, rev=3
    .u8(1).text('medic_healing_02') // SET_DELTA_CMDS.INSERT = 1
    .u8(0).text('medic_novice') // SET_DELTA_CMDS.ERASE = 0
    .build();
  const creoDeltaPkt = buildDeltasPacket(42n, 'OERC', 1, creoDeltaPayload);
  assert.equal(rt.applyPacket(creoDeltaPkt).applied, true);
  assert.deepEqual(rt.getSnapshot().character.skills, ['medic_healing_01', 'medic_healing_02']);

  // 5. CharacterSheetResponseMessage (memberCount = 12).
  const sheetPkt = new BufWriter()
    .header('CharacterSheetResponseMessage', 12)
    .i32(1234) // bornDate
    .i32(5678) // played
    .f32(1).f32(2).f32(3).text('tatooine')
    .f32(4).f32(5).f32(6).text('naboo')
    .f32(7).f32(8).f32(9).text('corellia')
    .text('Coronet')
    .wide('Han')
    .i32(3)
    .build();
  assert.equal(rt.applyPacket(sheetPkt).applied, true);
  assert.equal(rt.getSnapshot().character.sheet.citizensOf, 'Coronet');
  assert.equal(rt.getSnapshot().character.sheet.spouseName, 'Han');
  assert.equal(rt.getSnapshot().character.sheet.lotsUsed, 3);
});

test('mock-DOM mount, tab switching, allocate/reset/commit, XP bar, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const xssPayload = '<img src=x onerror=alert(1)>';
  const rt = createExpertiseBuilderRuntime({
    trees: [{
      id: 'xss_tree',
      label: xssPayload,
      nodes: [
        { id: 'xss_root', label: xssPayload, tier: 1, maxRank: 2, costPerRank: 1, skillMods: { damage_bonus: 4 } },
        { id: 'xss_child', label: 'Child Node', tier: 2, maxRank: 1, costPerRank: 1, prereqs: [{ nodeKey: 'xss_root', minRank: 2 }], skillMods: { damage_bonus: 6 } },
      ],
    }],
  });

  const panel = mountExpertiseBuilderPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'expertise-builder');
  assert.equal(container.children.length, 1);
  assert.equal(collectText(panel.el).includes(xssPayload), true);

  // Child allocate button is initially disabled (prereq unmet).
  const getAllocBtn = (nodeId) => collectNodes(panel.el, (n) => n.className === 'peb-btn-allocate' && n.dataset.nodeId === nodeId)[0];
  assert.equal(getAllocBtn('xss_child').disabled, true);

  // Allocate root twice via DOM clicks -> unlocks child.
  getAllocBtn('xss_root').dispatch('click');
  assert.equal(rt.getSnapshot().points.spent, 1);
  assert.equal(getAllocBtn('xss_child').disabled, true);
  getAllocBtn('xss_root').dispatch('click');
  assert.equal(getAllocBtn('xss_child').disabled, false);
  getAllocBtn('xss_child').dispatch('click');
  assert.equal(rt.getSnapshot().points.spent, 3);

  // Switch to Roadmap tab, set level 45, check XP bar & milestones.
  const roadmapTab = collectNodes(panel.el, (n) => n.dataset?.tab === 'roadmap')[0];
  roadmapTab.dispatch('click');
  const levelInput = collectNodes(panel.el, (n) => n.className === 'peb-level-input')[0];
  const levelBtn = collectNodes(panel.el, (n) => n.className === 'peb-btn-level')[0];
  levelInput.value = '45';
  levelBtn.dispatch('click');
  assert.equal(rt.getSnapshot().roadmap.plannedLevel, 45);
  const xpBar = collectNodes(panel.el, (n) => n.className === 'peb-xp-bar')[0];
  assert.equal(xpBar.getAttribute('role'), 'progressbar');
  assert.equal(xpBar.getAttribute('aria-valuenow'), '0');

  // Switch to Skill Mods tab, commit plan, verify aggregated skillMods and committed list.
  const modsTab = collectNodes(panel.el, (n) => n.dataset?.tab === 'skillmods')[0];
  modsTab.dispatch('click');
  assert.match(collectText(panel.el), /damage_bonus/);
  assert.match(collectText(panel.el), /\+14/);

  const commitBtn = collectNodes(panel.el, (n) => n.className === 'peb-btn-commit')[0];
  commitBtn.dispatch('click');
  assert.match(collectText(panel.el), /Committed Plan \(#1, 3 ranks\)/);
  assert.equal(rt.getSnapshot().plan.dirty, false);

  // Reset tree button clears allocated points.
  const resetTreeBtn = collectNodes(panel.el, (n) => n.className === 'peb-btn-reset-tree')[0];
  resetTreeBtn.dispatch('click');
  assert.equal(rt.getSnapshot().points.spent, 0);

  // Destroy detaches element, removes listeners, and is idempotent.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(doc.getListenerCount(), 0);
  // Safe no-op update after destroy.
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-expertise-builder.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-expertise-builder.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;
  const nodeImportRe = /from\s+['"]node:[^'"]+['"]/;
  const bufferRe = /\bBuffer\b/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI module must have zero unsafe HTML/eval sinks');
  assert.equal(nodeImportRe.test(libSrc), false, 'Runtime module must have zero node:* imports');
  assert.equal(nodeImportRe.test(uiSrc), false, 'UI module must have zero node:* imports');
  assert.equal(bufferRe.test(libSrc), false, 'Runtime module must not reference Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'UI module must not reference Buffer');
  assert.equal(hostPathRe.test(libSrc), false, 'Runtime module must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'UI module must not contain host paths');
});

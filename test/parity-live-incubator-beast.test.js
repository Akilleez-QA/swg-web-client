import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LoginError, opcode } from '../lib/login.js';
import { CM_CODES } from '../lib/parity/controller-messages.js';
import { encodeIncubatorCommit } from '../lib/parity/controller-wave4.js';
import { encodeIncubatorStart } from '../lib/parity/controller-wave5.js';
import { encodeIncubatorCancel } from '../lib/parity/controller-wave7.js';
import {
  createIncubatorBeastRuntime,
  ENZYME_SLOTS,
  INCUBATOR_LIMITS,
  INCUBATOR_SKILL_KEYS,
} from '../lib/parity/live-incubator-beast.js';
import { mountIncubatorBeastPanel } from '../public/parity-incubator-beast.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function wrapControllerPacket(controllerId, receiverId, payload) {
  const header = Buffer.allocUnsafe(26);
  header.writeUInt16LE(5, 0); // operandCount
  header.writeUInt32LE(opcode('ObjControllerMessage') >>> 0, 2);
  header.writeUInt32LE(0x23, 6); // flags
  header.writeUInt32LE(controllerId >>> 0, 10);
  header.writeBigInt64LE(BigInt(receiverId), 14);
  header.writeUInt32LE(0, 22); // tickCount
  return Buffer.concat([header, payload]);
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.hidden = false;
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
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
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
    addEventListener(event, fn) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(fn);
    }
    removeEventListener(event, fn) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(event) {
      const list = this.listeners.get(event);
      if (!list) return;
      for (const fn of [...list]) fn({ type: event, target: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    findOne(pred) {
      if (pred(this)) return this;
      for (const c of this.children) {
        const hit = c.findOne(pred);
        if (hit) return hit;
      }
      return null;
    }
    totalListenerCount() {
      let count = 0;
      for (const list of this.listeners.values()) count += list.length;
      for (const c of this.children) count += c.totalListenerCount();
      return count;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return doc;
}

test('3-stage incubator session progression, power drain, hatch, and reset', () => {
  const rt = createIncubatorBeastRuntime({ defaultSessionBudget: 8 });
  const initial = rt.getSnapshot();
  assert.equal(initial.session.status, 'idle');
  assert.equal(initial.session.active, false);
  assert.equal(initial.rosterCount, 0);

  // Cannot commit before session is active.
  assert.equal(rt.commitSession().code, 'no_active_session');

  const loaded = rt.loadSession({
    sessionNumber: 1,
    playerId: '1001',
    terminalId: '2002',
    powerGauge: 100,
    temperatureGauge: 50,
    nutrientGauge: 50,
    creatureTemplateName: 'object/mobile/beast_rancor.iff',
  });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.snapshot.session.sessionNumber, 1);

  // Cannot commit without DNA sample.
  assert.equal(rt.commitSession().code, 'missing_dna');

  rt.setDnaSlot('dna', {
    id: '3001',
    name: 'Rancor Sample',
    template: 'object/mobile/beast_rancor.iff',
    quality: 75,
    purity: 80,
    mutagen: 40,
    level: 10,
  });

  // Session 1 -> 2
  assert.equal(rt.allocateSkillPoints({ survival: 2, aggression: 3 }).ok, true);
  const s1 = rt.commitSession();
  assert.equal(s1.ok, true);
  assert.equal(s1.stage, 'advanced');
  assert.equal(s1.hatched, false);
  assert.equal(s1.sessionNumber, 2);
  assert.equal(s1.snapshot.session.powerGauge, 75);
  assert.equal(s1.snapshot.attributes.initial.survival, 2);
  assert.equal(s1.snapshot.attributes.initial.aggression, 3);
  assert.equal(s1.snapshot.attributes.usedBudget, 0);
  assert.ok(s1.snapshot.session.lastCommittedPacketBytes > 0);

  // Session 2 -> 3
  assert.equal(rt.allocateSkillPoints({ beastialResilience: 4, huntersInstinct: 4 }).ok, true);
  const s2 = rt.commitSession();
  assert.equal(s2.ok, true);
  assert.equal(s2.stage, 'advanced');
  assert.equal(s2.sessionNumber, 3);
  assert.equal(s2.snapshot.session.powerGauge, 50);

  // Session 3 -> hatched
  assert.equal(rt.allocateSkillPoints({ cunning: 3, intelligence: 2 }).ok, true);
  const s3 = rt.commitSession();
  assert.equal(s3.ok, true);
  assert.equal(s3.stage, 'hatched');
  assert.equal(s3.hatched, true);
  assert.ok(s3.beast);
  assert.equal(s3.beast.id, 'beast-1');
  assert.equal(s3.beast.skills.survival, 2);
  assert.equal(s3.beast.skills.aggression, 3);
  assert.equal(s3.beast.skills.beastialResilience, 4);
  assert.equal(s3.beast.skills.huntersInstinct, 4);
  assert.equal(s3.beast.skills.cunning, 3);
  assert.equal(s3.beast.skills.intelligence, 2);
  assert.equal(s3.snapshot.rosterCount, 1);
  assert.equal(s3.snapshot.selectedBeastId, 'beast-1');
  assert.equal(s3.snapshot.session.status, 'hatched');
  assert.equal(s3.snapshot.history.length, 3);

  // Reset restores clean idle state
  const resetSnap = rt.reset();
  assert.equal(resetSnap.session.status, 'idle');
  assert.equal(resetSnap.rosterCount, 0);
  assert.equal(resetSnap.slots.dna, null);
  assert.equal(resetSnap.history.length, 0);
});

test('DNA and enzyme slot purity/mutagen/quality math and slot clearing', () => {
  const rt = createIncubatorBeastRuntime();
  rt.loadSession({ sessionNumber: 1, temperatureGauge: 50, nutrientGauge: 50 });

  assert.equal(rt.getSnapshot().metrics.quality, 0);
  assert.equal(rt.getSnapshot().metrics.purity, 0);
  assert.equal(rt.getSnapshot().metrics.mutagen, 0);

  rt.setDnaSlot('primary', { id: '10', name: 'Dna', quality: 80, purity: 90, mutagen: 30, level: 5 });
  for (const slot of ENZYME_SLOTS) {
    const res = rt.setEnzymeSlot(slot, {
      id: slot === 'hydrolase' ? '11' : slot === 'isomerase' ? '12' : '13',
      type: slot,
      quality: 60,
      purity: 70,
      mutagen: 15,
      colorIndex: slot === 'lyase' ? 7 : undefined,
      statBonus: slot === 'isomerase' ? { cunning: 2 } : undefined,
    });
    assert.equal(res.ok, true);
  }

  const snap = rt.getSnapshot();
  // Weighted quality: (80*40 + 60*20 + 60*20 + 60*20) / 100 = 68
  assert.equal(snap.metrics.quality, 68);
  // Mutagen: dna 30 + floor(45/3)=15 + gaugeDrift 0 = 45
  assert.equal(snap.metrics.mutagen, 45);
  // Purity: floor((90*40 + 70*25 + 70*20 + 70*15)/100)=78 - floor(45/5)=9 => 69
  assert.equal(snap.metrics.purity, 69);
  assert.equal(snap.attributes.enzymeBonus.cunning, 2);
  assert.equal(snap.mutation.predictedStats.colorIndex, 7);

  // Temperature & nutrient drift increases mutagen deterministically.
  rt.loadSession({ sessionNumber: 1, temperatureGauge: 90, nutrientGauge: 10 });
  const drifted = rt.getSnapshot();
  assert.equal(drifted.metrics.gaugeDelta, 80);
  assert.equal(drifted.metrics.mutagen, 45 + 8);

  // Enzyme slot mismatch & clearing
  assert.equal(rt.setEnzymeSlot('hydrolase', { type: 'lyase', quality: 50 }).code, 'enzyme_slot_mismatch');
  assert.equal(rt.setEnzymeSlot('lyase', null).ok, true);
  assert.equal(rt.getSnapshot().slots.lyase, null);
  assert.equal(rt.setDnaSlot('dna', null).ok, true);
  assert.equal(rt.getSnapshot().slots.dna, null);
});

test('mutation tier evaluation spans all 5 deterministic tiers', () => {
  const cases = [
    { dna: { quality: 20, purity: 20, mutagen: 0 }, expectedTier: 0, expectedCode: 'standard' },
    { dna: { quality: 40, purity: 40, mutagen: 20 }, expectedTier: 1, expectedCode: 'minor' },
    { dna: { quality: 60, purity: 60, mutagen: 45 }, expectedTier: 2, expectedCode: 'rare' },
    { dna: { quality: 80, purity: 80, mutagen: 70 }, expectedTier: 3, expectedCode: 'apex' },
    { dna: { quality: 100, purity: 100, mutagen: 100 }, expectedTier: 4, expectedCode: 'mythic' },
  ];

  for (const c of cases) {
    const rt = createIncubatorBeastRuntime();
    rt.loadSession({ sessionNumber: 1, temperatureGauge: 50, nutrientGauge: 50 });
    rt.setDnaSlot('dna', { id: '50', name: 'Test DNA', ...c.dna });
    const mut = rt.getSnapshot().mutation;
    assert.equal(mut.tier, c.expectedTier, `tier mismatch for mutagen=${c.dna.mutagen}`);
    assert.equal(mut.code, c.expectedCode);
    assert.ok(mut.chancePct >= 0 && mut.chancePct <= 95);
  }
});

test('strict skill budget enforcement, aliases, and duplicate alias rejection', () => {
  const rt = createIncubatorBeastRuntime({ defaultSessionBudget: 6 });
  rt.loadSession({ sessionNumber: 1 });

  // Aliases map to canonical SWG attributes.
  assert.equal(rt.allocateSkillPoints({ beast: 2, hunter: 1 }).ok, true);
  assert.equal(rt.getSnapshot().attributes.allocated.beastialResilience, 2);
  assert.equal(rt.getSnapshot().attributes.allocated.huntersInstinct, 1);
  assert.equal(rt.getSnapshot().attributes.remainingBudget, 3);

  // Duplicate canonical target in same call rejected.
  assert.equal(rt.allocateSkillPoints({ beast: 1, fortitude: 1 }).code, 'duplicate_attribute');

  // Exceeding budget rejected without mutating state.
  const over = rt.allocateSkillPoints({ survival: 4 });
  assert.equal(over.ok, false);
  assert.equal(over.code, 'budget_exceeded');
  assert.equal(rt.getSnapshot().attributes.allocated.survival, 0);
  assert.equal(rt.getSnapshot().attributes.remainingBudget, 3);

  // Negative, float, NaN, Infinity, unknown attribute rejected.
  assert.equal(rt.allocateSkillPoints({ survival: -1 }).code, 'invalid_points');
  assert.equal(rt.allocateSkillPoints({ survival: 1.5 }).code, 'invalid_points');
  assert.equal(rt.allocateSkillPoints({ survival: Number.NaN }).code, 'invalid_points');
  assert.equal(rt.allocateSkillPoints({ survival: Number.POSITIVE_INFINITY }).code, 'invalid_points');
  assert.equal(rt.allocateSkillPoints({ bogusStat: 1 }).code, 'invalid_attribute');
});

test('roster cap, selection, safe rename validation, and gauge updates', () => {
  const rt = createIncubatorBeastRuntime({ maxRosterSize: 2 });

  function hatchOne(name) {
    rt.loadSession({ sessionNumber: 1, powerGauge: 100 });
    rt.setDnaSlot('dna', { id: '77', name, quality: 70, purity: 75, mutagen: 35 });
    assert.equal(rt.commitSession().ok, true);
    assert.equal(rt.commitSession().ok, true);
    return rt.commitSession();
  }

  const h1 = hatchOne('Alpha Beast');
  assert.equal(h1.ok, true);
  const h2 = hatchOne('Beta Beast');
  assert.equal(h2.ok, true);
  assert.equal(rt.getSnapshot().rosterCount, 2);

  // Third hatch blocked by maxRosterSize cap.
  const h3 = hatchOne('Gamma Beast');
  assert.equal(h3.ok, false);
  assert.equal(h3.code, 'roster_full');
  assert.equal(rt.getSnapshot().rosterCount, 2);

  // Selection and rename validation.
  assert.equal(rt.selectBeast('beast-1').ok, true);
  assert.equal(rt.renameBeast('beast-1', "Krayt's Pride-1").ok, true);
  assert.equal(rt.getSnapshot().selectedBeast.name, "Krayt's Pride-1");
  assert.equal(rt.renameBeast('beast-1', '<script>alert(1)</script>').code, 'invalid_name');
  assert.equal(rt.renameBeast('beast-1', 'x').code, 'invalid_name');
  assert.equal(rt.renameBeast('beast-1', 'A'.repeat(40)).code, 'invalid_name');
  assert.equal(rt.renameBeast('beast-1', 'Bad\x00Name').code, 'invalid_name');
  assert.equal(rt.renameBeast('missing-id', 'Good Name').code, 'unknown_beast');

  // Gauge updates bounded and finite.
  const gRes = rt.applyMessage({
    type: 'BeastGaugeUpdate',
    beastId: 'beast-1',
    happiness: 120,
    hunger: -5,
    loyalty: 88,
  });
  assert.equal(gRes.ok, true);
  assert.equal(rt.getSnapshot().selectedBeast.gauges.happiness, 100);
  assert.equal(rt.getSnapshot().selectedBeast.gauges.hunger, 0);
  assert.equal(rt.getSnapshot().selectedBeast.gauges.loyalty, 88);
  assert.equal(
    rt.applyMessage({ type: 'BeastGaugeUpdate', beastId: 'beast-1', happiness: Number.NaN }).code,
    'invalid_message',
  );
});

test('applyPacket decodes real CM_incubatorStart/Commit/Cancel and pet toolbar slots', () => {
  const rt = createIncubatorBeastRuntime({ defaultSessionBudget: 12 });

  const startPayload = encodeIncubatorStart({
    sessionNumber: 1,
    playerId: '100',
    terminalId: '200',
    powerGauge: 90,
    initialPointsSurvival: 1,
    initialPointsBeastialResilience: 2,
    initialPointsCunning: 0,
    initialPointsIntelligence: 1,
    initialPointsAggression: 0,
    initialPointsHuntersInstinct: 0,
    temperatureGauge: 55,
    nutrientGauge: 45,
    initialCreatureColorIndex: 4,
    creatureTemplateName: 'object/mobile/beast_kimogila.iff',
  });
  const startRes = rt.applyPacket(wrapControllerPacket(605, '100', startPayload));
  assert.equal(startRes.ok, true);
  assert.equal(startRes.applied, true);
  assert.equal(rt.getSnapshot().session.terminalId, '200');
  assert.equal(rt.getSnapshot().attributes.initial.beastialResilience, 2);

  const commitPayload = encodeIncubatorCommit({
    committed: true,
    terminalId: '200',
    slot1Id: '501',
    slot2Id: '502',
    slot3Id: '503',
    slot4Id: '504',
    initialPointsSurvival: 1,
    initialPointsBeastialResilience: 2,
    initialPointsCunning: 0,
    initialPointsIntelligence: 1,
    initialPointsAggression: 0,
    initialPointsHuntersInstinct: 0,
    totalPointsSurvival: 3,
    totalPointsBeastialResilience: 4,
    totalPointsCunning: 1,
    totalPointsIntelligence: 1,
    totalPointsAggression: 2,
    totalPointsHuntersInstinct: 0,
    temperatureGauge: 50,
    nutrientGauge: 50,
    newCreatureColorIndex: 9,
  });
  const commitRes = rt.applyPacket(wrapControllerPacket(606, '100', commitPayload));
  assert.equal(commitRes.ok, true);
  assert.equal(commitRes.applied, true);
  assert.equal(rt.getSnapshot().session.sessionNumber, 2);
  assert.equal(rt.getSnapshot().attributes.initial.survival, 3);
  assert.equal(rt.getSnapshot().slots.dna.id, '501');
  assert.equal(rt.getSnapshot().slots.hydrolase.id, '502');

  // Complete session 2 & 3 to test pet toolbar gauge action.
  rt.commitSession();
  rt.commitSession();
  const petFeedRes = rt.applyPacket(wrapControllerPacket(CM_CODES.CM_petToolbarSlot0, '100', Buffer.alloc(0)));
  assert.equal(petFeedRes.ok, true);
  assert.equal(rt.getSnapshot().lastPetToolbarSlot, 0);
  assert.equal(rt.getSnapshot().selectedBeast.gauges.hunger, 90);

  // Cancel packet via CM_incubatorCancel (607).
  const cancelPayload = encodeIncubatorCancel({
    committed: false,
    terminalId: '200',
    slot1Id: '0',
    slot2Id: '0',
    slot3Id: '0',
    slot4Id: '0',
    initialPointsSurvival: 0,
    initialPointsBeastialResilience: 0,
    initialPointsCunning: 0,
    initialPointsIntelligence: 0,
    initialPointsAggression: 0,
    initialPointsHuntersInstinct: 0,
    totalPointsSurvival: 0,
    totalPointsBeastialResilience: 0,
    totalPointsCunning: 0,
    totalPointsIntelligence: 0,
    totalPointsAggression: 0,
    totalPointsHuntersInstinct: 0,
    temperatureGauge: 0,
    nutrientGauge: 0,
    newCreatureColorIndex: 0,
  });
  rt.loadSession({ sessionNumber: 1 });
  const cancelRes = rt.applyPacket(wrapControllerPacket(607, '100', cancelPayload));
  assert.equal(cancelRes.ok, true);
  assert.equal(rt.getSnapshot().session.status, 'cancelled');

  // Malformed/short packets throw LoginError('protocol').
  assert.throws(() => rt.applyPacket(new Uint8Array([1, 2, 3])), LoginError);
  assert.throws(() => rt.applyPacket('not-bytes'), LoginError);
});

test('prototype pollution rejection and deep snapshot immutability', () => {
  const rt = createIncubatorBeastRuntime();
  const protoObj = Object.defineProperty({}, '__proto__', { value: { polluted: true }, enumerable: true });
  assert.equal(rt.loadSession(protoObj).code, 'invalid_config');
  assert.equal(rt.setDnaSlot('__proto__', { quality: 50 }).code, 'invalid_slot');
  assert.equal(rt.setEnzymeSlot('constructor', { quality: 50 }).code, 'invalid_slot');
  assert.equal(rt.setDnaSlot('dna', protoObj).code, 'invalid_dna');
  assert.equal(rt.setEnzymeSlot('hydrolase', protoObj).code, 'invalid_enzyme');
  assert.equal(rt.applyMessage(protoObj).code, 'invalid_message');

  rt.loadSession({ sessionNumber: 1 });
  const allocProto = Object.defineProperty({ survival: 1 }, 'prototype', { value: 99, enumerable: true });
  assert.equal(rt.allocateSkillPoints(allocProto).code, 'invalid_allocation');
  assert.equal(rt.selectBeast('__proto__').code, 'unknown_beast');
  assert.equal(rt.renameBeast('constructor', 'Valid Name').code, 'unknown_beast');

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.session), true);
  assert.equal(Object.isFrozen(snap.slots), true);
  assert.equal(Object.isFrozen(snap.attributes), true);
  assert.equal(Object.isFrozen(snap.attributes.total), true);
  assert.equal(Object.isFrozen(snap.metrics), true);
  assert.equal(Object.isFrozen(snap.mutation), true);
  assert.equal(Object.isFrozen(snap.roster), true);
  assert.equal(INCUBATOR_SKILL_KEYS.length, 6);
  assert.equal(INCUBATOR_LIMITS.maxSession, 3);
});

test('mountIncubatorBeastPanel renders 4 tabs, handles controls, stays XSS-safe, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createIncubatorBeastRuntime({ defaultSessionBudget: 4 });
  rt.loadSession({ sessionNumber: 1, powerGauge: 100 });
  rt.setDnaSlot('dna', {
    id: '900',
    name: '<img src=x onerror=alert(1)>',
    quality: 80,
    purity: 80,
    mutagen: 70,
  });

  const handle = mountIncubatorBeastPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(handle), true);
  assert.equal(handle.el.dataset.parityFeature, 'incubator-beast');

  // Verify 4 tabs and switching.
  const tabs = handle.el.findAll((n) => n.dataset?.tab);
  assert.equal(tabs.length, 4);
  const attrTab = tabs.find((t) => t.dataset.tab === 'attributes');
  attrTab.dispatch('click');
  const attrPanel = handle.el.findOne((n) => n.dataset?.tabpanel === 'attributes');
  const incPanel = handle.el.findOne((n) => n.dataset?.tabpanel === 'incubator');
  assert.equal(attrPanel.hidden, false);
  assert.equal(incPanel.hidden, true);

  // XSS safety: DNA label rendered strictly as textContent; no <img> element exists.
  const imgNode = handle.el.findOne((n) => n.tagName === 'IMG');
  assert.equal(imgNode, null);
  const dnaRow = handle.el.findOne((n) => n.dataset?.slot === 'dna');
  assert.ok(dnaRow.textContent.includes('<img src=x onerror=alert(1)>'));

  // '+' and '-' attribute buttons update runtime budget.
  const incBtn = handle.el.findOne((n) => n.dataset?.attr === 'survival' && n.dataset?.op === 'inc');
  incBtn.dispatch('click');
  assert.equal(rt.getSnapshot().attributes.allocated.survival, 1);
  const decBtn = handle.el.findOne((n) => n.dataset?.attr === 'survival' && n.dataset?.op === 'dec');
  decBtn.dispatch('click');
  assert.equal(rt.getSnapshot().attributes.allocated.survival, 0);

  // Commit through all 3 sessions via button.
  const commitBtn = handle.el.findOne((n) => n.dataset?.action === 'commit');
  commitBtn.dispatch('click');
  commitBtn.dispatch('click');
  commitBtn.dispatch('click');
  assert.equal(rt.getSnapshot().rosterCount, 1);

  // Rename via UI.
  const renameInput = handle.el.findOne((n) => n.dataset?.field === 'rename');
  const renameBtn = handle.el.findOne((n) => n.dataset?.action === 'rename');
  renameInput.value = 'Starclaw';
  renameBtn.dispatch('click');
  assert.equal(rt.getSnapshot().selectedBeast.name, 'Starclaw');

  // Reset via UI.
  const resetBtn = handle.el.findOne((n) => n.dataset?.action === 'reset');
  resetBtn.dispatch('click');
  assert.equal(rt.getSnapshot().rosterCount, 0);

  // Idempotent destroy removes element and listeners.
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
});

test('static hygiene and unsafe-sink audit for incubator-beast modules', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bMath\.random\s*\(/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  for (const rel of ['public/parity-incubator-beast.js', 'lib/parity/live-incubator-beast.js']) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
  }
});

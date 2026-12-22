import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LoginError } from '../lib/login.js';
import { CM_CODES, OBJ_CONTROLLER_MESSAGE_OPCODE } from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE2_CODES,
  encodeCyberneticsChangeRequest,
  encodeCyberneticsOpen,
} from '../lib/parity/controller-wave2.js';
import { SWG_CYBERNETIC_SLOTS } from '../lib/parity/ui-mediators-space-custom.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  CYBERNETICS_CHANGE_TYPES,
  CYBERNETICS_CONTROLLER_CODES,
  CYBERNETICS_CORE_SLOTS,
  CYBERNETICS_OPEN_TYPES,
  CYBERNETICS_SLOTS,
  CYBERNETICS_SLOT_META,
  DEFAULT_CYBERNETICS_LIMITS,
  createCyberneticsImplantsRuntime,
} from '../lib/parity/live-cybernetics-implants.js';
import { mountCyberneticsImplantsPanel } from '../public/parity-cybernetics-implants.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeObjControllerPacket(controllerId, payloadBytes, { flags = 0, targetId = 1001n, value = 0 } = {}) {
  const payload = payloadBytes instanceof Uint8Array ? payloadBytes : new Uint8Array(0);
  const out = new Uint8Array(26 + payload.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 5, true);
  dv.setUint32(2, OBJ_CONTROLLER_MESSAGE_OPCODE, true);
  dv.setUint32(6, flags, true);
  dv.setUint32(10, controllerId, true);
  dv.setBigInt64(14, BigInt(targetId), true);
  dv.setFloat32(22, value, true);
  out.set(payload, 26);
  return out;
}

function makeNpcChangeRequestPayload(changeType, cyberneticPiece, target) {
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, changeType, true);
  dv.setBigInt64(4, BigInt(cyberneticPiece), true);
  dv.setBigInt64(12, BigInt(target), true);
  return out;
}

function assertDeepFrozen(value, seen = new WeakSet(), path = 'root') {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Reflect.ownKeys(value)) {
    assertDeepFrozen(value[key], seen, `${path}.${String(key)}`);
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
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
    if (idx !== -1) {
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

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }

  click() {
    if (this.disabled) return;
    for (const handler of [...(this.listeners.get('click') ?? [])]) {
      handler({ type: 'click', target: this });
    }
  }

  findAll(predicate, acc = []) {
    if (predicate(this)) acc.push(this);
    for (const child of this.children) child.findAll(predicate, acc);
    return acc;
  }

  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

test('cybernetics exports, CyberneticsModel integration, and slot metadata are aligned', () => {
  assert.equal(CYBERNETICS_CORE_SLOTS, SWG_CYBERNETIC_SLOTS);
  assert.equal(CYBERNETICS_SLOTS.includes('head'), true);
  for (const s of SWG_CYBERNETIC_SLOTS) {
    assert.equal(CYBERNETICS_SLOTS.includes(s), true);
  }
  assert.equal(CYBERNETICS_SLOT_META.length, CYBERNETICS_SLOTS.length);
  assert.equal(CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsOpen, CONTROLLER_WAVE2_CODES.CM_cyberneticsOpen);
  assert.equal(CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsChangeRequest, CONTROLLER_WAVE2_CODES.CM_cyberneticsChangeRequest);
  assert.equal(CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsChangeRequestToNPC, CM_CODES.CM_cyberneticsChangeRequestToNPC);
  assert.equal(CYBERNETICS_OPEN_TYPES.INSTALL, 0);
  assert.equal(CYBERNETICS_CHANGE_TYPES.REPAIR, 2);
  assert.ok(DEFAULT_CYBERNETICS_LIMITS.maxHistory > 0);

  const rt = createCyberneticsImplantsRuntime({ nowMs: () => 1_000 });
  assert.equal(Object.isFrozen(rt), true);

  // Install into core SWG slot using friendly alias 'left_arm' -> 'arm_left'.
  const armRes = rt.installImplant('left_arm', {
    key: 'cyb_arm_01',
    name: 'Servo Arm Mk I',
    isCybernetic: true,
    compatibleSlots: ['left_arm', 'right_arm'],
    condition: 80,
    maxCondition: 100,
  });
  assert.equal(armRes.ok, true);
  assert.equal(armRes.slot, 'arm_left');
  assert.equal(armRes.command.type, 'cybernetic_install');

  // Install into extended 'head' slot.
  const headRes = rt.installImplant('head', {
    key: 'cyb_visor_01',
    name: 'Tactical Visor',
    isCybernetic: true,
    compatibleSlots: ['head'],
    condition: 50,
    maxCondition: 50,
  });
  assert.equal(headRes.ok, true);
  assert.equal(headRes.slot, 'head');

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.installedCount, 2);
  // CyberneticsModel tracks core slots only (arm_left), not extended head slot.
  assert.equal(snap.modelInstalled.length, 1);
  assert.equal(snap.modelInstalled[0].slot, 'arm_left');
  assert.equal(snap.modelInstalled[0].key, 'cyb_arm_01');
  assert.equal(snap.modelInstalled[0].condition.current, 80);
  assert.equal(snap.modelInstalled[0].condition.maximum, 100);
});

test('slot install, remove, alias, compatibility, and conflict rules', () => {
  const rt = createCyberneticsImplantsRuntime({ nowMs: () => 5_000 });

  assert.equal(rt.installImplant('chest', {
    key: 'cyb_torso_a',
    name: 'Chest Rig A',
    isCybernetic: true,
    compatibleSlots: ['torso'],
  }).ok, true);

  // Occupied slot conflict without replace: true.
  const occ = rt.installImplant('torso', {
    key: 'cyb_torso_b',
    name: 'Chest Rig B',
    isCybernetic: true,
  });
  assert.equal(occ.ok, false);
  assert.equal(occ.reason, 'slot_occupied');
  assert.equal(occ.existingKey, 'cyb_torso_a');

  // Duplicate implant conflict across different slot.
  const dup = rt.installImplant('right_leg', {
    key: 'cyb_torso_a',
    name: 'Chest Rig A',
    isCybernetic: true,
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'duplicate_implant');
  assert.equal(dup.conflictSlot, 'torso');

  // Incompatible slot.
  const incompat = rt.installImplant('left_leg', {
    key: 'cyb_hand_only',
    name: 'Grip Hand',
    isCybernetic: true,
    compatibleSlots: ['hand_left'],
  });
  assert.equal(incompat.ok, false);
  assert.equal(incompat.reason, 'incompatible_slot');

  // Non-cybernetic item rejected.
  const notCyb = rt.installImplant('left_leg', {
    key: 'boots_plain',
    name: 'Plain Boots',
    isCybernetic: false,
  });
  assert.equal(notCyb.ok, false);
  assert.equal(notCyb.reason, 'not_cybernetic');

  // Explicit replace succeeds.
  const rep = rt.installImplant('torso', {
    key: 'cyb_torso_b',
    name: 'Chest Rig B',
    isCybernetic: true,
    replace: true,
  });
  assert.equal(rep.ok, true);
  assert.equal(rep.replaced, true);
  assert.equal(rep.replacedKey, 'cyb_torso_a');

  // Remove succeeds and second remove returns slot_empty.
  const rem1 = rt.removeImplant('torso');
  assert.equal(rem1.ok, true);
  assert.equal(rem1.implantKey, 'cyb_torso_b');
  assert.equal(rem1.command.type, 'cybernetic_uninstall');

  const rem2 = rt.removeImplant('torso');
  assert.equal(rem2.ok, false);
  assert.equal(rem2.reason, 'slot_empty');
  assert.equal(rt.getSnapshot().installedCount, 0);
});

test('durability decay, repair cost math, destroyed multiplier, and credit enforcement', () => {
  const rt = createCyberneticsImplantsRuntime({
    nowMs: () => 10_000,
    repairCostPerPoint: 10,
    destroyedRepairMultiplier: 2,
    initialCredits: 1_000,
    enforceCredits: true,
  });

  rt.installImplant('right_arm', {
    key: 'cyb_cannon',
    name: 'Plasma Arm',
    condition: 60,
    maxCondition: 100,
  });

  // Partial repair: 20 * 10 = 200 cr.
  const r1 = rt.repairImplant('arm_right', 20);
  assert.equal(r1.ok, true);
  assert.equal(r1.previousCondition, 60);
  assert.equal(r1.condition, 80);
  assert.equal(r1.repaired, 20);
  assert.equal(r1.cost, 200);
  assert.equal(r1.credits, 800);
  assert.equal(r1.totalRepairSpent, 200);

  // Full repair: remaining 20 * 10 = 200 cr.
  const r2 = rt.repairImplant('arm_right');
  assert.equal(r2.ok, true);
  assert.equal(r2.condition, 100);
  assert.equal(r2.cost, 200);
  assert.equal(r2.credits, 600);

  // Already full.
  const rFull = rt.repairImplant('arm_right', 10);
  assert.equal(rFull.ok, false);
  assert.equal(rFull.reason, 'already_full');

  // Wear down to destroyed (0 condition).
  const wear = rt.applyMessage({ type: 'CyberneticsWear', slot: 'arm_right', amount: 150 });
  assert.equal(wear.ok, true);
  assert.equal(wear.condition, 0);
  assert.equal(rt.getSnapshot().destroyedCount, 1);

  // Full repair from destroyed would cost 100 * 10 * 2 = 2000 > 600 credits.
  const rNoCredits = rt.repairImplant('arm_right');
  assert.equal(rNoCredits.ok, false);
  assert.equal(rNoCredits.reason, 'insufficient_credits');
  assert.equal(rNoCredits.cost, 2000);

  // Partial repair from destroyed: 10 * 10 * 2 = 200 cr <= 600.
  const rRevive = rt.repairImplant('arm_right', 10);
  assert.equal(rRevive.ok, true);
  assert.equal(rRevive.wasDestroyed, true);
  assert.equal(rRevive.destroyed, false);
  assert.equal(rRevive.condition, 10);
  assert.equal(rRevive.cost, 200);
  assert.equal(rRevive.credits, 400);

  // Model condition stays synced after wear & repair.
  const modelEntry = rt.getSnapshot().modelInstalled.find((e) => e.slot === 'arm_right');
  assert.equal(modelEntry.condition.current, 10);
  assert.equal(modelEntry.destroyed, false);

  // Fee quote update.
  const fq = rt.setFeeQuote(250);
  assert.equal(fq.ok, true);
  assert.equal(rt.getSnapshot().feeQuote, 250);
});

test('implant active abilities, injectable clock cooldowns, and wear destruction', () => {
  let now = 100_000;
  const rt = createCyberneticsImplantsRuntime({ nowMs: () => now });

  rt.installImplant('left_leg', {
    key: 'cyb_leg_sprint',
    name: 'Kinetic Leg',
    condition: 10,
    maxCondition: 10,
    ability: {
      key: 'burst_sprint',
      name: 'Burst Sprint',
      cooldownMs: 5_000,
      conditionWear: 6,
    },
  });

  // First activation succeeds and decays condition 10 -> 4.
  const a1 = rt.triggerImplantAbility('leg_left');
  assert.equal(a1.ok, true);
  assert.equal(a1.abilityKey, 'burst_sprint');
  assert.equal(a1.activations, 1);
  assert.equal(a1.condition, 4);
  assert.equal(a1.remainingCooldownMs, 5_000);

  // Immediately re-triggering fails on cooldown.
  now += 2_000;
  const aCd = rt.triggerImplantAbility('leg_left');
  assert.equal(aCd.ok, false);
  assert.equal(aCd.reason, 'on_cooldown');
  assert.equal(aCd.remainingCooldownMs, 3_000);

  // Advance past cooldown -> succeeds and destroys implant (4 - 6 -> 0).
  now += 3_000;
  const a2 = rt.triggerImplantAbility('leg_left');
  assert.equal(a2.ok, true);
  assert.equal(a2.activations, 2);
  assert.equal(a2.condition, 0);
  assert.equal(a2.destroyed, true);

  // Even after cooldown expires, destroyed implant cannot trigger ability.
  now += 10_000;
  const aDead = rt.triggerImplantAbility('leg_left');
  assert.equal(aDead.ok, false);
  assert.equal(aDead.reason, 'implant_destroyed');

  // Repair restores ability usability.
  assert.equal(rt.repairImplant('leg_left', 5).ok, true);
  assert.equal(rt.triggerImplantAbility('leg_left').ok, true);
});

test('applyPacket decodes CM_cyberneticsOpen, CM_cyberneticsChangeRequest, NPC request, and object updates', () => {
  const rt = createCyberneticsImplantsRuntime({
    nowMs: () => 20_000,
    initialCatalog: [
      {
        key: 'cyb_arm_wire',
        objectId: '777',
        name: 'Wire Arm',
        compatibleSlots: ['arm_left'],
        condition: 40,
        maxCondition: 100,
      },
    ],
  });

  // CM_cyberneticsOpen (1201)
  const openPayload = encodeCyberneticsOpen({ openType: 0, npcId: '9999' });
  const openPkt = makeObjControllerPacket(CONTROLLER_WAVE2_CODES.CM_cyberneticsOpen, openPayload);
  const openRes = rt.applyPacket(openPkt);
  assert.equal(openRes.ok, true);
  assert.equal(openRes.applied, true);
  assert.equal(openRes.type, 'CM_cyberneticsOpen');
  assert.equal(rt.getSnapshot().terminal.open, true);
  assert.equal(rt.getSnapshot().terminal.npcId, '9999');

  // CM_cyberneticsChangeRequest (1202): install piece 777
  const installPayload = encodeCyberneticsChangeRequest({
    changeType: CYBERNETICS_CHANGE_TYPES.INSTALL,
    cyberneticPiece: '777',
    target: '9999',
  });
  const installPkt = makeObjControllerPacket(CONTROLLER_WAVE2_CODES.CM_cyberneticsChangeRequest, installPayload);
  const installRes = rt.applyPacket(installPkt);
  assert.equal(installRes.ok, true);
  assert.equal(installRes.applied, true);
  assert.equal(rt.getSnapshot().installedCount, 1);

  // TANO delta/baseline updates condition from maxHitPoints - damageTaken.
  const tanoRes = rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'TANO',
    wireTag: OBJECT_TAGS.TANO,
    objectId: '777',
    fields: { maxHitPoints: 100, damageTaken: 75 },
  });
  assert.equal(tanoRes.ok, true);
  assert.equal(tanoRes.condition, 25);

  // CREO baseline updates credits.
  const creoRes = rt.applyMessage({
    type: 'BaselinesMessage',
    objectType: 'CREO',
    wireTag: OBJECT_TAGS.CREO,
    fields: { cashBalance: 4_321 },
  });
  assert.equal(creoRes.ok, true);
  assert.equal(rt.getSnapshot().credits, 4_321);

  // CM_cyberneticsChangeRequestToNPC (1203): repair piece 777
  const npcRepairPkt = makeObjControllerPacket(
    CM_CODES.CM_cyberneticsChangeRequestToNPC,
    makeNpcChangeRequestPayload(CYBERNETICS_CHANGE_TYPES.REPAIR, 777n, 8888n),
  );
  const npcRes = rt.applyPacket(npcRepairPkt);
  assert.equal(npcRes.ok, true);
  assert.equal(npcRes.type, 'CM_cyberneticsChangeRequestToNPC');
  assert.equal(rt.getSnapshot().terminal.npcId, '8888');
  assert.equal(rt.getSnapshot().slots.find((s) => s.id === 'arm_left').implant.condition, 100);

  // Invalid / truncated packets throw LoginError('protocol').
  assert.throws(() => rt.applyPacket('not-bytes'), LoginError);
  assert.throws(() => rt.applyPacket(new Uint8Array(3)), LoginError);
  assert.throws(
    () => rt.applyPacket(makeObjControllerPacket(CM_CODES.CM_cyberneticsChangeRequestToNPC, new Uint8Array(4))),
    LoginError,
  );
});

test('prototype-key guards, non-finite guards, bounded caps, and reset()', () => {
  const rt = createCyberneticsImplantsRuntime({
    nowMs: () => 1_000,
    limits: { maxHistory: 3, maxCatalog: 2, maxSubscribers: 2 },
  });

  // Prototype-key rejection.
  for (const bad of ['__proto__', 'constructor', 'prototype', ' __PROTO__ ']) {
    assert.equal(rt.selectSlot(bad).ok, false);
    assert.equal(rt.installImplant(bad, { key: 'safe_item' }).ok, false);
    assert.equal(rt.installImplant('torso', { key: bad }).ok, false);
    assert.equal(rt.removeImplant(bad).ok, false);
    assert.equal(rt.repairImplant(bad, 10).ok, false);
    assert.equal(rt.triggerImplantAbility(bad).ok, false);
  }

  // Non-finite numeric guards.
  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(rt.setFeeQuote(badNum).ok, false);
    assert.equal(rt.installImplant('torso', { key: 'nf_cond', condition: badNum }).ok, false);
    assert.equal(rt.installImplant('torso', { key: 'nf_max', maxCondition: badNum }).ok, false);
    assert.equal(rt.installImplant('torso', { key: 'nf_rate', repairCostPerPoint: badNum }).ok, false);
    assert.equal(rt.installImplant('torso', { key: 'nf_cd', ability: { key: 'ab', cooldownMs: badNum } }).ok, false);
  }

  // Non-plain object / sparse array rejected.
  class CustomImplant { key = 'cls_imp'; }
  assert.equal(rt.installImplant('torso', new CustomImplant()).ok, false);
  const sparse = [];
  sparse[1] = 'torso';
  assert.equal(rt.installImplant('torso', { key: 'sparse_imp', compatibleSlots: sparse }).ok, false);

  // Bounded history & catalog caps.
  rt.installImplant('torso', { key: 'c1', condition: 10, maxCondition: 100 });
  rt.installImplant('arm_left', { key: 'c2', condition: 20, maxCondition: 100 });
  rt.installImplant('arm_right', { key: 'c3', condition: 30, maxCondition: 100 });
  rt.setFeeQuote(100);
  rt.setFeeQuote(200);
  const snap = rt.getSnapshot();
  assert.equal(snap.history.length, 3);
  assert.equal(snap.catalog.length, 2);

  // Bounded subscriber cap.
  let countA = 0;
  let countB = 0;
  let countC = 0;
  const uA = rt.subscribe(() => { countA += 1; });
  const uB = rt.subscribe(() => { countB += 1; });
  const uC = rt.subscribe(() => { countC += 1; }); // over cap -> noop
  rt.setFeeQuote(300);
  assert.equal(countA, 1);
  assert.equal(countB, 1);
  assert.equal(countC, 0);

  // reset() clears installed state and notifies active subscribers.
  const resetSnap = rt.reset();
  assertDeepFrozen(resetSnap);
  assert.equal(resetSnap.installedCount, 0);
  assert.equal(resetSnap.feeQuote, 0);
  assert.equal(resetSnap.totalRepairSpent, 0);
  assert.equal(countA, 2);
  assert.equal(countB, 2);
  uA();
  uB();
  uC();
});

test('mountCyberneticsImplantsPanel mounts tabs, gauges, interactions, XSS safety, and idempotent destroy', () => {
  let now = 50_000;
  const xssName = '<img src=x onerror=alert(1)>';
  const rt = createCyberneticsImplantsRuntime({
    nowMs: () => now,
    initialImplants: [
      {
        slot: 'torso',
        key: 'cyb_xss',
        name: xssName,
        condition: 40,
        maxCondition: 80,
        ability: {
          key: 'shield_pulse',
          name: '<script>evil()</script>',
          cooldownMs: 3_000,
          conditionWear: 5,
        },
      },
    ],
  });

  const doc = new MockDocument();
  const container = doc.createElement('div');
  const panel = mountCyberneticsImplantsPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'cybernetics-implants');
  assert.equal(container.children.length, 1);

  // Verify 3 tabs exist.
  const tabBtns = panel.el.findAll((n) => n.dataset.tab);
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Slots', 'Install/Remove', 'Repair & Fees']);

  // XSS strings are rendered strictly as textContent on a span/button.
  const implantLabel = panel.el.findOne((n) => n.dataset.role === 'implant-name');
  assert.ok(implantLabel);
  assert.equal(implantLabel.textContent.includes(xssName), true);
  assert.equal(panel.el.findOne((n) => n.tagName === 'IMG'), null);
  assert.equal(panel.el.findOne((n) => n.tagName === 'SCRIPT'), null);

  // Durability gauge bar reflects 40/80 = 50%.
  const gauge = panel.el.findOne((n) => n.dataset.role === 'durability-gauge');
  assert.equal(gauge.getAttribute('aria-valuenow'), '40');
  assert.equal(gauge.getAttribute('aria-valuemax'), '80');
  const fill = gauge.findOne((n) => n.dataset.percent !== undefined);
  assert.equal(fill.style.width, '50%');

  // Trigger ability via button -> becomes disabled on cooldown.
  const abilBtn = panel.el.findOne((n) => n.dataset.role === 'ability-trigger-btn');
  assert.equal(abilBtn.disabled, false);
  abilBtn.click();
  const abilBtnAfter = panel.el.findOne((n) => n.dataset.role === 'ability-trigger-btn');
  assert.equal(abilBtnAfter.disabled, true);
  assert.equal(abilBtnAfter.textContent.includes('3.0s'), true);

  // Switch to Repair & Fees tab, repair partially, and update fee quote.
  tabBtns[2].click();
  assert.equal(panel.el.findOne((n) => n.dataset.tabpanel === 'repair').hidden, false);
  assert.equal(panel.el.findOne((n) => n.dataset.tabpanel === 'slots').hidden, true);

  const repairInput = panel.el.findOne((n) => n.dataset.role === 'repair-amount-input');
  repairInput.value = '15';
  panel.el.findOne((n) => n.dataset.role === 'repair-btn').click();
  assert.equal(rt.getSnapshot().slots.find((s) => s.id === 'torso').implant.condition, 50);

  const feeInput = panel.el.findOne((n) => n.dataset.role === 'fee-quote-input');
  feeInput.value = '420';
  panel.el.findOne((n) => n.dataset.role === 'set-fee-btn').click();
  assert.equal(rt.getSnapshot().feeQuote, 420);
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'fee-badge').textContent, 'Fee: 420 cr');

  // Switch to Install/Remove tab and remove implant.
  tabBtns[1].click();
  assert.equal(panel.el.findOne((n) => n.dataset.tabpanel === 'install').hidden, false);
  panel.el.findOne((n) => n.dataset.role === 'remove-btn').click();
  assert.equal(rt.getSnapshot().installedCount, 0);

  // Install new implant via form.
  panel.el.findOne((n) => n.dataset.role === 'implant-key-input').value = 'cyb_form_mk1';
  panel.el.findOne((n) => n.dataset.role === 'implant-name-input').value = 'Form Arm';
  panel.el.findOne((n) => n.dataset.role === 'install-btn').click();
  assert.equal(rt.getSnapshot().installedCount, 1);

  // Idempotent destroy removes listeners and detaches element.
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.totalListeners(), 0);
  assert.equal(container.children.length, 0);

  // Subsequent updates & runtime mutations are safe no-ops on destroyed panel.
  const countTextBefore = panel.el.findOne((n) => n.dataset.role === 'installed-count-badge').textContent;
  now += 5_000;
  rt.removeImplant('torso');
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'installed-count-badge').textContent, countTextBefore);
});

test('static checks: zero unsafe DOM sinks, zero Node-only deps, zero forbidden branding', () => {
  const runtimePath = join(REPO_ROOT, 'lib/parity/live-cybernetics-implants.js');
  const panelPath = join(REPO_ROOT, 'public/parity-cybernetics-implants.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-cybernetics-implants.test.js');

  const runtimeSrc = readFileSync(runtimePath, 'utf8');
  const panelSrc = readFileSync(panelPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(runtimeSrc), [], 'runtime must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(panelSrc), [], 'panel must have zero Node-only usage');

  const nodeImportRe = /(?:from|import\s*\()\s*['"]node:/;
  assert.equal(nodeImportRe.test(runtimeSrc), false, 'runtime must not import node builtins');
  assert.equal(/\bBuffer\b/.test(runtimeSrc), false, 'runtime must not reference Buffer');
  assert.equal(nodeImportRe.test(panelSrc), false, 'panel must not import node builtins');
  assert.equal(/\bBuffer\b/.test(panelSrc), false, 'panel must not reference Buffer');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*(?:=|\()|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(panelSrc), false, 'panel must contain zero unsafe DOM/code sinks');

  const bannedBrandRe = new RegExp('le' + 'gends', 'i');
  assert.equal(bannedBrandRe.test(runtimeSrc), false, 'runtime must not use banned branding');
  assert.equal(bannedBrandRe.test(panelSrc), false, 'panel must not use banned branding');
  assert.equal(bannedBrandRe.test(testSrc), false, 'test must not use banned branding');
});

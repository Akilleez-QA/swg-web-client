import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { opcode, LoginError } from '../lib/login.js';
import {
  BUFF_BUILDER_MAX_POINTS,
  createEntertainerMedicRuntime,
} from '../lib/parity/live-entertainer-medic.js';
import { mountEntertainerMedicPanel } from '../public/parity-entertainer-medic.js';
import {
  BUFF_BUILDER_ORIGIN,
  encodeBuffBuilderStartMessage,
  encodeBuffBuilderChangeMessage,
} from '../lib/parity/crafting-buff-messages.js';
import { encodeBuffBuilderChange } from '../lib/parity/controller-messages.js';
import {
  encodeImageDesignStart,
  encodeImageDesignChange,
} from '../lib/parity/controller-wave2.js';
import { encodeImageDesignerCancel } from '../lib/parity/controller-wave7.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function wrapController(controllerId, receiverId, payload) {
  const header = Buffer.alloc(26);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('ObjControllerMessage'), 2);
  header.writeUInt32LE(0x23, 6);
  header.writeUInt32LE(controllerId, 10);
  header.writeBigInt64LE(BigInt(receiverId), 14);
  header.writeUInt32LE(0, 22);
  return Buffer.concat([header, payload]);
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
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
      for (const child of this.children) child.findAll(pred, out);
      return out;
    }
    textAll() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const child of this.children) parts.push(child.textAll());
      return parts.join(' ');
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
    MockNode,
  };
}

test('BUFF_BUILDER_MAX_POINTS is 20 and point-cap enforcement blocks overflow cleanly', () => {
  assert.equal(BUFF_BUILDER_MAX_POINTS, 20);
  let now = 1000;
  const rt = createEntertainerMedicRuntime({ clock: () => now });

  // Toggle before session starts fails cleanly.
  const noSess = rt.toggleBuffStat('bm_strength', 4);
  assert.equal(noSess.ok, false);
  assert.equal(noSess.code, 'no_session');

  const start = rt.startBuffSession('500001');
  assert.equal(start.ok, true);
  assert.equal(start.pointsRemaining, 20);

  assert.equal(rt.toggleBuffStat('bm_strength', 8).pointsUsed, 8);
  assert.equal(rt.toggleBuffStat('bm_precision', 8).pointsUsed, 16);
  assert.equal(rt.toggleBuffStat('bm_agility', 4).pointsRemaining, 0);

  // Adding 1 more point over cap fails without mutating state.
  const overflow = rt.toggleBuffStat('bm_luck', 1);
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'point_cap_exceeded');
  assert.equal(rt.getSnapshot().buffBuilder.pointsUsed, 20);
  assert.equal(rt.getSnapshot().buffBuilder.components.length, 3);

  // Replacing an existing stat beyond cap also fails.
  const replaceOverflow = rt.toggleBuffStat('bm_agility', 6);
  assert.equal(replaceOverflow.ok, false);
  assert.equal(replaceOverflow.code, 'point_cap_exceeded');
  assert.equal(rt.getSnapshot().buffBuilder.pointsUsed, 20);

  // Toggle off frees points; re-add fits.
  const off = rt.toggleBuffStat('bm_precision', 8);
  assert.equal(off.ok, true);
  assert.equal(off.toggled, false);
  assert.equal(off.pointsUsed, 12);
  assert.equal(off.pointsRemaining, 8);

  const invalidPts = rt.toggleBuffStat('bm_luck', 0);
  assert.equal(invalidPts.ok, false);
  assert.equal(invalidPts.code, 'invalid_points');

  const reAdd = rt.toggleBuffStat('bm_luck', 8);
  assert.equal(reAdd.ok, true);
  assert.equal(reAdd.pointsUsed, 20);

  // Commit applies components to BuffDisplayModel.
  const committed = rt.commitBuffSession();
  assert.equal(committed.ok, true);
  assert.equal(committed.appliedCount, 3);
  const snap = rt.getSnapshot();
  assert.equal(snap.buffBuilder.active, false);
  assert.equal(snap.buffBuilder.accepted, true);
  assert.equal(snap.buffs.buffs.length, 3);

  // Cancel clears session state.
  rt.startBuffSession('500002');
  rt.toggleBuffStat('bm_stamina', 5);
  assert.equal(rt.cancelBuffSession().cancelled, true);
  assert.equal(rt.getSnapshot().buffBuilder.active, false);
  assert.equal(rt.getSnapshot().buffBuilder.components.length, 0);
});

test('real binary ObjControllerMessage BuffBuilder start/change/cancel packets drive runtime', () => {
  const rt = createEntertainerMedicRuntime({ clock: () => 2000 });

  const startPkt = encodeBuffBuilderStartMessage({
    bufferId: '100001',
    recipientId: '200002',
  });
  const startView = new Uint8Array(startPkt.length);
  startView.set(startPkt);
  const startRes = rt.applyPacket(startView);
  assert.equal(startRes.ok, true);
  assert.equal(startRes.applied, true);
  assert.equal(startRes.type, 'BuffBuilderStartMessage');
  assert.equal(rt.getSnapshot().buffBuilder.active, true);
  assert.equal(rt.getSnapshot().buffBuilder.recipientId, '200002');

  // Overflow packet is rejected without mutating session.
  const overPkt = encodeBuffBuilderChangeMessage({
    bufferId: '100001',
    recipientId: '200002',
    startingTime: 100,
    bufferRequiredCredits: 500,
    accepted: false,
    origin: BUFF_BUILDER_ORIGIN.O_BUFFER,
    components: [
      { name: 'bm_strength', count: 15, expertiseModifier: 1 },
      { name: 'bm_agility', count: 10, expertiseModifier: 0 },
    ],
  });
  const overRes = rt.applyPacket(overPkt);
  assert.equal(overRes.ok, false);
  assert.equal(overRes.code, 'point_cap_exceeded');
  assert.equal(rt.getSnapshot().buffBuilder.components.length, 0);

  // Accepted change within cap commits buffs into BuffDisplayModel.
  const okPkt = encodeBuffBuilderChangeMessage({
    bufferId: '100001',
    recipientId: '200002',
    startingTime: 120,
    bufferRequiredCredits: 1500,
    accepted: true,
    origin: BUFF_BUILDER_ORIGIN.O_RECIPIENT,
    components: [
      { name: 'bm_strength', count: 10, expertiseModifier: 2 },
      { name: 'bm_precision', count: 6, expertiseModifier: 1 },
    ],
  });
  const okRes = rt.applyPacket(okPkt);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.accepted, true);
  assert.equal(okRes.pointsUsed, 16);

  let snap = rt.getSnapshot();
  assert.equal(snap.buffBuilder.active, false);
  assert.equal(snap.buffBuilder.requiredCredits, 1500);
  assert.equal(snap.buffs.buffs.length, 2);

  // Cancel controller message (603) clears session.
  const cancelPkt = wrapController(
    603,
    '100001',
    encodeBuffBuilderChange({
      bufferId: '100001',
      recipientId: '200002',
      startingTime: 120,
      bufferRequiredCredits: 0,
      accepted: false,
      origin: 0,
      components: [],
    }),
  );
  const cancelRes = rt.applyPacket(cancelPkt);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.type, 'CM_buffBuilderCancel');
  snap = rt.getSnapshot();
  assert.equal(snap.buffBuilder.active, false);
  assert.equal(snap.buffBuilder.recipientId, null);

  // Truncated packet throws LoginError.
  assert.throws(() => rt.applyPacket(new Uint8Array([1, 2, 3])), LoginError);
});

test('real binary ObjControllerMessage ImageDesigner start/change/cancel packets and API work', () => {
  let now = 5000;
  const rt = createEntertainerMedicRuntime({ clock: () => now, designerId: '300001' });

  const startPkt = wrapController(
    570,
    '300001',
    encodeImageDesignStart({
      designerId: '300001',
      recipientId: '400001',
      terminalId: '500001',
      currentHoloEmote: 'sparkle',
    }),
  );
  assert.equal(rt.applyPacket(startPkt).type, 'CM_imageDesignerStart');
  assert.equal(rt.getSnapshot().imageDesigner.active, true);
  assert.equal(rt.getSnapshot().imageDesigner.holoEmote, 'sparkle');

  const changePkt = wrapController(
    568,
    '300001',
    encodeImageDesignChange({
      designerId: '300001',
      recipientId: '400001',
      terminalId: '500001',
      newHairSet: false,
      newHairAsset: '',
      hairCustomizationData: '',
      designType: 0,
      startingTime: 100,
      designerRequiredCredits: 250,
      recipientPaidCredits: 250,
      accepted: true,
      origin: 0,
      bodySkillMod: 0,
      faceSkillMod: 0,
      markingsSkillMod: 0,
      hairSkillMod: 0,
      morphChanges: [{ name: 'height', value: 0.75 }],
      indexChanges: [{ name: 'hair_color', value: 42 }],
      holoEmote: 'heart',
    }),
  );
  assert.equal(rt.applyPacket(changePkt).type, 'CM_imageDesignerChange');
  let idSnap = rt.getSnapshot().imageDesigner;
  assert.equal(idSnap.designerCommitted, true);
  assert.equal(idSnap.holoEmote, 'heart');
  assert.equal(idSnap.previewCount, 2);

  // Cancel packet (569) reverts preview and marks inactive/cancelled.
  const cancelPkt = wrapController(
    569,
    '300001',
    encodeImageDesignerCancel({
      designerId: '300001',
      recipientId: '400001',
      terminalId: '500001',
      newHairSet: false,
      newHairAsset: '',
      hairCustomizationData: '',
      designType: 0,
      startingTime: 100,
      designerRequiredCredits: 0,
      recipientPaidCredits: 0,
      accepted: false,
      origin: 0,
      bodySkillMod: 0,
      faceSkillMod: 0,
      markingsSkillMod: 0,
      hairSkillMod: 0,
      morphChanges: [],
      indexChanges: [],
      holoEmote: '',
    }),
  );
  assert.equal(rt.applyPacket(cancelPkt).type, 'CM_imageDesignerCancel');
  idSnap = rt.getSnapshot().imageDesigner;
  assert.equal(idSnap.active, false);
  assert.equal(idSnap.cancelled, true);
  assert.equal(idSnap.previewCount, 0);

  // Imperative ImageDesigner API.
  assert.equal(rt.startImageDesign('400002').ok, true);
  assert.equal(rt.setDesignVar('height', 0.5).ok, true);
  assert.equal(rt.setDesignVar('skin_color', 12).ok, true);
  assert.equal(rt.setDesignVar('height', 2.5).ok, false);
  const commit = rt.commitImageDesign();
  assert.equal(commit.ok, true);
  assert.equal(commit.committed, true);
  idSnap = rt.getSnapshot().imageDesigner;
  assert.equal(idSnap.active, false);
  assert.equal(idSnap.committedCount, 2);
  assert.equal(idSnap.committedVars.length, 2);
});

test('medic heal/wound math clamps to effectiveMax and tracks overheal accurately', () => {
  let now = 10000;
  const rt = createEntertainerMedicRuntime({
    clock: () => now,
    pools: {
      health: { current: 400, max: 1000, wounds: 200 },
      action: { current: 600, max: 800, wounds: 100 },
      mind: { current: 500, max: 500, wounds: 0 },
    },
  });

  // Invalid inputs rejected cleanly.
  assert.equal(rt.recordHeal('force', 50).code, 'invalid_pool');
  assert.equal(rt.recordHeal('health', -10).code, 'invalid_amount');
  assert.equal(rt.recordHeal('health', 10, -5).code, 'invalid_wound_amount');

  // Heal 100 wounds (200->100, effectiveMax 800->900) then 600 HP (400->900 = 500 applied, 100 overheal).
  now += 1000;
  const h1 = rt.recordHeal('health', 600, 100);
  assert.equal(h1.ok, true);
  assert.equal(h1.appliedWoundHeal, 100);
  assert.equal(h1.appliedHeal, 500);
  assert.equal(h1.overheal, 100);
  assert.equal(h1.poolState.wounds, 100);
  assert.equal(h1.poolState.effectiveMax, 900);
  assert.equal(h1.poolState.current, 900);

  // Heal action wounds beyond current wounds (100 capped) and exact HP.
  now += 1000;
  const h2 = rt.recordHeal('action', 150, 250);
  assert.equal(h2.appliedWoundHeal, 100);
  assert.equal(h2.appliedHeal, 150);
  assert.equal(h2.overheal, 0);
  assert.equal(h2.poolState.current, 750);
  assert.equal(h2.poolState.effectiveMax, 800);

  const snap = rt.getSnapshot();
  assert.equal(snap.medic.totalHealed, 650);
  assert.equal(snap.medic.totalWoundsHealed, 200);
  assert.equal(snap.medic.totalOverheal, 100);
  assert.equal(snap.medic.totalEvents, 2);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.medic.pools.health), true);
  assert.equal(Object.isFrozen(snap.buffBuilder.components), true);

  // Reset restores initial pool values and clears history.
  const resetSnap = rt.reset();
  assert.equal(resetSnap.medic.pools.health.current, 400);
  assert.equal(resetSnap.medic.pools.health.wounds, 200);
  assert.equal(resetSnap.medic.totalEvents, 0);
  assert.equal(resetSnap.seq, 0);
});

test('static security check: pure DOM panel has zero HTML/eval sinks and runtime has zero node: imports', () => {
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-entertainer-medic.js'), 'utf8');
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-entertainer-medic.js'), 'utf8');

  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of forbidden) {
    assert.equal(re.test(panelSrc), false, `Forbidden sink matched in panel: ${re}`);
  }
  assert.equal(/\bfrom\s+['"]node:/.test(runtimeSrc), false, 'Runtime must not import node:* modules');
  assert.equal(/\bfrom\s+['"]https?:/.test(panelSrc), false, 'Panel must have zero external imports');
});

test('mountEntertainerMedicPanel mounts, handles interactions, updates reactively, and destroys cleanly', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createEntertainerMedicRuntime({
    clock: () => 1000,
    pools: { health: { current: 700, max: 1000, wounds: 50 } },
  });

  const panel = mountEntertainerMedicPanel(container, rt, {
    document: doc,
    defaultTargetId: '999001',
  });
  assert.equal(panel.el.dataset.parityFeature, 'entertainer-medic');
  assert.equal(container.children.length, 1);

  // Start BuffBuilder session via UI button.
  const startBuffBtn = panel.el.findAll((n) => n.dataset?.action === 'buff-start')[0];
  assert.ok(startBuffBtn);
  startBuffBtn.click();
  assert.equal(rt.getSnapshot().buffBuilder.active, true);
  assert.match(panel.el.textAll(), /0 \/ 20 \(20 left\)/);

  // Toggle a stat via UI button.
  const strBtn = panel.el.findAll((n) => n.dataset?.statKey === 'bm_strength')[0];
  assert.ok(strBtn);
  strBtn.click();
  assert.equal(rt.getSnapshot().buffBuilder.pointsUsed, 4);
  assert.match(panel.el.textAll(), /4 \/ 20 \(16 left\)/);

  // Commit buffs via UI button -> renders in active buffs section.
  const commitBuffBtn = panel.el.findAll((n) => n.dataset?.action === 'buff-commit')[0];
  commitBuffBtn.click();
  assert.equal(rt.getSnapshot().buffs.buffs.length, 1);
  assert.match(panel.el.textAll(), /bm_strength/);

  // ImageDesigner buttons start and stage a design var.
  panel.el.findAll((n) => n.dataset?.action === 'design-start')[0].click();
  panel.el.findAll((n) => n.dataset?.action === 'design-set-var')[0].click();
  assert.equal(rt.getSnapshot().imageDesigner.previewCount, 1);
  panel.el.findAll((n) => n.dataset?.action === 'design-commit')[0].click();
  assert.equal(rt.getSnapshot().imageDesigner.committedCount, 1);

  // Reactive medic heal update renders in tracker.
  rt.recordHeal('health', 150, 25);
  assert.match(panel.el.textAll(), /Healed 150 \| Wounds 25/);

  // Destroy cleans up listeners, unsubscribes, and removes DOM node idempotently.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const allNodes = panel.el.findAll(() => true);
  for (const node of allNodes) {
    assert.equal(node.listenerCount(), 0);
  }

  // Updates after destroy are no-ops.
  rt.recordHeal('health', 50, 0);
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

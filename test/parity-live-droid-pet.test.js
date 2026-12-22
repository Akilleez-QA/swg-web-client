import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  DROID_COMMANDS,
  PET_STATES,
  createDroidPetRuntime,
} from '../lib/parity/live-droid-pet.js';
import { mountDroidPetPanel } from '../public/parity-droid-pet.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  VECTOR_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import {
  CM_CODES,
  encodeObjControllerMessage,
  parseObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import { encodeSceneDestroyObject } from '../lib/parity/core-world-messages.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const cat = (...parts) => Buffer.concat(parts);
const u8 = (n) => Buffer.of(n & 0xff);
const i8 = (n) => {
  const b = Buffer.alloc(1);
  b.writeInt8(n);
  return b;
};
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n >>> 0);
  return b;
};
const i16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const i32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n | 0);
  return b;
};
const f32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(n);
  return b;
};
const id64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(n));
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const str = (s) => {
  const bytes = Buffer.from(s, 'utf8');
  return cat(u16(bytes.length), bytes);
};
const wide = (s) => cat(u32(s.length), Buffer.from(s, 'utf16le'));
const stringId = (table, index, key) => cat(str(table), u32(index), str(key));
const adVec = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adSet = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adMap = (rev, entries) => cat(u32(entries.length), u32(rev), ...entries);

function buildObjectEnvelope(msgName, target, wireTag, packageId, payload) {
  return cat(
    u16(5),
    u32(opcode(msgName)),
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  );
}

function buildBaselinesPacket(target, wireTag, packageId, fields) {
  return buildObjectEnvelope(
    'BaselinesMessage',
    target,
    wireTag,
    packageId,
    cat(u16(fields.length), ...fields),
  );
}

function buildDeltasPacket(target, wireTag, packageId, entries) {
  return buildObjectEnvelope(
    'DeltasMessage',
    target,
    wireTag,
    packageId,
    cat(u16(entries.length), ...entries.map(([idx, buf]) => cat(u16(idx), buf))),
  );
}

function buildCreoSharedBaseline({ target, name, appearance, masterId, condition = 1000, damageTaken = 0, maxHitPoints = 1000 }) {
  const fields = [
    f32(1.0), // complexity
    stringId('mob/creature_names', 0, 'droid_r2'), // nameStringId
    wide(name), // objectName
    i32(1), // volume
    u32(0), // pvpFactionId
    i32(0), // pvpType
    str(appearance), // appearanceData
    adSet(1, []), // components
    i32(condition), // condition
    i32(0), // count
    i32(damageTaken), // damageTaken
    i32(maxHitPoints), // maxHitPoints
    u8(1), // visible
    i8(0), // serverPosture
    u8(0), // rank
    id64(masterId), // masterId
    f32(1.0), // scaleFactor
    i32(0), // shockWounds
    u64(0), // states
  ];
  return buildBaselinesPacket(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED, fields);
}

function buildTanoSharedBaseline({ target, name, appearance, condition = 500, damageTaken = 50, maxHitPoints = 500 }) {
  const fields = [
    f32(1.0),
    stringId('droid_n', 0, 'mse_droid'),
    wide(name),
    i32(1),
    u32(0),
    i32(0),
    str(appearance),
    adSet(1, []),
    i32(condition),
    i32(0),
    i32(damageTaken),
    i32(maxHitPoints),
    u8(1),
  ];
  return buildBaselinesPacket(target, OBJECT_TAGS.TANO, BASELINE_PACKAGE_IDS.SHARED, fields);
}

function buildCreoSharedNpDeltaIntendedTarget(target, intendedTargetId, level = 15, isBeast = false) {
  // CREO SHARED_NP field indices:
  // 0 authServerProcessId, 1 descriptionStringId, 2 inCombat, 3 passiveReveal,
  // 4 mapColorOverride, 5 accessList, 6 guildAccessList, 7 effectsMap,
  // 8 level, ..., 15 lookAtTarget, 16 intendedTarget, ..., 30 isBeast
  return buildDeltasPacket(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [8, i16(level)],
    [16, id64(intendedTargetId)],
    [30, u8(isBeast ? 1 : 0)],
  ]);
}

const adVecDeltaSetAll = (rev, items) =>
  cat(u32(items.length + 1), u32(rev), u8(VECTOR_DELTA_CMDS.SETALL), u16(items.length), ...items);

function buildCreoSharedNpHealthDelta(target, health, maxHealth) {
  // 21 attributes, 22 maxAttributes
  return buildDeltasPacket(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [21, adVecDeltaSetAll(1, [i32(health), i32(100), i32(100)])],
    [22, adVecDeltaSetAll(1, [i32(maxHealth), i32(100), i32(100)])],
  ]);
}

function makeMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.dataset = {};
      this.type = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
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
      for (const ch of this.children) ch.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    addEventListener(event, handler) {
      if (!this.listeners.has(event)) this.listeners.set(event, []);
      this.listeners.get(event).push(handler);
    }

    removeEventListener(event, handler) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    }

    click() {
      if (this.disabled) return;
      const list = [...(this.listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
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
  for (const child of root.children) findAll(child, predicate, out);
  return out;
}

test('live-droid-pet ingests real binary CREO, TANO, and CM_commandQueueEnqueue packets', () => {
  let now = 1000;
  const ownerId = '10001';
  const droidId = '20001';
  const mouseId = '20002';
  const enemyId = '90001';
  const runtime = createDroidPetRuntime({ ownerId, clock: () => now });

  // Owner CREO baseline must NOT be registered as a companion
  const ownerRes = runtime.applyPacket(
    buildCreoSharedBaseline({
      target: ownerId,
      name: 'Pilot Ace',
      appearance: 'appearance/human_m.sat',
      masterId: '0',
    }),
  );
  assert.equal(ownerRes.applied, false);
  assert.equal(runtime.getSnapshot().activeCount, 0);

  // R2 Astromech CREO baseline
  const droidRes = runtime.applyPacket(
    buildCreoSharedBaseline({
      target: droidId,
      name: 'R2-D9',
      appearance: 'appearance/droid_r2.sat',
      masterId: ownerId,
    }),
  );
  assert.equal(droidRes.ok, true);
  assert.equal(droidRes.applied, true);
  assert.equal(droidRes.companionId, droidId);

  // CREO SHARED_NP deltas: level, intendedTarget, isBeast, health/maxHealth
  const deltaTargetRes = runtime.applyPacket(buildCreoSharedNpDeltaIntendedTarget(droidId, enemyId, 24, false));
  assert.equal(deltaTargetRes.ok, true);
  assert.equal(deltaTargetRes.applied, true);
  const deltaHealthRes = runtime.applyPacket(buildCreoSharedNpHealthDelta(droidId, 820, 1200));
  assert.equal(deltaHealthRes.ok, true);
  assert.equal(deltaHealthRes.applied, true);

  // TANO baseline for MSE droid
  const tanoRes = runtime.applyPacket(
    buildTanoSharedBaseline({
      target: mouseId,
      name: 'MSE-6 Courier',
      appearance: 'appearance/droid_mse.sat',
    }),
  );
  assert.equal(tanoRes.ok, true);
  assert.equal(tanoRes.applied, true);

  let snap = runtime.getSnapshot();
  assert.equal(snap.activeCount, 2);
  assert.equal(snap.selectedId, droidId);
  assert.equal(snap.selected.name, 'R2-D9');
  assert.equal(snap.selected.kind, 'droid');
  assert.equal(snap.selected.level, 24);
  assert.equal(snap.selected.targetId, enemyId);
  assert.equal(snap.selected.health, 820);
  assert.equal(snap.selected.maxHealth, 1200);

  // Inbound CM_commandQueueEnqueue binary packet switching droid to guard
  const inboundGuard = encodeObjControllerMessage({
    code: CM_CODES.CM_commandQueueEnqueue,
    target: droidId,
    payload: {
      sequenceId: 77,
      commandHash: DROID_COMMANDS.guard.commandHash,
      targetId: ownerId,
      params: 'guard',
    },
  });
  const cmdRes = runtime.applyPacket(inboundGuard);
  assert.equal(cmdRes.ok, true);
  assert.equal(cmdRes.kind, 'CM_commandQueueEnqueue');
  assert.equal(cmdRes.commandKey, 'guard');

  snap = runtime.getSnapshot();
  assert.equal(snap.selected.mode, PET_STATES.GUARD);
  assert.equal(snap.commandHistory.length, 1);
  assert.equal(snap.commandHistory[0].sequenceId, 77);
  assert.equal(snap.commandHistory[0].direction, 'inbound');

  // Verify SceneDestroyObject dismisses the companion
  const destroyPkt = encodeSceneDestroyObject({ networkId: mouseId, hyperspace: false });
  const destroyRes = runtime.applyPacket(destroyPkt);
  assert.equal(destroyRes.ok, true);
  assert.equal(runtime.getSnapshot().activeCount, 1);
  assert.equal(runtime.getSnapshot().dismissedCount, 1);

  // Invalid / truncated packets fail cleanly without throwing
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(runtime.applyPacket(null).ok, false);
});

test('live-droid-pet supports command training, DroidCommandModel cooldowns/target rules, and outbound CM_commandQueueEnqueue encoding', () => {
  let now = 0;
  const runtime = createDroidPetRuntime({ ownerId: '101', clock: () => now });
  runtime.applyMessage({
    type: 'companion',
    id: '501',
    name: 'Dewback Alpha',
    kind: 'pet',
    isBeast: true,
    mode: PET_STATES.FOLLOW,
  });

  // Train custom phrase for existing slot and new custom slot
  assert.equal(runtime.trainCommand('501', 'attack', 'sic em').ok, true);
  assert.equal(runtime.trainCommand('501', 'custom_bark', 'speak now').ok, true);
  assert.equal(runtime.trainCommand('501', 'follow', '   \x00\x07  ').code, 'invalid_phrase');
  assert.equal(runtime.trainCommand('501', '../bad', 'hi').code, 'invalid_slot');

  // Attack requires a target (enforced by DroidCommandModel)
  assert.equal(runtime.issueCommand('501', 'attack').code, 'no_target');

  // Set target via CREO SHARED_NP delta
  runtime.applyPacket(buildCreoSharedNpDeltaIntendedTarget('501', '888', 40, true));

  const attackRes = runtime.issueCommand('501', 'sic em');
  assert.equal(attackRes.ok, true);
  assert.equal(attackRes.commandKey, 'attack');
  assert.equal(attackRes.phrase, 'sic em');
  assert.equal(attackRes.targetId, '888');
  assert.equal(runtime.getSnapshot().selected.mode, PET_STATES.ATTACK);

  // Verify outbound packet is a real decodable ObjControllerMessage CM_commandQueueEnqueue
  const parsed = parseObjControllerMessage(attackRes.packet);
  assert.equal(parsed.code, CM_CODES.CM_commandQueueEnqueue);
  assert.equal(parsed.payload.sequenceId, attackRes.sequenceId);
  assert.equal(parsed.payload.commandHash, DROID_COMMANDS.attack.commandHash);
  assert.equal(parsed.payload.targetId, '888');
  assert.equal(parsed.payload.params, 'sic em');

  // Cooldown enforced until 2000ms elapses
  assert.equal(runtime.issueCommand('501', 'attack').code, 'on_cooldown');
  now = 2000;
  assert.equal(runtime.issueCommand('501', 'attack').ok, true);

  // Stored state blocks commands via DroidCommandModel
  assert.equal(runtime.setFollowMode('501', PET_STATES.STORED).ok, true);
  assert.equal(runtime.issueCommand('501', 'custom_bark').code, 'droid_stored');
  assert.equal(runtime.setFollowMode('501', PET_STATES.STAY).ok, true);
  assert.equal(runtime.issueCommand('501', 'custom_bark').ok, true);
});

test('live-droid-pet handles selection, follow modes, toolbar toggle, dismiss, subscribe, and reset', () => {
  let now = 500;
  const runtime = createDroidPetRuntime({ ownerId: '10', clock: () => now });
  const events = [];
  const unsub = runtime.subscribe((snap) => events.push(snap.revision));

  runtime.applyMessage({ type: 'companion', id: '301', name: 'R4-P1', kind: 'droid' });
  runtime.applyMessage({ type: 'companion', id: '302', name: 'Bantha', kind: 'pet', isBeast: true });

  assert.equal(runtime.getSnapshot().toolbarOpen, false);
  assert.equal(runtime.togglePetToolbar(), true);
  assert.equal(runtime.togglePetToolbar(true), true);
  assert.equal(runtime.togglePetToolbar(false), false);

  assert.equal(runtime.selectCompanion('302').selectedId, '302');
  assert.equal(runtime.setFollowMode('302', 'guard').mode, PET_STATES.GUARD);
  assert.equal(runtime.setFollowMode('302', 'bogus').code, 'invalid_mode');

  assert.equal(runtime.dismissCompanion('302').mode, PET_STATES.DISMISSED);
  assert.equal(runtime.dismissCompanion('302').alreadyDismissed, true);
  assert.equal(runtime.getSnapshot().selectedId, '301');
  assert.equal(runtime.getSnapshot().activeCount, 1);
  assert.equal(runtime.getSnapshot().dismissedCount, 1);
  assert.equal(runtime.issueCommand('302', 'follow').code, 'companion_dismissed');
  assert.ok(events.length >= 6);

  unsub();
  const countBefore = events.length;
  runtime.reset();
  assert.equal(events.length, countBefore);
  assert.equal(runtime.getSnapshot().activeCount, 0);
  assert.equal(runtime.getSnapshot().selectedId, null);
});

test('mountDroidPetPanel renders pure DOM, handles interactions, updates, and destroys cleanly', () => {
  let now = 0;
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const runtime = createDroidPetRuntime({ ownerId: '7', clock: () => now });
  runtime.applyMessage({ type: 'companion', id: '401', name: 'R5-D4', kind: 'droid', targetId: '999' });
  runtime.applyMessage({ type: 'companion', id: '402', name: 'Blurrg', kind: 'pet', isBeast: true });

  const panel = mountDroidPetPanel(container, runtime, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'droid-pet');
  assert.equal(container.children.length, 1);

  const items = findAll(panel.el, (n) => n.className === 'parity-droid-pet-item');
  assert.equal(items.length, 2);

  // Toggle toolbar open via button click
  const toggleBtn = findAll(panel.el, (n) => n.dataset?.action === 'toggle-toolbar')[0];
  toggleBtn.click();
  const toolbarSection = findAll(panel.el, (n) => n.dataset?.section === 'toolbar')[0];
  assert.equal(toolbarSection.dataset.open, 'true');
  assert.equal(toolbarSection.hidden, false);

  // Select second companion via UI click
  const selectBtns = findAll(panel.el, (n) => n.dataset?.action === 'select-companion');
  const blurrgBtn = selectBtns.find((b) => b.dataset.companionId === '402');
  blurrgBtn.click();
  assert.equal(runtime.getSnapshot().selectedId, '402');

  // Switch mode via UI button click
  const guardBtn = findAll(panel.el, (n) => n.dataset?.action === 'set-mode' && n.dataset?.mode === 'guard')[0];
  guardBtn.click();
  assert.equal(runtime.getSnapshot().selected.mode, PET_STATES.GUARD);

  // Train command phrase via inputs & train button
  const slotInput = findAll(panel.el, (n) => n.dataset?.field === 'slot')[0];
  const phraseInput = findAll(panel.el, (n) => n.dataset?.field === 'phrase')[0];
  const trainBtn = findAll(panel.el, (n) => n.dataset?.action === 'train-command')[0];
  slotInput.value = 'stay';
  phraseInput.value = 'hold position';
  trainBtn.click();
  const stayTrained = runtime.getSnapshot().selected.trainedCommands.find((c) => c.slot === 'stay');
  assert.equal(stayTrained.phrase, 'hold position');

  // Trigger command from pet toolbar button
  const stayCmdBtn = findAll(panel.el, (n) => n.dataset?.action === 'issue-command' && n.dataset?.slot === 'stay')[0];
  stayCmdBtn.click();
  assert.equal(runtime.getSnapshot().selected.mode, PET_STATES.STAY);

  // Dismiss via button click
  const dismissBtn = findAll(panel.el, (n) => n.dataset?.action === 'dismiss')[0];
  dismissBtn.click();
  assert.equal(runtime.getSnapshot().activeCount, 1);
  assert.equal(runtime.getSnapshot().selectedId, '401');

  // Destroy detaches & unsubscribes cleanly
  panel.destroy();
  assert.equal(container.children.length, 0);
  runtime.applyMessage({ type: 'companion', id: '403', name: 'Gonk', kind: 'droid' });
  const afterDestroyItems = findAll(panel.el, (n) => n.className === 'parity-droid-pet-item');
  assert.equal(afterDestroyItems.length, 1); // unchanged after destroy
  panel.update(runtime.getSnapshot()); // safe no-op
});

test('public/parity-droid-pet.js contains zero unsafe DOM or eval sinks', () => {
  const src = readFileSync(join(REPO_ROOT, 'public/parity-droid-pet.js'), 'utf8');
  assert.equal(
    /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/.test(src),
    false,
  );
});

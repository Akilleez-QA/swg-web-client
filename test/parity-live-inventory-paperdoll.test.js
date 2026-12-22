import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  OBJECT_TAGS,
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import {
  encodeClientOpenContainerMessage,
  parseClientOpenContainerMessage,
} from '../lib/parity/trade-messages.js';
import {
  encodeUpdateContainmentMessage,
  encodeSceneCreateObjectByName,
  encodeSceneDestroyObject,
} from '../lib/parity/core-world-messages.js';
import {
  CM_CODES,
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  PAPERDOLL_SLOTS,
  INVENTORY_TABS,
  INVENTORY_LIMITS,
  createInventoryPaperdollRuntime,
} from '../lib/parity/live-inventory-paperdoll.js';
import { mountInventoryPaperdollPanel } from '../public/parity-inventory-paperdoll.js';

// Binary packet builders for BaselinesMessage / DeltasMessage test vectors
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
  return bytes.length < 65535
    ? cat(u16(bytes.length), bytes)
    : cat(u16(65535), u32(bytes.length), bytes);
};
const wide = (s) => cat(u32(s.length), Buffer.from(s, 'utf16le'));
const stringId = (table, index, key) => cat(str(table), u32(index), str(key));
const adVec = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adSet = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adMap = (rev, entries) =>
  cat(u32(entries.length), u32(rev), ...entries.map(([k, v]) => cat(u8(MAP_DELTA_CMDS.ADD), k, v)));
const env = (msgName, target, wireTag, packageId, payload) =>
  cat(
    u16(5),
    u32(opcode(msgName)),
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  );
const baseMsg = (target, wireTag, packageId, fields) =>
  env('BaselinesMessage', target, wireTag, packageId, cat(u16(fields.length), ...fields));
const deltaMsg = (target, wireTag, packageId, entries) =>
  env(
    'DeltasMessage',
    target,
    wireTag,
    packageId,
    cat(u16(entries.length), ...entries.map(([idx, buf]) => cat(u16(idx), buf))),
  );

function buildTanoSharedBaseline(target, { name = 'Blaster', table = 'weapon_name', key = 'dl44', volume = 4, condition = 100, count = 1, damageTaken = 0, maxHitPoints = 500 } = {}) {
  return baseMsg(target, OBJECT_TAGS.TANO, BASELINE_PACKAGE_IDS.SHARED, [
    f32(1.0), // complexity
    stringId(table, 0, key), // nameStringId
    wide(name), // objectName
    i32(volume), // volume
    u32(0), // pvpFactionId
    i32(0), // pvpType
    str(''), // appearanceData
    adSet(1, []), // components
    i32(condition), // condition
    i32(count), // count
    i32(damageTaken), // damageTaken
    i32(maxHitPoints), // maxHitPoints
    u8(1), // visible
  ]);
}

function buildCreoCsBaseline(target, { bankBalance = 12500, cashBalance = 3400 } = {}) {
  return baseMsg(target, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.CLIENT_SERVER, [
    i32(bankBalance),
    i32(cashBalance),
    adVec(1, [i32(1000)]),
    adSet(1, []),
  ]);
}

function makeMockDocument() {
  const forbidHtml = (prop) => () => {
    throw new Error(`Forbidden DOM property accessed: ${prop}`);
  };

  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const c of next) this.appendChild(c);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, target: this });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      totalListeners() {
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        for (const c of this.children) total += c.totalListeners();
        return total;
      },
      findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const c of this.children) c.findAll(predicate, out);
        return out;
      },
    };
    Object.defineProperty(node, 'innerHTML', { get: forbidHtml('innerHTML'), set: forbidHtml('innerHTML') });
    Object.defineProperty(node, 'outerHTML', { get: forbidHtml('outerHTML'), set: forbidHtml('outerHTML') });
    Object.defineProperty(node, 'insertAdjacentHTML', { get: forbidHtml('insertAdjacentHTML') });
    return node;
  }

  return {
    createElement(tag) {
      return makeNode(tag);
    },
  };
}

const IDENTITY_TRANSFORM = {
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  position: { x: 0, y: 0, z: 0 },
};

test('constants and frozen runtime API shape match contract', () => {
  assert.equal(PAPERDOLL_SLOTS.length, 16);
  assert.deepEqual(PAPERDOLL_SLOTS, [
    'hat', 'chest', 'legs', 'feet', 'hands', 'weapon', 'backpack', 'utility',
    'ring', 'necklace', 'wrist', 'shirt', 'pants', 'robe', 'cloak', 'earring',
  ]);
  assert.equal(Object.isFrozen(PAPERDOLL_SLOTS), true);
  assert.equal(Object.isFrozen(INVENTORY_TABS), true);
  assert.equal(Object.isFrozen(INVENTORY_LIMITS), true);

  const rt = createInventoryPaperdollRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const fn of [
    'applyPacket', 'applyMessage', 'openContainer', 'closeContainer',
    'selectItem', 'setFilter', 'buildMoveItem', 'buildEquipItem',
    'buildUnequipItem', 'buildDropItem', 'getSnapshot', 'subscribe', 'reset',
  ]) {
    assert.equal(typeof rt[fn], 'function', `missing method ${fn}`);
  }
});

test('real wire codecs roundtrip: ClientOpenContainerMessage, TANO baseline/delta, CREO, SceneCreate/Destroy, UpdateContainment, ObjController', () => {
  const rt = createInventoryPaperdollRuntime({ selfId: '5000', inventoryId: '5001', bankId: '5002', datapadId: '5003' });
  const updates = [];
  const unsub = rt.subscribe((snap) => updates.push(snap));

  // 1. CREO CS baseline updates balances
  assert.equal(rt.applyPacket(buildCreoCsBaseline('5000', { bankBalance: 25000, cashBalance: 1850 })).ok, true);
  assert.equal(rt.getSnapshot().bankBalance, 25000);
  assert.equal(rt.getSnapshot().cashBalance, 1850);

  // 2. SceneCreateObjectByName creates backpack container + blaster rifle
  assert.equal(rt.applyPacket(encodeSceneCreateObjectByName({
    networkId: '6001',
    transform: IDENTITY_TRANSFORM,
    templateName: 'object/tangible/wearables/backpack/shared_backpack_s01.iff',
    hyperspace: false,
  })).ok, true);

  assert.equal(rt.applyPacket(encodeSceneCreateObjectByName({
    networkId: '6002',
    transform: IDENTITY_TRANSFORM,
    templateName: 'object/weapon/ranged/rifle/shared_rifle_dl44.iff',
    hyperspace: false,
  })).ok, true);

  // 3. TANO SHARED baseline sets objectName, volume, count, damageTaken, maxHitPoints
  assert.equal(rt.applyPacket(buildTanoSharedBaseline('6002', {
    name: 'DL-44 Heavy Rifle',
    volume: 6,
    count: 1,
    condition: 90,
    damageTaken: 10,
    maxHitPoints: 400,
  })).ok, true);

  // 4. TANO delta updates volume (field 3) and count (field 9)
  const tanoDelta = deltaMsg('6002', OBJECT_TAGS.TANO, BASELINE_PACKAGE_IDS.SHARED, [
    [3, i32(5)],
    [9, i32(2)],
  ]);
  assert.equal(rt.applyPacket(tanoDelta).ok, true);

  let rifle = rt.getSnapshot().items.find((i) => i.id === '6002');
  assert.equal(rifle.name, 'DL-44 Heavy Rifle');
  assert.equal(rifle.volume, 5);
  assert.equal(rifle.quantity, 2);
  assert.equal(rifle.type, 'weapon');
  assert.deepEqual(rifle.slots, ['weapon']);

  // 5. ClientOpenContainerMessage opens backpack 6001
  const openPkt = encodeClientOpenContainerMessage('6001', '');
  assert.equal(parseClientOpenContainerMessage(openPkt).containerId, '6001');
  assert.equal(rt.applyPacket(openPkt).ok, true);
  assert.deepEqual(rt.getSnapshot().openContainerIds, ['6001']);

  // 6. UpdateContainmentMessage puts rifle inside backpack 6001
  assert.equal(rt.applyPacket(encodeUpdateContainmentMessage({
    networkId: '6002',
    containerId: '6001',
    slotArrangement: -1,
  })).ok, true);
  rifle = rt.getSnapshot().items.find((i) => i.id === '6002');
  assert.equal(rifle.parentId, '6001');
  assert.equal(rifle.rootContainerId, '5001');

  // 7. UpdateContainmentMessage moves rifle to bank 5002
  assert.equal(rt.applyPacket(encodeUpdateContainmentMessage({
    networkId: '6002',
    containerId: '5002',
    slotArrangement: -1,
  })).ok, true);
  assert.equal(rt.getSnapshot().bankItems.length, 1);
  assert.equal(rt.getSnapshot().capacity.bank.used, 5);

  // 8. ObjControllerMessage CM_uiInventoryClose closes backpack 6001
  const closePkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE,
    code: CM_CODES.CM_uiInventoryClose,
    target: '6001',
    value: 0,
    rawPayload: Buffer.alloc(0),
  });
  assert.equal(rt.applyPacket(closePkt).ok, true);
  assert.deepEqual(rt.getSnapshot().openContainerIds, []);

  // 9. SceneDestroyObject removes item
  assert.equal(rt.applyPacket(encodeSceneDestroyObject({ networkId: '6002', hyperspace: false })).ok, true);
  assert.equal(rt.getSnapshot().items.find((i) => i.id === '6002'), undefined);

  // 10. Malformed / truncated / garbage packets are rejected cleanly without throwing
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(rt.applyPacket(openPkt.subarray(0, 8)).ok, false);
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array(32)).ok, false);

  assert.ok(updates.length >= 6);
  unsub();
});

test('nested container tree volume, cycle protection, and depth bounds', () => {
  const rt = createInventoryPaperdollRuntime({
    maxTreeDepth: 4,
    inventoryCapacity: 50,
    items: [
      { id: 'bp1', name: 'Outer Backpack', container: true, capacity: 40, volume: 2, weight: 2, parentId: 'bag' },
      { id: 'bp2', name: 'Inner Pouch', container: true, capacity: 20, volume: 1, weight: 1, parentId: 'bp1' },
      { id: 'bp3', name: 'Small Box', container: true, capacity: 10, volume: 1, weight: 1, parentId: 'bp2' },
      { id: 'gem', name: 'Krayt Pearl', volume: 3, weight: 3, parentId: 'bp3' },
    ],
  });

  const snap = rt.getSnapshot();
  // bp3 direct: 3; bp2: bp3(1)+gem(3)=4; bp1: bp2(1)+bp3(1)+gem(3)=5; bag: bp1(2)+5=7
  assert.equal(snap.containers.find((c) => c.id === 'bp3').usedVolume, 3);
  assert.equal(snap.containers.find((c) => c.id === 'bp2').usedVolume, 4);
  assert.equal(snap.containers.find((c) => c.id === 'bp1').usedVolume, 5);
  assert.equal(snap.capacity.inventory.used, 7);

  // Self-loop rejected
  const selfRes = rt.applyMessage({ type: 'UpdateContainmentMessage', networkId: 'bp1', containerId: 'bp1' });
  assert.equal(selfRes.ok, false);
  assert.equal(selfRes.code, 'circular_move');

  // Direct cycle rejected (bp1 -> bp2)
  const directCycle = rt.applyMessage({ type: 'UpdateContainmentMessage', networkId: 'bp1', containerId: 'bp2' });
  assert.equal(directCycle.ok, false);
  assert.equal(directCycle.code, 'circular_move');

  // Deep cycle rejected (bp1 -> bp3)
  const deepCycle = rt.applyMessage({ type: 'UpdateContainmentMessage', networkId: 'bp1', containerId: 'bp3' });
  assert.equal(deepCycle.ok, false);
  assert.equal(deepCycle.code, 'circular_move');
  assert.equal(rt.getSnapshot().stats.cycleRejections, 3);

  // buildMoveItem also blocks cycle via InventoryActionBuilder & runtime guard
  assert.equal(rt.buildMoveItem('bp1', 'bp3').code, 'circular_move');
  assert.equal(rt.buildMoveItem('bp2', 'bp2').code, 'circular_move');

  // Verify containerTree structure is intact and acyclic
  const invRoot = rt.getSnapshot().containerTree.find((r) => r.id === 'bag');
  assert.equal(invRoot.containers[0].id, 'bp1');
  assert.equal(invRoot.containers[0].containers[0].id, 'bp2');
  assert.equal(invRoot.containers[0].containers[0].containers[0].id, 'bp3');
  assert.equal(invRoot.containers[0].containers[0].containers[0].items[0].id, 'gem');
});

test('InventoryActionBuilder integration: equip, unequip, move, drop, locked items, invalid slots', () => {
  const rt = createInventoryPaperdollRuntime({
    items: [
      { id: 'carbine1', name: 'CDEF Carbine', type: 'weapon', slots: ['weapon'], volume: 5, weight: 8, parentId: 'bag' },
      { id: 'helm1', name: 'Composite Helmet', type: 'armor', slots: ['hat'], volume: 2, weight: 3, parentId: 'worn', slot: 'hat' },
      { id: 'crate1', name: 'Loot Crate', type: 'container', container: true, capacity: 30, volume: 2, weight: 1, parentId: 'bag' },
      { id: 'rock1', name: 'Heavy Ore', type: 'resource', slots: [], volume: 4, weight: 10, parentId: 'bag' },
      { id: 'locked1', name: 'Bound Ring', type: 'clothing', slots: ['ring'], volume: 1, weight: 0.1, parentId: 'bag', locked: true },
    ],
  });

  // Equip valid weapon
  const eq = rt.buildEquipItem('carbine1', 'weapon');
  assert.equal(eq.ok, true);
  assert.equal(eq.command.type, 'equip');
  assert.equal(eq.command.slot, 'weapon');
  assert.equal(eq.command.itemId, 'carbine1');

  // Equip wrong slot rejected
  assert.equal(rt.buildEquipItem('carbine1', 'hat').code, 'slot_not_allowed');
  // Equip invalid slot rejected
  assert.equal(rt.buildEquipItem('carbine1', '__proto__').code, 'invalid_slot');
  // Equip non-equippable rejected
  assert.equal(rt.buildEquipItem('rock1', 'hat').code, 'not_equippable');
  // Equip already equipped rejected
  assert.equal(rt.buildEquipItem('helm1', 'hat').code, 'already_equipped');
  // Locked item blocked
  assert.equal(rt.buildEquipItem('locked1', 'ring').code, 'item_locked');

  // Unequip worn item
  const uq = rt.buildUnequipItem('helm1');
  assert.equal(uq.ok, true);
  assert.equal(uq.command.type, 'unequip');
  assert.equal(uq.command.destContainerId, 'bag');
  assert.equal(rt.buildUnequipItem('carbine1').code, 'not_equipped');

  // Move valid item into crate
  const mv = rt.buildMoveItem('carbine1', 'crate1');
  assert.equal(mv.ok, true);
  assert.equal(mv.command.type, 'move');
  assert.equal(mv.command.destContainerId, 'crate1');
  assert.equal(rt.buildMoveItem('carbine1', 'bag').code, 'same_container');

  // Drop default confirmed vs explicit unconfirmed
  const dropOk = rt.buildDropItem('rock1');
  assert.equal(dropOk.ok, true);
  assert.equal(dropOk.command.type, 'drop');
  assert.equal(rt.buildDropItem('rock1', { confirmed: false }).code, 'confirmation_required');
  assert.equal(rt.buildDropItem('locked1').code, 'item_locked');
});

test('encumbrance thresholds, overfilled meter, paperdoll slots, search/filter, and reset', () => {
  const rt = createInventoryPaperdollRuntime({
    inventoryCapacity: 10,
    maxCarryWeight: 100,
    items: [
      { id: 'w1', name: 'Lead Plate', type: 'armor', slots: ['chest'], weight: 40, volume: 6, parentId: 'worn', slot: 'chest' },
      { id: 'w2', name: 'Steel Greaves', type: 'armor', slots: ['legs'], weight: 20, volume: 6, parentId: 'bag' },
      { id: 'b1', name: 'Bank Ingot', type: 'resource', weight: 999, volume: 5, parentId: 'bank' },
      { id: 'd1', name: 'Speeder Deed', type: 'misc', weight: 500, volume: 1, parentId: 'datapad' },
    ],
  });

  // Bank & datapad weights do NOT count toward encumbrance!
  let snap = rt.getSnapshot();
  assert.equal(snap.encumbrance.carriedWeight, 60);
  assert.equal(snap.encumbrance.equippedWeight, 40);
  assert.equal(snap.encumbrance.level, 'light');
  assert.equal(snap.encumbrance.overencumbered, false);
  assert.equal(snap.equipment.chest.id, 'w1');
  assert.equal(snap.equippedCount, 1);

  // Heavy (>75 <=100)
  rt.applyMessage({ type: 'BaselinesMessage', target: 'w3', tagName: 'TANO', supported: true, fields: { objectName: 'Anvil', volume: 8 } });
  snap = rt.getSnapshot();
  assert.equal(snap.capacity.inventory.overfilled, true);
  assert.equal(snap.encumbrance.level, 'light'); // weight defaulted to volume=8 -> 68

  // Overencumbered (>100)
  rt.applyMessage({ type: 'BaselinesMessage', target: 'w4', tagName: 'TANO', supported: true, fields: { objectName: 'Boulder', volume: 50 } });
  snap = rt.getSnapshot();
  assert.equal(snap.encumbrance.level, 'overencumbered');
  assert.equal(snap.encumbrance.overencumbered, true);
  assert.equal(snap.encumbrance.speedPenalty, 0.5);

  // Filter by query & type
  rt.setFilter({ query: 'steel', type: 'armor' });
  assert.deepEqual(rt.getSnapshot().filteredItems.map((i) => i.id), ['w2']);

  // Reset clears everything cleanly
  rt.reset();
  snap = rt.getSnapshot();
  assert.equal(snap.items.length, 0);
  assert.equal(snap.equippedCount, 0);
  assert.equal(snap.filter.query, '');
  assert.equal(snap.encumbrance.level, 'none');
});

test('security guards: prototype keys, non-finite values, bounded caps, and deep-frozen snapshots', () => {
  const rt = createInventoryPaperdollRuntime({
    maxItems: 3,
    maxOpenContainers: 2,
    items: [
      { id: '__proto__', name: 'evil' },
      { id: 'constructor', name: 'evil' },
      { id: 'prototype', name: 'evil' },
      { id: 'ok1', name: 'Safe Item', volume: Number.NaN, weight: Number.POSITIVE_INFINITY, quantity: -5 },
      { id: 'ok2', name: 'Bag A', container: true, capacity: Number.POSITIVE_INFINITY },
      { id: 'ok3', name: 'Bag B', container: true },
      { id: 'ok4', name: 'Over Cap Item' },
    ],
  });

  const snap = rt.getSnapshot();
  assert.equal(snap.items.length, 3);
  assert.equal(snap.items.find((i) => i.id === 'ok4'), undefined);

  const ok1 = snap.items.find((i) => i.id === 'ok1');
  assert.equal(Number.isFinite(ok1.volume), true);
  assert.equal(Number.isFinite(ok1.weight), true);
  assert.ok(ok1.quantity >= 0);

  // Bounded open containers
  assert.equal(rt.openContainer('ok2').ok, true);
  assert.equal(rt.openContainer('ok3').ok, true);
  assert.equal(rt.openContainer('bag').code, 'open_limit_reached');

  // Prototype-key rejection in actions/selection/filter
  assert.equal(rt.selectItem('__proto__').ok, false);
  assert.equal(rt.buildMoveItem('__proto__', 'bag').ok, false);
  assert.equal(rt.buildEquipItem('ok1', 'constructor').ok, false);
  rt.setFilter({ type: '__proto__' });
  assert.equal(rt.getSnapshot().filter.type, '');

  // Deep-frozen snapshots reject mutation
  assert.throws(() => { snap.cashBalance = 999999; }, TypeError);
  assert.throws(() => { snap.items.push({}); }, TypeError);
  assert.throws(() => { snap.items[0].name = 'hacked'; }, TypeError);
  assert.throws(() => { snap.equipment.hat = {}; }, TypeError);
  assert.throws(() => { snap.encumbrance.level = 'none'; }, TypeError);
  assert.throws(() => { snap.capacity.inventory.used = 0; }, TypeError);
});

test('mountInventoryPaperdollPanel renders tabbed pure DOM, handles interactions, resists XSS, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const xssName = '<img src=x onerror=alert(1)>';
  const actions = [];

  const rt = createInventoryPaperdollRuntime({
    inventoryCapacity: 50,
    maxCarryWeight: 100,
    items: [
      { id: 'item1', name: xssName, type: 'weapon', slots: ['weapon'], volume: 5, weight: 10, parentId: 'bag' },
      { id: 'bp1', name: 'Scout Pack', type: 'container', container: true, capacity: 25, volume: 2, weight: 2, parentId: 'bag' },
      { id: 'hat1', name: 'Bounty Helmet', type: 'armor', slots: ['hat'], volume: 2, weight: 4, parentId: 'worn', slot: 'hat' },
      { id: 'bank1', name: 'Credits Box', type: 'misc', volume: 1, weight: 1, parentId: 'bank' },
    ],
  });

  const panel = mountInventoryPaperdollPanel(container, rt, {
    document: doc,
    onAction: (res) => actions.push(res),
  });
  assert.equal(panel.el.dataset.parityFeature, 'inventory-paperdoll');
  assert.equal(container.children.length, 1);

  // Verify XSS payload is stored strictly in textContent
  const selectBtns = panel.el.findAll((n) => n.dataset.role === 'item-select-button');
  const xssBtn = selectBtns.find((b) => b.dataset.itemId === 'item1');
  assert.ok(xssBtn);
  assert.match(xssBtn.textContent, /<img src=x onerror=alert\(1\)>/);

  // Select item and trigger Equip, Move, Drop
  xssBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedItemId, 'item1');

  const slotSelect = panel.el.findAll((n) => n.dataset.role === 'slot-select')[0];
  slotSelect.value = 'weapon';
  panel.el.findAll((n) => n.dataset.role === 'equip-button')[0].dispatchEvent('click');
  assert.equal(actions[actions.length - 1].ok, true);
  assert.equal(actions[actions.length - 1].command.type, 'equip');

  const destSelect = panel.el.findAll((n) => n.dataset.role === 'dest-select')[0];
  destSelect.value = 'bp1';
  panel.el.findAll((n) => n.dataset.role === 'move-button')[0].dispatchEvent('click');
  assert.equal(actions[actions.length - 1].ok, true);
  assert.equal(actions[actions.length - 1].command.destContainerId, 'bp1');

  panel.el.findAll((n) => n.dataset.role === 'drop-button')[0].dispatchEvent('click');
  assert.equal(actions[actions.length - 1].ok, true);
  assert.equal(actions[actions.length - 1].command.type, 'drop');

  // Switch across all 4 tabs
  const tabBtns = panel.el.findAll((n) => n.dataset.role === 'tab-button');
  assert.equal(tabBtns.length, 4);
  for (const btn of tabBtns) {
    btn.dispatchEvent('click');
    assert.equal(btn.dataset.active, 'true');
  }

  // Equipment paperdoll renders all 16 slots and unequip works
  const paperdollSlots = panel.el.findAll((n) => n.dataset.role === 'paperdoll-slot');
  assert.equal(paperdollSlots.length, 16);
  const slotUnequip = panel.el.findAll((n) => n.dataset.role === 'slot-unequip-button')[0];
  assert.ok(slotUnequip);
  slotUnequip.dispatchEvent('click');
  assert.equal(actions[actions.length - 1].command.type, 'unequip');

  // Container tree open/close toggle
  const bpToggle = panel.el.findAll((n) => n.dataset.role === 'tree-toggle-button' && n.dataset.containerId === 'bp1')[0];
  assert.ok(bpToggle);
  bpToggle.dispatchEvent('click');
  assert.equal(rt.getSnapshot().openContainerIds.includes('bp1'), true);

  // Search box filters live
  const searchInput = panel.el.findAll((n) => n.dataset.role === 'search-input')[0];
  searchInput.value = 'Scout';
  searchInput.dispatchEvent('input');
  assert.deepEqual(rt.getSnapshot().filteredItems.map((i) => i.id), ['bp1']);

  // Idempotent destroy cleans up listeners and detaches element
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
});

test('static security & purity checks: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const libSrc = readFileSync(fileURLToPath(new URL('../lib/parity/live-inventory-paperdoll.js', import.meta.url)), 'utf8');
  const uiSrc = readFileSync(fileURLToPath(new URL('../public/parity-inventory-paperdoll.js', import.meta.url)), 'utf8');

  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(forbidden), false, `Forbidden sink in public/parity-inventory-paperdoll.js: ${forbidden}`);
  }

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib/parity/live-inventory-paperdoll.js must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public/parity-inventory-paperdoll.js must have zero Node-only usage');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib/parity/live-inventory-paperdoll.js contains host path');
  assert.equal(hostPathRe.test(uiSrc), false, 'public/parity-inventory-paperdoll.js contains host path');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  OBJECT_TAGS,
  BASELINE_PACKAGE_IDS,
  VECTOR_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  encodeGroupLotteryWindowCloseResults,
} from '../lib/parity/controller-wave2.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeGroupOpenLotteryWindow,
  encodeGroupCloseLotteryWindow,
  encodeGroupLotteryWindowHeartbeat,
} from '../lib/parity/controller-wave5.js';
import {
  CONTROLLER_WAVE6_CODES,
  encodeShowLootBox,
} from '../lib/parity/controller-wave6.js';
import { encodeCancelTicketMessage } from '../lib/parity/group-quest-messages.js';
import { parseParityControllerPayload } from '../lib/parity/index.js';
import { LOOT_RULES, createGroupLootRuntime } from '../lib/parity/live-group-loot.js';
import { mountGroupLootPanel } from '../public/parity-group-loot.js';

function u8(v) {
  return Buffer.from([v & 0xff]);
}

function u16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v & 0xffff, 0);
  return b;
}

function u32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function i16(v) {
  const b = Buffer.alloc(2);
  b.writeInt16LE(v, 0);
  return b;
}

function i32(v) {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v, 0);
  return b;
}

function f32(v) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v, 0);
  return b;
}

function id64(v) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v), 0);
  return b;
}

function str(s) {
  const raw = Buffer.from(s, 'utf8');
  return Buffer.concat([u16(raw.length), raw]);
}

function wide(s) {
  const raw = Buffer.from(s, 'utf16le');
  return Buffer.concat([u32(s.length), raw]);
}

function stringId(table, index, key) {
  return Buffer.concat([str(table), u32(index), str(key)]);
}

function vec3(x, y, z) {
  return Buffer.concat([f32(x), f32(y), f32(z)]);
}

function adVecBaseline(revision, items) {
  return Buffer.concat([u32(items.length), u32(revision), ...items]);
}

function adVecDelta(revision, changes) {
  return Buffer.concat([u32(changes.length), u32(revision), ...changes]);
}

function baseMsg(target, wireTag, packageId, fieldBuffers) {
  const payload = Buffer.concat([u16(fieldBuffers.length), ...fieldBuffers]);
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigUInt64LE(BigInt(target), 6);
  header.write(wireTag, 14, 4, 'ascii');
  header.writeUInt8(packageId, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function deltaMsg(target, wireTag, packageId, updates) {
  // updates: Array<[fieldIndex, Buffer]>
  const parts = [u16(updates.length)];
  for (const [index, data] of updates) {
    parts.push(u16(index), data);
  }
  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('DeltasMessage'), 2);
  header.writeBigUInt64LE(BigInt(target), 6);
  header.write(wireTag, 14, 4, 'ascii');
  header.writeUInt8(packageId, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function objCtrl(code, target, rawPayload) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value: 0,
    rawPayload,
  });
}

function makeClock(start = 1000) {
  let now = start;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
      return now;
    },
  };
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
      checked: false,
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
          fn({ type, target: node });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
    };
    for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML']) {
      Object.defineProperty(node, forbidden, {
        get: forbidHtml(forbidden),
        set: forbidHtml(forbidden),
      });
    }
    return node;
  }

  const doc = {
    createElement: makeNode,
  };
  Object.defineProperty(doc, 'write', { get: forbidHtml('document.write') });
  return { doc, makeNode };
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

test('GRUP BaselinesMessage 3/6 and DeltasMessage 6 update roster, metadata, loot rules, and gap tracking', () => {
  const clock = makeClock(5000);
  const rt = createGroupLootRuntime({ clock: clock.now, playerId: '100' });
  let notifications = 0;
  const unsub = rt.subscribe(() => {
    notifications += 1;
  });

  const grup3 = baseMsg('700', OBJECT_TAGS.GRUP, BASELINE_PACKAGE_IDS.SHARED, [
    f32(0),
    stringId('ui', 0, 'group'),
    wide('Group'),
    i32(0),
  ]);
  const grup6 = baseMsg('700', OBJECT_TAGS.GRUP, BASELINE_PACKAGE_IDS.SHARED_NP, [
    u32(2),
    stringId('', 0, ''),
    adVecBaseline(1, [
      Buffer.concat([id64('100'), str('Luke')]),
      Buffer.concat([id64('101'), str('Leia')]),
    ]),
    adVecBaseline(1, [Buffer.concat([id64('900'), i32(0)])]),
    str('Red Squadron'),
    i16(80),
    u32(42),
    id64('101'),
    u32(1), // masterLooter
    Buffer.concat([i32(10), i32(20)]),
    Buffer.concat([str('tatooine'), vec3(100, 0, -200)]),
  ]);

  assert.equal(rt.applyPacket(grup3).applied, true);
  assert.equal(rt.applyPacket(grup6).applied, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.groupId, '700');
  assert.equal(snap.groupName, 'Red Squadron');
  assert.equal(snap.groupLevel, 80);
  assert.equal(snap.formationNameCrc, 42);
  assert.equal(snap.lootRule, LOOT_RULES.MASTER_LOOTER);
  assert.equal(snap.lootCode, 'ML');
  assert.equal(snap.wireLootRule, 1);
  assert.equal(snap.leaderId, '100');
  assert.equal(snap.masterLooterId, '101');
  assert.deepEqual(
    snap.members.map((m) => [m.id, m.name, m.isLeader, m.isMasterLooter]),
    [
      ['100', 'Luke', true, false],
      ['101', 'Leia', false, true],
    ],
  );
  assert.equal(snap.shipFormationMembers.length, 1);
  assert.deepEqual(snap.pickupTimer, [10, 20]);
  assert.deepEqual(snap.pickupLocation, {
    planet: 'tatooine',
    position: { x: 100, y: 0, z: -200 },
  });

  // DeltasMessage 6: insert Han at index 2 (rev 2), rename group, switch lootRule to lottery (2)
  const grupDelta = deltaMsg('700', OBJECT_TAGS.GRUP, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [2, adVecDelta(2, [Buffer.concat([u8(VECTOR_DELTA_CMDS.INSERT), u16(2), id64('102'), str('Han')])])],
    [4, str('Rogue Squadron')],
    [8, u32(2)],
  ]);
  assert.equal(rt.applyPacket(grupDelta).applied, true);

  snap = rt.getSnapshot();
  assert.equal(snap.groupName, 'Rogue Squadron');
  assert.equal(snap.lootRule, LOOT_RULES.LOTTERY);
  assert.equal(snap.lootCode, 'LO');
  assert.equal(snap.wireLootRule, 2);
  assert.equal(snap.masterLooterId, null);
  assert.deepEqual(
    snap.members.map((m) => [m.id, m.name]),
    [
      ['100', 'Luke'],
      ['101', 'Leia'],
      ['102', 'Han'],
    ],
  );
  assert.equal(snap.stats.deltasApplied, 1);
  assert.equal(snap.gaps.length, 0);

  // Trigger a revision gap on groupMembers (jump from rev 2 -> rev 5 with 1 change)
  const gapDelta = deltaMsg('700', OBJECT_TAGS.GRUP, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [2, adVecDelta(5, [Buffer.concat([u8(VECTOR_DELTA_CMDS.SET), u16(0), id64('100'), str('Luke Skywalker')])])],
  ]);
  assert.equal(rt.applyPacket(gapDelta).applied, true);
  assert.equal(rt.getSnapshot().gaps.length, 1);
  assert.equal(rt.getSnapshot().gaps[0].fieldName, 'groupMembers');

  // Verify snapshot immutability
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.members), true);
  assert.equal(Object.isFrozen(snap.members[0]), true);
  assert.equal(Object.isFrozen(snap.stats), true);

  unsub();
  const prevCount = notifications;
  rt.setLootRule(LOOT_RULES.RANDOM);
  assert.equal(notifications, prevCount);
});

test('loot rules and master-looter validation work across aliases, wire codes, and clear', () => {
  const rt = createGroupLootRuntime({ clock: makeClock(1000).now, playerId: '10' });
  rt.applyMessage({ type: 'GroupMemberAdd', id: '10', name: 'Alpha', level: 90 });
  rt.applyMessage({ type: 'GroupMemberAdd', id: '11', name: 'Beta', level: 85 });

  assert.equal(rt.setLootRule('bogus_rule').ok, false);
  assert.equal(rt.setMasterLooter('999').ok, false);

  const mlRes = rt.setMasterLooter('11');
  assert.equal(mlRes.ok, true);
  assert.equal(mlRes.lootRule, LOOT_RULES.MASTER_LOOTER);
  assert.equal(mlRes.masterLooterId, '11');

  assert.equal(rt.setLootRule('LO').ok, true);
  assert.equal(rt.getSnapshot().lootRule, LOOT_RULES.LOTTERY);
  assert.equal(rt.getSnapshot().masterLooterId, null);

  assert.equal(rt.setLootRule(3).ok, true);
  assert.equal(rt.getSnapshot().lootRule, LOOT_RULES.RANDOM);

  assert.equal(rt.setLootRule(1, '10').ok, true);
  assert.equal(rt.getSnapshot().masterLooterId, '10');

  assert.equal(rt.setMasterLooter(null).ok, true);
  assert.equal(rt.getSnapshot().masterLooterId, null);
  assert.equal(rt.getSnapshot().lootRule, LOOT_RULES.FREE_FOR_ALL);

  // Disband via applyMessage
  assert.equal(rt.applyMessage({ type: 'GroupDisband' }).applied, true);
  assert.equal(rt.getSnapshot().members.length, 0);
});

test('loot lottery open, toggle, submit wire encoding, expiration, and CM_* packets', () => {
  const clock = makeClock(10_000);
  const rt = createGroupLootRuntime({ clock: clock.now, playerId: '100' });

  const opened = rt.openLottery(
    '5000',
    [
      { id: '6001', name: 'Krayt Pearl' },
      { id: '6002', name: 'Mandalorian Helmet' },
    ],
    25_000,
  );
  assert.equal(opened.containerId, '5000');
  assert.equal(opened.active, true);
  assert.equal(opened.remainingMs, 15_000);
  assert.equal(opened.items.length, 2);

  assert.equal(rt.toggleLotteryItem('5000', '6001', true).ok, true);
  assert.equal(rt.toggleLotteryItem('5000', '6002', true).ok, true);
  assert.equal(rt.toggleLotteryItem('5000', '6002', false).ok, true);
  assert.equal(rt.toggleLotteryItem('5000', '9999', true).ok, false);

  const submitted = rt.submitLotteryChoice('5000');
  assert.equal(submitted.ok, true);
  assert.deepEqual(submitted.selectedItems, ['6001']);
  assert.ok(submitted.packet instanceof Uint8Array);

  // Verify the emitted packet decodes cleanly via the real parity controller codec
  const decodedPayload = parseParityControllerPayload(1088, submitted.packet.subarray(26));
  assert.deepEqual(decodedPayload, {
    code: 1088,
    type: 'CM_groupLotteryWindowCloseResults',
    containerId: '5000',
    selectedItems: ['6001'],
  });

  // Double-submit and post-submit toggle are rejected
  assert.equal(rt.submitLotteryChoice('5000').code, 'already_submitted');
  assert.equal(rt.toggleLotteryItem('5000', '6001', false).code, 'already_submitted');

  // Expiration test
  rt.openLottery('5001', [{ id: '7001', name: 'Holocron' }], 12_000);
  clock.advance(2_000);
  assert.equal(rt.toggleLotteryItem('5001', '7001', true).code, 'expired');
  assert.equal(rt.submitLotteryChoice('5001').code, 'expired');

  // Wire ObjControllerMessage codecs: CM_showLootBox, CM_groupOpenLotteryWindowOnClient,
  // CM_groupLotteryWindowHeartbeat, CM_groupCloseLotteryWindowOnClient, CM_groupLotteryWindowCloseResults
  const showBox = objCtrl(CONTROLLER_WAVE6_CODES.CM_showLootBox, '8000', encodeShowLootBox({ items: ['8101', '8102'] }));
  assert.equal(rt.applyPacket(showBox).applied, true);
  assert.equal(rt.getSnapshot().lotteries.find((l) => l.containerId === '8000').items.length, 2);

  const openPkt = objCtrl(CONTROLLER_WAVE5_CODES.CM_groupOpenLotteryWindowOnClient, '100', encodeGroupOpenLotteryWindow({ id: '8001' }));
  const hbPkt = objCtrl(CONTROLLER_WAVE5_CODES.CM_groupLotteryWindowHeartbeat, '100', encodeGroupLotteryWindowHeartbeat({ id: '8001' }));
  const resultsPkt = objCtrl(1088, '100', encodeGroupLotteryWindowCloseResults({ containerId: '8000', selectedItems: ['8102'] }));
  const closePkt = objCtrl(CONTROLLER_WAVE5_CODES.CM_groupCloseLotteryWindowOnClient, '100', encodeGroupCloseLotteryWindow({ id: '8001' }));
  assert.equal(rt.applyPacket(openPkt).applied, true);
  assert.equal(rt.applyPacket(hbPkt).applied, true);
  assert.equal(rt.applyPacket(resultsPkt).applied, true);
  assert.equal(rt.applyPacket(closePkt).applied, true);
  assert.equal(rt.getSnapshot().lotteries.find((l) => l.containerId === '8001').closed, true);
  assert.deepEqual(rt.getSnapshot().lotteries.find((l) => l.containerId === '8000').submittedItems, ['8102']);

  // group-quest-messages.js wire packet dispatch
  const ticketPkt = encodeCancelTicketMessage({ ticketId: 42, comment: 'resolved', stationId: 7 });
  const ticketRes = rt.applyPacket(ticketPkt);
  assert.equal(ticketRes.applied, true);
  assert.equal(ticketRes.domain, 'groupQuest');
  assert.equal(rt.getSnapshot().lastGroupQuestMessage.type, 'CancelTicketMessage');
  assert.equal(rt.getSnapshot().lastGroupQuestMessage.ticketId, 42);

  rt.reset();
  assert.equal(rt.getSnapshot().lotteries.length, 0);
  assert.equal(rt.getSnapshot().members.length, 0);
  assert.equal(rt.getSnapshot().lastGroupQuestMessage, null);
});

test('mountGroupLootPanel renders roster, leader/ML controls, loot rule selector, and interactive lottery with pure DOM', () => {
  const { doc, makeNode } = makeMockDocument();
  const container = makeNode('div');
  const clock = makeClock(20_000);
  const rt = createGroupLootRuntime({ clock: clock.now, playerId: '100' });

  rt.applyMessage({ type: 'GroupMemberAdd', id: '100', name: 'Luke', level: 80 });
  rt.applyMessage({ type: 'GroupMemberAdd', id: '101', name: 'Leia', level: 80 });
  rt.openLottery('9001', [{ id: '9101', name: 'Saber Crystal' }, { id: '9102', name: 'Bacta Tank' }], 40_000);

  const panel = mountGroupLootPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'group-loot');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'group-loot');
  assert.equal(container.children.length, 1);

  const ruleSelect = findAll(panel.el, (n) => n.dataset?.role === 'loot-rule-select')[0];
  assert.ok(ruleSelect);
  assert.equal(ruleSelect.value, LOOT_RULES.FREE_FOR_ALL);

  // Switch loot rule via select change event
  ruleSelect.value = LOOT_RULES.LOTTERY;
  ruleSelect.dispatchEvent('change');
  assert.equal(rt.getSnapshot().lootRule, LOOT_RULES.LOTTERY);

  // Click "Set ML" for Leia (101)
  const leiaMlBtn = findAll(panel.el, (n) => n.dataset?.role === 'set-master-looter' && n.dataset?.memberId === '101')[0];
  assert.ok(leiaMlBtn);
  leiaMlBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().masterLooterId, '101');
  assert.equal(rt.getSnapshot().lootRule, LOOT_RULES.MASTER_LOOTER);

  // Toggle Saber Crystal checkbox and submit lottery choice
  const crystalBox = findAll(
    panel.el,
    (n) => n.dataset?.role === 'lottery-item-checkbox' && n.dataset?.itemId === '9101',
  )[0];
  assert.ok(crystalBox);
  crystalBox.checked = true;
  crystalBox.dispatchEvent('change');
  assert.deepEqual(rt.getSnapshot().lotteries[0].selectedItemIds, ['9101']);

  const submitBtn = findAll(
    panel.el,
    (n) => n.dataset?.role === 'submit-lottery' && n.dataset?.containerId === '9001',
  )[0];
  assert.ok(submitBtn);
  submitBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().lotteries[0].submitted, true);

  // Explicit update() with XSS-like group name must use textContent only (no HTML sink)
  panel.update({
    ...rt.getSnapshot(),
    groupName: '<img src=x onerror=alert(1)>',
  });
  const titleEl = findAll(panel.el, (n) => n.dataset?.role === 'group-title')[0];
  assert.equal(titleEl.textContent, '<img src=x onerror=alert(1)>');

  // Destroy cleans up listeners and detaches from container
  panel.destroy();
  assert.equal(container.children.length, 0);
  const afterSelect = findAll(panel.el, (n) => n.dataset?.role === 'loot-rule-select')[0];
  assert.equal(afterSelect.listenerCount('change'), 0);

  // Updates after destroy must not throw or re-mount
  rt.setLootRule(LOOT_RULES.RANDOM);
  assert.equal(container.children.length, 0);
});

test('static sink check confirms zero unsafe DOM/code-exec sinks or node:* imports', () => {
  const runtimeSrc = readFileSync(
    fileURLToPath(new URL('../lib/parity/live-group-loot.js', import.meta.url)),
    'utf8',
  );
  const panelSrc = readFileSync(
    fileURLToPath(new URL('../public/parity-group-loot.js', import.meta.url)),
    'utf8',
  );

  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];

  for (const re of forbiddenSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-group-loot.js matched forbidden sink ${re}`);
    assert.equal(re.test(runtimeSrc), false, `lib/parity/live-group-loot.js matched forbidden sink ${re}`);
  }

  assert.equal(/from\s+['"]node:/.test(runtimeSrc), false, 'runtime must be browser-safe (no node:* imports)');
  assert.equal(/from\s+['"]node:/.test(panelSrc), false, 'panel must have zero node:* imports');
  assert.equal(/\bBuffer\b/.test(runtimeSrc), false, 'runtime must avoid Node Buffer globals');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'panel must have zero external deps/imports');
});

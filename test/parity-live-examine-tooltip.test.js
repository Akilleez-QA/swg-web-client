import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import {
  createExamineTooltipRuntime,
  stripSwgColorTags,
  formatStringIdLabel,
  compareAttributeRows,
  clampTooltipAnchor,
  MAX_PINNED_WINDOWS,
} from '../lib/parity/live-examine-tooltip.js';
import {
  encodeAttributeListMessage,
  parseObjectMenuSelectMessage,
} from '../lib/parity/core-world-messages.js';
import { CONTROLLER_WAVE6_CODES, encodeSetAttribute, encodeSetMaxAttribute } from '../lib/parity/controller-wave6.js';
import { CONTROLLER_WAVE7_CODES, encodeAttributesDirty } from '../lib/parity/controller-wave7.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { RADIAL_MENU_TYPES } from '../lib/parity/radial-examine-models.js';
import { mountExamineTooltipPanel } from '../public/parity-examine-tooltip.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class PacketWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  text(s = '') { const raw = Buffer.from(s, 'utf8'); this.u16(raw.length); this.parts.push(raw); return this; }
  wide(s = '') { const raw = Buffer.from(s, 'utf16le'); this.u32(s.length); this.parts.push(raw); return this; }
  build() { return Buffer.concat(this.parts); }
}

function makeWireMessage(name, memberCount, body = Buffer.alloc(0)) {
  const hdr = new PacketWriter().u16(memberCount).u32(opcode(name)).build();
  return Buffer.concat([hdr, body]);
}

function makeObjControllerPacket(code, targetId, payloadBuf = Buffer.alloc(0), flags = 0, value = 0) {
  const hdr = new PacketWriter()
    .u16(5)
    .u32(opcode('ObjControllerMessage'))
    .u32(flags)
    .i32(code)
    .id(targetId)
    .f32(value)
    .build();
  return Buffer.concat([hdr, payloadBuf]);
}

function makeBaselinePacket(objectId, tag, packageId, payloadBuf) {
  const hdr = new PacketWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id(objectId)
    .build();
  const tagBuf = Buffer.from(tag, 'ascii');
  const meta = new PacketWriter().u8(packageId).u32(payloadBuf.length).build();
  return Buffer.concat([hdr, tagBuf, meta, payloadBuf]);
}

function writeStringId(w, table = 'weapon_name', index = 0, key = 'pistol_cdef') {
  return w.text(table).u32(index).text(key);
}

function makeWeaoSharedPayload(opts = {}) {
  const w = new PacketWriter();
  // ClientObject shared (4): complexity, nameStringId, objectName, volume
  w.f32(opts.complexity ?? 12.5);
  writeStringId(w, opts.nameTable ?? 'weapon_name', 0, opts.nameKey ?? 'rifle_t21');
  w.wide(opts.objectName ?? '\\#ff8800T-21 Repeating Blaster\\#.');
  w.i32(opts.volume ?? 1);
  // TangibleObject shared (9): pvpFactionId, pvpType, appearanceData, components, condition, count, damageTaken, maxHitPoints, visible
  w.u32(0).i32(0).text('').u32(0).u32(0); // empty AutoDeltaSet
  w.i32(opts.condition ?? 0).i32(0).i32(0).i32(opts.maxHitPoints ?? 1000).u8(1);
  // WeaponObject shared (7): attackSpeed, accuracy, minRange, maxRange, damageType, elementalType, elementalValue
  w.f32(opts.attackSpeed ?? 2.25)
    .i32(opts.accuracy ?? 12)
    .f32(opts.minRange ?? 0)
    .f32(opts.maxRange ?? 64)
    .i32(opts.damageType ?? 2)
    .i32(opts.elementalType ?? 32)
    .i32(opts.elementalValue ?? 18);
  return Buffer.concat([new PacketWriter().u16(20).build(), w.build()]);
}

// Minimal deterministic MockDOM (zero innerHTML / outerHTML / insertAdjacentHTML).
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.textContent = '';
    this.className = '';
    this.disabled = false;
    this.hidden = false;
    this.listeners = new Map();
  }
  get firstChild() { return this.children[0] ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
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
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(type) {
    const list = [...(this.listeners.get(type) ?? [])];
    for (const fn of list) fn({ type, target: this });
  }
  click() {
    if (!this.disabled) this.dispatchEvent('click');
  }
  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }
  listenerCount() {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    for (const child of this.children) total += child.listenerCount();
    return total;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

test('createExamineTooltipRuntime exposes frozen exact API surface', () => {
  const runtime = createExamineTooltipRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(Object.keys(runtime).sort(), [
    'applyMessage',
    'applyPacket',
    'buildAttributeRequest',
    'closeWindow',
    'getSnapshot',
    'hideTooltip',
    'openExamine',
    'pinWindow',
    'reset',
    'setCompareTarget',
    'showTooltip',
    'subscribe',
    'unpinWindow',
  ]);
  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(snap.maxPinned, MAX_PINNED_WINDOWS);
  assert.equal(snap.activeWindowId, null);
  assert.deepEqual(snap.pinnedIds, []);
  assert.deepEqual(snap.windows, []);
  assert.equal(snap.tooltip, null);
  assert.equal(snap.compare, null);
});

test('stripSwgColorTags safely strips SWG escapes and control chars while keeping markup literal', () => {
  assert.equal(stripSwgColorTags('\\#ff8800Masterwork Blaster\\#.'), 'Masterwork Blaster');
  assert.equal(stripSwgColorTags('Item \\#pcontrast1 Great\\#. Sword'), 'Item Great Sword');
  assert.equal(stripSwgColorTags('\\#00ff00+15\\#.'), '+15');
  assert.equal(stripSwgColorTags('bad\x00\x07\x1ftext'), 'badtext');
  assert.equal(stripSwgColorTags('<script>alert(1)</script>'), '<script>alert(1)</script>');
  assert.equal(stripSwgColorTags('\\#ff0000<img src=x onerror=alert(1)>\\#.'), '<img src=x onerror=alert(1)>');
  assert.equal(stripSwgColorTags(null), '');
  assert.equal(stripSwgColorTags(12345), '');
  const huge = 'a'.repeat(5000);
  assert.equal(stripSwgColorTags(huge, 128).length, 128);
});

test('formatStringIdLabel formats @table:key strings, StringId objects, and guards prototype keys', () => {
  assert.equal(formatStringIdLabel('@obj_attr_n:cat_wpn_damage.wpn_damage_min'), 'Min Damage');
  assert.equal(formatStringIdLabel('@ui_examine:armor_eff_kinetic'), 'Kinetic Protection');
  assert.equal(formatStringIdLabel('@weapon_name:rifle_t21'), 'Rifle T21');
  assert.equal(formatStringIdLabel({ table: 'obj_attr_n', index: 0, name: 'wpn_attack_speed' }), 'Attack Speed');
  assert.equal(formatStringIdLabel({ table: 'weapon_name', index: 0, key: 'carbine_dxr6' }), 'Carbine Dxr6');
  assert.equal(formatStringIdLabel('__proto__'), '');
  assert.equal(formatStringIdLabel('constructor'), '');
  assert.equal(formatStringIdLabel('prototype'), '');
  assert.equal(formatStringIdLabel('\\#pcontrast1@obj_attr_n:max_range\\#.'), 'Max Range');
});

test('real wire codec integration: OpenExamineWindow, AttributeListMessage, GetAuctionDetailsResponse, and ObjControllerMessage', () => {
  const runtime = createExamineTooltipRuntime({ selfId: '999' });

  // 1. OpenExamineWindow
  const openPkt = makeWireMessage('OpenExamineWindow', 2, new PacketWriter().id(1001n).build());
  const openRes = runtime.applyPacket(openPkt);
  assert.equal(openRes.applied, true);
  assert.equal(openRes.event, 'examine:open');
  assert.equal(runtime.getSnapshot().activeWindowId, '1001');

  // 2. AttributeListMessage (with SWG color tags)
  const attrPkt = encodeAttributeListMessage({
    networkId: '1001',
    staticItemName: 'weapon_rifle_t21',
    revision: 2,
    data: [
      { name: 'cat_wpn_damage.wpn_damage_min', value: '\\#ffaa00120\\#.' },
      { name: 'cat_wpn_damage.wpn_damage_max', value: '240' },
      { name: 'cat_wpn_damage.wpn_attack_speed', value: '2.1' },
      { name: 'condition', value: '950/1000' },
    ],
  });
  const attrRes = runtime.applyPacket(attrPkt);
  assert.equal(attrRes.applied, true);
  assert.equal(attrRes.event, 'examine:attributes');
  assert.equal(attrRes.rowCount, 4);

  const w1 = runtime.getSnapshot().windows.find((w) => w.id === '1001');
  assert.ok(w1);
  assert.equal(w1.category, 'weapon');
  assert.equal(w1.staticItemName, 'weapon_rifle_t21');
  assert.equal(w1.revision, 2);
  assert.equal(w1.rows.find((r) => r.key === 'cat_wpn_damage.wpn_damage_min')?.value, '120');

  // 3. Stale revision rejected
  const stalePkt = encodeAttributeListMessage({
    networkId: '1001',
    staticItemName: 'stale',
    revision: 1,
    data: [{ name: 'volume', value: '99' }],
  });
  const staleRes = runtime.applyPacket(stalePkt);
  assert.equal(staleRes.applied, false);
  assert.equal(staleRes.reason, 'staleRevision');

  // 4. CM_attributesDirty (556)
  const dirtyPkt = makeObjControllerPacket(
    CONTROLLER_WAVE7_CODES.CM_attributesDirty,
    1001n,
    encodeAttributesDirty(),
  );
  const dirtyRes = runtime.applyPacket(dirtyPkt);
  assert.equal(dirtyRes.applied, true);
  assert.equal(dirtyRes.event, 'examine:dirty');
  assert.equal(runtime.getSnapshot().windows.find((w) => w.id === '1001')?.dirty, true);

  // 5. CM_setAttribute (329) & CM_setMaxAttribute (330)
  const setAttrPkt = makeObjControllerPacket(
    CONTROLLER_WAVE6_CODES.CM_setAttribute,
    1001n,
    encodeSetAttribute({ attribute: 0, value: 850 }),
  );
  assert.equal(runtime.applyPacket(setAttrPkt).applied, true);
  const setMaxPkt = makeObjControllerPacket(
    CONTROLLER_WAVE6_CODES.CM_setMaxAttribute,
    1001n,
    encodeSetMaxAttribute({ attribute: 0, value: 1000 }),
  );
  assert.equal(runtime.applyPacket(setMaxPkt).applied, true);
  const w1After = runtime.getSnapshot().windows.find((w) => w.id === '1001');
  assert.equal(w1After.rows.find((r) => r.key === 'health')?.value, '850');
  assert.equal(w1After.rows.find((r) => r.key === 'max_health')?.value, '1000');

  const setMindPkt = makeObjControllerPacket(
    CONTROLLER_WAVE6_CODES.CM_setAttribute,
    1001n,
    encodeSetAttribute({ attribute: 4, value: 500 }),
  );
  const setMindRes = runtime.applyPacket(setMindPkt);
  assert.equal(setMindRes.applied, false);
  assert.equal(setMindRes.reason, 'nonVitalAttribute');
  const setConstPkt = makeObjControllerPacket(
    CONTROLLER_WAVE6_CODES.CM_setMaxAttribute,
    1001n,
    encodeSetMaxAttribute({ attribute: 1, value: 200 }),
  );
  assert.equal(runtime.applyPacket(setConstPkt).applied, false);
  const w1AfterNonVital = runtime.getSnapshot().windows.find((w) => w.id === '1001');
  assert.equal(w1AfterNonVital.rows.find((r) => r.key === 'mind'), undefined);
  assert.equal(w1AfterNonVital.rows.find((r) => r.key === 'max_constitution'), undefined);

  // 6. GetAuctionDetailsResponse
  const detailsBody = new PacketWriter()
    .id(2002n)
    .wide('\\#00ff00Exceptional armor\\#.')
    .u32(2)
    .text('armor_eff_kinetic').wide('65%')
    .text('armor_health_encumbrance').wide('0')
    .text('object/tangible/wearables/armor/composite/armor_composite_chest_plate.iff')
    .text('appearance/armor_composite_chest.sat')
    .build();
  const auctionPkt = makeWireMessage('GetAuctionDetailsResponse', 2, detailsBody);
  const auctionRes = runtime.applyPacket(auctionPkt);
  assert.equal(auctionRes.applied, true);
  assert.equal(auctionRes.event, 'examine:auctionDetails');
  const w2 = runtime.getSnapshot().windows.find((w) => w.id === '2002');
  assert.ok(w2);
  assert.equal(w2.category, 'armor');
  assert.equal(w2.description, 'Exceptional armor');
  assert.equal(w2.rows.find((r) => r.key === 'armor_eff_kinetic')?.value, '65%');
  assert.equal(w2.rows.find((r) => r.key === 'armor_health_encumbrance'), undefined);

  // 7. Unknown opcode ignored gracefully
  const unknownPkt = makeWireMessage('NonExistentFakeMessage_999', 1);
  const unkRes = runtime.applyPacket(unknownPkt);
  assert.equal(unkRes.applied, false);
  assert.equal(unkRes.reason, 'unknownOpcode');

  // 8. Malformed / non-Uint8Array packets throw LoginError('protocol')
  assert.throws(() => runtime.applyPacket('not-bytes'), LoginError);
  assert.throws(() => runtime.applyPacket(new Uint8Array(2)), LoginError);
});

test('real wire baseline ingestion (BaselinesMessage WEAO) seeds weapon attributes without clobbering AttributeListMessage', () => {
  const runtime = createExamineTooltipRuntime();

  // Apply message directly matching parseExtObjectMessage output for WEAO (and raw BaselinesMessage packet test via CREO/TANO)
  const baseRes = runtime.applyMessage({
    type: 'BaselinesMessage',
    objectId: '3003',
    wireTag: OBJECT_TAGS.WEAO,
    fields: {
      objectName: '\\#ffdd00DL-44 Heavy Blaster\\#.',
      complexity: 18,
      volume: 1,
      attackSpeed: 1.8,
      accuracy: 15,
      minRange: 0,
      maxRange: 35,
      damageType: 2, // Energy
      elementalType: 32, // Heat
      elementalValue: 25,
    },
  });
  assert.equal(baseRes.applied, true);
  runtime.openExamine('3003');
  let win = runtime.getSnapshot().windows.find((w) => w.id === '3003');
  assert.equal(win.title, 'DL-44 Heavy Blaster');
  assert.equal(win.category, 'weapon');
  assert.equal(win.rows.find((r) => r.key === 'wpn_attack_speed')?.value, '1.8');
  assert.equal(win.rows.find((r) => r.key === 'cat_wpn_damage.wpn_damage_type')?.value, 'Energy');
  assert.equal(win.rows.find((r) => r.key === 'elemental_type')?.value, 'Heat');

  // Rich AttributeListMessage overrides baseline defaults
  runtime.applyPacket(encodeAttributeListMessage({
    networkId: '3003',
    staticItemName: 'dl44_custom',
    revision: 5,
    data: [
      { name: 'wpn_attack_speed', value: '1.5' },
      { name: 'wpn_damage_min', value: '180' },
    ],
  }));

  // Subsequent baseline must NOT clobber server AttributeListMessage value
  runtime.applyMessage({
    type: 'BaselinesMessage',
    objectId: '3003',
    wireTag: OBJECT_TAGS.WEAO,
    fields: {
      attackSpeed: 2.9,
      maxRange: 40,
    },
  });
  win = runtime.getSnapshot().windows.find((w) => w.id === '3003');
  assert.equal(win.rows.find((r) => r.key === 'wpn_attack_speed')?.value, '1.5');
  assert.equal(win.rows.find((r) => r.key === 'wpn_range_max')?.value, '40');

  // Also test real wire BaselinesMessage for WEAO package 3 end-to-end via applyPacket
  const weaoPkt = makeBaselinePacket(4004n, OBJECT_TAGS.WEAO, 3, makeWeaoSharedPayload());
  const wireBaseRes = runtime.applyPacket(weaoPkt);
  assert.equal(wireBaseRes.applied, true);
  assert.equal(wireBaseRes.event, 'examine:baseline');
  runtime.openExamine('4004');
  const wireWin = runtime.getSnapshot().windows.find((w) => w.id === '4004');
  assert.equal(wireWin.title, 'T-21 Repeating Blaster');
  assert.equal(wireWin.category, 'weapon');
  assert.equal(wireWin.rows.find((r) => r.key === 'wpn_attack_speed')?.value, '2.25');
  assert.equal(wireWin.rows.find((r) => r.key === 'wpn_range_max')?.value, '64');
  assert.equal(wireWin.rows.find((r) => r.key === 'elemental_value')?.value, '18');
  assert.equal(wireWin.rows.find((r) => r.key === 'max_hit_points')?.value, '1000');

  // Truncated/invalid TANO wire payload must throw LoginError('protocol') cleanly
  const badTanoPkt = makeBaselinePacket(4005n, OBJECT_TAGS.TANO, 3, new PacketWriter().u16(2).f32(10).build());
  assert.throws(() => runtime.applyPacket(badTanoPkt), LoginError);
});

test('multi-window pinning enforces bounded cap (6 pinned + active)', () => {
  const runtime = createExamineTooltipRuntime({ maxPinned: 6 });

  for (let i = 1; i <= 7; i += 1) {
    const id = String(100 + i);
    const open = runtime.openExamine(id, {
      title: `Item ${i}`,
      rows: [['volume', String(i)]],
    });
    assert.equal(open.ok, true);
    if (i <= 6) {
      const pin = runtime.pinWindow(id);
      assert.equal(pin.ok, true);
      assert.equal(pin.pinnedCount, i);
    }
  }

  // 7th window is active alongside 6 pinned windows (total 7)
  let snap = runtime.getSnapshot();
  assert.equal(snap.pinnedIds.length, 6);
  assert.equal(snap.activeWindowId, '107');
  assert.equal(snap.windows.length, 7);

  // Attempting to pin the 7th window fails at cap
  const overPin = runtime.pinWindow('107');
  assert.equal(overPin.ok, false);
  assert.equal(overPin.reason, 'maxPinnedReached');

  // Duplicate pin is idempotent
  const dupPin = runtime.pinWindow('101');
  assert.equal(dupPin.ok, true);
  assert.equal(dupPin.alreadyPinned, true);

  // Unpin one, then pin 107 succeeds
  assert.equal(runtime.unpinWindow('101').ok, true);
  assert.equal(runtime.pinWindow('107').ok, true);
  snap = runtime.getSnapshot();
  assert.equal(snap.pinnedIds.length, 6);
  assert.equal(snap.pinnedIds.includes('107'), true);

  // Closing removes window and clears compare/tooltip if matching
  runtime.setCompareTarget('107');
  runtime.showTooltip('107', { x: 100, y: 100 });
  assert.equal(runtime.closeWindow('107').ok, true);
  snap = runtime.getSnapshot();
  assert.equal(snap.compareTargetId, null);
  assert.equal(snap.tooltip, null);
});

test('compareAttributeRows and setCompareTarget compute accurate numeric/percent/ratio/range diffs and guard prototype keys', () => {
  const diff = compareAttributeRows(
    [
      { key: 'wpn_damage_min', value: '100' },
      { key: 'wpn_attack_speed', value: '2.5' },
      { key: 'armor_eff_kinetic', value: '50%' },
      { key: 'condition', value: '800/1000' },
      { key: 'damage_range', value: '100-200' },
      { key: '__proto__', value: '999' },
      { key: 'constructor', value: '888' },
      { key: 'only_in_base', value: '42' },
    ],
    [
      { key: 'wpn_damage_min', value: '125' },
      { key: 'wpn_attack_speed', value: '2.0' },
      { key: 'armor_eff_kinetic', value: '45%' },
      { key: 'condition', value: '950/1000' },
      { key: 'damage_range', value: '120-240' },
      { key: 'prototype', value: '777' },
      { key: 'only_in_target', value: '11' },
    ],
  );

  assert.equal(diff.byKey.wpn_damage_min.formattedDelta, '+25');
  assert.equal(diff.byKey.wpn_damage_min.direction, 'up');
  assert.equal(diff.byKey.wpn_damage_min.polarity, 'better');

  // Lower attack speed is better
  assert.equal(diff.byKey.wpn_attack_speed.formattedDelta, '-0.5');
  assert.equal(diff.byKey.wpn_attack_speed.direction, 'down');
  assert.equal(diff.byKey.wpn_attack_speed.polarity, 'better');

  assert.equal(diff.byKey.armor_eff_kinetic.formattedDelta, '-5%');
  assert.equal(diff.byKey.armor_eff_kinetic.polarity, 'worse');

  assert.equal(diff.byKey.condition.formattedDelta, '+150');
  assert.equal(diff.byKey.damage_range.formattedDelta, '+20 / +40');
  assert.equal(diff.byKey.only_in_base.status, 'only-base');
  assert.equal(diff.byKey.only_in_target.status, 'only-target');

  // Prototype keys completely ignored
  assert.equal(Object.hasOwn(diff.byKey, '__proto__'), false);
  assert.equal(Object.hasOwn(diff.byKey, 'constructor'), false);
  assert.equal(Object.hasOwn(diff.byKey, 'prototype'), false);
  assert.equal(Object.prototype.polluted, undefined);
  assert.deepEqual(diff.counts, {
    total: 7,
    better: 4,
    worse: 1,
    equal: 0,
    onlyBase: 1,
    onlyTarget: 1,
  });
});

test('tooltip anchor clamping, non-finite guards, buildAttributeRequest round-trip, and immutable snapshots', () => {
  const runtime = createExamineTooltipRuntime({
    selfId: '77',
    viewport: { width: 800, height: 600 },
    tooltipSize: { width: 240, height: 120 },
    maxTooltipLines: 3,
  });

  // Clamping edge cases
  assert.deepEqual(
    clampTooltipAnchor({ x: -50, y: 9999 }, { width: 800, height: 600 }, { width: 240, height: 120 }),
    { x: 8, y: 472, width: 240, height: 120, clamped: true },
  );
  assert.deepEqual(
    clampTooltipAnchor({ x: NaN, y: Infinity }, { width: 800, height: 600 }, { width: 240, height: 120 }),
    { x: 8, y: 8, width: 240, height: 120, clamped: true },
  );

  runtime.openExamine('501', {
    title: 'Base Rifle',
    rows: [
      ['wpn_damage_min', '100'],
      ['wpn_damage_max', '200'],
      ['wpn_attack_speed', '2.4'],
      ['volume', '1'],
    ],
  });
  runtime.openExamine('502', {
    title: 'Upgraded Rifle',
    rows: [
      ['wpn_damage_min', '130'],
      ['wpn_damage_max', '240'],
      ['wpn_attack_speed', '2.1'],
      ['volume', '1'],
    ],
  });
  runtime.setCompareTarget('501');
  runtime.showTooltip('502', { x: 900, y: 500 });

  // buildAttributeRequest round-trips cleanly
  const req = runtime.buildAttributeRequest('502');
  assert.equal(req.ok, true);
  assert.equal(req.selectedItemId, RADIAL_MENU_TYPES.EXAMINE);
  const parsed = parseObjectMenuSelectMessage(req.packet);
  assert.equal(parsed.playerId, '77');
  assert.equal(parsed.selectedItemId, RADIAL_MENU_TYPES.EXAMINE);
  assert.throws(() => runtime.buildAttributeRequest('0'), LoginError);
  assert.throws(() => runtime.buildAttributeRequest('abc'), LoginError);
  assert.throws(() => runtime.buildAttributeRequest(NaN), LoginError);

  const snap = runtime.getSnapshot();
  assert.equal(snap.tooltip.visible, true);
  assert.equal(snap.tooltip.lines.length, 3);
  assert.equal(snap.tooltip.anchor.x, 552);
  assert.equal(snap.tooltip.anchor.y, 472);
  assert.equal(snap.tooltip.anchor.clamped, true);
  assert.equal(snap.tooltip.compareCounts.better, 3);

  // Snapshot immutability checks
  assert.throws(() => { snap.activeWindowId = '0'; }, TypeError);
  assert.throws(() => { snap.pinnedIds.push('999'); }, TypeError);
  assert.throws(() => { snap.windows.push({}); }, TypeError);
  assert.throws(() => { snap.windows[0].title = 'hacked'; }, TypeError);
  assert.throws(() => { snap.windows[0].rows[0].value = 'hacked'; }, TypeError);
  assert.throws(() => { snap.tooltip.anchor.x = 0; }, TypeError);
  assert.throws(() => { snap.stats.packets = 999; }, TypeError);
});

test('mountExamineTooltipPanel renders multi-cards, diff badges, tooltip, XSS-safe text, buttons, and idempotent destroy', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const runtime = createExamineTooltipRuntime({
    selfId: '42',
    viewport: { width: 1024, height: 768 },
    tooltipSize: { width: 280, height: 140 },
  });
  const requests = [];

  const panel = mountExamineTooltipPanel(container, runtime, {
    document: doc,
    onRequest: (req) => requests.push(req),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'examine-tooltip');
  assert.equal(container.children.length, 1);

  // Open two items including XSS payload and SWG color tags
  runtime.openExamine('10', {
    title: '\\#ff0000<script>alert(1)</script>\\#.',
    category: 'weapon',
    description: '<img src=x onerror=alert(2)>',
    rows: [
      ['wpn_damage_min', '100'],
      ['wpn_attack_speed', '2.5'],
    ],
  });
  runtime.pinWindow('10');
  runtime.openExamine('20', {
    title: 'Better Carbine',
    category: 'weapon',
    rows: [
      ['wpn_damage_min', '140'],
      ['wpn_attack_speed', '2.0'],
    ],
  });

  let cards = panel.el.findAll((el) => el.dataset?.role === 'window-card');
  assert.equal(cards.length, 2);

  // Verify XSS payloads rendered as literal textContent (color tags stripped)
  const titles = panel.el.findAll((el) => el.dataset?.role === 'card-title').map((el) => el.textContent);
  assert.equal(titles[0], '<script>alert(1)</script>');
  assert.equal(titles[1], 'Better Carbine');
  const desc = panel.el.findAll((el) => el.dataset?.role === 'description')[0];
  assert.equal(desc.textContent, '<img src=x onerror=alert(2)>');

  // Click Compare on card 10
  const cmpBtn10 = panel.el.findAll((el) => el.dataset?.action === 'compare' && el.dataset?.objectId === '10')[0];
  assert.ok(cmpBtn10);
  cmpBtn10.click();

  const badges = panel.el.findAll((el) => el.dataset?.role === 'diff-badge');
  assert.equal(badges.length, 2);
  assert.equal(badges[0].textContent, '+40');
  assert.equal(badges[0].dataset.deltaPolarity, 'better');
  assert.equal(badges[1].textContent, '-0.5');
  assert.equal(badges[1].dataset.deltaPolarity, 'better');

  // Click Request on card 20
  const reqBtn20 = panel.el.findAll((el) => el.dataset?.action === 'request' && el.dataset?.objectId === '20')[0];
  reqBtn20.click();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].objectId, '20');

  // Show tooltip and verify position & clamping
  runtime.showTooltip('20', { x: 2000, y: 1500 });
  const tip = panel.el.findAll((el) => el.dataset?.role === 'tooltip')[0];
  assert.equal(tip.hidden, false);
  assert.equal(tip.style.left, '736px');
  assert.equal(tip.style.top, '620px');
  assert.equal(tip.dataset.clamped, 'true');

  // Unpin card 10 via UI button
  const unpinBtn10 = panel.el.findAll((el) => el.dataset?.action === 'unpin' && el.dataset?.objectId === '10')[0];
  unpinBtn10.click();
  assert.deepEqual(runtime.getSnapshot().pinnedIds, []);

  // Close card 20 via UI button
  const closeBtn20 = panel.el.findAll((el) => el.dataset?.action === 'close' && el.dataset?.objectId === '20')[0];
  closeBtn20.click();
  assert.equal(runtime.getSnapshot().windows.length, 0);

  // Destroy is idempotent, unsubscribes, cleans listeners, and detaches element
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);

  // Post-destroy updates are ignored
  runtime.openExamine('99', { title: 'After Destroy', rows: [['volume', '1']] });
  cards = panel.el.findAll((el) => el.dataset?.role === 'window-card');
  assert.equal(cards.length, 0);
});

test('static security check: zero unsafe sinks, zero node:* imports, zero host paths, zero Math.random', () => {
  const files = [
    'public/parity-examine-tooltip.js',
    'lib/parity/live-examine-tooltip.js',
  ];
  const unsafeRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new\s+Function\s*\()/;
  const nodeImportRe = /from\s+['"]node:/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(unsafeRe.test(src), false, `${rel} contains unsafe HTML/eval sink`);
    assert.equal(nodeImportRe.test(src), false, `${rel} imports node:* builtin`);
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${rel} uses Math.random()`);
  }
});

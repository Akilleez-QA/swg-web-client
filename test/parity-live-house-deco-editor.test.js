import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  CELL_POSITION_LIMIT,
  dequantizeUpdateTransform,
  wrapAngle,
} from '../lib/parity/ground-kinematics.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  HOUSE_DECO_BUILDING_TAG,
  HOUSE_DECO_DEFAULT_BOUNDS,
  HOUSE_DECO_SCHEMA_VERSION,
  createHouseDecoEditorRuntime,
  formatMoveCommands,
  formatRotateCommands,
  inspectBuildingPacket,
} from '../lib/parity/live-house-deco-editor.js';
import { mountHouseDecoEditorPanel } from '../public/parity-house-deco-editor.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

function makeBuioPacket() {
  const payload = Buffer.alloc(2);
  payload.writeUInt16LE(0, 0);
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(4242n, 6);
  header.write(OBJECT_TAGS.BUIO, 14, 4, 'ascii');
  header.writeUInt8(3, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = null;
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
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(handler);
    }

    removeEventListener(type, handler) {
      this.listeners.get(type)?.delete(handler);
    }

    dispatch(type) {
      const set = this.listeners.get(type);
      if (!set) return;
      for (const handler of [...set]) {
        handler({ type, target: this, currentTarget: this });
      }
    }

    queryAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) child.queryAll(pred, out);
      return out;
    }

    totalListeners() {
      let count = 0;
      for (const set of this.listeners.values()) count += set.size;
      for (const child of this.children) count += child.totalListeners();
      return count;
    }
  }

  const doc = {
    createElement(tag) {
      const el = new MockElement(tag);
      el.ownerDocument = doc;
      return el;
    },
  };
  const root = doc.createElement('div');
  return { doc, root };
}

test('house deco runtime wires BUIO tag and validates building packet inspection', () => {
  const rt = createHouseDecoEditorRuntime();
  const snap = rt.getSnapshot();
  assert.equal(snap.buildingTag, HOUSE_DECO_BUILDING_TAG);
  assert.equal(snap.buildingTag, OBJECT_TAGS.BUIO);
  assert.equal(snap.buildingSupported, true);
  assert.equal(snap.roomId, 'room_1');
  assert.equal(snap.itemCount, 0);
  assert.equal(snap.canUndo, false);
  assert.equal(snap.canRedo, false);
  assert.deepEqual(snap.bounds, HOUSE_DECO_DEFAULT_BOUNDS);

  const inspected = inspectBuildingPacket(makeBuioPacket());
  assert.ok(inspected);
  assert.equal(inspected.wireTag, OBJECT_TAGS.BUIO);
  assert.equal(inspected.target, '4242');
  assert.equal(inspected.supported, true);
  assert.equal(Object.isFrozen(inspected), true);
  assert.equal(inspectBuildingPacket(null), null);
});

test('setRoom switches rooms, preserves items, and enforces item caps', () => {
  const rt = createHouseDecoEditorRuntime({ roomId: 'foyer', maxItems: 2 });
  assert.equal(rt.setRoom('__proto__', 5).ok, false);
  assert.equal(rt.setRoom('bad id!', 5).ok, false);
  assert.equal(rt.setRoom('foyer', 0).ok, false);
  assert.equal(rt.setRoom('foyer', Number.NaN).ok, false);

  assert.equal(rt.placeItem({ id: 'table_1', name: 'Corellian Table', x: 1, y: 0, z: 2 }).ok, true);
  assert.equal(rt.placeItem({ id: 'chair_1', name: 'Cantina Chair', x: 2, y: 0, z: 2 }).ok, true);
  const capRes = rt.placeItem({ id: 'lamp_1', name: 'Wall Lamp' });
  assert.equal(capRes.ok, false);
  assert.equal(capRes.reason, 'room_cap');

  // Switch to a second room with its own cap and verify isolation
  assert.equal(rt.setRoom('vault', 1).ok, true);
  assert.equal(rt.getSnapshot().itemCount, 0);
  assert.equal(rt.placeItem({ id: 'safe_1', name: 'Strongbox' }).ok, true);
  assert.equal(rt.placeItem({ id: 'safe_2', name: 'Overflow' }).ok, false);

  // Switch back to foyer and verify items preserved; increase cap to allow third item
  assert.equal(rt.setRoom('foyer', 3).ok, true);
  assert.equal(rt.getSnapshot().itemCount, 2);
  assert.equal(rt.placeItem({ id: 'lamp_1', name: 'Wall Lamp' }).ok, true);
  assert.equal(rt.getSnapshot().itemCount, 3);

  // Lowering cap below current count rejects new placements until items are picked up
  assert.equal(rt.setRoom('foyer', 2).ok, true);
  assert.equal(rt.placeItem({ id: 'rug_1', name: 'Rug' }).reason, 'room_cap');
  assert.equal(rt.pickupItem('lamp_1').ok, true);
  assert.equal(rt.pickupItem('chair_1').ok, true);
  assert.equal(rt.placeItem({ id: 'rug_1', name: 'Rug' }).ok, true);
});

test('moveItem and rotateItem enforce bounds clamping, angle wrapping, quantization, and SWG commands', () => {
  const rt = createHouseDecoEditorRuntime({
    roomId: 'cell_7',
    bounds: { minX: -5, maxX: 5, minY: 0, maxY: 4, minZ: -6, maxZ: 6 },
  });

  assert.equal(rt.placeItem({ id: 'statue_1', name: 'Statue', x: 0, y: 0, z: 0 }).ok, true);

  // Reject non-finite deltas & invalid ids
  assert.equal(rt.moveItem('statue_1', Number.POSITIVE_INFINITY, 0, 0).reason, 'invalid_number');
  assert.equal(rt.moveItem('statue_1', Number.NaN, 0, 0).reason, 'invalid_number');
  assert.equal(rt.rotateItem('statue_1', Number.NaN, 0, 0).reason, 'invalid_number');
  assert.equal(rt.moveItem('missing', 1, 0, 0).reason, 'not_found');
  assert.equal(rt.moveItem('constructor', 1, 0, 0).reason, 'invalid_id');

  // Move exceeding positive bounds clamps cleanly and produces /move commands
  const moveRes = rt.moveItem('statue_1', 10, 8, 9);
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.clamped, true);
  assert.equal(moveRes.item.x, 5);
  assert.equal(moveRes.item.y, 4);
  assert.equal(moveRes.item.z, 6);
  assert.deepEqual(moveRes.commands, ['/move forward 600', '/move right 500', '/move up 400']);

  // Quantized cell transform round-trips cleanly via ground-kinematics helper
  const deq = dequantizeUpdateTransform({
    qx: moveRes.item.quantized.qx,
    qy: moveRes.item.quantized.qy,
    qz: moveRes.item.quantized.qz,
    qYaw: moveRes.item.quantized.qYaw,
    speed: 0,
    sequence: 0,
    parentId: 'cell_7',
    local: true,
  });
  assert.ok(deq);
  assert.equal(deq.position.x, 5);
  assert.equal(deq.position.y, 4);
  assert.equal(deq.position.z, 6);

  // Move exceeding negative bounds
  const moveNeg = rt.moveItem('statue_1', -20, -10, -20);
  assert.equal(moveNeg.clamped, true);
  assert.equal(moveNeg.item.x, -5);
  assert.equal(moveNeg.item.y, 0);
  assert.equal(moveNeg.item.z, -6);
  assert.deepEqual(moveNeg.commands, ['/move back 1200', '/move left 1000', '/move down 400']);

  // Rotate wraps angles into (-PI, PI] and formats /rotate commands
  const rotRes = rt.rotateItem('statue_1', Math.PI * 1.5, Math.PI / 6, -Math.PI / 3);
  assert.equal(rotRes.ok, true);
  assert.equal(rotRes.item.yaw, wrapAngle(Math.PI * 1.5));
  assert.ok(Math.abs(rotRes.item.yaw + Math.PI / 2) < 1e-9);
  assert.deepEqual(rotRes.commands, ['/rotate yaw 270', '/rotate pitch 30', '/rotate roll -60']);

  // Cell position limit caps configured bounds
  const hugeRt = createHouseDecoEditorRuntime({
    bounds: {
      minX: -99999,
      maxX: 99999,
      minY: -99999,
      maxY: 99999,
      minZ: -99999,
      maxZ: 99999,
    },
  });
  assert.equal(hugeRt.getSnapshot().bounds.maxX, CELL_POSITION_LIMIT);
  assert.equal(hugeRt.getSnapshot().bounds.minZ, -CELL_POSITION_LIMIT);

  assert.deepEqual(formatMoveCommands(0, 0, 0), []);
  assert.deepEqual(formatRotateCommands(0, 0, 0), []);
});

test('undo and redo stack tracks mutations and clears redo on new edits', () => {
  const rt = createHouseDecoEditorRuntime({ maxHistory: 3 });
  assert.equal(rt.undo().reason, 'empty_history');
  assert.equal(rt.redo().reason, 'empty_history');

  rt.placeItem({ id: 'desk_1', name: 'Desk', x: 0, y: 0, z: 0 });
  rt.moveItem('desk_1', 2, 0, 0);
  rt.rotateItem('desk_1', Math.PI / 2, 0, 0);
  assert.equal(rt.getSnapshot().undoDepth, 3);

  // Undo rotate
  assert.equal(rt.undo().ok, true);
  assert.equal(rt.getSnapshot().selectedItem.yaw, 0);
  assert.equal(rt.getSnapshot().selectedItem.x, 2);
  assert.equal(rt.getSnapshot().canRedo, true);

  // Undo move
  assert.equal(rt.undo().ok, true);
  assert.equal(rt.getSnapshot().selectedItem.x, 0);

  // Redo move
  assert.equal(rt.redo().ok, true);
  assert.equal(rt.getSnapshot().selectedItem.x, 2);

  // New mutation clears redo stack
  rt.pickupItem('desk_1');
  assert.equal(rt.getSnapshot().itemCount, 0);
  assert.equal(rt.getSnapshot().canRedo, false);
  assert.equal(rt.redo().reason, 'empty_history');

  // Undo pickup restores desk_1
  assert.equal(rt.undo().ok, true);
  assert.equal(rt.getSnapshot().itemCount, 1);
  assert.equal(rt.getSnapshot().selectedItem.id, 'desk_1');
});

test('exportLayout and importLayout round-trip and reject prototype keys, unknown keys, and bad numbers', () => {
  const rt = createHouseDecoEditorRuntime({ roomId: 'lounge', maxItems: 5 });
  rt.placeItem({ id: 'sofa_1', name: 'Naboo Sofa', template: 'object/tangible/furniture/naboo/sofa.iff', x: 1.5, y: 0, z: -2.25, yaw: 0.5 });
  rt.placeItem({ id: 'plant_1', name: 'Fern', x: -3, y: 0, z: 1 });

  const exported = rt.exportLayout();
  assert.equal(exported.version, HOUSE_DECO_SCHEMA_VERSION);
  assert.equal(exported.buildingTag, HOUSE_DECO_BUILDING_TAG);
  assert.equal(Object.isFrozen(exported), true);
  const json = JSON.stringify(exported);

  const rt2 = createHouseDecoEditorRuntime();
  const okImport = rt2.importLayout(json);
  assert.equal(okImport.ok, true);
  assert.equal(okImport.roomId, 'lounge');
  assert.equal(okImport.itemCount, 2);
  assert.equal(rt2.getSnapshot().selectedId, 'plant_1');
  assert.equal(rt2.getSnapshot().items[0].x, 1.5);

  const beforeSnap = rt2.getSnapshot();

  // Reject prototype-polluting keys via JSON string and object
  assert.equal(
    rt2.importLayout('{"version":1,"roomId":"lounge","items":[],"__proto__":{"polluted":true}}').reason,
    'prototype_key',
  );
  assert.equal(
    rt2.importLayout('{"version":1,"roomId":"lounge","items":[{"id":"x","__proto__":{"a":1}}]}').reason,
    'prototype_key',
  );
  assert.equal(
    rt2.importLayout('{"version":1,"roomId":"lounge","constructor":{},"items":[]}').reason,
    'prototype_key',
  );
  assert.equal(
    rt2.importLayout({ version: 1, roomId: 'lounge', bounds: { prototype: {} }, items: [] }).reason,
    'prototype_key',
  );

  // Reject invalid JSON, unknown keys, non-finite numbers, overflow, duplicate ids
  assert.equal(rt2.importLayout('{bad json').reason, 'invalid_json');
  assert.equal(rt2.importLayout({ version: 1, extra: 1, items: [] }).reason, 'unknown_key');
  assert.equal(
    rt2.importLayout({ version: 1, roomId: 'lounge', items: [{ id: 'a', x: Number.NaN }] }).reason,
    'invalid_number',
  );
  assert.equal(
    rt2.importLayout({ version: 1, roomId: 'lounge', items: [{ id: 'a', pitch: Number.POSITIVE_INFINITY }] }).reason,
    'invalid_number',
  );
  assert.equal(
    rt2.importLayout({ version: 1, roomId: 'lounge', maxItems: 1, items: [{ id: 'a' }, { id: 'b' }] }).reason,
    'room_cap',
  );
  assert.equal(
    rt2.importLayout({ version: 1, roomId: 'lounge', items: [{ id: 'dup' }, { id: 'dup' }] }).reason,
    'duplicate_id',
  );
  assert.equal(
    rt2.importLayout({ version: 2, roomId: 'lounge', items: [] }).reason,
    'unsupported_version',
  );

  // Atomic rollback: failed imports never alter existing state
  assert.deepEqual(rt2.getSnapshot(), beforeSnap);
  assert.equal(({}).polluted, undefined);
});

test('snapshots are deeply frozen and subscribe/reset work cleanly', () => {
  const rt = createHouseDecoEditorRuntime();
  const seen = [];
  const unsub = rt.subscribe((s) => seen.push(s.version));

  rt.placeItem({ id: 'lamp_a', name: 'Lamp A', x: 1, y: 0, z: 1 });
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.bounds), true);
  assert.equal(Object.isFrozen(snap.items), true);
  assert.equal(Object.isFrozen(snap.items[0]), true);
  assert.equal(Object.isFrozen(snap.items[0].quantized), true);
  assert.throws(() => { snap.bounds.maxX = 999; }, TypeError);
  assert.throws(() => { snap.items[0].x = 999; }, TypeError);

  unsub();
  unsub(); // idempotent
  rt.reset();
  assert.equal(seen.length, 1);
  assert.equal(rt.getSnapshot().itemCount, 0);
  assert.equal(rt.getSnapshot().canUndo, false);
});

test('mountHouseDecoEditorPanel renders tabbed pure DOM, handles interactions, XSS safely, and destroys idempotently', () => {
  const { doc, root } = createMockDom();
  const rt = createHouseDecoEditorRuntime({ roomId: 'hall_1', maxItems: 4 });
  const xssName = '<script>alert(1)</script><img src=x onerror=boom()>';
  rt.placeItem({ id: 'banner_1', name: xssName, x: 0, y: 0, z: 0 });

  const actions = [];
  const panel = mountHouseDecoEditorPanel(root, rt, {
    document: doc,
    moveStep: 1,
    rotateStepDeg: 45,
    onAction: (ev) => actions.push(ev),
  });

  assert.equal(panel.el.dataset.parityFeature, 'house-deco-editor');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'house-deco-editor');
  assert.equal(root.children.length, 1);

  const byRole = (role) => panel.el.queryAll((e) => e.getAttribute('data-role') === role)[0];
  const tabBtns = panel.el.queryAll((e) => e.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Room Items', 'Transform Controls', 'Import/Export']);

  const tabPanels = panel.el.queryAll((e) => e.getAttribute('role') === 'tabpanel');
  assert.equal(tabPanels[0].hidden, false);
  assert.equal(tabPanels[1].hidden, true);
  assert.equal(tabPanels[2].hidden, true);

  // XSS string appears strictly as textContent, never injected as element tags
  const selectBtns = panel.el.queryAll((e) => e.getAttribute('data-role') === 'select-item');
  assert.equal(selectBtns.length, 1);
  assert.ok(selectBtns[0].textContent.includes(xssName));
  assert.equal(panel.el.queryAll((e) => e.tagName === 'SCRIPT' || e.tagName === 'IMG').length, 0);

  // Place item via form
  byRole('place-id').value = 'table_a';
  byRole('place-name').value = 'Banquet Table';
  byRole('place-submit').dispatch('click');
  assert.equal(rt.getSnapshot().itemCount, 2);
  assert.equal(rt.getSnapshot().selectedId, 'table_a');

  // Switch to Transform Controls tab and move/rotate/undo/redo
  tabBtns[1].dispatch('click');
  assert.equal(tabPanels[0].hidden, true);
  assert.equal(tabPanels[1].hidden, false);

  byRole('move-right').dispatch('click');
  assert.equal(rt.getSnapshot().selectedItem.x, 1);
  assert.ok(byRole('command-readout').textContent.includes('/move right 100'));

  byRole('rotate-yaw-pos').dispatch('click');
  assert.ok(Math.abs(rt.getSnapshot().selectedItem.yaw - Math.PI / 4) < 1e-9);
  assert.ok(byRole('command-readout').textContent.includes('/rotate yaw 45'));

  byRole('undo').dispatch('click');
  assert.equal(rt.getSnapshot().selectedItem.yaw, 0);
  byRole('redo').dispatch('click');
  assert.ok(Math.abs(rt.getSnapshot().selectedItem.yaw - Math.PI / 4) < 1e-9);

  // Switch to Import/Export tab, export, test invalid import, then re-import valid
  tabBtns[2].dispatch('click');
  assert.equal(tabPanels[2].hidden, false);
  byRole('export-layout').dispatch('click');
  const savedJson = byRole('io-json').value;
  assert.ok(savedJson.includes('table_a'));

  byRole('io-json').value = '{"bad":';
  byRole('import-layout').dispatch('click');
  assert.ok(byRole('status').textContent.includes('invalid_json'));

  byRole('io-json').value = savedJson;
  byRole('import-layout').dispatch('click');
  assert.ok(byRole('status').textContent.includes('Imported 2 items'));

  assert.ok(actions.length >= 6);

  // Destroy cleans up DOM, listeners, and is idempotent
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  assert.equal(root.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  rt.moveItem('table_a', 1, 0, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only usage, and clean naming', () => {
  const libSrc = readFileSync(
    fileURLToPath(new URL('../lib/parity/live-house-deco-editor.js', import.meta.url)),
    'utf8',
  );
  const uiSrc = readFileSync(
    fileURLToPath(new URL('../public/parity-house-deco-editor.js', import.meta.url)),
    'utf8',
  );
  const testSrc = readFileSync(
    fileURLToPath(new URL('./parity-live-house-deco-editor.test.js', import.meta.url)),
    'utf8',
  );

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), []);

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*\(|\b(?:innerHTML|outerHTML)\s*=|\bnew\s+Function\s*\(/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public panel must contain zero unsafe sinks');
  assert.equal(unsafeSinkRe.test(libSrc), false, 'runtime must contain zero unsafe sinks');

  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(forbiddenWordRe.test(libSrc), false, 'forbidden word in lib');
  assert.equal(forbiddenWordRe.test(uiSrc), false, 'forbidden word in public');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'forbidden word in test');
});

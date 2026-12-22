import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  CM_CODES,
  CM_FLAGS,
  OBJECT_MENU_FLAGS,
  decodeObjectMenuRequest,
  encodeObjectMenuRequest,
  encodeObjControllerMessage,
  parseObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import { encodeObjectMenuDirty } from '../lib/parity/controller-wave7.js';
import {
  encodeObjectMenuSelectMessage,
  parseObjectMenuSelectMessage,
} from '../lib/parity/core-world-messages.js';
import { parseParityMessage } from '../lib/parity/index.js';
import {
  RADIAL_MENU_FLAGS,
  RADIAL_MENU_TYPES,
} from '../lib/parity/radial-examine-models.js';
import {
  RADIAL_CONTEXT_LIMITS,
  RADIAL_KEY_BINDINGS,
  createRadialContextRuntime,
} from '../lib/parity/live-radial-context.js';
import { mountRadialContextPanel } from '../public/parity-radial-context.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

// --- Minimal deterministic mock DOM (zero unsafe sinks) ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.disabled = false;
    this.hidden = false;
    this.tabIndex = 0;
    this.listeners = new Map();
    this.focused = false;
    this._textContent = '';
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    this._textContent = String(value ?? '');
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  appendChild(child) {
    if (!child) return child;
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

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event) {
    const evt = {
      type: event.type,
      key: event.key ?? '',
      code: event.code ?? '',
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      target: this,
    };
    const set = this.listeners.get(event.type);
    if (set) {
      for (const fn of [...set]) fn(evt);
    }
    return evt;
  }

  click() {
    if (this.disabled) return null;
    return this.dispatchEvent({ type: 'click' });
  }

  focus() {
    this.focused = true;
    this.ownerDocument.activeElement = this;
    this.dispatchEvent({ type: 'focus' });
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.queryAll(predicate, out);
    return out;
  }

  queryFirst(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.queryFirst(predicate);
      if (found) return found;
    }
    return null;
  }

  listenerCount() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    for (const child of this.children) total += child.listenerCount();
    return total;
  }
}

function createMockDocument() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function makeMenuControllerPacket(code, target, payloadObj) {
  const body = encodeObjectMenuRequest(payloadObj);
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value: 0,
    rawPayload: body,
  });
}

// ---------------------------------------------------------------------------
// 1. Frozen runtime API & immutable snapshots
// ---------------------------------------------------------------------------
test('createRadialContextRuntime returns frozen API and deeply frozen snapshots', () => {
  const runtime = createRadialContextRuntime({ selfId: '9001', maxDepth: 4 });
  assert.equal(Object.isFrozen(runtime), true);

  const expectedMethods = [
    'applyPacket',
    'applyMessage',
    'openRadial',
    'closeRadial',
    'selectSubmenu',
    'triggerItem',
    'buildMenuRequest',
    'buildMenuSelect',
    'getSnapshot',
    'subscribe',
    'reset',
  ];
  assert.deepEqual(Object.keys(runtime).sort(), expectedMethods.sort());

  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.anchor), true);
  assert.equal(Object.isFrozen(snap.navigation), true);
  assert.equal(Object.isFrozen(snap.navigation.bindings), true);
  assert.equal(Object.isFrozen(snap.items), true);
  assert.equal(Object.isFrozen(snap.visibleItems), true);
  assert.equal(Object.isFrozen(snap.stack), true);
  assert.equal(Object.isFrozen(snap.stats), true);
  assert.equal(snap.open, false);
  assert.equal(snap.dirty, false);
  assert.equal(snap.requestorId, '9001');
  assert.throws(() => {
    snap.open = true;
  }, TypeError);
  assert.throws(() => {
    snap.navigation.count = 99;
  }, TypeError);
  assert.deepEqual(snap.navigation.bindings, RADIAL_KEY_BINDINGS);
});

// ---------------------------------------------------------------------------
// 2. Real wire codec round-trip (CM 326, CM 327, CM 555, ObjectMenuSelectMessage)
// ---------------------------------------------------------------------------
test('round-trips CM_objectMenuRequest/Response, CM_objectMenuDirty, and ObjectMenuSelectMessage codecs', () => {
  const runtime = createRadialContextRuntime({
    selfId: '1001',
    viewportWidth: 1024,
    viewportHeight: 768,
  });

  // Outgoing menu request
  const req = runtime.buildMenuRequest('5001', {
    entries: [
      { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: OBJECT_MENU_FLAGS.F_enabled, label: 'Examine' },
    ],
  });
  assert.equal(req.ok, true);
  assert.equal(req.code, CM_CODES.CM_objectMenuRequest);
  assert.equal(req.sequence, 1);

  const decodedReqEnv = parseObjControllerMessage(req.packet);
  assert.equal(decodedReqEnv.code, CM_CODES.CM_objectMenuRequest);
  assert.equal(decodedReqEnv.target, '1001');
  const decodedReqPayload = decodeObjectMenuRequest(decodedReqEnv.rawPayload);
  assert.equal(decodedReqPayload.targetId, '5001');
  assert.equal(decodedReqPayload.requestorId, '1001');
  assert.equal(decodedReqPayload.sequence, 1);
  assert.equal(decodedReqPayload.entries.length, 1);

  // Incoming CM_objectMenuResponse (327) with nested submenu + server/client items
  const responsePacket = makeMenuControllerPacket(CM_CODES.CM_objectMenuResponse, '1001', {
    targetId: '5001',
    requestorId: '1001',
    sequence: 42,
    entries: [
      { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Examine' },
      { id: 2, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_USE, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Use' },
      { id: 3, parent: 0, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU1, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Terminal' },
      { id: 4, parent: 3, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU2, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Withdraw' },
      { id: 5, parent: 3, menuItemType: RADIAL_MENU_TYPES.ITEM_DESTROY, flags: 0, label: 'Destroy' },
    ],
  });
  const res = runtime.applyPacket(responsePacket);
  assert.equal(res.applied, true);
  assert.equal(res.event, 'response');
  assert.equal(res.count, 5);
  assert.equal(res.snapshot.open, true);
  assert.equal(res.snapshot.objectId, '5001');
  assert.equal(res.snapshot.sequence, 42);
  assert.equal(res.snapshot.lastServerSequence, 42);
  assert.equal(res.snapshot.visibleItems.length, 3);
  assert.equal(res.snapshot.itemsBySource.server, 5);
  assert.equal(res.snapshot.itemsBySource.client, 0);

  // Incoming CM_objectMenuDirty (555) marks menu stale
  const dirtyPacket = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code: CM_CODES.CM_objectMenuDirty,
    target: '1001',
    value: 0,
    rawPayload: encodeObjectMenuDirty({}),
  });
  const dirtyRes = runtime.applyPacket(dirtyPacket);
  assert.equal(dirtyRes.applied, true);
  assert.equal(dirtyRes.event, 'dirty');
  assert.equal(dirtyRes.snapshot.dirty, true);
  assert.equal(dirtyRes.snapshot.stats.dirtyCount, 1);

  // Outgoing ObjectMenuSelectMessage round-trip
  const sel = runtime.buildMenuSelect('5001', 2);
  assert.equal(sel.ok, true);
  const parsedSel = parseParityMessage(sel.packet);
  assert.equal(parsedSel.type, 'ObjectMenuSelectMessage::MESSAGE_TYPE');
  assert.equal(parsedSel.playerId, '1001');
  assert.equal(parsedSel.selectedItemId, 2);
  assert.deepEqual(parseObjectMenuSelectMessage(sel.packet), parsedSel);

  // Disabled item refused by buildMenuSelect
  const blockedSel = runtime.buildMenuSelect('5001', 5);
  assert.equal(blockedSel.ok, false);
  assert.equal(blockedSel.packet, null);

  // Incoming ObjectMenuSelectMessage echo updates selection & history
  const echoPacket = encodeObjectMenuSelectMessage({
    playerId: '2002',
    selectedItemId: 4,
  });
  const echoRes = runtime.applyPacket(echoPacket);
  assert.equal(echoRes.applied, true);
  assert.equal(echoRes.event, 'select');
  assert.equal(echoRes.snapshot.lastSelection.playerId, '2002');
  assert.equal(echoRes.snapshot.lastSelection.menuId, 4);
  assert.equal(echoRes.snapshot.history.length, 1);
});

// ---------------------------------------------------------------------------
// 3. Hierarchy depth cap, server vs client origin, submenu nav, trigger, history
// ---------------------------------------------------------------------------
test('enforces depth cap, tracks server vs client items, navigates submenus, and triggers actions', () => {
  const runtime = createRadialContextRuntime({
    selfId: '777',
    maxDepth: 2,
    maxHistory: 2,
    owned: true,
    closeOnTrigger: false,
  });

  const opened = runtime.openRadial('888', { x: 400, y: 300 }, [
    { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Examine' },
    { id: 2, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_MOVE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Move' },
    { id: 3, parent: 2, menuItemType: RADIAL_MENU_TYPES.ITEM_MOVE_FORWARD, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Forward' },
    { id: 4, parent: 3, menuItemType: RADIAL_MENU_TYPES.ITEM_MOVE_UP, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Up' },
    { id: 5, parent: 4, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU1, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Too Deep' },
    { id: 6, parent: 0, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU1, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Server Action' },
    { id: 7, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_DROP, flags: 0, label: 'Drop (Disabled)' },
  ]);

  assert.equal(opened.ok, true);
  assert.equal(opened.snapshot.itemsBySource.client, 5);
  assert.equal(opened.snapshot.itemsBySource.server, 2);
  assert.ok(opened.rejectedReasons.includes('maxDepthExceeded'));

  // Submenu enter & back
  const triggerBranch = runtime.triggerItem(2);
  assert.equal(triggerBranch.ok, true);
  assert.equal(triggerBranch.kind, 'submenu');
  assert.equal(triggerBranch.snapshot.activeParentId, 2);
  assert.equal(triggerBranch.snapshot.navigation.canGoBack, true);
  assert.equal(triggerBranch.snapshot.stack.length, 2);

  // Depth-2 child submenu works; node 5 at depth 3 is blocked by maxDepthExceeded
  const sub3 = runtime.selectSubmenu(3);
  assert.equal(sub3.ok, true);
  assert.equal(sub3.snapshot.activeDepth, 2);

  const sub4 = runtime.selectSubmenu(4);
  assert.equal(sub4.ok, false);
  assert.equal(sub4.reason, 'maxDepthExceeded');

  // Return to root
  const back = runtime.selectSubmenu('back');
  assert.equal(back.ok, true);
  assert.equal(back.snapshot.activeParentId, 2);
  const root = runtime.selectSubmenu(0);
  assert.equal(root.ok, true);
  assert.equal(root.snapshot.activeParentId, 0);

  // Client examine action triggers with no server packet
  const ex = runtime.triggerItem(1);
  assert.equal(ex.ok, true);
  assert.equal(ex.kind, 'action');
  assert.equal(ex.origin, 'client');
  assert.equal(ex.packet, null);

  // Server action triggers with ObjectMenuSelectMessage packet
  const srv = runtime.triggerItem(6);
  assert.equal(srv.ok, true);
  assert.equal(srv.kind, 'action');
  assert.equal(srv.origin, 'server');
  assert.ok(srv.packet instanceof Uint8Array);
  assert.equal(parseObjectMenuSelectMessage(srv.packet).selectedItemId, 6);

  // Disabled item rejected
  const dis = runtime.triggerItem(7);
  assert.equal(dis.ok, false);
  assert.equal(dis.packet, undefined);

  // Third valid trigger caps history at maxHistory = 2
  runtime.triggerItem(1);
  assert.equal(runtime.getSnapshot().history.length, 2);
  assert.equal(runtime.getSnapshot().history[0].menuId, 6);
  assert.equal(runtime.getSnapshot().history[1].menuId, 1);
});

// ---------------------------------------------------------------------------
// 4. RadialMenuTree safety integration (cycles, orphans, range, disabled parent)
// ---------------------------------------------------------------------------
test('rejects cycles, orphans, out-of-range and blocks children of disabled parents via RadialMenuTree', () => {
  const runtime = createRadialContextRuntime({
    selfId: '10',
    range: 12,
    maxRange: 6,
    owned: false,
  });

  const res = runtime.applyMessage({
    type: 'CM_objectMenuResponse',
    targetId: '20',
    targetCategory: 'Creature',
    range: 12,
    entries: [
      { id: 1, parent: 2, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Cycle A' },
      { id: 2, parent: 1, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Cycle B' },
      { id: 3, parent: 99, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Orphan' },
      { id: 4, parent: 0, menuItemType: RADIAL_MENU_TYPES.CONVERSE_START, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Converse' },
      { id: 5, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_OPEN, flags: 0, label: 'Disabled Parent' },
      { id: 6, parent: 5, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Blocked Child' },
    ],
  });

  assert.equal(res.applied, true);
  assert.ok(res.rejectedReasons.includes('cycle'));
  assert.ok(res.rejectedReasons.includes('orphan'));

  const child = res.snapshot.items.find((i) => i.id === 6);
  assert.ok(child);
  assert.equal(child.blocked, true);
  assert.equal(child.enabled, false);

  const converse = res.snapshot.items.find((i) => i.id === 4);
  assert.ok(converse);
  assert.equal(converse.reason, 'Move within 6 m');
});

// ---------------------------------------------------------------------------
// 5. Anchor clamping, ring navigation metadata, prototype/non-finite guards
// ---------------------------------------------------------------------------
test('clamps anchors, computes ring navigation metadata, and guards prototype keys & non-finite inputs', () => {
  const runtime = createRadialContextRuntime({
    viewportWidth: 800,
    viewportHeight: 600,
    edgePadding: 20,
    menuRadius: 80,
    maxEntries: 4,
  });

  // Top-left out-of-bounds anchor
  const r1 = runtime.openRadial('300', { x: -500, y: -50 }, [
    { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'A' },
    { id: 2, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_USE, flags: 0, label: 'B' },
    { id: 3, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_PICKUP, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'C' },
    { id: 4, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_OPEN, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'D' },
    { id: 5, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_DROP, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Dropped by cap' },
  ]);
  assert.equal(r1.anchor.x, 100);
  assert.equal(r1.anchor.y, 100);
  assert.equal(r1.anchor.clamped, true);
  assert.equal(r1.count, 4);
  assert.ok(r1.rejectedReasons.includes('maxEntriesExceeded'));

  const nav = r1.snapshot.navigation;
  assert.equal(nav.count, 4);
  assert.equal(nav.enabledCount, 3);
  assert.equal(nav.stepDeg, 90);
  assert.deepEqual(nav.ringAnglesDeg, [0, 90, 180, 270]);
  assert.equal(nav.focusedIndex, 0);
  assert.equal(nav.nextIndex, 1);
  assert.equal(nav.prevIndex, 3);
  assert.equal(nav.firstEnabledIndex, 0);
  assert.equal(nav.lastEnabledIndex, 3);

  // Non-finite anchors fall back cleanly to center and mark clamped
  const r2 = runtime.openRadial('300', { x: Number.NaN, y: Number.POSITIVE_INFINITY });
  assert.equal(r2.anchor.x, 400);
  assert.equal(r2.anchor.y, 300);
  assert.equal(r2.anchor.clamped, true);

  // Bottom-right overflow clamp
  const r3 = runtime.openRadial('300', { x: 99999, y: 99999 });
  assert.equal(r3.anchor.x, 700);
  assert.equal(r3.anchor.y, 500);
  assert.equal(r3.anchor.clamped, true);

  // Prototype-key poisoning rejected without polluting Object.prototype
  const protoMsg = JSON.parse('{"type":"CM_objectMenuResponse","targetId":"300","__proto__":{"polluted":true},"entries":[]}');
  assert.equal(runtime.applyMessage(protoMsg).applied, false);
  assert.equal(({}).polluted, undefined);

  const protoEntry = JSON.parse('{"id":1,"parent":0,"menuItemType":7,"flags":1,"__proto__":{"bad":1}}');
  const r4 = runtime.openRadial('300', { x: 200, y: 200 }, [protoEntry]);
  assert.equal(r4.count, 0);
  assert.ok(r4.rejectedReasons.includes('forbiddenKey'));

  // Invalid IDs, truncated/detached packets, sparse arrays
  assert.equal(runtime.openRadial('0').ok, false);
  assert.equal(runtime.openRadial('not-an-id').ok, false);
  assert.equal(runtime.buildMenuRequest(0).ok, false);
  assert.equal(runtime.buildMenuSelect('300', 0).ok, false);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2, 3])).applied, false);
  assert.equal(runtime.applyPacket('not-bytes').applied, false);

  const sparse = new Array(2);
  sparse[1] = { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: 'Sparse Ok' };
  const rSparse = runtime.openRadial('300', { x: 200, y: 200 }, sparse);
  assert.equal(rSparse.count, 1);
  assert.ok(rSparse.rejectedReasons.includes('sparseEntry'));

  // Subscriber error isolation + reset
  let seenEvents = 0;
  const unsubBad = runtime.subscribe(() => { throw new Error('listener boom'); });
  const unsubGood = runtime.subscribe(() => { seenEvents += 1; });
  const resetSnap = runtime.reset();
  assert.equal(seenEvents, 1);
  assert.equal(resetSnap.open, false);
  assert.equal(resetSnap.objectId, null);
  assert.equal(resetSnap.history.length, 0);
  unsubBad();
  unsubGood();
  runtime.closeRadial();
  assert.equal(seenEvents, 1);
});

// ---------------------------------------------------------------------------
// 6. Mock-DOM panel: ARIA roles, submenu/back, keyboard, XSS, idempotent destroy
// ---------------------------------------------------------------------------
test('mountRadialContextPanel renders ARIA menu, handles submenu/keyboard, prevents XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createRadialContextRuntime({ selfId: '10', closeOnTrigger: true });
  const panel = mountRadialContextPanel(container, runtime, { document: doc, title: 'Actions' });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'radial-context');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'radial-context');
  assert.equal(container.children.length, 1);
  assert.equal(panel.el.hidden, true);

  const xssLabel = '<img src=x onerror=alert(1)><script>evil()</script>';
  runtime.openRadial('42', { x: -20, y: 200 }, [
    { id: 1, parent: 0, menuItemType: RADIAL_MENU_TYPES.EXAMINE, flags: RADIAL_MENU_FLAGS.F_enabled, label: xssLabel },
    { id: 2, parent: 0, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU1, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'More' },
    { id: 3, parent: 2, menuItemType: RADIAL_MENU_TYPES.SERVER_MENU2, flags: RADIAL_MENU_FLAGS.F_enabled | RADIAL_MENU_FLAGS.F_serverNotify, label: 'Execute' },
    { id: 4, parent: 0, menuItemType: RADIAL_MENU_TYPES.ITEM_DROP, flags: 0, label: 'Locked' },
  ]);

  assert.equal(panel.el.hidden, false);
  assert.equal(panel.el.dataset.anchorClamped, 'true');

  const menuEl = panel.el.queryFirst((n) => n.getAttribute('role') === 'menu');
  assert.ok(menuEl);
  const items = panel.el.queryAll((n) => n.getAttribute('role') === 'menuitem');
  assert.equal(items.length, 3);
  assert.equal(items[1].getAttribute('aria-haspopup'), 'menu');
  assert.equal(items[2].getAttribute('aria-disabled'), 'true');
  assert.equal(items[2].disabled, true);

  // XSS safety: literal textContent, zero injected script/img elements
  const firstLabel = items[0].queryFirst((n) => n.dataset?.role === 'label');
  assert.equal(firstLabel.textContent, xssLabel);
  assert.equal(panel.el.queryAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Keyboard ArrowRight wraps and Enter opens submenu
  const eRight = panel.el.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
  assert.equal(eRight.defaultPrevented, true);
  assert.equal(doc.activeElement, items[1]);

  const eEnter = panel.el.dispatchEvent({ type: 'keydown', key: 'Enter' });
  assert.equal(eEnter.defaultPrevented, true);
  assert.equal(runtime.getSnapshot().activeParentId, 2);

  // Submenu back button is visible and returns to root
  const subItems = panel.el.queryAll((n) => n.getAttribute('role') === 'menuitem');
  assert.equal(subItems.length, 1);
  assert.equal(subItems[0].queryFirst((n) => n.dataset?.role === 'label').textContent, 'Execute');

  const backBtn = panel.el.queryFirst((n) => n.dataset?.action === 'back');
  assert.equal(backBtn.disabled, false);
  backBtn.click();
  assert.equal(runtime.getSnapshot().activeParentId, 0);

  // Enter submenu again, press Backspace -> back to root, then Escape -> closes
  const rootItems = panel.el.queryAll((n) => n.getAttribute('role') === 'menuitem');
  rootItems[1].click();
  assert.equal(runtime.getSnapshot().activeParentId, 2);
  panel.el.dispatchEvent({ type: 'keydown', key: 'Backspace' });
  assert.equal(runtime.getSnapshot().activeParentId, 0);
  panel.el.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(runtime.getSnapshot().open, false);
  assert.equal(panel.el.hidden, true);

  // Destroy is strictly idempotent and detaches DOM + listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);
  panel.destroy();
  panel.update(runtime.getSnapshot());
  assert.equal(container.children.length, 0);
});

// ---------------------------------------------------------------------------
// 7. Static security, zero-Node-dep, zero-unsafe-sink checks
// ---------------------------------------------------------------------------
test('static checks confirm zero Node deps, zero Buffer, zero host paths, zero Math.random, and zero unsafe DOM sinks', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-radial-context.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-radial-context.js'), 'utf8');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new\s+Function\s*\()/;

  for (const [label, src] of [
    ['lib/parity/live-radial-context.js', runtimeSrc],
    ['public/parity-radial-context.js', panelSrc],
  ]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${label} must not use Math.random`);
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host paths`);
  }

  assert.equal(unsafeSinkRe.test(panelSrc), false, 'public/parity-radial-context.js must contain zero unsafe DOM sinks');
  assert.ok(RADIAL_CONTEXT_LIMITS.MAX_DEPTH_CAP >= 4);
});

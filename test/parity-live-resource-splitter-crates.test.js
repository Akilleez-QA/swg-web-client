import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUCTION_RESULT_NAMES } from '../lib/parity/economy-messages.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  RESOURCE_ATTRIBUTE_KEYS,
  RESOURCE_SPLITTER_LIMITS,
  RESOURCE_SPLITTER_TABS,
  createResourceSplitterCratesRuntime,
} from '../lib/parity/live-resource-splitter-crates.js';
import { mountResourceSplitterCratesPanel } from '../public/parity-resource-splitter-crates.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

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

  dispatch(event) {
    if (this.disabled && event === 'click') return;
    for (const handler of [...(this.listeners.get(event) ?? [])]) {
      handler({ type: event, target: this });
    }
  }

  click() {
    this.dispatch('click');
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  allText() {
    const parts = [];
    if (this.textContent) parts.push(this.textContent);
    for (const child of this.children) parts.push(child.allText());
    return parts.join(' ');
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

test('runtime exports frozen API, wires existing parity constants, and returns deeply frozen null-proto snapshots', () => {
  assert.ok(Object.isFrozen(RESOURCE_SPLITTER_LIMITS));
  assert.ok(Object.isFrozen(RESOURCE_SPLITTER_TABS));
  assert.ok(Object.isFrozen(RESOURCE_ATTRIBUTE_KEYS));
  assert.equal(RESOURCE_SPLITTER_LIMITS.maxStackQuantity, 100_000);
  assert.equal(RESOURCE_SPLITTER_LIMITS.fcytWireTag, SHIP_OBJECT_TAGS.FCYT);
  assert.equal(RESOURCE_SPLITTER_LIMITS.rcnoWireTag, SHIP_OBJECT_TAGS.RCNO);
  assert.ok(AUCTION_RESULT_NAMES.includes(RESOURCE_SPLITTER_LIMITS.inCrateResult));
  assert.deepEqual([...RESOURCE_SPLITTER_TABS], ['splitter', 'crates']);

  const rt = createResourceSplitterCratesRuntime();
  assert.ok(Object.isFrozen(rt));
  for (const name of [
    'addResourceStack',
    'splitStack',
    'mergeStacks',
    'packCrate',
    'unpackCrate',
    'setFilter',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[name], 'function', `missing method ${name}`);
  }

  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.conservation));
  assert.ok(Object.isFrozen(snap.wire));
  assert.equal(snap.wire.fcytTag, SHIP_OBJECT_TAGS.FCYT);
  assert.equal(snap.wire.rcnoTag, SHIP_OBJECT_TAGS.RCNO);
  assert.equal(snap.wire.hasFcytSchema, PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.FCYT));
  assert.equal(snap.wire.hasRcnoSchema, PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.RCNO));
  assert.equal(Object.getPrototypeOf(snap.stacksById), null);
  assert.equal(Object.getPrototypeOf(snap.cratesById), null);
  assert.equal(Object.getPrototypeOf(snap.unitsByType), null);
  assert.equal(snap.stacksById.__proto__, undefined);
  assert.throws(() => { snap.conservation.conserved = false; }, TypeError);
  assert.throws(() => { snap.stacks.push({}); }, TypeError);
});

test('resource splitter enforces exact unit conservation across splits and full/partial merges', () => {
  const rt = createResourceSplitterCratesRuntime();

  const added1 = rt.addResourceStack({
    id: 'iron_1',
    resourceType: 'iron_bronzium',
    name: 'Bronzium Iron',
    quantity: 80_000,
    attributes: { OQ: 912, MA: 745, SR: 620 },
  });
  assert.equal(added1.ok, true);
  assert.equal(added1.stack.wireTag, SHIP_OBJECT_TAGS.RCNO);
  assert.equal(Object.getPrototypeOf(added1.stack.attributes), null);

  const s1 = rt.splitStack('iron_1', 35_000);
  assert.equal(s1.ok, true);
  assert.equal(s1.source.quantity, 45_000);
  assert.equal(s1.created.quantity, 35_000);
  assert.equal(s1.created.resourceType, 'iron_bronzium');
  assert.notEqual(s1.created.serial, s1.source.serial);

  const s2 = rt.splitStack('iron_1', 15_000);
  assert.equal(s2.ok, true);
  assert.equal(s2.source.quantity, 30_000);
  assert.equal(s2.created.quantity, 15_000);

  let snap = rt.getSnapshot();
  assert.equal(snap.conservation.totalAddedUnits, 80_000);
  assert.equal(snap.conservation.totalCurrentUnits, 80_000);
  assert.equal(snap.conservation.delta, 0);
  assert.equal(snap.conservation.conserved, true);
  assert.equal(snap.unitsByType.iron_bronzium, 80_000);

  // Add second stack of same type to trigger partial merge over 100,000 cap
  const added2 = rt.addResourceStack({
    id: 'iron_2',
    resourceType: 'iron_bronzium',
    name: 'Bronzium Iron',
    quantity: 50_000,
  });
  assert.equal(added2.ok, true);

  // Merge iron_1 (30k) + s1.created (35k) => 65k (full merge)
  const m1 = rt.mergeStacks('iron_1', s1.created.id);
  assert.equal(m1.ok, true);
  assert.equal(m1.partial, false);
  assert.equal(m1.removedId, s1.created.id);
  assert.equal(m1.target.quantity, 65_000);

  // Merge iron_1 (65k) + iron_2 (50k) => 100k cap + 15k remainder in iron_2
  const m2 = rt.mergeStacks('iron_1', 'iron_2');
  assert.equal(m2.ok, true);
  assert.equal(m2.partial, true);
  assert.equal(m2.removedId, null);
  assert.equal(m2.transferred, 35_000);
  assert.equal(m2.target.quantity, 100_000);
  assert.equal(m2.source.quantity, 15_000);

  // Attempt to merge again into full 100,000 stack
  const mCap = rt.mergeStacks('iron_1', 'iron_2');
  assert.equal(mCap.ok, false);
  assert.equal(mCap.reason, 'target_at_cap');

  // Verify exact conservation of all 130,000 units
  snap = rt.getSnapshot();
  assert.equal(snap.conservation.totalAddedUnits, 130_000);
  assert.equal(snap.conservation.totalCurrentUnits, 130_000);
  assert.equal(snap.conservation.delta, 0);
  assert.equal(snap.conservation.conserved, true);
  assert.equal(snap.unitsByType.iron_bronzium, 130_000);
  assert.equal(snap.stats.totalSplits, 2);
  assert.equal(snap.stats.totalMerges, 2);
});

test('invalid, overflow, non-finite, and mismatched-type resource operations are rejected without mutation', () => {
  const rt = createResourceSplitterCratesRuntime();
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: 0 }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: -10 }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: 1.5 }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: NaN }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: Infinity }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: -Infinity }).reason, 'invalid_quantity');
  assert.equal(rt.addResourceStack({ resourceType: 'copper', quantity: 100_001 }).reason, 'exceeds_stack_cap');

  assert.equal(rt.addResourceStack({ id: 'c1', resourceType: 'copper', quantity: 500 }).ok, true);
  assert.equal(rt.addResourceStack({ id: 'c1', resourceType: 'copper', quantity: 100 }).reason, 'duplicate_id');
  assert.equal(rt.addResourceStack({ id: 's1', resourceType: 'steel', quantity: 500 }).ok, true);

  // Invalid splits
  assert.equal(rt.splitStack('c1', 0).reason, 'invalid_split_amount');
  assert.equal(rt.splitStack('c1', -5).reason, 'invalid_split_amount');
  assert.equal(rt.splitStack('c1', 2.25).reason, 'invalid_split_amount');
  assert.equal(rt.splitStack('c1', NaN).reason, 'invalid_split_amount');
  assert.equal(rt.splitStack('c1', Infinity).reason, 'invalid_split_amount');
  assert.equal(rt.splitStack('c1', 500).reason, 'split_exceeds_or_equals_stack');
  assert.equal(rt.splitStack('c1', 501).reason, 'split_exceeds_or_equals_stack');
  assert.equal(rt.splitStack('missing', 10).reason, 'stack_not_found');

  // Invalid merges
  assert.equal(rt.mergeStacks('c1', 'c1').reason, 'cannot_merge_same_stack');
  assert.equal(rt.mergeStacks('c1', 's1').reason, 'resource_type_mismatch');
  assert.equal(rt.mergeStacks('c1', 'missing').reason, 'stack_not_found');

  const snap = rt.getSnapshot();
  assert.equal(snap.conservation.totalAddedUnits, 1000);
  assert.equal(snap.conservation.totalCurrentUnits, 1000);
  assert.equal(snap.conservation.conserved, true);
  assert.equal(snap.stats.stackCount, 2);
});

test('factory crates support pack, partial/full unpack, serial tracking, and capacity guards', () => {
  const rt = createResourceSplitterCratesRuntime();

  assert.equal(rt.packCrate({ itemType: 'stimpak_b', maxCapacity: 25 }, 26).reason, 'exceeds_crate_capacity');
  assert.equal(rt.packCrate({ itemType: 'stimpak_b', maxCapacity: 0 }, 1).reason, 'invalid_capacity');
  assert.equal(rt.packCrate({ itemType: 'stimpak_b', maxCapacity: Infinity }, 1).reason, 'invalid_capacity');
  assert.equal(rt.packCrate({ itemType: 'stimpak_b' }, NaN).reason, 'invalid_quantity');
  assert.equal(rt.packCrate({ itemType: 'stimpak_b' }, 0).reason, 'invalid_quantity');

  const p1 = rt.packCrate({
    id: 'crate_stims',
    itemType: 'stimpak_b',
    name: 'Stimpack B',
    maxCapacity: 50,
    attributes: { power: 480 },
  }, 20);
  assert.equal(p1.ok, true);
  assert.equal(p1.crate.wireTag, SHIP_OBJECT_TAGS.FCYT);
  assert.equal(p1.crate.auctionStatus, 'ar_IN_CRATE');
  assert.match(p1.crate.serial, /^TYCF-\d{6}$/);

  const p2 = rt.packCrate({
    id: 'crate_food',
    itemType: 'synthsteak',
    name: 'Synthsteak',
  }, 10);
  assert.equal(p2.ok, true);
  assert.notEqual(p2.crate.serial, p1.crate.serial);

  assert.equal(rt.unpackCrate('crate_stims', 21).reason, 'insufficient_crate_quantity');
  assert.equal(rt.unpackCrate('crate_stims', 0).reason, 'invalid_quantity');
  assert.equal(rt.unpackCrate('crate_stims', 1.5).reason, 'invalid_quantity');

  const u1 = rt.unpackCrate('crate_stims', 8);
  assert.equal(u1.ok, true);
  assert.equal(u1.removed, false);
  assert.equal(u1.remaining, 12);
  assert.equal(u1.unpacked.serial, p1.crate.serial);

  const u2 = rt.unpackCrate('crate_stims', 12);
  assert.equal(u2.ok, true);
  assert.equal(u2.removed, true);
  assert.equal(u2.remaining, 0);
  assert.equal(u2.crate, null);

  const snap = rt.getSnapshot();
  assert.equal(snap.stats.crateCount, 1);
  assert.equal(snap.unpackedItems.length, 2);
  assert.equal(snap.conservation.totalPackedUnits, 30);
  assert.equal(snap.conservation.totalCrateUnits, 10);
  assert.equal(snap.conservation.totalUnpackedUnits, 20);
  assert.equal(snap.conservation.crateDelta, 0);
  assert.equal(snap.conservation.cratesConserved, true);
});

test('prototype-key and non-finite guards reject hostile payloads and bounded caps hold', () => {
  const rt = createResourceSplitterCratesRuntime({
    maxStacks: 2,
    maxCrates: 2,
    maxUnpackedItems: 2,
    maxHistory: 3,
  });

  // Forbidden keys in IDs, types, own props, attributes, and filters
  assert.equal(rt.addResourceStack({ id: '__proto__', resourceType: 'iron', quantity: 10 }).reason, 'invalid_id');
  assert.equal(rt.addResourceStack({ resourceType: 'constructor', quantity: 10 }).reason, 'invalid_resource_type');
  assert.equal(rt.addResourceStack({ resourceType: 'prototype', quantity: 10 }).reason, 'invalid_resource_type');

  const hostileStack = { resourceType: 'iron', quantity: 10, ['__proto__']: { polluted: true } };
  assert.equal(rt.addResourceStack(hostileStack).reason, 'forbidden_key');

  const hostileAttrs = { OQ: 500, ['__proto__']: 999 };
  assert.equal(rt.addResourceStack({ resourceType: 'iron', quantity: 10, attributes: hostileAttrs }).reason, 'forbidden_key');

  assert.equal(rt.addResourceStack({ resourceType: 'iron', quantity: 10, attributes: { OQ: NaN } }).reason, 'invalid_attribute_value');
  assert.equal(rt.addResourceStack({ resourceType: 'iron', quantity: 10, attributes: { OQ: Infinity } }).reason, 'invalid_attribute_value');

  const hostileCrate = { itemType: 'armor', ['__proto__']: { bad: 1 } };
  assert.equal(rt.packCrate(hostileCrate, 2).reason, 'forbidden_key');
  assert.equal(rt.packCrate({ itemType: 'constructor' }, 2).reason, 'invalid_item_type');

  assert.equal(rt.setFilter({ ['__proto__']: { x: 1 } }).reason, 'forbidden_key');
  assert.equal(rt.setFilter({ resourceType: '__proto__' }).reason, 'invalid_resource_type');
  assert.equal(rt.setFilter({ tab: 'invalid_tab' }).reason, 'invalid_tab');
  assert.equal(({}).polluted, undefined);

  // Bounded caps
  assert.equal(rt.addResourceStack({ id: 'a', resourceType: 'iron', quantity: 10 }).ok, true);
  assert.equal(rt.addResourceStack({ id: 'b', resourceType: 'iron', quantity: 10 }).ok, true);
  assert.equal(rt.addResourceStack({ id: 'c', resourceType: 'iron', quantity: 10 }).reason, 'max_stacks_reached');
  assert.equal(rt.splitStack('a', 5).reason, 'max_stacks_reached');

  assert.equal(rt.packCrate({ id: 'k1', itemType: 'food' }, 5).ok, true);
  assert.equal(rt.packCrate({ id: 'k2', itemType: 'food' }, 5).ok, true);
  assert.equal(rt.packCrate({ id: 'k3', itemType: 'food' }, 5).reason, 'max_crates_reached');
  assert.equal(rt.unpackCrate('k1', 1).ok, true);
  assert.equal(rt.unpackCrate('k1', 1).ok, true);
  assert.equal(rt.unpackCrate('k1', 1).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.stacks.length, 2);
  assert.equal(snap.crates.length, 2);
  assert.equal(snap.unpackedItems.length, 2);
  assert.equal(snap.history.length, 3);
  assert.equal(snap.conservation.cratesConserved, true);
});

test('filter, subscriber error isolation, and reset work deterministically', () => {
  const rt = createResourceSplitterCratesRuntime();
  const seen = [];
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe((s) => seen.push(s.version));

  rt.addResourceStack({ id: 'r1', resourceType: 'iron', name: 'Doonium Iron', quantity: 100 });
  rt.addResourceStack({ id: 'r2', resourceType: 'copper', name: 'Polysteel Copper', quantity: 200 });
  rt.setFilter({ query: 'doonium' });
  assert.equal(rt.getSnapshot().filteredStacks.length, 1);
  assert.equal(rt.getSnapshot().filteredStacks[0].id, 'r1');

  rt.setFilter({ query: '', resourceType: 'copper' });
  assert.equal(rt.getSnapshot().filteredStacks.length, 1);
  assert.equal(rt.getSnapshot().filteredStacks[0].id, 'r2');

  assert.equal(seen.length, 4);
  unsubBad();
  unsubGood();
  unsubGood();

  const afterReset = rt.reset();
  assert.equal(seen.length, 4);
  assert.equal(afterReset.stacks.length, 0);
  assert.equal(afterReset.crates.length, 0);
  assert.equal(afterReset.conservation.totalAddedUnits, 0);
  assert.equal(afterReset.conservation.conserved, true);
});

test('panel mounts tabbed pure-DOM UI, drives split/merge/pack/unpack, escapes XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createResourceSplitterCratesRuntime();
  const panel = mountResourceSplitterCratesPanel(container, rt, { document: doc });

  assert.ok(Object.isFrozen(panel));
  assert.equal(panel.el.dataset.parityFeature, 'resource-splitter-crates');
  assert.equal(container.children.length, 1);

  const tabBtns = panel.el.findAll((el) => el.attributes.get('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Resource Splitter', 'Factory Crates']);

  // Add stack via UI form
  const addType = panel.el.findAll((el) => el.dataset.role === 'add-resource-type')[0];
  const addName = panel.el.findAll((el) => el.dataset.role === 'add-resource-name')[0];
  const addQty = panel.el.findAll((el) => el.dataset.role === 'add-resource-qty')[0];
  const addBtn = panel.el.findAll((el) => el.dataset.action === 'add-stack')[0];

  addType.value = 'iron_core';
  addName.value = 'Corellian Iron';
  addQty.value = '1000';
  addBtn.click();

  assert.equal(rt.getSnapshot().stacks.length, 1);
  const badge = panel.el.findAll((el) => el.dataset.role === 'conservation-badge')[0];
  assert.ok(badge.textContent.includes('Conserved: 1000 / 1000 units'));

  // Split via UI
  const splitInput = panel.el.findAll((el) => el.dataset.role === 'split-amount-input')[0];
  const splitBtn = panel.el.findAll((el) => el.dataset.action === 'split-stack')[0];
  splitInput.value = '400';
  splitBtn.click();
  assert.equal(rt.getSnapshot().stacks.length, 2);
  assert.ok(badge.textContent.includes('Conserved: 1000 / 1000 units'));

  // Merge via UI
  const mergeBtn = panel.el.findAll((el) => el.dataset.action === 'merge-stack')[0];
  mergeBtn.click();
  assert.equal(rt.getSnapshot().stacks.length, 1);
  assert.equal(rt.getSnapshot().stacks[0].quantity, 1000);

  // Switch to Factory Crates tab
  tabBtns[1].click();
  assert.equal(tabBtns[1].getAttribute('aria-selected'), 'true');
  assert.equal(tabBtns[0].getAttribute('aria-selected'), 'false');

  // Pack crate via UI with XSS name payload
  const xss = '<img src=x onerror=alert(1)><script>evil()</script>';
  const packType = panel.el.findAll((el) => el.dataset.role === 'pack-item-type')[0];
  const packName = panel.el.findAll((el) => el.dataset.role === 'pack-item-name')[0];
  const packQty = panel.el.findAll((el) => el.dataset.role === 'pack-item-qty')[0];
  const packBtn = panel.el.findAll((el) => el.dataset.action === 'pack-crate')[0];

  packType.value = 'med_pack';
  packName.value = xss;
  packQty.value = '10';
  packBtn.click();

  assert.equal(rt.getSnapshot().crates.length, 1);
  assert.ok(panel.el.allText().includes(xss));
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length, 0);

  // Unpack crate via UI
  const unpackInput = panel.el.findAll((el) => el.dataset.role === 'unpack-qty-input')[0];
  const unpackBtn = panel.el.findAll((el) => el.dataset.action === 'unpack-crate')[0];
  unpackInput.value = '4';
  unpackBtn.click();
  assert.equal(rt.getSnapshot().crates[0].quantity, 6);
  assert.equal(rt.getSnapshot().unpackedItems.length, 1);

  // Filter input & clear button
  const filterInput = panel.el.findAll((el) => el.dataset.role === 'filter-input')[0];
  filterInput.value = 'nonexistent_token';
  filterInput.dispatch('input');
  assert.equal(rt.getSnapshot().filteredCrates.length, 0);
  const clearBtn = panel.el.findAll((el) => el.dataset.action === 'clear-filter')[0];
  clearBtn.click();
  assert.equal(rt.getSnapshot().filteredCrates.length, 1);

  // Idempotent destroy
  const rootEl = panel.el;
  assert.ok(rootEl.totalListeners() > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(rootEl.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  rt.addResourceStack({ resourceType: 'steel', quantity: 50 });
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only APIs, zero Buffer, zero host paths, zero banned terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-resource-splitter-crates.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-resource-splitter-crates.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-resource-splitter-crates.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public module must have zero unsafe sinks');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must be free of Node-only APIs');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public module must be free of Node-only APIs');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib module must not reference Buffer');
  assert.equal(/\bBuffer\b/.test(pubSrc), false, 'public module must not reference Buffer');
  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false, 'lib module must not use Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test module must not use Math.random');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test module contains host path');

  const bannedRe = new RegExp(`${'leg' + 'ends'}`, 'i');
  assert.equal(bannedRe.test(libSrc), false, 'lib module contains banned term');
  assert.equal(bannedRe.test(pubSrc), false, 'public module contains banned term');
  assert.equal(bannedRe.test(testSrc), false, 'test module contains banned term');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opcode } from '../lib/login.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from '../lib/parity/object-baselines-ext.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  DATAPAD_CATEGORY_TABS,
  DATAPAD_WIRED_TAGS,
  PCD_CATEGORIES,
  createDatapadPcdManagerRuntime,
  pcdFromObjectPacket,
} from '../lib/parity/live-datapad-pcd-manager.js';
import {
  DATAPAD_TABS,
  mountDatapadPcdManagerPanel,
} from '../public/parity-datapad-pcd-manager.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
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

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }

  dispatchEvent(eventName) {
    const set = this.listeners.get(eventName);
    if (!set) return;
    for (const fn of [...set]) fn({ type: eventName, target: this });
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }

  listenerCount() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    for (const child of this.children) total += child.listenerCount();
    return total;
  }
}

function createMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

function buildWaypointBaselinePacket({ objectId = 9001n, x = 10, y = 20, z = 30, planet = 'tatooine', region = 'Mos Eisley' } = {}) {
  const parts = [];
  const pushU8 = (v) => parts.push(Buffer.from([v & 0xff]));
  const pushU16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b); };
  const pushU32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); parts.push(b); };
  const pushF32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); parts.push(b); };
  const pushId = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); parts.push(b); };
  const pushText = (s) => { const raw = Buffer.from(s, 'utf8'); pushU16(raw.length); parts.push(raw); };
  const pushWide = (s) => { pushU32(s.length); if (s.length) parts.push(Buffer.from(s, 'utf16le')); };

  // WAYP_SHARED field order (INTANGIBLE_SHARED [5] + WAYP fields [7] = 12)
  pushU16(12); // count
  pushF32(1.0); // complexity
  pushText('waypoint'); pushU32(0); pushText('name'); // objectNameStringId
  pushWide('Custom WP'); // customName
  pushU32(1); // volume
  pushU32(0); // genericInt
  // location (x, y, z)
  pushF32(x); pushF32(y); pushF32(z);
  pushU8(1); // waypointActive
  pushId(0n); // cell
  pushText(planet); // planetName
  pushWide(region); // regionName
  pushU8(1); // waypointVisible
  pushText('blue'); // waypointColor

  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(objectId, 6);
  header.write(OBJECT_TAGS.WAYP, 14, 4, 'ascii');
  header.writeUInt8(3, 18); // SHARED package
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

test('wires existing lib/parity exports and converts WAYP baseline packets', () => {
  assert.equal(DATAPAD_WIRED_TAGS.TANO, OBJECT_TAGS.TANO);
  assert.equal(DATAPAD_WIRED_TAGS.CREO, OBJECT_TAGS.CREO);
  assert.equal(DATAPAD_WIRED_TAGS.WAYP, OBJECT_TAGS.WAYP);
  assert.equal(DATAPAD_WIRED_TAGS.hasWaypointSchema, Object.hasOwn(EXT_OBJECT_SCHEMAS, OBJECT_TAGS.WAYP));
  assert.equal(DATAPAD_WIRED_TAGS.hasIndexWaypointTag, PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WAYP));
  assert.ok(SAFE_KEY_RE.test('veh_speeder_01'));
  assert.deepEqual(PCD_CATEGORIES, ['ship', 'vehicle', 'pet', 'droid', 'schematic', 'waypoint', 'token', 'data']);
  assert.equal(DATAPAD_CATEGORY_TABS.length, 4);

  const pkt = buildWaypointBaselinePacket({ objectId: 4242n, x: 100, y: 12, z: -250, planet: 'naboo', region: 'Theed' });
  const wp = pcdFromObjectPacket(pkt);
  assert.ok(wp);
  assert.equal(wp.id, 'wp_4242');
  assert.equal(wp.category, 'waypoint');
  assert.equal(wp.objectTag, OBJECT_TAGS.WAYP);
  assert.equal(wp.planet, 'naboo');
  assert.equal(wp.location.x, 100);
  assert.equal(Object.isFrozen(wp), true);

  const rt = createDatapadPcdManagerRuntime();
  assert.equal(rt.upsertPcd(wp).ok, true);
  assert.equal(rt.getSnapshot().items[0].id, 'wp_4242');
});

test('enforces slot capacity caps and setCapacity constraints', () => {
  const rt = createDatapadPcdManagerRuntime({ capacity: 5 });
  assert.equal(rt.upsertPcd({ id: 'veh_1', name: 'Swoop', category: 'vehicle', slotCost: 3 }).ok, true);
  assert.equal(rt.upsertPcd({ id: 'pet_1', name: 'Bantha', category: 'pet', slotCost: 2 }).ok, true);
  assert.equal(rt.getSnapshot().usedSlots, 5);
  assert.equal(rt.getSnapshot().availableSlots, 0);

  const overflow = rt.upsertPcd({ id: 'ship_1', name: 'X-Wing', category: 'ship', slotCost: 1 });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'capacity-exceeded');

  // Updating in-place within same total cost succeeds.
  assert.equal(rt.upsertPcd({ id: 'veh_1', name: 'AV-21', category: 'vehicle', slotCost: 3 }).ok, true);
  assert.equal(rt.getSnapshot().items.find((i) => i.id === 'veh_1').name, 'AV-21');

  // Updating in-place to exceed capacity fails.
  const growFail = rt.upsertPcd({ id: 'veh_1', name: 'Too Big', category: 'vehicle', slotCost: 4 });
  assert.equal(growFail.ok, false);
  assert.equal(growFail.code, 'capacity-exceeded');

  // Shrinking below used fails.
  const shrinkFail = rt.setCapacity(4);
  assert.equal(shrinkFail.ok, false);
  assert.equal(shrinkFail.code, 'capacity-below-used');

  // Growing succeeds.
  assert.equal(rt.setCapacity(10).ok, true);
  assert.equal(rt.getSnapshot().availableSlots, 5);
  assert.equal(rt.upsertPcd({ id: 'ship_1', name: 'X-Wing', category: 'ship', slotCost: 1 }).ok, true);
});

test('enforces active-call mutual exclusion per category and non-callable guard', () => {
  let clock = 1000;
  const rt = createDatapadPcdManagerRuntime({ nowMs: () => clock, cooldownMs: 5000 });
  rt.upsertPcd({ id: 'veh_a', name: 'Swoop A', category: 'vehicle' });
  rt.upsertPcd({ id: 'veh_b', name: 'Speeder B', category: 'vehicle' });
  rt.upsertPcd({ id: 'pet_a', name: 'Ronto', category: 'pet' });
  rt.upsertPcd({ id: 'schem_a', name: 'Rifle Schematic', category: 'schematic' });

  // Non-callable category rejected.
  const nonCall = rt.callPcd('schem_a');
  assert.equal(nonCall.ok, false);
  assert.equal(nonCall.code, 'not-callable');

  // Call vehicle A and pet A simultaneously (different categories).
  assert.equal(rt.callPcd('veh_a').ok, true);
  assert.equal(rt.callPcd('pet_a').ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.activeByCategory.vehicle, 'veh_a');
  assert.equal(snap.activeByCategory.pet, 'pet_a');

  // Calling vehicle B auto-stores vehicle A and places vehicle A on cooldown.
  const swapRes = rt.callPcd('veh_b');
  assert.equal(swapRes.ok, true);
  assert.equal(swapRes.storedPreviousId, 'veh_a');
  snap = rt.getSnapshot();
  assert.equal(snap.activeByCategory.vehicle, 'veh_b');
  assert.equal(snap.activeByCategory.pet, 'pet_a');
  const vehA = snap.allItems.find((i) => i.id === 'veh_a');
  assert.equal(vehA.active, false);
  assert.equal(vehA.onCooldown, true);
  assert.equal(vehA.remainingCooldownMs, 5000);

  // Strict mutual exclusion mode rejects calling while another is active.
  const strictRt = createDatapadPcdManagerRuntime({ nowMs: () => clock, strictMutualExclusion: true });
  strictRt.upsertPcd({ id: 'd_1', name: 'R2', category: 'droid' });
  strictRt.upsertPcd({ id: 'd_2', name: 'MSE-6', category: 'droid' });
  assert.equal(strictRt.callPcd('d_1').ok, true);
  const busy = strictRt.callPcd('d_2');
  assert.equal(busy.ok, false);
  assert.equal(busy.code, 'category-busy');
  assert.equal(busy.activeId, 'd_1');
});

test('handles deterministic cooldown timers and monotonic tick()', () => {
  const rt = createDatapadPcdManagerRuntime({ initialNowMs: 1000, cooldownMs: 4000 });
  rt.upsertPcd({ id: 'ship_1', name: 'Y-Wing', category: 'ship' });

  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap.nowMs));

  assert.equal(rt.callPcd('ship_1').ok, true);
  assert.equal(rt.storePcd('ship_1').ok, true);

  // Cannot re-call immediately.
  const blocked = rt.callPcd('ship_1');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'on-cooldown');
  assert.equal(blocked.remainingMs, 4000);

  // Partial tick does not clear cooldown.
  const t1 = rt.tick(3500);
  assert.equal(t1.ok, true);
  assert.deepEqual(t1.expiredIds, []);
  assert.equal(rt.getSnapshot().cooldowns[0].remainingMs, 1500);

  // Backward tick must not rewind clock or extend cooldown.
  const back = rt.tick(2000);
  assert.equal(back.ok, true);
  assert.equal(back.nowMs, 3500);
  assert.equal(rt.getSnapshot().cooldowns[0].remainingMs, 1500);

  // Reaching expiry clears cooldown and notifies subscribers.
  const t2 = rt.tick(5000);
  assert.equal(t2.ok, true);
  assert.deepEqual(t2.expiredIds, ['ship_1']);
  assert.equal(rt.getSnapshot().cooldowns.length, 0);
  assert.equal(rt.callPcd('ship_1').ok, true);
  assert.ok(events.includes(5000));

  // Unsubscribe is idempotent.
  const before = events.length;
  unsub();
  unsub();
  rt.storePcd('ship_1');
  assert.equal(events.length, before);
});

test('supports search and category/tab filtering accurately', () => {
  const rt = createDatapadPcdManagerRuntime();
  rt.upsertPcd({ id: 'v1', name: 'Landspeeder', category: 'vehicle', planet: 'tatooine' });
  rt.upsertPcd({ id: 's1', name: 'Z-95 Headhunter', category: 'ship', planet: 'corellia' });
  rt.upsertPcd({ id: 'p1', name: 'Gurreck', category: 'pet', planet: 'corellia' });
  rt.upsertPcd({ id: 'd1', name: 'R4 Astromech', category: 'droid', description: 'Repair unit' });
  rt.upsertPcd({ id: 'sc1', name: 'Composite Chest', category: 'schematic', description: 'Armor draft' });
  rt.upsertPcd({ id: 'tk1', name: 'Event Token', category: 'token' });
  rt.upsertPcd({ id: 'dt1', name: 'Holocron Note', category: 'data' });

  assert.equal(rt.getSnapshot().items.length, 7);

  assert.equal(rt.setCategoryFilter('vehicles-ships').ok, true);
  assert.deepEqual(rt.getSnapshot().items.map((i) => i.id), ['s1', 'v1']);

  assert.equal(rt.setCategoryFilter('pets-droids').ok, true);
  assert.deepEqual(rt.getSnapshot().items.map((i) => i.id), ['p1', 'd1']);

  assert.equal(rt.setCategoryFilter('schematics').ok, true);
  assert.deepEqual(rt.getSnapshot().items.map((i) => i.id), ['sc1']);

  assert.equal(rt.setCategoryFilter('all').ok, true);
  assert.equal(rt.setSearch('corellia').ok, true);
  assert.deepEqual(rt.getSnapshot().items.map((i) => i.id), ['s1', 'p1']);

  assert.equal(rt.setSearch('REPAIR').ok, true);
  assert.deepEqual(rt.getSnapshot().items.map((i) => i.id), ['d1']);

  assert.equal(rt.setCategoryFilter('bogus').ok, false);
  assert.equal(rt.setSearch(123).ok, false);
});

test('rejects prototype keys, non-finite numbers, and freezes snapshots deeply', () => {
  const rt = createDatapadPcdManagerRuntime();

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.equal(rt.upsertPcd({ id: badKey, name: 'Bad', category: 'data' }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'ok_1', name: 'Bad', category: badKey }).ok, false);
    assert.equal(rt.setCategoryFilter(badKey).ok, false);
    assert.equal(rt.callPcd(badKey).ok, false);
    assert.equal(rt.storePcd(badKey).ok, false);
    assert.equal(rt.removePcd(badKey).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity]) {
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'vehicle', slotCost: badNum }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'vehicle', cooldownMs: badNum }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'vehicle', condition: badNum }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'vehicle', maxCondition: badNum }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'vehicle', level: badNum }).ok, false);
    assert.equal(rt.upsertPcd({ id: 'n1', name: 'X', category: 'waypoint', location: { x: badNum, y: 0, z: 0 } }).ok, false);
    assert.equal(rt.setCapacity(badNum).ok, false);
    assert.equal(rt.tick(badNum).ok, false);
    assert.equal(rt.callPcd('v_ok', badNum).ok, false);
    assert.equal(rt.storePcd('v_ok', badNum).ok, false);
  }

  rt.upsertPcd({ id: 'v_ok', name: 'Speeder', category: 'vehicle', location: { x: 1, y: 2, z: 3 } });
  const snap = rt.getSnapshot();
  assert.throws(() => { snap.capacity = 999; }, TypeError);
  assert.throws(() => { snap.items.push({}); }, TypeError);
  assert.throws(() => { snap.items[0].name = 'mutated'; }, TypeError);
  assert.throws(() => { snap.items[0].location.x = 999; }, TypeError);
  assert.throws(() => { snap.countsByCategory.vehicle = 99; }, TypeError);
  assert.throws(() => { snap.activeByCategory.vehicle = 'evil'; }, TypeError);

  // Throwing subscriber must not corrupt state transitions.
  rt.subscribe(() => { throw new Error('boom'); });
  assert.equal(rt.callPcd('v_ok').ok, true);
  assert.equal(rt.getSnapshot().activeByCategory.vehicle, 'v_ok');

  // Reset restores clean empty state.
  assert.equal(rt.reset().ok, true);
  assert.equal(rt.getSnapshot().totalCount, 0);
});

test('mounts pure-DOM panel, handles tabs/search/actions/XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createDatapadPcdManagerRuntime({ capacity: 10, initialNowMs: 0, cooldownMs: 3000 });
  const xssPayload = '<script>alert(1)</script><img src=x onerror=alert(1)>';

  rt.upsertPcd({ id: 'veh_xss', name: xssPayload, category: 'vehicle', slotCost: 2 });
  rt.upsertPcd({ id: 'schem_1', name: 'Blaster Barrel', category: 'schematic', slotCost: 1 });

  const panel = mountDatapadPcdManagerPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'datapad-pcd-manager');
  assert.equal(DATAPAD_TABS.map((t) => t.label).join('|'), 'All Data|Vehicles & Ships|Pets & Droids|Schematics');

  // Capacity meter reflects 3 / 10 (30%).
  const fill = panel.el.findOne((n) => n.dataset.role === 'capacity-fill');
  assert.equal(fill.style.width, '30%');
  const meterLabel = panel.el.findOne((n) => n.dataset.role === 'capacity-label');
  assert.equal(meterLabel.textContent, '3 / 10 slots (30%)');

  // XSS string rendered strictly as literal textContent.
  const nameNodes = panel.el.findAll((n) => n.dataset.role === 'item-name');
  assert.ok(nameNodes.some((n) => n.textContent === xssPayload));
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Switch tab to Schematics.
  const schemTab = panel.el.findOne((n) => n.dataset.tab === 'schematics');
  schemTab.dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.tagName === 'LI' && n.dataset.pcdId).length, 1);
  assert.equal(panel.el.findOne((n) => n.tagName === 'LI' && n.dataset.pcdId).dataset.pcdId, 'schem_1');

  // Switch back to All Data and call vehicle.
  panel.el.findOne((n) => n.dataset.tab === 'all').dispatchEvent('click');
  const callBtn = panel.el.findOne((n) => n.dataset.action === 'call' && n.dataset.pcdId === 'veh_xss');
  callBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeByCategory.vehicle, 'veh_xss');

  // Store vehicle.
  const storeBtn = panel.el.findOne((n) => n.dataset.action === 'store' && n.dataset.pcdId === 'veh_xss');
  storeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeByCategory.vehicle, null);

  // Search box filters live.
  const searchInput = panel.el.findOne((n) => n.dataset.role === 'search');
  searchInput.value = 'barrel';
  searchInput.dispatchEvent('input');
  assert.equal(panel.el.findAll((n) => n.tagName === 'LI' && n.dataset.pcdId).length, 1);

  // Clear search and delete schematic.
  panel.el.findOne((n) => n.dataset.action === 'clear-search').dispatchEvent('click');
  panel.el.findOne((n) => n.dataset.action === 'delete' && n.dataset.pcdId === 'schem_1').dispatchEvent('click');
  assert.equal(rt.getSnapshot().totalCount, 1);

  // Destroy detaches, removes listeners, and is idempotent.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.findAll((n) => n.tagName === 'LI' && n.dataset.pcdId).length, 1);
});

test('static hygiene checks: zero unsafe sinks, zero node:* deps, zero Buffer, no forbidden terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-datapad-pcd-manager.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-datapad-pcd-manager.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-datapad-pcd-manager.test.js'), 'utf8');

  const unsafeSinks = [
    'inner' + 'HTML',
    'outer' + 'HTML',
    'insertAdjacent' + 'HTML',
    'document.' + 'write',
    '\\be' + 'val\\s*\\(',
    'new\\s+Fun' + 'ction\\s*\\(',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(new RegExp(sink).test(uiSrc), false, `public UI contains unsafe sink pattern: ${sink}`);
  }

  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `${label} imports node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} references Buffer`);
  }

  const forbiddenWord = new RegExp('leg' + 'ends', 'i');
  const randomRe = new RegExp('\\bMath\\.' + 'random\\s*\\(');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(forbiddenWord.test(src), false, `${label} contains forbidden word`);
    assert.equal(randomRe.test(src), false, `${label} uses non-deterministic random`);
  }
});

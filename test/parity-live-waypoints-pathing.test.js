import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  AI_PATH_NODE_STATE,
  encodeAINodeInfo,
  encodeAIPathInfo,
  encodeCreateClientPathMessage,
  encodeDestroyClientPathMessage,
} from '../lib/parity/tutorial-holocron-messages.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeGetWaypointForObject,
  parseGetWaypointForObject,
} from '../lib/parity/controller-wave5.js';
import { encodeSceneDestroyObject } from '../lib/parity/core-world-messages.js';
import { parseParityControllerPayload } from '../lib/parity/index.js';
import {
  CM_GET_WAYPOINT_FOR_OBJECT,
  WAYPOINTS_PATHING_LIMITS,
  WAYPOINT_COLORS,
  computeDistanceBearing,
  createWaypointsPathingRuntime,
  decodeAiNodeStateFlags,
} from '../lib/parity/live-waypoints-pathing.js';
import { mountWaypointsPathingPanel } from '../public/parity-waypoints-pathing.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  bool(v) { return this.u8(v ? 1 : 0); }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v >>> 0); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  text(s = '') {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.parts.push(raw);
    return this;
  }
  wide(s = '') {
    const raw = Buffer.from(s, 'utf16le');
    this.u32(s.length);
    this.parts.push(raw);
    return this;
  }
  vec3(x, y, z) { return this.f32(x).f32(y).f32(z); }
  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }
  build() { return Buffer.concat(this.parts); }
}

function makeWaypBaselinePacket(targetId, {
  name = 'Mos Eisley Starport',
  location = { x: 3528, y: 5, z: -4804 },
  active = true,
  cell = '0',
  planetName = 'tatooine',
  regionName = 'Mos Eisley',
  visible = true,
  color = 'blue',
  nameStringId = { table: 'ui', index: 0, key: 'waypoint' },
} = {}) {
  const payload = new WireWriter()
    .u16(12)
    .f32(0.0) // complexity
    .stringId(nameStringId.table, nameStringId.index, nameStringId.key)
    .wide(name) // objectName
    .i32(1) // volume
    .i32(0) // IntangibleObject::m_count
    .vec3(location.x, location.y, location.z)
    .bool(active)
    .id(cell)
    .text(planetName)
    .wide(regionName)
    .bool(visible)
    .text(color)
    .build();

  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(OBJECT_TAGS.WAYP, 14, 4, 'ascii');
  header.writeUInt8(BASELINE_PACKAGE_IDS.SHARED, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function makeWaypDeltaPacket(targetId, updates, packageId = BASELINE_PACKAGE_IDS.SHARED) {
  const w = new WireWriter().u16(updates.length);
  for (const [index, writeFn] of updates) {
    w.u16(index);
    writeFn(w);
  }
  const payload = w.build();
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('DeltasMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(OBJECT_TAGS.WAYP, 14, 4, 'ascii');
  header.writeUInt8(packageId, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function makeWaypPkg6Packet(targetId, { authServerProcessId = 7, descTable = 'waypoint_d', descKey = 'starport' } = {}) {
  const payload = new WireWriter()
    .u16(2)
    .u32(authServerProcessId)
    .stringId(descTable, 0, descKey)
    .build();
  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(OBJECT_TAGS.WAYP, 14, 4, 'ascii');
  header.writeUInt8(BASELINE_PACKAGE_IDS.SHARED_NP, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function asOffsetView(bytes, pad = 7) {
  const backing = new Uint8Array(bytes.byteLength + pad + 5);
  backing.fill(0xa5);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || value instanceof Uint8Array) return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected object/array to be frozen: ${JSON.stringify(value)}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.hidden = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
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
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, event = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(event);
    }
    listenerCount(type) {
      return this._listeners.get(type)?.size ?? 0;
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) {
        child.findAll(predicate, out);
      }
      return out;
    }
    findOne(predicate) {
      return this.findAll(predicate)[0] ?? null;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return { doc, root: new MockElement('div') };
}

test('WAYP baseline (pkg 3 & 6) and deltas decode accurately including offset Uint8Array views', () => {
  const rt = createWaypointsPathingRuntime();
  const basePacket = asOffsetView(makeWaypBaselinePacket('9001001', {
    name: 'Coronet Starport',
    location: { x: -50.5, y: 28, z: -4700.25 },
    active: true,
    cell: '0',
    planetName: 'corellia',
    regionName: 'Coronet',
    visible: true,
    color: 'blue',
  }));

  const r1 = rt.applyPacket(basePacket);
  assert.equal(r1.applied, true);
  assert.equal(r1.wireTag, OBJECT_TAGS.WAYP);

  const rPkg6 = rt.applyPacket(asOffsetView(makeWaypPkg6Packet('9001001', {
    descTable: 'waypoint_d',
    descKey: 'coronet',
  })));
  assert.equal(rPkg6.applied, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.waypoints.length, 1);
  assert.equal(snap.waypoints[0].name, 'Coronet Starport');
  assert.equal(snap.waypoints[0].planet, 'corellia');
  assert.equal(snap.waypoints[0].regionName, 'Coronet');
  assert.equal(snap.waypoints[0].color, 'blue');
  assert.equal(snap.waypoints[0].active, true);
  assert.equal(snap.waypoints[0].descriptionStringId.key, 'coronet');
  assertDeepFrozen(snap);

  // Delta updates color (11), active (6), location (5), objectName (2), regionName (9), visible (10)
  const deltaPacket = asOffsetView(makeWaypDeltaPacket('9001001', [
    [2, (w) => w.wide('Coronet Shuttle')],
    [5, (w) => w.vec3(10, 20, 30)],
    [6, (w) => w.bool(false)],
    [9, (w) => w.wide('Spaceport District')],
    [10, (w) => w.bool(false)],
    [11, (w) => w.text('purple')],
  ]));
  const r2 = rt.applyPacket(deltaPacket);
  assert.equal(r2.applied, true);

  snap = rt.getSnapshot();
  const wp = snap.waypoints[0];
  assert.equal(wp.name, 'Coronet Shuttle');
  assert.equal(wp.x, 10);
  assert.equal(wp.y, 20);
  assert.equal(wp.z, 30);
  assert.equal(wp.active, false);
  assert.equal(wp.visible, false);
  assert.equal(wp.regionName, 'Spaceport District');
  assert.equal(wp.color, 'purple');
  assert.equal(wp.planet, 'corellia');
  assert.equal(snap.stats.packetsApplied, 3);
  assert.equal(snap.stats.waypointsApplied, 3);
});

test('CreateClientPathMessage and DestroyClientPathMessage track polyline lengths and lifecycle', () => {
  const rt = createWaypointsPathingRuntime();
  const createPkt = encodeCreateClientPathMessage({
    pointList: [
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 0, z: 4 },
      { x: 3, y: 12, z: 9 },
    ],
  });
  const resCreate = rt.applyPacket(asOffsetView(createPkt));
  assert.equal(resCreate.applied, true);
  assert.equal(resCreate.pointCount, 3);

  let snap = rt.getSnapshot();
  assert.ok(snap.activeClientPath);
  assert.equal(snap.activeClientPath.pointCount, 3);
  assert.equal(snap.activeClientPath.segments[0], 5);
  assert.equal(snap.activeClientPath.segments[1], 13);
  assert.equal(snap.activeClientPath.totalLength, 18);
  assert.equal(snap.clientPaths.length, 1);
  assertDeepFrozen(snap);

  // Also accept direct parsed client-misc-messages.js shape via applyMessage
  const resDirect = rt.applyMessage({
    type: 'CreateClientPathMessage',
    pointList: [{ x: 1, y: 0, z: 0 }, { x: 11, y: 0, z: 0 }],
  });
  assert.equal(resDirect.applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.activeClientPath.totalLength, 10);
  assert.equal(snap.clientPaths.length, 2);
  assert.equal(snap.clientPaths[0].active, false);
  assert.equal(snap.clientPaths[1].active, true);

  const resDestroy = rt.applyPacket(encodeDestroyClientPathMessage());
  assert.equal(resDestroy.applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.activeClientPath, null);
  assert.equal(snap.stats.clientPathsDestroyed, 1);
  assert.equal(snap.stats.clientPathsCreated, 2);
});

test('AINodeInfo and AIPathInfo decode state flags, enrich node locations, and enforce FIFO bounds', () => {
  const rt = createWaypointsPathingRuntime({ maxAiNodes: 2, maxAiPaths: 2 });

  const n1 = encodeAINodeInfo({
    nodeId: 10,
    location: { x: 10, y: 1, z: 20 },
    parent: -1,
    children: [11],
    siblings: [],
    nodeType: 2,
    level: 1,
  });
  const n2 = encodeAINodeInfo({
    nodeId: 11,
    location: { x: 15, y: 1, z: 25 },
    parent: 10,
    children: [],
    siblings: [12],
    nodeType: 2,
    level: 2,
  });
  assert.equal(rt.applyPacket(asOffsetView(n1)).applied, true);
  assert.equal(rt.applyPacket(asOffsetView(n2)).applied, true);

  const mask = AI_PATH_NODE_STATE.kReported | AI_PATH_NODE_STATE.kCanMove | AI_PATH_NODE_STATE.kFinalTarget;
  assert.deepEqual(decodeAiNodeStateFlags(mask), ['kReported', 'kCanMove', 'kFinalTarget']);

  const pathPkt = encodeAIPathInfo({
    objectId: '777001',
    nodes: [
      { node: 10, state: AI_PATH_NODE_STATE.kReported | AI_PATH_NODE_STATE.kPassed },
      { node: 11, state: mask },
    ],
  });
  assert.equal(rt.applyPacket(asOffsetView(pathPkt)).applied, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.aiNodes.length, 2);
  assert.equal(snap.aiPaths.length, 1);
  assert.deepEqual(snap.aiPaths[0].nodes[0].location, { x: 10, y: 1, z: 20 });
  assert.deepEqual(snap.aiPaths[0].nodes[1].flags, ['kReported', 'kCanMove', 'kFinalTarget']);
  assertDeepFrozen(snap);

  // Adding a 3rd AI node evicts node 10 (FIFO)
  rt.applyPacket(encodeAINodeInfo({
    nodeId: 12,
    location: { x: 30, y: 2, z: 40 },
    parent: 10,
    children: [],
    siblings: [11],
    nodeType: 3,
    level: 2,
  }));
  snap = rt.getSnapshot();
  assert.deepEqual(snap.aiNodes.map((n) => n.nodeId), [11, 12]);
  assert.equal(snap.aiPaths[0].nodes[0].location, null);

  // SceneDestroyObject removes tracked AI path
  const destroyRes = rt.applyPacket(encodeSceneDestroyObject({ networkId: '777001', hyperspace: false }));
  assert.equal(destroyRes.applied, true);
  assert.equal(rt.getSnapshot().aiPaths.length, 0);
});

test('buildRequestWaypoint encodes CM_getWaypointForObject (284) identically to controller-wave5', () => {
  const rt = createWaypointsPathingRuntime();
  assert.equal(CM_GET_WAYPOINT_FOR_OBJECT, CONTROLLER_WAVE5_CODES.CM_getWaypointForObject);
  assert.equal(CM_GET_WAYPOINT_FOR_OBJECT, 284);

  const req = rt.buildRequestWaypoint('123456789012345');
  assert.equal(Object.isFrozen(req), true);
  assert.equal(req.code, 284);
  assert.equal(req.type, 'CM_getWaypointForObject');
  assert.equal(req.id, '123456789012345');

  const expected = encodeGetWaypointForObject({ id: '123456789012345' });
  assert.deepEqual(Array.from(req.payload), Array.from(expected));

  const parsed = parseGetWaypointForObject(req.payload);
  assert.equal(parsed.code, 284);
  assert.equal(parsed.id, '123456789012345');

  const viaIndex = parseParityControllerPayload(284, req.payload);
  assert.equal(viaIndex.id, '123456789012345');

  for (const bad of ['0', 0, 0n, '', '__proto__', 'constructor', NaN, Infinity, 1.5, '9999999999999999999999', null, {}]) {
    assert.throws(() => rt.buildRequestWaypoint(bad), TypeError);
  }
});

test('deterministic distance/bearing math handles cardinal directions, 3D, cross-planet, and guards', () => {
  const rt = createWaypointsPathingRuntime();
  rt.upsertWaypoint({ id: '1', name: 'North', planet: 'tatooine', x: 0, y: 0, z: 100, color: 'blue' });
  rt.upsertWaypoint({ id: '2', name: 'East', planet: 'tatooine', x: 100, y: 0, z: 0, color: 'green' });
  rt.upsertWaypoint({ id: '3', name: 'South', planet: 'tatooine', x: 0, y: 0, z: -100, color: 'orange' });
  rt.upsertWaypoint({ id: '4', name: 'West', planet: 'tatooine', x: -100, y: 0, z: 0, color: 'yellow' });
  rt.upsertWaypoint({ id: '5', name: 'Diag3D', planet: 'tatooine', x: 3, y: 12, z: 4, color: 'white' });
  rt.upsertWaypoint({ id: '6', name: 'Offworld', planet: 'naboo', x: 0, y: 0, z: 0, color: 'purple' });

  const origin = { planet: 'tatooine', x: 0, y: 0, z: 0 };

  const north = rt.getDistanceBearing(origin, '1');
  assert.equal(north.samePlanet, true);
  assert.equal(north.distance2d, 100);
  assert.equal(north.bearingDeg, 0);
  assert.equal(north.cardinal, 'N');

  const east = rt.getDistanceBearing(origin, '2');
  assert.equal(east.bearingDeg, 90);
  assert.equal(east.cardinal, 'E');

  const south = rt.getDistanceBearing(origin, '3');
  assert.equal(south.bearingDeg, 180);
  assert.equal(south.cardinal, 'S');

  const west = rt.getDistanceBearing(origin, '4');
  assert.equal(west.bearingDeg, 270);
  assert.equal(west.cardinal, 'W');

  const diag = rt.getDistanceBearing(origin, '5');
  assert.equal(diag.distance2d, 5);
  assert.equal(diag.distance3d, 13);

  const offworld = rt.getDistanceBearing(origin, '6');
  assert.equal(offworld.samePlanet, false);
  assert.equal(offworld.distance2d, null);
  assert.equal(offworld.cardinal, null);

  assert.equal(rt.getDistanceBearing({ planet: 'tatooine', x: NaN, y: 0, z: 0 }, '1'), null);
  assert.equal(rt.getDistanceBearing({ planet: 'tatooine', x: 0, y: 0, z: Infinity }, '1'), null);
  assert.equal(rt.getDistanceBearing(origin, '999'), null);
  assert.equal(rt.getDistanceBearing(origin, '__proto__'), null);
  assert.equal(computeDistanceBearing({ planet: '__proto__', x: 0, y: 0, z: 0 }, { planet: 'tatooine', x: 0, y: 0, z: 0 }), null);
});

test('runtime guards prototype keys, non-finite inputs, caps, singleActiveMode, and malformed packets', () => {
  const rt = createWaypointsPathingRuntime({ maxWaypoints: 2, singleActiveMode: true, maxPathPoints: 2 });

  assert.equal(rt.upsertWaypoint({ id: '__proto__', planet: 'tatooine', x: 0, z: 0 }).ok, false);
  assert.equal(rt.upsertWaypoint({ id: 'constructor', planet: 'tatooine', x: 0, z: 0 }).ok, false);
  assert.equal(rt.upsertWaypoint({ id: '1', planet: '__proto__', x: 0, z: 0 }).ok, false);
  assert.equal(rt.upsertWaypoint({ id: '1', planet: 'tatooine', x: NaN, z: 0 }).ok, false);
  assert.equal(rt.upsertWaypoint({ id: '1', planet: 'tatooine', x: 0, z: Infinity }).ok, false);
  assert.equal(rt.upsertWaypoint({ id: '1', planet: 'tatooine', x: 0, z: 0, color: 'infrared' }).ok, false);
  assert.equal(rt.setPlanetFilter('__proto__').ok, false);

  assert.equal(rt.upsertWaypoint({ id: '10', planet: 'tatooine', x: 1, y: 2, z: 3, active: true }).ok, true);
  assert.equal(rt.upsertWaypoint({ id: '20', planet: 'naboo', x: 4, y: 5, z: 6, active: true }).ok, true);
  assert.equal(rt.upsertWaypoint({ id: '30', planet: 'rori', x: 7, y: 8, z: 9 }).reason, 'maxWaypointsReached');

  // singleActiveMode keeps only waypoint 20 active
  let snap = rt.getSnapshot();
  assert.deepEqual(snap.activeWaypoints.map((w) => w.id), ['20']);

  // Updating existing waypoint succeeds even when at capacity
  assert.equal(rt.upsertWaypoint({ id: '10', color: 'yellow' }).ok, true);
  assert.equal(rt.getSnapshot().waypoints.find((w) => w.id === '10').color, 'yellow');

  // Planet filter & selectWaypoint
  assert.equal(rt.setPlanetFilter('naboo').ok, true);
  assert.deepEqual(rt.getSnapshot().filteredWaypoints.map((w) => w.id), ['20']);
  assert.equal(rt.selectWaypoint('20').ok, true);
  assert.equal(rt.selectWaypoint('999').ok, false);
  assert.equal(rt.getSnapshot().selectedWaypointId, '20');

  // Removing selected waypoint clears selection
  assert.equal(rt.removeWaypoint('20'), true);
  assert.equal(rt.getSnapshot().selectedWaypointId, null);

  // Path point cap
  const overCap = rt.applyMessage({
    type: 'CreateClientPathMessage',
    pointList: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }],
  });
  assert.equal(overCap.applied, false);
  assert.equal(overCap.reason, 'maxPathPointsExceeded');

  // Malformed/truncated/non-Uint8Array packets
  assert.equal(rt.applyPacket(null).applied, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).applied, false);
  assert.equal(rt.applyPacket(makeWaypBaselinePacket('500').subarray(0, 20)).applied, false);

  // Subscription & reset lifecycle
  const events = [];
  const unsub = rt.subscribe((s) => events.push(s.waypoints.length));
  rt.reset();
  assert.equal(events.length, 1);
  assert.equal(events[0], 0);
  unsub();
  rt.upsertWaypoint({ id: '40', planet: 'tatooine', x: 0, z: 0 });
  assert.equal(events.length, 1);

  assert.equal(Array.isArray(WAYPOINT_COLORS), true);
  assert.ok(WAYPOINTS_PATHING_LIMITS.defaultMaxWaypoints > 0);
  assert.equal(Object.isFrozen(rt), true);
});

test('mountWaypointsPathingPanel renders pure-DOM tabs, filters, actions, XSS-safe text, and idempotent destroy', () => {
  const { doc, root } = createMockDom();
  const rt = createWaypointsPathingRuntime();

  const xssName = '<img src=x onerror=alert(1)>';
  rt.upsertWaypoint({ id: '101', name: xssName, planet: 'tatooine', x: 10, y: 2, z: -20, color: 'green', active: false, regionName: '<script>boom</script>' });
  rt.upsertWaypoint({ id: '102', name: 'Theed Palace', planet: 'naboo', x: 0, y: 6, z: 4000, color: 'blue', active: true });
  rt.applyMessage({ type: 'CreateClientPathMessage', pointList: [{ x: 0, y: 0, z: 0 }, { x: 6, y: 0, z: 8 }] });
  rt.applyMessage({
    type: 'AINodeInfo::MESSAGE_TYPE',
    nodeId: 1,
    location: { x: 5, y: 0, z: 5 },
    parent: -1,
    children: [],
    siblings: [],
    nodeType: 1,
    level: 0,
  });
  rt.applyMessage({
    type: 'AIPathInfo::MESSAGE_TYPE',
    objectId: '555',
    nodes: [{ node: 1, state: AI_PATH_NODE_STATE.kTarget }],
  });

  const panel = mountWaypointsPathingPanel(root, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'waypoints-pathing');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'waypoints-pathing');
  assert.equal(panel.el.parentNode, root);

  // XSS safety: literal textContent preserved, no script/img elements created
  const wpItems = panel.el.findAll((n) => n.dataset?.waypointId && n.tagName === 'LI');
  assert.equal(wpItems.length, 2);
  const xssItem = wpItems.find((li) => li.dataset.waypointId === '101');
  const xssInfo = xssItem.findOne((n) => n.className === 'parity-waypoints-pathing-info');
  assert.ok(xssInfo.textContent.includes(xssName));
  assert.ok(xssInfo.textContent.includes('<script>boom</script>'));
  assert.equal(panel.el.findOne((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG'), null);

  // Tab switching
  const wpTab = panel.el.findOne((n) => n.dataset?.panel === 'waypoints');
  const pathTab = panel.el.findOne((n) => n.dataset?.panel === 'client-paths');
  const aiTab = panel.el.findOne((n) => n.dataset?.panel === 'ai-pathing');
  assert.equal(wpTab.hidden, false);
  assert.equal(pathTab.hidden, true);
  assert.equal(aiTab.hidden, true);

  panel.el.findOne((n) => n.dataset?.tab === 'client-paths').dispatchEvent('click');
  assert.equal(wpTab.hidden, true);
  assert.equal(pathTab.hidden, false);
  assert.match(panel.el.findOne((n) => n.dataset?.role === 'client-path-summary').textContent, /10\.00m total/);

  panel.el.findOne((n) => n.dataset?.tab === 'ai-pathing').dispatchEvent('click');
  assert.equal(aiTab.hidden, false);
  assert.match(panel.el.findOne((n) => n.dataset?.role === 'ai-summary').textContent, /1 AI paths \| 1 AI nodes/);

  panel.el.findOne((n) => n.dataset?.tab === 'waypoints').dispatchEvent('click');
  assert.equal(wpTab.hidden, false);

  // Color pill filter
  panel.el.findOne((n) => n.dataset?.colorPill === 'green').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset?.waypointId && n.tagName === 'LI').length, 1);
  panel.el.findOne((n) => n.dataset?.colorPill === 'all').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset?.waypointId && n.tagName === 'LI').length, 2);

  // Planet filter
  const select = panel.el.findOne((n) => n.dataset?.role === 'planet-filter');
  select.value = 'naboo';
  select.dispatchEvent('change');
  assert.equal(rt.getSnapshot().planetFilter, 'naboo');
  assert.equal(panel.el.findAll((n) => n.dataset?.waypointId && n.tagName === 'LI').length, 1);

  // Toggle active & select & delete
  const toggleBtn = panel.el.findOne((n) => n.dataset?.role === 'toggle-active' && n.dataset?.waypointId === '102');
  toggleBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().waypoints.find((w) => w.id === '102').active, false);

  const selectBtn = panel.el.findOne((n) => n.dataset?.role === 'select-waypoint' && n.dataset?.waypointId === '102');
  selectBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedWaypointId, '102');

  const deleteBtn = panel.el.findOne((n) => n.dataset?.role === 'delete-waypoint' && n.dataset?.waypointId === '102');
  deleteBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().waypoints.length, 1);

  // Clear Paths button
  panel.el.findOne((n) => n.dataset?.role === 'clear-paths').dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeClientPath, null);
  assert.equal(rt.getSnapshot().aiPaths.length, 0);
  assert.equal(rt.getSnapshot().aiNodes.length, 0);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  panel.update(rt.getSnapshot());
  assert.equal(select.listenerCount('change'), 0);
});

test('static audit: zero unsafe sinks in public/ and zero node:* or Buffer deps', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-waypoints-pathing.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-waypoints-pathing.js'), 'utf8');

  for (const [name, src] of [
    ['lib/parity/live-waypoints-pathing.js', runtimeSrc],
    ['public/parity-waypoints-pathing.js', panelSrc],
  ]) {
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    assert.equal(/['"]node:/.test(codeOnly), false, `${name} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(codeOnly), false, `${name} must not reference Buffer`);
    assert.equal(/(?:\/home\/|\/mnt\/|\/Users\/)[A-Za-z0-9_-]+/.test(src), false, `${name} must not contain host paths`);
  }

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-waypoints-pathing.js matched unsafe sink ${re}`);
  }
});

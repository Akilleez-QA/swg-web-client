import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opcode } from '../lib/login.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  decodeMissionListRequest,
  encodeMissionDetailsRequest,
  encodeMissionListRequest,
} from '../lib/parity/controller-messages.js';
import {
  encodeMissionCreateRequest,
  encodeMissionDetailsResponse,
  encodeMissionListResponse,
} from '../lib/parity/controller-wave2.js';
import {
  encodeMissionAbort,
  encodeMissionAcceptRequest,
  encodeMissionAcceptResponse,
  parseMissionAbort,
  parseMissionAcceptRequest,
} from '../lib/parity/controller-wave3.js';
import {
  encodeMissionCreateResponse,
  encodeMissionRemoveRequest,
  encodeMissionRemoveResponse,
} from '../lib/parity/controller-wave4.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  MAX_ACTIVE_MISSIONS,
  MAX_AVAILABLE_MISSIONS,
  MISSION_CM_CODES,
  MISSION_HAS_EXT_SCHEMA,
  MISSION_OBJECT_WIRE_TAG,
  MISSION_TERMINAL_TYPES,
  createMissionTerminalRuntime,
} from '../lib/parity/live-mission-terminal.js';
import { mountMissionTerminalPanel } from '../public/parity-mission-terminal.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..');

// --- Deterministic LE wire writer for integration tests ---
class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(Buffer.from([v & 0xff]));
    return this;
  }

  bool(v) {
    return this.u8(v ? 1 : 0);
  }

  u16(v) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  u32(v) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v | 0, 0);
    this.#parts.push(b);
    return this;
  }

  f32(v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    this.#parts.push(b);
    return this;
  }

  id(v) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v), 0);
    this.#parts.push(b);
    return this;
  }

  text(s = '') {
    const raw = Buffer.from(String(s), 'utf8');
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) this.#parts.push(Buffer.from(str, 'utf16le'));
    return this;
  }

  raw(buf) {
    this.#parts.push(Buffer.from(buf));
    return this;
  }

  stringId(table, index, key) {
    return this.text(table).u32(index).text(key);
  }

  vec3(x, y, z) {
    return this.f32(x).f32(y).f32(z);
  }

  location(x, y, z, cell, sceneCrc) {
    return this.vec3(x, y, z).id(cell).u32(sceneCrc);
  }

  waypoint({ appearanceCrc = 0, x = 0, y = 0, z = 0, cell = '0', sceneCrc = 0, name = '', networkId = '0', color = 1, active = true }) {
    return this
      .u32(appearanceCrc)
      .location(x, y, z, cell, sceneCrc)
      .wide(name)
      .id(networkId)
      .u8(color)
      .bool(active);
  }

  build() {
    return Buffer.concat(this.#parts);
  }
}

function makeObjController(code, payloadBuf, target = '1001', flags = CM_FLAGS.SEND) {
  return new WireWriter()
    .u16(5)
    .u32(OBJ_CONTROLLER_MESSAGE_OPCODE)
    .u32(flags)
    .i32(code)
    .id(target)
    .f32(0)
    .raw(payloadBuf)
    .build();
}

function makePopulateMissionBrowser(missionIds) {
  const w = new WireWriter()
    .u16(2)
    .u32(opcode('PopulateMissionBrowserMessage'))
    .u32(missionIds.length);
  for (const id of missionIds) w.id(id);
  return w.build();
}

function makeMisoBaseline3(targetId, data = {}) {
  const payload = new WireWriter()
    .u16(17) // 4 ClientObject + 1 IntangibleObject + 12 ClientMissionObject
    .f32(data.complexity ?? 1.0)
    .stringId(data.nameTable ?? 'mission/mission_npc', data.nameIndex ?? 0, data.nameKey ?? 'm_title')
    .wide(data.objectName ?? 'Mission Object')
    .i32(data.volume ?? 1)
    .i32(data.count ?? 1)
    .i32(data.difficulty ?? 15)
    .location(
      data.endX ?? 300,
      data.endY ?? 0,
      data.endZ ?? 400,
      data.endCell ?? '0',
      data.endSceneCrc ?? opcode('tatooine'),
    )
    .wide(data.missionCreator ?? 'Imperial Broker')
    .i32(data.reward ?? 12500)
    .location(
      data.startX ?? 0,
      data.startY ?? 0,
      data.startZ ?? 0,
      data.startCell ?? '0',
      data.startSceneCrc ?? opcode('tatooine'),
    )
    .u32(data.targetAppearanceCrc ?? 0x11223344)
    .stringId(data.descTable ?? 'mission/desc', data.descIndex ?? 1, data.descKey ?? 'eliminate_camp')
    .stringId(data.titleTable ?? 'mission/title', data.titleIndex ?? 2, data.titleKey ?? 'clear_tusken')
    .i32(data.status ?? 1)
    .u32(data.missionTypeCrc ?? opcode('destroy'))
    .text(data.targetName ?? 'Tusken Raider Camp')
    .waypoint({
      appearanceCrc: 0x55,
      x: data.endX ?? 300,
      y: data.endY ?? 0,
      z: data.endZ ?? 400,
      sceneCrc: data.endSceneCrc ?? opcode('tatooine'),
      name: data.waypointName ?? 'Target Camp',
      networkId: data.waypointId ?? '8888',
      color: 3,
      active: true,
    })
    .build();

  return new WireWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id(targetId)
    .raw(Buffer.from(OBJECT_TAGS.MISO, 'ascii'))
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function makeMisoBaseline6(targetId, authServerProcessId = 42, descKey = 'np_desc') {
  const payload = new WireWriter()
    .u16(2)
    .u32(authServerProcessId)
    .stringId('mission/np', 7, descKey)
    .build();

  return new WireWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id(targetId)
    .raw(Buffer.from(OBJECT_TAGS.MISO, 'ascii'))
    .u8(BASELINE_PACKAGE_IDS.SHARED_NP)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function makeMisoDelta3(targetId, updates) {
  // Field indices in MISO_SHARED:
  // 5=difficulty, 6=endLocation, 7=missionCreator, 8=reward, 9=startLocation,
  // 10=targetAppearanceCrc, 11=description, 12=title, 13=status, 14=missionType,
  // 15=targetName, 16=waypoint
  const w = new WireWriter().u16(updates.length);
  for (const [idx, writeFn] of updates) {
    w.u16(idx);
    writeFn(w);
  }
  const payload = w.build();
  return new WireWriter()
    .u16(5)
    .u32(opcode('DeltasMessage'))
    .id(targetId)
    .raw(Buffer.from(OBJECT_TAGS.MISO, 'ascii'))
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function sampleListEntries() {
  return [
    {
      bond: 500,
      creatorName: 'Zed Broker',
      targetName: 'Krayt Dragon',
      description: { table: 'mission/desc', index: 1, name: 'hunt_krayt' },
      difficulty: 45,
      endLocationPlanetName: 'tatooine',
      endLocationRegionName: 'Dune Sea',
      missionData: '5001',
      missionType: 'destroy',
      reward: 18000,
      startLocationPlanetName: 'tatooine',
      startLocationRegionName: 'Mos Eisley',
      title: { table: 'mission/title', index: 1, name: 'slay_krayt' },
    },
    {
      bond: 100,
      creatorName: 'Aayla courier',
      targetName: 'Datapad Parcel',
      description: { table: 'mission/desc', index: 2, name: 'deliver_pad' },
      difficulty: 10,
      endLocationPlanetName: 'naboo',
      endLocationRegionName: 'Theed',
      missionData: '5002',
      missionType: 'deliver',
      reward: 4500,
      startLocationPlanetName: 'tatooine',
      startLocationRegionName: 'Bestine',
      title: { table: 'mission/title', index: 2, name: 'courier_run' },
    },
    {
      bond: 0,
      creatorName: 'Mina Stage',
      targetName: 'Cantina Crowd',
      description: { table: 'mission/desc', index: 3, name: 'dance_set' },
      difficulty: 12,
      endLocationPlanetName: 'naboo',
      endLocationRegionName: 'Moenia',
      missionData: '5003',
      missionType: 'dancer',
      reward: 7200,
      startLocationPlanetName: 'naboo',
      startLocationRegionName: 'Moenia',
      title: { table: 'mission/title', index: 3, name: 'cantina_dance' },
    },
    {
      bond: 0,
      creatorName: 'Boba Handler',
      targetName: 'Outlaw Pete',
      description: { table: 'mission/desc', index: 4, name: 'track_outlaw' },
      difficulty: 80,
      endLocationPlanetName: 'corellia',
      endLocationRegionName: 'Coronet',
      missionData: '5004',
      missionType: 'bounty',
      reward: 50000,
      startLocationPlanetName: 'corellia',
      startLocationRegionName: 'Coronet',
      title: { table: 'mission/title', index: 4, name: 'bounty_pete' },
    },
  ];
}

function makeToken(name, table, key, tpl, x, y, z, planet) {
  return {
    objectName: name,
    objectStringId: { table, index: 1, name: key },
    targetTemplateName: tpl,
    location: { x, y, z },
    planetName: planet,
  };
}

// --- Mock DOM implementation for pure-DOM panel testing ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.hidden = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._unsafeSinkCalls = 0;

    for (const sink of ['innerHTML', 'outerHTML']) {
      Object.defineProperty(this, sink, {
        configurable: false,
        get() { return ''; },
        set() {
          this._unsafeSinkCalls += 1;
          throw new Error(`Unsafe sink ${sink} invoked`);
        },
      });
    }
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, val) {
    this.attributes.set(name, String(val));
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

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type, extra = {}) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this, ...extra });
    }
  }

  listenerCount(type) {
    if (type) return this._listeners.get(type)?.size ?? 0;
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    return total;
  }

  insertAdjacentHTML() {
    this._unsafeSinkCalls += 1;
    throw new Error('Unsafe sink insertAdjacentHTML invoked');
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    write() {
      throw new Error('Unsafe sink document.write invoked');
    },
  };
  return doc;
}

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children) findAll(child, predicate, out);
  return out;
}

function findOne(node, predicate) {
  return findAll(node, predicate)[0] ?? null;
}

// ===========================================================================
// 1. Exports, wiring, and frozen snapshot basics
// ===========================================================================
test('exports, MISO wire tag, terminal types, and all 11 mission CM codes match repository codecs', () => {
  assert.equal(MISSION_OBJECT_WIRE_TAG, OBJECT_TAGS.MISO);
  assert.equal(MISSION_OBJECT_WIRE_TAG, 'OSIM');
  assert.equal(MISSION_HAS_EXT_SCHEMA, true);
  assert.deepEqual(MISSION_TERMINAL_TYPES, [
    'destroy', 'deliver', 'bounty', 'crafting', 'entertainer', 'survey', 'recon',
  ]);
  assert.deepEqual(Object.values(MISSION_CM_CODES).sort((a, b) => a - b), [
    245, 246, 247, 248, 249, 250, 251, 252, 255, 256, 322,
  ]);
  assert.equal(MAX_AVAILABLE_MISSIONS, 200);
  assert.equal(MAX_ACTIVE_MISSIONS, 32);

  const rt = createMissionTerminalRuntime({ playerId: '9001' });
  assert.ok(Object.isFrozen(rt));
  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.available));
  assert.ok(Object.isFrozen(snap.active));
  assert.ok(Object.isFrozen(snap.filter));
  assert.ok(Object.isFrozen(snap.stats));
  assert.equal(snap.open, false);
  assert.equal(snap.playerId, '9001');
});

// ===========================================================================
// 2. Full binary integration across all 11 CM_* codes + PopulateMissionBrowserMessage
// ===========================================================================
test('handles all 11 mission CM_* binary packets end-to-end', () => {
  const rt = createMissionTerminalRuntime({ playerId: '1001' });
  rt.openTerminal('70001', 'all');

  // 245 CM_missionListRequest
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionListRequest, encodeMissionListRequest({
      flags: 0,
      sequenceId: 11,
      terminalId: '70001',
    }))),
    true,
  );
  assert.equal(rt.getSnapshot().pending.length, 1);

  // 246 CM_missionListResponse
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionListResponse, encodeMissionListResponse({
      sequenceId: 11,
      bountyTerminal: false,
      entries: sampleListEntries(),
    }))),
    true,
  );
  let snap = rt.getSnapshot();
  assert.equal(snap.availableTotal, 4);
  assert.equal(snap.pending.length, 0);
  assert.equal(snap.stats.listResponses, 1);

  // 247 CM_missionDetailsRequest
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionDetailsRequest, encodeMissionDetailsRequest({
      missionData: '5001',
      terminalId: '70001',
      sequenceId: 12,
    }))),
    true,
  );

  // 248 CM_missionDetailsResponse (computes distance 3-4-5 triangle -> 500m)
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionDetailsResponse, encodeMissionDetailsResponse({
      sequenceId: 12,
      missionType: 'destroy',
      idMissionData: '5001',
      tokenOwner: makeToken('Mos Eisley Broker', 'npc', 'broker', 'object/tangible/npc.iff', 0, 0, 0, 'tatooine'),
      tokenTarget: makeToken('Elder Krayt', 'mob', 'krayt', 'object/mobile/krayt.iff', 300, 10, 400, 'tatooine'),
      tokenStart: makeToken('Start', 'loc', 'start', '', 0, 0, 0, 'tatooine'),
      tokenEnd: makeToken('End', 'loc', 'end', '', 300, 0, 400, 'tatooine'),
      targetCount: 1,
      reward: 19500,
      bond: 500,
      timeExpiration: 3600,
      timeLimit: 7200,
      profession: 'bounty_hunter',
      rankMinimum: 2,
      successRateMinimum: 50,
      friendsList: false,
      tokenPlayerAssociation: makeToken('', '', '', '', 0, 0, 0, ''),
      factionName: 'imperial',
      factionDeclared: true,
    }))),
    true,
  );
  snap = rt.getSnapshot();
  const detailed = snap.available.find((m) => m.id === '5001');
  assert.ok(detailed);
  assert.equal(detailed.payment, 19500);
  assert.equal(detailed.distance, 500);
  assert.equal(detailed.details.profession, 'bounty_hunter');
  assert.equal(detailed.details.factionName, 'imperial');
  assert.equal(detailed.details.factionDeclared, true);

  // 249 CM_missionAcceptRequest
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionAcceptRequest, encodeMissionAcceptRequest({
      missionObjectId: '5001',
      terminalId: '70001',
      sequenceId: 13,
    }))),
    true,
  );
  assert.equal(rt.getSnapshot().pending.length, 1);

  // 250 CM_missionAcceptResponse (failure keeps mission available)
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionAcceptResponse, encodeMissionAcceptResponse({
      missionObjectId: '5001',
      success: false,
      sequenceId: 13,
    }))),
    true,
  );
  assert.equal(rt.getSnapshot().availableTotal, 4);
  assert.equal(rt.getSnapshot().activeCount, 0);

  // 250 CM_missionAcceptResponse (success promotes to active)
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionAcceptResponse, encodeMissionAcceptResponse({
      missionObjectId: '5001',
      success: true,
      sequenceId: 14,
    }))),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.availableTotal, 3);
  assert.equal(snap.activeCount, 1);
  assert.equal(snap.active[0].id, '5001');
  assert.equal(snap.active[0].accepted, true);

  // 255 CM_missionCreateRequest & 256 CM_missionCreateResponse
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionCreateRequest, encodeMissionCreateRequest({
      sequenceId: 15,
      missionType: 1,
      idAssignee: '1001',
      idTerminal: '70001',
      idTarget: '6666',
      reward: 33000,
    }))),
    true,
  );
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionCreateResponse, encodeMissionCreateResponse({
      missionObjectId: '5010',
      success: true,
      sequenceId: 15,
    }))),
    true,
  );
  assert.equal(rt.getSnapshot().available.some((m) => m.id === '5010' && m.payment === 33000), true);

  // 251 CM_missionRemoveRequest & 252 CM_missionRemoveResponse
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionRemoveRequest, encodeMissionRemoveRequest({
      missionObjectId: '5010',
      terminalId: '70001',
      sequenceId: 16,
    }))),
    true,
  );
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionRemoveResponse, encodeMissionRemoveResponse({
      missionObjectId: '5010',
      success: true,
      sequenceId: 16,
    }))),
    true,
  );
  assert.equal(rt.getSnapshot().available.some((m) => m.id === '5010'), false);

  // 322 CM_missionAbort
  assert.equal(rt.selectMission('5001'), true);
  assert.equal(
    rt.applyPacket(makeObjController(CM_CODES.CM_missionAbort, encodeMissionAbort({ id: '5001' }))),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.activeCount, 0);
  assert.equal(snap.selectedId, null);
  assert.equal(snap.stats.aborts, 1);
  assert.equal(snap.stats.packetsApplied, 12);
});

// ===========================================================================
// 3. PopulateMissionBrowserMessage & MISO baselines/deltas
// ===========================================================================
test('applies PopulateMissionBrowserMessage and MISO (OSIM) baselines & deltas', () => {
  const rt = createMissionTerminalRuntime({ playerId: '1001' });

  // PopulateMissionBrowserMessage registers mission ids
  assert.equal(rt.applyPacket(makePopulateMissionBrowser(['6001', '6002', '6001'])), true);
  assert.equal(rt.getSnapshot().availableTotal, 2);
  assert.deepEqual(
    rt.getSnapshot().available.map((m) => m.id).sort(),
    ['6001', '6002'],
  );

  // MISO Baselines package 3 removes duplicate from available and creates active record
  assert.equal(
    rt.applyPacket(makeMisoBaseline3('6001', {
      difficulty: 28,
      reward: 22000,
      missionCreator: 'Darth Broker',
      targetName: 'Canyon Krayt',
      missionTypeCrc: opcode('bounty'),
      startX: 100,
      startZ: 200,
      endX: 700,
      endZ: 1000,
      endSceneCrc: opcode('tatooine'),
      startSceneCrc: opcode('tatooine'),
      waypointName: 'Bounty Mark',
    })),
    true,
  );

  let snap = rt.getSnapshot();
  assert.equal(snap.availableTotal, 1); // 6001 promoted out of available
  assert.equal(snap.activeCount, 1);
  const m = snap.active[0];
  assert.equal(m.id, '6001');
  assert.equal(m.hasBaseline, true);
  assert.equal(m.type, 'bounty');
  assert.equal(m.planet, 'tatooine');
  assert.equal(m.difficulty, 28);
  assert.equal(m.payment, 22000);
  assert.equal(m.distance, 1000); // hypot(600, 800) = 1000
  assert.equal(m.waypoint.name, 'Bounty Mark');
  assert.equal(m.waypoint.active, true);

  // MISO Baselines package 6 (SHARED_NP) stores authServerProcessId and objectDescriptionStringId
  assert.equal(rt.applyPacket(makeMisoBaseline6('6001', 99, 'np_note')), true);
  assert.equal(rt.getSnapshot().active[0].authServerProcessId, 99);
  assert.equal(rt.getSnapshot().active[0].objectDescriptionStringId.key, 'np_note');
  assert.equal(rt.getSnapshot().active[0].description, 'mission/desc:eliminate_camp');

  // MISO Deltas package 3 updates reward, targetName, missionType, endLocation (Naboo)
  assert.equal(
    rt.applyPacket(makeMisoDelta3('6001', [
      [8, (w) => w.i32(44000)],
      [14, (w) => w.u32(opcode('recon'))],
      [15, (w) => w.text('Updated Target')],
      [6, (w) => w.location(100, 0, 500, '0', opcode('naboo'))],
    ])),
    true,
  );

  snap = rt.getSnapshot();
  const updated = snap.active[0];
  assert.equal(updated.payment, 44000);
  assert.equal(updated.type, 'recon');
  assert.equal(updated.targetName, 'Updated Target');
  assert.equal(updated.endPlanet, 'naboo');
  assert.equal(updated.distance, 300);
  assert.equal(snap.stats.misoBaselines, 2);
  assert.equal(snap.stats.misoDeltas, 1);

  // Non-MISO baseline (e.g. WAYP) is ignored cleanly
  const waypPacket = new WireWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id('999')
    .raw(Buffer.from(OBJECT_TAGS.WAYP, 'ascii'))
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(2)
    .u16(0)
    .build();
  assert.equal(rt.applyPacket(waypPacket), false);
  assert.equal(rt.getSnapshot().stats.packetsIgnored, 1);
});

// ===========================================================================
// 4. Terminal session types, filtering, sorting, and request builders
// ===========================================================================
test('supports terminal session types, entertainer alias, planet/payout/sort filters, and wire request builders', () => {
  const rt = createMissionTerminalRuntime({ playerId: '2002' });

  // Open entertainer terminal -> matches dancer mission
  rt.openTerminal('80001', 'entertainer');
  assert.equal(rt.getSnapshot().open, true);
  assert.equal(rt.getSnapshot().terminalType, 'entertainer');

  rt.applyMessage({
    type: 'CM_missionListResponse',
    code: CM_CODES.CM_missionListResponse,
    sequenceId: 1,
    bountyTerminal: false,
    entries: sampleListEntries(),
  });
  assert.deepEqual(rt.getSnapshot().available.map((m) => m.id), ['5003']);

  // Broaden to all types and check sorting by payout desc, distance asc, difficulty asc
  rt.setFilter({ type: 'all', sortBy: 'payment', sortDir: 'desc' });
  assert.deepEqual(
    rt.getSnapshot().available.map((m) => m.id),
    ['5004', '5001', '5003', '5002'],
  );

  // Planet filter (matches start OR end planet)
  rt.setFilter({ planet: 'naboo' });
  assert.deepEqual(
    rt.getSnapshot().available.map((m) => m.id),
    ['5003', '5002'],
  );

  // Min payout filter
  rt.setFilter({ minPayout: 6000 });
  assert.deepEqual(rt.getSnapshot().available.map((m) => m.id), ['5003']);

  // Clear filters and verify distance sort using details
  rt.setFilter({ planet: '', minPayout: 0, query: '' });
  rt.applyMessage({
    type: 'CM_missionListResponse',
    code: CM_CODES.CM_missionListResponse,
    sequenceId: 2,
    bountyTerminal: false,
    entries: sampleListEntries().map((e, i) => ({ ...e, distance: [800, 120, 50, 400][i] })),
  });
  rt.setFilter({ sortBy: 'distance', sortDir: 'asc' });
  assert.deepEqual(
    rt.getSnapshot().available.map((m) => m.id),
    ['5003', '5002', '5004', '5001'],
  );

  // Request builders produce plain Uint8Array ObjControllerMessages that decode via real codecs
  const refreshPkt = rt.buildRefreshRequest();
  assert.equal(refreshPkt instanceof Uint8Array, true);
  assert.equal(refreshPkt.constructor, Uint8Array);
  const refreshDecoded = decodeMissionListRequest(refreshPkt.subarray(26));
  assert.equal(refreshDecoded.terminalId, '80001');

  const acceptPkt = rt.buildAcceptRequest('5003');
  assert.equal(acceptPkt.constructor, Uint8Array);
  const acceptDecoded = parseMissionAcceptRequest(acceptPkt.subarray(26));
  assert.equal(acceptDecoded.missionObjectId, '5003');
  assert.equal(acceptDecoded.terminalId, '80001');

  const abortPkt = rt.buildAbortRequest('5003');
  assert.equal(abortPkt.constructor, Uint8Array);
  const abortDecoded = parseMissionAbort(abortPkt.subarray(26));
  assert.equal(abortDecoded.id, '5003');

  // Closing terminal clears open & terminalId but preserves active missions
  rt.applyMessage({
    type: 'CM_missionAcceptResponse',
    code: CM_CODES.CM_missionAcceptResponse,
    missionObjectId: '5003',
    success: true,
    sequenceId: 9,
  });
  rt.selectMission('5002');
  rt.closeTerminal();
  const closed = rt.getSnapshot();
  assert.equal(closed.open, false);
  assert.equal(closed.terminalId, null);
  assert.equal(closed.activeCount, 1);
  assert.equal(closed.selectedId, null);
});

// ===========================================================================
// 5. Security, prototype-key, non-finite, caps, and malformed input guards
// ===========================================================================
test('guards against prototype keys, non-finite numbers, malformed packets, and enforces caps', () => {
  const rt = createMissionTerminalRuntime({
    playerId: '1001',
    maxAvailable: 5,
    maxActive: 3,
    maxPending: 4,
    maxHistory: 6,
  });

  // Prototype-key & invalid ID rejection
  assert.throws(() => rt.openTerminal('__proto__'), TypeError);
  assert.throws(() => rt.openTerminal('constructor'), TypeError);
  assert.throws(() => rt.buildRefreshRequest('prototype'), TypeError);
  assert.throws(() => rt.buildAcceptRequest('NaN'), TypeError);
  assert.throws(() => rt.buildAbortRequest('-5'), TypeError);
  assert.equal(rt.selectMission('__proto__'), false);
  assert.equal(rt.selectMission('toString'), false);

  // Non-finite filter values safely normalized
  rt.openTerminal('90001', 'all');
  rt.setFilter({ minPayout: Number.NaN, maxPayout: Number.POSITIVE_INFINITY, minDifficulty: -10 });
  const f = rt.getSnapshot().filter;
  assert.equal(f.minPayout, 0);
  assert.equal(f.maxPayout, Number.MAX_SAFE_INTEGER);
  assert.equal(f.minDifficulty, 0);

  // Malformed/truncated packets rejected cleanly
  assert.equal(rt.applyPacket(null), false);
  assert.equal(rt.applyPacket(new Uint8Array(2)), false);
  assert.equal(rt.applyPacket(makeObjController(CM_CODES.CM_missionAcceptResponse, Buffer.from([1, 2]))), false);
  assert.equal(rt.applyPacket(makeObjController(CM_CODES.CM_missionListRequest, Buffer.alloc(12))), false);
  assert.equal(rt.getSnapshot().stats.packetsInvalid, 4);

  // Bounded available cap
  const many = Array.from({ length: 12 }, (_, i) => ({
    ...sampleListEntries()[0],
    missionData: String(7000 + i),
  }));
  rt.applyMessage({
    type: 'CM_missionListResponse',
    code: CM_CODES.CM_missionListResponse,
    sequenceId: 1,
    bountyTerminal: false,
    entries: many,
  });
  assert.equal(rt.getSnapshot().availableTotal, 5);

  // Bounded active cap
  for (let i = 0; i < 6; i += 1) {
    rt.applyMessage({
      type: 'BaselinesMessage',
      target: String(8000 + i),
      wireTag: 'OSIM',
      packageId: BASELINE_PACKAGE_IDS.SHARED,
      fields: { reward: 1000 * (i + 1), difficulty: 10 },
    });
  }
  assert.equal(rt.getSnapshot().activeCount, 3);
  assert.ok(rt.getSnapshot().history.length <= 6);

  // Subscriber isolation + unsubscribe + reset
  let seen = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { seen += 1; });
  rt.setFilter({ planet: 'lok' });
  assert.equal(seen, 1);
  unsubGood();
  unsubBad();
  rt.setFilter({ planet: 'endor' });
  assert.equal(seen, 1);

  rt.reset();
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.open, false);
  assert.equal(afterReset.availableTotal, 0);
  assert.equal(afterReset.activeCount, 0);
  assert.equal(afterReset.filter.planet, null);
});

// ===========================================================================
// 6. Pure-DOM panel mounting, tabs, controls, XSS safety, and idempotent destroy
// ===========================================================================
test('mountMissionTerminalPanel renders tabs, wires controls/actions, resists XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const sent = [];

  const rt = createMissionTerminalRuntime({ playerId: '3003' });
  rt.openTerminal('77777', 'all');

  const panel = mountMissionTerminalPanel(container, rt, {
    document: doc,
    onSendPacket(packet, kind, meta) {
      sent.push({ packet, kind, meta });
    },
  });

  assert.ok(Object.isFrozen(panel));
  assert.equal(panel.el.dataset.parityFeature, 'mission-terminal');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'mission-terminal');
  assert.equal(container.children.length, 1);

  const xssTitle = '<img src=x onerror=alert(1)>Tusken';
  const xssCreator = '<script>evil()</script>Broker';
  rt.applyMessage({
    type: 'CM_missionListResponse',
    code: CM_CODES.CM_missionListResponse,
    sequenceId: 1,
    bountyTerminal: false,
    entries: [
      {
        ...sampleListEntries()[0],
        missionData: '9001',
        creatorName: xssCreator,
        title: { table: 't', index: 0, name: xssTitle },
      },
      sampleListEntries()[1],
    ],
  });

  // Verify XSS text rendered literally via textContent and zero unsafe sinks touched
  const itemButtons = findAll(panel.el, (n) => n.dataset?.missionId);
  assert.equal(itemButtons.length, 2);
  assert.ok(itemButtons[0].children[0].textContent.includes('<img src=x onerror=alert(1)>'));
  const allNodes = findAll(panel.el, () => true);
  assert.ok(allNodes.every((n) => n._unsafeSinkCalls === 0));

  // Click mission row -> selects mission and shows Details tab
  itemButtons[0].dispatchEvent('click');
  const detailsPanel = findOne(panel.el, (n) => n.dataset?.panel === 'details');
  assert.equal(detailsPanel.hidden, false);
  const availPanel = findOne(panel.el, (n) => n.dataset?.panel === 'available');
  assert.equal(availPanel.hidden, true);
  assert.equal(rt.getSnapshot().selectedId, '9001');

  // Switch back to Available tab and test filters + sort
  const tabAvail = findOne(panel.el, (n) => n.dataset?.tab === 'available');
  tabAvail.dispatchEvent('click');
  assert.equal(availPanel.hidden, false);

  const planetInput = findOne(panel.el, (n) => n.dataset?.role === 'planet-filter');
  planetInput.value = 'naboo';
  planetInput.dispatchEvent('input');
  assert.equal(rt.getSnapshot().filter.planet, 'naboo');
  assert.equal(findAll(panel.el, (n) => n.dataset?.missionId).length, 1);

  planetInput.value = '';
  planetInput.dispatchEvent('input');
  const payoutInput = findOne(panel.el, (n) => n.dataset?.role === 'min-payout-filter');
  payoutInput.value = '10000';
  payoutInput.dispatchEvent('input');
  assert.equal(rt.getSnapshot().filter.minPayout, 10000);
  payoutInput.value = '';
  payoutInput.dispatchEvent('input');

  const sortSelect = findOne(panel.el, (n) => n.dataset?.role === 'sort-select');
  sortSelect.value = 'difficulty:asc';
  sortSelect.dispatchEvent('change');
  assert.equal(rt.getSnapshot().filter.sortBy, 'difficulty');
  assert.equal(rt.getSnapshot().filter.sortDir, 'asc');

  // Action buttons: Refresh, Accept, Abort
  const refreshBtn = findOne(panel.el, (n) => n.dataset?.action === 'refresh');
  refreshBtn.dispatchEvent('click');
  assert.equal(sent.at(-1).kind, 'refresh');
  assert.equal(sent.at(-1).packet.constructor, Uint8Array);

  const acceptBtn = findOne(panel.el, (n) => n.dataset?.action === 'accept');
  acceptBtn.dispatchEvent('click');
  assert.equal(sent.at(-1).kind, 'accept');
  assert.equal(parseMissionAcceptRequest(sent.at(-1).packet.subarray(26)).missionObjectId, '9001');

  rt.applyMessage({
    type: 'CM_missionAcceptResponse',
    code: CM_CODES.CM_missionAcceptResponse,
    missionObjectId: '9001',
    success: true,
    sequenceId: 2,
  });
  const tabActive = findOne(panel.el, (n) => n.dataset?.tab === 'active');
  tabActive.dispatchEvent('click');
  const activePanel = findOne(panel.el, (n) => n.dataset?.panel === 'active');
  assert.equal(activePanel.hidden, false);

  const abortBtn = findOne(panel.el, (n) => n.dataset?.action === 'abort');
  abortBtn.dispatchEvent('click');
  assert.equal(sent.at(-1).kind, 'abort');
  assert.equal(parseMissionAbort(sent.at(-1).packet.subarray(26)).id, '9001');

  // Idempotent destroy removes element, listeners, and ignores further updates
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const listenersAfter = findAll(panel.el, () => true).reduce((s, n) => s + n.listenerCount(), 0);
  assert.equal(listenersAfter, 0);
  panel.update(rt.getSnapshot());
});

// ===========================================================================
// 7. Static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths
// ===========================================================================
test('new runtime and panel modules have zero unsafe sinks, zero Node-only APIs, and zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-mission-terminal.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-mission-terminal.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib/parity/live-mission-terminal.js must be Node-free');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public/parity-mission-terminal.js must be Node-free');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-mission-terminal.js contains unsafe sink');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(pubSrc), false);
});

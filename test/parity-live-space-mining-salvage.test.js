import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  SPACE_MINING_CM_CODES,
  SPACE_MINING_LIMITS,
  SPACE_MINING_RESOURCES,
  SPACE_MINING_RESOURCE_TYPES,
  createSpaceMiningSalvageRuntime,
} from '../lib/parity/live-space-mining-salvage.js';
import {
  encodeShipUpdateTransformMessage,
  SPACE_MESSAGE_OPCODES,
} from '../lib/parity/space-messages.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import { encodeSpaceMiningSellResource } from '../lib/parity/controller-wave2.js';
import { encodeSpaceMiningSaleOpen } from '../lib/parity/controller-wave4.js';
import { encodeServerAsteroidDebugData } from '../lib/parity/controller-wave7.js';
import { mountSpaceMiningSalvagePanel } from '../public/parity-space-mining-salvage.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class Writer {
  chunks = [];
  byte(v) {
    this.chunks.push(Buffer.from([v & 0xff]));
    return this;
  }
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatLE(v);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(v));
    this.chunks.push(b);
    return this;
  }
  text(s) {
    const bytes = Buffer.from(s, 'utf8');
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  wide(s) {
    const bytes = Buffer.from(s, 'utf16le');
    this.u32(bytes.length / 2);
    this.chunks.push(bytes);
    return this;
  }
  emptyMap() {
    return this.u32(0).u32(0);
  }
  packedIdIntMap(entries) {
    this.u32(entries.length).u32(entries.length);
    for (const [key, value] of entries) {
      this.byte(MAP_DELTA_CMDS.ADD).id(key).i32(value);
    }
    return this;
  }
  raw(buf) {
    this.chunks.push(buf);
    return this;
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function makeObjControllerPacket(code, payloadBuf, targetId = '1001') {
  return new Writer()
    .u16(5)
    .u32(opcode('ObjControllerMessage'))
    .u32(0)
    .i32(code)
    .id(targetId)
    .f32(0)
    .raw(payloadBuf)
    .build();
}

function wrapShipEnvelope(msgName, targetId, packageId, payload) {
  return new Writer()
    .u16(5)
    .u32(opcode(msgName))
    .id(targetId)
    .raw(Buffer.from(SHIP_OBJECT_TAGS.SHIP, 'ascii'))
    .byte(packageId)
    .u32(payload.length)
    .raw(payload)
    .build();
}

function buildShipPkg1Baseline(targetId, { cargoMax = 500, cargoCur = 0, cargoEntries = [] } = {}) {
  const w = new Writer().i32(0).i32(0); // bank, cash
  for (let i = 0; i < 15; i += 1) w.emptyMap(); // fields 2..16
  w.f32(100000); // 17 max mass
  for (let i = 0; i < 19; i += 1) w.f32(10); // 18..36
  w.id('0'); // 37 installedDroidControlDevice
  w.i32(cargoMax); // 38 cargoHoldContentsMaximum
  w.i32(cargoCur); // 39 cargoHoldContentsCurrent
  w.packedIdIntMap(cargoEntries); // 40 cargoHoldContents
  const payload = new Writer().u16(41).raw(w.build()).build();
  return wrapShipEnvelope('BaselinesMessage', targetId, BASELINE_PACKAGE_IDS.CLIENT_SERVER, payload);
}

function buildShipPkg4Baseline(targetId, { infoEntries = [] } = {}) {
  const w = new Writer();
  w.f32(1000).f32(1.0).f32(500).f32(400).emptyMap(); // 0..4
  w.u32(infoEntries.length).u32(infoEntries.length);
  for (const [id, name, parent] of infoEntries) {
    w.byte(MAP_DELTA_CMDS.ADD).id(id).wide(name).text(parent);
  }
  const payload = new Writer().u16(6).raw(w.build()).build();
  return wrapShipEnvelope('BaselinesMessage', targetId, BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP, payload);
}

function buildDestroyShipPacket(shipId, severity = 1.0) {
  return new Writer()
    .u16(3)
    .u32(SPACE_MESSAGE_OPCODES.DestroyShipMessage)
    .id(shipId)
    .f32(severity)
    .build();
}

function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = doc;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.disabled = false;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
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
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(name, fn) {
      const list = this._listeners.get(name) ?? [];
      list.push(fn);
      this._listeners.set(name, list);
    }
    removeEventListener(name, fn) {
      const list = this._listeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(name) {
      const list = [...(this._listeners.get(name) ?? [])];
      for (const fn of list) fn({ type: name, target: this });
    }
    listenerCount(name) {
      return (this._listeners.get(name) ?? []).length;
    }
    queryAll(predicate, acc = []) {
      if (predicate(this)) acc.push(this);
      for (const c of this.children) c.queryAll(predicate, acc);
      return acc;
    }
    queryOne(predicate) {
      return this.queryAll(predicate)[0] ?? null;
    }
  }

  const doc = {
    createElement(tagName) {
      return new MockElement(tagName);
    },
  };
  return doc;
}

test('exports frozen JTL resource catalog and CM codes', () => {
  assert.deepEqual(
    [...SPACE_MINING_RESOURCE_TYPES],
    ['obsidian', 'silicate', 'carbonaceous', 'metallic', 'diamond', 'acid'],
  );
  assert.equal(Object.isFrozen(SPACE_MINING_RESOURCE_TYPES), true);
  assert.equal(Object.isFrozen(SPACE_MINING_RESOURCES), true);
  assert.equal(Object.isFrozen(SPACE_MINING_LIMITS), true);
  assert.equal(SPACE_MINING_CM_CODES.CM_serverAsteroidDebugData, 1014);
  assert.equal(SPACE_MINING_CM_CODES.CM_spaceMiningSaleOpen, 1204);
  assert.equal(SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource, 1206);
});

test('asteroid mining, fracture, ore conservation, and chunk spawning are deterministic', () => {
  let clockMs = 1000;
  const rt = createSpaceMiningSalvageRuntime({
    now: () => clockMs,
    shipPosition: { x: 0, y: 0, z: 0 },
  });

  const reg = rt.registerAsteroid({
    id: 'ast_metal_1',
    name: 'Iron Rock',
    resourceType: 'metallic',
    hp: 100,
    maxHp: 100,
    radius: 25,
    totalOre: 20,
    position: { x: 0, y: 0, z: 120 },
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.asteroid.blipClass, 'asteroid');

  const hit1 = rt.mineAsteroid('ast_metal_1', 40);
  assert.equal(hit1.ok, true);
  assert.equal(hit1.fractured, false);
  assert.equal(hit1.remainingHp, 60);
  assert.equal(hit1.spawnedChunks.length, 1);
  assert.equal(hit1.spawnedChunks[0].units, 8);

  const hit2 = rt.mineAsteroid('ast_metal_1', 80);
  assert.equal(hit2.ok, true);
  assert.equal(hit2.fractured, true);
  assert.equal(hit2.remainingHp, 0);
  assert.equal(hit2.damageApplied, 60);
  assert.equal(hit2.remainingOre, 0);
  assert.equal(hit2.spawnedChunks.length, 1);
  assert.equal(hit2.spawnedChunks[0].units, 12);

  // Already fractured rejected
  const hit3 = rt.mineAsteroid('ast_metal_1', 10);
  assert.equal(hit3.ok, false);
  assert.equal(hit3.code, 'already_fractured');

  const snap = rt.getSnapshot();
  assert.equal(snap.stats.asteroidsFractured, 1);
  assert.equal(snap.chunks.reduce((sum, c) => sum + c.units, 0), 20);
});

test('tractor beam enforces range, duration, TTL expiry, and cargo capacity', () => {
  let clockMs = 5000;
  const rt = createSpaceMiningSalvageRuntime({
    now: () => clockMs,
    shipPosition: { x: 0, y: 0, z: 0 },
    tractorRange: 100,
    tractorDurationMs: 2000,
    chunkTtlMs: 10000,
    cargoCapacity: 25,
  });

  const c1 = rt.spawnChunk('diamond', 15, { position: { x: 0, y: 0, z: 150 } });
  assert.equal(c1.ok, true);

  // Out of range
  const far = rt.tractorChunk(c1.chunk.id, { x: 0, y: 0, z: 0 });
  assert.equal(far.ok, false);
  assert.equal(far.code, 'out_of_range');

  // Move into range and begin tractoring
  const started = rt.tractorChunk(c1.chunk.id, { x: 0, y: 0, z: 90 });
  assert.equal(started.ok, true);
  assert.equal(started.status, 'tractoring');
  assert.equal(started.completeAtMs, 7000);

  // Duplicate tractor rejected
  assert.equal(rt.tractorChunk(c1.chunk.id).code, 'already_tractoring');

  // Advance halfway: still tractoring
  clockMs = 6000;
  let tick = rt.tick(clockMs);
  assert.equal(tick.ok, true);
  assert.equal(tick.snapshot.cargo.used, 0);
  assert.equal(tick.snapshot.tractor.activeChunkId, c1.chunk.id);
  assert.equal(tick.snapshot.tractor.activeProgress, 0.5);

  // Complete tractor
  clockMs = 7000;
  tick = rt.tick(clockMs);
  assert.equal(tick.changed, true);
  assert.equal(tick.snapshot.cargo.used, 15);
  assert.equal(tick.snapshot.stats.chunksCollected, 1);
  assert.equal(tick.snapshot.tractor.activeChunkId, null);

  // Second chunk exceeding remaining cargo capacity (10 left) is rejected
  const cTooBig = rt.spawnChunk('acid', 12, { position: { x: 0, y: 0, z: 95 } });
  assert.equal(cTooBig.ok, true);
  const fullErr = rt.tractorChunk(cTooBig.chunk.id);
  assert.equal(fullErr.ok, false);
  assert.equal(fullErr.code, 'cargo_full');

  // Chunk TTL expiration
  clockMs = 17500;
  tick = rt.tick(clockMs);
  assert.equal(tick.snapshot.stats.chunksExpired, 1);
  assert.equal(rt.tractorChunk(cTooBig.chunk.id).code, 'chunk_expired');
});

test('station sell quotes and credit ledger calculate SpaceMiningSale accurately', () => {
  let clockMs = 2000;
  const rt = createSpaceMiningSalvageRuntime({
    now: () => clockMs,
    tractorDurationMs: 0,
    startingCredits: 100,
  });

  const c = rt.spawnChunk('metallic', 10);
  assert.equal(rt.tractorChunk(c.chunk.id).status, 'collected');

  // Corellia Mining Exchange: base 28 * 1.1 * 1.25 = 38.5 -> 39 cr/unit
  const snapBefore = rt.getSnapshot();
  const corellia = snapBefore.stations.find((s) => s.id === 'station_corellia');
  assert.equal(corellia.quotes.metallic, 39);

  assert.equal(rt.sellCargo('unknown_station', 'metallic', 5).code, 'unknown_station');
  assert.equal(rt.sellCargo('station_corellia', 'metallic', 11).code, 'insufficient_cargo');
  assert.equal(rt.sellCargo('station_corellia', 'metallic', 0).code, 'invalid_units');
  assert.equal(rt.sellCargo('station_corellia', 'metallic', 2.5).code, 'invalid_units');

  const sale = rt.sellCargo('station_corellia', 'metallic', 4);
  assert.equal(sale.ok, true);
  assert.equal(sale.sale.type, 'SpaceMiningSale');
  assert.equal(sale.sale.unitPrice, 39);
  assert.equal(sale.sale.totalCredits, 156);
  assert.equal(sale.credits, 256);
  assert.equal(sale.cargoUsed, 6);

  const snapAfter = rt.getSnapshot();
  assert.equal(snapAfter.miningSale.totalCreditsEarned, 156);
  assert.equal(snapAfter.miningSale.totalUnitsSold, 4);
  assert.equal(snapAfter.miningSale.sales.length, 1);
});

test('wire integration parses space-messages, SHIP cargo baselines, and mining CM codes', () => {
  const clockMs = 3000;
  const rt = createSpaceMiningSalvageRuntime({ now: () => clockMs });

  // SHIP pkg 1 + pkg 4 baselines set capacity and cargo contents
  const shipPkt1 = buildShipPkg1Baseline('42001', {
    cargoMax: 250,
    cargoCur: 12,
    cargoEntries: [['9001', 12]],
  });
  const shipPkt4 = buildShipPkg4Baseline('42001', {
    infoEntries: [['9001', 'Corellian Diamond', 'diamond_raw']],
  });
  assert.equal(rt.applyPacket(shipPkt1).ok, true);
  assert.equal(rt.applyPacket(shipPkt4).ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.ship.shipId, '42001');
  assert.equal(snap.cargo.capacity, 250);
  assert.equal(snap.cargo.used, 12);
  assert.equal(snap.cargo.items[0].resourceType, 'diamond');

  // CM_serverAsteroidDebugData (1014)
  const astPkt = makeObjControllerPacket(
    1014,
    encodeServerAsteroidDebugData({
      spheres: [
        { center: { x: 10, y: 20, z: 30 }, radius: 18 },
        { center: { x: -40, y: 0, z: 60 }, radius: 22 },
      ],
    }),
  );
  const astRes = rt.applyPacket(astPkt);
  assert.equal(astRes.ok, true);
  assert.equal(astRes.added, 2);

  // CM_spaceMiningSaleOpen (1204)
  const openPkt = makeObjControllerPacket(
    1204,
    encodeSpaceMiningSaleOpen({ id: '7777', text: 'Tansarii Point Station' }),
  );
  assert.equal(rt.applyPacket(openPkt).ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.miningSale.open, true);
  assert.equal(snap.miningSale.stationId, '7777');
  assert.equal(snap.miningSale.stationName, 'Tansarii Point Station');

  // CM_spaceMiningSaleSellResource (1206)
  const sellPkt = makeObjControllerPacket(
    1206,
    encodeSpaceMiningSellResource({
      shipId: '42001',
      spaceStationId: '7777',
      resourceId: '9001',
      amount: 5,
    }),
  );
  const sellRes = rt.applyPacket(sellPkt);
  assert.equal(sellRes.ok, true);
  assert.equal(rt.getSnapshot().miningSale.totalUnitsSold, 5);

  // ShipUpdateTransformMessage updates ship position
  const movePkt = encodeShipUpdateTransformMessage({
    shipId: 42,
    transform: { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: { x: 100, y: 0, z: 200 } },
    velocity: { x: 0, y: 0, z: 0 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 100,
  });
  assert.equal(rt.applyPacket(movePkt).ok, true);
  assert.ok(Math.abs(rt.getSnapshot().ship.position.x - 100) < 1);

  // DestroyShipMessage marks ship destroyed
  assert.equal(rt.applyPacket(buildDestroyShipPacket('42001', 1.0)).ok, true);
  assert.equal(rt.getSnapshot().ship.destroyed, true);

  // Malformed / truncated packet rejected cleanly without throwing
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket(shipPkt1.subarray(0, 14)).ok, false);
  assert.equal(rt.applyPacket('not-bytes').ok, false);
});

test('prototype-key guards, non-finite guards, bounded caps, and deep-frozen snapshots', () => {
  const rt = createSpaceMiningSalvageRuntime({
    now: () => 0,
    maxAsteroids: 2,
    maxChunks: 2,
    tractorDurationMs: 0,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.registerAsteroid({ id: badKey, resourceType: 'obsidian' }).ok, false);
    assert.equal(rt.registerAsteroid({ id: 'ok_ast', resourceType: badKey }).ok, false);
    assert.equal(rt.spawnChunk(badKey, 5).ok, false);
    assert.equal(rt.tractorChunk(badKey).ok, false);
    assert.equal(rt.sellCargo(badKey, 'obsidian', 1).ok, false);
    assert.equal(rt.sellCargo('station_tatooine', badKey, 1).ok, false);
    assert.equal(rt.applyMessage({ type: badKey }).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity, -5, 0]) {
    assert.equal(rt.registerAsteroid({ id: 'a1', resourceType: 'obsidian', maxHp: badNum }).ok, false);
    assert.equal(rt.spawnChunk('obsidian', badNum).ok, false);
  }

  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);

  // Bounded caps
  assert.equal(rt.registerAsteroid({ id: 'a1', resourceType: 'obsidian' }).ok, true);
  assert.equal(rt.registerAsteroid({ id: 'a2', resourceType: 'silicate' }).ok, true);
  assert.equal(rt.registerAsteroid({ id: 'a3', resourceType: 'acid' }).code, 'asteroid_cap_reached');

  assert.equal(rt.mineAsteroid('a1', NaN).code, 'invalid_damage');
  assert.equal(rt.mineAsteroid('a1', -10).code, 'invalid_damage');

  assert.equal(rt.spawnChunk('obsidian', 5).ok, true);
  assert.equal(rt.spawnChunk('obsidian', 5).ok, true);
  assert.equal(rt.spawnChunk('obsidian', 5).code, 'chunk_cap_reached');

  // Deep-frozen immutable snapshot
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.ship), true);
  assert.equal(Object.isFrozen(snap.ship.position), true);
  assert.equal(Object.isFrozen(snap.cargo), true);
  assert.equal(Object.isFrozen(snap.asteroids), true);
  assert.equal(Object.isFrozen(snap.asteroids[0]), true);
  assert.equal(Object.isFrozen(snap.chunks), true);
  assert.equal(Object.isFrozen(snap.stations), true);
  assert.equal(Object.isFrozen(snap.stations[0].quotes), true);
  assert.equal(Object.isFrozen(snap.miningSale), true);
  assert.equal(Object.isFrozen(snap.miningSale.sales), true);

  // Reset clears state
  rt.reset();
  const resetSnap = rt.getSnapshot();
  assert.equal(resetSnap.asteroids.length, 0);
  assert.equal(resetSnap.chunks.length, 0);
  assert.equal(resetSnap.cargo.used, 0);
  assert.equal(resetSnap.miningSale.credits, 0);
});

test('mountSpaceMiningSalvagePanel renders tabbed pure DOM UI, prevents XSS, and destroys idempotently', () => {
  const clockMs = 1000;
  const rt = createSpaceMiningSalvageRuntime({
    now: () => clockMs,
    tractorDurationMs: 0,
    cargoCapacity: 100,
  });

  const xssName = '<img src=x onerror=alert(1)>';
  rt.registerAsteroid({
    id: 'ast_xss',
    name: xssName,
    resourceType: 'diamond',
    hp: 50,
    maxHp: 50,
    totalOre: 10,
    position: { x: 0, y: 0, z: 40 },
  });

  const doc = createMockDocument();
  const container = doc.createElement('div');
  const panel = mountSpaceMiningSalvagePanel(container, rt, { mineDamage: 50 });

  assert.equal(panel.el.dataset.parityFeature, 'space-mining-salvage');
  assert.equal(container.children.length, 1);

  // XSS name is stored safely as literal textContent, never parsed as element
  const row = panel.el.queryOne((n) => n.getAttribute('data-asteroid-row') === 'ast_xss');
  assert.ok(row);
  assert.equal(row.children[0].textContent, xssName);
  assert.equal(row.queryOne((n) => n.tagName === 'IMG'), null);

  // Click Mine -> fractures asteroid & spawns chunk
  const mineBtn = panel.el.queryOne((n) => n.getAttribute('data-action') === 'mine');
  assert.ok(mineBtn);
  mineBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().asteroids[0].fractured, true);
  assert.equal(rt.getSnapshot().chunks.length, 1);

  // Switch to Tractor & Chunks tab -> click Tractor
  const chunksTab = panel.el.queryOne((n) => n.getAttribute('data-tab') === 'chunks');
  chunksTab.dispatchEvent('click');
  const tractorBtn = panel.el.queryOne((n) => n.getAttribute('data-action') === 'tractor');
  assert.ok(tractorBtn);
  tractorBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().cargo.used, 10);

  const gauge = panel.el.queryOne((n) => n.getAttribute('data-mining-gauge') === 'cargo');
  assert.equal(gauge.getAttribute('data-cargo-pct'), '10%');

  // Switch to Cargo & Sale tab -> switch station -> click Sell
  const cargoTab = panel.el.queryOne((n) => n.getAttribute('data-tab') === 'cargo');
  cargoTab.dispatchEvent('click');
  const stationSelect = panel.el.queryOne((n) => n.getAttribute('data-control') === 'station-select');
  stationSelect.value = 'station_naboo';
  stationSelect.dispatchEvent('change');
  const sellBtn = panel.el.queryOne((n) => n.getAttribute('data-action') === 'sell');
  assert.ok(sellBtn);
  sellBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().cargo.used, 0);
  assert.ok(rt.getSnapshot().miningSale.credits > 0);

  // Idempotent destroy cleans up DOM & listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(chunksTab.listenerCount('click'), 0);
  assert.equal(cargoTab.listenerCount('click'), 0);

  // Updates after destroy do not throw or reattach
  rt.spawnChunk('acid', 5);
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static checks: zero unsafe sinks, zero Node built-ins, zero Buffer, zero host paths', () => {
  const runtimePath = join(REPO_ROOT, 'lib/parity/live-space-mining-salvage.js');
  const panelPath = join(REPO_ROOT, 'public/parity-space-mining-salvage.js');
  const runtimeSrc = readFileSync(runtimePath, 'utf8');
  const panelSrc = readFileSync(panelPath, 'utf8');

  const unsafeSinks = [
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'document.write',
    'eval(',
    'new Function',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(panelSrc.includes(sink), false, `public/parity-space-mining-salvage.js must not use ${sink}`);
    assert.equal(runtimeSrc.includes(sink), false, `lib/parity/live-space-mining-salvage.js must not use ${sink}`);
  }

  assert.deepEqual(scanNodeOnlyUsage(runtimeSrc), [], 'runtime must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(panelSrc), [], 'panel must have zero Node-only usage');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(runtimeSrc), false, 'runtime must not contain host paths');
  assert.equal(hostPathRe.test(panelSrc), false, 'panel must not contain host paths');
});

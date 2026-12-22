import test from 'node:test';
import assert from 'node:assert/strict';

import { opcode } from '../lib/login.js';
import {
  SPACE_MINING_CM_CODES,
  SPACE_MINING_LIMITS,
  createSpaceMiningSalvageRuntime,
} from '../lib/parity/live-space-mining-salvage.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  SHIP_OBJECT_TAGS,
} from '../lib/parity/object-baselines-ship.js';
import { encodeSpaceMiningSellResource } from '../lib/parity/controller-wave2.js';
import { encodeSpaceMiningSaleOpen } from '../lib/parity/controller-wave4.js';
import {
  SHIP_SALVAGE_LIMITS,
  createShipSalvageRecycleRuntime,
} from '../lib/parity/live-ship-salvage-recycle.js';

const encoder = new TextEncoder();

class PureWriter {
  constructor() {
    this.chunks = [];
  }
  byte(v) {
    this.chunks.push(new Uint8Array([v & 0xff]));
    return this;
  }
  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, true);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0, true);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
    this.chunks.push(b);
    return this;
  }
  text(s) {
    const bytes = encoder.encode(s);
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  wide(s) {
    const b = new Uint8Array(s.length * 2);
    const dv = new DataView(b.buffer);
    for (let i = 0; i < s.length; i += 1) {
      dv.setUint16(i * 2, s.charCodeAt(i), true);
    }
    this.u32(s.length);
    this.chunks.push(b);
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
  raw(bytes) {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }
  build() {
    let total = 0;
    for (const c of this.chunks) total += c.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
}

function makeObjControllerPacket(code, payloadBytes, targetId = '1001') {
  return new PureWriter()
    .u16(5)
    .u32(opcode('ObjControllerMessage'))
    .u32(0)
    .i32(code)
    .id(targetId)
    .f32(0)
    .raw(payloadBytes)
    .build();
}

function wrapShipEnvelope(msgName, targetId, packageId, payload) {
  return new PureWriter()
    .u16(5)
    .u32(opcode(msgName))
    .id(targetId)
    .raw(encoder.encode(SHIP_OBJECT_TAGS.SHIP))
    .byte(packageId)
    .u32(payload.byteLength)
    .raw(payload)
    .build();
}

function buildShipPkg1Baseline(targetId, { cargoMax = 500, cargoCur = 0, cargoEntries = [] } = {}) {
  const w = new PureWriter().i32(0).i32(0);
  for (let i = 0; i < 15; i += 1) w.emptyMap();
  w.f32(100000);
  for (let i = 0; i < 19; i += 1) w.f32(10);
  w.id('0');
  w.i32(cargoMax);
  w.i32(cargoCur);
  w.packedIdIntMap(cargoEntries);
  const payload = new PureWriter().u16(41).raw(w.build()).build();
  return wrapShipEnvelope('BaselinesMessage', targetId, BASELINE_PACKAGE_IDS.CLIENT_SERVER, payload);
}

function buildShipPkg4Baseline(targetId, { infoEntries = [] } = {}) {
  const w = new PureWriter();
  w.f32(1000).f32(1.0).f32(500).f32(400).emptyMap();
  w.u32(infoEntries.length).u32(infoEntries.length);
  for (const [id, name, parent] of infoEntries) {
    w.byte(MAP_DELTA_CMDS.ADD).id(id).wide(name).text(parent);
  }
  const payload = new PureWriter().u16(6).raw(w.build()).build();
  return wrapShipEnvelope('BaselinesMessage', targetId, BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP, payload);
}

test('space mining sale rejects unsafe amounts, overflow, and missing cargo; deducts wire cargo cleanly', () => {
  const rt = createSpaceMiningSalvageRuntime({
    now: () => 1000,
    tractorDurationMs: 0,
    cargoCapacity: 500,
  });

  // Invalid / extreme amounts blocked
  for (const badAmount of [0, -5, 1.5, NaN, Infinity, 1e308, SPACE_MINING_LIMITS.maxCargoCapacityCap + 1]) {
    const res = rt.applyMessage({
      type: 'CM_spaceMiningSaleSellResource',
      spaceStationId: 'station_tatooine',
      resourceType: 'diamond',
      amount: badAmount,
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'invalid_units');
  }

  // Sale without cargo rejected
  const emptyRes = rt.applyMessage({
    type: 'SpaceMiningSale',
    stationId: 'station_tatooine',
    resourceType: 'diamond',
    units: 5,
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'insufficient_cargo');
  assert.equal(rt.getSnapshot().miningSale.credits, 0);
  assert.equal(rt.getSnapshot().miningSale.totalUnitsSold, 0);

  // Load wire cargo (12 diamond under id 9001) and sell 5 via wire packet
  assert.equal(rt.applyPacket(buildShipPkg1Baseline('42001', {
    cargoMax: 250,
    cargoCur: 12,
    cargoEntries: [['9001', 12]],
  })).ok, true);
  assert.equal(rt.applyPacket(buildShipPkg4Baseline('42001', {
    infoEntries: [['9001', 'Corellian Diamond', 'diamond_raw']],
  })).ok, true);
  assert.equal(rt.applyPacket(makeObjControllerPacket(
    SPACE_MINING_CM_CODES.CM_spaceMiningSaleOpen,
    encodeSpaceMiningSaleOpen({ id: '7777', text: 'Tansarii Point' }),
  )).ok, true);

  const sellOk = rt.applyPacket(makeObjControllerPacket(
    SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource,
    encodeSpaceMiningSellResource({
      shipId: '42001',
      spaceStationId: '7777',
      resourceId: '9001',
      amount: 5,
    }),
  ));
  assert.equal(sellOk.ok, true);
  assert.equal(sellOk.sale.resourceType, 'diamond');
  assert.equal(rt.getSnapshot().cargo.used, 7);

  // Replaying pkg4 metadata must NOT resurrect the 5 sold units
  assert.equal(rt.applyPacket(buildShipPkg4Baseline('42001', {
    infoEntries: [['9001', 'Corellian Diamond', 'diamond_raw']],
  })).ok, true);
  assert.equal(rt.getSnapshot().cargo.used, 7);

  // Overselling remaining cargo fails cleanly
  const overRes = rt.applyMessage({
    type: 'CM_spaceMiningSaleSellResource',
    spaceStationId: '7777',
    resourceId: '9001',
    amount: 8,
  });
  assert.equal(overRes.ok, false);
  assert.equal(overRes.code, 'insufficient_cargo');
  assert.equal(rt.getSnapshot().cargo.used, 7);

  // Credit overflow blocked without deducting cargo
  const nearMaxRt = createSpaceMiningSalvageRuntime({
    now: () => 1000,
    tractorDurationMs: 0,
    startingCredits: Number.MAX_SAFE_INTEGER - 10,
  });
  const chunk = nearMaxRt.spawnChunk('diamond', 2);
  assert.equal(nearMaxRt.tractorChunk(chunk.chunk.id).ok, true);
  const overflowRes = nearMaxRt.applyMessage({
    type: 'SpaceMiningSale',
    stationId: 'station_tatooine',
    resourceType: 'diamond',
    units: 1,
  });
  assert.equal(overflowRes.ok, false);
  assert.equal(overflowRes.code, 'credit_overflow');
  assert.equal(nearMaxRt.getSnapshot().cargo.used, 2);

  // totalCredits overflow via extreme multiplier blocked without deducting cargo
  const multRt = createSpaceMiningSalvageRuntime({
    now: () => 1000,
    tractorDurationMs: 0,
    stations: [{ id: 'st_huge', name: 'Huge', priceMultiplier: 1e15 }],
  });
  const c2 = multRt.spawnChunk('diamond', 2);
  assert.equal(multRt.tractorChunk(c2.chunk.id).ok, true);
  const multOverflow = multRt.applyMessage({
    type: 'SpaceMiningSale',
    stationId: 'st_huge',
    resourceType: 'diamond',
    units: 1,
  });
  assert.equal(multOverflow.ok, false);
  assert.equal(multOverflow.code, 'credit_overflow');
  assert.equal(multRt.getSnapshot().cargo.used, 2);
});

test('SHIP cargo baseline and delta enforce safe integers and maxCargoCapacityCap', () => {
  const rt = createSpaceMiningSalvageRuntime({ now: () => 1000 });
  const cap = SPACE_MINING_LIMITS.maxCargoCapacityCap;

  // Baseline rejects unsafe/non-finite entries and clamps safe entries to cap
  assert.equal(rt.applyMessage({
    type: 'BaselinesMessage',
    objectType: 'SHIP',
    packageId: BASELINE_PACKAGE_IDS.CLIENT_SERVER,
    fields: {
      cargoHoldContents: {
        entries: [
          { key: 'bad1', value: 1e308 },
          { key: 'bad2', value: Infinity },
          { key: 'bad3', value: NaN },
          { key: 'bad4', value: -10 },
          { key: 'ok1', value: 600_000 },
          { key: 'ok2', value: 600_000 },
        ],
      },
    },
  }).ok, true);
  assert.equal(rt.getSnapshot().cargo.used, cap);
  assert.equal(Number.isSafeInteger(rt.getSnapshot().cargo.used), true);

  // Delta clamps oversized single entry and drops non-safe entries
  assert.equal(rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'SHIP',
    packageId: BASELINE_PACKAGE_IDS.CLIENT_SERVER,
    updates: [
      {
        name: 'cargoHoldContents',
        value: {
          entries: [
            { key: 'bad', value: 1e308 },
            { key: 'big', value: cap + 500_000 },
          ],
        },
      },
    ],
  }).ok, true);
  assert.equal(rt.getSnapshot().cargo.used, cap);
});

test('tractorChunk rejects concurrent tractors with tractor_busy without moving ship', () => {
  let clockMs = 1000;
  const rt = createSpaceMiningSalvageRuntime({
    now: () => clockMs,
    shipPosition: { x: 0, y: 0, z: 0 },
    tractorRange: 100,
    tractorDurationMs: 2000,
    cargoCapacity: 20,
  });

  const c1 = rt.spawnChunk('metallic', 12, { position: { x: 0, y: 0, z: 10 } });
  const c2 = rt.spawnChunk('metallic', 12, { position: { x: 0, y: 0, z: 20 } });
  assert.equal(rt.tractorChunk(c1.chunk.id).ok, true);
  assert.equal(rt.tractorChunk(c1.chunk.id).code, 'already_tractoring');

  const busy = rt.tractorChunk(c2.chunk.id, { x: 5, y: 0, z: 15 });
  assert.equal(busy.ok, false);
  assert.equal(busy.code, 'tractor_busy');
  assert.equal(rt.getSnapshot().tractor.activeChunkId, c1.chunk.id);
  assert.equal(rt.getSnapshot().ship.position.x, 0);
  assert.equal(rt.getSnapshot().chunks.find((c) => c.id === c2.chunk.id).status, 'floating');

  clockMs = 3000;
  assert.equal(rt.tick(clockMs).changed, true);
  assert.equal(rt.getSnapshot().cargo.used, 12);

  // Now tractor is free, so c2 hits cargo_full (12 + 12 > 20)
  const full = rt.tractorChunk(c2.chunk.id);
  assert.equal(full.ok, false);
  assert.equal(full.code, 'cargo_full');
});

test('applyPacket increments packetsApplied only when ObjController handler succeeds', () => {
  const rt = createSpaceMiningSalvageRuntime({ now: () => 1000 });

  const badSellAmount = makeObjControllerPacket(
    SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource,
    encodeSpaceMiningSellResource({
      shipId: '42001',
      spaceStationId: '7777',
      resourceId: '9001',
      amount: 0,
    }),
  );
  assert.equal(rt.applyPacket(badSellAmount).ok, false);
  assert.equal(rt.getSnapshot().stats.packetsApplied, 0);
  assert.equal(rt.getSnapshot().stats.packetsRejected, 1);

  const noCargoSell = makeObjControllerPacket(
    SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource,
    encodeSpaceMiningSellResource({
      shipId: '42001',
      spaceStationId: '7777',
      resourceId: '9001',
      amount: 5,
    }),
  );
  assert.equal(rt.applyPacket(noCargoSell).ok, false);
  assert.equal(rt.getSnapshot().stats.packetsApplied, 0);
  assert.equal(rt.getSnapshot().stats.packetsRejected, 2);

  const openPkt = makeObjControllerPacket(
    SPACE_MINING_CM_CODES.CM_spaceMiningSaleOpen,
    encodeSpaceMiningSaleOpen({ id: '7777', text: 'Tansarii Point' }),
  );
  assert.equal(rt.applyPacket(openPkt).ok, true);
  assert.equal(rt.getSnapshot().stats.packetsApplied, 1);
  assert.equal(rt.getSnapshot().stats.packetsRejected, 2);
});

test('space mining runtime enforces maxSubscribers cap', () => {
  const rt = createSpaceMiningSalvageRuntime({ now: () => 0, maxSubscribers: 2 });
  let calls = 0;
  const unsub1 = rt.subscribe(() => { calls += 1; });
  const unsub2 = rt.subscribe(() => { calls += 10; });
  const unsub3 = rt.subscribe(() => { calls += 100; });
  assert.equal(rt.getSnapshot().stats.lastError, 'subscriber_cap_reached');

  rt.spawnChunk('obsidian', 1);
  assert.equal(calls, 11);

  unsub1();
  const unsub4 = rt.subscribe(() => { calls += 1000; });
  rt.spawnChunk('obsidian', 1);
  assert.equal(calls, 1021);
  unsub2();
  unsub3();
  unsub4();
});

test('ship salvage insurance caps coverageValue, enforces min cooldown, preserves renewal cooldown, and caps subscribers', () => {
  const rt = createShipSalvageRecycleRuntime({
    nowMs: 1000,
    initialCredits: 10_000,
    claimCooldownMs: 60_000,
    coverageMultiplier: 4,
    maxSubscribers: 2,
  });

  // coverageValue > floor(fee * coverageMultiplier) rejected
  const badCov = rt.insureShip('ship_1', 100, { coverageValue: 401 });
  assert.equal(badCov.ok, false);
  assert.equal(badCov.error, 'invalid_coverage_value');
  assert.equal(rt.getSnapshot().credits, 10_000);

  // cooldownMs < defaultClaimCooldownMs rejected
  const badCd = rt.insureShip('ship_1', 100, { cooldownMs: 59_999 });
  assert.equal(badCd.ok, false);
  assert.equal(badCd.error, 'invalid_cooldown');
  assert.equal(rt.getSnapshot().credits, 10_000);

  // Valid custom coverage (<= max) and longer cooldown accepted
  const okPolicy = rt.insureShip('ship_1', 100, { coverageValue: 350, cooldownMs: 120_000 });
  assert.equal(okPolicy.ok, true);
  assert.equal(okPolicy.policy.coverageValue, 350);
  assert.equal(okPolicy.policy.cooldownMs, 120_000);

  // Active renewal cannot reduce cooldownMs
  const renewed = rt.insureShip('ship_1', 100, { nowMs: 2000, cooldownMs: 60_000 });
  assert.equal(renewed.ok, true);
  assert.equal(renewed.policy.cooldownMs, 120_000);

  const claim = rt.claimLoss('ship_1', 2000);
  assert.equal(claim.ok, true);
  assert.equal(claim.payout, 400);
  assert.equal(claim.cooldownMs, 120_000);
  assert.equal(claim.nextClaimAtMs, 122_000);

  // Subscriber cap
  assert.ok(SHIP_SALVAGE_LIMITS.defaultMaxSubscribers >= 1);
  let seen = 0;
  const u1 = rt.subscribe(() => { seen += 1; });
  const u2 = rt.subscribe(() => { seen += 10; });
  const u3 = rt.subscribe(() => { seen += 100; });
  assert.equal(rt.getSnapshot().lastError, 'subscriber_cap_reached');
  rt.queuePart({ id: 'p1', kind: 'reactor', tier: 1, mass: 100 });
  assert.equal(seen, 11);
  u1();
  const u4 = rt.subscribe(() => { seen += 1000; });
  rt.removePart('p1');
  assert.equal(seen, 1021);
  u2();
  u3();
  u4();
});

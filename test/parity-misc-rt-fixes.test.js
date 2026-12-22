import test from 'node:test';
import assert from 'node:assert/strict';
import { LoginError } from '../lib/login.js';
import { createWaypointsPathingRuntime } from '../lib/parity/live-waypoints-pathing.js';
import { createGuildCityElectionsRuntime } from '../lib/parity/live-guild-city-elections.js';
import { createGuildRaffleLedgerRuntime } from '../lib/parity/live-guild-raffle-ledger.js';
import { createFishingMinigameRuntime } from '../lib/parity/live-fishing-minigame.js';
import {
  ArchiveWriter,
  encodeArchiveString,
  encodeAutoDeltaByteStream,
  decodeAutoDeltaByteStream,
} from '../lib/parity/swg-archive-codecs.js';
import {
  diffWorldSnapshots,
  evaluateWaterSurfaceAt,
} from '../lib/parity/terrain-flora-water.js';

test('RT-22-09: cloneStringId clamps negative and overflowing indices without >>> 0 wrap', () => {
  const rt = createWaypointsPathingRuntime();

  assert.equal(rt.upsertWaypoint({
    id: '101',
    name: 'Neg Index',
    planet: 'tatooine',
    x: 1,
    y: 2,
    z: 3,
    nameStringId: { table: 'ui', index: -1, key: 'neg' },
  }).ok, true);
  assert.equal(rt.upsertWaypoint({
    id: '102',
    name: 'Over Index',
    planet: 'tatooine',
    x: 4,
    y: 5,
    z: 6,
    nameStringId: { table: 'ui', index: 0x100000005, key: 'over' },
  }).ok, true);
  assert.equal(rt.upsertWaypoint({
    id: '103',
    name: 'Valid Index',
    planet: 'tatooine',
    x: 7,
    y: 8,
    z: 9,
    nameStringId: { table: 'ui', index: 42.9, key: 'valid' },
  }).ok, true);

  const byId = new Map(rt.getSnapshot().waypoints.map((w) => [w.id, w]));
  assert.equal(byId.get('101').nameStringId.index, 0);
  assert.equal(byId.get('102').nameStringId.index, 0xffffffff);
  assert.equal(byId.get('103').nameStringId.index, 42);
});

test('RT-22-08: seedInitialState orders termHistory newest-first and sets lastCertifiedTerm to newest', () => {
  const rt = createGuildCityElectionsRuntime({
    maxTermHistory: 2,
    initialTermHistory: [
      { termNumber: 1, mayorId: 'm1', mayorName: 'OldMayor', certifiedAtMs: 1_000 },
      { termNumber: 2, mayorId: 'm2', mayorName: 'MiddleMayor', certifiedAtMs: 2_000 },
      { termNumber: 3, mayorId: 'm3', mayorName: 'NewMayor', certifiedAtMs: 3_000 },
    ],
  });

  const snap = rt.getSnapshot();
  assert.equal(snap.termHistory.length, 2);
  assert.deepEqual(
    snap.termHistory.map((t) => t.termNumber),
    [3, 2],
  );
  assert.equal(snap.lastCertifiedTerm.termNumber, 3);
  assert.equal(snap.lastCertifiedTerm.mayorName, 'NewMayor');
  assert.equal(snap.termNumber, 4);

  // Tie-break on certifiedAtMs descending when termNumber matches
  const tied = createGuildCityElectionsRuntime({
    initialTermHistory: [
      { termNumber: 1, mayorId: 'old', mayorName: 'Earlier', certifiedAtMs: 500 },
      { termNumber: 1, mayorId: 'new', mayorName: 'Later', certifiedAtMs: 1_500 },
    ],
  });
  assert.equal(tied.getSnapshot().lastCertifiedTerm.mayorName, 'Later');
});

test('RT-22-11: raffle drawWinner uses deterministic unbiased rejection sampling', () => {
  function drawWith(seed, ticketCount) {
    let now = 10_000;
    const rt = createGuildRaffleLedgerRuntime({ nowMs: () => now });
    rt.createRaffle({
      id: 'bias_check',
      title: 'Fair Draw',
      ticketPrice: 100,
      ticketCap: ticketCount,
      perPlayerLimit: ticketCount,
    });
    for (let i = 0; i < ticketCount; i += 1) {
      assert.equal(rt.buyTickets('bias_check', `p_${i}`, 1).ok, true);
    }
    return rt.drawWinner('bias_check', seed);
  }

  // Determinism holds for both explicit and implicit seeds
  const a1 = drawWith('fair-seed-1', 7);
  const a2 = drawWith('fair-seed-1', 7);
  assert.equal(a1.ok, true);
  assert.deepEqual(a1.winningTicketNumber, a2.winningTicketNumber);
  assert.equal(a1.drawRoll, a2.drawRoll);
  assert.equal(a1.seedHash, a2.seedHash);

  const u1 = drawWith(undefined, 7);
  const u2 = drawWith(undefined, 7);
  assert.equal(u1.ok, true);
  assert.equal(u1.winningTicketNumber, u2.winningTicketNumber);
  assert.equal(u1.drawRoll, u2.drawRoll);

  // Winning ticket number always stays in valid range [1, ticketCount]
  for (let s = 0; s < 25; s += 1) {
    const res = drawWith(`seed-${s}`, 3);
    assert.equal(res.ok, true);
    assert.ok(res.winningTicketNumber >= 1 && res.winningTicketNumber <= 3);
    const limit = 0x100000000 - (0x100000000 % 3);
    assert.ok(res.drawRoll < limit);
  }
});

test('RT-19-12: AutoDeltaByteStream rejects duplicate dirty member indices on encode and decode', () => {
  const codecs = [
    { write: (w, v) => w.u8(v), read: (r) => r.u8() },
    { write: (w, v) => w.u8(v), read: (r) => r.u8() },
  ];

  assert.throws(
    () => encodeAutoDeltaByteStream(codecs, [{ index: 0, value: 1 }, { index: 0, value: 2 }]),
    (err) => err instanceof LoginError && err.code === 'invalid',
  );

  const dupPayload = new ArchiveWriter()
    .u16(2)
    .u16(0).u8(1)
    .u16(0).u8(2)
    .toUint8Array();
  assert.throws(
    () => decodeAutoDeltaByteStream(dupPayload, codecs),
    (err) => err instanceof LoginError && err.code === 'protocol',
  );

  const valid = encodeAutoDeltaByteStream(codecs, [{ index: 0, value: 1 }, { index: 1, value: 2 }]);
  assert.deepEqual(decodeAutoDeltaByteStream(valid, codecs), [
    { index: 0, value: 1 },
    { index: 1, value: 2 },
  ]);
});

test('RT-27-08: writeArchiveString / encodeArchiveString rejects lone UTF-16 surrogates', () => {
  assert.throws(
    () => encodeArchiveString('\ud800'),
    (err) => err instanceof LoginError && err.code === 'invalid',
  );
  assert.throws(
    () => encodeArchiveString('ok\udc00bad'),
    (err) => err instanceof LoginError && err.code === 'invalid',
  );
  // Valid surrogate pair still encodes cleanly
  assert.ok(encodeArchiveString('SWG \u{1F680}').byteLength > 0);
});

test('RT-19-13 & RT-19-21: diffWorldSnapshots normalizes root parent/cell types and ignores non-matching invalid local water height', () => {
  const diff = diffWorldSnapshots(
    [{ id: 1, parent: 0, cell: 0, position: [0, 0, 0] }],
    [{ id: 1, parent: 0n, cell: null, position: [0, 0, 0] }],
  );
  assert.equal(diff.hasChanges, false);
  assert.equal(diff.moved.length, 0);
  assert.equal(diff.unchangedCount, 1);

  const water = evaluateWaterSurfaceAt(0, 0, 10, {
    useGlobalWater: true,
    globalWaterHeight: 0,
    localWaters: [
      { height: Number.NaN, rect: [500, 500, 600, 600], waterType: 'lake' },
    ],
  });
  assert.equal(water.source, 'global');
  assert.equal(water.waterHeight, 0);

  // Matching local water volume with non-finite height still throws
  assert.throws(
    () => evaluateWaterSurfaceAt(550, 550, 10, {
      localWaters: [{ height: Number.NaN, rect: [500, 500, 600, 600], waterType: 'lake' }],
    }),
    RangeError,
  );
});

test('RT-27-10 note: live-fishing-minigame tick() preserves existing RangeError contract on invalid nowMs', () => {
  const rt = createFishingMinigameRuntime({ seed: 1, nowMs: 0 });
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 'bad', null, undefined]) {
    assert.throws(() => rt.tick(bad), RangeError);
  }
});

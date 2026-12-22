import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGuildRaffleLedgerRuntime,
} from '../lib/parity/live-guild-raffle-ledger.js';
import {
  CITY_ELECTION_LIMITS,
  createGuildCityElectionsRuntime,
} from '../lib/parity/live-guild-city-elections.js';
import {
  createEntertainerMedicRuntime,
} from '../lib/parity/live-entertainer-medic.js';
import {
  ENTERTAINER_BAND_LIMITS,
  createEntertainerBandRuntime,
} from '../lib/parity/live-entertainer-band.js';
import {
  STAGE_LIMITS,
  createEntertainerPropsStageRuntime,
} from '../lib/parity/live-entertainer-props-stage.js';

function makeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => now,
    set: (value) => { now = value; return now; },
    advance: (delta) => { now += delta; return now; },
  };
}

test('raffle ledger: evicts oldest terminal raffle before raffle_cap_reached', () => {
  const clock = makeClock(1_000);
  const rt = createGuildRaffleLedgerRuntime({ nowMs: clock.now, maxRaffles: 2 });

  assert.equal(rt.createRaffle({ id: 'r1', title: 'R1', ticketPrice: 100, ticketCap: 10, durationMs: 5_000 }).ok, true);
  assert.equal(rt.createRaffle({ id: 'r2', title: 'R2', ticketPrice: 100, ticketCap: 10, durationMs: 20_000 }).ok, true);

  // Full of open raffles -> cap reached.
  assert.equal(rt.createRaffle({ id: 'r3', title: 'R3', ticketPrice: 100, ticketCap: 10 }).code, 'raffle_cap_reached');

  // Cancel r2 at t=2000, expire r1 at t=6000 (r2 is oldest terminal by timestamp).
  clock.set(2_000);
  assert.equal(rt.buyTickets('r2', 'alice', 2).ok, true);
  assert.equal(rt.cancelRaffle('r2').ok, true);

  clock.set(6_000);
  assert.equal(rt.tick(6_000).expiredIds.includes('r1'), true);

  // Invalid create should NOT evict a terminal raffle.
  assert.equal(rt.createRaffle({ id: 'bad', title: 'Bad', ticketPrice: -5, ticketCap: 10 }).code, 'invalid_price');
  assert.equal(rt.getSnapshot().raffles.length, 2);

  // Valid create evicts oldest terminal raffle (r2, cancelled at t=2000).
  const created = rt.createRaffle({ id: 'r3', title: 'R3', ticketPrice: 50, ticketCap: 5, durationMs: 10_000 });
  assert.equal(created.ok, true);
  const ids = rt.getSnapshot().raffles.map((r) => r.id);
  assert.deepEqual(ids, ['r1', 'r3']);
  assert.equal(rt.getSnapshot().treasury.conserved, true);
});

test('raffle ledger: evicts paid_out terminal raffle and clamps non-monotonic clock in readNow', () => {
  const clock = makeClock(10_000);
  const rt = createGuildRaffleLedgerRuntime({ nowMs: clock.now, maxRaffles: 2 });

  assert.equal(rt.createRaffle({ id: 'paid1', title: 'Paid1', ticketPrice: 100, ticketCap: 5, durationMs: 10_000 }).ok, true);
  assert.equal(rt.buyTickets('paid1', 'bob', 1).ok, true);
  assert.equal(rt.drawWinner('paid1', 'seed-1').ok, true);
  clock.set(12_000);
  assert.equal(rt.recordPayout('paid1').ok, true);

  // Clock jumps backwards below lastNowMs (12_000 -> 3_000).
  clock.set(3_000);
  const rOpen = rt.createRaffle({ id: 'open1', title: 'Open1', ticketPrice: 100, ticketCap: 5, durationMs: 10_000 });
  assert.equal(rOpen.ok, true);
  assert.equal(rOpen.raffle.createdAtMs, 12_000);

  const buyRes = rt.buyTickets('open1', 'carol', 1);
  assert.equal(buyRes.ok, true);
  assert.equal(buyRes.raffle.tickets[0].purchasedAtMs, 12_000);

  // Creating a 3rd raffle evicts paid1 (oldest terminal) and keeps monotonic timestamp.
  const rNext = rt.createRaffle({ id: 'open2', title: 'Open2', ticketPrice: 50, ticketCap: 5, durationMs: 10_000 });
  assert.equal(rNext.ok, true);
  assert.equal(rNext.raffle.createdAtMs, 12_000);
  assert.deepEqual(rt.getSnapshot().raffles.map((r) => r.id), ['open1', 'open2']);
  assert.equal(rt.getSnapshot().treasury.conserved, true);
});

test('city elections: rejects unregister and eligibility revocation outside open phase', () => {
  const clock = makeClock(0);
  const rt = createGuildCityElectionsRuntime({ clock: clock.now, initialNowMs: 0 });

  assert.equal(rt.registerCitizen('alice', { name: 'Alice' }).ok, true);
  assert.equal(rt.registerCitizen('bob', { name: 'Bob' }).ok, true);
  assert.equal(rt.declareCandidate('alice').ok, true);
  assert.equal(rt.castBallot('bob', 'alice').ok, true);

  // Close the election.
  assert.equal(rt.closeElection().ok, true);
  assert.equal(rt.getSnapshot().phase, 'closed');

  // Cannot unregister or revoke eligibility while closed.
  const unreg = rt.unregisterCitizen('alice');
  assert.equal(unreg.ok, false);
  assert.equal(unreg.code, 'election_not_open');

  const revokeWinner = rt.registerCitizen('alice', { eligible: false });
  assert.equal(revokeWinner.ok, false);
  assert.equal(revokeWinner.code, 'election_not_open');

  const revokeVoter = rt.registerCitizen('bob', { eligible: false });
  assert.equal(revokeVoter.ok, false);
  assert.equal(revokeVoter.code, 'election_not_open');

  // Updating benign metadata on an eligible citizen still works, and certification succeeds cleanly.
  assert.equal(rt.registerCitizen('alice', { title: 'Senator' }).ok, true);
  const cert = rt.certifyWinner();
  assert.equal(cert.ok, true);
  assert.equal(cert.incumbentId, 'alice');
});

test('city elections: isolates throwing subscribers and enforces maxSubscribers', () => {
  assert.ok(CITY_ELECTION_LIMITS.maxSubscribers >= 1);
  const rt = createGuildCityElectionsRuntime({ maxSubscribers: 2 });
  const received = [];

  const badFn = () => { throw new Error('boom'); };
  const goodFn = (snap) => received.push(snap.stats.totalCitizens);

  const unsub1 = rt.subscribe(badFn);
  const unsub2 = rt.subscribe(goodFn);

  // Re-subscribing an existing listener does not trip maxSubscribers.
  rt.subscribe(goodFn);
  assert.throws(() => rt.subscribe(() => {}), RangeError);

  assert.equal(rt.registerCitizen('alice').ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0], 1);

  unsub1();
  const unsub3 = rt.subscribe(() => {});
  assert.equal(rt.registerCitizen('bob').ok, true);
  assert.equal(received.length, 2);
  unsub2();
  unsub3();
});

test('entertainer medic: rejects negative bufferRequiredCredits', () => {
  const rt = createEntertainerMedicRuntime();
  assert.equal(rt.applyMessage({ type: 'BuffBuilderStartMessage', bufferId: 'b1', recipientId: 'r1' }).ok, true);
  assert.equal(rt.applyMessage({
    type: 'BuffBuilderChangeMessage',
    bufferId: 'b1',
    recipientId: 'r1',
    bufferRequiredCredits: 250,
    components: [{ name: 'health', count: 2, expertiseModifier: 0 }],
    accepted: false,
  }).ok, true);

  for (const badCredits of [-1, -500, -0.5, -Infinity, NaN]) {
    const res = rt.applyMessage({
      type: 'BuffBuilderChangeMessage',
      bufferId: 'b1',
      recipientId: 'r1',
      bufferRequiredCredits: badCredits,
      components: [{ name: 'health', count: 2, expertiseModifier: 0 }],
      accepted: false,
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'invalid_credits');
  }

  assert.equal(rt.getSnapshot().buffBuilder.requiredCredits, 250);
});

test('entertainer medic: caps committedVars at 128 with FIFO eviction', () => {
  const rt = createEntertainerMedicRuntime();

  // Commit 130 distinct vars via commitImageDesign().
  for (let i = 0; i < 130; i += 1) {
    assert.equal(rt.startImageDesign('target_1').ok, true);
    assert.equal(rt.setDesignVar(`var_${i}`, 0.5).ok, true);
    assert.equal(rt.commitImageDesign().ok, true);
  }
  const snap1 = rt.getSnapshot();
  assert.equal(snap1.imageDesigner.committedVars.length, 128);
  assert.equal(snap1.imageDesigner.committedVars[0].key, 'var_2');
  assert.equal(snap1.imageDesigner.committedVars[127].key, 'var_129');

  // Commit 2 more and confirm FIFO eviction continues cleanly.
  for (let i = 130; i < 132; i += 1) {
    assert.equal(rt.startImageDesign('target_1').ok, true);
    assert.equal(rt.setDesignVar(`var_${i}`, 0.5).ok, true);
    assert.equal(rt.commitImageDesign().ok, true);
  }

  const snap2 = rt.getSnapshot();
  assert.equal(snap2.imageDesigner.committedVars.length, 128);
  assert.equal(snap2.imageDesigner.committedVars[0].key, 'var_4');
  assert.equal(snap2.imageDesigner.committedVars[126].key, 'var_130');
  assert.equal(snap2.imageDesigner.committedVars[127].key, 'var_131');
});

test('entertainer medic: isolates throwing subscribers on emit/reset and enforces maxSubscribers', () => {
  const rt = createEntertainerMedicRuntime({ maxSubscribers: 2 });
  const seqs = [];

  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe((snap) => seqs.push(snap.seq));
  assert.throws(() => rt.subscribe(() => {}), RangeError);

  assert.equal(rt.startBuffSession('p1').ok, true);
  assert.deepEqual(seqs, [1]);

  rt.reset();
  assert.deepEqual(seqs, [1, 0]);
});

test('entertainer band: caps tipTotalsBySender with FIFO eviction and isolates subscribers', () => {
  assert.ok(ENTERTAINER_BAND_LIMITS.maxTipSenders >= 1);
  assert.ok(ENTERTAINER_BAND_LIMITS.maxSubscribers >= 1);

  const rt = createEntertainerBandRuntime({ maxTipSenders: 3, maxSubscribers: 2 });
  const seqs = [];

  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe((snap) => seqs.push(snap.seq));
  assert.throws(() => rt.subscribe(() => {}), RangeError);

  assert.equal(rt.recordTip('sender_1', 100).ok, true);
  assert.equal(rt.recordTip('sender_2', 200).ok, true);
  assert.equal(rt.recordTip('sender_3', 300).ok, true);
  // Adding a 4th unique sender evicts oldest (sender_1).
  assert.equal(rt.recordTip('sender_4', 50).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.tips.totalTips, 650);
  assert.equal(snap.tips.tipCount, 4);
  assert.deepEqual(
    snap.tips.topTippers.map((t) => t.from),
    ['sender_3', 'sender_2', 'sender_4'],
  );
  assert.equal(seqs.length, 4);

  rt.reset();
  assert.equal(seqs.length, 5);
  assert.equal(seqs[4], 0);
});

test('entertainer props stage: evicts oldest non-pending cue when at maxCues', () => {
  assert.ok(STAGE_LIMITS.maxSubscribers >= 1);
  const clock = makeClock(0);
  const rt = createEntertainerPropsStageRuntime({
    clock: clock.now,
    initialNowMs: 0,
    maxCues: 2,
    maxSubscribers: 2,
  });

  const seqs = [];
  rt.subscribe(() => { throw new Error('boom'); });
  rt.subscribe((snap) => seqs.push(snap.seq));
  assert.throws(() => rt.subscribe(() => {}), RangeError);

  assert.equal(rt.queueCue({ id: 'c1', label: 'Cue 1', atMs: 100 }).ok, true);
  assert.equal(rt.queueCue({ id: 'c2', label: 'Cue 2', atMs: 200 }).ok, true);

  // All pending -> cue_limit_reached.
  assert.equal(rt.queueCue({ id: 'c3', label: 'Cue 3', atMs: 300 }).code, 'cue_limit_reached');

  // Cancel c2 at t=50, start show, execute c1 at t=150 (c2 is oldest non-pending).
  clock.set(50);
  assert.equal(rt.cancelCue('c2').ok, true);
  assert.equal(rt.startShow({ name: 'Test Show' }).ok, true);
  clock.set(200);
  assert.equal(rt.tick(200).executedCues.map((c) => c.id).includes('c1'), true);

  // Invalid cue does not evict existing cues.
  assert.equal(rt.queueCue({ id: 'bad', flourishSlot: 99 }).code, 'invalid_flourish_slot');
  assert.equal(rt.getSnapshot().cues.totalCount, 2);

  // Valid cue evicts c2 (cancelled at t=50, older than c1 executed at t=200).
  assert.equal(rt.queueCue({ id: 'c3', label: 'Cue 3', atMs: 500 }).ok, true);
  const ids = rt.getSnapshot().cues.items.map((c) => c.id);
  assert.deepEqual(ids, ['c1', 'c3']);
  assert.ok(seqs.length > 0);

  const countBeforeReset = seqs.length;
  rt.reset();
  assert.equal(seqs.length, countBeforeReset + 1);
  assert.equal(seqs[seqs.length - 1], 0);
});

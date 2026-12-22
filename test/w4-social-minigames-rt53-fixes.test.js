import test from 'node:test';
import assert from 'node:assert/strict';

import { createSupportKbBrowserRuntime, SUPPORT_KB_LIMITS } from '../lib/parity/live-support-kb-browser.js';
import { createGalacticEventCalendarRuntime } from '../lib/parity/live-galactic-event-calendar.js';
import { createStorytellerEventsRuntime } from '../lib/parity/live-storyteller-events.js';
import { createHolocronTutorialRuntime } from '../lib/parity/live-holocron-tutorial.js';
import { createIncubatorBeastRuntime, INCUBATOR_LIMITS } from '../lib/parity/live-incubator-beast.js';
import { createChroniclesNotifyRuntime } from '../lib/parity/live-chronicles-notify.js';
import { createFishingMinigameRuntime } from '../lib/parity/live-fishing-minigame.js';
import { createMahjongTcgRuntime } from '../lib/parity/live-mahjong-tcg.js';

test('live-support-kb-browser: isolates throwing listeners, caps subscribers, and clears failed pending creates/comments', () => {
  const rt = createSupportKbBrowserRuntime();
  assert.equal(SUPPORT_KB_LIMITS.maxSubscribers, 64);

  const seen = [];
  let unsubSelf = () => {};
  unsubSelf = rt.subscribe(() => {
    seen.push('self');
    unsubSelf();
  });
  rt.subscribe(() => {
    seen.push('thrower');
    throw new Error('boom');
  });
  rt.subscribe(() => {
    seen.push('survivor');
  });

  // Trigger notify via HeartBeat
  assert.equal(rt.applyMessage({ type: 'HeartBeat' }), true);
  assert.deepEqual(seen, ['self', 'thrower', 'survivor']);

  // Fill remaining subscriber slots up to 64
  const extraUnsubs = [];
  for (let i = 0; i < 62; i += 1) {
    extraUnsubs.push(rt.subscribe(() => {}));
  }
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  extraUnsubs[0]();
  const replacement = rt.subscribe(() => {});
  replacement();

  // Pending creates cleared even on non-zero result
  assert.equal(rt.applyMessage({
    type: 'CreateTicketMessage',
    characterName: 'Tester',
    category: 1,
    subCategory: 2,
    details: 'Need help',
    hiddenDetails: '',
    harassingPlayerName: '',
    language: 'en',
    stationId: 100,
    isBug: false,
  }), true);
  assert.equal(rt.getSnapshot().pending.creates.length, 1);
  assert.equal(rt.applyMessage({
    type: 'CreateTicketResponseMessage',
    result: 1,
    ticketId: 0,
  }), true);
  assert.equal(rt.getSnapshot().pending.creates.length, 0);

  // Pending comments cleared even on non-zero result
  assert.equal(rt.applyMessage({
    type: 'AppendCommentMessage',
    ticketId: 42,
    characterName: 'Tester',
    comment: 'Follow-up',
    stationId: 100,
  }), true);
  assert.equal(rt.getSnapshot().pending.comments.length, 1);
  assert.equal(rt.applyMessage({
    type: 'AppendCommentResponseMessage',
    result: -1,
    ticketId: 42,
  }), true);
  assert.equal(rt.getSnapshot().pending.comments.length, 0);
});

test('live-galactic-event-calendar: caps fired reminder keys, prunes inactive events, exposes deleteEvent, and caps timestamps', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;
  const rt = createGalacticEventCalendarRuntime({
    nowMs: 0,
    seedPresets: false,
    maxEvents: 2,
    maxRemindersFired: 2,
  });

  const e1 = rt.createEvent({
    id: 'daily_1',
    title: 'Daily Raid',
    cadence: 'daily',
    startMs: HOUR_MS,
    durationMs: HOUR_MS,
    reminderLeadsMs: [10 * 60 * 1000],
  });
  assert.equal(e1.ok, true);

  // Roll recurring event across multiple days and confirm reminders do not re-fire for same occurrence
  let totalFired = 0;
  for (let day = 0; day < 30; day += 1) {
    const t = day * DAY_MS + HOUR_MS;
    const res = rt.tick(t);
    assert.equal(res.ok, true);
    totalFired += res.firedReminders.length;
    const repeat = rt.tick(t);
    assert.equal(repeat.firedReminders.length, 0);
  }
  assert.equal(totalFired, 30);
  assert.ok(rt.getSnapshot().reminders.length <= 2);

  // Create second event (now at maxEvents = 2)
  const e2 = rt.createEvent({
    id: 'once_2',
    title: 'One-off Meetup',
    cadence: 'none',
    startMs: 40 * DAY_MS,
    durationMs: HOUR_MS,
  });
  assert.equal(e2.ok, true);

  // Both active -> inserting a third fails
  assert.equal(
    rt.createEvent({
      id: 'extra_active',
      title: 'Blocked',
      startMs: 41 * DAY_MS,
      durationMs: HOUR_MS,
    }).code,
    'event_limit_reached',
  );

  // Cancel e2 -> inserting a third prunes oldest cancelled/completed event
  assert.equal(rt.cancelEvent('once_2').ok, true);
  const e3 = rt.createEvent({
    id: 'once_3',
    title: 'Replacement',
    cadence: 'none',
    startMs: 42 * DAY_MS,
    durationMs: HOUR_MS,
  });
  assert.equal(e3.ok, true);
  const idsAfterPrune = rt.getSnapshot().allEvents.map((ev) => ev.id);
  assert.ok(!idsAfterPrune.includes('once_2'));
  assert.ok(idsAfterPrune.includes('once_3'));

  // deleteEvent works cleanly
  assert.equal(rt.deleteEvent('once_3').ok, true);
  assert.equal(rt.deleteEvent('once_3').code, 'event_not_found');

  // Huge timestamps capped to Number.MAX_SAFE_INTEGER
  const huge = rt.tick(Number.MAX_SAFE_INTEGER + 1e12);
  assert.equal(huge.ok, true);
  assert.equal(huge.nowMs, Number.MAX_SAFE_INTEGER);
  assert.equal(rt.getSnapshot().nowMs, Number.MAX_SAFE_INTEGER);
});

test('live-storyteller-events: clamps radii coherently, refunds child costs on close/expiry, evicts ended events, and caps timestamps', () => {
  const rt = createStorytellerEventsRuntime({
    maxEvents: 2,
    minRadius: 500,
    maxRadius: 100,
    defaultRadius: 250,
    tokenBudget: 100,
    refundOnRemove: true,
    costs: { event: 10, prop: 5, actor: 7, effect: 3 },
  });

  const snap0 = rt.getSnapshot();
  assert.equal(snap0.limits.maxRadius, 100);
  assert.equal(snap0.limits.minRadius, 100);
  assert.equal(snap0.limits.defaultRadius, 100);

  // Event 1 with child entities -> closeEvent refunds children (5 + 7 + 3 = 15)
  const ev1 = rt.createEvent({ id: 'ev1', phase: 'active', ttlMs: 10000 });
  assert.equal(ev1.ok, true);
  assert.equal(rt.placeProp('ev1', { label: 'Banner' }).ok, true);
  assert.equal(rt.spawnActor('ev1', { label: 'Guard' }).ok, true);
  assert.equal(rt.triggerEffect('ev1', { label: 'Spark', effectType: 'loc' }).ok, true);
  assert.equal(rt.getSnapshot().budget.spent, 25);

  assert.equal(rt.closeEvent('ev1').ok, true);
  assert.equal(rt.getSnapshot().budget.spent, 10);

  // Event 2 with child entities -> expiry via tick refunds children
  const ev2 = rt.createEvent({ id: 'ev2', phase: 'active', ttlMs: 1000 });
  assert.equal(ev2.ok, true);
  assert.equal(rt.placeProp('ev2', { label: 'Crate', ttlMs: 2000 }).ok, true);
  assert.equal(rt.getSnapshot().budget.spent, 25);

  const tickRes = rt.tick(5000);
  assert.equal(tickRes.ok, true);
  assert.deepEqual(tickRes.expiredEvents, ['ev2']);
  assert.equal(rt.getSnapshot().budget.spent, 20);

  // Evict oldest ended event when maxEvents reached
  const ev3 = rt.createEvent({ id: 'ev3', phase: 'draft' });
  assert.equal(ev3.ok, true);
  const eventIds = rt.getSnapshot().events.map((e) => e.id);
  assert.ok(!eventIds.includes('ev1'));
  assert.ok(eventIds.includes('ev2'));
  assert.ok(eventIds.includes('ev3'));

  // Cap huge timestamps to Number.MAX_SAFE_INTEGER
  const hugeTick = rt.tick(Number.MAX_SAFE_INTEGER + 1e10);
  assert.equal(hugeTick.ok, true);
  assert.equal(hugeTick.nowMs, Number.MAX_SAFE_INTEGER);
  const ev4 = rt.createEvent({ id: 'ev4', phase: 'active', ttlMs: 60000, nowMs: Number.MAX_SAFE_INTEGER + 1e10 });
  assert.equal(ev4.ok, true);
  assert.equal(ev4.event.createdAtMs, Number.MAX_SAFE_INTEGER);
  assert.equal(ev4.event.expiresAtMs, Number.MAX_SAFE_INTEGER);
});

test('live-holocron-tutorial: empty PlayCutSceneMessage advances queued cutscene like skipCutscene', () => {
  const rt = createHolocronTutorialRuntime();
  assert.equal(rt.applyMessage({ type: 'PlayCutSceneMessage', cutSceneName: 'intro' }).applied, true);
  assert.equal(rt.applyMessage({ type: 'PlayCutSceneMessage', cutSceneName: 'chapter_2' }).applied, true);
  assert.equal(rt.getSnapshot().cutscenes.active.cutSceneName, 'intro');
  assert.equal(rt.getSnapshot().cutscenes.playedCount, 1);

  assert.equal(rt.applyMessage({ type: 'PlayCutSceneMessage', cutSceneName: '' }).applied, true);
  const snap = rt.getSnapshot();
  assert.equal(snap.cutscenes.active.cutSceneName, 'chapter_2');
  assert.equal(snap.cutscenes.queue.length, 0);
  assert.equal(snap.cutscenes.playedCount, 2);
});

test('live-incubator-beast: atomic CM_incubatorCommit validation, roster_full before encode, cancelSession/releaseBeast, non-global CONTROL_CHAR_RE', () => {
  const rt = createIncubatorBeastRuntime({ maxRosterSize: 1 });
  assert.equal(rt.loadSession({ sessionNumber: 1, powerGauge: 100, sessionBudget: 5, terminalId: '10' }).ok, true);

  // Exceeding sessionBudget via CM_incubatorCommit fails atomically without mutating state
  const badCommit = rt.applyMessage({
    type: 'CM_incubatorCommit',
    terminalId: '999',
    temperatureGauge: 88,
    nutrientGauge: 77,
    newCreatureColorIndex: 12,
    slot1Id: '501',
    initialPointsSurvival: 0,
    totalPointsSurvival: 10,
  });
  assert.equal(badCommit.ok, false);
  assert.equal(badCommit.code, 'budget_exceeded');
  const snapAfterBad = rt.getSnapshot();
  assert.equal(snapAfterBad.session.terminalId, '10');
  assert.equal(snapAfterBad.slots.dna, null);

  // Hatch a valid beast across 3 stages
  assert.equal(rt.setDnaSlot('dna', { id: '501', name: 'Rancor Pup', quality: 70, purity: 70, mutagen: 20 }).ok, true);
  assert.equal(rt.commitSession().ok, true); // 1 -> 2
  assert.equal(rt.commitSession().ok, true); // 2 -> 3
  const hatched = rt.commitSession();
  assert.equal(hatched.ok, true);
  assert.equal(hatched.hatched, true);

  // Roster full check rejects cleanly without mutating lastCommittedPacketBytes or state
  const beforeFullBytes = rt.getSnapshot().session.lastCommittedPacketBytes;
  assert.equal(rt.loadSession({ sessionNumber: INCUBATOR_LIMITS.maxSession, powerGauge: 100 }).ok, true);
  assert.equal(rt.setDnaSlot('dna', { id: '502', name: 'Bolotaur', quality: 70, purity: 70, mutagen: 20 }).ok, true);
  const fullRes = rt.commitSession();
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.code, 'roster_full');
  assert.equal(rt.getSnapshot().session.lastCommittedPacketBytes, beforeFullBytes);

  // Exposed cancelSession & releaseBeast
  assert.equal(rt.cancelSession().ok, true);
  assert.equal(rt.getSnapshot().session.status, 'cancelled');
  assert.equal(rt.releaseBeast(hatched.beast.id).ok, true);
  assert.equal(rt.getSnapshot().roster.length, 0);

  // Repeated rename checks with control chars are deterministic (no stateful /g lastIndex bug)
  assert.equal(rt.loadSession({ sessionNumber: INCUBATOR_LIMITS.maxSession, powerGauge: 100 }).ok, true);
  assert.equal(rt.setDnaSlot('dna', { id: '503', name: 'Krayt Hatch', quality: 70, purity: 70, mutagen: 20 }).ok, true);
  const b2 = rt.commitSession().beast;
  assert.equal(rt.renameBeast(b2.id, 'Bad\x07Name').code, 'invalid_name');
  assert.equal(rt.renameBeast(b2.id, 'Bad\x07Name').code, 'invalid_name');
});

test('live-chronicles-notify: handles cyclic objects safely and clamps tick monotonically', () => {
  const rt = createChroniclesNotifyRuntime({ initialNowMs: 1000 });
  const cyclic = { type: 'CreditsNotice', text: 'Loop' };
  cyclic.self = cyclic;

  assert.doesNotThrow(() => {
    rt.applyMessage(cyclic);
  });

  const backward = rt.tick(500);
  assert.equal(backward.ok, true);
  assert.equal(backward.nowMs, 1000);
  assert.equal(rt.getSnapshot().nowMs, 1000);

  const forward = rt.tick(2500);
  assert.equal(forward.ok, true);
  assert.equal(forward.nowMs, 2500);
});

test('live-fishing-minigame: monotonic history seq, null-proto sanitizeLabel, and timestamp cap', () => {
  const rt = createFishingMinigameRuntime({ nowMs: 0, maxHistoryEntries: 2 });

  // Object.create(null) passed as label must not throw TypeError
  assert.doesNotThrow(() => {
    const res = rt.equipRod({ id: 'rod_custom', label: Object.create(null) });
    assert.equal(res.rod.label, 'rod_custom');
  });

  // History seq remains strictly monotonic even after eviction
  rt.castLine('naboo');
  rt.stopFishing();
  rt.castLine('naboo');
  rt.stopFishing();
  const hist = rt.getSnapshot().history;
  assert.equal(hist.length, 2);
  assert.ok(hist[0].seq > 2);
  assert.equal(hist[1].seq, hist[0].seq + 1);

  // Timestamps capped at Number.MAX_SAFE_INTEGER
  rt.tick(Number.MAX_SAFE_INTEGER + 1e12);
  assert.equal(rt.getSnapshot().nowMs, Number.MAX_SAFE_INTEGER);
});

test('live-mahjong-tcg: undo preserves hint penalties and openBoosterPack stacks duplicate string seed cards', () => {
  const rt = createMahjongTcgRuntime({
    matchBaseScore: 100,
    comboBonus: 25,
    hintPenalty: 15,
    undoPenalty: 5,
  });

  rt.loadBoard([
    { id: 'a1', face: 'kyber', x: 0, y: 0, z: 0 },
    { id: 'a2', face: 'kyber', x: 1, y: 0, z: 0 },
    { id: 'b1', face: 'holo', x: 0, y: 1, z: 0 },
    { id: 'b2', face: 'holo', x: 1, y: 1, z: 0 },
    { id: 'c1', face: 'beskar', x: 0, y: 2, z: 0 },
    { id: 'c2', face: 'beskar', x: 1, y: 2, z: 0 },
  ]);

  assert.equal(rt.matchPair('a1', 'a2').score, 100);
  assert.equal(rt.matchPair('b1', 'b2').score, 225);
  assert.equal(rt.requestHint().score, 210); // -15 hint penalty
  const undone = rt.undoMove(); // -125 match - 5 undo penalty
  assert.equal(undone.ok, true);
  assert.equal(undone.score, 80); // 100 - 15 (hint) - 5 (undo)

  // openBoosterPack with duplicate string card IDs increments ownedCount for each occurrence
  assert.equal(rt.startTcgDraft([{ id: 'card_a', name: 'Card A', ownedCount: 0 }]).ok, true);
  const pack = rt.openBoosterPack('pack_dup', ['card_a', 'card_a', 'card_a']);
  assert.equal(pack.ok, true);
  const cardA = rt.getSnapshot().tcg.catalog.find((c) => c.id === 'card_a');
  assert.equal(cardA.ownedCount, 3);
});

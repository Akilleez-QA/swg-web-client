import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SECURE_TRADE_MESSAGE_IDS,
  createSecureTradeHandshakeRuntime,
} from '../lib/parity/live-secure-trade-handshake.js';
import {
  createZoneTransitionStartlocRuntime,
} from '../lib/parity/live-zone-transition-startloc.js';

test('secure trade rejects CM_secureTrade when selfId is neither initiator nor recipient', () => {
  const rt = createSecureTradeHandshakeRuntime({ selfId: '100001', nowMs: 1_000 });
  const nonParticipantIds = [
    SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade,
    SECURE_TRADE_MESSAGE_IDS.TMI_TradeRequested,
    SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade,
    SECURE_TRADE_MESSAGE_IDS.TMI_DeniedTrade,
    SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerBusy,
    SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerUnreachable,
    SECURE_TRADE_MESSAGE_IDS.TMI_RequestTradeReversed,
  ];

  for (const tradeMessageId of nonParticipantIds) {
    const res = rt.applyMessage({
      type: 'CM_secureTrade',
      tradeMessageId,
      initiator: '200002',
      recipient: '300003',
      nowMs: 1_100,
    });
    assert.equal(res.applied, false);
    assert.equal(res.error, 'notParticipant');
    assert.equal(res.snapshot.phase, 'idle');
    assert.equal(res.snapshot.partnerId, null);
    assert.equal(res.snapshot.lastTradeMessageId, null);
  }

  // Legitimate incoming request where recipient === selfId still succeeds.
  const okRes = rt.applyMessage({
    type: 'CM_secureTrade',
    tradeMessageId: SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade,
    initiator: '200002',
    recipient: '100001',
    nowMs: 1_200,
  });
  assert.equal(okRes.applied, true);
  assert.equal(okRes.snapshot.phase, 'incoming_request');
  assert.equal(okRes.snapshot.partnerId, '200002');
});

test('secure trade rejects BeginTradeMessage from mismatched partner during active handshake', () => {
  // Outgoing requesting phase.
  const outRt = createSecureTradeHandshakeRuntime({ selfId: '100001', nowMs: 2_000 });
  const initRes = outRt.initiateTrade('200002');
  assert.equal(initRes.ok, true);
  assert.equal(initRes.snapshot.phase, 'requesting');
  const reqId = initRes.snapshot.requestId;

  const hijackOut = outRt.applyMessage({
    type: 'BeginTradeMessage',
    playerId: '999999',
    nowMs: 2_100,
  });
  assert.equal(hijackOut.applied, false);
  assert.equal(hijackOut.error, 'partnerMismatch');
  assert.equal(hijackOut.snapshot.phase, 'requesting');
  assert.equal(hijackOut.snapshot.partnerId, '200002');
  assert.equal(hijackOut.snapshot.requestId, reqId);

  const matchOut = outRt.applyMessage({
    type: 'BeginTradeMessage',
    playerId: '200002',
    nowMs: 2_200,
  });
  assert.equal(matchOut.applied, true);
  assert.equal(matchOut.snapshot.phase, 'negotiating');
  assert.equal(matchOut.snapshot.partnerId, '200002');

  // Incoming request phase.
  const inRt = createSecureTradeHandshakeRuntime({ selfId: '100001', nowMs: 3_000 });
  const incoming = inRt.applyMessage({
    type: 'CM_secureTrade',
    tradeMessageId: SECURE_TRADE_MESSAGE_IDS.TMI_TradeRequested,
    initiator: '200002',
    recipient: '100001',
    nowMs: 3_000,
  });
  assert.equal(incoming.applied, true);
  assert.equal(incoming.snapshot.phase, 'incoming_request');

  const hijackIn = inRt.applyMessage({
    type: 'BeginTradeMessage',
    playerId: '888888',
    nowMs: 3_100,
  });
  assert.equal(hijackIn.applied, false);
  assert.equal(hijackIn.error, 'partnerMismatch');
  assert.equal(hijackIn.snapshot.phase, 'incoming_request');
  assert.equal(hijackIn.snapshot.partnerId, '200002');
});

test('secure trade clamps clock monotonically across readNow, advanceClock, and tick', () => {
  let clockVal = 5_000;
  const rt = createSecureTradeHandshakeRuntime({
    selfId: '100001',
    clock: () => clockVal,
    timeoutMs: 10_000,
  });

  assert.equal(rt.getSnapshot().nowMs, 5_000);

  // Forward jump advances currentNowMs.
  clockVal = 8_000;
  assert.equal(rt.getSnapshot().nowMs, 8_000);

  // Backward clock sample must not regress currentNowMs.
  clockVal = 4_000;
  assert.equal(rt.getSnapshot().nowMs, 8_000);

  // advanceClock via applyMessage({ nowMs }) must not regress.
  const msgRes = rt.applyMessage({
    type: 'CM_secureTrade',
    tradeMessageId: SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade,
    initiator: '200002',
    recipient: '100001',
    nowMs: 2_000,
  });
  assert.equal(msgRes.applied, true);
  assert.equal(msgRes.snapshot.nowMs, 8_000);
  assert.equal(msgRes.snapshot.startedAtMs, 8_000);
  assert.equal(msgRes.snapshot.expiresAtMs, 18_000);

  // tick() with an earlier timestamp must stay clamped at 8_000.
  const backTick = rt.tick(6_000);
  assert.equal(backTick.ok, true);
  assert.equal(backTick.timedOut, false);
  assert.equal(backTick.nowMs, 8_000);
  assert.equal(backTick.snapshot.nowMs, 8_000);

  // tick() past expiresAtMs advances and times out cleanly.
  const fwdTick = rt.tick(18_500);
  assert.equal(fwdTick.ok, true);
  assert.equal(fwdTick.timedOut, true);
  assert.equal(fwdTick.nowMs, 18_500);
  assert.equal(fwdTick.snapshot.phase, 'timed_out');

  // Subsequent backward tick must not regress endedAtMs/nowMs.
  const afterBackTick = rt.tick(10_000);
  assert.equal(afterBackTick.ok, true);
  assert.equal(afterBackTick.nowMs, 18_500);
  assert.equal(afterBackTick.snapshot.nowMs, 18_500);
});

test('secure trade subscribe allows re-subscribing an existing listener at cap', () => {
  const rt = createSecureTradeHandshakeRuntime({
    selfId: '100001',
    nowMs: 1_000,
    maxSubscribers: 2,
  });

  let callsA = 0;
  let callsB = 0;
  const listenerA = () => { callsA += 1; };
  const listenerB = () => { callsB += 1; };
  const listenerC = () => {};

  rt.subscribe(listenerA);
  rt.subscribe(listenerB);

  // Re-subscribing existing listenerA while at cap must not throw.
  assert.doesNotThrow(() => rt.subscribe(listenerA));

  // Subscribing a distinct listenerC at cap must still throw RangeError.
  assert.throws(() => rt.subscribe(listenerC), RangeError);

  rt.initiateTrade('200002');
  assert.equal(callsA, 1);
  assert.equal(callsB, 1);
});

test('zone transition preserves ticket expiresAtMs and re-validates on confirmTransfer', () => {
  let now = 10_000;
  const rt = createZoneTransitionStartlocRuntime({
    clock: () => now,
    nowMs: now,
  });

  // Request with a ticket expiring at 15_000 succeeds while now === 10_000.
  const reqRes = rt.requestZoneTransfer('naboo', 100, 200, {
    ticket: {
      id: 'tkt-1',
      destinationPlanet: 'naboo',
      destinationPoint: 'Theed Starport',
      cost: 500,
      instantTravel: false,
      expiresAtMs: 15_000,
    },
  });
  assert.equal(reqRes.ok, true);
  assert.equal(rt.getSnapshot().activeTicket.expiresAtMs, 15_000);

  // Confirm before expiration succeeds.
  now = 12_000;
  const okConfirm = rt.confirmTransfer();
  assert.equal(okConfirm.ok, true);

  // Advance clock past expiresAtMs and re-confirm: must fail as expired.
  now = 15_000;
  const expConfirm = rt.confirmTransfer();
  assert.equal(expConfirm.ok, false);
  assert.equal(expConfirm.reason, 'ticket_expired');
  assert.equal(rt.getSnapshot().state, 'error');
  assert.equal(rt.getSnapshot().errorReason, 'ticket_expired');

  // Ticket without expiresAtMs omits the field on activeTicket.
  rt.cancelTransfer();
  const noExpReq = rt.requestZoneTransfer('tatooine', 10, 20, {
    ticket: {
      id: 'tkt-2',
      destinationPlanet: 'tatooine',
      destinationPoint: 'Mos Eisley',
      cost: 250,
    },
  });
  assert.equal(noExpReq.ok, true);
  assert.equal(Object.hasOwn(rt.getSnapshot().activeTicket, 'expiresAtMs'), false);
});

test('zone transition notify snapshots listeners and isolates exceptions', () => {
  const rt = createZoneTransitionStartlocRuntime({ nowMs: 1_000 });
  const events = [];
  let unsubSelf = () => {};
  let unsubOther = () => {};
  let addedDuringNotify = 0;

  unsubSelf = rt.subscribe(() => {
    events.push('A-throw');
    unsubSelf();
    unsubOther();
    rt.subscribe(() => {
      addedDuringNotify += 1;
    });
    throw new Error('boom');
  });

  unsubOther = rt.subscribe(() => {
    events.push('B');
  });

  const res = rt.requestZoneTransfer('naboo', 10, 20);
  assert.equal(res.ok, true);
  assert.deepEqual(events, ['A-throw', 'B']);
  assert.equal(addedDuringNotify, 0);

  // On the next notification, only the newly added listener fires.
  events.length = 0;
  rt.cancelTransfer();
  assert.deepEqual(events, []);
  assert.equal(addedDuringNotify, 1);
});

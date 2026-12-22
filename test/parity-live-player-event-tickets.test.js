import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAFE_KEY_RE as MEDIATOR_SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import {
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from '../lib/parity/index.js';
import {
  PLAYER_EVENT_FEATURE_ID,
  PLAYER_EVENT_TIERS,
  PLAYER_EVENT_TIER_IDS,
  PLAYER_EVENT_STATUSES,
  TICKET_STATUSES,
  PLAYER_EVENT_TRANSITIONS,
  PLAYER_EVENT_LIMITS,
  SAFE_KEY_RE,
  createPlayerEventTicketsRuntime,
} from '../lib/parity/live-player-event-tickets.js';
import { mountPlayerEventTicketsPanel } from '../public/parity-player-event-tickets.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`, seen);
  }
}

function assertEscrowConserved(snap) {
  const { grossSales, escrowed, refunded, settled, escrowBalanced } = snap.totals;
  assert.equal(escrowed + refunded + settled, grossSales, 'global escrow must conserve exact integers');
  assert.equal(escrowBalanced, true, 'global escrowBalanced flag must be true');
  for (const ev of snap.events) {
    assert.equal(
      ev.escrow.escrowed + ev.escrow.refunded + ev.escrow.settled,
      ev.escrow.grossSales,
      `event ${ev.eventId} escrow must conserve exact integers`,
    );
    assert.equal(ev.escrow.balanced, true, `event ${ev.eventId} escrowBalanced must be true`);
  }
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.disabled = false;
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
    removeAttribute(k) {
      this.attributes.delete(k);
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
    dispatchEvent(event) {
      const set = this._listeners.get(event.type);
      if (!set) return true;
      for (const fn of [...set]) {
        fn(event);
      }
      return true;
    }
    click() {
      return this.dispatchEvent({ type: 'click', target: this });
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) {
        child.findAll(predicate, out);
      }
      return out;
    }
    findFirst(predicate) {
      if (predicate(this)) return this;
      for (const child of this.children) {
        const hit = child.findFirst(predicate);
        if (hit) return hit;
      }
      return null;
    }
    allText() {
      let text = this.textContent || '';
      for (const child of this.children) {
        text += ` ${child.allText()}`;
      }
      return text;
    }
    listenerCount() {
      let count = 0;
      for (const set of this._listeners.values()) count += set.size;
      for (const child of this.children) count += child.listenerCount();
      return count;
    }
  }

  return {
    document: {
      createElement(tag) {
        return new MockElement(tag);
      },
    },
    container: new MockElement('div'),
  };
}

test('wires existing parity modules and exports frozen canonical constants', () => {
  assert.equal(PLAYER_EVENT_FEATURE_ID, 'player-event-tickets');
  assert.equal(SAFE_KEY_RE, MEDIATOR_SAFE_KEY_RE);
  assert.deepEqual(
    PLAYER_EVENT_TIERS.map((t) => t.label),
    ['General', 'VIP', 'Backstage', 'Competitor'],
  );
  assert.deepEqual(PLAYER_EVENT_TIER_IDS, ['general', 'vip', 'backstage', 'competitor']);
  assert.deepEqual(PLAYER_EVENT_STATUSES, [
    'draft',
    'scheduled',
    'open',
    'live',
    'ended',
    'cancelled',
    'settled',
  ]);
  assert.deepEqual(TICKET_STATUSES, ['issued', 'checked_in', 'refunded']);
  assertDeepFrozen(PLAYER_EVENT_TIERS, 'PLAYER_EVENT_TIERS');
  assertDeepFrozen(PLAYER_EVENT_TRANSITIONS, 'PLAYER_EVENT_TRANSITIONS');
  assertDeepFrozen(PLAYER_EVENT_LIMITS, 'PLAYER_EVENT_LIMITS');

  const rt = createPlayerEventTicketsRuntime();
  assertDeepFrozen(rt, 'runtime');
  const expectedMethods = [
    'createEvent',
    'setEventStatus',
    'issueTicket',
    'checkInTicket',
    'refundTicket',
    'cancelEvent',
    'settlePayout',
    'tick',
    'getSnapshot',
    'subscribe',
    'reset',
  ];
  assert.deepEqual(Object.keys(rt).sort(), expectedMethods.sort());

  const snap = rt.getSnapshot();
  const coverage = getParityCoverageSummary();
  assert.equal(snap.featureId, 'player-event-tickets');
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.uiMediatorModelsCount, UI_MEDIATOR_MODEL_NAMES.length);
  assert.equal(snap.parity.wireMessages, coverage.wireMessages);
  assert.equal(snap.parity.controllerCodecs, coverage.controllerCodecs);
  assert.equal(snap.parity.objectTags, coverage.objectTags);
  assertEscrowConserved(snap);
  assertDeepFrozen(snap, 'initialSnapshot');
});

test('deterministic clock, monotonic tick, and deterministic FNV-1a serial codes', () => {
  function runScenario() {
    let now = 0;
    const rt = createPlayerEventTicketsRuntime({ clock: () => now, initialNowMs: 0 });
    const ev = rt.createEvent({
      eventId: 'cantina_night',
      title: 'Mos Eisley Cantina Showcase',
      venue: 'Tatooine Cantina',
      organizerId: 'org_band',
      startAtMs: 0,
      endAtMs: 5_000,
    });
    assert.equal(ev.ok, true);

    now = 1_000;
    const t1 = rt.issueTicket({ eventId: 'cantina_night', tier: 'General', holderId: 'patron_a' });
    const t2 = rt.issueTicket({ eventId: 'cantina_night', tier: 'VIP', holderId: 'patron_b' });

    // Backwards and non-finite ticks must not rewind time.
    const snapBack = rt.tick(250);
    assert.equal(snapBack.nowMs, 1_000);
    assert.equal(rt.tick(Number.NaN).nowMs, 1_000);
    assert.equal(rt.tick(Number.POSITIVE_INFINITY).nowMs, 1_000);

    // Reaching endAtMs auto-ends the open event.
    const snapEnd = rt.tick(5_000);
    assert.equal(snapEnd.nowMs, 5_000);
    assert.equal(snapEnd.events[0].status, 'ended');
    return { s1: t1.serial, s2: t2.serial };
  }

  const runA = runScenario();
  const runB = runScenario();
  assert.equal(runA.s1, runB.s1);
  assert.equal(runA.s2, runB.s2);
  assert.notEqual(runA.s1, runA.s2);
  assert.match(runA.s1, /^SWG-[0-9A-F]{8}-0001$/);
  assert.match(runA.s2, /^SWG-[0-9A-F]{8}-0002$/);
});

test('enforces ticket tier seat caps and frees seats on refund', () => {
  const rt = createPlayerEventTicketsRuntime({ initialNowMs: 100 });
  const ev = rt.createEvent({
    eventId: 'duel_cup',
    title: 'Corellia Duel Cup',
    tiers: {
      general: { price: 200, cap: 2 },
      vip: { price: 1_000, cap: 1 },
      backstage: { price: 3_000, cap: 1 },
      competitor: { price: 500, cap: 2 },
    },
  });
  assert.equal(ev.ok, true);

  const g1 = rt.issueTicket({ eventId: 'duel_cup', tier: 'general', holderId: 'p1' });
  const g2 = rt.issueTicket({ eventId: 'duel_cup', tier: 'general', holderId: 'p2' });
  const g3 = rt.issueTicket({ eventId: 'duel_cup', tier: 'general', holderId: 'p3' });
  assert.equal(g1.ok, true);
  assert.equal(g2.ok, true);
  assert.equal(g3.ok, false);
  assert.equal(g3.error, 'tier_sold_out');

  const v1 = rt.issueTicket({ eventId: 'duel_cup', tier: 'VIP', holderId: 'p4' });
  const v2 = rt.issueTicket({ eventId: 'duel_cup', tier: 'vip', holderId: 'p5' });
  assert.equal(v1.ok, true);
  assert.equal(v2.ok, false);
  assert.equal(v2.error, 'tier_sold_out');

  // Price mismatch rejected.
  const bBad = rt.issueTicket({ eventId: 'duel_cup', tier: 'backstage', holderId: 'p6', price: 10 });
  assert.equal(bBad.ok, false);
  assert.equal(bBad.error, 'price_mismatch');

  // Refunding g1 frees one General seat.
  const ref = rt.refundTicket(g1.ticketId);
  assert.equal(ref.ok, true);
  assert.equal(ref.refundedAmount, 200);
  const g4 = rt.issueTicket({ eventId: 'duel_cup', tier: 'general', holderId: 'p7' });
  assert.equal(g4.ok, true);

  const snap = rt.getSnapshot();
  const generalTier = snap.events[0].tiers.find((t) => t.id === 'general');
  assert.equal(generalTier.activeCount, 2);
  assert.equal(generalTier.remaining, 0);
  assert.equal(generalTier.refundedCount, 1);
  assert.equal(generalTier.issuedCount, 3);
  assertEscrowConserved(snap);
});

test('door check-in FSM enforces single scan and rejects double-scan / refunded tickets', () => {
  const rt = createPlayerEventTicketsRuntime({ initialNowMs: 10 });
  rt.createEvent({ eventId: 'swoop_finals', title: 'Swoop Finals', status: 'draft' });

  // Cannot sell or check in while in draft.
  assert.equal(
    rt.issueTicket({ eventId: 'swoop_finals', tier: 'competitor', holderId: 'racer_1' }).error,
    'event_not_selling',
  );
  assert.equal(rt.setEventStatus('swoop_finals', 'open').ok, true);

  const t1 = rt.issueTicket({ eventId: 'swoop_finals', tier: 'competitor', holderId: 'racer_1' });
  const t2 = rt.issueTicket({ eventId: 'swoop_finals', tier: 'backstage', holderId: 'vip_guest' });
  assert.equal(t1.ok, true);
  assert.equal(t2.ok, true);

  // First scan by serial succeeds.
  const c1 = rt.checkInTicket(t1.serial, { operatorId: 'gate_a', nowMs: 20 });
  assert.equal(c1.ok, true);
  assert.equal(c1.status, 'checked_in');
  assert.equal(c1.checkedInAtMs, 20);

  // Double-scan by serial AND by ticketId are both rejected.
  const dup1 = rt.checkInTicket(t1.serial, { operatorId: 'gate_b', nowMs: 21 });
  const dup2 = rt.checkInTicket(t1.ticketId, { operatorId: 'gate_b', nowMs: 22 });
  assert.equal(dup1.ok, false);
  assert.equal(dup1.error, 'already_checked_in');
  assert.equal(dup2.ok, false);
  assert.equal(dup2.error, 'already_checked_in');

  // Cannot directly refund a checked-in ticket.
  const refChecked = rt.refundTicket(t1.ticketId);
  assert.equal(refChecked.ok, false);
  assert.equal(refChecked.error, 'ticket_already_checked_in');

  // Refunded ticket cannot be scanned.
  assert.equal(rt.refundTicket(t2.serial).ok, true);
  assert.equal(rt.refundTicket(t2.ticketId).error, 'already_refunded');
  const scanRef = rt.checkInTicket(t2.serial);
  assert.equal(scanRef.ok, false);
  assert.equal(scanRef.error, 'ticket_refunded');

  // Unknown ticket rejected.
  assert.equal(rt.checkInTicket('SWG-00000000-9999').error, 'ticket_not_found');

  const snap = rt.getSnapshot();
  assert.equal(snap.checkInStats.accepted, 1);
  assert.equal(snap.checkInStats.duplicateRejected, 2);
  assert.equal(snap.checkInStats.refundedRejected, 1);
  assert.equal(snap.checkInStats.invalidRejected, 1);
  assertEscrowConserved(snap);
});

test('cancel auto-refunds all active escrow and settle pays out only after event end', () => {
  const rt = createPlayerEventTicketsRuntime({ initialNowMs: 0 });
  rt.createEvent({
    eventId: 'evt_settle',
    title: 'Naboo Symphony',
    organizerId: 'org_symphony',
    tiers: { general: { price: 300, cap: 10 }, vip: { price: 1_200, cap: 5 } },
  });
  rt.createEvent({
    eventId: 'evt_cancel',
    title: 'Dantooine Rally',
    organizerId: 'org_rally',
    tiers: { general: { price: 400, cap: 10 }, backstage: { price: 2_000, cap: 2 } },
  });

  const s1 = rt.issueTicket({ eventId: 'evt_settle', tier: 'general', holderId: 'h1' });
  const s2 = rt.issueTicket({ eventId: 'evt_settle', tier: 'vip', holderId: 'h2' });
  const s3 = rt.issueTicket({ eventId: 'evt_settle', tier: 'general', holderId: 'h3' });
  rt.checkInTicket(s1.ticketId);
  rt.refundTicket(s3.ticketId); // 300 refunded; 1500 remains in escrow

  // Settlement rejected while event is open/live.
  assert.equal(rt.settlePayout('evt_settle').error, 'event_not_ended');
  assert.equal(rt.setEventStatus('evt_settle', 'live').ok, true);
  assert.equal(rt.settlePayout('evt_settle').error, 'event_not_ended');

  // End and settle.
  assert.equal(rt.setEventStatus('evt_settle', 'ended').ok, true);
  const settled = rt.settlePayout('evt_settle', { nowMs: 500 });
  assert.equal(settled.ok, true);
  assert.equal(settled.settledAmount, 1_500);
  assert.equal(settled.status, 'settled');
  assert.equal(rt.settlePayout('evt_settle').error, 'event_already_settled');
  assert.equal(rt.cancelEvent('evt_settle').error, 'event_already_settled');
  assert.equal(rt.refundTicket(s2.ticketId).error, 'event_already_settled');

  // Cancel event auto-refunds both issued and checked-in tickets.
  const c1 = rt.issueTicket({ eventId: 'evt_cancel', tier: 'general', holderId: 'k1' });
  const c2 = rt.issueTicket({ eventId: 'evt_cancel', tier: 'backstage', holderId: 'k2' });
  rt.checkInTicket(c1.ticketId);
  const cancelled = rt.cancelEvent('evt_cancel', { reason: 'Weather alert', nowMs: 600 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.refundedCount, 2);
  assert.equal(cancelled.refundedAmount, 2_400);
  assert.equal(rt.cancelEvent('evt_cancel').error, 'event_already_cancelled');
  assert.equal(rt.settlePayout('evt_cancel').error, 'event_cancelled');
  assert.equal(rt.checkInTicket(c2.serial).error, 'ticket_refunded');

  const snap = rt.getSnapshot();
  assert.equal(snap.totals.grossSales, 4_200);
  assert.equal(snap.totals.escrowed, 0);
  assert.equal(snap.totals.refunded, 2_700);
  assert.equal(snap.totals.settled, 1_500);
  assertEscrowConserved(snap);
  assertDeepFrozen(snap, 'finalSnapshot');
});

test('guards prototype keys, non-finite values, caps, subscriber errors, and reset', () => {
  const protoPayload = JSON.parse('{"eventId":"bad","title":"Bad","__proto__":{"polluted":true}}');
  const rt = createPlayerEventTicketsRuntime({
    maxEvents: 2,
    maxTicketsPerEvent: 2,
    maxLedgerEntries: 3,
    maxSubscribers: 2,
  });

  assert.equal(rt.createEvent(protoPayload).ok, false);
  assert.equal(rt.createEvent({ eventId: 'constructor', title: 'Bad' }).error, 'invalid_event_id');
  assert.equal(rt.createEvent({ eventId: 'prototype', title: 'Bad' }).error, 'invalid_event_id');
  assert.equal(
    rt.createEvent({
      eventId: 'bad_price',
      title: 'Bad Price',
      tiers: { general: { price: Number.NaN, cap: 5 } },
    }).error,
    'invalid_tier_price',
  );
  assert.equal(
    rt.createEvent({
      eventId: 'bad_cap',
      title: 'Bad Cap',
      tiers: { general: { price: 10, cap: Number.POSITIVE_INFINITY } },
    }).error,
    'invalid_tier_cap',
  );
  assert.equal(
    rt.createEvent({
      eventId: 'neg_price',
      title: 'Neg Price',
      tiers: { general: { price: -5, cap: 5 } },
    }).error,
    'invalid_tier_price',
  );
  assert.equal(
    rt.createEvent({
      eventId: 'float_cap',
      title: 'Float Cap',
      tiers: { general: { price: 10, cap: 2.5 } },
    }).error,
    'invalid_tier_cap',
  );
  assert.equal(
    rt.createEvent({ eventId: 'bad_end', title: 'Bad End', startAtMs: 100, endAtMs: 50 }).error,
    'invalid_end_time',
  );
  assert.equal(rt.createEvent(null).ok, false);
  assert.throws(() => createPlayerEventTicketsRuntime({ initialNowMs: Number.NaN }));
  assert.throws(() => createPlayerEventTicketsRuntime(protoPayload));

  // Subscriber cap + error isolation.
  let seenCount = 0;
  const unsub1 = rt.subscribe(() => {
    throw new Error('boom');
  });
  const unsub2 = rt.subscribe(() => {
    seenCount += 1;
  });
  assert.throws(() => rt.subscribe(() => {}), RangeError);

  assert.equal(rt.createEvent({ eventId: 'e1', title: 'Event One' }).ok, true);
  assert.equal(rt.createEvent({ eventId: 'e2', title: 'Event Two' }).ok, true);
  assert.equal(rt.createEvent({ eventId: 'e3', title: 'Event Three' }).error, 'max_events_reached');

  assert.equal(rt.issueTicket({ eventId: 'e1', tier: 'general', holderId: 'u1' }).ok, true);
  assert.equal(rt.issueTicket({ eventId: 'e1', tier: 'general', holderId: 'u2' }).ok, true);
  assert.equal(
    rt.issueTicket({ eventId: 'e1', tier: 'general', holderId: 'u3' }).error,
    'max_event_tickets_reached',
  );

  // Ledger history is bounded while escrow conservation stays exact.
  const snap = rt.getSnapshot();
  assert.equal(snap.ledger.length, 3);
  assert.ok(snap.ledgerDroppedCount >= 1);
  assert.equal(seenCount, 4);
  assertEscrowConserved(snap);

  // Unsubscribe is idempotent and reset clears everything.
  unsub1();
  unsub1();
  const resetSnap = rt.reset();
  assert.equal(resetSnap.totals.events, 0);
  assert.equal(resetSnap.totals.grossSales, 0);
  assert.equal(resetSnap.ledger.length, 0);
  assert.equal(resetSnap.nowMs, 0);
  assertEscrowConserved(resetSnap);
  unsub2();
});

test('mock-DOM panel mounts 3 tabs, renders XSS safely via textContent, handles actions, and destroys idempotently', () => {
  const { document, container } = createMockDom();
  const rt = createPlayerEventTicketsRuntime({ initialNowMs: 0 });
  const xssTitle = '<img src=x onerror="alert(1)"> Cantina Gala';
  rt.createEvent({
    eventId: 'gala_1',
    title: xssTitle,
    venue: '<script>evil()</script> Theed',
    tiers: { general: { price: 250, cap: 4 }, vip: { price: 1_000, cap: 2 } },
  });
  const t1 = rt.issueTicket({ eventId: 'gala_1', tier: 'general', holderId: 'guest_a' });

  const panel = mountPlayerEventTicketsPanel(container, rt, { document });
  assert.equal(Object.isFrozen(panel), true, 'panel handle must be frozen');
  assert.equal(panel.el.dataset.parityFeature, 'player-event-tickets');
  assert.equal(container.children.length, 1);

  const tabBtns = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), [
    'Events & Tiers',
    'Door Check-In',
    'Escrow Ledger',
  ]);

  // XSS string rendered as literal textContent, no script/img elements created.
  assert.equal(panel.el.allText().includes(xssTitle), true);
  assert.equal(panel.el.findFirst((n) => n.tagName === 'IMG'), null);
  assert.equal(panel.el.findFirst((n) => n.tagName === 'SCRIPT'), null);

  // Switch to Door Check-In tab and check in the ticket.
  tabBtns[1].click();
  const checkInBtn = panel.el.findFirst((n) => n.dataset.action === 'check-in');
  assert.ok(checkInBtn);
  assert.equal(checkInBtn.disabled, false);
  checkInBtn.click();
  assert.equal(rt.getSnapshot().tickets.find((t) => t.ticketId === t1.ticketId).status, 'checked_in');
  const refreshedCheckInBtn = panel.el.findFirst((n) => n.dataset.action === 'check-in');
  assert.equal(refreshedCheckInBtn.disabled, true);

  // Switch to Escrow Ledger tab and verify exact conservation text.
  tabBtns[2].click();
  const ledgerText = panel.el.findFirst((n) => n.dataset.role === 'conservation').textContent;
  assert.equal(ledgerText.includes('Gross: 250 cr'), true);
  assert.equal(ledgerText.includes('Escrowed: 250 cr'), true);
  assert.equal(ledgerText.includes('Balanced: YES'), true);

  // Switch back to Events & Tiers, end event, then settle payout.
  tabBtns[0].click();
  panel.el.findFirst((n) => n.dataset.action === 'end-event').click();
  panel.el.findFirst((n) => n.dataset.action === 'settle-event').click();
  assert.equal(rt.getSnapshot().totals.settled, 250);
  assert.equal(rt.getSnapshot().totals.escrowed, 0);

  // Manual update() and idempotent destroy().
  panel.update();
  assert.ok(panel.el.listenerCount() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);
});

test('static purity, unsafe-sink, and branding checks across all 3 files', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-player-event-tickets.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-player-event-tickets.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-player-event-tickets.test.js'), 'utf8');

  const nodeBufWordRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const bannedBrandRe = new RegExp(`${'leg' + 'ends'}|${'led' + 'gend'}`, 'i');
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|document\\.${'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'})`,
  );

  for (const [name, src] of [
    ['lib/parity/live-player-event-tickets.js', libSrc],
    ['public/parity-player-event-tickets.js', uiSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `${name} must have zero node:* imports`);
    assert.equal(nodeBufWordRe.test(src), false, `${name} must not mention Node byte buffer global`);
    assert.equal(/\bMath\.random\b/.test(src), false, `${name} must not use Math.random`);
    assert.equal(/\bDate\.now\b/.test(src), false, `${name} must not use Date.now`);
    assert.equal(unsafeSinkRe.test(src), false, `${name} must not use unsafe DOM/eval sinks`);
  }

  for (const [name, src] of [
    ['lib/parity/live-player-event-tickets.js', libSrc],
    ['public/parity-player-event-tickets.js', uiSrc],
    ['test/parity-live-player-event-tickets.test.js', testSrc],
  ]) {
    assert.equal(bannedBrandRe.test(src), false, `${name} violates branding rule`);
  }
});

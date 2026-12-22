// Live Player Event Ticketing, Door Check-In & Escrow Ledger runtime.
// Pure browser ES module (zero Node built-ins, zero DOM globals, zero random or wall-clock calls).
// Wired to existing parity modules:
//   - lib/parity/ui-mediators.js  (SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js         (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)

import { SAFE_KEY_RE, sanitizeMacroText } from './ui-mediators.js';
import {
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';

export { SAFE_KEY_RE };

export const PLAYER_EVENT_FEATURE_ID = 'player-event-tickets';

export const PLAYER_EVENT_TIERS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General', defaultPrice: 500, defaultCap: 100 }),
  Object.freeze({ id: 'vip', label: 'VIP', defaultPrice: 2_500, defaultCap: 25 }),
  Object.freeze({ id: 'backstage', label: 'Backstage', defaultPrice: 7_500, defaultCap: 10 }),
  Object.freeze({ id: 'competitor', label: 'Competitor', defaultPrice: 1_500, defaultCap: 32 }),
]);

export const PLAYER_EVENT_TIER_IDS = Object.freeze(
  PLAYER_EVENT_TIERS.map((tier) => tier.id),
);

export const PLAYER_EVENT_STATUSES = Object.freeze([
  'draft',
  'scheduled',
  'open',
  'live',
  'ended',
  'cancelled',
  'settled',
]);

export const TICKET_STATUSES = Object.freeze([
  'issued',
  'checked_in',
  'refunded',
]);

export const PLAYER_EVENT_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['scheduled', 'open', 'cancelled']),
  scheduled: Object.freeze(['open', 'cancelled']),
  open: Object.freeze(['live', 'ended', 'cancelled']),
  live: Object.freeze(['ended', 'cancelled']),
  ended: Object.freeze(['settled', 'cancelled']),
  cancelled: Object.freeze([]),
  settled: Object.freeze([]),
});

export const PLAYER_EVENT_LIMITS = Object.freeze({
  maxEvents: 64,
  hardMaxEvents: 256,
  maxTicketsPerEvent: 500,
  hardMaxTicketsPerEvent: 2_000,
  maxTotalTickets: 2_000,
  hardMaxTotalTickets: 10_000,
  maxSeatCapPerTier: 10_000,
  maxTicketPrice: 10_000_000,
  maxLedgerEntries: 256,
  hardMaxLedgerEntries: 2_048,
  maxSubscribers: 64,
  hardMaxSubscribers: 256,
  maxTextChars: 96,
  maxDepth: 6,
  maxTimestampMs: 9_000_000_000_000,
});

const TIER_BY_ID = new Map(PLAYER_EVENT_TIERS.map((tier) => [tier.id, tier]));
const TIER_ID_BY_LOWER = new Map(
  PLAYER_EVENT_TIERS.flatMap((tier) => [
    [tier.id, tier.id],
    [tier.label.toLowerCase(), tier.id],
  ]),
);
const STATUS_SET = new Set(PLAYER_EVENT_STATUSES);
const SELLABLE_STATUSES = new Set(['open', 'live']);
const CHECKIN_STATUSES = new Set(['open', 'live']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TRANSITION_SETS = new Map(
  Object.entries(PLAYER_EVENT_TRANSITIONS).map(([from, list]) => [from, new Set(list)]),
);

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(value, depth = 0) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > PLAYER_EVENT_LIMITS.maxDepth) return true;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    const key = names[i];
    if (FORBIDDEN_KEYS.has(key)) return true;
    const child = value[key];
    if (child && typeof child === 'object') {
      if (hasForbiddenOwnKey(child, depth + 1)) return true;
    }
  }
  return false;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function cleanText(input, fallback = '', maxLen = PLAYER_EVENT_LIMITS.maxTextChars) {
  if (typeof input !== 'string') return fallback;
  const cleaned = sanitizeMacroText(input, maxLen);
  return cleaned || fallback;
}

function isValidNonNegInt(value, max = Number.MAX_SAFE_INTEGER) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

function clampCap(value, fallback, min, max) {
  if (!isValidNonNegInt(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function safeAdd(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum) || sum < 0) return null;
  return sum;
}

function normalizeTierId(rawTier) {
  if (typeof rawTier !== 'string') return null;
  const trimmed = rawTier.trim().toLowerCase();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return null;
  return TIER_ID_BY_LOWER.get(trimmed) ?? null;
}

// Deterministic FNV-1a 32-bit hash for ticket serial codes (no randomness).
function fnv1a32(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function formatTicketSerial(eventId, tierId, holderId, seq, issuedAtMs) {
  const material = `${eventId}|${tierId}|${holderId}|${seq}|${issuedAtMs}`;
  const hashHex = fnv1a32(material).toString(16).toUpperCase().padStart(8, '0');
  const seqText = String(seq).padStart(4, '0');
  return `SWG-${hashHex}-${seqText}`;
}

function fail(error, extra = null) {
  if (extra && isPlainObject(extra)) {
    return Object.freeze({ ok: false, error, ...extra });
  }
  return Object.freeze({ ok: false, error });
}

function parseTierConfigs(rawTiers) {
  const result = new Map();
  if (rawTiers === undefined) {
    for (const def of PLAYER_EVENT_TIERS) {
      result.set(def.id, {
        id: def.id,
        label: def.label,
        price: def.defaultPrice,
        cap: def.defaultCap,
        activeCount: 0,
        issuedCount: 0,
        checkedInCount: 0,
        refundedCount: 0,
      });
    }
    return { ok: true, tiers: result };
  }

  if (Array.isArray(rawTiers)) {
    if (rawTiers.length === 0 || rawTiers.length > PLAYER_EVENT_TIERS.length) {
      return { ok: false, error: 'invalid_tiers' };
    }
    for (let i = 0; i < rawTiers.length; i += 1) {
      const entry = rawTiers[i];
      if (!isPlainObject(entry) || hasForbiddenOwnKey(entry)) {
        return { ok: false, error: 'invalid_tier_entry' };
      }
      const tierId = normalizeTierId(entry.id ?? entry.tier ?? entry.name);
      if (!tierId || result.has(tierId)) {
        return { ok: false, error: 'invalid_tier_id' };
      }
      const def = TIER_BY_ID.get(tierId);
      const price = entry.price === undefined ? def.defaultPrice : entry.price;
      const cap = entry.cap === undefined ? def.defaultCap : entry.cap;
      if (!isValidNonNegInt(price, PLAYER_EVENT_LIMITS.maxTicketPrice)) {
        return { ok: false, error: 'invalid_tier_price' };
      }
      if (!isValidNonNegInt(cap, PLAYER_EVENT_LIMITS.maxSeatCapPerTier)) {
        return { ok: false, error: 'invalid_tier_cap' };
      }
      result.set(tierId, {
        id: tierId,
        label: def.label,
        price,
        cap,
        activeCount: 0,
        issuedCount: 0,
        checkedInCount: 0,
        refundedCount: 0,
      });
    }
    return { ok: true, tiers: result };
  }

  if (isPlainObject(rawTiers)) {
    if (hasForbiddenOwnKey(rawTiers)) {
      return { ok: false, error: 'forbidden_key' };
    }
    const keys = Object.keys(rawTiers);
    if (keys.length === 0) return { ok: false, error: 'invalid_tiers' };
    for (let i = 0; i < keys.length; i += 1) {
      const rawKey = keys[i];
      if (FORBIDDEN_KEYS.has(rawKey)) return { ok: false, error: 'forbidden_key' };
      const tierId = normalizeTierId(rawKey);
      if (!tierId || result.has(tierId)) {
        return { ok: false, error: 'invalid_tier_id' };
      }
      const entry = rawTiers[rawKey];
      if (!isPlainObject(entry) || hasForbiddenOwnKey(entry)) {
        return { ok: false, error: 'invalid_tier_entry' };
      }
      const def = TIER_BY_ID.get(tierId);
      const price = entry.price === undefined ? def.defaultPrice : entry.price;
      const cap = entry.cap === undefined ? def.defaultCap : entry.cap;
      if (!isValidNonNegInt(price, PLAYER_EVENT_LIMITS.maxTicketPrice)) {
        return { ok: false, error: 'invalid_tier_price' };
      }
      if (!isValidNonNegInt(cap, PLAYER_EVENT_LIMITS.maxSeatCapPerTier)) {
        return { ok: false, error: 'invalid_tier_cap' };
      }
      result.set(tierId, {
        id: tierId,
        label: def.label,
        price,
        cap,
        activeCount: 0,
        issuedCount: 0,
        checkedInCount: 0,
        refundedCount: 0,
      });
    }
    return { ok: true, tiers: result };
  }

  return { ok: false, error: 'invalid_tiers' };
}

export function createPlayerEventTicketsRuntime(opts = {}) {
  if (opts !== undefined && (!isPlainObject(opts) || hasForbiddenOwnKey(opts))) {
    throw new TypeError('createPlayerEventTicketsRuntime options must be a safe plain object');
  }
  const options = opts ?? {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = options.initialNowMs === undefined ? 0 : options.initialNowMs;
  if (!isValidNonNegInt(initialNowMs, PLAYER_EVENT_LIMITS.maxTimestampMs)) {
    throw new TypeError('initialNowMs must be a non-negative finite integer');
  }

  const maxEvents = clampCap(
    options.maxEvents,
    PLAYER_EVENT_LIMITS.maxEvents,
    1,
    PLAYER_EVENT_LIMITS.hardMaxEvents,
  );
  const maxTicketsPerEvent = clampCap(
    options.maxTicketsPerEvent,
    PLAYER_EVENT_LIMITS.maxTicketsPerEvent,
    1,
    PLAYER_EVENT_LIMITS.hardMaxTicketsPerEvent,
  );
  const maxTotalTickets = clampCap(
    options.maxTotalTickets,
    PLAYER_EVENT_LIMITS.maxTotalTickets,
    1,
    PLAYER_EVENT_LIMITS.hardMaxTotalTickets,
  );
  const maxLedgerEntries = clampCap(
    options.maxLedgerEntries,
    PLAYER_EVENT_LIMITS.maxLedgerEntries,
    1,
    PLAYER_EVENT_LIMITS.hardMaxLedgerEntries,
  );
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    PLAYER_EVENT_LIMITS.maxSubscribers,
    1,
    PLAYER_EVENT_LIMITS.hardMaxSubscribers,
  );

  const coverageSummary = getParityCoverageSummary();
  const parityMeta = deepFreeze({
    uiMediatorModelsCount: UI_MEDIATOR_MODEL_NAMES.length,
    wireMessages: coverageSummary.wireMessages,
    controllerCodecs: coverageSummary.controllerCodecs,
    objectTags: coverageSummary.objectTags,
  });

  let nowMs = initialNowMs;
  let eventSeq = 0;
  let ticketSeq = 0;
  let ledgerSeq = 0;
  let ledgerDroppedCount = 0;

  let globalGrossSales = 0;
  let globalEscrowed = 0;
  let globalRefunded = 0;
  let globalSettled = 0;

  let checkInAccepted = 0;
  let checkInDuplicateRejected = 0;
  let checkInInvalidRejected = 0;
  let checkInRefundedRejected = 0;

  const events = new Map();
  const tickets = new Map();
  const serialIndex = new Map();
  const ledger = [];
  const subscribers = new Set();

  function readClock(explicitNowMs) {
    let candidate;
    if (explicitNowMs !== undefined) {
      candidate = explicitNowMs;
    } else if (clockFn) {
      try {
        candidate = clockFn();
      } catch {
        return nowMs;
      }
    } else {
      return nowMs;
    }
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      candidate >= nowMs &&
      candidate <= PLAYER_EVENT_LIMITS.maxTimestampMs
    ) {
      nowMs = Math.trunc(candidate);
    }
    return nowMs;
  }

  function recordLedger({ eventId, ticketId = null, serial = null, kind, amount = 0, actorId = '', note = '', event }) {
    ledgerSeq += 1;
    const entry = {
      seq: ledgerSeq,
      atMs: nowMs,
      eventId,
      ticketId,
      serial,
      kind,
      amount,
      grossSalesAfter: event ? event.grossSales : globalGrossSales,
      escrowedAfter: event ? event.escrowed : globalEscrowed,
      refundedAfter: event ? event.refunded : globalRefunded,
      settledAfter: event ? event.settled : globalSettled,
      actorId: cleanText(actorId, '', 64),
      note: cleanText(note, '', PLAYER_EVENT_LIMITS.maxTextChars),
    };
    ledger.push(entry);
    if (ledger.length > maxLedgerEntries) {
      const overflow = ledger.length - maxLedgerEntries;
      ledger.splice(0, overflow);
      ledgerDroppedCount += overflow;
    }
  }

  function buildEventSnapshot(ev) {
    const tierList = [];
    for (const tierId of PLAYER_EVENT_TIER_IDS) {
      const t = ev.tiers.get(tierId);
      if (!t) continue;
      tierList.push({
        id: t.id,
        label: t.label,
        price: t.price,
        cap: t.cap,
        activeCount: t.activeCount,
        remaining: Math.max(0, t.cap - t.activeCount),
        issuedCount: t.issuedCount,
        checkedInCount: t.checkedInCount,
        refundedCount: t.refundedCount,
      });
    }
    const balanced = ev.escrowed + ev.refunded + ev.settled === ev.grossSales;
    return {
      eventId: ev.eventId,
      title: ev.title,
      venue: ev.venue,
      organizerId: ev.organizerId,
      status: ev.status,
      createdAtMs: ev.createdAtMs,
      startAtMs: ev.startAtMs,
      endAtMs: ev.endAtMs,
      cancelledAtMs: ev.cancelledAtMs,
      settledAtMs: ev.settledAtMs,
      tiers: tierList,
      ticketCount: ev.ticketIds.length,
      counts: {
        issued: ev.issuedActiveCount,
        checkedIn: ev.checkedInCount,
        refunded: ev.refundedCount,
        totalSold: ev.totalIssuedCount,
        activeSeats: ev.issuedActiveCount + ev.checkedInCount,
      },
      escrow: {
        grossSales: ev.grossSales,
        escrowed: ev.escrowed,
        refunded: ev.refunded,
        settled: ev.settled,
        balanced,
      },
    };
  }

  function buildSnapshot() {
    let activeEvents = 0;
    let endedEvents = 0;
    let cancelledEvents = 0;
    let settledEvents = 0;
    let ticketsIssued = 0;
    let ticketsCheckedIn = 0;
    let ticketsRefunded = 0;

    const eventSnapshots = [];
    for (const ev of events.values()) {
      if (ev.status === 'ended') endedEvents += 1;
      else if (ev.status === 'cancelled') cancelledEvents += 1;
      else if (ev.status === 'settled') settledEvents += 1;
      else activeEvents += 1;

      ticketsIssued += ev.totalIssuedCount;
      ticketsCheckedIn += ev.checkedInCount;
      ticketsRefunded += ev.refundedCount;
      eventSnapshots.push(buildEventSnapshot(ev));
    }

    const ticketSnapshots = [];
    for (const tk of tickets.values()) {
      ticketSnapshots.push({
        ticketId: tk.ticketId,
        serial: tk.serial,
        eventId: tk.eventId,
        tierId: tk.tierId,
        tierLabel: tk.tierLabel,
        holderId: tk.holderId,
        price: tk.price,
        status: tk.status,
        issuedAtMs: tk.issuedAtMs,
        checkedInAtMs: tk.checkedInAtMs,
        checkedInBy: tk.checkedInBy,
        refundedAtMs: tk.refundedAtMs,
        refundReason: tk.refundReason,
      });
    }

    const ledgerSnapshots = ledger.map((entry) => ({ ...entry }));
    const escrowBalanced =
      globalEscrowed + globalRefunded + globalSettled === globalGrossSales &&
      eventSnapshots.every((ev) => ev.escrow.balanced);

    return deepFreeze({
      featureId: PLAYER_EVENT_FEATURE_ID,
      nowMs,
      parity: parityMeta,
      tiers: PLAYER_EVENT_TIERS,
      totals: {
        events: events.size,
        activeEvents,
        endedEvents,
        cancelledEvents,
        settledEvents,
        ticketsIssued,
        ticketsCheckedIn,
        ticketsRefunded,
        duplicateScansRejected: checkInDuplicateRejected,
        grossSales: globalGrossSales,
        escrowed: globalEscrowed,
        refunded: globalRefunded,
        settled: globalSettled,
        escrowBalanced,
      },
      checkInStats: {
        accepted: checkInAccepted,
        duplicateRejected: checkInDuplicateRejected,
        invalidRejected: checkInInvalidRejected,
        refundedRejected: checkInRefundedRejected,
      },
      events: eventSnapshots,
      tickets: ticketSnapshots,
      ledger: ledgerSnapshots,
      ledgerDroppedCount,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so state remains consistent.
      }
    }
  }

  function resolveTicket(ticketRef) {
    if (typeof ticketRef !== 'string') return null;
    const key = ticketRef.trim();
    if (!key || FORBIDDEN_KEYS.has(key)) return null;
    const direct = tickets.get(key);
    if (direct) return direct;
    const bySerialId = serialIndex.get(key.toUpperCase());
    if (bySerialId) return tickets.get(bySerialId) ?? null;
    return null;
  }

  function createEvent(input) {
    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_event_input');
    }
    if (events.size >= maxEvents) {
      return fail('max_events_reached');
    }
    readClock(input.nowMs);

    const requestedId = input.eventId ?? input.id;
    let eventId;
    if (requestedId !== undefined) {
      if (!isSafeKey(requestedId)) return fail('invalid_event_id');
      if (events.has(requestedId)) return fail('duplicate_event_id');
      eventId = requestedId;
    } else {
      eventId = `evt_${eventSeq + 1}`;
      if (events.has(eventId)) return fail('duplicate_event_id');
    }

    const organizerId = input.organizerId ?? 'organizer_1';
    if (!isSafeKey(organizerId)) return fail('invalid_organizer_id');

    const title = cleanText(input.title, '', PLAYER_EVENT_LIMITS.maxTextChars);
    if (!title) return fail('invalid_title');
    const venue = cleanText(input.venue, 'Player Venue', PLAYER_EVENT_LIMITS.maxTextChars);

    const status = input.status === undefined ? 'open' : input.status;
    if (
      typeof status !== 'string' ||
      !STATUS_SET.has(status) ||
      status === 'cancelled' ||
      status === 'settled'
    ) {
      return fail('invalid_initial_status');
    }

    const startAtMs = input.startAtMs === undefined ? nowMs : input.startAtMs;
    if (!isValidNonNegInt(startAtMs, PLAYER_EVENT_LIMITS.maxTimestampMs)) {
      return fail('invalid_start_time');
    }
    const endAtMs = input.endAtMs === undefined ? null : input.endAtMs;
    if (endAtMs !== null) {
      if (!isValidNonNegInt(endAtMs, PLAYER_EVENT_LIMITS.maxTimestampMs) || endAtMs < startAtMs) {
        return fail('invalid_end_time');
      }
    }

    const parsedTiers = parseTierConfigs(input.tiers);
    if (!parsedTiers.ok) {
      return fail(parsedTiers.error);
    }

    eventSeq += 1;
    const ev = {
      eventId,
      title,
      venue,
      organizerId,
      status,
      createdAtMs: nowMs,
      startAtMs,
      endAtMs,
      cancelledAtMs: null,
      settledAtMs: null,
      tiers: parsedTiers.tiers,
      ticketIds: [],
      issuedActiveCount: 0,
      checkedInCount: 0,
      refundedCount: 0,
      totalIssuedCount: 0,
      grossSales: 0,
      escrowed: 0,
      refunded: 0,
      settled: 0,
    };

    events.set(eventId, ev);
    recordLedger({
      eventId,
      kind: 'create',
      amount: 0,
      actorId: organizerId,
      note: title,
      event: ev,
    });
    notify();

    return Object.freeze({
      ok: true,
      eventId,
      status,
      snapshot: buildSnapshot(),
    });
  }

  function setEventStatus(eventId, nextStatus, statusOpts = {}) {
    if (!isSafeKey(eventId)) return fail('invalid_event_id');
    if (statusOpts !== undefined && (!isPlainObject(statusOpts) || hasForbiddenOwnKey(statusOpts))) {
      return fail('invalid_options');
    }
    const ev = events.get(eventId);
    if (!ev) return fail('event_not_found');
    if (typeof nextStatus !== 'string' || !STATUS_SET.has(nextStatus)) {
      return fail('invalid_status');
    }
    if (nextStatus === 'cancelled') {
      return cancelEvent(eventId, statusOpts);
    }
    if (nextStatus === 'settled') {
      return settlePayout(eventId, statusOpts);
    }
    readClock(statusOpts?.nowMs);
    if (ev.status === nextStatus) {
      return Object.freeze({
        ok: true,
        eventId,
        status: ev.status,
        changed: false,
        snapshot: buildSnapshot(),
      });
    }
    const allowed = TRANSITION_SETS.get(ev.status);
    if (!allowed || !allowed.has(nextStatus)) {
      return fail('invalid_status_transition', { from: ev.status, to: nextStatus });
    }
    const prev = ev.status;
    ev.status = nextStatus;
    recordLedger({
      eventId,
      kind: 'status',
      amount: 0,
      actorId: statusOpts?.actorId ?? ev.organizerId,
      note: `${prev} -> ${nextStatus}`,
      event: ev,
    });
    notify();
    return Object.freeze({
      ok: true,
      eventId,
      from: prev,
      status: ev.status,
      changed: true,
      snapshot: buildSnapshot(),
    });
  }

  function issueTicket(input) {
    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_ticket_input');
    }
    const eventId = input.eventId;
    if (!isSafeKey(eventId)) return fail('invalid_event_id');
    const ev = events.get(eventId);
    if (!ev) return fail('event_not_found');
    if (!SELLABLE_STATUSES.has(ev.status)) {
      return fail('event_not_selling', { status: ev.status });
    }
    if (tickets.size >= maxTotalTickets) {
      return fail('max_total_tickets_reached');
    }
    if (ev.ticketIds.length >= maxTicketsPerEvent) {
      return fail('max_event_tickets_reached');
    }

    const tierId = normalizeTierId(input.tier ?? input.tierId ?? 'general');
    if (!tierId) return fail('invalid_tier_id');
    const tier = ev.tiers.get(tierId);
    if (!tier) return fail('tier_not_available');
    if (tier.activeCount >= tier.cap) {
      return fail('tier_sold_out', { tierId, cap: tier.cap });
    }

    const holderId = input.holderId ?? input.buyerId;
    if (!isSafeKey(holderId)) return fail('invalid_holder_id');

    const price = tier.price;
    if (input.price !== undefined) {
      if (!isValidNonNegInt(input.price, PLAYER_EVENT_LIMITS.maxTicketPrice) || input.price !== price) {
        return fail('price_mismatch', { expectedPrice: price });
      }
    }

    const nextEventGross = safeAdd(ev.grossSales, price);
    const nextEventEscrow = safeAdd(ev.escrowed, price);
    const nextGlobalGross = safeAdd(globalGrossSales, price);
    const nextGlobalEscrow = safeAdd(globalEscrowed, price);
    if (
      nextEventGross === null ||
      nextEventEscrow === null ||
      nextGlobalGross === null ||
      nextGlobalEscrow === null
    ) {
      return fail('escrow_overflow');
    }

    readClock(input.nowMs);
    ticketSeq += 1;
    const ticketId = `tkt_${ticketSeq}`;
    const serial = formatTicketSerial(eventId, tierId, holderId, ticketSeq, nowMs);

    const tk = {
      ticketId,
      serial,
      eventId,
      tierId,
      tierLabel: tier.label,
      holderId,
      price,
      status: 'issued',
      issuedAtMs: nowMs,
      checkedInAtMs: null,
      checkedInBy: '',
      refundedAtMs: null,
      refundReason: '',
    };

    tickets.set(ticketId, tk);
    serialIndex.set(serial, ticketId);
    ev.ticketIds.push(ticketId);

    tier.activeCount += 1;
    tier.issuedCount += 1;
    ev.issuedActiveCount += 1;
    ev.totalIssuedCount += 1;

    ev.grossSales = nextEventGross;
    ev.escrowed = nextEventEscrow;
    globalGrossSales = nextGlobalGross;
    globalEscrowed = nextGlobalEscrow;

    recordLedger({
      eventId,
      ticketId,
      serial,
      kind: 'issue',
      amount: price,
      actorId: holderId,
      note: `${tier.label} ticket issued`,
      event: ev,
    });
    notify();

    return Object.freeze({
      ok: true,
      ticketId,
      serial,
      eventId,
      tierId,
      price,
      status: 'issued',
      snapshot: buildSnapshot(),
    });
  }

  function checkInTicket(ticketRef, checkInOpts = {}) {
    if (checkInOpts !== undefined && (!isPlainObject(checkInOpts) || hasForbiddenOwnKey(checkInOpts))) {
      checkInInvalidRejected += 1;
      return fail('invalid_options');
    }
    readClock(checkInOpts?.nowMs);

    const tk = resolveTicket(ticketRef);
    if (!tk) {
      checkInInvalidRejected += 1;
      return fail('ticket_not_found');
    }
    const ev = events.get(tk.eventId);
    if (!ev) {
      checkInInvalidRejected += 1;
      return fail('event_not_found');
    }
    if (tk.status === 'checked_in') {
      checkInDuplicateRejected += 1;
      return fail('already_checked_in', {
        ticketId: tk.ticketId,
        serial: tk.serial,
        checkedInAtMs: tk.checkedInAtMs,
      });
    }
    if (tk.status === 'refunded') {
      checkInRefundedRejected += 1;
      return fail('ticket_refunded', { ticketId: tk.ticketId, serial: tk.serial });
    }
    if (!CHECKIN_STATUSES.has(ev.status)) {
      checkInInvalidRejected += 1;
      return fail('event_not_open_for_checkin', { status: ev.status });
    }

    const operatorId = checkInOpts?.operatorId ?? 'door_staff';
    if (operatorId !== '' && !isSafeKey(operatorId)) {
      checkInInvalidRejected += 1;
      return fail('invalid_operator_id');
    }

    tk.status = 'checked_in';
    tk.checkedInAtMs = nowMs;
    tk.checkedInBy = operatorId;

    const tier = ev.tiers.get(tk.tierId);
    if (tier) tier.checkedInCount += 1;
    ev.issuedActiveCount = Math.max(0, ev.issuedActiveCount - 1);
    ev.checkedInCount += 1;
    checkInAccepted += 1;

    recordLedger({
      eventId: ev.eventId,
      ticketId: tk.ticketId,
      serial: tk.serial,
      kind: 'check_in',
      amount: 0,
      actorId: operatorId,
      note: `${tk.tierLabel} check-in`,
      event: ev,
    });
    notify();

    return Object.freeze({
      ok: true,
      ticketId: tk.ticketId,
      serial: tk.serial,
      eventId: ev.eventId,
      status: 'checked_in',
      checkedInAtMs: nowMs,
      snapshot: buildSnapshot(),
    });
  }

  function applyTicketRefund(ev, tk, kind, reason, actorId) {
    if (tk.status === 'refunded') return 0;
    const wasCheckedIn = tk.status === 'checked_in';
    tk.status = 'refunded';
    tk.refundedAtMs = nowMs;
    tk.refundReason = cleanText(reason, kind === 'cancel_refund' ? 'event_cancelled' : 'requested');

    const tier = ev.tiers.get(tk.tierId);
    if (tier) {
      tier.activeCount = Math.max(0, tier.activeCount - 1);
      tier.refundedCount += 1;
    }
    if (wasCheckedIn) {
      ev.checkedInCount = Math.max(0, ev.checkedInCount - 1);
    } else {
      ev.issuedActiveCount = Math.max(0, ev.issuedActiveCount - 1);
    }
    ev.refundedCount += 1;

    ev.escrowed -= tk.price;
    ev.refunded += tk.price;
    globalEscrowed -= tk.price;
    globalRefunded += tk.price;

    recordLedger({
      eventId: ev.eventId,
      ticketId: tk.ticketId,
      serial: tk.serial,
      kind,
      amount: tk.price,
      actorId,
      note: tk.refundReason,
      event: ev,
    });
    return tk.price;
  }

  function refundTicket(ticketRef, refundOpts = {}) {
    if (refundOpts !== undefined && (!isPlainObject(refundOpts) || hasForbiddenOwnKey(refundOpts))) {
      return fail('invalid_options');
    }
    readClock(refundOpts?.nowMs);

    const tk = resolveTicket(ticketRef);
    if (!tk) return fail('ticket_not_found');
    const ev = events.get(tk.eventId);
    if (!ev) return fail('event_not_found');
    if (tk.status === 'refunded') {
      return fail('already_refunded', { ticketId: tk.ticketId, serial: tk.serial });
    }
    if (tk.status === 'checked_in') {
      return fail('ticket_already_checked_in', { ticketId: tk.ticketId, serial: tk.serial });
    }
    if (ev.status === 'settled') {
      return fail('event_already_settled');
    }
    if (ev.escrowed < tk.price || globalEscrowed < tk.price) {
      return fail('insufficient_escrow');
    }

    const amount = applyTicketRefund(
      ev,
      tk,
      'refund',
      refundOpts?.reason ?? 'holder_refund',
      refundOpts?.actorId ?? tk.holderId,
    );
    notify();

    return Object.freeze({
      ok: true,
      ticketId: tk.ticketId,
      serial: tk.serial,
      eventId: ev.eventId,
      refundedAmount: amount,
      status: 'refunded',
      snapshot: buildSnapshot(),
    });
  }

  function cancelEvent(eventId, cancelOpts = {}) {
    if (!isSafeKey(eventId)) return fail('invalid_event_id');
    if (cancelOpts !== undefined && (!isPlainObject(cancelOpts) || hasForbiddenOwnKey(cancelOpts))) {
      return fail('invalid_options');
    }
    const ev = events.get(eventId);
    if (!ev) return fail('event_not_found');
    if (ev.status === 'settled') return fail('event_already_settled');
    if (ev.status === 'cancelled') return fail('event_already_cancelled');

    readClock(cancelOpts?.nowMs);
    const reason = cleanText(cancelOpts?.reason, 'event_cancelled');
    const actorId = cancelOpts?.actorId ?? ev.organizerId;

    ev.status = 'cancelled';
    ev.cancelledAtMs = nowMs;

    let refundedCount = 0;
    let refundedAmount = 0;
    for (let i = 0; i < ev.ticketIds.length; i += 1) {
      const tk = tickets.get(ev.ticketIds[i]);
      if (!tk || tk.status === 'refunded') continue;
      refundedAmount += applyTicketRefund(ev, tk, 'cancel_refund', reason, actorId);
      refundedCount += 1;
    }

    if (refundedCount === 0) {
      recordLedger({
        eventId: ev.eventId,
        kind: 'cancel_refund',
        amount: 0,
        actorId,
        note: reason,
        event: ev,
      });
    }
    notify();

    return Object.freeze({
      ok: true,
      eventId: ev.eventId,
      status: 'cancelled',
      refundedCount,
      refundedAmount,
      snapshot: buildSnapshot(),
    });
  }

  function settlePayout(eventId, settleOpts = {}) {
    if (!isSafeKey(eventId)) return fail('invalid_event_id');
    if (settleOpts !== undefined && (!isPlainObject(settleOpts) || hasForbiddenOwnKey(settleOpts))) {
      return fail('invalid_options');
    }
    const ev = events.get(eventId);
    if (!ev) return fail('event_not_found');
    if (ev.status === 'settled') return fail('event_already_settled');
    if (ev.status === 'cancelled') return fail('event_cancelled');
    if (ev.status !== 'ended') {
      return fail('event_not_ended', { status: ev.status });
    }

    readClock(settleOpts?.nowMs);
    const payout = ev.escrowed;
    ev.escrowed = 0;
    ev.settled += payout;
    globalEscrowed -= payout;
    globalSettled += payout;

    ev.status = 'settled';
    ev.settledAtMs = nowMs;

    recordLedger({
      eventId: ev.eventId,
      kind: 'settle',
      amount: payout,
      actorId: settleOpts?.actorId ?? ev.organizerId,
      note: 'organizer_payout_settled',
      event: ev,
    });
    notify();

    return Object.freeze({
      ok: true,
      eventId: ev.eventId,
      status: 'settled',
      settledAmount: payout,
      organizerId: ev.organizerId,
      snapshot: buildSnapshot(),
    });
  }

  function tick(explicitNowMs) {
    const prev = nowMs;
    readClock(explicitNowMs);
    let endedCount = 0;
    for (const ev of events.values()) {
      if (
        ev.endAtMs !== null &&
        nowMs >= ev.endAtMs &&
        (ev.status === 'open' || ev.status === 'live')
      ) {
        const from = ev.status;
        ev.status = 'ended';
        endedCount += 1;
        recordLedger({
          eventId: ev.eventId,
          kind: 'status',
          amount: 0,
          actorId: 'system',
          note: `${from} -> ended (tick)`,
          event: ev,
        });
      }
    }
    if (nowMs !== prev || endedCount > 0) {
      notify();
    }
    return buildSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(listener) && subscribers.size >= maxSubscribers) {
      throw new RangeError('max_subscribers_reached');
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset() {
    nowMs = initialNowMs;
    eventSeq = 0;
    ticketSeq = 0;
    ledgerSeq = 0;
    ledgerDroppedCount = 0;
    globalGrossSales = 0;
    globalEscrowed = 0;
    globalRefunded = 0;
    globalSettled = 0;
    checkInAccepted = 0;
    checkInDuplicateRejected = 0;
    checkInInvalidRejected = 0;
    checkInRefundedRejected = 0;
    events.clear();
    tickets.clear();
    serialIndex.clear();
    ledger.length = 0;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    createEvent,
    setEventStatus,
    issueTicket,
    checkInTicket,
    refundTicket,
    cancelEvent,
    settlePayout,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

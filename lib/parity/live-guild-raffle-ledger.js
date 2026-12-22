// Live Guild Raffles, Treasury Drawings & Payout Ledger parity runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/ui-mediators-wave2.js (GuildRosterModel, SWG_GUILD_PERMISSIONS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (UI_MEDIATOR_MODEL_NAMES)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero node:* imports, zero Node globals, deterministic PRNG).

import { GuildRosterModel, SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { UI_MEDIATOR_MODEL_NAMES } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const BPS_DENOMINATOR = 10_000;
const BPS_DENOMINATOR_BIG = 10_000n;
const FNV1A_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;
const GUILD_ROSTER_INDEXED = UI_MEDIATOR_MODEL_NAMES.includes('GuildRosterModel');
const ALL_GUILD_PERMISSION_BITS = Object.values(SWG_GUILD_PERMISSIONS).reduce(
  (acc, bit) => acc | bit,
  0,
);

export const GUILD_RAFFLE_LIMITS = Object.freeze({
  maxRaffles: 64,
  maxRafflesCap: 256,
  maxTicketsPerRaffle: 1_000,
  maxTicketsPerRaffleCap: 10_000,
  maxPerPlayerDefault: 10,
  maxTicketPrice: 100_000_000,
  maxGuildCutBps: 5_000,
  defaultGuildCutBps: 1_000,
  maxLedgerEntries: 512,
  maxLedgerEntriesCap: 4_096,
  maxSubscribers: 64,
  defaultDurationMs: 3_600_000,
  minDurationMs: 1_000,
  maxDurationMs: 30 * 24 * 3_600_000,
  maxMembers: 1_000,
});

export const GUILD_RAFFLE_STATUSES = Object.freeze([
  'open',
  'drawn',
  'paid_out',
  'cancelled',
  'expired',
]);

export const GUILD_RAFFLE_TABS = Object.freeze([
  'active',
  'tickets',
  'ledger',
]);

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function normalizeKey(raw) {
  let str;
  if (typeof raw === 'string') {
    str = raw.trim();
  } else if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) return null;
    str = String(raw);
  } else if (typeof raw === 'bigint') {
    if (raw < 0n) return null;
    str = raw.toString();
  } else {
    return null;
  }
  if (!str || isForbiddenKey(str) || !SAFE_KEY_RE.test(str)) return null;
  return str;
}

function sanitizeText(input, maxLength = 80, fallback = '') {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return fallback;
  }
  const cleaned = String(input)
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function parsePositiveSafeInt(value, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (!Number.isSafeInteger(value) || value < 1 || value > max) return null;
  return value;
}

function parseNonNegSafeInt(value, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (!Number.isSafeInteger(value) || value < 0 || value > max) return null;
  return value;
}

function defaultClock() {
  return 0;
}

function fnv1a32(input) {
  const str = String(input);
  let hash = FNV1A_OFFSET_BASIS;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, FNV1A_PRIME);
  }
  return hash >>> 0;
}

function createMulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function drawUnbiasedIndex(seedHash, bound) {
  const UINT32_RANGE = 0x100000000;
  const limit = UINT32_RANGE - (UINT32_RANGE % bound);
  const nextUint32 = createMulberry32(seedHash);
  let drawRoll = nextUint32();
  while (drawRoll >= limit) {
    drawRoll = nextUint32();
  }
  return { drawRoll, index: drawRoll % bound };
}

function computePotSplit(totalPot, guildCutBps) {
  const potBig = BigInt(totalPot);
  const bpsBig = BigInt(guildCutBps);
  const guildCutBig = (potBig * bpsBig) / BPS_DENOMINATOR_BIG;
  const prizePoolBig = potBig - guildCutBig;
  return {
    guildCut: Number(guildCutBig),
    prizePool: Number(prizePoolBig),
  };
}

function resolveGuildCutBps(raw) {
  if (raw.guildCutBps !== undefined) {
    const bps = parseNonNegSafeInt(raw.guildCutBps, GUILD_RAFFLE_LIMITS.maxGuildCutBps);
    if (bps === null) {
      return { ok: false, error: `guildCutBps must be an integer 0..${GUILD_RAFFLE_LIMITS.maxGuildCutBps}` };
    }
    return { ok: true, bps };
  }
  if (raw.guildCutPct !== undefined) {
    if (typeof raw.guildCutPct !== 'number' || !Number.isFinite(raw.guildCutPct)) {
      return { ok: false, error: 'guildCutPct must be a finite number' };
    }
    if (raw.guildCutPct < 0 || raw.guildCutPct > GUILD_RAFFLE_LIMITS.maxGuildCutBps / 100) {
      return { ok: false, error: `guildCutPct must be 0..${GUILD_RAFFLE_LIMITS.maxGuildCutBps / 100}` };
    }
    return { ok: true, bps: Math.round(raw.guildCutPct * 100) };
  }
  return { ok: true, bps: GUILD_RAFFLE_LIMITS.defaultGuildCutBps };
}

function normalizeSeedInput(seed) {
  if (seed === undefined || seed === null) {
    return { ok: true, explicit: false, value: null };
  }
  if (typeof seed === 'string') {
    const trimmed = seed.trim();
    if (isForbiddenKey(trimmed)) {
      return { ok: false, code: 'forbidden_key', error: 'Seed must not be a forbidden key' };
    }
    const clean = sanitizeText(trimmed, 128, '');
    if (!clean) {
      return { ok: false, code: 'invalid_seed', error: 'Seed string must not be empty' };
    }
    return { ok: true, explicit: true, value: clean };
  }
  if (typeof seed === 'number') {
    if (!Number.isFinite(seed)) {
      return { ok: false, code: 'invalid_seed', error: 'Seed number must be finite' };
    }
    return { ok: true, explicit: true, value: String(seed) };
  }
  if (typeof seed === 'bigint') {
    return { ok: true, explicit: true, value: seed.toString() };
  }
  return { ok: false, code: 'invalid_seed', error: 'Seed must be a string, finite number, or bigint' };
}

function buildBuyerAggregates(tickets) {
  const map = new Map();
  for (let i = 0; i < tickets.length; i += 1) {
    const t = tickets[i];
    const existing = map.get(t.buyerId);
    if (existing) {
      existing.ticketCount += 1;
      existing.amount += t.pricePaid;
    } else {
      map.set(t.buyerId, {
        buyerId: t.buyerId,
        ticketCount: 1,
        amount: t.pricePaid,
      });
    }
  }
  return [...map.values()].sort((a, b) => a.buyerId.localeCompare(b.buyerId));
}

export function createGuildRaffleLedgerRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.nowMs === 'function' ? options.nowMs : defaultClock;
  const guildName = sanitizeText(options.guildName ?? 'Guild Treasury', 64, 'Guild Treasury');
  const requireRosterMember = Boolean(options.requireRosterMember);
  const maxRaffles = clampInt(options.maxRaffles, GUILD_RAFFLE_LIMITS.maxRaffles, 1, GUILD_RAFFLE_LIMITS.maxRafflesCap);
  const maxTicketsPerRaffle = clampInt(
    options.maxTicketsPerRaffle,
    GUILD_RAFFLE_LIMITS.maxTicketsPerRaffle,
    1,
    GUILD_RAFFLE_LIMITS.maxTicketsPerRaffleCap,
  );
  const maxLedgerEntries = clampInt(
    options.maxLedgerEntries,
    GUILD_RAFFLE_LIMITS.maxLedgerEntries,
    16,
    GUILD_RAFFLE_LIMITS.maxLedgerEntriesCap,
  );
  const maxSubscribers = clampInt(options.maxSubscribers, GUILD_RAFFLE_LIMITS.maxSubscribers, 1, 256);

  const roster = new GuildRosterModel({ maxMembers: GUILD_RAFFLE_LIMITS.maxMembers });
  const raffles = new Map();
  const ledger = [];
  const subscribers = new Set();

  let raffleSeq = 0;
  let ledgerSeq = 0;
  let totalLedgerCount = 0;
  let lastNowMs = 0;

  // Conservation accumulators (exact integers)
  let grossCollected = 0;
  let escrowedPot = 0;
  let prizesPaidOut = 0;
  let guildCutCollected = 0;
  let refundsIssued = 0;

  function seedInitialMembers() {
    if (!Array.isArray(options.members)) return;
    for (let i = 0; i < options.members.length; i += 1) {
      const m = options.members[i];
      if (!isPlainObject(m) || hasForbiddenOwnKey(m)) continue;
      const key = normalizeKey(m.key ?? m.id);
      if (!key) continue;
      roster.upsertMember({
        key,
        name: sanitizeText(m.name ?? key, 48, key),
        title: sanitizeText(m.title ?? '', 48, ''),
        profession: sanitizeText(m.profession ?? '', 32, ''),
        rank: typeof m.rank === 'number' && Number.isFinite(m.rank) ? Math.trunc(m.rank) : 0,
        permissions: typeof m.permissions === 'number' && Number.isFinite(m.permissions)
          ? (Math.trunc(m.permissions) & ALL_GUILD_PERMISSION_BITS)
          : 0,
        online: Boolean(m.online),
        level: typeof m.level === 'number' && Number.isFinite(m.level) ? Math.trunc(m.level) : 1,
        lastSeenMs: typeof m.lastSeenMs === 'number' && Number.isFinite(m.lastSeenMs) ? m.lastSeenMs : 0,
      });
    }
  }

  seedInitialMembers();

  function readNow() {
    const raw = clockFn();
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
      return lastNowMs;
    }
    const ts = Math.trunc(raw);
    if (ts < lastNowMs) {
      return lastNowMs;
    }
    lastNowMs = ts;
    return ts;
  }

  function findOldestTerminalRaffleId() {
    let evictId = null;
    let evictTs = Infinity;
    for (const [existingId, existing] of raffles.entries()) {
      if (
        existing.status === 'paid_out'
        || existing.status === 'cancelled'
        || existing.status === 'expired'
      ) {
        const ts = existing.paidOutAtMs ?? existing.cancelledAtMs ?? existing.expiredAtMs ?? existing.createdAtMs;
        if (ts < evictTs) {
          evictTs = ts;
          evictId = existingId;
        }
      }
    }
    return evictId;
  }

  function ensureRosterMember(key, name, atMs) {
    const existing = roster.getMember(key);
    if (existing) return existing;
    return roster.upsertMember({
      key,
      name: sanitizeText(name ?? key, 48, key),
      online: true,
      lastSeenMs: atMs,
    });
  }

  function appendLedger(entry) {
    ledgerSeq += 1;
    totalLedgerCount += 1;
    const record = deepFreeze({
      id: `led_${ledgerSeq}`,
      seq: ledgerSeq,
      type: entry.type,
      raffleId: entry.raffleId,
      raffleTitle: entry.raffleTitle,
      actorId: entry.actorId,
      recipientId: entry.recipientId,
      amount: entry.amount,
      guildCut: entry.guildCut ?? 0,
      ticketCount: entry.ticketCount ?? 0,
      winningTicketNumber: entry.winningTicketNumber ?? null,
      seedHash: entry.seedHash ?? null,
      drawRoll: entry.drawRoll ?? null,
      atMs: entry.atMs,
      note: sanitizeText(entry.note ?? '', 120, ''),
    });
    ledger.push(record);
    if (ledger.length > maxLedgerEntries) {
      ledger.splice(0, ledger.length - maxLedgerEntries);
    }
    return record;
  }

  function expireOpenRafflesAt(nowMs) {
    const expiredIds = [];
    for (const raffle of raffles.values()) {
      if (raffle.status !== 'open') continue;
      if (raffle.expiresAtMs > nowMs) continue;

      raffle.status = 'expired';
      raffle.expiredAtMs = nowMs;

      const buyerSummaries = buildBuyerAggregates(raffle.tickets);
      const refundTotal = raffle.totalPot;
      raffle.refunds = buyerSummaries;
      raffle.refundedTotal = refundTotal;

      if (refundTotal > 0) {
        escrowedPot -= refundTotal;
        refundsIssued += refundTotal;
        for (let i = 0; i < buyerSummaries.length; i += 1) {
          const b = buyerSummaries[i];
          appendLedger({
            type: 'refund',
            raffleId: raffle.id,
            raffleTitle: raffle.title,
            actorId: 'treasury',
            recipientId: b.buyerId,
            amount: b.amount,
            ticketCount: b.ticketCount,
            atMs: nowMs,
            note: `Expired raffle refund (${b.ticketCount} ticket${b.ticketCount === 1 ? '' : 's'})`,
          });
        }
      }

      appendLedger({
        type: 'expire',
        raffleId: raffle.id,
        raffleTitle: raffle.title,
        actorId: 'system',
        recipientId: 'treasury',
        amount: refundTotal,
        ticketCount: raffle.tickets.length,
        atMs: nowMs,
        note: refundTotal > 0 ? 'Raffle expired; buyer refunds logged' : 'Raffle expired with no tickets sold',
      });

      expiredIds.push(raffle.id);
    }
    return expiredIds;
  }

  function formatRaffleSnapshot(raffle, effectiveNow) {
    const ticketsSold = raffle.tickets.length;
    const isRefundedState = raffle.status === 'cancelled' || raffle.status === 'expired';
    const split = isRefundedState
      ? { guildCut: 0, prizePool: 0 }
      : computePotSplit(raffle.totalPot, raffle.guildCutBps);
    const buyers = buildBuyerAggregates(raffle.tickets);
    const remainingMs = raffle.status === 'open'
      ? Math.max(0, raffle.expiresAtMs - effectiveNow)
      : 0;
    const potConserved = split.guildCut + split.prizePool + raffle.refundedTotal === raffle.totalPot;

    return {
      id: raffle.id,
      title: raffle.title,
      prizeLabel: raffle.prizeLabel,
      hostId: raffle.hostId,
      status: raffle.status,
      ticketPrice: raffle.ticketPrice,
      ticketCap: raffle.ticketCap,
      perPlayerLimit: raffle.perPlayerLimit,
      guildCutBps: raffle.guildCutBps,
      guildCutPct: raffle.guildCutBps / 100,
      ticketsSold,
      ticketsRemaining: Math.max(0, raffle.ticketCap - ticketsSold),
      totalPot: raffle.totalPot,
      guildCut: split.guildCut,
      prizePool: split.prizePool,
      refundedTotal: raffle.refundedTotal,
      payoutTotal: raffle.payoutTotal,
      potConserved,
      createdAtMs: raffle.createdAtMs,
      expiresAtMs: raffle.expiresAtMs,
      remainingMs,
      isExpired: raffle.status === 'expired' || (raffle.status === 'open' && raffle.expiresAtMs <= effectiveNow),
      drawnAtMs: raffle.drawnAtMs,
      paidOutAtMs: raffle.paidOutAtMs,
      cancelledAtMs: raffle.cancelledAtMs,
      expiredAtMs: raffle.expiredAtMs,
      winnerId: raffle.winnerId,
      winningTicketNumber: raffle.winningTicketNumber,
      drawSeedHash: raffle.drawSeedHash,
      drawRoll: raffle.drawRoll,
      buyers: buyers.map((b) => ({
        buyerId: b.buyerId,
        ticketCount: b.ticketCount,
        amount: b.amount,
      })),
      tickets: raffle.tickets.map((t) => ({
        ticketNumber: t.ticketNumber,
        buyerId: t.buyerId,
        pricePaid: t.pricePaid,
        purchasedAtMs: t.purchasedAtMs,
      })),
      refunds: raffle.refunds.map((r) => ({
        buyerId: r.buyerId,
        ticketCount: r.ticketCount,
        amount: r.amount,
      })),
    };
  }

  function buildSnapshot(nowOverride) {
    const effectiveNow = (
      typeof nowOverride === 'number' && Number.isFinite(nowOverride) && nowOverride >= 0
        ? Math.trunc(nowOverride)
        : readNow()
    );
    const raffleList = [];
    const counts = {
      total: raffles.size,
      open: 0,
      drawn: 0,
      paidOut: 0,
      cancelled: 0,
      expired: 0,
    };

    for (const raffle of raffles.values()) {
      const snap = formatRaffleSnapshot(raffle, effectiveNow);
      raffleList.push(snap);
      if (snap.status === 'open') counts.open += 1;
      else if (snap.status === 'drawn') counts.drawn += 1;
      else if (snap.status === 'paid_out') counts.paidOut += 1;
      else if (snap.status === 'cancelled') counts.cancelled += 1;
      else if (snap.status === 'expired') counts.expired += 1;
    }

    const members = roster.query({ sortBy: 'name', sortDir: 'asc' });
    const conserved = (escrowedPot + prizesPaidOut + guildCutCollected + refundsIssued) === grossCollected;

    return deepFreeze({
      nowMs: effectiveNow,
      guildName,
      modelIndexed: GUILD_ROSTER_INDEXED,
      rosterCount: members.length,
      counts,
      treasury: {
        grossCollected,
        escrowedPot,
        prizesPaidOut,
        guildCutCollected,
        refundsIssued,
        conserved,
      },
      raffles: raffleList,
      ledger: ledger.slice(),
      ledgerTruncated: totalLedgerCount > ledger.length,
      totalLedgerCount,
      members,
      limits: GUILD_RAFFLE_LIMITS,
    });
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function createRaffle(raw) {
    if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
      return fail('invalid_raffle', 'Raffle payload must be a plain object without forbidden keys');
    }
    const now = readNow();
    const expiredIds = expireOpenRafflesAt(now);

    let evictId = null;
    if (raffles.size >= maxRaffles) {
      evictId = findOldestTerminalRaffleId();
      if (evictId === null) {
        if (expiredIds.length > 0) emit();
        return fail('raffle_cap_reached', `Maximum raffle limit (${maxRaffles}) reached`);
      }
    }

    let id;
    if (raw.id !== undefined && raw.id !== null) {
      if (isForbiddenKey(String(raw.id).trim())) {
        if (expiredIds.length > 0) emit();
        return fail('forbidden_key', 'Raffle id must not be a forbidden key');
      }
      id = normalizeKey(raw.id);
      if (!id) {
        if (expiredIds.length > 0) emit();
        return fail('invalid_id', 'Raffle id must match SAFE_KEY_RE');
      }
    } else {
      raffleSeq += 1;
      id = `raffle_${raffleSeq}`;
      while (raffles.has(id)) {
        raffleSeq += 1;
        id = `raffle_${raffleSeq}`;
      }
    }

    if (raffles.has(id)) {
      if (expiredIds.length > 0) emit();
      return fail('duplicate_raffle', `Raffle "${id}" already exists`);
    }

    const hostIdRaw = raw.hostId ?? 'guild_officer';
    if (typeof hostIdRaw === 'string' && isForbiddenKey(hostIdRaw.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'hostId must not be a forbidden key');
    }
    const hostId = normalizeKey(hostIdRaw);
    if (!hostId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_host', 'hostId must match SAFE_KEY_RE');
    }
    if (requireRosterMember && !roster.getMember(hostId)) {
      if (expiredIds.length > 0) emit();
      return fail('host_not_in_roster', `Host "${hostId}" is not in the guild roster`);
    }

    const title = sanitizeText(raw.title, 80, '');
    if (!title) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_title', 'Raffle title is required');
    }
    const prizeLabel = sanitizeText(raw.prizeLabel ?? raw.prize ?? 'Treasury Pot', 80, 'Treasury Pot');

    const ticketPrice = parsePositiveSafeInt(raw.ticketPrice, GUILD_RAFFLE_LIMITS.maxTicketPrice);
    if (ticketPrice === null) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_price', `ticketPrice must be an integer 1..${GUILD_RAFFLE_LIMITS.maxTicketPrice}`);
    }

    const ticketCap = parsePositiveSafeInt(raw.ticketCap, maxTicketsPerRaffle);
    if (ticketCap === null) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_ticket_cap', `ticketCap must be an integer 1..${maxTicketsPerRaffle}`);
    }

    const defaultLimit = Math.min(GUILD_RAFFLE_LIMITS.maxPerPlayerDefault, ticketCap);
    const perPlayerLimit = raw.perPlayerLimit === undefined
      ? defaultLimit
      : parsePositiveSafeInt(raw.perPlayerLimit, ticketCap);
    if (perPlayerLimit === null) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_player_limit', `perPlayerLimit must be an integer 1..${ticketCap}`);
    }

    const cutResult = resolveGuildCutBps(raw);
    if (!cutResult.ok) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_guild_cut', cutResult.error);
    }

    let expiresAtMs;
    if (raw.expiresAtMs !== undefined) {
      if (typeof raw.expiresAtMs !== 'number' || !Number.isFinite(raw.expiresAtMs) || raw.expiresAtMs <= now) {
        if (expiredIds.length > 0) emit();
        return fail('invalid_expiry', 'expiresAtMs must be a finite timestamp in the future');
      }
      expiresAtMs = Math.trunc(raw.expiresAtMs);
    } else {
      const durationMs = raw.durationMs === undefined
        ? GUILD_RAFFLE_LIMITS.defaultDurationMs
        : raw.durationMs;
      if (
        typeof durationMs !== 'number'
        || !Number.isFinite(durationMs)
        || durationMs < GUILD_RAFFLE_LIMITS.minDurationMs
        || durationMs > GUILD_RAFFLE_LIMITS.maxDurationMs
      ) {
        if (expiredIds.length > 0) emit();
        return fail(
          'invalid_duration',
          `durationMs must be ${GUILD_RAFFLE_LIMITS.minDurationMs}..${GUILD_RAFFLE_LIMITS.maxDurationMs}`,
        );
      }
      expiresAtMs = now + Math.trunc(durationMs);
    }

    ensureRosterMember(hostId, raw.hostName ?? hostId, now);

    const raffle = {
      id,
      title,
      prizeLabel,
      hostId,
      status: 'open',
      ticketPrice,
      ticketCap,
      perPlayerLimit,
      guildCutBps: cutResult.bps,
      tickets: [],
      buyerCounts: new Map(),
      totalPot: 0,
      refundedTotal: 0,
      payoutTotal: 0,
      refunds: [],
      createdAtMs: now,
      expiresAtMs,
      drawnAtMs: null,
      paidOutAtMs: null,
      cancelledAtMs: null,
      expiredAtMs: null,
      winnerId: null,
      winningTicketNumber: null,
      drawSeedHash: null,
      drawRoll: null,
    };

    if (evictId !== null) {
      raffles.delete(evictId);
    }
    raffles.set(id, raffle);
    const snap = deepFreeze(formatRaffleSnapshot(raffle, now));
    emit();
    return ok({ raffle: snap });
  }

  function buyTickets(raffleId, buyerId, count) {
    const now = readNow();
    const expiredIds = expireOpenRafflesAt(now);

    if (typeof raffleId === 'string' && isForbiddenKey(raffleId.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'raffleId must not be a forbidden key');
    }
    const rId = normalizeKey(raffleId);
    if (!rId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_raffle_id', 'raffleId must match SAFE_KEY_RE');
    }

    if (typeof buyerId === 'string' && isForbiddenKey(buyerId.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'buyerId must not be a forbidden key');
    }
    const bId = normalizeKey(buyerId);
    if (!bId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_buyer_id', 'buyerId must match SAFE_KEY_RE');
    }

    const qty = parsePositiveSafeInt(count, maxTicketsPerRaffle);
    if (qty === null) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_count', `count must be a positive integer 1..${maxTicketsPerRaffle}`);
    }

    const raffle = raffles.get(rId);
    if (!raffle) {
      if (expiredIds.length > 0) emit();
      return fail('raffle_not_found', `Raffle "${rId}" not found`);
    }
    if (raffle.status !== 'open') {
      if (expiredIds.length > 0) emit();
      return fail('invalid_status', `Cannot buy tickets while raffle is "${raffle.status}"`);
    }
    if (requireRosterMember && !roster.getMember(bId)) {
      if (expiredIds.length > 0) emit();
      return fail('buyer_not_in_roster', `Buyer "${bId}" is not in the guild roster`);
    }

    if (raffle.tickets.length + qty > raffle.ticketCap) {
      if (expiredIds.length > 0) emit();
      return fail(
        'ticket_cap_exceeded',
        `Purchase exceeds ticket cap (${raffle.tickets.length}/${raffle.ticketCap})`,
      );
    }

    const owned = raffle.buyerCounts.get(bId) ?? 0;
    if (owned + qty > raffle.perPlayerLimit) {
      if (expiredIds.length > 0) emit();
      return fail(
        'player_limit_exceeded',
        `Purchase exceeds per-player limit (${owned}/${raffle.perPlayerLimit})`,
      );
    }

    const costBig = BigInt(qty) * BigInt(raffle.ticketPrice);
    if (costBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      if (expiredIds.length > 0) emit();
      return fail('pot_overflow', 'Ticket cost exceeds safe integer range');
    }
    const cost = Number(costBig);
    if (
      raffle.totalPot + cost > Number.MAX_SAFE_INTEGER
      || grossCollected + cost > Number.MAX_SAFE_INTEGER
      || escrowedPot + cost > Number.MAX_SAFE_INTEGER
    ) {
      if (expiredIds.length > 0) emit();
      return fail('pot_overflow', 'Pot total exceeds safe integer range');
    }

    ensureRosterMember(bId, bId, now);

    const startNumber = raffle.tickets.length + 1;
    for (let i = 0; i < qty; i += 1) {
      raffle.tickets.push({
        ticketNumber: startNumber + i,
        buyerId: bId,
        pricePaid: raffle.ticketPrice,
        purchasedAtMs: now,
      });
    }
    raffle.buyerCounts.set(bId, owned + qty);
    raffle.totalPot += cost;
    grossCollected += cost;
    escrowedPot += cost;

    appendLedger({
      type: 'ticket_purchase',
      raffleId: raffle.id,
      raffleTitle: raffle.title,
      actorId: bId,
      recipientId: 'treasury',
      amount: cost,
      ticketCount: qty,
      atMs: now,
      note: `Purchased ${qty} ticket${qty === 1 ? '' : 's'} (#${startNumber}${qty > 1 ? `-#${startNumber + qty - 1}` : ''})`,
    });

    const snap = deepFreeze(formatRaffleSnapshot(raffle, now));
    emit();
    return ok({
      raffle: snap,
      cost,
      ticketsOwned: owned + qty,
    });
  }

  function drawWinner(raffleId, seed) {
    const now = readNow();
    const expiredIds = expireOpenRafflesAt(now);

    if (typeof raffleId === 'string' && isForbiddenKey(raffleId.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'raffleId must not be a forbidden key');
    }
    const rId = normalizeKey(raffleId);
    if (!rId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_raffle_id', 'raffleId must match SAFE_KEY_RE');
    }

    const seedNorm = normalizeSeedInput(seed);
    if (!seedNorm.ok) {
      if (expiredIds.length > 0) emit();
      return fail(seedNorm.code, seedNorm.error);
    }

    const raffle = raffles.get(rId);
    if (!raffle) {
      if (expiredIds.length > 0) emit();
      return fail('raffle_not_found', `Raffle "${rId}" not found`);
    }
    if (raffle.status !== 'open') {
      if (expiredIds.length > 0) emit();
      return fail('invalid_status', `Cannot draw winner while raffle is "${raffle.status}"`);
    }
    if (raffle.tickets.length === 0) {
      if (expiredIds.length > 0) emit();
      return fail('no_tickets_sold', 'Cannot draw winner with zero tickets sold');
    }

    const ticketDigest = raffle.tickets.map((t) => `${t.buyerId}#${t.ticketNumber}`).join(',');
    const seedMaterial = seedNorm.explicit
      ? `${raffle.id}:${seedNorm.value}:${raffle.tickets.length}:${raffle.totalPot}`
      : `${raffle.id}:${raffle.createdAtMs}:${now}:${raffle.tickets.length}:${raffle.totalPot}:${ticketDigest}`;
    const seedHash = fnv1a32(seedMaterial);
    const { drawRoll, index: winningIndex } = drawUnbiasedIndex(seedHash, raffle.tickets.length);
    const winningTicket = raffle.tickets[winningIndex];
    const split = computePotSplit(raffle.totalPot, raffle.guildCutBps);

    raffle.status = 'drawn';
    raffle.drawnAtMs = now;
    raffle.winnerId = winningTicket.buyerId;
    raffle.winningTicketNumber = winningTicket.ticketNumber;
    raffle.drawSeedHash = seedHash;
    raffle.drawRoll = drawRoll;

    appendLedger({
      type: 'draw',
      raffleId: raffle.id,
      raffleTitle: raffle.title,
      actorId: raffle.hostId,
      recipientId: winningTicket.buyerId,
      amount: split.prizePool,
      guildCut: split.guildCut,
      ticketCount: raffle.tickets.length,
      winningTicketNumber: winningTicket.ticketNumber,
      seedHash,
      drawRoll,
      atMs: now,
      note: `Drew ticket #${winningTicket.ticketNumber} (${winningTicket.buyerId})`,
    });

    const snap = deepFreeze(formatRaffleSnapshot(raffle, now));
    emit();
    return ok({
      raffle: snap,
      winnerId: winningTicket.buyerId,
      winningTicketNumber: winningTicket.ticketNumber,
      prizePool: split.prizePool,
      guildCut: split.guildCut,
      seedHash,
      drawRoll,
    });
  }

  function cancelRaffle(raffleId) {
    const now = readNow();
    const expiredIds = expireOpenRafflesAt(now);

    if (typeof raffleId === 'string' && isForbiddenKey(raffleId.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'raffleId must not be a forbidden key');
    }
    const rId = normalizeKey(raffleId);
    if (!rId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_raffle_id', 'raffleId must match SAFE_KEY_RE');
    }

    const raffle = raffles.get(rId);
    if (!raffle) {
      if (expiredIds.length > 0) emit();
      return fail('raffle_not_found', `Raffle "${rId}" not found`);
    }
    if (raffle.status !== 'open') {
      if (expiredIds.length > 0) emit();
      return fail('invalid_status', `Cannot cancel raffle while status is "${raffle.status}"`);
    }

    const buyerSummaries = buildBuyerAggregates(raffle.tickets);
    const refundTotal = raffle.totalPot;
    raffle.status = 'cancelled';
    raffle.cancelledAtMs = now;
    raffle.refunds = buyerSummaries;
    raffle.refundedTotal = refundTotal;

    if (refundTotal > 0) {
      escrowedPot -= refundTotal;
      refundsIssued += refundTotal;
      for (let i = 0; i < buyerSummaries.length; i += 1) {
        const b = buyerSummaries[i];
        appendLedger({
          type: 'refund',
          raffleId: raffle.id,
          raffleTitle: raffle.title,
          actorId: 'treasury',
          recipientId: b.buyerId,
          amount: b.amount,
          ticketCount: b.ticketCount,
          atMs: now,
          note: `Cancelled raffle refund (${b.ticketCount} ticket${b.ticketCount === 1 ? '' : 's'})`,
        });
      }
    }

    const snap = deepFreeze(formatRaffleSnapshot(raffle, now));
    emit();
    return ok({
      raffle: snap,
      refundedTotal: refundTotal,
      refunds: deepFreeze(buyerSummaries.map((b) => ({ ...b }))),
    });
  }

  function recordPayout(raffleId) {
    const now = readNow();
    const expiredIds = expireOpenRafflesAt(now);

    if (typeof raffleId === 'string' && isForbiddenKey(raffleId.trim())) {
      if (expiredIds.length > 0) emit();
      return fail('forbidden_key', 'raffleId must not be a forbidden key');
    }
    const rId = normalizeKey(raffleId);
    if (!rId) {
      if (expiredIds.length > 0) emit();
      return fail('invalid_raffle_id', 'raffleId must match SAFE_KEY_RE');
    }

    const raffle = raffles.get(rId);
    if (!raffle) {
      if (expiredIds.length > 0) emit();
      return fail('raffle_not_found', `Raffle "${rId}" not found`);
    }
    if (raffle.status !== 'drawn') {
      if (expiredIds.length > 0) emit();
      return fail('invalid_status', `Cannot record payout while raffle is "${raffle.status}"`);
    }

    const split = computePotSplit(raffle.totalPot, raffle.guildCutBps);
    raffle.status = 'paid_out';
    raffle.paidOutAtMs = now;
    raffle.payoutTotal = split.prizePool;

    escrowedPot -= raffle.totalPot;
    prizesPaidOut += split.prizePool;
    guildCutCollected += split.guildCut;

    appendLedger({
      type: 'payout',
      raffleId: raffle.id,
      raffleTitle: raffle.title,
      actorId: 'treasury',
      recipientId: raffle.winnerId,
      amount: split.prizePool,
      guildCut: split.guildCut,
      winningTicketNumber: raffle.winningTicketNumber,
      atMs: now,
      note: `Prize payout to ${raffle.winnerId} (ticket #${raffle.winningTicketNumber})`,
    });

    if (split.guildCut > 0) {
      appendLedger({
        type: 'guild_cut',
        raffleId: raffle.id,
        raffleTitle: raffle.title,
        actorId: 'treasury',
        recipientId: 'guild_treasury',
        amount: split.guildCut,
        atMs: now,
        note: `Guild treasury fee (${(raffle.guildCutBps / 100).toFixed(2)}%)`,
      });
    }

    const snap = deepFreeze(formatRaffleSnapshot(raffle, now));
    emit();
    return ok({
      raffle: snap,
      winnerId: raffle.winnerId,
      prizePool: split.prizePool,
      guildCut: split.guildCut,
    });
  }

  function tick(nowMs) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs < 0) {
      return fail('invalid_timestamp', 'nowMs must be a non-negative finite number');
    }
    const ts = Math.trunc(nowMs);
    if (ts > lastNowMs) lastNowMs = ts;
    const expiredIds = expireOpenRafflesAt(ts);
    if (expiredIds.length > 0) {
      emit();
    }
    return ok({
      nowMs: ts,
      expiredIds: Object.freeze(expiredIds),
      changed: expiredIds.length > 0,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
      throw new RangeError(`Maximum subscriber count (${maxSubscribers}) exceeded`);
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    raffles.clear();
    ledger.length = 0;
    raffleSeq = 0;
    ledgerSeq = 0;
    totalLedgerCount = 0;
    lastNowMs = 0;
    grossCollected = 0;
    escrowedPot = 0;
    prizesPaidOut = 0;
    guildCutCollected = 0;
    refundsIssued = 0;
    for (const member of roster.query()) {
      roster.removeMember(member.key);
    }
    seedInitialMembers();
    emit();
    return ok();
  }

  return Object.freeze({
    createRaffle,
    buyTickets,
    drawWinner,
    cancelRaffle,
    recordPayout,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

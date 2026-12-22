// Live Entertainer Performance, Band Sync & Cantina Venue runtime.
// Wired directly to SWG parity codecs and validation helpers in lib/parity/:
//   - lib/parity/combat-messages.js (parsePlayMusicMessage)
//   - lib/parity/controller-wave5.js (CONTROLLER_WAVE5_CODES: CM_musicFlourish, CM_animationAction)
//   - lib/parity/index.js (parseParityMessage, parseParityControllerPayload)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//
// Pure, zero-host-path ESM (zero node:* imports, zero Node globals, zero credentials).
// Deterministic when callers supply opts.clock or explicit nowMs arguments.

import { opcode, Reader, LoginError } from '../login.js';
import { parsePlayMusicMessage } from './combat-messages.js';
import { CONTROLLER_WAVE5_CODES } from './controller-wave5.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const ENTERTAINER_BAND_LIMITS = Object.freeze({
  maxBandMembers: 16,
  maxListeners: 64,
  maxTips: 128,
  maxTipSenders: 256,
  maxSubscribers: 64,
  maxFlourishHistory: 32,
  maxTopTippers: 10,
  maxPerformanceNameLength: 64,
  maxVenueNameLength: 64,
  maxDisplayNameLength: 48,
  maxInstrumentLength: 40,
  maxAnimationLength: 64,
  flourishSlots: 8,
  defaultFlourishCooldownMs: 2500,
  defaultTickIntervalMs: 5000,
  defaultBuffStrengthPerTick: 12,
  defaultInspirationDurationPerTickSec: 30,
  defaultBuffMax: 1000,
  defaultInspirationMaxDurationSec: 3600,
  maxTicksPerCall: 120,
  maxTipAmount: 100_000_000,
  maxFlourishCombo: 8,
  minCooldownMs: 100,
  maxCooldownMs: 60_000,
  minTickIntervalMs: 250,
  maxTickIntervalMs: 60_000,
});

export const PERFORMANCE_TYPES = Object.freeze(['music', 'dance']);

export const SWG_MUSIC_PIECES = Object.freeze([
  'starwars1',
  'rock',
  'jazz',
  'blues',
  'ballad',
  'ceremonial',
  'folk',
  'funk',
  'starwars2',
  'starwars3',
  'western',
  'virtuoso',
  'waltz',
  'swing',
]);

export const SWG_DANCES = Object.freeze([
  'basic',
  'rhythmic',
  'footloose',
  'formal',
  'popular',
  'poplock',
  'poplock2',
  'lyrical',
  'lyrical2',
  'exotic',
  'exotic2',
  'exotic3',
  'exotic4',
  'theatrical',
  'theatrical2',
]);

export const SWG_INSTRUMENTS = Object.freeze([
  'slitherhorn',
  'fizzz',
  'fanfar',
  'kloo_horn',
  'mandoviol',
  'nalargon',
  'omnikit',
  'traz',
  'bandfill',
  'chindinkalu_horn',
  'vocals',
  'dancer',
]);

export const CANTINA_VENUES = Object.freeze([
  'mos_eisley_cantina',
  'coronet_cantina',
  'theed_cantina',
  'bestine_cantina',
  'moenia_cantina',
  'narmle_cantina',
  'tyrena_cantina',
  'eisley_guild_hall',
]);

const OBJ_CONTROLLER_OPCODE = opcode('ObjControllerMessage');
const PLAY_MUSIC_OPCODE = opcode('PlayMusicMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const CM_MUSIC_FLOURISH = CONTROLLER_WAVE5_CODES.CM_musicFlourish;
const CM_ANIMATION_ACTION = CONTROLLER_WAVE5_CODES.CM_animationAction;

const PERFORMANCE_TYPE_SET = new Set(PERFORMANCE_TYPES);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function defaultClock() {
  return 0;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toBound(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function sanitizeText(input, maxLength) {
  if (typeof input !== 'string') return '';
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const cap = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > cap ? cleaned.slice(0, cap) : cleaned;
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value.trim());
}

function normalizeKey(value) {
  if (typeof value === 'bigint') {
    const str = value.toString();
    return SAFE_KEY_RE.test(str) ? str : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeIdString(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || trimmed.length > 64) return null;
    return trimmed;
  }
  return null;
}

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  try {
    const backing = input.buffer;
    if (backing?.detached) throw new LoginError('protocol');
    return new Uint8Array(backing, input.byteOffset, input.byteLength);
  } catch {
    throw new LoginError('protocol');
  }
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function createEmptyFlourishSlots() {
  const slots = [];
  for (let slot = 1; slot <= ENTERTAINER_BAND_LIMITS.flourishSlots; slot += 1) {
    slots.push({
      slot,
      cooldownUntilMs: 0,
      lastTriggeredAtMs: null,
      uses: 0,
    });
  }
  return slots;
}

function createEmptyPerformance(sourceObjId = null) {
  return {
    active: false,
    type: null,
    name: '',
    startedAtMs: null,
    loop: true,
    playType: 0,
    sourceObjId,
    tempoBpm: 0,
    flourishCount: 0,
    lastFlourishAtMs: null,
    lastFlourishSlot: null,
    comboCount: 0,
    lastAnimationAction: '',
  };
}

function computeComboBonus(comboCount) {
  if (!Number.isInteger(comboCount) || comboCount <= 1) return 1;
  const steps = Math.min(ENTERTAINER_BAND_LIMITS.maxFlourishCombo - 1, comboCount - 1);
  return Math.round((1 + steps * 0.1) * 100) / 100;
}

function computeSyncBonus(syncedCount) {
  if (!Number.isInteger(syncedCount) || syncedCount <= 1) return 1;
  const extra = syncedCount - 1;
  return Math.round(Math.min(2, 1 + extra * 0.25) * 100) / 100;
}

export function createEntertainerBandRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultClock;

  const flourishCooldownMs = toBound(
    options.flourishCooldownMs,
    ENTERTAINER_BAND_LIMITS.defaultFlourishCooldownMs,
    ENTERTAINER_BAND_LIMITS.minCooldownMs,
    ENTERTAINER_BAND_LIMITS.maxCooldownMs,
  );
  const tickIntervalMs = toBound(
    options.tickIntervalMs,
    ENTERTAINER_BAND_LIMITS.defaultTickIntervalMs,
    ENTERTAINER_BAND_LIMITS.minTickIntervalMs,
    ENTERTAINER_BAND_LIMITS.maxTickIntervalMs,
  );
  const flourishComboWindowMs = Math.max(4000, flourishCooldownMs * 3);
  const buffStrengthPerTick = clamp(
    isFiniteNumber(options.buffStrengthPerTick)
      ? options.buffStrengthPerTick
      : ENTERTAINER_BAND_LIMITS.defaultBuffStrengthPerTick,
    0,
    10_000,
  );
  const inspirationDurationPerTickSec = clamp(
    isFiniteNumber(options.inspirationDurationPerTickSec)
      ? options.inspirationDurationPerTickSec
      : ENTERTAINER_BAND_LIMITS.defaultInspirationDurationPerTickSec,
    0,
    3600,
  );
  const buffMax = clamp(
    isFiniteNumber(options.buffMax) && options.buffMax > 0
      ? options.buffMax
      : ENTERTAINER_BAND_LIMITS.defaultBuffMax,
    1,
    1_000_000,
  );
  const inspirationMaxDurationSec = clamp(
    isFiniteNumber(options.inspirationMaxDurationSec) && options.inspirationMaxDurationSec > 0
      ? options.inspirationMaxDurationSec
      : ENTERTAINER_BAND_LIMITS.defaultInspirationMaxDurationSec,
    1,
    86_400,
  );
  const maxBandMembers = toBound(
    options.maxBandMembers,
    ENTERTAINER_BAND_LIMITS.maxBandMembers,
    1,
    64,
  );
  const maxListeners = toBound(
    options.maxListeners,
    ENTERTAINER_BAND_LIMITS.maxListeners,
    1,
    256,
  );
  const maxTips = toBound(
    options.maxTips,
    ENTERTAINER_BAND_LIMITS.maxTips,
    1,
    1024,
  );
  const maxTipSenders = toBound(
    options.maxTipSenders,
    ENTERTAINER_BAND_LIMITS.maxTipSenders,
    1,
    1024,
  );
  const maxSubscribers = toBound(
    options.maxSubscribers,
    ENTERTAINER_BAND_LIMITS.maxSubscribers,
    1,
    256,
  );

  const initialVenueRaw = sanitizeText(options.venue, ENTERTAINER_BAND_LIMITS.maxVenueNameLength);
  const venue = initialVenueRaw && !isForbiddenKey(initialVenueRaw)
    ? initialVenueRaw
    : CANTINA_VENUES[0];

  const initialLeaderId = options.leaderId !== undefined ? normalizeKey(options.leaderId) : null;

  const subscribers = new Set();

  let seq = 0;
  let tipSeq = 0;
  let flourishSeq = 0;
  let leaderId = initialLeaderId;
  let performance = createEmptyPerformance(leaderId);
  let flourishSlots = createEmptyFlourishSlots();
  let flourishHistory = [];
  let bandMembers = new Map();
  let listeners = new Map();
  let tipLedger = [];
  let tipTotalsBySender = new Map();
  let totalTips = 0;
  let tipCount = 0;
  let totalTicks = 0;
  let totalBuffPointsApplied = 0;
  let totalInspirationDurationSec = 0;
  let lastClockMs = resolveClock();
  let lastTickMs = lastClockMs;

  function resolveClock() {
    const raw = clockFn();
    return isFiniteNumber(raw) ? raw : lastClockMs ?? 0;
  }

  function advanceClock() {
    const now = resolveClock();
    if (isFiniteNumber(now) && now >= lastClockMs) {
      lastClockMs = now;
    }
    return lastClockMs;
  }

  function computeBandSummary() {
    let syncedCount = 0;
    const members = [];
    for (const member of bandMembers.values()) {
      const isMemberLeader = member.id === leaderId;
      if (member.synced && member.inRange) syncedCount += 1;
      members.push({
        id: member.id,
        name: member.name,
        instrument: member.instrument,
        isLeader: isMemberLeader,
        synced: member.synced,
        inRange: member.inRange,
        joinedAtMs: member.joinedAtMs,
        syncedAtMs: member.syncedAtMs,
        performanceName: member.synced && member.inRange && performance.active ? performance.name : '',
        performanceType: member.synced && member.inRange && performance.active ? performance.type : null,
      });
    }
    const memberCount = members.length;
    const syncRatio = memberCount > 0 ? Math.round((syncedCount / memberCount) * 1000) / 1000 : 0;
    const syncBonusMultiplier = computeSyncBonus(syncedCount);
    return {
      leaderId,
      members,
      memberCount,
      syncedCount,
      syncRatio,
      syncBonusMultiplier,
    };
  }

  function buildSnapshot(nowMs) {
    const evalNow = isFiniteNumber(nowMs) ? nowMs : resolveClock();
    const comboMultiplier = computeComboBonus(performance.comboCount);
    const band = computeBandSummary();

    const flourishes = flourishSlots.map((entry) => {
      const remainingMs = Math.max(0, entry.cooldownUntilMs - evalNow);
      return {
        slot: entry.slot,
        ready: remainingMs === 0,
        remainingMs,
        cooldownUntilMs: entry.cooldownUntilMs,
        lastTriggeredAtMs: entry.lastTriggeredAtMs,
        uses: entry.uses,
      };
    });

    const listenerList = [];
    for (const listener of listeners.values()) {
      listenerList.push({
        id: listener.id,
        name: listener.name,
        joinedAtMs: listener.joinedAtMs,
        inspirationProgress: listener.inspirationProgress,
        inspirationMax: listener.inspirationMax,
        inspirationDurationSec: listener.inspirationDurationSec,
        inspirationMaxDurationSec: listener.inspirationMaxDurationSec,
        ticksApplied: listener.ticksApplied,
        lastTickAtMs: listener.lastTickAtMs,
      });
    }

    const topTippers = [...tipTotalsBySender.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .slice(0, ENTERTAINER_BAND_LIMITS.maxTopTippers)
      .map(([from, total]) => ({ from, total }));

    const nextTickInMs = performance.active && listeners.size > 0
      ? Math.max(0, (lastTickMs + tickIntervalMs) - evalNow)
      : tickIntervalMs;

    return deepFreeze({
      seq,
      venue,
      nowMs: evalNow,
      performance: {
        active: performance.active,
        type: performance.type,
        name: performance.name,
        startedAtMs: performance.startedAtMs,
        loop: performance.loop,
        playType: performance.playType,
        sourceObjId: performance.sourceObjId,
        tempoBpm: performance.tempoBpm,
        flourishCount: performance.flourishCount,
        lastFlourishAtMs: performance.lastFlourishAtMs,
        lastFlourishSlot: performance.lastFlourishSlot,
        comboCount: performance.comboCount,
        bonusMultiplier: comboMultiplier,
        lastAnimationAction: performance.lastAnimationAction,
      },
      flourishes,
      flourishHistory: flourishHistory.map((item) => ({ ...item })),
      band,
      audience: {
        listeners: listenerList,
        listenerCount: listenerList.length,
        totalTicks,
        totalBuffPointsApplied,
        totalInspirationDurationSec,
        lastTickMs,
        nextTickInMs,
      },
      tips: {
        ledger: tipLedger.map((entry) => ({ ...entry })),
        totalTips,
        tipCount,
        topTippers,
      },
      config: {
        flourishCooldownMs,
        tickIntervalMs,
        buffStrengthPerTick,
        inspirationDurationPerTickSec,
        buffMax,
        inspirationMaxDurationSec,
        maxBandMembers,
        maxListeners,
        maxTips,
      },
    });
  }

  function notifySubscribers(snap) {
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function emit() {
    seq += 1;
    const snap = buildSnapshot(lastClockMs);
    notifySubscribers(snap);
    return snap;
  }

  function startPerformance(type, name, meta = {}) {
    if (typeof type !== 'string') {
      return fail('invalid_type', 'Performance type must be "music" or "dance"');
    }
    const normType = type.trim().toLowerCase();
    if (!PERFORMANCE_TYPE_SET.has(normType)) {
      return fail('invalid_type', 'Performance type must be "music" or "dance"');
    }
    if (typeof name !== 'string' || isForbiddenKey(name)) {
      return fail('invalid_name', 'Performance name is required and must be a safe string');
    }
    const cleanName = sanitizeText(name, ENTERTAINER_BAND_LIMITS.maxPerformanceNameLength);
    if (!cleanName || isForbiddenKey(cleanName)) {
      return fail('invalid_name', 'Performance name is required and must be a safe string');
    }

    const now = advanceClock();
    const wasActive = performance.active;
    const metaObj = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
    const sourceObjId = metaObj.sourceObjId !== undefined
      ? normalizeIdString(metaObj.sourceObjId)
      : leaderId;
    const playType = isFiniteNumber(metaObj.playType) && metaObj.playType >= 0
      ? Math.trunc(metaObj.playType)
      : (normType === 'music' ? 1 : 2);
    const loop = typeof metaObj.loop === 'boolean' ? metaObj.loop : true;

    performance = {
      active: true,
      type: normType,
      name: cleanName,
      startedAtMs: now,
      loop,
      playType,
      sourceObjId,
      tempoBpm: normType === 'music' ? 120 : 112,
      flourishCount: wasActive ? performance.flourishCount : 0,
      lastFlourishAtMs: wasActive ? performance.lastFlourishAtMs : null,
      lastFlourishSlot: wasActive ? performance.lastFlourishSlot : null,
      comboCount: wasActive ? performance.comboCount : 0,
      lastAnimationAction: performance.lastAnimationAction,
    };

    if (!wasActive) {
      lastTickMs = now;
    }

    const snap = emit();
    return deepFreeze({ ok: true, performance: snap.performance });
  }

  function stopPerformance() {
    const wasActive = performance.active;
    advanceClock();
    performance = createEmptyPerformance(leaderId);
    emit();
    return deepFreeze({ ok: true, stopped: wasActive });
  }

  function triggerFlourish(slot) {
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > ENTERTAINER_BAND_LIMITS.flourishSlots) {
      return fail('invalid_slot', `Flourish slot must be an integer between 1 and ${ENTERTAINER_BAND_LIMITS.flourishSlots}`);
    }
    if (!performance.active) {
      return fail('not_performing', 'Cannot trigger a flourish while no performance is active');
    }

    const now = advanceClock();
    const entry = flourishSlots[slot - 1];
    if (now < entry.cooldownUntilMs) {
      return fail('cooldown', `Flourish slot ${slot} is on cooldown`, {
        slot,
        remainingMs: entry.cooldownUntilMs - now,
        cooldownUntilMs: entry.cooldownUntilMs,
      });
    }

    entry.lastTriggeredAtMs = now;
    entry.cooldownUntilMs = now + flourishCooldownMs;
    entry.uses += 1;

    const withinCombo = performance.lastFlourishAtMs !== null
      && (now - performance.lastFlourishAtMs) <= flourishComboWindowMs;
    performance.comboCount = withinCombo
      ? Math.min(ENTERTAINER_BAND_LIMITS.maxFlourishCombo, performance.comboCount + 1)
      : 1;
    performance.lastFlourishAtMs = now;
    performance.lastFlourishSlot = slot;
    performance.flourishCount += 1;

    const bonusMultiplier = computeComboBonus(performance.comboCount);
    flourishHistory.push({
      seq: ++flourishSeq,
      slot,
      atMs: now,
      comboCount: performance.comboCount,
      bonusMultiplier,
      performanceType: performance.type,
      performanceName: performance.name,
    });
    if (flourishHistory.length > ENTERTAINER_BAND_LIMITS.maxFlourishHistory) {
      flourishHistory.splice(0, flourishHistory.length - ENTERTAINER_BAND_LIMITS.maxFlourishHistory);
    }

    emit();
    return deepFreeze({
      ok: true,
      slot,
      comboCount: performance.comboCount,
      cooldownUntilMs: entry.cooldownUntilMs,
      bonusMultiplier,
    });
  }

  function upsertBandMember(member) {
    if (!member || typeof member !== 'object' || Array.isArray(member)) {
      return fail('invalid_member', 'Band member must be an object');
    }
    const id = normalizeKey(member.id);
    if (!id) {
      return fail('invalid_id', 'Band member id must match safe key rules');
    }
    const existing = bandMembers.get(id);
    if (!existing && bandMembers.size >= maxBandMembers) {
      return fail('band_full', `Band cannot exceed ${maxBandMembers} members`);
    }

    const nameRaw = member.name !== undefined ? sanitizeText(member.name, ENTERTAINER_BAND_LIMITS.maxDisplayNameLength) : id;
    if (!nameRaw || isForbiddenKey(nameRaw)) {
      return fail('invalid_name', 'Band member name must be a safe string');
    }

    const instrumentRaw = member.instrument !== undefined
      ? sanitizeText(member.instrument, ENTERTAINER_BAND_LIMITS.maxInstrumentLength).toLowerCase()
      : (existing ? existing.instrument : 'vocals');
    if (!instrumentRaw || isForbiddenKey(instrumentRaw)) {
      return fail('invalid_instrument', 'Band member instrument must be a safe string');
    }

    const now = advanceClock();
    const synced = typeof member.synced === 'boolean' ? member.synced : (existing ? existing.synced : true);
    const inRange = typeof member.inRange === 'boolean' ? member.inRange : (existing ? existing.inRange : true);

    const record = {
      id,
      name: nameRaw,
      instrument: instrumentRaw,
      synced,
      inRange,
      joinedAtMs: existing ? existing.joinedAtMs : now,
      syncedAtMs: synced ? now : (existing ? existing.syncedAtMs : null),
    };
    bandMembers.set(id, record);

    if (member.isLeader === true || (!leaderId && bandMembers.size === 1)) {
      leaderId = id;
    }

    emit();
    return deepFreeze({
      ok: true,
      member: {
        ...record,
        isLeader: leaderId === id,
      },
    });
  }

  function removeBandMember(id) {
    const cleanId = normalizeKey(id);
    if (!cleanId) {
      return fail('invalid_id', 'Band member id must match safe key rules');
    }
    const removed = bandMembers.delete(cleanId);
    if (removed && leaderId === cleanId) {
      const next = bandMembers.keys().next();
      leaderId = next.done ? null : next.value;
    }
    emit();
    return deepFreeze({ ok: true, removed, leaderId });
  }

  function addListener(idOrSpec) {
    let rawId;
    let rawName;
    let rawDurationSec;
    if (idOrSpec && typeof idOrSpec === 'object' && !Array.isArray(idOrSpec)) {
      rawId = idOrSpec.id;
      rawName = idOrSpec.name;
      rawDurationSec = idOrSpec.inspirationDurationSec;
    } else {
      rawId = idOrSpec;
    }

    const id = normalizeKey(rawId);
    if (!id) {
      return fail('invalid_id', 'Listener id must match safe key rules');
    }

    const existing = listeners.get(id);
    if (existing) {
      return deepFreeze({ ok: true, added: false, listener: { ...existing } });
    }
    if (listeners.size >= maxListeners) {
      return fail('audience_full', `Audience cannot exceed ${maxListeners} listeners`);
    }

    if (rawDurationSec !== undefined && (!isFiniteNumber(rawDurationSec) || rawDurationSec < 0)) {
      return fail('invalid_duration', 'Listener inspirationDurationSec must be a non-negative finite number');
    }

    const nameRaw = rawName !== undefined
      ? sanitizeText(rawName, ENTERTAINER_BAND_LIMITS.maxDisplayNameLength)
      : id;
    if (!nameRaw || isForbiddenKey(nameRaw)) {
      return fail('invalid_name', 'Listener name must be a safe string');
    }

    const now = advanceClock();
    const listener = {
      id,
      name: nameRaw,
      joinedAtMs: now,
      inspirationProgress: 0,
      inspirationMax: buffMax,
      inspirationDurationSec: rawDurationSec !== undefined
        ? Math.min(inspirationMaxDurationSec, rawDurationSec)
        : 0,
      inspirationMaxDurationSec,
      ticksApplied: 0,
      lastTickAtMs: now,
    };
    listeners.set(id, listener);
    emit();
    return deepFreeze({ ok: true, added: true, listener: { ...listener } });
  }

  function recordTip(from, amount) {
    if (typeof from !== 'string' || isForbiddenKey(from)) {
      return fail('invalid_sender', 'Tip sender must be a safe non-empty string');
    }
    const cleanFrom = sanitizeText(from, ENTERTAINER_BAND_LIMITS.maxDisplayNameLength);
    if (!cleanFrom || isForbiddenKey(cleanFrom)) {
      return fail('invalid_sender', 'Tip sender must be a safe non-empty string');
    }
    if (!isFiniteNumber(amount) || !Number.isInteger(amount) || amount <= 0 || amount > ENTERTAINER_BAND_LIMITS.maxTipAmount) {
      return fail('invalid_amount', `Tip amount must be a positive integer up to ${ENTERTAINER_BAND_LIMITS.maxTipAmount}`);
    }

    if (!Number.isSafeInteger(totalTips + amount)) {
      return fail('tip_overflow', 'Total tips would exceed safe integer range');
    }
    const prevSenderTotal = tipTotalsBySender.get(cleanFrom) ?? 0;
    if (!Number.isSafeInteger(prevSenderTotal + amount)) {
      return fail('tip_overflow', 'Sender tip total would exceed safe integer range');
    }

    const now = advanceClock();
    const entry = {
      seq: ++tipSeq,
      from: cleanFrom,
      amount,
      atMs: now,
      performanceType: performance.active ? performance.type : null,
      performanceName: performance.active ? performance.name : null,
    };
    tipLedger.push(entry);
    if (tipLedger.length > maxTips) {
      tipLedger.splice(0, tipLedger.length - maxTips);
    }
    totalTips += amount;
    tipCount += 1;
    if (!tipTotalsBySender.has(cleanFrom) && tipTotalsBySender.size >= maxTipSenders) {
      const oldestSender = tipTotalsBySender.keys().next().value;
      tipTotalsBySender.delete(oldestSender);
    }
    tipTotalsBySender.set(cleanFrom, prevSenderTotal + amount);

    emit();
    return deepFreeze({
      ok: true,
      tip: entry,
      totalTips,
      tipCount,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite timestamp');
    }
    if (nowMs < lastClockMs) {
      return deepFreeze({
        ok: true,
        ticks: 0,
        buffsApplied: 0,
        inspirationDurationAddedSec: 0,
        effectiveBuffPerTick: 0,
        effectiveDurationPerTickSec: 0,
        nowMs: lastClockMs,
      });
    }

    lastClockMs = nowMs;
    if (!performance.active || listeners.size === 0) {
      lastTickMs = nowMs;
      return deepFreeze({
        ok: true,
        ticks: 0,
        buffsApplied: 0,
        inspirationDurationAddedSec: 0,
        effectiveBuffPerTick: 0,
        effectiveDurationPerTickSec: 0,
        nowMs,
      });
    }

    const elapsed = nowMs - lastTickMs;
    if (elapsed < tickIntervalMs) {
      return deepFreeze({
        ok: true,
        ticks: 0,
        buffsApplied: 0,
        inspirationDurationAddedSec: 0,
        effectiveBuffPerTick: 0,
        effectiveDurationPerTickSec: 0,
        nowMs,
      });
    }

    const rawTicks = Math.floor(elapsed / tickIntervalMs);
    const ticks = Math.min(ENTERTAINER_BAND_LIMITS.maxTicksPerCall, rawTicks);
    // RT-22-02: advance only by processed ticks so excess elapsed time is retained across calls.
    lastTickMs += ticks * tickIntervalMs;

    const band = computeBandSummary();
    const comboMult = computeComboBonus(performance.comboCount);
    const totalMult = band.syncBonusMultiplier * comboMult;
    const effectiveBuffPerTick = Math.round(buffStrengthPerTick * totalMult * 100) / 100;
    const effectiveDurationPerTickSec = Math.round(inspirationDurationPerTickSec * totalMult * 100) / 100;

    let buffsApplied = 0;
    let inspirationDurationAddedSec = 0;
    for (const listener of listeners.values()) {
      const buffSpace = Math.max(0, listener.inspirationMax - listener.inspirationProgress);
      const buffGain = Math.min(buffSpace, Math.round(effectiveBuffPerTick * ticks * 100) / 100);
      const durSpace = Math.max(0, listener.inspirationMaxDurationSec - listener.inspirationDurationSec);
      const durGain = Math.min(durSpace, Math.round(effectiveDurationPerTickSec * ticks * 100) / 100);

      listener.inspirationProgress = Math.round((listener.inspirationProgress + buffGain) * 100) / 100;
      listener.inspirationDurationSec = Math.round((listener.inspirationDurationSec + durGain) * 100) / 100;
      listener.ticksApplied += ticks;
      listener.lastTickAtMs = nowMs;

      buffsApplied = Math.round((buffsApplied + buffGain) * 100) / 100;
      inspirationDurationAddedSec = Math.round((inspirationDurationAddedSec + durGain) * 100) / 100;
    }

    totalTicks += ticks;
    totalBuffPointsApplied = Math.round((totalBuffPointsApplied + buffsApplied) * 100) / 100;
    totalInspirationDurationSec = Math.round((totalInspirationDurationSec + inspirationDurationAddedSec) * 100) / 100;

    emit();
    return deepFreeze({
      ok: true,
      ticks,
      buffsApplied,
      inspirationDurationAddedSec,
      effectiveBuffPerTick,
      effectiveDurationPerTickSec,
      nowMs,
    });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return fail('invalid_message', 'Message must be a non-null object');
    }
    const type = typeof msg.type === 'string' ? msg.type : null;
    if (!type || isForbiddenKey(type)) {
      return deepFreeze({ ok: true, applied: false, type: null });
    }

    switch (type) {
      case 'PlayMusicMessage': {
        const musicName = typeof msg.musicName === 'string' ? msg.musicName.trim() : '';
        if (!musicName) {
          const stopped = stopPerformance();
          return deepFreeze({ ok: true, applied: true, type, action: 'stop', ...stopped });
        }
        const started = startPerformance('music', musicName, {
          sourceObjId: msg.sourceObjId,
          playType: msg.playType,
          loop: msg.loop,
        });
        return deepFreeze({ ...started, applied: started.ok, type, action: 'play' });
      }

      case 'CM_musicFlourish': {
        const res = triggerFlourish(msg.value);
        return deepFreeze({ ...res, applied: res.ok, type });
      }

      case 'CM_animationAction': {
        const actionText = sanitizeText(msg.text, ENTERTAINER_BAND_LIMITS.maxAnimationLength);
        if (actionText && isForbiddenKey(actionText)) {
          return fail('invalid_animation', 'Unsafe animation action name');
        }
        performance.lastAnimationAction = actionText;
        advanceClock();
        emit();
        return deepFreeze({ ok: true, applied: true, type, animation: actionText });
      }

      default:
        return deepFreeze({ ok: true, applied: false, type });
    }
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes);
    if (viewBytes.byteLength < 6) {
      throw new LoginError('protocol');
    }
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_OPCODE) {
      if (viewBytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES || memberCount !== 5) {
        throw new LoginError('protocol');
      }
      const r = new Reader(viewBytes);
      r.u16(); // memberCount
      r.u32(); // opcode
      r.u32(); // flags
      const code = r.u32();
      r.id(); // receiverId
      r.u32(); // value
      if (code !== CM_MUSIC_FLOURISH && code !== CM_ANIMATION_ACTION) {
        return deepFreeze({ ok: true, applied: false, type: null, code });
      }
      const parsed = parseParityControllerPayload(code, r);
      if (parsed === undefined || parsed === null) {
        return deepFreeze({ ok: true, applied: false, type: null, code });
      }
      return applyMessage(parsed);
    }

    if (cmd === PLAY_MUSIC_OPCODE) {
      const parsed = parsePlayMusicMessage(viewBytes);
      return applyMessage(parsed);
    }

    const parsedWire = parseParityMessage(viewBytes);
    if (!parsedWire) {
      return deepFreeze({ ok: true, applied: false, type: null });
    }
    return applyMessage(parsedWire);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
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
    seq = 0;
    tipSeq = 0;
    flourishSeq = 0;
    leaderId = initialLeaderId;
    performance = createEmptyPerformance(leaderId);
    flourishSlots = createEmptyFlourishSlots();
    flourishHistory = [];
    bandMembers = new Map();
    listeners = new Map();
    tipLedger = [];
    tipTotalsBySender = new Map();
    totalTips = 0;
    tipCount = 0;
    totalTicks = 0;
    totalBuffPointsApplied = 0;
    totalInspirationDurationSec = 0;
    lastClockMs = resolveClock();
    lastTickMs = lastClockMs;

    const snap = buildSnapshot(lastClockMs);
    notifySubscribers(snap);
    return snap;
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    startPerformance,
    stopPerformance,
    triggerFlourish,
    upsertBandMember,
    removeBandMember,
    addListener,
    recordTip,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

// Live Combat Spam, DPS/HPS Meter, Kill Meter & Threat Tracker runtime.
// Wired directly to canonical lib/parity/ codecs and rules:
//   - combat-messages.js     (COMBAT_MESSAGE_NAMES, CombatEffectTracker, parseCombatMessage)
//   - combat-state-rules.js  (ATTRIBUTES, POSTURES, classifyConLevel, getPostureName)
//   - controller-wave4.js    (CONTROLLER_WAVE4_CODES, parseCombatAction)
//   - index.js               (parseParityControllerPayload, parseParityMessage, parseParityObjectMessage)
//
// Pure, zero-host-path ESM: zero Node built-in imports, zero DOM globals, Uint8Array/DataView only.
// Deterministic with injectable opts.clock / opts.initialNowMs / tick(nowMs).

import { opcode } from '../login.js';
import {
  COMBAT_MESSAGE_NAMES,
  CombatEffectTracker,
  parseCombatMessage,
} from './combat-messages.js';
import {
  ATTRIBUTES,
  POSTURES,
  classifyConLevel,
  getPostureName,
} from './combat-state-rules.js';
import {
  CONTROLLER_WAVE4_CODES,
  parseCombatAction,
} from './controller-wave4.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const CM_COMBAT_ACTION = CONTROLLER_WAVE4_CODES.CM_combatAction; // 204
const CM_COMBAT_DAMAGE = CONTROLLER_WAVE4_CODES.CM_combatDamage; // 205
const CM_OPPONENT_INFO = CONTROLLER_WAVE4_CODES.CM_opponentInfo; // 227
const CM_COMBAT_SPAM = 308;
const CM_SHOW_COMBAT_TEXT = 1114;

const COMBAT_EFFECT_TYPE_SET = new Set(COMBAT_MESSAGE_NAMES);

export const COMBAT_DAMAGE_TYPES = Object.freeze([
  'kinetic',
  'energy',
  'blast',
  'heat',
  'cold',
  'electric',
  'acid',
  'stun',
]);

export const COMBAT_OUTCOMES = Object.freeze([
  'hit',
  'miss',
  'dodge',
  'block',
  'crit',
  'glancing',
  'parry',
]);

// SWG shared weapon damage-type bitflags (matches live-examine-tooltip.js).
export const COMBAT_DAMAGE_TYPE_BITS = Object.freeze({
  1: 'kinetic',
  2: 'energy',
  4: 'blast',
  8: 'stun',
  32: 'heat',
  64: 'cold',
  128: 'acid',
  256: 'electric',
});

// MessageQueueCombatAction defender defense byte mapping.
export const COMBAT_DEFENSE_NAMES = Object.freeze({
  0: 'hit',
  1: 'block',
  2: 'dodge',
  3: 'parry',
  4: 'miss',
  5: 'counter',
  6: 'ricochet',
});

const DAMAGE_TYPE_ALIASES = Object.freeze({
  kinetic: 'kinetic',
  kin: 'kinetic',
  energy: 'energy',
  eng: 'energy',
  blast: 'blast',
  heat: 'heat',
  fire: 'heat',
  thermal: 'heat',
  cold: 'cold',
  frost: 'cold',
  ice: 'cold',
  electric: 'electric',
  electricity: 'electric',
  lightning: 'electric',
  acid: 'acid',
  stun: 'stun',
});

const OUTCOME_ALIASES = Object.freeze({
  hit: 'hit',
  normal: 'hit',
  miss: 'miss',
  missed: 'miss',
  dodge: 'dodge',
  dodged: 'dodge',
  evade: 'dodge',
  block: 'block',
  blocked: 'block',
  crit: 'crit',
  critical: 'crit',
  crushing: 'crit',
  glancing: 'glancing',
  glance: 'glancing',
  parry: 'parry',
  parried: 'parry',
  counter: 'parry',
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const MAX_SAFE_VALUE = 1e12;

const DEFAULT_LIMITS = Object.freeze({
  windowMs: 10_000,
  maxActors: 128,
  maxAbilities: 256,
  maxSpamEntries: 200,
  maxKills: 200,
  maxWindowSamples: 4096,
  maxSubscribers: 64,
  maxTextLen: 256,
  hitThreatMultiplier: 1,
  healThreatMultiplier: 0.5,
});

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value) ||
    FORBIDDEN_KEYS.has(trimmed) ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SAFE_VALUE;
}

function clampPositiveInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampFiniteNonNeg(value, fallback, max = MAX_SAFE_VALUE) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.min(max, value);
}

function sanitizeText(value, maxLen = DEFAULT_LIMITS.maxTextLen) {
  if (typeof value === 'string') {
    const cleaned = value
      .toWellFormed()
      .replace(/[\t\r\n]+/g, ' ')
      .replace(CONTROL_AND_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || isForbiddenKey(cleaned)) return '';
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'bigint') return value.toString();
  return '';
}

function sanitizeKey(value, maxLen = 64) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || isForbiddenKey(raw)) return null;
  const cleaned = sanitizeText(raw, maxLen);
  return cleaned || null;
}

function normalizeDamageType(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) return null;
    if (Object.hasOwn(COMBAT_DAMAGE_TYPE_BITS, value)) {
      return COMBAT_DAMAGE_TYPE_BITS[value];
    }
    for (const bit of [1, 2, 4, 8, 32, 64, 128, 256]) {
      if ((value & bit) !== 0) return COMBAT_DAMAGE_TYPE_BITS[bit];
    }
    return null;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (!lower || isForbiddenKey(lower)) return null;
    return Object.hasOwn(DAMAGE_TYPE_ALIASES, lower) ? DAMAGE_TYPE_ALIASES[lower] : null;
  }
  return null;
}

function normalizeOutcome(evt) {
  if (typeof evt.outcome === 'string') {
    const key = evt.outcome.trim().toLowerCase();
    if (Object.hasOwn(OUTCOME_ALIASES, key)) return OUTCOME_ALIASES[key];
  }
  if (evt.dodge) return 'dodge';
  if (evt.parry) return 'parry';
  if (evt.miss) return 'miss';
  if (evt.critical || evt.crit) return 'crit';
  if (evt.glancing) return 'glancing';
  if (evt.block || evt.blocked || evt.blockResult) return 'block';
  if (typeof evt.defense === 'number' && Number.isInteger(evt.defense)) {
    const mapped = Object.hasOwn(COMBAT_DEFENSE_NAMES, evt.defense)
      ? COMBAT_DEFENSE_NAMES[evt.defense]
      : 'hit';
    if (mapped === 'counter' || mapped === 'ricochet') return 'parry';
    return mapped;
  }
  return 'hit';
}

function createZeroDamageTypes() {
  return {
    kinetic: 0,
    energy: 0,
    blast: 0,
    heat: 0,
    cold: 0,
    electric: 0,
    acid: 0,
    stun: 0,
  };
}

function createZeroOutcomes() {
  return {
    hit: 0,
    miss: 0,
    dodge: 0,
    block: 0,
    crit: 0,
    glancing: 0,
    parry: 0,
  };
}

function createZeroBreakdown() {
  return {
    attempts: 0,
    hits: 0,
    misses: 0,
    dodges: 0,
    blocks: 0,
    crits: 0,
    glancings: 0,
    parries: 0,
    blockedDamage: 0,
    outcomes: createZeroOutcomes(),
    damageTypes: createZeroDamageTypes(),
  };
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function safeRate(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  const res = numerator / denominator;
  return Number.isFinite(res) ? res : 0;
}

function safeRatePerSec(amount, durationMs) {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const res = (amount * 1000) / durationMs;
  return Number.isFinite(res) ? res : 0;
}

function safeRatePerHour(amount, durationMs) {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const res = (amount * 3_600_000) / durationMs;
  return Number.isFinite(res) ? res : 0;
}

function isUint8View(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function trimMapSize(map, maxSize) {
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function extractStringIdText(sid) {
  if (typeof sid === 'string') return sid;
  if (!sid || typeof sid !== 'object') return '';
  if (typeof sid.text === 'string' && sid.text.length > 0) return sid.text;
  if (typeof sid.name === 'string' && sid.name.length > 0) return sid.name;
  return '';
}

function formatAttributeName(attr) {
  if (attr === ATTRIBUTES.Health) return 'Health';
  if (attr === ATTRIBUTES.Constitution) return 'Constitution';
  if (attr === ATTRIBUTES.Action) return 'Action';
  if (attr === ATTRIBUTES.Stamina) return 'Stamina';
  if (attr === ATTRIBUTES.Mind) return 'Mind';
  if (attr === ATTRIBUTES.Willpower) return 'Willpower';
  return `Attr#${attr}`;
}

export function createCombatDpsMeterRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
      ? options.initialNowMs
      : clockFn
        ? clampFiniteNonNeg(clockFn(), 0, Number.MAX_SAFE_INTEGER)
        : 0;

  const playerId = sanitizeKey(options.playerId ?? 'player', 64) ?? 'player';
  const playerLevel =
    typeof options.playerLevel === 'number' && Number.isFinite(options.playerLevel)
      ? Math.min(90, Math.max(1, Math.floor(options.playerLevel)))
      : null;

  const windowMs = clampPositiveInt(options.windowMs, DEFAULT_LIMITS.windowMs, 1000, 600_000);
  const maxActors = clampPositiveInt(options.maxActors, DEFAULT_LIMITS.maxActors, 1, 2048);
  const maxAbilities = clampPositiveInt(options.maxAbilities, DEFAULT_LIMITS.maxAbilities, 1, 4096);
  const maxSpamEntries = clampPositiveInt(options.maxSpamEntries, DEFAULT_LIMITS.maxSpamEntries, 1, 2048);
  const maxKills = clampPositiveInt(options.maxKills, DEFAULT_LIMITS.maxKills, 1, 2048);
  const maxWindowSamples = clampPositiveInt(options.maxWindowSamples, DEFAULT_LIMITS.maxWindowSamples, 16, 65536);
  const maxSubscribers = clampPositiveInt(options.maxSubscribers, DEFAULT_LIMITS.maxSubscribers, 1, 256);
  const maxTextLen = clampPositiveInt(options.maxTextLen, DEFAULT_LIMITS.maxTextLen, 32, 1024);
  const hitThreatMultiplier = clampFiniteNonNeg(options.hitThreatMultiplier, DEFAULT_LIMITS.hitThreatMultiplier, 1000);
  const healThreatMultiplier = clampFiniteNonNeg(options.healThreatMultiplier, DEFAULT_LIMITS.healThreatMultiplier, 1000);

  let currentNowMs = initialNowMs;
  let nextSeq = 1;
  let nextEncounterId = 0;

  let encounter = {
    id: 0,
    active: false,
    label: '',
    startedAtMs: null,
    endedAtMs: null,
    damageDone: 0,
    damageTaken: 0,
    healingDone: 0,
    overhealDone: 0,
    kills: 0,
    xp: 0,
    credits: 0,
  };

  let session = {
    startedAtMs: null,
    damageDone: 0,
    damageTaken: 0,
    healingDone: 0,
    overhealDone: 0,
    kills: 0,
    xp: 0,
    credits: 0,
  };

  let breakdown = createZeroBreakdown();
  let actors = new Map(); // actorId -> stats
  let abilities = new Map(); // abilityKey -> stats
  let spamLog = [];
  let killLog = [];
  let windowSamples = []; // { timeMs, kind, actorId, abilityKey, amount }
  let subscribers = new Set();
  let effectTracker = new CombatEffectTracker();
  let lastTargetVitals = null;
  let lastActionInfo = null;

  function readNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs)) {
        return null;
      }
      if (explicitNowMs < currentNowMs) {
        return currentNowMs;
      }
      currentNowMs = explicitNowMs;
      return currentNowMs;
    }
    if (clockFn) {
      const val = clockFn();
      if (typeof val === 'number' && Number.isFinite(val)) {
        if (val >= currentNowMs) currentNowMs = val;
        return currentNowMs;
      }
    }
    return currentNowMs;
  }

  function ensureSessionStarted(t) {
    if (session.startedAtMs === null) {
      session.startedAtMs = t;
    }
  }

  function ensureEncounterStarted(t) {
    ensureSessionStarted(t);
    if (encounter.startedAtMs === null && !encounter.active) {
      nextEncounterId += 1;
      encounter = {
        id: nextEncounterId,
        active: true,
        label: `Encounter #${nextEncounterId}`,
        startedAtMs: t,
        endedAtMs: null,
        damageDone: 0,
        damageTaken: 0,
        healingDone: 0,
        overhealDone: 0,
        kills: 0,
        xp: 0,
        credits: 0,
      };
    }
  }

  function getEncounterDurationMs(t) {
    if (encounter.startedAtMs === null) return 0;
    const end = encounter.active || encounter.endedAtMs === null ? t : encounter.endedAtMs;
    return Math.max(0, end - encounter.startedAtMs);
  }

  function getSessionDurationMs(t) {
    if (session.startedAtMs === null) return 0;
    return Math.max(0, t - session.startedAtMs);
  }

  function pruneWindow(t) {
    if (windowSamples.length === 0) return false;
    const cutoff = t - windowMs;
    let keepIdx = 0;
    while (keepIdx < windowSamples.length && windowSamples[keepIdx].timeMs <= cutoff) {
      keepIdx += 1;
    }
    if (keepIdx > 0) {
      windowSamples.splice(0, keepIdx);
      return true;
    }
    return false;
  }

  function pushWindowSample(timeMs, kind, actorId, abilityKey, amount) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const sampleTime = timeMs < currentNowMs ? currentNowMs : timeMs;
    windowSamples.push({ timeMs: sampleTime, kind, actorId, abilityKey, amount });
    if (windowSamples.length > maxWindowSamples) {
      windowSamples.splice(0, windowSamples.length - maxWindowSamples);
    }
    pruneWindow(sampleTime);
  }

  function pushSpam(entry) {
    spamLog.push(entry);
    if (spamLog.length > maxSpamEntries) {
      spamLog.splice(0, spamLog.length - maxSpamEntries);
    }
  }

  function pushKill(entry) {
    killLog.push(entry);
    if (killLog.length > maxKills) {
      killLog.splice(0, killLog.length - maxKills);
    }
  }

  function getOrCreateActor(actorId, name) {
    let rec = actors.get(actorId);
    if (rec) {
      if (name && (!rec.name || rec.name === actorId)) rec.name = name;
      // Refresh LRU insertion order.
      actors.delete(actorId);
      actors.set(actorId, rec);
      return rec;
    }
    rec = {
      id: actorId,
      name: name || actorId,
      damageDone: 0,
      damageTaken: 0,
      healingDone: 0,
      overhealDone: 0,
      threat: 0,
      kills: 0,
      hits: 0,
      misses: 0,
      dodges: 0,
      blocks: 0,
      crits: 0,
      glancings: 0,
      parries: 0,
      attempts: 0,
      maxHit: 0,
      maxHeal: 0,
    };
    actors.set(actorId, rec);
    trimMapSize(actors, maxActors);
    return rec;
  }

  function getOrCreateAbility(abilityKey, label, actorId, kind) {
    let rec = abilities.get(abilityKey);
    if (rec) {
      if (label && (!rec.label || rec.label === abilityKey)) rec.label = label;
      abilities.delete(abilityKey);
      abilities.set(abilityKey, rec);
      return rec;
    }
    rec = {
      key: abilityKey,
      label: label || abilityKey,
      actorId,
      kind, // 'damage' | 'heal'
      total: 0,
      overheal: 0,
      attempts: 0,
      hits: 0,
      crits: 0,
      glancings: 0,
      misses: 0,
      dodges: 0,
      blocks: 0,
      parries: 0,
      maxValue: 0,
      damageTypes: createZeroDamageTypes(),
    };
    abilities.set(abilityKey, rec);
    trimMapSize(abilities, maxAbilities);
    return rec;
  }

  function buildBreakdownSnapshot() {
    const { attempts } = breakdown;
    const damageTypeEntries = createZeroDamageTypes();
    for (const dt of COMBAT_DAMAGE_TYPES) {
      damageTypeEntries[dt] = breakdown.damageTypes[dt];
    }
    return {
      attempts: breakdown.attempts,
      hits: breakdown.hits,
      misses: breakdown.misses,
      dodges: breakdown.dodges,
      blocks: breakdown.blocks,
      crits: breakdown.crits,
      glancings: breakdown.glancings,
      parries: breakdown.parries,
      blockedDamage: breakdown.blockedDamage,
      outcomes: { ...breakdown.outcomes },
      rates: {
        hitRate: safeRate(breakdown.hits, attempts),
        critRate: safeRate(breakdown.crits, attempts),
        glancingRate: safeRate(breakdown.glancings, attempts),
        missRate: safeRate(breakdown.misses, attempts),
        dodgeRate: safeRate(breakdown.dodges, attempts),
        parryRate: safeRate(breakdown.parries, attempts),
        blockRate: safeRate(breakdown.blocks, attempts),
      },
      damageTypes: damageTypeEntries,
    };
  }

  function buildSnapshot(t) {
    pruneWindow(t);
    const windowSec = windowMs / 1000;
    const encDurationMs = getEncounterDurationMs(t);
    const sessDurationMs = getSessionDurationMs(t);

    let windowDamageDone = 0;
    let windowDamageTaken = 0;
    let windowHealingDone = 0;
    const actorWindowDmg = new Map();
    const actorWindowHeal = new Map();
    const abilityWindowTotal = new Map();

    for (let i = 0; i < windowSamples.length; i += 1) {
      const s = windowSamples[i];
      if (s.kind === 'damage') {
        windowDamageDone += s.amount;
        actorWindowDmg.set(s.actorId, (actorWindowDmg.get(s.actorId) ?? 0) + s.amount);
        abilityWindowTotal.set(s.abilityKey, (abilityWindowTotal.get(s.abilityKey) ?? 0) + s.amount);
      } else if (s.kind === 'damageTaken') {
        windowDamageTaken += s.amount;
      } else if (s.kind === 'heal') {
        windowHealingDone += s.amount;
        actorWindowHeal.set(s.actorId, (actorWindowHeal.get(s.actorId) ?? 0) + s.amount);
        abilityWindowTotal.set(s.abilityKey, (abilityWindowTotal.get(s.abilityKey) ?? 0) + s.amount);
      }
    }

    let totalThreat = 0;
    for (const rec of actors.values()) {
      totalThreat += rec.threat;
    }

    const actorList = [];
    for (const rec of actors.values()) {
      const wDmg = actorWindowDmg.get(rec.id) ?? 0;
      const wHeal = actorWindowHeal.get(rec.id) ?? 0;
      actorList.push({
        id: rec.id,
        name: rec.name,
        damageDone: rec.damageDone,
        damageTaken: rec.damageTaken,
        healingDone: rec.healingDone,
        overhealDone: rec.overhealDone,
        windowDps: wDmg / windowSec,
        windowHps: wHeal / windowSec,
        encounterDps: safeRatePerSec(rec.damageDone, encDurationMs),
        encounterHps: safeRatePerSec(rec.healingDone, encDurationMs),
        threat: rec.threat,
        threatShare: safeRate(rec.threat, totalThreat),
        kills: rec.kills,
        attempts: rec.attempts,
        hits: rec.hits,
        misses: rec.misses,
        dodges: rec.dodges,
        blocks: rec.blocks,
        crits: rec.crits,
        glancings: rec.glancings,
        parries: rec.parries,
        maxHit: rec.maxHit,
        maxHeal: rec.maxHeal,
      });
    }
    actorList.sort((a, b) => b.damageDone - a.damageDone || b.healingDone - a.healingDone || b.threat - a.threat);

    const threatTable = [...actorList]
      .filter((a) => a.threat > 0)
      .sort((a, b) => b.threat - a.threat)
      .map((a) => ({
        id: a.id,
        name: a.name,
        threat: a.threat,
        share: a.threatShare,
      }));

    const abilityList = [];
    for (const rec of abilities.values()) {
      const wTotal = abilityWindowTotal.get(rec.key) ?? 0;
      abilityList.push({
        key: rec.key,
        label: rec.label,
        actorId: rec.actorId,
        kind: rec.kind,
        total: rec.total,
        overheal: rec.overheal,
        windowRate: wTotal / windowSec,
        encounterRate: safeRatePerSec(rec.total, encDurationMs),
        attempts: rec.attempts,
        hits: rec.hits,
        crits: rec.crits,
        glancings: rec.glancings,
        misses: rec.misses,
        dodges: rec.dodges,
        parries: rec.parries,
        blocks: rec.blocks,
        maxValue: rec.maxValue,
        damageTypes: { ...rec.damageTypes },
      });
    }
    abilityList.sort((a, b) => b.total - a.total);

    const snapshot = {
      nowMs: t,
      windowMs,
      playerId,
      encounter: {
        id: encounter.id,
        active: encounter.active,
        label: encounter.label,
        startedAtMs: encounter.startedAtMs,
        endedAtMs: encounter.endedAtMs,
        durationMs: encDurationMs,
        damageDone: encounter.damageDone,
        damageTaken: encounter.damageTaken,
        healingDone: encounter.healingDone,
        overhealDone: encounter.overhealDone,
        dps: safeRatePerSec(encounter.damageDone, encDurationMs),
        dtps: safeRatePerSec(encounter.damageTaken, encDurationMs),
        hps: safeRatePerSec(encounter.healingDone, encDurationMs),
        kills: encounter.kills,
        xp: encounter.xp,
        credits: encounter.credits,
      },
      dps: {
        windowMs,
        windowDamageDone,
        windowDamageTaken,
        windowDps: windowDamageDone / windowSec,
        windowDtps: windowDamageTaken / windowSec,
        encounterDps: safeRatePerSec(encounter.damageDone, encDurationMs),
        encounterDtps: safeRatePerSec(encounter.damageTaken, encDurationMs),
        sessionDamageDone: session.damageDone,
        sessionDamageTaken: session.damageTaken,
        sessionDps: safeRatePerSec(session.damageDone, sessDurationMs),
      },
      hps: {
        windowMs,
        windowHealingDone,
        windowHps: windowHealingDone / windowSec,
        encounterHps: safeRatePerSec(encounter.healingDone, encDurationMs),
        sessionHealingDone: session.healingDone,
        sessionOverhealDone: session.overhealDone,
        sessionHps: safeRatePerSec(session.healingDone, sessDurationMs),
      },
      actors: actorList,
      abilities: abilityList,
      threatTable,
      breakdown: buildBreakdownSnapshot(),
      kills: {
        total: session.kills,
        encounterKills: encounter.kills,
        xp: session.xp,
        encounterXp: encounter.xp,
        credits: session.credits,
        encounterCredits: encounter.credits,
        sessionDurationMs: sessDurationMs,
        killsPerHour: safeRatePerHour(session.kills, sessDurationMs),
        xpPerHour: safeRatePerHour(session.xp, sessDurationMs),
        creditsPerHour: safeRatePerHour(session.credits, sessDurationMs),
        recent: killLog.map((k) => ({ ...k })),
      },
      spam: spamLog.map((s) => ({ ...s })),
      targetVitals: lastTargetVitals ? { ...lastTargetVitals } : null,
      lastAction: lastActionInfo ? { ...lastActionInfo } : null,
      effects: effectTracker.getSnapshot(),
    };

    return deepFreeze(snapshot);
  }

  function emit(t) {
    const snap = buildSnapshot(t);
    if (subscribers.size > 0) {
      const list = Array.from(subscribers);
      for (let i = 0; i < list.length; i += 1) {
        try {
          list[i](snap);
        } catch {
          // Isolate subscriber errors so runtime state stays consistent.
        }
      }
    }
    return snap;
  }

  function recordHitInternal(evt, emitChange = true) {
    if (!evt || typeof evt !== 'object' || Array.isArray(evt)) {
      return { ok: false, reason: 'invalidEvent' };
    }
    const t = readNow(evt.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const rawActorId = evt.actorId ?? evt.attackerId ?? evt.attacker ?? playerId;
    const actorId = sanitizeKey(rawActorId, 64);
    if (!actorId) return { ok: false, reason: 'forbiddenKey' };

    const rawTargetId = evt.targetId ?? evt.defenderId ?? evt.defender ?? null;
    const targetId = rawTargetId === null || rawTargetId === undefined
      ? null
      : sanitizeKey(rawTargetId, 64);
    if (rawTargetId !== null && rawTargetId !== undefined && !targetId) {
      return { ok: false, reason: 'forbiddenKey' };
    }

    const rawAbility = evt.ability ?? evt.abilityName ?? evt.attackName ?? 'auto';
    if (typeof rawAbility === 'string' && isForbiddenKey(rawAbility)) {
      return { ok: false, reason: 'forbiddenKey' };
    }
    const abilityLabel = sanitizeText(extractStringIdText(rawAbility) || 'auto', 64) || 'auto';
    const abilityKey = `${actorId}::dmg::${abilityLabel}`;

    const rawAmount = evt.amount ?? evt.damage ?? evt.finalDamage ?? 0;
    if (!isFiniteNonNeg(rawAmount)) return { ok: false, reason: 'invalidAmount' };
    const amount = rawAmount;

    const rawBlocked = evt.blockedDamage ?? 0;
    if (!isFiniteNonNeg(rawBlocked)) return { ok: false, reason: 'invalidBlockedDamage' };
    const blockedDamage = rawBlocked;

    const rawThreat = evt.threat;
    if (rawThreat !== undefined && !isFiniteNonNeg(rawThreat)) {
      return { ok: false, reason: 'invalidThreat' };
    }

    const outcome = normalizeOutcome(evt);
    const damageType = evt.damageType !== undefined ? normalizeDamageType(evt.damageType) : 'kinetic';
    if (evt.damageType !== undefined && damageType === null) {
      return { ok: false, reason: 'invalidDamageType' };
    }

    const isCrit = outcome === 'crit' || Boolean(evt.critical || evt.crit);
    const isGlancing = outcome === 'glancing' || Boolean(evt.glancing);
    const isBlocked = outcome === 'block' || Boolean(evt.block || evt.blocked || evt.blockResult || blockedDamage > 0);
    const isMiss = outcome === 'miss';
    const isDodge = outcome === 'dodge';
    const isParry = outcome === 'parry';
    const isLanded = !isMiss && !isDodge && !isParry;

    ensureEncounterStarted(t);

    const actorName = sanitizeText(evt.actorName ?? evt.attackerName ?? '', 64) || actorId;
    const targetName = targetId ? (sanitizeText(evt.targetName ?? evt.defenderName ?? '', 64) || targetId) : '';

    const actor = getOrCreateActor(actorId, actorName);
    const ability = getOrCreateAbility(abilityKey, abilityLabel, actorId, 'damage');

    actor.attempts += 1;
    ability.attempts += 1;
    breakdown.attempts += 1;
    breakdown.outcomes[outcome] += 1;

    if (isLanded) {
      actor.hits += 1;
      ability.hits += 1;
      breakdown.hits += 1;
    }
    if (isMiss) {
      actor.misses += 1;
      ability.misses += 1;
      breakdown.misses += 1;
    }
    if (isDodge) {
      actor.dodges += 1;
      ability.dodges += 1;
      breakdown.dodges += 1;
    }
    if (isParry) {
      actor.parries += 1;
      ability.parries += 1;
      breakdown.parries += 1;
    }
    if (isBlocked) {
      actor.blocks += 1;
      ability.blocks += 1;
      breakdown.blocks += 1;
    }
    if (isCrit) {
      actor.crits += 1;
      ability.crits += 1;
      breakdown.crits += 1;
    }
    if (isGlancing) {
      actor.glancings += 1;
      ability.glancings += 1;
      breakdown.glancings += 1;
    }

    breakdown.blockedDamage = Math.min(MAX_SAFE_VALUE, breakdown.blockedDamage + blockedDamage);

    const effectiveDamage = isLanded ? amount : 0;
    const isIncomingToPlayer = targetId === playerId && actorId !== playerId;
    if (effectiveDamage > 0) {
      actor.damageDone = Math.min(MAX_SAFE_VALUE, actor.damageDone + effectiveDamage);
      if (effectiveDamage > actor.maxHit) actor.maxHit = effectiveDamage;
      ability.total = Math.min(MAX_SAFE_VALUE, ability.total + effectiveDamage);
      if (effectiveDamage > ability.maxValue) ability.maxValue = effectiveDamage;
      ability.damageTypes[damageType] = Math.min(MAX_SAFE_VALUE, ability.damageTypes[damageType] + effectiveDamage);
      breakdown.damageTypes[damageType] = Math.min(MAX_SAFE_VALUE, breakdown.damageTypes[damageType] + effectiveDamage);

      if (!isIncomingToPlayer) {
        encounter.damageDone = Math.min(MAX_SAFE_VALUE, encounter.damageDone + effectiveDamage);
        session.damageDone = Math.min(MAX_SAFE_VALUE, session.damageDone + effectiveDamage);
        pushWindowSample(t, 'damage', actorId, abilityKey, effectiveDamage);
      }
    }

    if (targetId && effectiveDamage > 0) {
      const target = getOrCreateActor(targetId, targetName);
      target.damageTaken = Math.min(MAX_SAFE_VALUE, target.damageTaken + effectiveDamage);
      if (targetId === playerId) {
        encounter.damageTaken = Math.min(MAX_SAFE_VALUE, encounter.damageTaken + effectiveDamage);
        session.damageTaken = Math.min(MAX_SAFE_VALUE, session.damageTaken + effectiveDamage);
        pushWindowSample(t, 'damageTaken', targetId, abilityKey, effectiveDamage);
      }
    }

    const threatAdded = rawThreat !== undefined ? rawThreat : effectiveDamage * hitThreatMultiplier;
    if (threatAdded > 0) {
      actor.threat = Math.min(MAX_SAFE_VALUE, actor.threat + threatAdded);
    }

    const customText = sanitizeText(evt.text ?? evt.spamMessage ?? '', maxTextLen);
    let spamText = customText;
    if (!spamText) {
      const targetPart = targetName ? ` -> ${targetName}` : '';
      if (isLanded) {
        const tag = isCrit ? ' (CRIT)' : isGlancing ? ' (glancing)' : isBlocked ? ' (blocked)' : '';
        spamText = `${actorName} [${abilityLabel}]${targetPart}: ${effectiveDamage} ${damageType}${tag}`;
      } else {
        spamText = `${actorName} [${abilityLabel}]${targetPart}: ${outcome}`;
      }
    }

    const seq = nextSeq++;
    pushSpam({
      id: seq,
      timeMs: t,
      kind: 'hit',
      actorId,
      actorName,
      targetId: targetId ?? '',
      targetName,
      ability: abilityLabel,
      outcome,
      damageType,
      amount: effectiveDamage,
      blockedDamage,
      critical: isCrit,
      glancing: isGlancing,
      threat: threatAdded,
      text: spamText,
    });

    const snapshot = emitChange ? emit(t) : null;
    return Object.freeze({ ok: true, id: seq, outcome, amount: effectiveDamage, damageType, threat: threatAdded, snapshot });
  }

  function recordHealInternal(evt, emitChange = true) {
    if (!evt || typeof evt !== 'object' || Array.isArray(evt)) {
      return { ok: false, reason: 'invalidEvent' };
    }
    const t = readNow(evt.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const rawActorId = evt.actorId ?? evt.healerId ?? evt.sourceId ?? playerId;
    const actorId = sanitizeKey(rawActorId, 64);
    if (!actorId) return { ok: false, reason: 'forbiddenKey' };

    const rawTargetId = evt.targetId ?? null;
    const targetId = rawTargetId === null || rawTargetId === undefined
      ? null
      : sanitizeKey(rawTargetId, 64);
    if (rawTargetId !== null && rawTargetId !== undefined && !targetId) {
      return { ok: false, reason: 'forbiddenKey' };
    }

    const rawAbility = evt.ability ?? evt.abilityName ?? 'heal';
    if (typeof rawAbility === 'string' && isForbiddenKey(rawAbility)) {
      return { ok: false, reason: 'forbiddenKey' };
    }
    const abilityLabel = sanitizeText(extractStringIdText(rawAbility) || 'heal', 64) || 'heal';
    const abilityKey = `${actorId}::heal::${abilityLabel}`;

    const rawAmount = evt.amount ?? evt.heal ?? 0;
    if (!isFiniteNonNeg(rawAmount)) return { ok: false, reason: 'invalidAmount' };
    const rawOverheal = evt.overheal ?? 0;
    if (!isFiniteNonNeg(rawOverheal)) return { ok: false, reason: 'invalidOverheal' };
    const rawThreat = evt.threat;
    if (rawThreat !== undefined && !isFiniteNonNeg(rawThreat)) {
      return { ok: false, reason: 'invalidThreat' };
    }

    const effectiveHeal = Math.max(0, rawAmount - Math.min(rawAmount, rawOverheal));
    const overheal = Math.min(rawAmount, rawOverheal);
    const isCrit = Boolean(evt.critical || evt.crit);

    ensureEncounterStarted(t);

    const actorName = sanitizeText(evt.actorName ?? evt.healerName ?? '', 64) || actorId;
    const targetName = targetId ? (sanitizeText(evt.targetName ?? '', 64) || targetId) : '';

    const actor = getOrCreateActor(actorId, actorName);
    const ability = getOrCreateAbility(abilityKey, abilityLabel, actorId, 'heal');

    actor.attempts += 1;
    ability.attempts += 1;
    if (isCrit) {
      actor.crits += 1;
      ability.crits += 1;
    }
    actor.healingDone = Math.min(MAX_SAFE_VALUE, actor.healingDone + effectiveHeal);
    actor.overhealDone = Math.min(MAX_SAFE_VALUE, actor.overhealDone + overheal);
    if (effectiveHeal > actor.maxHeal) actor.maxHeal = effectiveHeal;

    ability.total = Math.min(MAX_SAFE_VALUE, ability.total + effectiveHeal);
    ability.overheal = Math.min(MAX_SAFE_VALUE, ability.overheal + overheal);
    if (effectiveHeal > ability.maxValue) ability.maxValue = effectiveHeal;
    if (effectiveHeal > 0) ability.hits += 1;

    encounter.healingDone = Math.min(MAX_SAFE_VALUE, encounter.healingDone + effectiveHeal);
    encounter.overhealDone = Math.min(MAX_SAFE_VALUE, encounter.overhealDone + overheal);
    session.healingDone = Math.min(MAX_SAFE_VALUE, session.healingDone + effectiveHeal);
    session.overhealDone = Math.min(MAX_SAFE_VALUE, session.overhealDone + overheal);

    const threatAdded = rawThreat !== undefined ? rawThreat : effectiveHeal * healThreatMultiplier;
    if (threatAdded > 0) {
      actor.threat = Math.min(MAX_SAFE_VALUE, actor.threat + threatAdded);
    }

    pushWindowSample(t, 'heal', actorId, abilityKey, effectiveHeal);

    const customText = sanitizeText(evt.text ?? '', maxTextLen);
    const targetPart = targetName ? ` -> ${targetName}` : '';
    const ohPart = overheal > 0 ? ` (${overheal} overheal)` : '';
    const critPart = isCrit ? ' (CRIT)' : '';
    const spamText = customText || `${actorName} [${abilityLabel}]${targetPart}: +${effectiveHeal}${ohPart}${critPart}`;

    const seq = nextSeq++;
    pushSpam({
      id: seq,
      timeMs: t,
      kind: 'heal',
      actorId,
      actorName,
      targetId: targetId ?? '',
      targetName,
      ability: abilityLabel,
      outcome: isCrit ? 'crit' : 'hit',
      damageType: '',
      amount: effectiveHeal,
      overheal,
      critical: isCrit,
      glancing: false,
      threat: threatAdded,
      text: spamText,
    });

    const snapshot = emitChange ? emit(t) : null;
    return Object.freeze({ ok: true, id: seq, amount: effectiveHeal, overheal, threat: threatAdded, snapshot });
  }

  function recordKillInternal(evt, emitChange = true) {
    if (!evt || typeof evt !== 'object' || Array.isArray(evt)) {
      return { ok: false, reason: 'invalidEvent' };
    }
    const t = readNow(evt.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const rawActorId = evt.actorId ?? evt.killerId ?? playerId;
    const actorId = sanitizeKey(rawActorId, 64);
    if (!actorId) return { ok: false, reason: 'forbiddenKey' };

    const rawVictim = evt.victimName ?? evt.targetName ?? evt.target ?? 'target';
    if (typeof rawVictim === 'string' && isForbiddenKey(rawVictim)) {
      return { ok: false, reason: 'forbiddenKey' };
    }
    const victimName = sanitizeText(rawVictim, 64) || 'target';

    const rawXp = evt.xp ?? 0;
    if (!isFiniteNonNeg(rawXp)) return { ok: false, reason: 'invalidXp' };
    const rawCredits = evt.credits ?? evt.bounty ?? 0;
    if (!isFiniteNonNeg(rawCredits)) return { ok: false, reason: 'invalidCredits' };

    const rawTargetLevel = evt.targetLevel ?? evt.level;
    if (rawTargetLevel !== undefined && !isFiniteNonNeg(rawTargetLevel)) {
      return { ok: false, reason: 'invalidLevel' };
    }
    const targetLevel = rawTargetLevel !== undefined ? Math.floor(rawTargetLevel) : null;

    let con = null;
    if (playerLevel !== null && targetLevel !== null && targetLevel > 0) {
      con = classifyConLevel(playerLevel, targetLevel);
    }

    ensureEncounterStarted(t);

    const actorName = sanitizeText(evt.actorName ?? evt.killerName ?? '', 64) || actorId;
    const actor = getOrCreateActor(actorId, actorName);
    actor.kills += 1;

    encounter.kills += 1;
    encounter.xp = Math.min(MAX_SAFE_VALUE, encounter.xp + rawXp);
    encounter.credits = Math.min(MAX_SAFE_VALUE, encounter.credits + rawCredits);
    session.kills += 1;
    session.xp = Math.min(MAX_SAFE_VALUE, session.xp + rawXp);
    session.credits = Math.min(MAX_SAFE_VALUE, session.credits + rawCredits);

    const seq = nextSeq++;
    const killRecord = {
      id: seq,
      timeMs: t,
      actorId,
      actorName,
      victimName,
      xp: rawXp,
      credits: rawCredits,
      targetLevel,
      conTier: con ? con.tier : null,
      conIndex: con ? con.conIndex : null,
    };
    pushKill(killRecord);

    const xpPart = rawXp > 0 ? ` +${rawXp} XP` : '';
    const crPart = rawCredits > 0 ? ` +${rawCredits} cr` : '';
    pushSpam({
      id: seq,
      timeMs: t,
      kind: 'kill',
      actorId,
      actorName,
      targetId: '',
      targetName: victimName,
      ability: '',
      outcome: 'kill',
      damageType: '',
      amount: 0,
      xp: rawXp,
      credits: rawCredits,
      critical: false,
      glancing: false,
      threat: 0,
      text: `${actorName} defeated ${victimName}${xpPart}${crPart}`,
    });

    const snapshot = emitChange ? emit(t) : null;
    return Object.freeze({ ok: true, id: seq, kill: deepFreeze({ ...killRecord }), snapshot });
  }

  function applyCombatAction(msg, nowMs) {
    const t = readNow(nowMs ?? msg.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const attacker = msg.attacker && typeof msg.attacker === 'object' ? msg.attacker : {};
    const attackerId = sanitizeKey(attacker.id ?? playerId, 64) ?? playerId;
    const defenders = Array.isArray(msg.defenders) ? msg.defenders : [];
    const actionId = Number.isInteger(msg.actionId) ? msg.actionId >>> 0 : 0;
    const actionNameCrc = Number.isInteger(msg.actionNameCrc) ? msg.actionNameCrc : 0;
    const ability = actionNameCrc ? `action_0x${(actionNameCrc >>> 0).toString(16)}` : 'attack';
    const postureName = Number.isInteger(attacker.endPosture) ? getPostureName(attacker.endPosture) : null;

    lastActionInfo = {
      actionId,
      attackerId,
      actionNameCrc,
      endPosture: Number.isInteger(attacker.endPosture) ? attacker.endPosture : POSTURES.Invalid,
      endPostureName: postureName,
      defenderCount: defenders.length,
    };

    let applied = 0;
    for (let i = 0; i < defenders.length; i += 1) {
      const d = defenders[i];
      if (!d || typeof d !== 'object') continue;
      const defense = Number.isInteger(d.defense) ? d.defense : 0;
      const damageAmount = isFiniteNonNeg(d.damageAmount) ? d.damageAmount : 0;
      const outcome = Object.hasOwn(COMBAT_DEFENSE_NAMES, defense)
        ? COMBAT_DEFENSE_NAMES[defense]
        : 'hit';
      const normalizedOutcome = outcome === 'counter' || outcome === 'ricochet' ? 'parry' : outcome;
      const res = recordHitInternal(
        {
          nowMs: t,
          actorId: attackerId,
          targetId: d.id,
          ability,
          amount: damageAmount,
          outcome: normalizedOutcome,
          defense,
          damageType: msg.damageType ?? 'kinetic',
        },
        false,
      );
      if (res.ok) applied += 1;
    }

    const snapshot = emit(t);
    return Object.freeze({ ok: true, type: 'CM_combatAction', actionId, defendersProcessed: applied, snapshot });
  }

  function applyCombatDamage(msg, nowMs) {
    const t = readNow(nowMs ?? msg.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const defenderId = sanitizeKey(msg.defenderId, 64);
    if (!defenderId) return { ok: false, reason: 'forbiddenKey' };
    const attrs = Array.isArray(msg.attributes) ? msg.attributes : [];
    let totalDamage = 0;
    let totalHeal = 0;
    const parts = [];

    for (let i = 0; i < attrs.length; i += 1) {
      const entry = attrs[i];
      if (!entry || typeof entry !== 'object') continue;
      const val = entry.value;
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const attrLabel = formatAttributeName(entry.attribute);
      if (val < 0) {
        totalDamage = Math.min(MAX_SAFE_VALUE, totalDamage + Math.min(MAX_SAFE_VALUE, -val));
        parts.push(`${attrLabel} ${val}`);
      } else if (val > 0) {
        totalHeal = Math.min(MAX_SAFE_VALUE, totalHeal + Math.min(MAX_SAFE_VALUE, val));
        parts.push(`${attrLabel} +${val}`);
      }
    }

    if (totalDamage > 0) {
      const hitRes = recordHitInternal(
        {
          nowMs: t,
          actorId: lastActionInfo?.attackerId ?? playerId,
          targetId: defenderId,
          ability: `dmg#${msg.actionId ?? 0}`,
          amount: totalDamage,
          damageType: msg.damageType ?? 'kinetic',
          text: `CombatDamage #${msg.actionId ?? 0} -> ${defenderId}: ${parts.join(', ')}`,
        },
        false,
      );
      if (!hitRes.ok) return hitRes;
    }
    if (totalHeal > 0) {
      const healRes = recordHealInternal(
        {
          nowMs: t,
          actorId: playerId,
          targetId: defenderId,
          ability: `heal#${msg.actionId ?? 0}`,
          amount: totalHeal,
          text: `CombatHeal #${msg.actionId ?? 0} -> ${defenderId}: ${parts.join(', ')}`,
        },
        false,
      );
      if (!healRes.ok) return healRes;
    }

    const snapshot = emit(t);
    return Object.freeze({ ok: true, type: 'CM_combatDamage', totalDamage, totalHeal, snapshot });
  }

  function applyCombatSpamMsg(msg, nowMs) {
    const t = readNow(nowMs ?? msg.nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };

    const damageType = normalizeDamageType(msg.damageType) ?? 'kinetic';
    const attackLabel = extractStringIdText(msg.attackName) || 'attack';
    const outcome = msg.success
      ? msg.critical
        ? 'crit'
        : msg.glancing
          ? 'glancing'
          : msg.blockResult
            ? 'block'
            : 'hit'
      : msg.dodge
        ? 'dodge'
        : msg.parry
          ? 'parry'
          : 'miss';

    const res = recordHitInternal(
      {
        nowMs: t,
        actorId: msg.attacker ?? playerId,
        targetId: msg.defender,
        ability: attackLabel,
        amount: isFiniteNonNeg(msg.finalDamage) ? msg.finalDamage : 0,
        blockedDamage: isFiniteNonNeg(msg.blockedDamage) ? msg.blockedDamage : 0,
        outcome,
        damageType,
        critical: Boolean(msg.critical),
        glancing: Boolean(msg.glancing),
        block: Boolean(msg.blockResult),
        dodge: Boolean(msg.dodge),
        parry: Boolean(msg.parry),
        text: sanitizeText(msg.spamMessage ?? '', maxTextLen),
      },
      true,
    );
    return res.ok ? Object.freeze({ ...res, type: 'CM_combatSpam' }) : res;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return { ok: false, reason: 'invalidMessage' };
    }
    const type = typeof msg.type === 'string' ? msg.type : '';
    const code = Number.isInteger(msg.code) ? msg.code : -1;

    if (type === 'CM_combatAction' || code === CM_COMBAT_ACTION) {
      return applyCombatAction(msg, msg.nowMs);
    }
    if (type === 'CM_combatDamage' || code === CM_COMBAT_DAMAGE) {
      return applyCombatDamage(msg, msg.nowMs);
    }
    if (type === 'CM_combatSpam' || code === CM_COMBAT_SPAM) {
      return applyCombatSpamMsg(msg, msg.nowMs);
    }
    if (type === 'CM_opponentInfo' || code === CM_OPPONENT_INFO) {
      const t = readNow(msg.nowMs);
      if (t === null) return { ok: false, reason: 'invalidNowMs' };
      const opponentId = sanitizeKey(msg.opponentId, 64);
      if (!opponentId) return { ok: false, reason: 'forbiddenKey' };
      lastTargetVitals = {
        opponentId,
        health: clampFiniteNonNeg(msg.health, 0),
        action: clampFiniteNonNeg(msg.action, 0),
      };
      const snapshot = emit(t);
      return Object.freeze({ ok: true, type: 'CM_opponentInfo', snapshot });
    }
    if (type === 'CM_showCombatText' || code === CM_SHOW_COMBAT_TEXT) {
      const t = readNow(msg.nowMs);
      if (t === null) return { ok: false, reason: 'invalidNowMs' };
      const text = sanitizeText(msg.outputTextOOB || extractStringIdText(msg.outputTextId), maxTextLen);
      if (!text) return { ok: false, reason: 'emptyText' };
      const seq = nextSeq++;
      pushSpam({
        id: seq,
        timeMs: t,
        kind: 'combatText',
        actorId: sanitizeKey(msg.attackerId, 64) ?? '',
        actorName: '',
        targetId: sanitizeKey(msg.defenderId, 64) ?? '',
        targetName: '',
        ability: '',
        outcome: 'text',
        damageType: '',
        amount: 0,
        critical: false,
        glancing: false,
        threat: 0,
        text,
      });
      const snapshot = emit(t);
      return Object.freeze({ ok: true, type: 'CM_showCombatText', id: seq, snapshot });
    }
    if (COMBAT_EFFECT_TYPE_SET.has(type)) {
      const t = readNow(msg.nowMs);
      if (t === null) return { ok: false, reason: 'invalidNowMs' };
      const res = effectTracker.apply(msg);
      if (!res.applied) return { ok: false, reason: 'unhandledEffect' };
      const snapshot = emit(t);
      return Object.freeze({ ok: true, type, snapshot });
    }
    if (type === 'hit') return recordHitInternal(msg, true);
    if (type === 'heal') return recordHealInternal(msg, true);
    if (type === 'kill') return recordKillInternal(msg, true);

    return { ok: false, reason: 'unsupportedMessage' };
  }

  function applyPacket(bytes) {
    if (!isUint8View(bytes) || bytes.byteLength < 6) {
      return { ok: false, reason: 'invalidPacket' };
    }
    try {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const cmd = dv.getUint32(2, true);

      if (cmd === OPCODE_OBJ_CONTROLLER) {
        if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          return { ok: false, reason: 'truncatedControllerPacket' };
        }
        const code = dv.getInt32(10, true);
        const payload = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        const decoded =
          code === CM_COMBAT_ACTION
            ? parseCombatAction(payload)
            : parseParityControllerPayload(code, payload);
        if (!decoded) return { ok: false, reason: 'unknownControllerCode', code };
        return applyMessage(decoded);
      }

      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        const objMsg = parseParityObjectMessage(bytes);
        if (!objMsg) return { ok: false, reason: 'unknownObjectMessage' };
        return applyMessage(objMsg);
      }

      const combatMsg = parseCombatMessage(bytes);
      if (combatMsg) {
        return applyMessage(combatMsg);
      }

      const parityMsg = parseParityMessage(bytes);
      if (parityMsg) {
        return applyMessage(parityMsg);
      }

      return { ok: false, reason: 'unknownOpcode' };
    } catch {
      return { ok: false, reason: 'protocolError' };
    }
  }

  function startEncounter(label, nowMs) {
    const t = readNow(nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };
    ensureSessionStarted(t);
    nextEncounterId += 1;
    const cleanLabel = sanitizeText(label, 64) || `Encounter #${nextEncounterId}`;
    encounter = {
      id: nextEncounterId,
      active: true,
      label: cleanLabel,
      startedAtMs: t,
      endedAtMs: null,
      damageDone: 0,
      damageTaken: 0,
      healingDone: 0,
      overhealDone: 0,
      kills: 0,
      xp: 0,
      credits: 0,
    };
    breakdown = createZeroBreakdown();
    actors.clear();
    abilities.clear();
    windowSamples.length = 0;
    const snapshot = emit(t);
    return Object.freeze({ ok: true, id: encounter.id, label: cleanLabel, snapshot });
  }

  function endEncounter(nowMs) {
    const t = readNow(nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };
    if (!encounter.active) {
      return Object.freeze({ ok: false, reason: 'noActiveEncounter', snapshot: buildSnapshot(t) });
    }
    encounter.active = false;
    encounter.endedAtMs = t;
    const snapshot = emit(t);
    return Object.freeze({
      ok: true,
      id: encounter.id,
      durationMs: getEncounterDurationMs(t),
      snapshot,
    });
  }

  function resetSession(nowMs) {
    const t = readNow(nowMs);
    if (t === null) return { ok: false, reason: 'invalidNowMs' };
    encounter = {
      id: 0,
      active: false,
      label: '',
      startedAtMs: null,
      endedAtMs: null,
      damageDone: 0,
      damageTaken: 0,
      healingDone: 0,
      overhealDone: 0,
      kills: 0,
      xp: 0,
      credits: 0,
    };
    session = {
      startedAtMs: null,
      damageDone: 0,
      damageTaken: 0,
      healingDone: 0,
      overhealDone: 0,
      kills: 0,
      xp: 0,
      credits: 0,
    };
    breakdown = createZeroBreakdown();
    actors.clear();
    abilities.clear();
    spamLog.length = 0;
    killLog.length = 0;
    windowSamples.length = 0;
    lastTargetVitals = null;
    lastActionInfo = null;
    effectTracker.clear();
    return emit(t);
  }

  function reset() {
    currentNowMs = initialNowMs;
    nextSeq = 1;
    nextEncounterId = 0;
    return resetSession(initialNowMs);
  }

  function tick(nowMs) {
    if (nowMs !== undefined && (typeof nowMs !== 'number' || !Number.isFinite(nowMs))) {
      return { ok: false, reason: 'invalidNowMs', nowMs: currentNowMs };
    }
    const t = readNow(nowMs);
    const pruned = pruneWindow(t);
    const snapshot = pruned ? emit(t) : buildSnapshot(t);
    return Object.freeze({ ok: true, nowMs: t, pruned, snapshot });
  }

  function getSnapshot(nowMs) {
    const t = readNow(nowMs);
    if (t === null) return buildSnapshot(currentNowMs);
    return buildSnapshot(t);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      const oldest = subscribers.values().next().value;
      if (oldest !== undefined) subscribers.delete(oldest);
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    recordHit: (evt) => recordHitInternal(evt, true),
    recordHeal: (evt) => recordHealInternal(evt, true),
    recordKill: (evt) => recordKillInternal(evt, true),
    startEncounter,
    endEncounter,
    resetSession,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

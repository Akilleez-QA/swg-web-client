// Live R108 Creature AI Threat Table, Aggro Leash & Taunt Hitter runtime.
// Models classic SWG NPC threat/aggro mechanics: sorted hate list, melee/ranged
// pull hysteresis (110%/130%), timed taunt forced-top override, aggro dump
// reduction, leash distance reset & evade state, prototype-key & non-finite
// guards, bounded caps, and deep-frozen immutable snapshots.
//
// Pure, zero-host-path ESM (zero node:* imports, zero Buffer, zero DOM globals).
// Deterministic when callers drive time via explicit nowMs or opts.clock.
//
// Reuses:
//   - ./combat-state-rules.js (CREATURE_STATES, POSTURES, PVP_FACTIONS, PVP_FLAGS,
//                              classifyConLevel, computeHamPoolState, decodePvpFlags,
//                              decodeStateBitmask, getPostureName, isAlignedFaction)
//   - ./ui-mediators.js       (SAFE_KEY_RE)
//   - ./index.js              (getParityCoverageSummary, PARITY_WIRE_MESSAGE_NAMES)

import {
  CREATURE_STATES,
  POSTURES,
  PVP_FACTIONS,
  PVP_FLAGS,
  classifyConLevel,
  computeHamPoolState,
  decodePvpFlags,
  decodeStateBitmask,
  getPostureName,
  isAlignedFaction,
} from './combat-state-rules.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityCoverageSummary,
} from './index.js';

export const MOB_AI_STATES = Object.freeze({
  IDLE: 'idle',
  COMBAT: 'combat',
  TAUNTED: 'taunted',
  EVADING: 'evading',
  DEAD: 'dead',
});

export const ATTACK_MODES = Object.freeze({
  MELEE: 'melee',
  RANGED: 'ranged',
});

export const THREAT_HYSTERESIS = Object.freeze({
  melee: 1.1,
  ranged: 1.3,
});

export const THREAT_KINDS = Object.freeze([
  'damage',
  'heal',
  'taunt',
  'debuff',
  'buff',
  'proximity',
  'assist',
  'other',
]);

export const THREAT_DEFAULTS = Object.freeze({
  meleePullRatio: THREAT_HYSTERESIS.melee,
  rangedPullRatio: THREAT_HYSTERESIS.ranged,
  defaultTauntDurationMs: 6_000,
  defaultLeashDistance: 64,
  defaultEvadeDurationMs: 4_000,
  defaultPlayerLevel: 50,
  defaultMobLevel: 50,
  defaultMobHp: 1_000,
  maxMobs: 64,
  maxActorsPerMob: 64,
  maxLogEntries: 128,
  maxListeners: 64,
  maxTextLen: 64,
});

const THREAT_KIND_SET = new Set(THREAT_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const FLOAT_EPSILON = 1e-9;
const HAS_COMBAT_WIRE = PARITY_WIRE_MESSAGE_NAMES.includes('PlayMusicMessage');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return (
    typeof key !== 'string' ||
    FORBIDDEN_KEYS.has(key) ||
    FORBIDDEN_KEYS.has(key.toLowerCase())
  );
}

function isSafeId(id) {
  return typeof id === 'string' && SAFE_KEY_RE.test(id) && !isForbiddenKey(id);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(value, maxLen = THREAT_DEFAULTS.maxTextLen) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return '';
  }
  const raw = String(value);
  if (!raw) return '';
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function normalizeStateMask(raw) {
  if (typeof raw === 'bigint' && raw >= 0n) return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return BigInt(raw);
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    try {
      return BigInt(raw);
    } catch {
      return 0n;
    }
  }
  return 0n;
}

function setCombatBit(mask, active) {
  const bit = 1n << BigInt(CREATURE_STATES.Combat);
  return active ? mask | bit : mask & ~bit;
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function compareThreatEntries(a, b) {
  if (Math.abs(b.threat - a.threat) > FLOAT_EPSILON) {
    return b.threat - a.threat;
  }
  if (a.actorId < b.actorId) return -1;
  if (a.actorId > b.actorId) return 1;
  return 0;
}

function pickTopActor(mob, excludeTaunt = false) {
  let best = null;
  for (const entry of mob.threat.values()) {
    if (excludeTaunt && entry.actorId === mob.tauntActorId) continue;
    if (entry.threat <= 0) continue;
    if (!best || compareThreatEntries(entry, best) < 0) {
      best = entry;
    }
  }
  return best;
}

function buildSortedEntries(mob, nowMs) {
  const tauntActive = mob.tauntActorId !== null &&
    mob.tauntExpiresAtMs !== null &&
    nowMs < mob.tauntExpiresAtMs;
  const tauntRemainingMs = tauntActive ? Math.max(0, mob.tauntExpiresAtMs - nowMs) : 0;

  const list = [];
  for (const entry of mob.threat.values()) {
    list.push(entry);
  }
  list.sort((a, b) => {
    if (tauntActive) {
      if (a.actorId === mob.tauntActorId && b.actorId !== mob.tauntActorId) return -1;
      if (b.actorId === mob.tauntActorId && a.actorId !== mob.tauntActorId) return 1;
    }
    return compareThreatEntries(a, b);
  });

  const topThreat = list.length > 0
    ? list.reduce((max, e) => (e.threat > max ? e.threat : max), 0)
    : 0;
  const currentTargetEntry = mob.targetActorId !== null ? mob.threat.get(mob.targetActorId) : null;
  const currentTargetThreat = currentTargetEntry ? currentTargetEntry.threat : 0;

  return {
    tauntActive,
    tauntRemainingMs,
    rows: list.map((entry, idx) => {
      const isTarget = entry.actorId === mob.targetActorId;
      const isTaunted = tauntActive && entry.actorId === mob.tauntActorId;
      const pullRatio = entry.isRanged ? mob.rangedPullRatio : mob.meleePullRatio;
      const pullThresholdThreat = isTarget ? 0 : currentTargetThreat * pullRatio;
      const percentOfTop = topThreat > 0 ? Math.min(100, (entry.threat / topThreat) * 100) : 0;
      const barRatio = topThreat > 0 ? Math.min(1, Math.max(0, entry.threat / topThreat)) : 0;
      return {
        rank: idx + 1,
        actorId: entry.actorId,
        label: entry.label,
        threat: entry.threat,
        peakThreat: entry.peakThreat,
        percentOfTop,
        barRatio,
        pullRatio,
        pullThresholdThreat,
        isTarget,
        isTaunted,
        tauntRemainingMs: isTaunted ? tauntRemainingMs : 0,
        isRanged: entry.isRanged,
        lastKind: entry.lastKind,
        hits: entry.hits,
        lastUpdatedMs: entry.lastUpdatedMs,
      };
    }),
  };
}

function resolveKindMultipliers(raw) {
  const map = new Map();
  for (let i = 0; i < THREAT_KINDS.length; i += 1) {
    const kind = THREAT_KINDS[i];
    if (
      isPlainObject(raw) &&
      !isForbiddenKey(kind) &&
      Object.hasOwn(raw, kind) &&
      isFiniteNumber(raw[kind]) &&
      raw[kind] >= 0
    ) {
      map.set(kind, raw[kind]);
    } else {
      map.set(kind, 1);
    }
  }
  return map;
}

export function createCreatureAiThreatRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {};
  const maxMobs = clampInt(safeOpts.maxMobs, THREAT_DEFAULTS.maxMobs, 1, 512);
  const maxActorsPerMob = clampInt(safeOpts.maxActorsPerMob, THREAT_DEFAULTS.maxActorsPerMob, 1, 512);
  const maxLogEntries = clampInt(safeOpts.maxLogEntries, THREAT_DEFAULTS.maxLogEntries, 1, 1024);
  const maxListeners = clampInt(safeOpts.maxListeners, THREAT_DEFAULTS.maxListeners, 1, 256);
  const maxTextLen = clampInt(safeOpts.maxTextLen, THREAT_DEFAULTS.maxTextLen, 8, 256);

  const defaultMeleeRatio = isFiniteNumber(safeOpts.meleePullRatio) && safeOpts.meleePullRatio >= 1
    ? safeOpts.meleePullRatio
    : THREAT_DEFAULTS.meleePullRatio;
  const defaultRangedRatio = isFiniteNumber(safeOpts.rangedPullRatio) && safeOpts.rangedPullRatio >= 1
    ? safeOpts.rangedPullRatio
    : THREAT_DEFAULTS.rangedPullRatio;
  const defaultTauntDurationMs = isFiniteNumber(safeOpts.tauntDurationMs) && safeOpts.tauntDurationMs > 0
    ? safeOpts.tauntDurationMs
    : THREAT_DEFAULTS.defaultTauntDurationMs;
  const defaultLeashDistance = isFiniteNumber(safeOpts.leashDistance) && safeOpts.leashDistance > 0
    ? safeOpts.leashDistance
    : THREAT_DEFAULTS.defaultLeashDistance;
  const defaultEvadeDurationMs = isFiniteNumber(safeOpts.evadeDurationMs) && safeOpts.evadeDurationMs >= 0
    ? safeOpts.evadeDurationMs
    : THREAT_DEFAULTS.defaultEvadeDurationMs;
  const playerLevel = clampInt(safeOpts.playerLevel, THREAT_DEFAULTS.defaultPlayerLevel, 1, 200);
  const kindMultipliers = resolveKindMultipliers(safeOpts.kindMultipliers);
  const clockFn = typeof safeOpts.clock === 'function' ? safeOpts.clock : null;
  const initialNowMs = isFiniteNumber(safeOpts.initialNowMs) ? safeOpts.initialNowMs : 0;

  let currentNowMs = initialNowMs;
  let seq = 0;
  let selectedMobId = null;
  const mobs = new Map();
  const log = [];
  const listeners = new Set();

  const paritySummary = getParityCoverageSummary();

  function readClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs)) return null;
      if (explicitNowMs > currentNowMs) currentNowMs = explicitNowMs;
      return currentNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNumber(sampled) && sampled > currentNowMs) {
        currentNowMs = sampled;
      }
    }
    return currentNowMs;
  }

  function peekClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      return isFiniteNumber(explicitNowMs) ? explicitNowMs : currentNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNumber(sampled) && sampled >= currentNowMs) {
        return sampled;
      }
    }
    return currentNowMs;
  }

  function pushLog(type, mobId, actorId, detail, nowMs) {
    seq += 1;
    log.push({
      seq,
      nowMs,
      type,
      mobId: mobId ?? null,
      actorId: actorId ?? null,
      detail: sanitizeText(detail, 128),
    });
    if (log.length > maxLogEntries) {
      log.splice(0, log.length - maxLogEntries);
    }
  }

  function expireTauntIfDue(mob, nowMs) {
    if (mob.tauntActorId === null || mob.tauntExpiresAtMs === null) return false;
    if (nowMs < mob.tauntExpiresAtMs) return false;

    const expiredActor = mob.tauntActorId;
    mob.tauntActorId = null;
    mob.tauntExpiresAtMs = null;

    const top = pickTopActor(mob, false);
    if (top) {
      mob.targetActorId = top.actorId;
      mob.aiState = MOB_AI_STATES.COMBAT;
      mob.states = setCombatBit(mob.states, true);
    } else {
      mob.targetActorId = null;
      mob.aiState = MOB_AI_STATES.IDLE;
      mob.states = setCombatBit(mob.states, false);
    }
    pushLog(
      'taunt_expired',
      mob.id,
      expiredActor,
      `Taunt expired; target -> ${mob.targetActorId ?? 'none'}`,
      nowMs,
    );
    return true;
  }

  function completeEvadeIfDue(mob, nowMs) {
    if (mob.aiState !== MOB_AI_STATES.EVADING) return false;
    if (mob.evadeUntilMs !== null && nowMs < mob.evadeUntilMs) return false;

    mob.distance = 0;
    mob.evadeUntilMs = null;
    mob.aiState = MOB_AI_STATES.IDLE;
    mob.states = setCombatBit(mob.states, false);
    mob.hp = Math.max(0, mob.maxHp - mob.wounds);
    mob.lastResetAtMs = nowMs;
    pushLog('evade_reset', mob.id, null, 'Evade complete; leash reset to idle', nowMs);
    return true;
  }

  function ensureActorCap(mob, actorId, incomingThreat) {
    if (mob.threat.has(actorId)) return { ok: true };
    if (mob.threat.size < maxActorsPerMob) return { ok: true };

    let victim = null;
    for (const candidate of mob.threat.values()) {
      if (candidate.actorId === mob.targetActorId || candidate.actorId === mob.tauntActorId) {
        continue;
      }
      if (!victim || compareThreatEntries(candidate, victim) > 0) {
        victim = candidate;
      }
    }
    if (!victim) return fail('actor_cap_reached', 'Mob threat table is full');
    if (incomingThreat < victim.threat) {
      return fail('actor_cap_reached', 'Threat too low to enter full threat table');
    }
    mob.threat.delete(victim.actorId);
    return { ok: true };
  }

  function serializeMob(mob, nowMs, includeThreatTable) {
    const decodedStates = decodeStateBitmask(mob.states);
    const decodedPvp = decodePvpFlags(mob.pvpFlags);
    const ham = computeHamPoolState(mob.hp, mob.maxHp, mob.wounds);
    const con = classifyConLevel(playerLevel, mob.level);
    const { tauntActive, tauntRemainingMs, rows } = buildSortedEntries(mob, nowMs);
    const evadeRemainingMs = mob.aiState === MOB_AI_STATES.EVADING && mob.evadeUntilMs !== null
      ? Math.max(0, mob.evadeUntilMs - nowMs)
      : 0;

    const base = {
      id: mob.id,
      name: mob.name,
      level: mob.level,
      con: {
        tier: con.tier,
        conIndex: con.conIndex,
        delta: con.delta,
      },
      attackMode: mob.attackMode,
      aiState: mob.aiState,
      targetActorId: mob.targetActorId,
      tauntActorId: tauntActive ? mob.tauntActorId : null,
      tauntActive,
      tauntExpiresAtMs: tauntActive ? mob.tauntExpiresAtMs : null,
      tauntRemainingMs,
      evadeUntilMs: mob.aiState === MOB_AI_STATES.EVADING ? mob.evadeUntilMs : null,
      evadeRemainingMs,
      distance: mob.distance,
      leashDistance: mob.leashDistance,
      leashRatio: mob.leashDistance > 0 ? Math.min(1, mob.distance / mob.leashDistance) : 0,
      meleePullRatio: mob.meleePullRatio,
      rangedPullRatio: mob.rangedPullRatio,
      tauntDurationMs: mob.tauntDurationMs,
      evadeDurationMs: mob.evadeDurationMs,
      posture: mob.posture,
      postureName: getPostureName(mob.posture),
      states: mob.states.toString(),
      stateNames: decodedStates.names,
      pvpFlags: mob.pvpFlags,
      pvp: {
        attackable: decodedPvp.attackable,
        overt: decodedPvp.overt,
        tef: decodedPvp.tef,
        enemy: decodedPvp.enemy,
      },
      factionId: mob.factionId,
      alignedFaction: isAlignedFaction(mob.factionId),
      ham: {
        current: ham.clampedCurrent,
        max: ham.max,
        wounds: ham.wounds,
        effectiveMax: ham.effectiveMax,
        ratio: ham.ratio,
        incapacitated: ham.incapacitated,
      },
      threatCount: rows.length,
      topThreat: rows.length > 0 ? rows[0].threat : 0,
      tauntCount: mob.tauntCount,
      aggroDropCount: mob.aggroDropCount,
      leashTrips: mob.leashTrips,
      resetCount: mob.resetCount,
      lastResetAtMs: mob.lastResetAtMs,
    };

    if (includeThreatTable) {
      base.threatTable = rows;
    }
    return base;
  }

  function buildSnapshot(nowMs) {
    const t = peekClock(nowMs);
    const mobSummaries = [];
    let selectedDetail = null;
    for (const mob of mobs.values()) {
      const isSelected = mob.id === selectedMobId;
      mobSummaries.push(serializeMob(mob, t, false));
      if (isSelected) {
        selectedDetail = serializeMob(mob, t, true);
      }
    }
    return deepFreeze({
      nowMs: t,
      selectedMobId,
      mobCount: mobs.size,
      mobs: mobSummaries,
      selectedMob: selectedDetail,
      threatTable: selectedDetail ? selectedDetail.threatTable : [],
      log: log.map((entry) => ({ ...entry })),
      limits: {
        maxMobs,
        maxActorsPerMob,
        maxLogEntries,
        maxListeners,
      },
      hysteresis: {
        meleePullRatio: defaultMeleeRatio,
        rangedPullRatio: defaultRangedRatio,
      },
      parity: {
        wireMessages: paritySummary.wireMessages,
        uiMediatorModels: paritySummary.uiMediatorModels,
        combatWirePresent: HAS_COMBAT_WIRE,
      },
    });
  }

  function notify(nowMs) {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function registerMob(input) {
    if (!isPlainObject(input)) {
      return fail('invalid_mob', 'Mob definition must be an object');
    }
    const rawId = Object.hasOwn(input, 'id') ? input.id : input.mobId;
    if (!isSafeId(rawId)) {
      return fail('invalid_mob_id', 'Mob id must match SAFE_KEY_RE and not be a prototype key');
    }
    if (!mobs.has(rawId) && mobs.size >= maxMobs) {
      return fail('mob_cap_reached', `Maximum mob cap (${maxMobs}) reached`);
    }

    const level = Object.hasOwn(input, 'level')
      ? (isFiniteNumber(input.level) && Number.isInteger(input.level) && input.level >= 1
        ? input.level
        : null)
      : THREAT_DEFAULTS.defaultMobLevel;
    if (level === null) {
      return fail('invalid_level', 'Mob level must be a positive integer');
    }

    const leashDistance = Object.hasOwn(input, 'leashDistance')
      ? (isFiniteNumber(input.leashDistance) && input.leashDistance > 0 ? input.leashDistance : null)
      : defaultLeashDistance;
    if (leashDistance === null) {
      return fail('invalid_leash_distance', 'leashDistance must be a finite positive number');
    }

    const distance = Object.hasOwn(input, 'distance')
      ? (isFiniteNumber(input.distance) && input.distance >= 0 ? input.distance : null)
      : 0;
    if (distance === null) {
      return fail('invalid_distance', 'distance must be a finite non-negative number');
    }

    const maxHp = Object.hasOwn(input, 'maxHp')
      ? (isFiniteNumber(input.maxHp) && input.maxHp > 0 ? input.maxHp : null)
      : THREAT_DEFAULTS.defaultMobHp;
    if (maxHp === null) {
      return fail('invalid_hp', 'maxHp must be a finite positive number');
    }

    const hp = Object.hasOwn(input, 'hp')
      ? (isFiniteNumber(input.hp) && input.hp >= 0 ? input.hp : null)
      : maxHp;
    if (hp === null) {
      return fail('invalid_hp', 'hp must be a finite non-negative number');
    }

    const wounds = Object.hasOwn(input, 'wounds')
      ? (isFiniteNumber(input.wounds) && input.wounds >= 0 ? input.wounds : null)
      : 0;
    if (wounds === null) {
      return fail('invalid_wounds', 'wounds must be a finite non-negative number');
    }

    const meleePullRatio = Object.hasOwn(input, 'meleePullRatio')
      ? (isFiniteNumber(input.meleePullRatio) && input.meleePullRatio >= 1 ? input.meleePullRatio : null)
      : defaultMeleeRatio;
    if (meleePullRatio === null) {
      return fail('invalid_hysteresis', 'meleePullRatio must be a finite number >= 1');
    }

    const rangedPullRatio = Object.hasOwn(input, 'rangedPullRatio')
      ? (isFiniteNumber(input.rangedPullRatio) && input.rangedPullRatio >= 1 ? input.rangedPullRatio : null)
      : defaultRangedRatio;
    if (rangedPullRatio === null) {
      return fail('invalid_hysteresis', 'rangedPullRatio must be a finite number >= 1');
    }

    const tauntDurationMs = Object.hasOwn(input, 'tauntDurationMs')
      ? (isFiniteNumber(input.tauntDurationMs) && input.tauntDurationMs > 0 ? input.tauntDurationMs : null)
      : defaultTauntDurationMs;
    if (tauntDurationMs === null) {
      return fail('invalid_taunt_duration', 'tauntDurationMs must be a finite positive number');
    }

    const evadeDurationMs = Object.hasOwn(input, 'evadeDurationMs')
      ? (isFiniteNumber(input.evadeDurationMs) && input.evadeDurationMs >= 0 ? input.evadeDurationMs : null)
      : defaultEvadeDurationMs;
    if (evadeDurationMs === null) {
      return fail('invalid_evade_duration', 'evadeDurationMs must be a finite non-negative number');
    }

    const attackMode = input.attackMode === ATTACK_MODES.RANGED
      ? ATTACK_MODES.RANGED
      : ATTACK_MODES.MELEE;

    const rawPosture = Object.hasOwn(input, 'posture') ? input.posture : POSTURES.Upright;
    const posture = getPostureName(rawPosture) !== null ? rawPosture : POSTURES.Upright;
    const states = normalizeStateMask(Object.hasOwn(input, 'states') ? input.states : 0n);
    const rawPvpFlags = Object.hasOwn(input, 'pvpFlags')
      ? input.pvpFlags
      : (PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou);
    const pvpFlags = Number.isInteger(rawPvpFlags) && rawPvpFlags >= 0 && rawPvpFlags <= 0xffffffff
      ? rawPvpFlags
      : (PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou);
    const factionId = Object.hasOwn(input, 'factionId') && Number.isInteger(input.factionId)
      ? input.factionId
      : PVP_FACTIONS.Neutral;

    const name = sanitizeText(
      Object.hasOwn(input, 'name') ? input.name : rawId,
      maxTextLen,
    ) || rawId;

    const ham = computeHamPoolState(hp, maxHp, wounds);
    const isDead = posture === POSTURES.Dead || ham.incapacitated;
    const nowMs = readClock(Object.hasOwn(input, 'nowMs') ? input.nowMs : undefined);
    if (nowMs === null) {
      return fail('invalid_time', 'nowMs must be a finite number');
    }

    const mob = {
      id: rawId,
      name,
      level,
      attackMode,
      aiState: isDead ? MOB_AI_STATES.DEAD : MOB_AI_STATES.IDLE,
      targetActorId: null,
      tauntActorId: null,
      tauntExpiresAtMs: null,
      evadeUntilMs: null,
      distance,
      leashDistance,
      meleePullRatio,
      rangedPullRatio,
      tauntDurationMs,
      evadeDurationMs,
      posture,
      states,
      pvpFlags,
      factionId,
      hp,
      maxHp,
      wounds,
      threat: new Map(),
      tauntCount: 0,
      aggroDropCount: 0,
      leashTrips: 0,
      resetCount: 0,
      lastResetAtMs: null,
    };

    mobs.set(rawId, mob);
    if (selectedMobId === null) selectedMobId = rawId;
    pushLog('register_mob', rawId, null, `Registered ${name} (Lv ${level}, leash ${leashDistance}m)`, nowMs);
    notify(nowMs);
    return Object.freeze({ ok: true, mobId: rawId });
  }

  function selectMob(mobId) {
    if (!isSafeId(mobId)) {
      return fail('invalid_mob_id', 'Mob id must match SAFE_KEY_RE and not be a prototype key');
    }
    if (!mobs.has(mobId)) {
      return fail('mob_not_found', `Unknown mob: ${mobId}`);
    }
    selectedMobId = mobId;
    notify();
    return Object.freeze({ ok: true, mobId });
  }

  function recordThreat(mobId, actorId, amount, kind = 'damage', extra = undefined) {
    if (!isSafeId(mobId)) return fail('invalid_mob_id', 'Invalid mob id');
    if (!isSafeId(actorId)) return fail('invalid_actor_id', 'Invalid actor id');
    if (!isFiniteNumber(amount) || amount < 0) {
      return fail('invalid_amount', 'Threat amount must be a finite non-negative number');
    }
    const mob = mobs.get(mobId);
    if (!mob) return fail('mob_not_found', `Unknown mob: ${mobId}`);

    const optsExtra = isPlainObject(extra) ? extra : null;
    const nowMs = readClock(optsExtra && Object.hasOwn(optsExtra, 'nowMs') ? optsExtra.nowMs : undefined);
    if (nowMs === null) return fail('invalid_time', 'nowMs must be a finite number');

    completeEvadeIfDue(mob, nowMs);
    if (mob.aiState === MOB_AI_STATES.EVADING) {
      return fail('mob_evading', 'Cannot record threat while mob is evading');
    }
    if (mob.aiState === MOB_AI_STATES.DEAD) {
      return fail('mob_dead', 'Cannot record threat on a dead mob');
    }

    expireTauntIfDue(mob, nowMs);

    const normKind = typeof kind === 'string' && THREAT_KIND_SET.has(kind) ? kind : 'other';
    const multiplier = kindMultipliers.get(normKind) ?? 1;
    const applied = amount * multiplier;
    if (!isFiniteNumber(applied)) {
      return fail('invalid_amount', 'Computed threat must be finite');
    }

    const capCheck = ensureActorCap(mob, actorId, applied);
    if (!capCheck.ok) return capCheck;

    const existing = mob.threat.get(actorId);
    const label = optsExtra && Object.hasOwn(optsExtra, 'label')
      ? (sanitizeText(optsExtra.label, maxTextLen) || actorId)
      : (existing ? existing.label : actorId);
    const isRanged = optsExtra && Object.hasOwn(optsExtra, 'isRanged')
      ? Boolean(optsExtra.isRanged)
      : (existing ? existing.isRanged : mob.attackMode === ATTACK_MODES.RANGED);

    let entry = existing;
    if (!entry) {
      entry = {
        actorId,
        label,
        threat: 0,
        peakThreat: 0,
        hits: 0,
        lastKind: normKind,
        lastUpdatedMs: nowMs,
        isRanged,
      };
      mob.threat.set(actorId, entry);
    }

    entry.label = label;
    entry.isRanged = isRanged;
    entry.threat += applied;
    if (!isFiniteNumber(entry.threat)) {
      entry.threat = Number.MAX_VALUE;
    }
    if (entry.threat > entry.peakThreat) entry.peakThreat = entry.threat;
    entry.hits += 1;
    entry.lastKind = normKind;
    entry.lastUpdatedMs = nowMs;

    const tauntActive = mob.tauntActorId !== null &&
      mob.tauntExpiresAtMs !== null &&
      nowMs < mob.tauntExpiresAtMs;

    let pulled = false;
    if (tauntActive) {
      mob.targetActorId = mob.tauntActorId;
      mob.aiState = MOB_AI_STATES.TAUNTED;
      mob.states = setCombatBit(mob.states, true);
    } else if (mob.targetActorId === null || !mob.threat.has(mob.targetActorId)) {
      if (entry.threat > 0) {
        mob.targetActorId = actorId;
        mob.aiState = MOB_AI_STATES.COMBAT;
        mob.states = setCombatBit(mob.states, true);
        pulled = true;
      }
    } else if (actorId !== mob.targetActorId) {
      const currentEntry = mob.threat.get(mob.targetActorId);
      const currentThreat = currentEntry ? currentEntry.threat : 0;
      const ratio = entry.isRanged ? mob.rangedPullRatio : mob.meleePullRatio;
      const threshold = currentThreat * ratio;
      if (currentThreat <= 0 ? entry.threat > 0 : entry.threat + FLOAT_EPSILON >= threshold) {
        mob.targetActorId = actorId;
        mob.aiState = MOB_AI_STATES.COMBAT;
        mob.states = setCombatBit(mob.states, true);
        pulled = true;
        pushLog(
          'aggro_pull',
          mobId,
          actorId,
          `${actorId} pulled aggro (${entry.threat} >= ${Math.round(ratio * 100)}% of ${currentThreat})`,
          nowMs,
        );
      }
    }

    pushLog('threat', mobId, actorId, `+${applied} ${normKind} (total ${entry.threat})`, nowMs);
    notify(nowMs);
    return Object.freeze({
      ok: true,
      mobId,
      actorId,
      threat: entry.threat,
      targetActorId: mob.targetActorId,
      pulled,
    });
  }

  function applyTaunt(mobId, actorId, nowMs = undefined) {
    if (!isSafeId(mobId)) return fail('invalid_mob_id', 'Invalid mob id');
    if (!isSafeId(actorId)) return fail('invalid_actor_id', 'Invalid actor id');
    const t = readClock(nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const mob = mobs.get(mobId);
    if (!mob) return fail('mob_not_found', `Unknown mob: ${mobId}`);

    completeEvadeIfDue(mob, t);
    if (mob.aiState === MOB_AI_STATES.EVADING) {
      return fail('mob_evading', 'Cannot taunt while mob is evading');
    }
    if (mob.aiState === MOB_AI_STATES.DEAD) {
      return fail('mob_dead', 'Cannot taunt a dead mob');
    }

    const currentTop = pickTopActor(mob, false);
    const topThreat = currentTop ? currentTop.threat : 0;

    const capCheck = ensureActorCap(mob, actorId, topThreat);
    if (!capCheck.ok) return capCheck;

    let entry = mob.threat.get(actorId);
    if (!entry) {
      entry = {
        actorId,
        label: actorId,
        threat: 0,
        peakThreat: 0,
        hits: 0,
        lastKind: 'taunt',
        lastUpdatedMs: t,
        isRanged: false,
      };
      mob.threat.set(actorId, entry);
    }

    if (entry.threat < topThreat) {
      entry.threat = topThreat;
    }
    if (entry.threat > entry.peakThreat) {
      entry.peakThreat = entry.threat;
    }
    entry.hits += 1;
    entry.lastKind = 'taunt';
    entry.lastUpdatedMs = t;

    mob.tauntActorId = actorId;
    mob.tauntExpiresAtMs = t + mob.tauntDurationMs;
    mob.targetActorId = actorId;
    mob.aiState = MOB_AI_STATES.TAUNTED;
    mob.states = setCombatBit(mob.states, true);
    mob.tauntCount += 1;

    pushLog(
      'taunt',
      mobId,
      actorId,
      `Taunted for ${mob.tauntDurationMs}ms (matched threat ${entry.threat})`,
      t,
    );
    notify(t);
    return Object.freeze({
      ok: true,
      mobId,
      actorId,
      threat: entry.threat,
      targetActorId: mob.targetActorId,
      tauntExpiresAtMs: mob.tauntExpiresAtMs,
    });
  }

  function applyAggroDrop(mobId, actorId, pct, nowMs = undefined) {
    if (!isSafeId(mobId)) return fail('invalid_mob_id', 'Invalid mob id');
    if (!isSafeId(actorId)) return fail('invalid_actor_id', 'Invalid actor id');
    if (!isFiniteNumber(pct) || pct < 0 || pct > 100) {
      return fail('invalid_pct', 'Aggro drop percentage must be a finite number in [0, 100]');
    }
    const t = readClock(nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const mob = mobs.get(mobId);
    if (!mob) return fail('mob_not_found', `Unknown mob: ${mobId}`);

    expireTauntIfDue(mob, t);

    const entry = mob.threat.get(actorId);
    if (!entry) {
      return fail('actor_not_found', `Actor ${actorId} has no threat on ${mobId}`);
    }

    const previousThreat = entry.threat;
    const nextThreat = pct >= 100 ? 0 : Math.max(0, previousThreat * (1 - pct / 100));
    entry.threat = nextThreat;
    entry.lastUpdatedMs = t;
    mob.aggroDropCount += 1;

    if (nextThreat <= 0) {
      mob.threat.delete(actorId);
      if (mob.tauntActorId === actorId) {
        mob.tauntActorId = null;
        mob.tauntExpiresAtMs = null;
      }
    }

    const tauntActive = mob.tauntActorId !== null &&
      mob.tauntExpiresAtMs !== null &&
      t < mob.tauntExpiresAtMs;

    if (!tauntActive && mob.aiState !== MOB_AI_STATES.EVADING && mob.aiState !== MOB_AI_STATES.DEAD) {
      const top = pickTopActor(mob, false);
      if (top) {
        mob.targetActorId = top.actorId;
        mob.aiState = MOB_AI_STATES.COMBAT;
        mob.states = setCombatBit(mob.states, true);
      } else {
        mob.targetActorId = null;
        mob.aiState = MOB_AI_STATES.IDLE;
        mob.states = setCombatBit(mob.states, false);
      }
    }

    pushLog(
      'aggro_drop',
      mobId,
      actorId,
      `Dropped ${pct}% threat (${previousThreat} -> ${nextThreat})`,
      t,
    );
    notify(t);
    return Object.freeze({
      ok: true,
      mobId,
      actorId,
      previousThreat,
      threat: nextThreat,
      targetActorId: mob.targetActorId,
    });
  }

  function updateMobDistance(mobId, dist, nowMs = undefined) {
    if (!isSafeId(mobId)) return fail('invalid_mob_id', 'Invalid mob id');
    if (!isFiniteNumber(dist) || dist < 0) {
      return fail('invalid_distance', 'Distance must be a finite non-negative number');
    }
    const t = readClock(nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const mob = mobs.get(mobId);
    if (!mob) return fail('mob_not_found', `Unknown mob: ${mobId}`);

    completeEvadeIfDue(mob, t);
    mob.distance = dist;

    let leashed = false;
    if (
      dist > mob.leashDistance &&
      mob.aiState !== MOB_AI_STATES.EVADING &&
      mob.aiState !== MOB_AI_STATES.DEAD
    ) {
      leashed = true;
      mob.threat.clear();
      mob.targetActorId = null;
      mob.tauntActorId = null;
      mob.tauntExpiresAtMs = null;
      mob.aiState = MOB_AI_STATES.EVADING;
      mob.evadeUntilMs = t + mob.evadeDurationMs;
      mob.states = setCombatBit(mob.states, false);
      mob.leashTrips += 1;
      mob.resetCount += 1;
      pushLog(
        'leash_evade',
        mobId,
        null,
        `Leash broken at ${dist}m (> ${mob.leashDistance}m); evading until ${mob.evadeUntilMs}ms`,
        t,
      );
    }

    notify(t);
    return Object.freeze({
      ok: true,
      mobId,
      distance: dist,
      leashed,
      aiState: mob.aiState,
      evadeUntilMs: mob.evadeUntilMs,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number');
    }
    const t = readClock(nowMs);
    let changed = false;
    for (const mob of mobs.values()) {
      if (expireTauntIfDue(mob, t)) changed = true;
      if (completeEvadeIfDue(mob, t)) changed = true;
    }
    if (changed) notify(t);
    return Object.freeze({ ok: true, nowMs: t, changed });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (listeners.size >= maxListeners && !listeners.has(fn)) {
      return () => {};
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    mobs.clear();
    log.length = 0;
    selectedMobId = null;
    seq = 0;
    currentNowMs = initialNowMs;
    notify(currentNowMs);
    return Object.freeze({ ok: true });
  }

  return Object.freeze({
    registerMob,
    selectMob,
    recordThreat,
    applyTaunt,
    applyAggroDrop,
    updateMobDistance,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

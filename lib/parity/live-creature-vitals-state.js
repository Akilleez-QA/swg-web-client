// Live R33 Creature Vitals, Posture & Wave-6/7 State Sync runtime wired directly
// to SWG parity codecs and combat state rules in lib/parity/.
//
// Pure, zero-host-path ESM (zero node:* imports, zero Node-only globals, zero DOM globals).
// Deterministic when callers supply an explicit clock via opts.clock.
//
// Reuses:
//   - ../login.js              (opcode, Reader)
//   - ./index.js               (parseParityMessage, parseParityControllerPayload, parseParityObjectMessage)
//   - ./controller-wave6.js    (CM_setAttribute..CM_removePlayerFromSpawnQueue codes/names)
//   - ./controller-wave7.js    (CM_setMentalStateTowardClampBehavior, CM_setMentalStateDecay,
//                               CM_setOwnerId, CM_objectMenuDirty, CM_attributesDirty)
//   - ./combat-state-rules.js  (ATTRIBUTES, HAM_POOL_INDICES, POSTURES, POSTURE_NAMES,
//                               CREATURE_STATES, CREATURE_STATE_NAMES, PVP_FLAGS, PVP_FACTIONS,
//                               getPostureName, checkPostureTransition, canTransitionPosture,
//                               decodeStateBitmask, decodePvpFlags, isAlignedFaction,
//                               classifyConLevel, computeHamPoolState)
//   - ./object-baselines.js    (OBJECT_TAGS, BASELINE_PACKAGE_IDS, mergeAutoDeltaVector)

import { opcode, Reader } from '../login.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  ATTRIBUTES,
  CREATURE_STATES,
  CREATURE_STATE_NAMES,
  HAM_POOL_INDICES,
  POSTURES,
  POSTURE_NAMES,
  PVP_FACTIONS,
  classifyConLevel,
  canTransitionPosture,
  checkPostureTransition,
  computeHamPoolState,
  decodePvpFlags,
  decodeStateBitmask,
  getPostureName,
  isAlignedFaction,
} from './combat-state-rules.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  mergeAutoDeltaVector,
} from './object-baselines.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const DEFAULT_MAX_CREATURES = 128;
const DEFAULT_MAX_SPAWN_QUEUE = 128;
const DEFAULT_MAX_MENTAL_TARGETS = 32;
const DEFAULT_MAX_HISTORY = 64;
const DEFAULT_MAX_LISTENERS = 64;
const DEFAULT_MAX_TEXT_LEN = 96;
const DEFAULT_PLAYER_LEVEL = 1;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const INT64_ID_RE = /^-?\d{1,20}$/;

// All 18 CM_* controller codes owned by R33 (329-340, 342-345, 555, 556).
export const CREATURE_VITALS_CM_CODES = Object.freeze({
  CM_setAttribute: CONTROLLER_WAVE6_CODES.CM_setAttribute, // 329
  CM_setMaxAttribute: CONTROLLER_WAVE6_CODES.CM_setMaxAttribute, // 330
  CM_setMentalState: CONTROLLER_WAVE6_CODES.CM_setMentalState, // 331
  CM_setMentalStateToward: CONTROLLER_WAVE6_CODES.CM_setMentalStateToward, // 332
  CM_setCover: CONTROLLER_WAVE6_CODES.CM_setCover, // 333
  CM_setMentalStateTowardClampBehavior: CONTROLLER_WAVE7_CODES.CM_setMentalStateTowardClampBehavior, // 334
  CM_setMaxMentalState: CONTROLLER_WAVE6_CODES.CM_setMaxMentalState, // 335
  CM_setMentalStateDecay: CONTROLLER_WAVE7_CODES.CM_setMentalStateDecay, // 336
  CM_setLocomotion: CONTROLLER_WAVE6_CODES.CM_setLocomotion, // 337
  CM_setAutoAttack: CONTROLLER_WAVE6_CODES.CM_setAutoAttack, // 338
  CM_setOwnerId: CONTROLLER_WAVE7_CODES.CM_setOwnerId, // 339
  CM_setMaxHitPoints: CONTROLLER_WAVE6_CODES.CM_setMaxHitPoints, // 340
  CM_setInvulnerable: CONTROLLER_WAVE6_CODES.CM_setInvulnerable, // 342
  CM_setCombatAttitude: CONTROLLER_WAVE6_CODES.CM_setCombatAttitude, // 343
  CM_addPlayerToSpawnQueue: CONTROLLER_WAVE6_CODES.CM_addPlayerToSpawnQueue, // 344
  CM_removePlayerFromSpawnQueue: CONTROLLER_WAVE6_CODES.CM_removePlayerFromSpawnQueue, // 345
  CM_objectMenuDirty: CONTROLLER_WAVE7_CODES.CM_objectMenuDirty, // 555
  CM_attributesDirty: CONTROLLER_WAVE7_CODES.CM_attributesDirty, // 556
});

const HANDLED_CM_CODE_LIST = Object.freeze(
  Object.values(CREATURE_VITALS_CM_CODES).sort((a, b) => a - b),
);
const HANDLED_CM_CODE_SET = new Set(HANDLED_CM_CODE_LIST);

const CM_NAME_BY_CODE = new Map(
  Object.entries(CREATURE_VITALS_CM_CODES).map(([name, code]) => [code, name]),
);

// Ground truth: swgSharedUtility/src/shared/Attributes.def
export const ATTRIBUTE_NAMES = Object.freeze([
  'health',
  'constitution',
  'action',
  'stamina',
  'mind',
  'willpower',
]);

// Ground truth: swgSharedUtility/src/shared/MentalStates.def
export const MENTAL_STATES = Object.freeze({
  Invalid: -1,
  Fear: 0,
  Anger: 1,
  Interest: 2,
  Distress: 3,
  NumberOfMentalStates: 4,
});

export const MENTAL_STATE_NAMES = Object.freeze([
  'fear',
  'anger',
  'interest',
  'distress',
]);

// Ground truth: swgSharedUtility/src/shared/Locomotions.def
export const LOCOMOTIONS = Object.freeze({
  Invalid: -1,
  Standing: 0,
  Sneaking: 1,
  Walking: 2,
  Running: 3,
  Kneeling: 4,
  CrouchSneaking: 5,
  CrouchWalking: 6,
  Prone: 7,
  Crawling: 8,
  ClimbingStationary: 9,
  Climbing: 10,
  Hovering: 11,
  Flying: 12,
  LyingDown: 13,
  Sitting: 14,
  SkillAnimating: 15,
  DrivingVehicle: 16,
  RidingCreature: 17,
  KnockedDown: 18,
  Incapacitated: 19,
  Dead: 20,
  Blocking: 21,
  NumberOfLocomotions: 22,
});

export const LOCOMOTION_NAMES = Object.freeze([
  'standing',
  'sneaking',
  'walking',
  'running',
  'kneeling',
  'crouchSneaking',
  'crouchWalking',
  'prone',
  'crawling',
  'climbingStationary',
  'climbing',
  'hovering',
  'flying',
  'lyingDown',
  'sitting',
  'skillAnimating',
  'drivingVehicle',
  'ridingCreature',
  'knockedDown',
  'incapacitated',
  'dead',
  'blocking',
]);

const POSTURE_ID_BY_LOWER = new Map(
  POSTURE_NAMES.map((name, idx) => [name.toLowerCase(), idx]),
);

const STATE_BIT_BY_LOWER = new Map(
  CREATURE_STATE_NAMES.map((name, idx) => [name.toLowerCase(), idx]),
);

const ATTRIBUTE_INDEX_BY_LOWER = new Map(
  ATTRIBUTE_NAMES.map((name, idx) => [name.toLowerCase(), idx]),
);

const MENTAL_INDEX_BY_LOWER = new Map(
  MENTAL_STATE_NAMES.map((name, idx) => [name.toLowerCase(), idx]),
);

const HAM_INDEX_SET = new Set(HAM_POOL_INDICES);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function hasOwnSafe(obj, key) {
  return isPlainObject(obj) && !isForbiddenKey(key) && Object.hasOwn(obj, key);
}

function clampCap(value, fallback, min = 1, max = 4096) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function sanitizeText(value, maxLen = DEFAULT_MAX_TEXT_LEN) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeId(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'bigint') {
    return value === 0n ? null : value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value === 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    if (isForbiddenKey(value)) return null;
    const trimmed = value.trim();
    if (!trimmed || isForbiddenKey(trimmed)) return null;
    if (INT64_ID_RE.test(trimmed)) {
      try {
        const n = BigInt(trimmed);
        return n === 0n ? null : n.toString();
      } catch {
        return null;
      }
    }
    return null;
  }
  return null;
}

function toFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toFiniteInt(value) {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
    ? value
    : null;
}

function getLocomotionName(locomotion) {
  if (!Number.isInteger(locomotion) || locomotion < 0 || locomotion >= LOCOMOTIONS.NumberOfLocomotions) {
    return null;
  }
  return LOCOMOTION_NAMES[locomotion];
}

function getMentalStateName(index) {
  if (!Number.isInteger(index) || index < 0 || index >= MENTAL_STATES.NumberOfMentalStates) {
    return null;
  }
  return MENTAL_STATE_NAMES[index];
}

function getCombatAttitudeLabel(attitude) {
  switch (attitude) {
    case 0: return 'none';
    case 1: return 'evasive';
    case 2: return 'normal';
    case 3: return 'aggressive';
    default: return Number.isInteger(attitude) ? `attitude_${attitude}` : 'unknown';
  }
}

function getFactionLabel(factionId) {
  if (factionId === PVP_FACTIONS.Rebel) return 'rebel';
  if (factionId === PVP_FACTIONS.Imperial) return 'imperial';
  if (factionId === PVP_FACTIONS.Neutral) return 'neutral';
  return 'other';
}

function parseStateMask(raw) {
  if (raw === undefined || raw === null) return null;
  try {
    const decoded = decodeStateBitmask(raw);
    return decoded.raw;
  } catch {
    return null;
  }
}

function toByteView(input) {
  if (!(input instanceof Uint8Array)) return null;
  try {
    const backing = input.buffer;
    if (backing?.detached) return null;
    return new Uint8Array(backing, input.byteOffset, input.byteLength);
  } catch {
    return null;
  }
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function makeDefaultAttributeSlot() {
  return {
    current: 0,
    max: 0,
    wounds: 0,
    encumbrance: 0,
  };
}

function makeDefaultMentalSlot() {
  return {
    value: 0,
    max: 1,
    decay: 0,
  };
}

function makeDefaultFilter() {
  return {
    query: '',
    posture: null,
    state: null,
    dirtyOnly: false,
    invulnerableOnly: false,
    combatOnly: false,
    incapacitatedOnly: false,
    faction: null,
  };
}

function resolvePostureFilter(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < POSTURES.NumberOfPostures) {
    return value;
  }
  if (typeof value === 'string' && !isForbiddenKey(value)) {
    const idx = POSTURE_ID_BY_LOWER.get(value.trim().toLowerCase());
    if (idx !== undefined) return idx;
  }
  return null;
}

function resolveStateFilter(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < CREATURE_STATES.NumberOfStates) {
    return value;
  }
  if (typeof value === 'string' && !isForbiddenKey(value)) {
    const bit = STATE_BIT_BY_LOWER.get(value.trim().toLowerCase());
    if (bit !== undefined) return bit;
  }
  return null;
}

function resolveFactionFilter(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
    return value >>> 0;
  }
  if (typeof value === 'string' && !isForbiddenKey(value)) {
    const lower = value.trim().toLowerCase();
    if (lower === 'rebel' || lower === 'imperial' || lower === 'neutral' || lower === 'aligned') {
      return lower;
    }
  }
  return null;
}

function resolveAttributeIndex(attr) {
  if (typeof attr === 'number' && Number.isInteger(attr) && attr >= 0 && attr < ATTRIBUTES.NumberOfAttributes) {
    return attr;
  }
  if (typeof attr === 'string' && !isForbiddenKey(attr)) {
    const idx = ATTRIBUTE_INDEX_BY_LOWER.get(attr.trim().toLowerCase());
    if (idx !== undefined) return idx;
  }
  return null;
}

function resolveMentalStateIndex(ms) {
  if (typeof ms === 'number' && Number.isInteger(ms) && ms >= 0 && ms < MENTAL_STATES.NumberOfMentalStates) {
    return ms;
  }
  if (typeof ms === 'string' && !isForbiddenKey(ms)) {
    const idx = MENTAL_INDEX_BY_LOWER.get(ms.trim().toLowerCase());
    if (idx !== undefined) return idx;
  }
  return null;
}

function isCreoObjectMessage(msg) {
  return Boolean(msg) && msg.wireTag === OBJECT_TAGS.CREO && msg.supported === true && isPlainObject(msg.fields);
}

export function createCreatureVitalsStateRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxCreatures = clampCap(options.maxCreatures, DEFAULT_MAX_CREATURES, 1, 2048);
  const maxSpawnQueue = clampCap(options.maxSpawnQueue, DEFAULT_MAX_SPAWN_QUEUE, 1, 2048);
  const maxMentalTargets = clampCap(options.maxMentalTargets, DEFAULT_MAX_MENTAL_TARGETS, 1, 256);
  const maxHistory = clampCap(options.maxHistory, DEFAULT_MAX_HISTORY, 1, 512);
  const maxListeners = clampCap(options.maxListeners, DEFAULT_MAX_LISTENERS, 1, 256);
  const maxTextLen = clampCap(options.maxTextLen, DEFAULT_MAX_TEXT_LEN, 8, 512);
  const playerLevelInit = toFiniteInt(options.playerLevel);
  const playerLevel = playerLevelInit !== null && playerLevelInit >= 1 ? playerLevelInit : DEFAULT_PLAYER_LEVEL;
  const selfObjectId = normalizeId(options.selfObjectId);
  const conTable = Array.isArray(options.conTable) ? options.conTable : undefined;

  let lastNow = 0;
  const clock = typeof options.clock === 'function' ? options.clock : () => lastNow;
  let tickFallback = 0;

  function nowMs() {
    const v = clock();
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    tickFallback += 1;
    return tickFallback;
  }

  let seq = 0;
  let selectedCreatureId = null;
  let filter = makeDefaultFilter();

  const creatures = new Map(); // id -> mutable record
  const spawnQueue = new Map(); // playerId -> { playerId, spawnTime, addedAt }
  const recentEvents = [];
  const listeners = new Set();

  let packetsApplied = 0;
  let messagesApplied = 0;
  let rejected = 0;
  let globalObjectMenuDirtyCount = 0;
  let globalAttributesDirtyCount = 0;
  let lastGlobalDirtyAt = null;

  function pushEvent(kind, code, type, objectId, at) {
    recentEvents.push({
      seq,
      kind,
      code: code ?? null,
      type: sanitizeText(type, 64),
      objectId: objectId ?? null,
      at,
    });
    while (recentEvents.length > maxHistory) {
      recentEvents.shift();
    }
  }

  function makeCreatureRecord(id, at) {
    return {
      id,
      name: '',
      level: 1,
      ownerId: null,
      masterId: null,
      attributes: Array.from({ length: ATTRIBUTES.NumberOfAttributes }, makeDefaultAttributeSlot),
      attrCurrentVec: null,
      attrMaxVec: null,
      shockWounds: 0,
      maxHitPoints: 0,
      posture: POSTURES.Upright,
      lastPostureTransition: null,
      locomotion: LOCOMOTIONS.Standing,
      mood: 0,
      animationMood: '',
      animatingSkillData: '',
      cover: 0,
      autoAttack: false,
      invulnerable: false,
      combatAttitude: 0,
      stateMask: 0n,
      pvpFlags: 0,
      pvpFactionId: PVP_FACTIONS.Neutral,
      mentalStates: Array.from({ length: MENTAL_STATES.NumberOfMentalStates }, makeDefaultMentalSlot),
      mentalToward: new Map(), // `${targetId}:${ms}` -> { targetId, mentalState, value, behavior, updatedAt }
      dirty: {
        objectMenu: false,
        objectMenuCount: 0,
        lastObjectMenuAt: null,
        attributes: false,
        attributesCount: 0,
        lastAttributesAt: null,
      },
      createdAt: at,
      updatedAt: at,
    };
  }

  function ensureCreature(id, at) {
    let rec = creatures.get(id);
    if (rec) {
      // Refresh LRU insertion order.
      creatures.delete(id);
      creatures.set(id, rec);
      return rec;
    }
    if (creatures.size >= maxCreatures) {
      // Evict oldest non-selected creature if possible.
      let evictKey = null;
      for (const k of creatures.keys()) {
        if (k !== selectedCreatureId) {
          evictKey = k;
          break;
        }
      }
      if (evictKey === null) {
        evictKey = creatures.keys().next().value;
      }
      if (evictKey !== undefined) {
        creatures.delete(evictKey);
        if (selectedCreatureId === evictKey) selectedCreatureId = null;
      }
    }
    rec = makeCreatureRecord(id, at);
    creatures.set(id, rec);
    if (selectedCreatureId === null) selectedCreatureId = id;
    return rec;
  }

  function applyPostureUpdate(rec, nextPosture, { serverOverride = true } = {}) {
    if (!Number.isInteger(nextPosture) || nextPosture < 0 || nextPosture >= POSTURES.NumberOfPostures) {
      return { ok: false, reason: 'invalid_posture' };
    }
    const prev = rec.posture;
    const clientCheck = checkPostureTransition(prev, nextPosture, rec.stateMask, { serverOverride: false });
    const clientCanMove = canTransitionPosture(prev, nextPosture, rec.stateMask, { serverOverride: false });
    const effectiveCheck = serverOverride
      ? checkPostureTransition(prev, nextPosture, rec.stateMask, { serverOverride: true })
      : clientCheck;

    rec.lastPostureTransition = {
      from: prev,
      fromName: getPostureName(prev) ?? 'unknown',
      to: nextPosture,
      toName: getPostureName(nextPosture) ?? 'unknown',
      allowed: effectiveCheck.allowed,
      clientAllowed: clientCanMove,
      reason: effectiveCheck.reason,
      clientBlockedReason: clientCheck.reason,
      serverOverride: Boolean(serverOverride),
    };

    if (!effectiveCheck.allowed) {
      return { ok: false, reason: effectiveCheck.reason };
    }
    rec.posture = nextPosture;
    return { ok: true, reason: null };
  }

  function applyMentalToward(rec, targetId, msIdx, value, behavior, at) {
    const key = `${targetId}:${msIdx}`;
    const existing = rec.mentalToward.get(key);
    if (existing) {
      rec.mentalToward.delete(key);
      if (value !== null) existing.value = value;
      if (behavior !== undefined) existing.behavior = behavior;
      existing.updatedAt = at;
      rec.mentalToward.set(key, existing);
      return;
    }
    if (rec.mentalToward.size >= maxMentalTargets) {
      const oldest = rec.mentalToward.keys().next().value;
      if (oldest !== undefined) rec.mentalToward.delete(oldest);
    }
    rec.mentalToward.set(key, {
      targetId,
      mentalState: msIdx,
      mentalStateName: getMentalStateName(msIdx) ?? 'unknown',
      value: value ?? 0,
      behavior: behavior ?? null,
      updatedAt: at,
    });
  }

  function syncAttributesFromVectors(rec, currentVec, maxVec) {
    if (currentVec && Array.isArray(currentVec.values)) {
      for (let i = 0; i < Math.min(ATTRIBUTES.NumberOfAttributes, currentVec.values.length); i += 1) {
        const v = toFiniteNumber(currentVec.values[i]);
        if (v !== null) rec.attributes[i].current = v;
      }
    }
    if (maxVec && Array.isArray(maxVec.values)) {
      for (let i = 0; i < Math.min(ATTRIBUTES.NumberOfAttributes, maxVec.values.length); i += 1) {
        const v = toFiniteNumber(maxVec.values[i]);
        if (v !== null) rec.attributes[i].max = Math.max(0, v);
      }
    }
  }

  function buildAttributeSnapshot(slot, index) {
    const pool = computeHamPoolState(slot.current, slot.max, slot.wounds);
    const safeEnc = Math.max(0, toFiniteNumber(slot.encumbrance) ?? 0);
    const encumbranceRatio = pool.max > 0 ? Math.min(1, safeEnc / pool.max) : 0;
    const effectiveAfterEncumbrance = Math.max(0, pool.effectiveMax - safeEnc);
    return {
      index,
      name: ATTRIBUTE_NAMES[index],
      isHamPool: HAM_INDEX_SET.has(index),
      valid: pool.valid,
      current: pool.current,
      max: pool.max,
      wounds: pool.wounds,
      encumbrance: safeEnc,
      effectiveMax: pool.effectiveMax,
      effectiveAfterEncumbrance,
      clampedCurrent: pool.clampedCurrent,
      ratio: pool.ratio,
      effectiveRatio: pool.effectiveRatio,
      woundRatio: pool.woundRatio,
      encumbranceRatio,
      incapacitated: pool.incapacitated,
    };
  }

  function buildCreatureSnapshot(rec) {
    const attrs = rec.attributes.map((slot, idx) => buildAttributeSnapshot(slot, idx));
    const health = attrs[ATTRIBUTES.Health];
    const action = attrs[ATTRIBUTES.Action];
    const mind = attrs[ATTRIBUTES.Mind];
    const hamPools = {
      health,
      action,
      mind,
    };
    const anyHamIncap = HAM_POOL_INDICES.some((idx) => {
      const a = attrs[idx];
      return a.max > 0 && a.incapacitated;
    });

    const stateDecoded = decodeStateBitmask(rec.stateMask);
    const pvpDecoded = decodePvpFlags(rec.pvpFlags);
    const alignedFaction = isAlignedFaction(rec.pvpFactionId);
    const dead = rec.posture === POSTURES.Dead;
    const incapacitated = dead || rec.posture === POSTURES.Incapacitated || anyHamIncap;
    const inCombat = stateDecoded.bits.includes(CREATURE_STATES.Combat);

    const con = classifyConLevel(playerLevel, rec.level, {
      isSelf: selfObjectId !== null && rec.id === selfObjectId,
      invulnerable: rec.invulnerable,
      dead,
      conTable,
    });

    const mentalStates = rec.mentalStates.map((slot, idx) => {
      const maxVal = slot.max > 0 ? slot.max : 0;
      return {
        index: idx,
        name: MENTAL_STATE_NAMES[idx],
        value: slot.value,
        max: slot.max,
        decay: slot.decay,
        ratio: maxVal > 0 ? Math.min(1, Math.max(0, slot.value / maxVal)) : 0,
      };
    });

    const mentalToward = [];
    for (const entry of rec.mentalToward.values()) {
      mentalToward.push({
        targetId: entry.targetId,
        mentalState: entry.mentalState,
        mentalStateName: entry.mentalStateName,
        value: entry.value,
        behavior: entry.behavior,
        updatedAt: entry.updatedAt,
      });
    }

    return {
      objectId: rec.id,
      name: rec.name || rec.id,
      level: rec.level,
      ownerId: rec.ownerId,
      masterId: rec.masterId,
      ham: hamPools,
      attributes: attrs,
      shockWounds: rec.shockWounds,
      maxHitPoints: rec.maxHitPoints,
      incapacitated,
      dead,
      inCombat,
      posture: {
        id: rec.posture,
        name: getPostureName(rec.posture) ?? 'unknown',
        lastTransition: rec.lastPostureTransition ? { ...rec.lastPostureTransition } : null,
      },
      locomotion: {
        id: rec.locomotion,
        name: getLocomotionName(rec.locomotion) ?? 'unknown',
      },
      mood: {
        id: rec.mood,
        animationMood: rec.animationMood,
        animatingSkillData: rec.animatingSkillData,
      },
      combat: {
        cover: rec.cover,
        autoAttack: rec.autoAttack,
        invulnerable: rec.invulnerable,
        attitude: rec.combatAttitude,
        attitudeName: getCombatAttitudeLabel(rec.combatAttitude),
      },
      states: {
        mask: stateDecoded.raw.toString(),
        bits: stateDecoded.bits,
        names: stateDecoded.names,
        hasUnknownBits: stateDecoded.hasUnknownBits,
        unknownMask: stateDecoded.unknownMask.toString(),
      },
      pvp: {
        ...pvpDecoded,
        factionId: rec.pvpFactionId,
        factionName: getFactionLabel(rec.pvpFactionId),
        alignedFaction,
      },
      con,
      mentalStates,
      mentalToward,
      dirty: {
        objectMenu: rec.dirty.objectMenu,
        objectMenuCount: rec.dirty.objectMenuCount,
        lastObjectMenuAt: rec.dirty.lastObjectMenuAt,
        attributes: rec.dirty.attributes,
        attributesCount: rec.dirty.attributesCount,
        lastAttributesAt: rec.dirty.lastAttributesAt,
        any: rec.dirty.objectMenu || rec.dirty.attributes,
      },
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  function matchesFilter(snap, f) {
    if (f.dirtyOnly && !snap.dirty.any) return false;
    if (f.invulnerableOnly && !snap.combat.invulnerable) return false;
    if (f.combatOnly && !snap.inCombat) return false;
    if (f.incapacitatedOnly && !snap.incapacitated) return false;
    if (f.posture !== null && snap.posture.id !== f.posture) return false;
    if (f.state !== null && !snap.states.bits.includes(f.state)) return false;
    if (f.faction !== null) {
      if (f.faction === 'aligned') {
        if (!snap.pvp.alignedFaction) return false;
      } else if (typeof f.faction === 'string') {
        if (snap.pvp.factionName !== f.faction) return false;
      } else if (snap.pvp.factionId !== f.faction) {
        return false;
      }
    }
    if (f.query) {
      const q = f.query.toLowerCase();
      const haystack = [
        snap.objectId,
        snap.name,
        snap.posture.name,
        snap.locomotion.name,
        snap.mood.animationMood,
        snap.combat.attitudeName,
        snap.pvp.factionName,
        ...snap.states.names,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

  function buildSnapshot() {
    const all = [];
    const filtered = [];
    let combatCount = 0;
    let incapCount = 0;
    let deadCount = 0;
    let invulnCount = 0;
    let dirtyCount = 0;

    for (const rec of creatures.values()) {
      const snap = buildCreatureSnapshot(rec);
      all.push(snap);
      if (snap.inCombat) combatCount += 1;
      if (snap.incapacitated) incapCount += 1;
      if (snap.dead) deadCount += 1;
      if (snap.combat.invulnerable) invulnCount += 1;
      if (snap.dirty.any) dirtyCount += 1;
      if (matchesFilter(snap, filter)) filtered.push(snap);
    }

    const selected = selectedCreatureId !== null
      ? (all.find((c) => c.objectId === selectedCreatureId) ?? null)
      : null;

    const queue = [];
    for (const entry of spawnQueue.values()) {
      queue.push({ ...entry });
    }

    return deepFreeze({
      seq,
      selectedCreatureId,
      selected,
      creatures: all,
      filteredCreatures: filtered,
      filter: { ...filter },
      spawnQueue: queue,
      dirtySummary: {
        objectMenuDirtyCount: globalObjectMenuDirtyCount,
        attributesDirtyCount: globalAttributesDirtyCount,
        dirtyCreatureCount: dirtyCount,
        lastDirtyAt: lastGlobalDirtyAt,
      },
      counts: {
        totalCreatures: all.length,
        filteredCreatures: filtered.length,
        spawnQueue: queue.length,
        combat: combatCount,
        incapacitated: incapCount,
        dead: deadCount,
        invulnerable: invulnCount,
        dirty: dirtyCount,
        packetsApplied,
        messagesApplied,
        rejected,
      },
      recentEvents: recentEvents.map((ev) => ({ ...ev })),
      cmCodes: [...HANDLED_CM_CODE_LIST],
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state remains consistent.
      }
    }
  }

  function applyControllerPayload(code, payload, targetId, at, source) {
    if (!HANDLED_CM_CODE_SET.has(code) || !isPlainObject(payload)) {
      rejected += 1;
      return fail('unsupported_cm_code', `Unsupported controller message code ${String(code)}`);
    }

    const typeName = CM_NAME_BY_CODE.get(code) ?? sanitizeText(payload.type, 64);

    // Spawn queue messages are global (not necessarily keyed by a target creature).
    if (code === CREATURE_VITALS_CM_CODES.CM_addPlayerToSpawnQueue) {
      const playerId = normalizeId(payload.playerId);
      const spawnTime = toFiniteInt(payload.spawnTime);
      if (!playerId || spawnTime === null || spawnTime < 0 || spawnTime > 0xffffffff) {
        rejected += 1;
        return fail('invalid_payload', 'CM_addPlayerToSpawnQueue requires valid playerId and uint32 spawnTime');
      }
      if (!spawnQueue.has(playerId) && spawnQueue.size >= maxSpawnQueue) {
        const oldest = spawnQueue.keys().next().value;
        if (oldest !== undefined) spawnQueue.delete(oldest);
      } else {
        spawnQueue.delete(playerId);
      }
      spawnQueue.set(playerId, { playerId, spawnTime, addedAt: at });
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, code, typeName, playerId, at);
      notify();
      return ok({ code, type: typeName, playerId, spawnTime });
    }

    if (code === CREATURE_VITALS_CM_CODES.CM_removePlayerFromSpawnQueue) {
      const playerId = normalizeId(payload.id ?? payload.playerId);
      if (!playerId) {
        rejected += 1;
        return fail('invalid_payload', 'CM_removePlayerFromSpawnQueue requires valid id');
      }
      const removed = spawnQueue.delete(playerId);
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, code, typeName, playerId, at);
      notify();
      return ok({ code, type: typeName, playerId, removed });
    }

    const creatureId = normalizeId(targetId ?? payload.objectId ?? payload.target);
    if (!creatureId) {
      rejected += 1;
      return fail('invalid_target', `${typeName} requires a valid creature objectId`);
    }

    let applyFn = null;

    switch (code) {
      case CREATURE_VITALS_CM_CODES.CM_setAttribute: {
        const attrIdx = resolveAttributeIndex(payload.attribute);
        const value = toFiniteInt(payload.value);
        if (attrIdx === null || value === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setAttribute requires attribute 0..5 and finite int32 value');
        }
        applyFn = (rec) => {
          rec.attributes[attrIdx].current = value;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMaxAttribute: {
        const attrIdx = resolveAttributeIndex(payload.attribute);
        const value = toFiniteInt(payload.value);
        if (attrIdx === null || value === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMaxAttribute requires attribute 0..5 and finite int32 value');
        }
        applyFn = (rec) => {
          rec.attributes[attrIdx].max = Math.max(0, value);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMentalState: {
        const msIdx = resolveMentalStateIndex(payload.mentalState);
        const value = toFiniteNumber(payload.value);
        if (msIdx === null || value === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMentalState requires mentalState 0..3 and finite value');
        }
        applyFn = (rec) => {
          rec.mentalStates[msIdx].value = Math.max(0, value);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMentalStateToward: {
        const towardId = normalizeId(payload.targetId);
        const msIdx = resolveMentalStateIndex(payload.mentalState);
        const value = toFiniteNumber(payload.value);
        if (!towardId || msIdx === null || value === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMentalStateToward requires targetId, mentalState 0..3, and finite value');
        }
        applyFn = (rec) => {
          applyMentalToward(rec, towardId, msIdx, Math.max(0, value), undefined, at);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setCover: {
        const cover = toFiniteInt(payload.value);
        if (cover === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setCover requires finite int32 value');
        }
        applyFn = (rec) => {
          rec.cover = Math.max(0, cover);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMentalStateTowardClampBehavior: {
        const towardId = normalizeId(payload.targetId);
        const msIdx = resolveMentalStateIndex(payload.mentalState);
        const value = toFiniteNumber(payload.value);
        const behavior = toFiniteInt(payload.behavior);
        if (!towardId || msIdx === null || value === null || behavior === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMentalStateTowardClampBehavior requires targetId, mentalState 0..3, finite value, and int32 behavior');
        }
        applyFn = (rec) => {
          applyMentalToward(rec, towardId, msIdx, Math.max(0, value), behavior, at);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMaxMentalState: {
        const msIdx = resolveMentalStateIndex(payload.mentalState);
        const value = toFiniteNumber(payload.value);
        if (msIdx === null || value === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMaxMentalState requires mentalState 0..3 and finite value');
        }
        applyFn = (rec) => {
          rec.mentalStates[msIdx].max = Math.max(0, value);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMentalStateDecay: {
        const msIdx = resolveMentalStateIndex(payload.mentalState);
        const decay = toFiniteNumber(payload.decay);
        if (msIdx === null || decay === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMentalStateDecay requires mentalState 0..3 and finite decay');
        }
        applyFn = (rec) => {
          rec.mentalStates[msIdx].decay = Math.max(0, decay);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setLocomotion: {
        const loco = toFiniteInt(payload.locomotion);
        if (loco === null || loco < LOCOMOTIONS.Invalid || loco >= LOCOMOTIONS.NumberOfLocomotions) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setLocomotion requires locomotion in -1..21');
        }
        applyFn = (rec) => {
          rec.locomotion = loco;
          // Mirror locomotion-implied postures when applicable.
          if (loco === LOCOMOTIONS.Dead) {
            applyPostureUpdate(rec, POSTURES.Dead, { serverOverride: true });
          } else if (loco === LOCOMOTIONS.Incapacitated) {
            applyPostureUpdate(rec, POSTURES.Incapacitated, { serverOverride: true });
          } else if (loco === LOCOMOTIONS.KnockedDown) {
            applyPostureUpdate(rec, POSTURES.KnockedDown, { serverOverride: true });
          }
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setAutoAttack: {
        if (typeof payload.value !== 'boolean') {
          rejected += 1;
          return fail('invalid_payload', 'CM_setAutoAttack requires boolean value');
        }
        const autoAttack = payload.value;
        applyFn = (rec) => {
          rec.autoAttack = autoAttack;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setOwnerId: {
        const rawId = payload.id;
        let ownerId;
        if (rawId === 0 || rawId === 0n || rawId === '0' || rawId === null) {
          ownerId = null;
        } else {
          ownerId = normalizeId(rawId);
          if (!ownerId) {
            rejected += 1;
            return fail('invalid_payload', 'CM_setOwnerId requires valid NetworkId');
          }
        }
        applyFn = (rec) => {
          rec.ownerId = ownerId;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setMaxHitPoints: {
        const maxHp = toFiniteInt(payload.value);
        if (maxHp === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setMaxHitPoints requires finite int32 value');
        }
        applyFn = (rec) => {
          rec.maxHitPoints = Math.max(0, maxHp);
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setInvulnerable: {
        if (typeof payload.value !== 'boolean') {
          rejected += 1;
          return fail('invalid_payload', 'CM_setInvulnerable requires boolean value');
        }
        const invulnerable = payload.value;
        applyFn = (rec) => {
          rec.invulnerable = invulnerable;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_setCombatAttitude: {
        const attitude = toFiniteInt(payload.value);
        if (attitude === null) {
          rejected += 1;
          return fail('invalid_payload', 'CM_setCombatAttitude requires finite int32 value');
        }
        applyFn = (rec) => {
          rec.combatAttitude = attitude;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_objectMenuDirty: {
        applyFn = (rec) => {
          rec.dirty.objectMenu = true;
          rec.dirty.objectMenuCount += 1;
          rec.dirty.lastObjectMenuAt = at;
          globalObjectMenuDirtyCount += 1;
          lastGlobalDirtyAt = at;
        };
        break;
      }

      case CREATURE_VITALS_CM_CODES.CM_attributesDirty: {
        applyFn = (rec) => {
          rec.dirty.attributes = true;
          rec.dirty.attributesCount += 1;
          rec.dirty.lastAttributesAt = at;
          globalAttributesDirtyCount += 1;
          lastGlobalDirtyAt = at;
        };
        break;
      }

      default:
        rejected += 1;
        return fail('unsupported_cm_code', `Unhandled controller message code ${code}`);
    }

    const rec = ensureCreature(creatureId, at);
    applyFn(rec);

    rec.updatedAt = at;
    seq += 1;
    if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
    pushEvent(source, code, typeName, creatureId, at);
    notify();
    return ok({ code, type: typeName, objectId: creatureId });
  }

  function applyCreoObjectMessage(msg, at, source) {
    const id = normalizeId(msg.target);
    if (!id) {
      rejected += 1;
      return fail('invalid_target', 'CREO message missing valid target NetworkId');
    }
    const rec = ensureCreature(id, at);
    const f = msg.fields;
    const isBaseline = msg.type === 'BaselinesMessage';

    if (msg.packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER) {
      if (hasOwnSafe(f, 'unmodifiedMaxAttributes') && isPlainObject(f.unmodifiedMaxAttributes)) {
        const merged = mergeAutoDeltaVector(rec.attrMaxVec, f.unmodifiedMaxAttributes, {
          maxCount: ATTRIBUTES.NumberOfAttributes,
        });
        if (merged && Array.isArray(merged.values) && !rec.attrMaxVec) {
          rec.attrMaxVec = merged;
          syncAttributesFromVectors(rec, null, rec.attrMaxVec);
        }
      }
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED) {
      if (hasOwnSafe(f, 'objectName') && typeof f.objectName === 'string') {
        rec.name = sanitizeText(f.objectName, maxTextLen);
      }
      if (hasOwnSafe(f, 'pvpFactionId')) {
        const fid = toFiniteInt(f.pvpFactionId);
        if (fid !== null && fid >= 0 && fid <= 0xffffffff) rec.pvpFactionId = fid >>> 0;
      }
      if (hasOwnSafe(f, 'maxHitPoints')) {
        const hp = toFiniteInt(f.maxHitPoints);
        if (hp !== null) rec.maxHitPoints = Math.max(0, hp);
      }
      if (hasOwnSafe(f, 'serverPosture')) {
        const posture = toFiniteInt(f.serverPosture);
        if (posture !== null && posture >= 0 && posture < POSTURES.NumberOfPostures) {
          applyPostureUpdate(rec, posture, { serverOverride: true });
        }
      }
      if (hasOwnSafe(f, 'masterId')) {
        rec.masterId = normalizeId(f.masterId);
      }
      if (hasOwnSafe(f, 'shockWounds')) {
        const sw = toFiniteInt(f.shockWounds);
        if (sw !== null) rec.shockWounds = Math.max(0, sw);
      }
      if (hasOwnSafe(f, 'states')) {
        const mask = parseStateMask(f.states);
        if (mask !== null) rec.stateMask = mask;
      }
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (hasOwnSafe(f, 'level')) {
        const lvl = toFiniteInt(f.level);
        if (lvl !== null && lvl >= 1) rec.level = lvl;
      }
      if (hasOwnSafe(f, 'animatingSkillData') && typeof f.animatingSkillData === 'string') {
        rec.animatingSkillData = sanitizeText(f.animatingSkillData, maxTextLen);
      }
      if (hasOwnSafe(f, 'animationMood') && typeof f.animationMood === 'string') {
        rec.animationMood = sanitizeText(f.animationMood, maxTextLen);
      }
      if (hasOwnSafe(f, 'mood')) {
        const moodId = toFiniteInt(f.mood);
        if (moodId !== null && moodId >= 0 && moodId <= 255) rec.mood = moodId;
      }
      if (hasOwnSafe(f, 'attributes') && isPlainObject(f.attributes)) {
        const merged = mergeAutoDeltaVector(rec.attrCurrentVec, f.attributes, {
          maxCount: ATTRIBUTES.NumberOfAttributes,
        });
        if (!merged.stale && !merged.gap) {
          rec.attrCurrentVec = merged;
          syncAttributesFromVectors(rec, rec.attrCurrentVec, null);
        }
      }
      if (hasOwnSafe(f, 'maxAttributes') && isPlainObject(f.maxAttributes)) {
        const merged = mergeAutoDeltaVector(rec.attrMaxVec, f.maxAttributes, {
          maxCount: ATTRIBUTES.NumberOfAttributes,
        });
        if (!merged.stale && !merged.gap) {
          rec.attrMaxVec = merged;
          syncAttributesFromVectors(rec, null, rec.attrMaxVec);
        }
      }
      if (isBaseline && hasOwnSafe(f, 'attributes')) {
        rec.dirty.attributes = false;
      }
    }

    rec.updatedAt = at;
    seq += 1;
    if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
    pushEvent(source, null, `${msg.type}:CREO${msg.packageId}`, id, at);
    notify();
    return ok({ type: msg.type, wireTag: msg.wireTag, packageId: msg.packageId, objectId: id });
  }

  function applyPacket(bytes) {
    const view = toByteView(bytes);
    if (!view || view.byteLength < 6) {
      rejected += 1;
      return fail('invalid_packet', 'Expected Uint8Array packet with at least 6 bytes');
    }

    const at = nowMs();
    let cmd;
    try {
      const r = new Reader(view);
      r.u16();
      cmd = r.u32();
    } catch {
      rejected += 1;
      return fail('malformed_packet', 'Failed to read packet header');
    }

    if (cmd === OPCODE_OBJ_CONTROLLER) {
      if (view.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
        rejected += 1;
        return fail('truncated_controller_packet', 'ObjControllerMessage shorter than 26-byte header');
      }
      let code;
      let target;
      try {
        const r = new Reader(view);
        r.u16(); // memberCount
        r.u32(); // opcode
        r.u32(); // flags
        code = r.int();
        target = r.id();
        r.float(); // value
      } catch {
        rejected += 1;
        return fail('malformed_controller_header', 'Failed to decode ObjControllerMessage header');
      }

      if (!HANDLED_CM_CODE_SET.has(code)) {
        return fail('ignored_cm_code', `Controller code ${code} is outside creature-vitals scope`);
      }

      const payloadBytes = view.subarray(OBJ_CONTROLLER_HEADER_BYTES);
      let decoded;
      try {
        decoded = parseParityControllerPayload(code, payloadBytes);
      } catch {
        rejected += 1;
        return fail('malformed_controller_payload', `Failed to decode CM_${code} payload`);
      }
      if (!decoded) {
        rejected += 1;
        return fail('missing_codec', `No parity codec registered for CM_${code}`);
      }
      return applyControllerPayload(code, decoded, target, at, 'packet');
    }

    // Try BaselinesMessage / DeltasMessage via unified parity index dispatcher.
    try {
      const objMsg = parseParityObjectMessage(view);
      if (objMsg) {
        if (!isCreoObjectMessage(objMsg)) {
          return fail('ignored_object_message', `Object tag ${String(objMsg.wireTag)} ignored`);
        }
        return applyCreoObjectMessage(objMsg, at, 'packet');
      }
    } catch {
      rejected += 1;
      return fail('malformed_object_packet', 'Failed to parse Baselines/Deltas packet');
    }

    // Try wire messages (UpdatePostureMessage, UpdatePvpStatusMessage, SceneDestroyObject).
    try {
      const wireMsg = parseParityMessage(view);
      if (!wireMsg) {
        return fail('ignored_message', 'Packet opcode is not handled by creature-vitals runtime');
      }
      return applyMessageInternal(wireMsg, at, 'packet');
    } catch {
      rejected += 1;
      return fail('malformed_wire_packet', 'Failed to parse wire message packet');
    }
  }

  function applyMessageInternal(msg, at, source) {
    if (!isPlainObject(msg)) {
      rejected += 1;
      return fail('invalid_message', 'Expected plain message object');
    }

    // Reject prototype pollution keys at top level.
    if (Object.hasOwn(msg, '__proto__') || Object.hasOwn(msg, 'prototype')) {
      rejected += 1;
      return fail('forbidden_key', 'Prototype keys are not allowed');
    }

    // Numeric CM_* code dispatch (supports all 18 wave6/wave7 codes directly).
    if (hasOwnSafe(msg, 'code') && typeof msg.code === 'number' && Number.isInteger(msg.code)) {
      if (HANDLED_CM_CODE_SET.has(msg.code)) {
        const targetId = hasOwnSafe(msg, 'target')
          ? msg.target
          : (hasOwnSafe(msg, 'objectId') ? msg.objectId : undefined);
        const payload = hasOwnSafe(msg, 'payload') && isPlainObject(msg.payload) ? msg.payload : msg;
        return applyControllerPayload(msg.code, payload, targetId, at, source);
      }
    }

    const type = hasOwnSafe(msg, 'type') && typeof msg.type === 'string' ? msg.type : '';
    if (type && Object.hasOwn(CREATURE_VITALS_CM_CODES, type)) {
      const code = CREATURE_VITALS_CM_CODES[type];
      const targetId = hasOwnSafe(msg, 'target')
        ? msg.target
        : (hasOwnSafe(msg, 'objectId') ? msg.objectId : undefined);
      const payload = hasOwnSafe(msg, 'payload') && isPlainObject(msg.payload) ? msg.payload : msg;
      return applyControllerPayload(code, payload, targetId, at, source);
    }

    if (type === 'UpdatePostureMessage') {
      const id = normalizeId(hasOwnSafe(msg, 'target') ? msg.target : msg.objectId);
      const posture = toFiniteInt(hasOwnSafe(msg, 'posture') ? msg.posture : undefined);
      if (!id || posture === null) {
        rejected += 1;
        return fail('invalid_payload', 'UpdatePostureMessage requires valid target and posture');
      }
      const serverOverride = hasOwnSafe(msg, 'serverOverride') ? Boolean(msg.serverOverride) : true;
      const rec = ensureCreature(id, at);
      const res = applyPostureUpdate(rec, posture, { serverOverride });
      if (!res.ok) {
        rejected += 1;
        return fail('posture_transition_blocked', `Posture transition blocked: ${res.reason}`, {
          reason: res.reason,
          objectId: id,
        });
      }
      rec.updatedAt = at;
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, null, type, id, at);
      notify();
      return ok({ type, objectId: id, posture, postureName: getPostureName(posture) });
    }

    if (type === 'UpdatePvpStatusMessage') {
      const id = normalizeId(hasOwnSafe(msg, 'target') ? msg.target : msg.objectId);
      const flags = toFiniteInt(hasOwnSafe(msg, 'flags') ? msg.flags : undefined);
      const factionId = toFiniteInt(hasOwnSafe(msg, 'factionId') ? msg.factionId : PVP_FACTIONS.Neutral);
      if (!id || flags === null || flags < 0 || flags > 0xffffffff || factionId === null || factionId < 0 || factionId > 0xffffffff) {
        rejected += 1;
        return fail('invalid_payload', 'UpdatePvpStatusMessage requires valid target, uint32 flags, and uint32 factionId');
      }
      const rec = ensureCreature(id, at);
      rec.pvpFlags = flags >>> 0;
      rec.pvpFactionId = factionId >>> 0;
      rec.updatedAt = at;
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, null, type, id, at);
      notify();
      return ok({ type, objectId: id, flags: rec.pvpFlags, factionId: rec.pvpFactionId });
    }

    if (type === 'SceneDestroyObject') {
      const id = normalizeId(hasOwnSafe(msg, 'networkId') ? msg.networkId : msg.objectId);
      if (!id) {
        rejected += 1;
        return fail('invalid_payload', 'SceneDestroyObject requires valid networkId');
      }
      const removed = creatures.delete(id);
      if (selectedCreatureId === id) {
        const next = creatures.keys().next();
        selectedCreatureId = next.done ? null : next.value;
      }
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, null, type, id, at);
      notify();
      return ok({ type, objectId: id, removed });
    }

    if (type === 'creatureVitalsUpdate' || type === 'setVitals' || type === 'setWounds' || type === 'setEncumbrance' || type === 'setMood' || type === 'clearDirty') {
      const id = normalizeId(hasOwnSafe(msg, 'objectId') ? msg.objectId : msg.target);
      if (!id) {
        rejected += 1;
        return fail('invalid_target', `${type} requires a valid objectId`);
      }
      let singleAttrIdx = null;
      let singleAttrVal = null;
      if (type === 'setWounds' || type === 'setEncumbrance') {
        if (hasOwnSafe(msg, 'attribute')) {
          singleAttrIdx = resolveAttributeIndex(msg.attribute);
          singleAttrVal = toFiniteNumber(msg.value);
          if (singleAttrIdx === null || singleAttrVal === null) {
            rejected += 1;
            return fail('invalid_payload', `${type} requires valid attribute and finite numeric value`);
          }
        }
      }
      const rec = ensureCreature(id, at);

      if (hasOwnSafe(msg, 'name') && typeof msg.name === 'string') {
        rec.name = sanitizeText(msg.name, maxTextLen);
      }
      if (hasOwnSafe(msg, 'level')) {
        const lvl = toFiniteInt(msg.level);
        if (lvl !== null && lvl >= 1) rec.level = lvl;
      }
      if (hasOwnSafe(msg, 'shockWounds')) {
        const sw = toFiniteNumber(msg.shockWounds);
        if (sw !== null) rec.shockWounds = Math.max(0, sw);
      }
      if (singleAttrIdx !== null && singleAttrVal !== null) {
        if (type === 'setWounds') rec.attributes[singleAttrIdx].wounds = Math.max(0, singleAttrVal);
        else rec.attributes[singleAttrIdx].encumbrance = Math.max(0, singleAttrVal);
      }
      if (hasOwnSafe(msg, 'wounds') && isPlainObject(msg.wounds)) {
        for (const [k, v] of Object.entries(msg.wounds)) {
          if (isForbiddenKey(k)) continue;
          const idx = resolveAttributeIndex(k);
          const n = toFiniteNumber(v);
          if (idx !== null && n !== null) rec.attributes[idx].wounds = Math.max(0, n);
        }
      }
      if (hasOwnSafe(msg, 'encumbrance') && isPlainObject(msg.encumbrance)) {
        for (const [k, v] of Object.entries(msg.encumbrance)) {
          if (isForbiddenKey(k)) continue;
          const idx = resolveAttributeIndex(k);
          const n = toFiniteNumber(v);
          if (idx !== null && n !== null) rec.attributes[idx].encumbrance = Math.max(0, n);
        }
      }
      if (hasOwnSafe(msg, 'attributes') && isPlainObject(msg.attributes)) {
        for (const [k, v] of Object.entries(msg.attributes)) {
          if (isForbiddenKey(k)) continue;
          const idx = resolveAttributeIndex(k);
          if (idx === null) continue;
          if (typeof v === 'number' && Number.isFinite(v)) {
            rec.attributes[idx].current = v;
          } else if (isPlainObject(v)) {
            if (hasOwnSafe(v, 'current')) {
              const cur = toFiniteNumber(v.current);
              if (cur !== null) rec.attributes[idx].current = cur;
            }
            if (hasOwnSafe(v, 'max')) {
              const mx = toFiniteNumber(v.max);
              if (mx !== null) rec.attributes[idx].max = Math.max(0, mx);
            }
            if (hasOwnSafe(v, 'wounds')) {
              const w = toFiniteNumber(v.wounds);
              if (w !== null) rec.attributes[idx].wounds = Math.max(0, w);
            }
            if (hasOwnSafe(v, 'encumbrance')) {
              const enc = toFiniteNumber(v.encumbrance);
              if (enc !== null) rec.attributes[idx].encumbrance = Math.max(0, enc);
            }
          }
        }
      }
      if (hasOwnSafe(msg, 'mood')) {
        const moodId = toFiniteInt(msg.mood);
        if (moodId !== null && moodId >= 0 && moodId <= 255) rec.mood = moodId;
      }
      if (hasOwnSafe(msg, 'animationMood') && typeof msg.animationMood === 'string') {
        rec.animationMood = sanitizeText(msg.animationMood, maxTextLen);
      }
      if (hasOwnSafe(msg, 'animatingSkillData') && typeof msg.animatingSkillData === 'string') {
        rec.animatingSkillData = sanitizeText(msg.animatingSkillData, maxTextLen);
      }
      if (hasOwnSafe(msg, 'states')) {
        const mask = parseStateMask(msg.states);
        if (mask !== null) rec.stateMask = mask;
      }
      if (hasOwnSafe(msg, 'posture')) {
        const posture = toFiniteInt(msg.posture);
        if (posture !== null) {
          const serverOverride = hasOwnSafe(msg, 'serverOverride') ? Boolean(msg.serverOverride) : true;
          const res = applyPostureUpdate(rec, posture, { serverOverride });
          if (!res.ok) {
            rejected += 1;
            return fail('posture_transition_blocked', `Posture transition blocked: ${res.reason}`, {
              reason: res.reason,
              objectId: id,
            });
          }
        }
      }
      if (type === 'clearDirty') {
        const scope = hasOwnSafe(msg, 'scope') ? msg.scope : 'all';
        if (scope === 'all' || scope === 'objectMenu') rec.dirty.objectMenu = false;
        if (scope === 'all' || scope === 'attributes') rec.dirty.attributes = false;
      }

      rec.updatedAt = at;
      seq += 1;
      if (source === 'packet') packetsApplied += 1; else messagesApplied += 1;
      pushEvent(source, null, type, id, at);
      notify();
      return ok({ type, objectId: id });
    }

    if (type === 'BaselinesMessage' || type === 'DeltasMessage') {
      if (!isCreoObjectMessage(msg)) {
        return fail('ignored_object_message', `Object tag ${String(msg.wireTag)} ignored`);
      }
      return applyCreoObjectMessage(msg, at, source);
    }

    rejected += 1;
    return fail('unsupported_message', `Unsupported message type "${sanitizeText(type, 64)}"`);
  }

  function applyMessage(msg) {
    return applyMessageInternal(msg, nowMs(), 'message');
  }

  function selectCreature(objectId) {
    if (objectId === null || objectId === undefined || objectId === '') {
      selectedCreatureId = null;
      notify();
      return ok({ selectedCreatureId: null });
    }
    const id = normalizeId(objectId);
    if (!id) {
      return fail('invalid_object_id', 'Invalid or forbidden creature objectId');
    }
    if (!creatures.has(id)) {
      return fail('not_found', `Creature ${id} is not tracked`);
    }
    selectedCreatureId = id;
    notify();
    return ok({ selectedCreatureId: id });
  }

  function setFilter(nextFilter) {
    if (nextFilter === null || nextFilter === undefined) {
      filter = makeDefaultFilter();
      notify();
      return deepFreeze({ ...filter });
    }
    if (!isPlainObject(nextFilter)) {
      return fail('invalid_filter', 'Filter must be a plain object or null');
    }
    if (Object.hasOwn(nextFilter, '__proto__') || Object.hasOwn(nextFilter, 'prototype')) {
      return fail('forbidden_key', 'Prototype keys are not allowed in filter');
    }
    filter = {
      query: hasOwnSafe(nextFilter, 'query') ? sanitizeText(nextFilter.query, maxTextLen) : filter.query,
      posture: hasOwnSafe(nextFilter, 'posture') ? resolvePostureFilter(nextFilter.posture) : filter.posture,
      state: hasOwnSafe(nextFilter, 'state') ? resolveStateFilter(nextFilter.state) : filter.state,
      dirtyOnly: hasOwnSafe(nextFilter, 'dirtyOnly') ? Boolean(nextFilter.dirtyOnly) : filter.dirtyOnly,
      invulnerableOnly: hasOwnSafe(nextFilter, 'invulnerableOnly') ? Boolean(nextFilter.invulnerableOnly) : filter.invulnerableOnly,
      combatOnly: hasOwnSafe(nextFilter, 'combatOnly') ? Boolean(nextFilter.combatOnly) : filter.combatOnly,
      incapacitatedOnly: hasOwnSafe(nextFilter, 'incapacitatedOnly') ? Boolean(nextFilter.incapacitatedOnly) : filter.incapacitatedOnly,
      faction: hasOwnSafe(nextFilter, 'faction') ? resolveFactionFilter(nextFilter.faction) : filter.faction,
    };
    notify();
    return deepFreeze({ ...filter });
  }

  function getVitals(objectId) {
    const id = normalizeId(objectId);
    if (!id) return null;
    const rec = creatures.get(id);
    if (!rec) return null;
    return deepFreeze(buildCreatureSnapshot(rec));
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (listeners.size >= maxListeners && !listeners.has(fn)) {
      return () => {};
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    creatures.clear();
    spawnQueue.clear();
    recentEvents.length = 0;
    selectedCreatureId = null;
    filter = makeDefaultFilter();
    seq = 0;
    packetsApplied = 0;
    messagesApplied = 0;
    rejected = 0;
    globalObjectMenuDirtyCount = 0;
    globalAttributesDirtyCount = 0;
    lastGlobalDirtyAt = null;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectCreature,
    setFilter,
    getVitals,
    getSnapshot,
    subscribe,
    reset,
  });
}

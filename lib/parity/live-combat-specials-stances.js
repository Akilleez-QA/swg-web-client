// Live Combat Stances, Posture Modifiers & Special Attack Queue runtime.
// Wired to canonical lib/parity/ rules, mediators, and wave-4 controller codes:
//   - combat-state-rules.js (POSTURES, CREATURE_STATES, getPostureName,
//                            canTransitionPosture, checkPostureTransition,
//                            decodeStateBitmask, computeHamPoolState)
//   - ui-mediators.js       (SAFE_KEY_RE, HudCooldownTracker,
//                            DEFAULT_GLOBAL_COOLDOWN_GROUP)
//   - controller-wave4.js   (CONTROLLER_WAVE4_CODES.CM_combatAction)
//   - index.js              (parseParityControllerPayload,
//                            getParityControllerOwner)
//
// Classic SWG Source posture/attitude modifiers, HAM pool cost checks,
// FIFO combat queue cap, GCD + ability cooldown tracking, and CC state gating.
// Pure, zero-host-path ESM: zero Node built-in imports, Uint8Array only, zero DOM.

import {
  POSTURES,
  CREATURE_STATES,
  getPostureName,
  canTransitionPosture,
  checkPostureTransition,
  decodeStateBitmask,
  computeHamPoolState,
} from './combat-state-rules.js';
import {
  SAFE_KEY_RE,
  HudCooldownTracker,
  DEFAULT_GLOBAL_COOLDOWN_GROUP,
} from './ui-mediators.js';
import { CONTROLLER_WAVE4_CODES } from './controller-wave4.js';
import {
  parseParityControllerPayload,
  getParityControllerOwner,
} from './index.js';

export const CM_COMBAT_ACTION_CODE = CONTROLLER_WAVE4_CODES.CM_combatAction;
export const MAX_COMBAT_QUEUE_SIZE = 16;
export const DEFAULT_GCD_MS = 1000;
export const DEFAULT_MAX_HISTORY = 32;
export const DEFAULT_MAX_SUBSCRIBERS = 64;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DECIMAL_ID_RE = /^-?\d{1,20}$/;
const MAX_UINT64 = (1n << 64n) - 1n;

const CC_STATE_BITS = Object.freeze([
  Object.freeze({ name: 'stunned', bit: CREATURE_STATES.Stunned }),
  Object.freeze({ name: 'dizzy', bit: CREATURE_STATES.Dizzy }),
  Object.freeze({ name: 'frozen', bit: CREATURE_STATES.Frozen }),
]);

const ATTITUDE_MASK =
  (1n << BigInt(CREATURE_STATES.CombatAttitudeEvasive)) |
  (1n << BigInt(CREATURE_STATES.CombatAttitudeNormal)) |
  (1n << BigInt(CREATURE_STATES.CombatAttitudeAggressive));

export const POSTURE_MODIFIERS = Object.freeze({
  standing: Object.freeze({
    posture: POSTURES.Upright,
    key: 'standing',
    label: 'Standing',
    swgName: 'upright',
    damageMultiplier: 1.0,
    accuracyBonus: 0,
    defenseBonus: 0,
    speedMultiplier: 1.0,
    meleeDefenseMod: 0,
    rangedDefenseMod: 0,
  }),
  kneeling: Object.freeze({
    posture: POSTURES.Crouched,
    key: 'kneeling',
    label: 'Kneeling',
    swgName: 'crouched',
    damageMultiplier: 1.0,
    accuracyBonus: 10,
    defenseBonus: 10,
    speedMultiplier: 0.5,
    meleeDefenseMod: -10,
    rangedDefenseMod: 15,
  }),
  prone: Object.freeze({
    posture: POSTURES.Prone,
    key: 'prone',
    label: 'Prone',
    swgName: 'prone',
    damageMultiplier: 1.0,
    accuracyBonus: 20,
    defenseBonus: 20,
    speedMultiplier: 0.25,
    meleeDefenseMod: -25,
    rangedDefenseMod: 30,
  }),
});

const POSTURE_MODIFIERS_BY_ID = Object.freeze({
  [POSTURES.Upright]: POSTURE_MODIFIERS.standing,
  [POSTURES.Crouched]: POSTURE_MODIFIERS.kneeling,
  [POSTURES.Prone]: POSTURE_MODIFIERS.prone,
  [POSTURES.Sneaking]: Object.freeze({
    posture: POSTURES.Sneaking,
    key: 'sneaking',
    label: 'Sneaking',
    swgName: 'sneaking',
    damageMultiplier: 1.0,
    accuracyBonus: 0,
    defenseBonus: 5,
    speedMultiplier: 0.6,
    meleeDefenseMod: 0,
    rangedDefenseMod: 5,
  }),
  [POSTURES.Blocking]: Object.freeze({
    posture: POSTURES.Blocking,
    key: 'blocking',
    label: 'Blocking',
    swgName: 'blocking',
    damageMultiplier: 0.75,
    accuracyBonus: -5,
    defenseBonus: 25,
    speedMultiplier: 0.35,
    meleeDefenseMod: 25,
    rangedDefenseMod: 10,
  }),
  [POSTURES.Sitting]: Object.freeze({
    posture: POSTURES.Sitting,
    key: 'sitting',
    label: 'Sitting',
    swgName: 'sitting',
    damageMultiplier: 0.5,
    accuracyBonus: -15,
    defenseBonus: -10,
    speedMultiplier: 0.0,
    meleeDefenseMod: -20,
    rangedDefenseMod: -10,
  }),
  [POSTURES.KnockedDown]: Object.freeze({
    posture: POSTURES.KnockedDown,
    key: 'knockedDown',
    label: 'Knocked Down',
    swgName: 'knockedDown',
    damageMultiplier: 0.0,
    accuracyBonus: -50,
    defenseBonus: -35,
    speedMultiplier: 0.0,
    meleeDefenseMod: -35,
    rangedDefenseMod: -25,
  }),
  [POSTURES.Incapacitated]: Object.freeze({
    posture: POSTURES.Incapacitated,
    key: 'incapacitated',
    label: 'Incapacitated',
    swgName: 'incapacitated',
    damageMultiplier: 0.0,
    accuracyBonus: 0,
    defenseBonus: -50,
    speedMultiplier: 0.0,
    meleeDefenseMod: -50,
    rangedDefenseMod: -50,
  }),
  [POSTURES.Dead]: Object.freeze({
    posture: POSTURES.Dead,
    key: 'dead',
    label: 'Dead',
    swgName: 'dead',
    damageMultiplier: 0.0,
    accuracyBonus: 0,
    defenseBonus: 0,
    speedMultiplier: 0.0,
    meleeDefenseMod: 0,
    rangedDefenseMod: 0,
  }),
});

const POSTURE_ALIAS_TO_ID = new Map([
  ['standing', POSTURES.Upright],
  ['upright', POSTURES.Upright],
  ['kneeling', POSTURES.Crouched],
  ['crouched', POSTURES.Crouched],
  ['prone', POSTURES.Prone],
  ['sneaking', POSTURES.Sneaking],
  ['blocking', POSTURES.Blocking],
  ['climbing', POSTURES.Climbing],
  ['flying', POSTURES.Flying],
  ['lyingdown', POSTURES.LyingDown],
  ['sitting', POSTURES.Sitting],
  ['skillanimating', POSTURES.SkillAnimating],
  ['drivingvehicle', POSTURES.DrivingVehicle],
  ['ridingcreature', POSTURES.RidingCreature],
  ['knockeddown', POSTURES.KnockedDown],
  ['incapacitated', POSTURES.Incapacitated],
  ['dead', POSTURES.Dead],
]);

export const COMBAT_STANCES = Object.freeze({
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    stateBit: CREATURE_STATES.CombatAttitudeNormal,
    damageMultiplier: 1.0,
    accuracyBonus: 0,
    defenseBonus: 0,
    actionCostMultiplier: 1.0,
    speedMultiplier: 1.0,
  }),
  aggressive: Object.freeze({
    id: 'aggressive',
    label: 'Aggressive',
    stateBit: CREATURE_STATES.CombatAttitudeAggressive,
    damageMultiplier: 1.2,
    accuracyBonus: 10,
    defenseBonus: -15,
    actionCostMultiplier: 1.15,
    speedMultiplier: 1.05,
  }),
  defensive: Object.freeze({
    id: 'defensive',
    label: 'Defensive',
    stateBit: CREATURE_STATES.CombatAttitudeEvasive,
    damageMultiplier: 0.85,
    accuracyBonus: -5,
    defenseBonus: 20,
    actionCostMultiplier: 0.9,
    speedMultiplier: 0.95,
  }),
});

export const DEFAULT_SPECIAL_CATALOG = Object.freeze([
  Object.freeze({
    id: 'headshot1',
    label: 'Headshot I',
    category: 'ranged',
    hitLocation: 'head',
    effect: 'none',
    hamCost: Object.freeze({ health: 0, action: 60, mind: 120 }),
    cooldownMs: 4000,
    gcdMs: 1000,
    damageMultiplier: 1.5,
    accuracyBonus: -10,
  }),
  Object.freeze({
    id: 'legshot1',
    label: 'Leg Shot I',
    category: 'ranged',
    hitLocation: 'leg',
    effect: 'snare',
    hamCost: Object.freeze({ health: 0, action: 90, mind: 40 }),
    cooldownMs: 5000,
    gcdMs: 1000,
    damageMultiplier: 1.25,
    accuracyBonus: 0,
  }),
  Object.freeze({
    id: 'bodyshot2',
    label: 'Body Shot II',
    category: 'ranged',
    hitLocation: 'chest',
    effect: 'none',
    hamCost: Object.freeze({ health: 40, action: 110, mind: 30 }),
    cooldownMs: 3000,
    gcdMs: 1000,
    damageMultiplier: 1.4,
    accuracyBonus: 5,
  }),
  Object.freeze({
    id: 'stunStrike',
    label: 'Stun Strike',
    category: 'melee',
    hitLocation: 'body',
    effect: 'stun',
    hamCost: Object.freeze({ health: 0, action: 130, mind: 50 }),
    cooldownMs: 8000,
    gcdMs: 1000,
    damageMultiplier: 1.1,
    accuracyBonus: 0,
  }),
  Object.freeze({
    id: 'knockdown',
    label: 'Knockdown Blow',
    category: 'melee',
    hitLocation: 'body',
    effect: 'knockdown',
    hamCost: Object.freeze({ health: 60, action: 120, mind: 40 }),
    cooldownMs: 10000,
    gcdMs: 1000,
    damageMultiplier: 1.2,
    accuracyBonus: -5,
  }),
  Object.freeze({
    id: 'dizzyAttack',
    label: 'Dizzy Attack',
    category: 'melee',
    hitLocation: 'head',
    effect: 'dizzy',
    hamCost: Object.freeze({ health: 0, action: 100, mind: 80 }),
    cooldownMs: 7000,
    gcdMs: 1000,
    damageMultiplier: 1.15,
    accuracyBonus: 0,
  }),
  Object.freeze({
    id: 'warningShot',
    label: 'Warning Shot',
    category: 'ranged',
    hitLocation: 'body',
    effect: 'intimidate',
    hamCost: Object.freeze({ health: 0, action: 50, mind: 30 }),
    cooldownMs: 2500,
    gcdMs: 1000,
    damageMultiplier: 0.9,
    accuracyBonus: 15,
  }),
  Object.freeze({
    id: 'warcry',
    label: 'Warcry',
    category: 'utility',
    hitLocation: 'none',
    effect: 'rally',
    hamCost: Object.freeze({ health: 0, action: 40, mind: 90 }),
    cooldownMs: 12000,
    gcdMs: 1000,
    damageMultiplier: 1.0,
    accuracyBonus: 10,
  }),
]);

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

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function isSafeKey(key) {
  return typeof key === 'string' && SAFE_KEY_RE.test(key) && !FORBIDDEN_KEYS.has(key);
}

function sanitizeText(value, maxLen = 64) {
  if (typeof value !== 'string') return '';
  return value.toWellFormed().replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, maxLen);
}

function normalizeId(value, fallback = '0') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (isForbiddenKey(trimmed)) return null;
    if (DECIMAL_ID_RE.test(trimmed)) return trimmed;
  }
  return null;
}

function isFiniteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function roundTo(value, decimals = 4) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function hasOwnSafe(obj, key) {
  return isPlainObject(obj) && !isForbiddenKey(key) && Object.hasOwn(obj, key);
}

function hasForbiddenOwnKeys(obj) {
  if (!isPlainObject(obj)) return false;
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function parseStateMask(raw) {
  if (raw === undefined || raw === null) return { ok: true, mask: 0n };
  try {
    const decoded = decodeStateBitmask(raw);
    return { ok: true, mask: decoded.raw };
  } catch {
    return { ok: false, mask: 0n };
  }
}

export function resolvePostureInput(input) {
  if (typeof input === 'number') {
    if (!Number.isInteger(input) || input < 0 || input >= POSTURES.NumberOfPostures) {
      return { valid: false, reason: 'invalid_posture' };
    }
    const swgName = getPostureName(input) ?? 'unknown';
    const mods = getPostureModifiers(input);
    return { valid: true, posture: input, key: mods.key, swgName, modifiers: mods };
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || !isSafeKey(trimmed)) {
      return { valid: false, reason: 'invalid_posture' };
    }
    const id = POSTURE_ALIAS_TO_ID.get(trimmed.toLowerCase());
    if (id === undefined) {
      return { valid: false, reason: 'invalid_posture' };
    }
    const swgName = getPostureName(id) ?? 'unknown';
    const mods = getPostureModifiers(id);
    return { valid: true, posture: id, key: mods.key, swgName, modifiers: mods };
  }
  return { valid: false, reason: 'invalid_posture' };
}

export function getPostureModifiers(posture) {
  const numeric = typeof posture === 'number'
    ? posture
    : (typeof posture === 'string' && isSafeKey(posture.trim())
      ? POSTURE_ALIAS_TO_ID.get(posture.trim().toLowerCase())
      : undefined);
  if (numeric === undefined || !Number.isInteger(numeric)) {
    return POSTURE_MODIFIERS.standing;
  }
  if (Object.hasOwn(POSTURE_MODIFIERS_BY_ID, numeric)) {
    return POSTURE_MODIFIERS_BY_ID[numeric];
  }
  const swgName = getPostureName(numeric) ?? 'unknown';
  return Object.freeze({
    posture: numeric,
    key: swgName,
    label: swgName,
    swgName,
    damageMultiplier: 1.0,
    accuracyBonus: 0,
    defenseBonus: 0,
    speedMultiplier: 1.0,
    meleeDefenseMod: 0,
    rangedDefenseMod: 0,
  });
}

export function resolveCombatStance(stance) {
  if (typeof stance !== 'string') {
    return { valid: false, reason: 'invalid_stance' };
  }
  const normalized = stance.trim().toLowerCase();
  if (!normalized || !isSafeKey(normalized) || !Object.hasOwn(COMBAT_STANCES, normalized)) {
    return { valid: false, reason: 'invalid_stance' };
  }
  return { valid: true, stance: COMBAT_STANCES[normalized] };
}

export function parseCombatActionWire(payload) {
  if (!(payload instanceof Uint8Array)) {
    return null;
  }
  try {
    return parseParityControllerPayload(CM_COMBAT_ACTION_CODE, payload) ?? null;
  } catch {
    return null;
  }
}

function applyStanceBitToMask(mask, stanceObj) {
  const cleared = (mask & ~ATTITUDE_MASK) & MAX_UINT64;
  return cleared | (1n << BigInt(stanceObj.stateBit));
}

function getActiveCcStates(mask, postureId) {
  const active = [];
  for (let i = 0; i < CC_STATE_BITS.length; i += 1) {
    const { name, bit } = CC_STATE_BITS[i];
    if ((mask & (1n << BigInt(bit))) !== 0n) {
      active.push(name);
    }
  }
  if (postureId === POSTURES.KnockedDown) active.push('knockedDown');
  if (postureId === POSTURES.Incapacitated) active.push('incapacitated');
  if (postureId === POSTURES.Dead) active.push('dead');
  return active;
}

function normalizeHamPool(input, defaults) {
  const max = hasOwnSafe(input, 'max') ? input.max : defaults.max;
  const current = hasOwnSafe(input, 'current') ? input.current : defaults.current;
  const wounds = hasOwnSafe(input, 'wounds') ? input.wounds : defaults.wounds;
  const safeMax = isFiniteNonNegative(max) ? max : defaults.max;
  const safeWounds = isFiniteNonNegative(wounds) ? Math.min(wounds, safeMax) : 0;
  const effectiveMax = Math.max(0, safeMax - safeWounds);
  const safeCurrent = isFiniteNonNegative(current) ? Math.min(current, effectiveMax) : Math.min(defaults.current, effectiveMax);
  return { current: safeCurrent, max: safeMax, wounds: safeWounds };
}

function normalizeInitialHam(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const health = normalizeHamPool({
    current: hasOwnSafe(src, 'health') ? src.health : undefined,
    max: hasOwnSafe(src, 'maxHealth') ? src.maxHealth : undefined,
    wounds: hasOwnSafe(src, 'healthWounds') ? src.healthWounds : undefined,
  }, { current: 1000, max: 1000, wounds: 0 });
  const action = normalizeHamPool({
    current: hasOwnSafe(src, 'action') ? src.action : undefined,
    max: hasOwnSafe(src, 'maxAction') ? src.maxAction : undefined,
    wounds: hasOwnSafe(src, 'actionWounds') ? src.actionWounds : undefined,
  }, { current: 1000, max: 1000, wounds: 0 });
  const mind = normalizeHamPool({
    current: hasOwnSafe(src, 'mind') ? src.mind : undefined,
    max: hasOwnSafe(src, 'maxMind') ? src.maxMind : undefined,
    wounds: hasOwnSafe(src, 'mindWounds') ? src.mindWounds : undefined,
  }, { current: 1000, max: 1000, wounds: 0 });
  return { health, action, mind };
}

function normalizeHamRegen(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return Object.freeze({
    health: hasOwnSafe(src, 'health') && isFiniteNonNegative(src.health) ? src.health : 0,
    action: hasOwnSafe(src, 'action') && isFiniteNonNegative(src.action) ? src.action : 0,
    mind: hasOwnSafe(src, 'mind') && isFiniteNonNegative(src.mind) ? src.mind : 0,
  });
}

function normalizeSpecialCost(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, cost: { health: 0, action: 0, mind: 0 } };
  }
  if (!isPlainObject(raw) || hasForbiddenOwnKeys(raw)) {
    return { ok: false, reason: 'invalid_ham_cost' };
  }
  const health = hasOwnSafe(raw, 'health') ? raw.health : 0;
  const action = hasOwnSafe(raw, 'action') ? raw.action : 0;
  const mind = hasOwnSafe(raw, 'mind') ? raw.mind : 0;
  if (!isFiniteNonNegative(health) || !isFiniteNonNegative(action) || !isFiniteNonNegative(mind)) {
    return { ok: false, reason: 'non_finite_cost' };
  }
  return {
    ok: true,
    cost: { health, action, mind },
  };
}

function normalizeActionDescriptor(raw, defaultGcdMs, catalogMap, defaultTargetId) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!isSafeKey(trimmed)) {
      return { ok: false, reason: isForbiddenKey(trimmed) ? 'forbidden_key' : 'invalid_action_id' };
    }
    const found = catalogMap.get(trimmed);
    if (!found) {
      return { ok: false, reason: 'unknown_action' };
    }
    return {
      ok: true,
      action: {
        ...found,
        hamCost: { ...found.hamCost },
        targetId: defaultTargetId,
      },
    };
  }

  if (!isPlainObject(raw) || hasForbiddenOwnKeys(raw)) {
    return { ok: false, reason: isPlainObject(raw) ? 'forbidden_key' : 'invalid_action' };
  }

  const rawId = hasOwnSafe(raw, 'id') ? raw.id : '';
  if (typeof rawId !== 'string') {
    return { ok: false, reason: 'invalid_action_id' };
  }
  const id = rawId.trim();
  if (!isSafeKey(id)) {
    return { ok: false, reason: isForbiddenKey(id) ? 'forbidden_key' : 'invalid_action_id' };
  }

  const template = catalogMap.get(id) ?? null;

  const costCheck = hasOwnSafe(raw, 'hamCost')
    ? normalizeSpecialCost(raw.hamCost)
    : (template ? { ok: true, cost: { ...template.hamCost } } : { ok: true, cost: { health: 0, action: 0, mind: 0 } });
  if (!costCheck.ok) {
    return { ok: false, reason: costCheck.reason };
  }

  const cooldownMs = hasOwnSafe(raw, 'cooldownMs') ? raw.cooldownMs : (template?.cooldownMs ?? 0);
  if (!isFiniteNonNegative(cooldownMs)) {
    return { ok: false, reason: 'non_finite_cooldown' };
  }

  const gcdMs = hasOwnSafe(raw, 'gcdMs') ? raw.gcdMs : (template?.gcdMs ?? defaultGcdMs);
  if (!isFiniteNonNegative(gcdMs)) {
    return { ok: false, reason: 'non_finite_gcd' };
  }

  const damageMultiplier = hasOwnSafe(raw, 'damageMultiplier')
    ? raw.damageMultiplier
    : (template?.damageMultiplier ?? 1.0);
  if (!isFiniteNonNegative(damageMultiplier)) {
    return { ok: false, reason: 'non_finite_modifier' };
  }

  const accuracyBonus = hasOwnSafe(raw, 'accuracyBonus')
    ? raw.accuracyBonus
    : (template?.accuracyBonus ?? 0);
  if (!isFiniteNumber(accuracyBonus)) {
    return { ok: false, reason: 'non_finite_modifier' };
  }

  const categoryRaw = hasOwnSafe(raw, 'category') ? raw.category : (template?.category ?? 'special');
  const category = typeof categoryRaw === 'string' && isSafeKey(categoryRaw.trim())
    ? categoryRaw.trim()
    : 'special';

  const hitLocationRaw = hasOwnSafe(raw, 'hitLocation') ? raw.hitLocation : (template?.hitLocation ?? 'body');
  const hitLocation = typeof hitLocationRaw === 'string' && isSafeKey(hitLocationRaw.trim())
    ? hitLocationRaw.trim()
    : 'body';

  const effectRaw = hasOwnSafe(raw, 'effect') ? raw.effect : (template?.effect ?? 'none');
  const effect = typeof effectRaw === 'string' && isSafeKey(effectRaw.trim())
    ? effectRaw.trim()
    : 'none';

  const rawLabel = hasOwnSafe(raw, 'label') ? raw.label : (template?.label ?? id);
  const label = sanitizeText(typeof rawLabel === 'string' ? rawLabel : id, 64) || id;

  const targetId = hasOwnSafe(raw, 'targetId')
    ? normalizeId(raw.targetId, null)
    : defaultTargetId;
  if (targetId === null) {
    return { ok: false, reason: 'invalid_target_id' };
  }

  return {
    ok: true,
    action: {
      id,
      label,
      category,
      hitLocation,
      effect,
      hamCost: costCheck.cost,
      cooldownMs,
      gcdMs,
      damageMultiplier,
      accuracyBonus,
      targetId,
    },
  };
}

function buildCatalogMap(customCatalog, defaultGcdMs, defaultTargetId) {
  const map = new Map();
  const list = Array.isArray(customCatalog) && customCatalog.length > 0
    ? customCatalog
    : DEFAULT_SPECIAL_CATALOG;
  for (let i = 0; i < list.length; i += 1) {
    if (!Object.hasOwn(list, i)) continue;
    const normalized = normalizeActionDescriptor(list[i], defaultGcdMs, map, defaultTargetId);
    if (normalized.ok && !map.has(normalized.action.id)) {
      map.set(normalized.action.id, normalized.action);
    }
  }
  return map;
}

function computeEffectiveHamCost(baseCost, stanceObj) {
  const mult = stanceObj.actionCostMultiplier;
  return {
    health: Math.max(0, Math.round(baseCost.health * mult)),
    action: Math.max(0, Math.round(baseCost.action * mult)),
    mind: Math.max(0, Math.round(baseCost.mind * mult)),
  };
}

function evaluateHamAffordability(hamPools, effectiveCost) {
  const h = computeHamPoolState(hamPools.health.current, hamPools.health.max, hamPools.health.wounds);
  const a = computeHamPoolState(hamPools.action.current, hamPools.action.max, hamPools.action.wounds);
  const m = computeHamPoolState(hamPools.mind.current, hamPools.mind.max, hamPools.mind.wounds);
  const missingHealth = Math.max(0, effectiveCost.health - h.clampedCurrent);
  const missingAction = Math.max(0, effectiveCost.action - a.clampedCurrent);
  const missingMind = Math.max(0, effectiveCost.mind - m.clampedCurrent);
  const affordable =
    h.valid && a.valid && m.valid &&
    !h.incapacitated && !a.incapacitated && !m.incapacitated &&
    missingHealth === 0 && missingAction === 0 && missingMind === 0;
  return {
    affordable,
    pools: { health: h, action: a, mind: m },
    missing: { health: missingHealth, action: missingAction, mind: missingMind },
  };
}

export function createCombatSpecialsStancesRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;
  const defaultGcdMs = isFiniteNonNegative(options.gcdMs) ? options.gcdMs : DEFAULT_GCD_MS;
  const maxQueueSize =
    typeof options.maxQueueSize === 'number' && Number.isInteger(options.maxQueueSize)
      ? Math.max(1, Math.min(64, options.maxQueueSize))
      : MAX_COMBAT_QUEUE_SIZE;
  const maxHistory =
    typeof options.maxHistory === 'number' && Number.isInteger(options.maxHistory)
      ? Math.max(1, Math.min(256, options.maxHistory))
      : DEFAULT_MAX_HISTORY;
  const maxSubscribers =
    typeof options.maxSubscribers === 'number' && Number.isInteger(options.maxSubscribers)
      ? Math.max(1, Math.min(256, options.maxSubscribers))
      : DEFAULT_MAX_SUBSCRIBERS;
  const defaultTargetId = normalizeId(options.targetId, '0') ?? '0';

  const initialPostureResolved = resolvePostureInput(options.initialPosture ?? POSTURES.Upright);
  const initialPosture = initialPostureResolved.valid ? initialPostureResolved.posture : POSTURES.Upright;
  const initialStanceResolved = resolveCombatStance(options.initialStance ?? 'balanced');
  const initialStance = initialStanceResolved.valid ? initialStanceResolved.stance : COMBAT_STANCES.balanced;
  const initialMaskParsed = parseStateMask(options.initialStates);
  const initialStateMask = applyStanceBitToMask(initialMaskParsed.ok ? initialMaskParsed.mask : 0n, initialStance);
  const initialHamConfig = normalizeInitialHam(options.initialHam);
  const hamRegenPerSec = normalizeHamRegen(options.hamRegenPerSec);
  const catalog = buildCatalogMap(options.catalog, defaultGcdMs, defaultTargetId);
  const controllerOwner = getParityControllerOwner(CM_COMBAT_ACTION_CODE);

  let currentNowMs = initialNowMs;
  let posture = initialPosture;
  let stance = initialStance;
  let stateMask = initialStateMask;
  let ham = cloneHam(initialHamConfig);
  let queue = [];
  let history = [];
  let nextQueueSeq = 1;
  let nextActionSeq = 1;
  let lastResult = null;
  let stats = emptyStats();
  let cooldowns = new HudCooldownTracker({
    globalGroup: DEFAULT_GLOBAL_COOLDOWN_GROUP,
    clock: () => currentNowMs,
  });

  const subscribers = new Set();

  function cloneHam(source) {
    return {
      health: { ...source.health },
      action: { ...source.action },
      mind: { ...source.mind },
    };
  }

  function emptyStats() {
    return {
      enqueued: 0,
      cancelled: 0,
      executed: 0,
      blockedCc: 0,
      blockedHam: 0,
      blockedCooldown: 0,
      rejectedInvalid: 0,
    };
  }

  function readClock(explicitNow) {
    if (explicitNow !== undefined) {
      if (typeof explicitNow !== 'number' || !Number.isFinite(explicitNow)) {
        return { ok: false, nowMs: currentNowMs };
      }
      currentNowMs = Math.max(currentNowMs, explicitNow);
      return { ok: true, nowMs: currentNowMs };
    }
    if (clockFn) {
      const sample = clockFn();
      if (typeof sample === 'number' && Number.isFinite(sample)) {
        currentNowMs = Math.max(currentNowMs, sample);
      }
    }
    return { ok: true, nowMs: currentNowMs };
  }

  function getCombinedModifiers() {
    const pMods = getPostureModifiers(posture);
    return {
      damageMultiplier: roundTo(pMods.damageMultiplier * stance.damageMultiplier),
      accuracyBonus: pMods.accuracyBonus + stance.accuracyBonus,
      defenseBonus: pMods.defenseBonus + stance.defenseBonus,
      actionCostMultiplier: stance.actionCostMultiplier,
      speedMultiplier: roundTo(pMods.speedMultiplier * stance.speedMultiplier),
      meleeDefenseMod: pMods.meleeDefenseMod + stance.defenseBonus,
      rangedDefenseMod: pMods.rangedDefenseMod + stance.defenseBonus,
    };
  }

  function buildSnapshot(nowMs = currentNowMs) {
    const pMods = getPostureModifiers(posture);
    const decodedStates = decodeStateBitmask(stateMask);
    const activeCc = getActiveCcStates(stateMask, posture);
    const ccBlocked = activeCc.length > 0;
    const hamHealth = computeHamPoolState(ham.health.current, ham.health.max, ham.health.wounds);
    const hamAction = computeHamPoolState(ham.action.current, ham.action.max, ham.action.wounds);
    const hamMind = computeHamPoolState(ham.mind.current, ham.mind.max, ham.mind.wounds);
    const gcdState = cooldowns.getState(DEFAULT_GLOBAL_COOLDOWN_GROUP, { now: nowMs });

    const trackedIds = new Set(catalog.keys());
    for (let i = 0; i < queue.length; i += 1) trackedIds.add(queue[i].id);

    const activeCooldowns = [];
    for (const actionId of trackedIds) {
      const st = cooldowns.getState(actionId, { now: nowMs });
      if (st.active) {
        activeCooldowns.push({
          id: actionId,
          label: catalog.get(actionId)?.label ?? actionId,
          durationMs: st.durationMs,
          elapsedMs: st.elapsedMs,
          remainingMs: st.remainingMs,
          readyFraction: st.readyFraction,
          remainingFraction: st.remainingFraction,
          swgProgressPercent: st.swgProgressPercent,
        });
      }
    }

    const queueSnapshot = queue.map((entry, idx) => {
      const effectiveHamCost = computeEffectiveHamCost(entry.hamCost, stance);
      const aff = evaluateHamAffordability(ham, effectiveHamCost);
      const cd = cooldowns.getEffectiveState(entry.id, { includeGlobal: true, now: nowMs });
      return {
        queueId: entry.queueId,
        id: entry.id,
        label: entry.label,
        category: entry.category,
        hitLocation: entry.hitLocation,
        effect: entry.effect,
        targetId: entry.targetId,
        position: idx,
        enqueuedAtMs: entry.enqueuedAtMs,
        cooldownMs: entry.cooldownMs,
        gcdMs: entry.gcdMs,
        damageMultiplier: entry.damageMultiplier,
        accuracyBonus: entry.accuracyBonus,
        hamCost: { ...entry.hamCost },
        effectiveHamCost,
        affordable: aff.affordable,
        ready: cd.ready && !ccBlocked && aff.affordable,
        cooldownReady: cd.ready,
        blockedByGlobal: cd.blockedByGlobal,
        cooldownRemainingMs: cd.remainingMs,
      };
    });

    const catalogSnapshot = [];
    for (const item of catalog.values()) {
      const effectiveHamCost = computeEffectiveHamCost(item.hamCost, stance);
      const aff = evaluateHamAffordability(ham, effectiveHamCost);
      const cd = cooldowns.getEffectiveState(item.id, { includeGlobal: true, now: nowMs });
      catalogSnapshot.push({
        id: item.id,
        label: item.label,
        category: item.category,
        hitLocation: item.hitLocation,
        effect: item.effect,
        cooldownMs: item.cooldownMs,
        gcdMs: item.gcdMs,
        damageMultiplier: item.damageMultiplier,
        accuracyBonus: item.accuracyBonus,
        hamCost: { ...item.hamCost },
        effectiveHamCost,
        affordable: aff.affordable,
        cooldownReady: cd.ready,
        cooldownRemainingMs: cd.remainingMs,
        blockedByGlobal: cd.blockedByGlobal,
        ready: cd.ready && !ccBlocked && aff.affordable,
      });
    }

    return deepFreeze({
      nowMs,
      posture: {
        id: posture,
        key: pMods.key,
        label: pMods.label,
        swgName: getPostureName(posture) ?? pMods.swgName,
        modifiers: { ...pMods },
      },
      stance: {
        id: stance.id,
        label: stance.label,
        stateBit: stance.stateBit,
        modifiers: { ...stance },
      },
      combinedModifiers: getCombinedModifiers(),
      states: {
        raw: decodedStates.raw.toString(),
        bits: decodedStates.bits,
        names: decodedStates.names,
        hasUnknownBits: decodedStates.hasUnknownBits,
        activeCc,
        ccBlocked,
      },
      ham: {
        health: { ...hamHealth },
        action: { ...hamAction },
        mind: { ...hamMind },
      },
      gcd: { ...gcdState },
      cooldowns: activeCooldowns,
      queue: queueSnapshot,
      queueSize: queue.length,
      maxQueueSize,
      catalog: catalogSnapshot,
      history: history.map((item) => ({ ...item, effectiveHamCost: { ...item.effectiveHamCost } })),
      lastResult: lastResult ? { ...lastResult } : null,
      controller: {
        combatActionCode: CM_COMBAT_ACTION_CODE,
        owner: controllerOwner,
      },
      stats: { ...stats },
    });
  }

  function emit(nowMs = currentNowMs) {
    const snap = buildSnapshot(nowMs);
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
    return snap;
  }

  function setPosture(nextPostureInput, transitionOpts) {
    const optsObj = isPlainObject(transitionOpts) ? transitionOpts : {};
    if (hasForbiddenOwnKeys(optsObj)) {
      stats.rejectedInvalid += 1;
      return deepFreeze({ ok: false, reason: 'forbidden_key', posture, postureName: getPostureModifiers(posture).key });
    }
    const serverOverride = Boolean(hasOwnSafe(optsObj, 'serverOverride') && optsObj.serverOverride === true);
    const resolved = resolvePostureInput(nextPostureInput);
    if (!resolved.valid) {
      stats.rejectedInvalid += 1;
      lastResult = { type: 'posture', ok: false, reason: resolved.reason, nowMs: currentNowMs };
      emit();
      return deepFreeze({
        ok: false,
        reason: resolved.reason,
        posture,
        postureName: getPostureModifiers(posture).key,
        previousPosture: posture,
        modifiers: { ...getPostureModifiers(posture) },
      });
    }

    const previousPosture = posture;
    const isStunned = (stateMask & (1n << BigInt(CREATURE_STATES.Stunned))) !== 0n;
    if (!serverOverride && isStunned && resolved.posture !== posture) {
      stats.blockedCc += 1;
      lastResult = { type: 'posture', ok: false, reason: 'stunned', nowMs: currentNowMs };
      emit();
      return deepFreeze({
        ok: false,
        reason: 'stunned',
        posture,
        postureName: getPostureModifiers(posture).key,
        previousPosture,
        modifiers: { ...getPostureModifiers(posture) },
      });
    }

    const allowed = canTransitionPosture(posture, resolved.posture, stateMask, { serverOverride });
    if (!allowed) {
      const check = checkPostureTransition(posture, resolved.posture, stateMask, { serverOverride });
      stats.blockedCc += 1;
      lastResult = { type: 'posture', ok: false, reason: check.reason ?? 'posture_blocked', nowMs: currentNowMs };
      emit();
      return deepFreeze({
        ok: false,
        reason: check.reason ?? 'posture_blocked',
        posture,
        postureName: getPostureModifiers(posture).key,
        previousPosture,
        modifiers: { ...getPostureModifiers(posture) },
      });
    }

    posture = resolved.posture;
    const mods = getPostureModifiers(posture);
    lastResult = { type: 'posture', ok: true, reason: null, posture: mods.key, nowMs: currentNowMs };
    emit();
    return deepFreeze({
      ok: true,
      reason: null,
      posture,
      postureName: mods.key,
      swgName: resolved.swgName,
      previousPosture,
      modifiers: { ...mods },
    });
  }

  function setCombatStance(stanceInput) {
    const resolved = resolveCombatStance(stanceInput);
    if (!resolved.valid) {
      stats.rejectedInvalid += 1;
      lastResult = { type: 'stance', ok: false, reason: resolved.reason, nowMs: currentNowMs };
      emit();
      return deepFreeze({
        ok: false,
        reason: resolved.reason,
        stance: stance.id,
        previousStance: stance.id,
        modifiers: { ...stance },
      });
    }

    const activeCc = getActiveCcStates(stateMask, posture);
    const blockingForStance = activeCc.filter((s) => s !== 'dizzy');
    if (blockingForStance.length > 0) {
      stats.blockedCc += 1;
      lastResult = { type: 'stance', ok: false, reason: 'cc_blocked', ccStates: blockingForStance.join(','), nowMs: currentNowMs };
      emit();
      return deepFreeze({
        ok: false,
        reason: 'cc_blocked',
        ccStates: blockingForStance,
        stance: stance.id,
        previousStance: stance.id,
        modifiers: { ...stance },
      });
    }

    const previousStance = stance.id;
    stance = resolved.stance;
    stateMask = applyStanceBitToMask(stateMask, stance);
    lastResult = { type: 'stance', ok: true, reason: null, stance: stance.id, nowMs: currentNowMs };
    emit();
    return deepFreeze({
      ok: true,
      reason: null,
      stance: stance.id,
      previousStance,
      modifiers: { ...stance },
    });
  }

  function enqueueSpecial(action) {
    const clock = readClock();
    const normalized = normalizeActionDescriptor(action, defaultGcdMs, catalog, defaultTargetId);
    if (!normalized.ok) {
      stats.rejectedInvalid += 1;
      lastResult = { type: 'enqueue', ok: false, reason: normalized.reason, nowMs: clock.nowMs };
      emit(clock.nowMs);
      return deepFreeze({
        ok: false,
        queueId: null,
        entry: null,
        position: -1,
        queueLength: queue.length,
        maxQueueSize,
        reason: normalized.reason,
      });
    }

    if (queue.length >= maxQueueSize) {
      lastResult = { type: 'enqueue', ok: false, reason: 'queue_full', actionId: normalized.action.id, nowMs: clock.nowMs };
      emit(clock.nowMs);
      return deepFreeze({
        ok: false,
        queueId: null,
        entry: null,
        position: -1,
        queueLength: queue.length,
        maxQueueSize,
        reason: 'queue_full',
      });
    }

    const queueId = `q-${nextQueueSeq}`;
    nextQueueSeq += 1;
    const entry = {
      queueId,
      ...normalized.action,
      enqueuedAtMs: clock.nowMs,
    };
    queue.push(entry);
    stats.enqueued += 1;
    const position = queue.length - 1;
    lastResult = { type: 'enqueue', ok: true, reason: null, queueId, actionId: entry.id, nowMs: clock.nowMs };
    emit(clock.nowMs);

    return deepFreeze({
      ok: true,
      queueId,
      entry: {
        ...entry,
        hamCost: { ...entry.hamCost },
        effectiveHamCost: computeEffectiveHamCost(entry.hamCost, stance),
      },
      position,
      queueLength: queue.length,
      maxQueueSize,
      reason: null,
    });
  }

  function cancelQueued(queueId) {
    if (typeof queueId !== 'string' || !isSafeKey(queueId.trim())) {
      stats.rejectedInvalid += 1;
      return deepFreeze({
        ok: false,
        queueId: null,
        cancelled: false,
        removed: null,
        queueLength: queue.length,
        reason: isForbiddenKey(typeof queueId === 'string' ? queueId.trim() : '') ? 'forbidden_key' : 'invalid_queue_id',
      });
    }
    const id = queueId.trim();
    const index = queue.findIndex((item) => item.queueId === id);
    if (index === -1) {
      return deepFreeze({
        ok: false,
        queueId: id,
        cancelled: false,
        removed: null,
        queueLength: queue.length,
        reason: 'not_found',
      });
    }
    const [removed] = queue.splice(index, 1);
    stats.cancelled += 1;
    lastResult = { type: 'cancel', ok: true, reason: null, queueId: id, actionId: removed.id, nowMs: currentNowMs };
    emit(currentNowMs);
    return deepFreeze({
      ok: true,
      queueId: id,
      cancelled: true,
      removed: { ...removed, hamCost: { ...removed.hamCost } },
      queueLength: queue.length,
      reason: null,
    });
  }

  function executeNext(nowMs) {
    const clock = readClock(nowMs);
    if (!clock.ok) {
      stats.rejectedInvalid += 1;
      return deepFreeze({
        ok: false,
        executed: false,
        reason: 'invalid_time',
        nowMs: currentNowMs,
        queueLength: queue.length,
      });
    }
    const t = clock.nowMs;
    cooldowns.prune(t);

    if (queue.length === 0) {
      lastResult = { type: 'execute', ok: false, reason: 'queue_empty', nowMs: t };
      return deepFreeze({
        ok: false,
        executed: false,
        reason: 'queue_empty',
        nowMs: t,
        queueLength: 0,
      });
    }

    const head = queue[0];
    const activeCc = getActiveCcStates(stateMask, posture);
    if (activeCc.length > 0) {
      stats.blockedCc += 1;
      lastResult = {
        type: 'execute',
        ok: false,
        reason: 'cc_blocked',
        queueId: head.queueId,
        actionId: head.id,
        ccStates: activeCc.join(','),
        nowMs: t,
      };
      emit(t);
      return deepFreeze({
        ok: false,
        executed: false,
        reason: 'cc_blocked',
        ccStates: activeCc,
        queueId: head.queueId,
        actionId: head.id,
        nowMs: t,
        queueLength: queue.length,
      });
    }

    const cdState = cooldowns.getEffectiveState(head.id, { includeGlobal: true, now: t });
    if (!cdState.ready) {
      stats.blockedCooldown += 1;
      const reason = cdState.blockedByGlobal ? 'gcd_active' : 'on_cooldown';
      lastResult = {
        type: 'execute',
        ok: false,
        reason,
        queueId: head.queueId,
        actionId: head.id,
        remainingMs: cdState.remainingMs,
        nowMs: t,
      };
      emit(t);
      return deepFreeze({
        ok: false,
        executed: false,
        reason,
        remainingMs: cdState.remainingMs,
        blockedByGlobal: cdState.blockedByGlobal,
        queueId: head.queueId,
        actionId: head.id,
        nowMs: t,
        queueLength: queue.length,
      });
    }

    const effectiveHamCost = computeEffectiveHamCost(head.hamCost, stance);
    const aff = evaluateHamAffordability(ham, effectiveHamCost);
    if (!aff.affordable) {
      stats.blockedHam += 1;
      lastResult = {
        type: 'execute',
        ok: false,
        reason: 'insufficient_ham',
        queueId: head.queueId,
        actionId: head.id,
        nowMs: t,
      };
      emit(t);
      return deepFreeze({
        ok: false,
        executed: false,
        reason: 'insufficient_ham',
        missing: aff.missing,
        effectiveHamCost,
        queueId: head.queueId,
        actionId: head.id,
        nowMs: t,
        queueLength: queue.length,
      });
    }

    // Dequeue FIFO head, deduct HAM, start ability + global cooldowns
    queue.shift();
    ham.health.current = Math.max(0, ham.health.current - effectiveHamCost.health);
    ham.action.current = Math.max(0, ham.action.current - effectiveHamCost.action);
    ham.mind.current = Math.max(0, ham.mind.current - effectiveHamCost.mind);

    cooldowns.start(head.id, head.cooldownMs, {
      now: t,
      globalDurationMs: head.gcdMs,
    });

    const combined = getCombinedModifiers();
    const actionSeqId = nextActionSeq;
    nextActionSeq += 1;
    const record = {
      actionSeqId,
      queueId: head.queueId,
      id: head.id,
      label: head.label,
      category: head.category,
      hitLocation: head.hitLocation,
      effect: head.effect,
      targetId: head.targetId,
      executedAtMs: t,
      posture: getPostureModifiers(posture).key,
      stance: stance.id,
      damageMultiplier: roundTo(combined.damageMultiplier * head.damageMultiplier),
      accuracyBonus: combined.accuracyBonus + head.accuracyBonus,
      defenseBonus: combined.defenseBonus,
      effectiveHamCost,
      cooldownMs: head.cooldownMs,
      gcdMs: head.gcdMs,
      controllerCode: CM_COMBAT_ACTION_CODE,
    };

    history.unshift(record);
    if (history.length > maxHistory) history.length = maxHistory;
    stats.executed += 1;
    lastResult = {
      type: 'execute',
      ok: true,
      reason: null,
      queueId: head.queueId,
      actionId: head.id,
      actionSeqId,
      nowMs: t,
    };

    emit(t);
    return deepFreeze({
      ok: true,
      executed: true,
      reason: null,
      nowMs: t,
      entry: { ...head, hamCost: { ...head.hamCost } },
      result: record,
      ham: {
        health: { ...computeHamPoolState(ham.health.current, ham.health.max, ham.health.wounds) },
        action: { ...computeHamPoolState(ham.action.current, ham.action.max, ham.action.wounds) },
        mind: { ...computeHamPoolState(ham.mind.current, ham.mind.max, ham.mind.wounds) },
      },
      gcd: { ...cooldowns.getState(DEFAULT_GLOBAL_COOLDOWN_GROUP, { now: t }) },
      cooldown: { ...cooldowns.getState(head.id, { now: t }) },
      queueLength: queue.length,
    });
  }

  function tick(nowMs) {
    const prevNow = currentNowMs;
    const clock = readClock(nowMs);
    if (!clock.ok) {
      stats.rejectedInvalid += 1;
      return deepFreeze({ ok: false, reason: 'invalid_time', nowMs: currentNowMs });
    }
    const t = clock.nowMs;
    const deltaMs = Math.max(0, t - prevNow);
    const deltaSec = deltaMs / 1000;
    let hamChanged = false;
    if (deltaSec > 0) {
      for (const key of ['health', 'action', 'mind']) {
        const rate = hamRegenPerSec[key];
        if (rate > 0) {
          const pool = ham[key];
          const effectiveMax = Math.max(0, pool.max - pool.wounds);
          const next = Math.min(effectiveMax, pool.current + rate * deltaSec);
          if (next !== pool.current) {
            pool.current = next;
            hamChanged = true;
          }
        }
      }
    }
    const prunedCooldowns = cooldowns.prune(t);
    const changed = hamChanged || prunedCooldowns > 0;
    const snapshot = changed ? emit(t) : buildSnapshot(t);
    return deepFreeze({
      ok: true,
      nowMs: t,
      deltaMs,
      prunedCooldowns,
      changed,
      snapshot,
    });
  }

  function getSnapshot(nowMs) {
    const clock = readClock(nowMs);
    return buildSnapshot(clock.nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      const oldest = subscribers.values().next().value;
      if (oldest !== undefined) subscribers.delete(oldest);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    currentNowMs = initialNowMs;
    posture = initialPosture;
    stance = initialStance;
    stateMask = initialStateMask;
    ham = cloneHam(initialHamConfig);
    queue = [];
    history = [];
    nextQueueSeq = 1;
    nextActionSeq = 1;
    lastResult = null;
    stats = emptyStats();
    cooldowns.reset();
    return emit(currentNowMs);
  }

  return Object.freeze({
    setPosture,
    setCombatStance,
    enqueueSpecial,
    cancelQueued,
    executeNext,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

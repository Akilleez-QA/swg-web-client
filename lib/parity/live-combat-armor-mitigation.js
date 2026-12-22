// Classic SWG Source Combat Hit Damage & Armor Mitigation Pipeline Calculator.
// Wired to canonical lib/parity/ rules, mediators, and index modules:
//   - combat-state-rules.js (POSTURES, POSTURE_NAMES, CREATURE_STATES,
//                            CREATURE_STATE_NAMES, getPostureName,
//                            decodeStateBitmask, computeHamPoolState,
//                            classifyConLevel)
//   - ui-mediators.js       (SAFE_KEY_RE, safePoolRatio)
//   - index.js              (getParityControllerOwner, getParityWireOwner,
//                            getParityCoverageSummary)
//
// Pure, browser-safe ES module: zero Node built-ins, zero DOM, zero PRNG,
// zero wall-clock calls (strictly injectable clock / initialNowMs starting at 0).

import {
  POSTURES,
  POSTURE_NAMES,
  CREATURE_STATES,
  CREATURE_STATE_NAMES,
  getPostureName,
  decodeStateBitmask,
  computeHamPoolState,
  classifyConLevel,
} from './combat-state-rules.js';
import {
  SAFE_KEY_RE,
  safePoolRatio,
} from './ui-mediators.js';
import {
  getParityControllerOwner,
  getParityWireOwner,
  getParityCoverageSummary,
} from './index.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
export const ARMOR_RATING_TIERS = Object.freeze({
  none: 0,
  light: 1,
  medium: 2,
  heavy: 3,
});

export const ARMOR_PIERCING_TIERS = Object.freeze({
  none: 0,
  light: 1,
  medium: 2,
  heavy: 3,
});

const TIER_LABELS = Object.freeze(['None', 'Light', 'Medium', 'Heavy']);

// Classic SWG AP vs Armor Rating multiplier table:
//   delta = AP - AR
//   delta === 0 -> 1.0
//   delta > 0   -> 1.0 + 0.25 * delta (1.25, 1.50, 1.75)
//   delta < 0   -> 0.5 ** (-delta)    (0.50, 0.25, 0.125)
export const AP_VS_ARMOR_MULTIPLIERS = Object.freeze([
  Object.freeze([1.0, 0.5, 0.25, 0.125]),
  Object.freeze([1.25, 1.0, 0.5, 0.25]),
  Object.freeze([1.5, 1.25, 1.0, 0.5]),
  Object.freeze([1.75, 1.5, 1.25, 1.0]),
]);

export const DAMAGE_TYPES = Object.freeze([
  'kinetic',
  'energy',
  'blast',
  'heat',
  'cold',
  'electricity',
  'acid',
  'stun',
  'lightsaber',
]);

const DAMAGE_TYPE_SET = new Set(DAMAGE_TYPES);

export const MAX_ARMOR_RESIST_PCT = 90;
export const MAX_SCENARIOS = 16;
export const MAX_SUBSCRIBERS = 64;
export const MAX_LABEL_LENGTH = 64;

export const POSTURE_DAMAGE_MODIFIERS = Object.freeze({
  standing: Object.freeze({
    key: 'standing',
    posture: POSTURES.Upright,
    swgName: POSTURE_NAMES[POSTURES.Upright],
    label: 'Standing',
    attackerMultiplier: 1.0,
    defenderTakenMultiplier: 1.0,
    defenseMod: 0,
  }),
  kneeling: Object.freeze({
    key: 'kneeling',
    posture: POSTURES.Crouched,
    swgName: POSTURE_NAMES[POSTURES.Crouched],
    label: 'Kneeling',
    attackerMultiplier: 1.0,
    defenderTakenMultiplier: 0.9,
    defenseMod: 10,
  }),
  prone: Object.freeze({
    key: 'prone',
    posture: POSTURES.Prone,
    swgName: POSTURE_NAMES[POSTURES.Prone],
    label: 'Prone',
    attackerMultiplier: 0.85,
    defenderTakenMultiplier: 0.8,
    defenseMod: 20,
  }),
  knockedDown: Object.freeze({
    key: 'knockedDown',
    posture: POSTURES.KnockedDown,
    swgName: POSTURE_NAMES[POSTURES.KnockedDown],
    label: 'Knocked Down',
    attackerMultiplier: 0.0,
    defenderTakenMultiplier: 1.35,
    defenseMod: -35,
  }),
});

export const DEFENDER_STATE_MODIFIERS = Object.freeze({
  dizzy: Object.freeze({
    key: 'dizzy',
    bit: CREATURE_STATES.Dizzy,
    swgName: CREATURE_STATE_NAMES[CREATURE_STATES.Dizzy],
    label: 'Dizzy',
    takenMultiplier: 1.1,
    defensePenalty: 15,
    mitigationPenaltyPct: 0,
  }),
  stunned: Object.freeze({
    key: 'stunned',
    bit: CREATURE_STATES.Stunned,
    swgName: CREATURE_STATE_NAMES[CREATURE_STATES.Stunned],
    label: 'Stunned',
    takenMultiplier: 1.25,
    defensePenalty: 25,
    mitigationPenaltyPct: 5,
  }),
  blinded: Object.freeze({
    key: 'blinded',
    bit: CREATURE_STATES.Blinded,
    swgName: CREATURE_STATE_NAMES[CREATURE_STATES.Blinded],
    label: 'Blinded',
    takenMultiplier: 1.05,
    defensePenalty: 20,
    mitigationPenaltyPct: 0,
  }),
  intimidated: Object.freeze({
    key: 'intimidated',
    bit: CREATURE_STATES.Intimidated,
    swgName: CREATURE_STATE_NAMES[CREATURE_STATES.Intimidated],
    label: 'Intimidated',
    takenMultiplier: 1.0,
    attackerDamageMultiplier: 0.5,
    defensePenalty: 10,
    mitigationPenaltyPct: 0,
  }),
});

const SUPPORTED_STATE_KEYS = Object.freeze(Object.keys(DEFENDER_STATE_MODIFIERS));

export const HIT_LOCATIONS = Object.freeze({
  body: Object.freeze({
    key: 'body',
    label: 'Body',
    weight: 0.6,
    pool: 'health',
    armorSlot: 'chest',
    woundMultiplier: 1.0,
  }),
  head: Object.freeze({
    key: 'head',
    label: 'Head',
    weight: 0.2,
    pool: 'mind',
    armorSlot: 'helmet',
    woundMultiplier: 1.25,
  }),
  legs: Object.freeze({
    key: 'legs',
    label: 'Legs',
    weight: 0.2,
    pool: 'action',
    armorSlot: 'leggings',
    woundMultiplier: 1.0,
  }),
});

const HIT_LOCATION_KEYS = Object.freeze(['body', 'head', 'legs']);

export const DEFAULT_WEAPON = Object.freeze({
  name: 'T-21 Rifle',
  minDamage: 180,
  maxDamage: 320,
  speedSeconds: 3.0,
  armorPiercing: ARMOR_PIERCING_TIERS.medium,
  damageType: 'energy',
  woundChancePct: 15,
});

export const DEFAULT_ARMOR = Object.freeze({
  name: 'Composite Set',
  rating: ARMOR_RATING_TIERS.medium,
  resistPct: 60,
  resists: Object.freeze({}),
  locationResists: Object.freeze({}),
});

export const DEFAULT_MODIFIERS = Object.freeze({
  attackerPosture: 'standing',
  defenderPosture: 'standing',
  defenderStates: Object.freeze([]),
  attackerIntimidated: false,
  attackerLevel: 80,
  defenderLevel: 80,
  attackerHastePct: 0,
  armorShredPct: 0,
  damageMultiplier: 1.0,
});

export const DEFAULT_TARGET_POOL = Object.freeze({
  name: 'Target Health',
  current: 1200,
  max: 1200,
  wounds: 0,
  battleFatiguePct: 0,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const POSTURE_ALIAS_MAP = new Map([
  ['standing', 'standing'],
  ['upright', 'standing'],
  ['kneeling', 'kneeling'],
  ['crouched', 'kneeling'],
  ['prone', 'prone'],
  ['knockeddown', 'knockedDown'],
  ['knocked_down', 'knockedDown'],
  ['knockdown', 'knockedDown'],
  ['kd', 'knockedDown'],
]);

const POSTURE_ID_MAP = new Map([
  [POSTURES.Upright, 'standing'],
  [POSTURES.Crouched, 'kneeling'],
  [POSTURES.Prone, 'prone'],
  [POSTURES.KnockedDown, 'knockedDown'],
]);

const TIER_ALIAS_MAP = new Map([
  ['none', 0],
  ['0', 0],
  ['light', 1],
  ['1', 1],
  ['medium', 2],
  ['2', 2],
  ['heavy', 3],
  ['3', 3],
]);

// ---------------------------------------------------------------------------
// Guards & Utilities
// ---------------------------------------------------------------------------
function hasOwn(obj, key) {
  return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function roundTo(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function sanitizeLabel(input, fallback = '', maxLen = MAX_LABEL_LENGTH) {
  if (typeof input !== 'string') return fallback;
  const clean = input
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || isForbiddenKey(clean)) return fallback;
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function sanitizeScenarioId(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!trimmed || isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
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

function checkForbiddenOwnKeys(obj) {
  if (!isPlainObject(obj)) return null;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (isForbiddenKey(names[i])) {
      return names[i];
    }
  }
  return null;
}

function readFiniteNumber(obj, key, fallback) {
  if (!hasOwn(obj, key)) return { ok: true, value: fallback };
  const raw = obj[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, reason: `invalid_${key}` };
  }
  return { ok: true, value: raw };
}

function resolveTier(input) {
  if (typeof input === 'number') {
    if (!Number.isInteger(input) || input < 0 || input > 3) return null;
    return input;
  }
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (isForbiddenKey(key)) return null;
    return TIER_ALIAS_MAP.has(key) ? TIER_ALIAS_MAP.get(key) : null;
  }
  return null;
}

function resolvePostureKey(input) {
  if (typeof input === 'number') {
    if (!Number.isInteger(input)) return null;
    return POSTURE_ID_MAP.has(input) ? POSTURE_ID_MAP.get(input) : null;
  }
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (isForbiddenKey(key)) return null;
    return POSTURE_ALIAS_MAP.has(key) ? POSTURE_ALIAS_MAP.get(key) : null;
  }
  return null;
}

function resolveDamageType(input) {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase();
  if (isForbiddenKey(key) || !DAMAGE_TYPE_SET.has(key)) return null;
  return key;
}

function normalizeStateList(input) {
  if (input === undefined || input === null) return { ok: true, value: [] };
  if (typeof input === 'bigint' || (typeof input === 'number' && Number.isInteger(input) && input >= 0)) {
    try {
      const decoded = decodeStateBitmask(input);
      const found = [];
      for (let i = 0; i < SUPPORTED_STATE_KEYS.length; i += 1) {
        const key = SUPPORTED_STATE_KEYS[i];
        if (decoded.names.includes(DEFENDER_STATE_MODIFIERS[key].swgName)) {
          found.push(key);
        }
      }
      return { ok: true, value: found };
    } catch {
      return { ok: false, reason: 'invalid_defenderStates' };
    }
  }
  if (!Array.isArray(input)) {
    return { ok: false, reason: 'invalid_defenderStates' };
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < input.length; i += 1) {
    if (!hasOwn(input, i)) continue;
    const raw = input[i];
    if (typeof raw !== 'string') return { ok: false, reason: 'invalid_defenderStates' };
    const key = raw.trim().toLowerCase();
    if (isForbiddenKey(key) || !hasOwn(DEFENDER_STATE_MODIFIERS, key)) {
      return { ok: false, reason: 'unknown_defender_state' };
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  out.sort();
  return { ok: true, value: out };
}

function statesToBitmask(stateKeys, attackerIntimidated) {
  let mask = 0n;
  for (let i = 0; i < stateKeys.length; i += 1) {
    const spec = DEFENDER_STATE_MODIFIERS[stateKeys[i]];
    if (spec) mask |= 1n << BigInt(spec.bit);
  }
  if (attackerIntimidated) {
    mask |= 1n << BigInt(CREATURE_STATES.Intimidated);
  }
  return mask;
}

// ---------------------------------------------------------------------------
// Exported Pure Helpers
// ---------------------------------------------------------------------------
export function getApVsArmorMultiplier(armorPiercing, armorRating) {
  const ap = resolveTier(armorPiercing);
  const ar = resolveTier(armorRating);
  if (ap === null || ar === null) return null;
  return AP_VS_ARMOR_MULTIPLIERS[ap][ar];
}

function computePipeline(weapon, armor, modifiers, targetPool) {
  const rawMin = weapon.minDamage;
  const rawMax = weapon.maxDamage;
  const rawAvg = (rawMin + rawMax) / 2;

  const apMultiplier = AP_VS_ARMOR_MULTIPLIERS[weapon.armorPiercing][armor.rating];
  const postAp = {
    min: roundTo(rawMin * apMultiplier),
    avg: roundTo(rawAvg * apMultiplier),
    max: roundTo(rawMax * apMultiplier),
  };

  const baseResistPct = hasOwn(armor.resists, weapon.damageType)
    ? armor.resists[weapon.damageType]
    : armor.resistPct;

  const attackerPostureSpec = POSTURE_DAMAGE_MODIFIERS[modifiers.attackerPosture];
  const defenderPostureSpec = POSTURE_DAMAGE_MODIFIERS[modifiers.defenderPosture];

  let defenderStatesTakenMult = 1.0;
  let totalDefensePenalty = 0;
  let totalMitigationPenaltyPct = 0;
  const activeDefenderStates = [];
  for (let i = 0; i < modifiers.defenderStates.length; i += 1) {
    const key = modifiers.defenderStates[i];
    const spec = DEFENDER_STATE_MODIFIERS[key];
    defenderStatesTakenMult *= spec.takenMultiplier;
    totalDefensePenalty += spec.defensePenalty;
    totalMitigationPenaltyPct += spec.mitigationPenaltyPct;
    activeDefenderStates.push({
      key: spec.key,
      label: spec.label,
      takenMultiplier: spec.takenMultiplier,
      defensePenalty: spec.defensePenalty,
      mitigationPenaltyPct: spec.mitigationPenaltyPct,
    });
  }

  const attackerIntimidatedMult = modifiers.attackerIntimidated
    ? DEFENDER_STATE_MODIFIERS.intimidated.attackerDamageMultiplier
    : 1.0;

  const modifierMultiplier =
    attackerPostureSpec.attackerMultiplier *
    attackerIntimidatedMult *
    defenderPostureSpec.defenderTakenMultiplier *
    defenderStatesTakenMult *
    modifiers.damageMultiplier;

  const effectiveResistPct = clamp(
    baseResistPct - totalMitigationPenaltyPct - modifiers.armorShredPct,
    0,
    MAX_ARMOR_RESIST_PCT,
  );
  const resistMultiplier = 1 - effectiveResistPct / 100;

  const postResist = {
    min: roundTo(rawMin * apMultiplier * resistMultiplier),
    avg: roundTo(rawAvg * apMultiplier * resistMultiplier),
    max: roundTo(rawMax * apMultiplier * resistMultiplier),
  };

  const finalBase = {
    min: roundTo(rawMin * apMultiplier * resistMultiplier * modifierMultiplier),
    avg: roundTo(rawAvg * apMultiplier * resistMultiplier * modifierMultiplier),
    max: roundTo(rawMax * apMultiplier * resistMultiplier * modifierMultiplier),
  };

  // Hit location distribution (body 60%, head 20%, legs 20%)
  const battleFatigueMultiplier = roundTo(1 + targetPool.battleFatiguePct / 100, 4);
  const locations = {};
  let weightedMin = 0;
  let weightedAvg = 0;
  let weightedMax = 0;
  let weightedWoundPerHit = 0;

  for (let i = 0; i < HIT_LOCATION_KEYS.length; i += 1) {
    const locKey = HIT_LOCATION_KEYS[i];
    const locSpec = HIT_LOCATIONS[locKey];
    const locRawResistPct = hasOwn(armor.locationResists, locKey)
      ? armor.locationResists[locKey]
      : baseResistPct;
    const locEffectiveResistPct = clamp(
      locRawResistPct - totalMitigationPenaltyPct - modifiers.armorShredPct,
      0,
      MAX_ARMOR_RESIST_PCT,
    );
    const locResistMult = 1 - locEffectiveResistPct / 100;
    const locMin = rawMin * apMultiplier * locResistMult * modifierMultiplier;
    const locAvg = rawAvg * apMultiplier * locResistMult * modifierMultiplier;
    const locMax = rawMax * apMultiplier * locResistMult * modifierMultiplier;
    const locWoundPerHit = locAvg * (weapon.woundChancePct / 100) * locSpec.woundMultiplier * battleFatigueMultiplier;

    weightedMin += locMin * locSpec.weight;
    weightedAvg += locAvg * locSpec.weight;
    weightedMax += locMax * locSpec.weight;
    weightedWoundPerHit += locWoundPerHit * locSpec.weight;

    locations[locKey] = {
      key: locKey,
      label: locSpec.label,
      pool: locSpec.pool,
      armorSlot: locSpec.armorSlot,
      weight: locSpec.weight,
      weightPct: Math.round(locSpec.weight * 100),
      baseResistPct: roundTo(locRawResistPct),
      effectiveResistPct: roundTo(locEffectiveResistPct),
      woundMultiplier: locSpec.woundMultiplier,
      final: {
        min: roundTo(locMin),
        avg: roundTo(locAvg),
        max: roundTo(locMax),
      },
      expectedContributionAvg: roundTo(locAvg * locSpec.weight),
      estimatedWoundPerHit: roundTo(locWoundPerHit),
    };
  }

  const weightedFinal = {
    min: roundTo(weightedMin),
    avg: roundTo(weightedAvg),
    max: roundTo(weightedMax),
  };

  const totalMitigationPct = rawAvg > 0
    ? roundTo(clamp((1 - weightedAvg / rawAvg) * 100, -900, 100))
    : 0;

  const effectiveSpeedSeconds = roundTo(
    Math.max(0.25, weapon.speedSeconds * (1 - modifiers.attackerHastePct / 100)),
    3,
  );

  const dps = effectiveSpeedSeconds > 0 ? roundTo(weightedAvg / effectiveSpeedSeconds) : 0;
  const minDps = effectiveSpeedSeconds > 0 ? roundTo(weightedMin / effectiveSpeedSeconds) : 0;
  const maxDps = effectiveSpeedSeconds > 0 ? roundTo(weightedMax / effectiveSpeedSeconds) : 0;

  const poolState = computeHamPoolState(targetPool.current, targetPool.max, targetPool.wounds);
  const poolRatio = safePoolRatio(poolState.clampedCurrent, poolState.effectiveMax);
  const effectiveHp = poolState.clampedCurrent;

  let killable = false;
  let hitsToKill = null;
  let minHitsToKill = null;
  let maxHitsToKill = null;
  let ttkSeconds = null;

  if (poolState.incapacitated || effectiveHp <= 0) {
    killable = true;
    hitsToKill = 0;
    minHitsToKill = 0;
    maxHitsToKill = 0;
    ttkSeconds = 0;
  } else if (weightedAvg > 0) {
    killable = true;
    hitsToKill = Math.ceil(effectiveHp / weightedAvg);
    minHitsToKill = weightedMax > 0 ? Math.ceil(effectiveHp / weightedMax) : null;
    maxHitsToKill = weightedMin > 0 ? Math.ceil(effectiveHp / weightedMin) : null;
    ttkSeconds = roundTo(hitsToKill * effectiveSpeedSeconds);
  }

  const conLevel = classifyConLevel(modifiers.attackerLevel, modifiers.defenderLevel);
  const stateMask = statesToBitmask(modifiers.defenderStates, false);
  const decodedStates = decodeStateBitmask(stateMask);

  return {
    stages: {
      raw: {
        min: roundTo(rawMin),
        avg: roundTo(rawAvg),
        max: roundTo(rawMax),
      },
      postAp,
      postResist,
      finalBase,
      weightedFinal,
    },
    apVsArmor: {
      armorPiercing: weapon.armorPiercing,
      armorPiercingLabel: TIER_LABELS[weapon.armorPiercing],
      armorRating: armor.rating,
      armorRatingLabel: TIER_LABELS[armor.rating],
      multiplier: apMultiplier,
    },
    resist: {
      damageType: weapon.damageType,
      baseResistPct: roundTo(baseResistPct),
      armorShredPct: roundTo(modifiers.armorShredPct),
      stateMitigationPenaltyPct: roundTo(totalMitigationPenaltyPct),
      effectiveResistPct: roundTo(effectiveResistPct),
      multiplier: roundTo(resistMultiplier, 4),
    },
    modifiers: {
      attackerPosture: attackerPostureSpec.key,
      attackerPostureSwg: getPostureName(attackerPostureSpec.posture),
      attackerPostureMultiplier: attackerPostureSpec.attackerMultiplier,
      attackerIntimidated: modifiers.attackerIntimidated,
      attackerIntimidatedMultiplier: attackerIntimidatedMult,
      defenderPosture: defenderPostureSpec.key,
      defenderPostureSwg: getPostureName(defenderPostureSpec.posture),
      defenderPostureMultiplier: defenderPostureSpec.defenderTakenMultiplier,
      defenderStates: activeDefenderStates,
      defenderStatesMultiplier: roundTo(defenderStatesTakenMult, 4),
      defenderStateMask: decodedStates.raw.toString(),
      defenderStateNames: decodedStates.names,
      damageMultiplier: roundTo(modifiers.damageMultiplier, 4),
      combinedMultiplier: roundTo(modifierMultiplier, 4),
      netDefenderDefenseMod: defenderPostureSpec.defenseMod - totalDefensePenalty,
      conLevel,
    },
    hitLocations: locations,
    woundsAndFatigue: {
      battleFatiguePct: roundTo(targetPool.battleFatiguePct),
      battleFatigueMultiplier,
      woundChancePct: roundTo(weapon.woundChancePct),
      estimatedWoundPerHit: roundTo(weightedWoundPerHit),
      targetWounds: poolState.wounds,
      targetMax: poolState.max,
      effectiveMax: poolState.effectiveMax,
      effectiveCurrent: poolState.clampedCurrent,
      woundRatio: roundTo(poolState.woundRatio, 4),
      effectiveRatio: roundTo(poolState.effectiveRatio, 4),
      poolRatioPercent: poolRatio.percent,
      incapacitated: poolState.incapacitated,
    },
    summary: {
      totalMitigationPct,
      effectiveSpeedSeconds,
      dps,
      minDps,
      maxDps,
      killable,
      hitsToKill,
      minHitsToKill,
      maxHitsToKill,
      ttkSeconds,
    },
  };
}

// ---------------------------------------------------------------------------
// Runtime Factory
// ---------------------------------------------------------------------------
export function createCombatArmorMitigationRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxScenariosRaw = readFiniteNumber(options, 'maxScenarios', MAX_SCENARIOS);
  const maxScenarios = maxScenariosRaw.ok
    ? clamp(Math.trunc(maxScenariosRaw.value), 1, 64)
    : MAX_SCENARIOS;

  const initialNowRaw = readFiniteNumber(options, 'initialNowMs', 0);
  let nowMs = initialNowRaw.ok ? Math.max(0, initialNowRaw.value) : 0;
  let tickCount = 0;
  let revision = 0;

  let weapon = { ...DEFAULT_WEAPON };
  let armor = {
    name: DEFAULT_ARMOR.name,
    rating: DEFAULT_ARMOR.rating,
    resistPct: DEFAULT_ARMOR.resistPct,
    resists: {},
    locationResists: {},
  };
  let modifiers = {
    ...DEFAULT_MODIFIERS,
    defenderStates: [],
  };
  let targetPool = { ...DEFAULT_TARGET_POOL };

  const scenarios = new Map();
  const subscribers = new Set();

  const parityInfo = deepFreeze({
    wiredModules: [
      'lib/parity/combat-state-rules.js',
      'lib/parity/ui-mediators.js',
      'lib/parity/index.js',
    ],
    controllerOwners: {
      combatAction: getParityControllerOwner(204),
      combatSpam: getParityControllerOwner(308),
      showCombatText: getParityControllerOwner(1114),
    },
    wireOwners: {
      createProjectile: getParityWireOwner('CreateProjectileMessage'),
    },
    coverageSummary: getParityCoverageSummary(),
  });

  function buildSnapshot() {
    const breakdown = computePipeline(weapon, armor, modifiers, targetPool);
    const scenarioList = [];
    for (const entry of scenarios.values()) {
      scenarioList.push(entry);
    }
    const poolState = computeHamPoolState(targetPool.current, targetPool.max, targetPool.wounds);
    const poolRatio = safePoolRatio(poolState.clampedCurrent, poolState.effectiveMax);

    return deepFreeze({
      nowMs,
      tickCount,
      revision,
      parity: parityInfo,
      attackerWeapon: { ...weapon },
      defenderArmor: {
        name: armor.name,
        rating: armor.rating,
        resistPct: armor.resistPct,
        resists: { ...armor.resists },
        locationResists: { ...armor.locationResists },
      },
      combatModifiers: {
        ...modifiers,
        defenderStates: [...modifiers.defenderStates],
      },
      targetPool: {
        ...targetPool,
        poolState,
        poolRatio,
      },
      breakdown,
      scenarios: scenarioList,
      scenarioCount: scenarioList.length,
      maxScenarios,
    });
  }

  function emit() {
    revision += 1;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors.
      }
    }
    return snap;
  }

  function setAttackerWeapon(input) {
    if (!isPlainObject(input)) return deepFreeze({ ok: false, reason: 'invalid_weapon' });
    const badKey = checkForbiddenOwnKeys(input);
    if (badKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });

    const next = { ...weapon };
    if (hasOwn(input, 'name')) {
      const cleanName = sanitizeLabel(input.name, '', MAX_LABEL_LENGTH);
      if (!cleanName) return deepFreeze({ ok: false, reason: 'invalid_name' });
      next.name = cleanName;
    }

    const minRes = readFiniteNumber(input, 'minDamage', next.minDamage);
    if (!minRes.ok || minRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_minDamage' });
    next.minDamage = minRes.value;

    const maxRes = readFiniteNumber(input, 'maxDamage', next.maxDamage);
    if (!maxRes.ok || maxRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_maxDamage' });
    next.maxDamage = maxRes.value;

    if (next.maxDamage < next.minDamage) {
      return deepFreeze({ ok: false, reason: 'max_below_min' });
    }

    const speedRes = readFiniteNumber(input, 'speedSeconds', next.speedSeconds);
    if (!speedRes.ok || speedRes.value <= 0) return deepFreeze({ ok: false, reason: 'invalid_speedSeconds' });
    next.speedSeconds = clamp(speedRes.value, 0.1, 30);

    if (hasOwn(input, 'armorPiercing')) {
      const tier = resolveTier(input.armorPiercing);
      if (tier === null) return deepFreeze({ ok: false, reason: 'invalid_armorPiercing' });
      next.armorPiercing = tier;
    }

    if (hasOwn(input, 'damageType')) {
      const dmgType = resolveDamageType(input.damageType);
      if (dmgType === null) return deepFreeze({ ok: false, reason: 'invalid_damageType' });
      next.damageType = dmgType;
    }

    const woundRes = readFiniteNumber(input, 'woundChancePct', next.woundChancePct);
    if (!woundRes.ok || woundRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_woundChancePct' });
    next.woundChancePct = clamp(woundRes.value, 0, 100);

    weapon = next;
    emit();
    return deepFreeze({ ok: true, weapon: { ...weapon } });
  }

  function setDefenderArmor(input) {
    if (!isPlainObject(input)) return deepFreeze({ ok: false, reason: 'invalid_armor' });
    const badKey = checkForbiddenOwnKeys(input);
    if (badKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });

    const next = {
      name: armor.name,
      rating: armor.rating,
      resistPct: armor.resistPct,
      resists: { ...armor.resists },
      locationResists: { ...armor.locationResists },
    };

    if (hasOwn(input, 'name')) {
      const cleanName = sanitizeLabel(input.name, '', MAX_LABEL_LENGTH);
      if (!cleanName) return deepFreeze({ ok: false, reason: 'invalid_name' });
      next.name = cleanName;
    }

    if (hasOwn(input, 'rating')) {
      const tier = resolveTier(input.rating);
      if (tier === null) return deepFreeze({ ok: false, reason: 'invalid_rating' });
      next.rating = tier;
    }

    const resistRes = readFiniteNumber(input, 'resistPct', next.resistPct);
    if (!resistRes.ok || resistRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_resistPct' });
    next.resistPct = clamp(resistRes.value, 0, MAX_ARMOR_RESIST_PCT);

    if (hasOwn(input, 'resists')) {
      if (!isPlainObject(input.resists)) return deepFreeze({ ok: false, reason: 'invalid_resists' });
      const badResistKey = checkForbiddenOwnKeys(input.resists);
      if (badResistKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });
      const merged = {};
      const keys = Object.keys(input.resists);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        const dmgType = resolveDamageType(k);
        if (!dmgType) return deepFreeze({ ok: false, reason: 'invalid_damageType' });
        const val = input.resists[k];
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          return deepFreeze({ ok: false, reason: 'invalid_resist_value' });
        }
        merged[dmgType] = clamp(val, 0, MAX_ARMOR_RESIST_PCT);
      }
      next.resists = merged;
    }

    if (hasOwn(input, 'locationResists')) {
      if (!isPlainObject(input.locationResists)) {
        return deepFreeze({ ok: false, reason: 'invalid_locationResists' });
      }
      const badLocKey = checkForbiddenOwnKeys(input.locationResists);
      if (badLocKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });
      const merged = {};
      const keys = Object.keys(input.locationResists);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (!hasOwn(HIT_LOCATIONS, k)) {
          return deepFreeze({ ok: false, reason: 'invalid_hit_location' });
        }
        const val = input.locationResists[k];
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          return deepFreeze({ ok: false, reason: 'invalid_resist_value' });
        }
        merged[k] = clamp(val, 0, MAX_ARMOR_RESIST_PCT);
      }
      next.locationResists = merged;
    }

    armor = next;
    emit();
    return deepFreeze({
      ok: true,
      armor: {
        name: armor.name,
        rating: armor.rating,
        resistPct: armor.resistPct,
        resists: { ...armor.resists },
        locationResists: { ...armor.locationResists },
      },
    });
  }

  function setCombatModifiers(input) {
    if (!isPlainObject(input)) return deepFreeze({ ok: false, reason: 'invalid_modifiers' });
    const badKey = checkForbiddenOwnKeys(input);
    if (badKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });

    const next = {
      ...modifiers,
      defenderStates: [...modifiers.defenderStates],
    };

    if (hasOwn(input, 'attackerPosture')) {
      const pKey = resolvePostureKey(input.attackerPosture);
      if (!pKey) return deepFreeze({ ok: false, reason: 'invalid_attackerPosture' });
      next.attackerPosture = pKey;
    }

    if (hasOwn(input, 'defenderPosture')) {
      const pKey = resolvePostureKey(input.defenderPosture);
      if (!pKey) return deepFreeze({ ok: false, reason: 'invalid_defenderPosture' });
      next.defenderPosture = pKey;
    }

    if (hasOwn(input, 'defenderStates')) {
      const normalized = normalizeStateList(input.defenderStates);
      if (!normalized.ok) return deepFreeze({ ok: false, reason: normalized.reason });
      next.defenderStates = normalized.value;
    }

    if (hasOwn(input, 'attackerIntimidated')) {
      next.attackerIntimidated = Boolean(input.attackerIntimidated);
    }

    const atkLvRes = readFiniteNumber(input, 'attackerLevel', next.attackerLevel);
    if (!atkLvRes.ok || !Number.isInteger(atkLvRes.value) || atkLvRes.value < 1) {
      return deepFreeze({ ok: false, reason: 'invalid_attackerLevel' });
    }
    next.attackerLevel = clamp(atkLvRes.value, 1, 90);

    const defLvRes = readFiniteNumber(input, 'defenderLevel', next.defenderLevel);
    if (!defLvRes.ok || !Number.isInteger(defLvRes.value) || defLvRes.value < 1) {
      return deepFreeze({ ok: false, reason: 'invalid_defenderLevel' });
    }
    next.defenderLevel = clamp(defLvRes.value, 1, 90);

    const hasteRes = readFiniteNumber(input, 'attackerHastePct', next.attackerHastePct);
    if (!hasteRes.ok || hasteRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_attackerHastePct' });
    next.attackerHastePct = clamp(hasteRes.value, 0, 80);

    const shredRes = readFiniteNumber(input, 'armorShredPct', next.armorShredPct);
    if (!shredRes.ok || shredRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_armorShredPct' });
    next.armorShredPct = clamp(shredRes.value, 0, 90);

    const multRes = readFiniteNumber(input, 'damageMultiplier', next.damageMultiplier);
    if (!multRes.ok || multRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_damageMultiplier' });
    next.damageMultiplier = clamp(multRes.value, 0, 10);

    modifiers = next;
    emit();
    return deepFreeze({
      ok: true,
      modifiers: {
        ...modifiers,
        defenderStates: [...modifiers.defenderStates],
      },
    });
  }

  function setTargetPool(input) {
    if (!isPlainObject(input)) return deepFreeze({ ok: false, reason: 'invalid_targetPool' });
    const badKey = checkForbiddenOwnKeys(input);
    if (badKey) return deepFreeze({ ok: false, reason: 'forbidden_key' });

    const next = { ...targetPool };
    if (hasOwn(input, 'name')) {
      const cleanName = sanitizeLabel(input.name, '', MAX_LABEL_LENGTH);
      if (!cleanName) return deepFreeze({ ok: false, reason: 'invalid_name' });
      next.name = cleanName;
    }

    const maxRes = readFiniteNumber(input, 'max', next.max);
    if (!maxRes.ok || maxRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_max' });
    next.max = maxRes.value;

    const curRes = readFiniteNumber(input, 'current', next.current);
    if (!curRes.ok || curRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_current' });
    next.current = curRes.value;

    const woundsRes = readFiniteNumber(input, 'wounds', next.wounds);
    if (!woundsRes.ok || woundsRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_wounds' });
    next.wounds = woundsRes.value;

    const fatigueRes = readFiniteNumber(input, 'battleFatiguePct', next.battleFatiguePct);
    if (!fatigueRes.ok || fatigueRes.value < 0) return deepFreeze({ ok: false, reason: 'invalid_battleFatiguePct' });
    next.battleFatiguePct = clamp(fatigueRes.value, 0, 100);

    targetPool = next;
    emit();
    return deepFreeze({ ok: true, targetPool: { ...targetPool } });
  }

  function computeHitBreakdown() {
    return deepFreeze(computePipeline(weapon, armor, modifiers, targetPool));
  }

  function recordScenario(label, optInput) {
    const cleanLabel = sanitizeLabel(label, '', MAX_LABEL_LENGTH);
    if (!cleanLabel) return deepFreeze({ ok: false, reason: 'invalid_scenario_label' });
    const opt = isPlainObject(optInput) ? optInput : {};
    if (checkForbiddenOwnKeys(opt)) return deepFreeze({ ok: false, reason: 'forbidden_key' });

    const id = hasOwn(opt, 'id')
      ? sanitizeScenarioId(opt.id)
      : sanitizeScenarioId(cleanLabel);
    if (!id) return deepFreeze({ ok: false, reason: 'invalid_scenario_id' });

    const isUpdate = scenarios.has(id);
    if (!isUpdate && scenarios.size >= maxScenarios) {
      return deepFreeze({ ok: false, reason: 'scenario_cap_reached' });
    }

    const breakdown = computePipeline(weapon, armor, modifiers, targetPool);
    const entry = deepFreeze({
      id,
      label: cleanLabel,
      savedAtMs: nowMs,
      weaponName: weapon.name,
      armorName: armor.name,
      damageType: weapon.damageType,
      armorPiercing: weapon.armorPiercing,
      armorRating: armor.rating,
      resistPct: breakdown.resist.effectiveResistPct,
      attackerPosture: modifiers.attackerPosture,
      defenderPosture: modifiers.defenderPosture,
      defenderStates: [...modifiers.defenderStates],
      rawAvg: breakdown.stages.raw.avg,
      finalAvg: breakdown.stages.weightedFinal.avg,
      totalMitigationPct: breakdown.summary.totalMitigationPct,
      dps: breakdown.summary.dps,
      hitsToKill: breakdown.summary.hitsToKill,
      ttkSeconds: breakdown.summary.ttkSeconds,
      breakdown,
    });

    scenarios.set(id, entry);
    emit();
    return deepFreeze({ ok: true, scenario: entry });
  }

  function removeScenario(id) {
    const key = sanitizeScenarioId(id);
    if (!key || !scenarios.has(key)) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    scenarios.delete(key);
    emit();
    return deepFreeze({ ok: true, id: key });
  }

  function compareScenarios(idA, idB) {
    const keyA = sanitizeScenarioId(idA);
    const keyB = sanitizeScenarioId(idB);
    if (!keyA || !keyB || !scenarios.has(keyA) || !scenarios.has(keyB)) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    const a = scenarios.get(keyA);
    const b = scenarios.get(keyB);
    const ttkDelta =
      a.ttkSeconds !== null && b.ttkSeconds !== null
        ? roundTo(b.ttkSeconds - a.ttkSeconds)
        : null;
    const hitsDelta =
      a.hitsToKill !== null && b.hitsToKill !== null
        ? b.hitsToKill - a.hitsToKill
        : null;
    const winnerByDps = a.dps === b.dps ? 'tie' : a.dps > b.dps ? a.id : b.id;

    return deepFreeze({
      ok: true,
      a,
      b,
      deltas: {
        rawAvg: roundTo(b.rawAvg - a.rawAvg),
        finalAvg: roundTo(b.finalAvg - a.finalAvg),
        totalMitigationPct: roundTo(b.totalMitigationPct - a.totalMitigationPct),
        dps: roundTo(b.dps - a.dps),
        hitsToKill: hitsDelta,
        ttkSeconds: ttkDelta,
      },
      winnerByDps,
    });
  }

  function tick(nextNowMs) {
    let candidate = nowMs;
    if (nextNowMs !== undefined) {
      if (typeof nextNowMs === 'number' && Number.isFinite(nextNowMs)) {
        candidate = nextNowMs;
      }
    } else if (clockFn) {
      const read = clockFn();
      if (typeof read === 'number' && Number.isFinite(read)) {
        candidate = read;
      }
    }
    const advanced = candidate > nowMs;
    if (advanced) {
      nowMs = candidate;
    }
    tickCount += 1;
    emit();
    return deepFreeze({ nowMs, tickCount, advanced });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a function listener');
    }
    if (!subscribers.has(listener) && subscribers.size >= MAX_SUBSCRIBERS) {
      throw new RangeError('subscriber cap reached');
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
    weapon = { ...DEFAULT_WEAPON };
    armor = {
      name: DEFAULT_ARMOR.name,
      rating: DEFAULT_ARMOR.rating,
      resistPct: DEFAULT_ARMOR.resistPct,
      resists: {},
      locationResists: {},
    };
    modifiers = {
      ...DEFAULT_MODIFIERS,
      defenderStates: [],
    };
    targetPool = { ...DEFAULT_TARGET_POOL };
    scenarios.clear();
    tickCount = 0;
    const snap = emit();
    return snap;
  }

  return Object.freeze({
    setAttackerWeapon,
    setDefenderArmor,
    setCombatModifiers,
    setTargetPool,
    computeHitBreakdown,
    recordScenario,
    removeScenario,
    compareScenarios,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

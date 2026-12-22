// Live Classic SWG Source Weaponsmith Experimentation Point & Weighted Resource Calculator.
// Reuses existing SWG parity modules:
//   - lib/parity/economy-messages.js (ECONOMY_MESSAGE_NAMES, SURVEY_THRESHOLD_MIN, AUCTION_RESULT_NAMES, parseCommoditiesResourceTypeListResponse)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, sanitizeMacroText, safePoolRatio)
//   - lib/parity/index.js (PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner, parseParityMessage)
//
// Pure browser ES module: zero node:* imports, zero Node binary-buffer global,
// zero DOM deps, zero random calls, zero wall-clock fallback (injectable clock
// starting at 0 with monotonic tick(nowMs)). Deeply frozen snapshots.

import {
  ECONOMY_MESSAGE_NAMES,
  SURVEY_THRESHOLD_MIN,
  AUCTION_RESULT_NAMES,
  parseCommoditiesResourceTypeListResponse,
} from './economy-messages.js';
import {
  SAFE_KEY_RE,
  sanitizeMacroText,
  safePoolRatio,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityWireOwner,
  parseParityMessage,
} from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RESOURCE_LIST_MSG = 'CommoditiesResourceTypeListResponse';
const WIRE_OWNER = getParityWireOwner(RESOURCE_LIST_MSG);

export const WEAPON_CALC_PARITY_WIRING = Object.freeze({
  economyMessageCount: ECONOMY_MESSAGE_NAMES.length,
  resourceListMessage: RESOURCE_LIST_MSG,
  resourceListIndexed: PARITY_WIRE_MESSAGE_NAMES.includes(RESOURCE_LIST_MSG),
  resourceListOwner: WIRE_OWNER,
  surveyThresholdMin: SURVEY_THRESHOLD_MIN,
  auctionOkResult: AUCTION_RESULT_NAMES[0] ?? 'ar_OK',
});

export const WEAPON_RESOURCE_ATTRS = Object.freeze([
  'CR',
  'CD',
  'DR',
  'FL',
  'HR',
  'MA',
  'OQ',
  'PE',
  'SR',
  'UT',
  'ER',
]);

export const WEAPON_RESOURCE_ATTR_LABELS = Object.freeze({
  CR: 'Cold Resistance',
  CD: 'Conductivity',
  DR: 'Decay Resistance',
  FL: 'Flavor',
  HR: 'Heat Resistance',
  MA: 'Malleability',
  OQ: 'Overall Quality',
  PE: 'Potential Energy',
  SR: 'Shock Resistance',
  UT: 'Unit Toughness',
  ER: 'Entangle Resistance',
});

export const WEAPON_EXP_ATTRS = Object.freeze([
  'damage',
  'speed',
  'elemental_damage',
  'action_cost',
  'range',
]);

export const WEAPON_EXP_ATTR_LABELS = Object.freeze({
  damage: 'Damage',
  speed: 'Attack Speed',
  elemental_damage: 'Elemental Damage',
  action_cost: 'Action Cost',
  range: 'Optimal Range',
});

export const WEAPON_CALC_LIMITS = Object.freeze({
  minResourceStat: 0,
  maxResourceStat: 1000,
  defaultResourceStat: 700,
  baseExpPoints: 10,
  minBonusPoints: 0,
  maxSkillBonus: 4,
  maxFoodBonus: 3,
  maxTapeBonus: 3,
  maxPointPool: 20,
  maxPointsPerAttr: 10,
  minSkillLevel: 0,
  maxSkillLevel: 125,
  defaultAssemblySkill: 100,
  defaultExperimentationSkill: 100,
  maxDrafts: 16,
  hardMaxDrafts: 64,
  maxSubscribers: 64,
  maxLabelLength: 64,
  minSpeed: 0.8,
  maxSpeed: 8.0,
  minActionCost: 5,
  maxDamage: 5000,
  maxElementalDamage: 1000,
  minRange: 1,
  maxRange: 80,
  defaultNowMs: 0,
});

export const WEAPON_OUTCOME_TIERS = Object.freeze([
  'amazing_success',
  'great_success',
  'good_success',
  'moderate_success',
  'marginal_success',
  'failure',
  'critical_failure',
]);

const OUTCOME_MULTIPLIERS = Object.freeze({
  amazing_success: 1.35,
  great_success: 1.15,
  good_success: 1.0,
  moderate_success: 0.75,
  marginal_success: 0.45,
  failure: 0.0,
  critical_failure: -0.35,
});

export const WEAPON_SCHEMATIC_CATALOG = Object.freeze({
  rifle: Object.freeze({
    id: 'rifle',
    label: 'T-21 Rifle',
    category: 'ranged',
    damageType: 'energy',
    baseMinDamage: 120,
    baseMaxDamage: 260,
    baseSpeed: 3.4,
    baseElementalDamage: 14,
    baseActionCost: 68,
    baseRange: 64,
    maxDamageGain: 150,
    maxSpeedGain: 1.1,
    maxElementalDamageGain: 48,
    maxActionReduction: 28,
    maxRangeGain: 12,
    weights: Object.freeze({
      CR: 0, CD: 0.14, DR: 0.06, FL: 0, HR: 0.08, MA: 0.10, OQ: 0.34, PE: 0.06, SR: 0.12, UT: 0.10, ER: 0,
    }),
  }),
  carbine: Object.freeze({
    id: 'carbine',
    label: 'DXR-6 Carbine',
    category: 'ranged',
    damageType: 'acid',
    baseMinDamage: 95,
    baseMaxDamage: 205,
    baseSpeed: 2.7,
    baseElementalDamage: 11,
    baseActionCost: 52,
    baseRange: 50,
    maxDamageGain: 125,
    maxSpeedGain: 0.9,
    maxElementalDamageGain: 39,
    maxActionReduction: 22,
    maxRangeGain: 10,
    weights: Object.freeze({
      CR: 0.04, CD: 0.12, DR: 0.06, FL: 0, HR: 0.06, MA: 0.12, OQ: 0.34, PE: 0.04, SR: 0.14, UT: 0.08, ER: 0,
    }),
  }),
  pistol: Object.freeze({
    id: 'pistol',
    label: 'Scatter Pistol',
    category: 'ranged',
    damageType: 'kinetic',
    baseMinDamage: 68,
    baseMaxDamage: 152,
    baseSpeed: 2.0,
    baseElementalDamage: 8,
    baseActionCost: 34,
    baseRange: 35,
    maxDamageGain: 100,
    maxSpeedGain: 0.75,
    maxElementalDamageGain: 30,
    maxActionReduction: 16,
    maxRangeGain: 8,
    weights: Object.freeze({
      CR: 0, CD: 0.10, DR: 0.08, FL: 0, HR: 0.08, MA: 0.14, OQ: 0.34, PE: 0, SR: 0.14, UT: 0.12, ER: 0,
    }),
  }),
  sword_1h: Object.freeze({
    id: 'sword_1h',
    label: 'Curved 1H Sword',
    category: 'melee',
    damageType: 'kinetic',
    baseMinDamage: 88,
    baseMaxDamage: 184,
    baseSpeed: 2.3,
    baseElementalDamage: 16,
    baseActionCost: 42,
    baseRange: 5,
    maxDamageGain: 120,
    maxSpeedGain: 0.85,
    maxElementalDamageGain: 54,
    maxActionReduction: 18,
    maxRangeGain: 2,
    weights: Object.freeze({
      CR: 0.06, CD: 0, DR: 0.10, FL: 0, HR: 0.08, MA: 0.12, OQ: 0.34, PE: 0, SR: 0.16, UT: 0.10, ER: 0.04,
    }),
  }),
  sword_2h: Object.freeze({
    id: 'sword_2h',
    label: 'Power Hammer 2H Sword',
    category: 'melee',
    damageType: 'blast',
    baseMinDamage: 145,
    baseMaxDamage: 305,
    baseSpeed: 3.6,
    baseElementalDamage: 22,
    baseActionCost: 78,
    baseRange: 6,
    maxDamageGain: 185,
    maxSpeedGain: 1.2,
    maxElementalDamageGain: 60,
    maxActionReduction: 32,
    maxRangeGain: 2,
    weights: Object.freeze({
      CR: 0.04, CD: 0.08, DR: 0.08, FL: 0, HR: 0.10, MA: 0.10, OQ: 0.34, PE: 0.06, SR: 0.12, UT: 0.08, ER: 0,
    }),
  }),
  polearm: Object.freeze({
    id: 'polearm',
    label: 'Vibro Lance Polearm',
    category: 'melee',
    damageType: 'electricity',
    baseMinDamage: 112,
    baseMaxDamage: 242,
    baseSpeed: 2.9,
    baseElementalDamage: 18,
    baseActionCost: 58,
    baseRange: 7,
    maxDamageGain: 148,
    maxSpeedGain: 1.0,
    maxElementalDamageGain: 51,
    maxActionReduction: 24,
    maxRangeGain: 3,
    weights: Object.freeze({
      CR: 0.04, CD: 0.14, DR: 0.06, FL: 0, HR: 0.06, MA: 0.10, OQ: 0.34, PE: 0.04, SR: 0.14, UT: 0.06, ER: 0.02,
    }),
  }),
  knuckler: Object.freeze({
    id: 'knuckler',
    label: 'Vibro Unarmed Knuckler',
    category: 'unarmed',
    damageType: 'kinetic',
    baseMinDamage: 54,
    baseMaxDamage: 122,
    baseSpeed: 1.6,
    baseElementalDamage: 10,
    baseActionCost: 26,
    baseRange: 4,
    maxDamageGain: 88,
    maxSpeedGain: 0.55,
    maxElementalDamageGain: 42,
    maxActionReduction: 12,
    maxRangeGain: 1,
    weights: Object.freeze({
      CR: 0, CD: 0.10, DR: 0.10, FL: 0, HR: 0.06, MA: 0.14, OQ: 0.32, PE: 0, SR: 0.14, UT: 0.10, ER: 0.04,
    }),
  }),
  heavy_weapon: Object.freeze({
    id: 'heavy_weapon',
    label: 'Heavy Particle Cannon',
    category: 'heavy',
    damageType: 'blast',
    baseMinDamage: 190,
    baseMaxDamage: 385,
    baseSpeed: 4.4,
    baseElementalDamage: 25,
    baseActionCost: 98,
    baseRange: 60,
    maxDamageGain: 230,
    maxSpeedGain: 1.4,
    maxElementalDamageGain: 66,
    maxActionReduction: 40,
    maxRangeGain: 12,
    weights: Object.freeze({
      CR: 0.04, CD: 0.16, DR: 0.06, FL: 0, HR: 0.10, MA: 0.08, OQ: 0.32, PE: 0.10, SR: 0.08, UT: 0.06, ER: 0,
    }),
  }),
});

export const WEAPON_SCHEMATIC_IDS = Object.freeze(Object.keys(WEAPON_SCHEMATIC_CATALOG));

export const WEAPON_EXP_PRESETS = Object.freeze({
  max_dps: Object.freeze({
    id: 'max_dps',
    label: 'Max DPS',
    allocation: Object.freeze({ damage: 6, speed: 4, elemental_damage: 0, action_cost: 0, range: 0 }),
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    allocation: Object.freeze({ damage: 4, speed: 2, elemental_damage: 1, action_cost: 2, range: 1 }),
  }),
  action_efficient: Object.freeze({
    id: 'action_efficient',
    label: 'Action Efficient',
    allocation: Object.freeze({ damage: 3, speed: 2, elemental_damage: 0, action_cost: 5, range: 0 }),
  }),
  elemental_focus: Object.freeze({
    id: 'elemental_focus',
    label: 'Elemental Focus',
    allocation: Object.freeze({ damage: 3, speed: 2, elemental_damage: 5, action_cost: 0, range: 0 }),
  }),
  range_speed: Object.freeze({
    id: 'range_speed',
    label: 'Range & Speed',
    allocation: Object.freeze({ damage: 2, speed: 4, elemental_damage: 0, action_cost: 1, range: 3 }),
  }),
});

export const WEAPON_EXP_PRESET_IDS = Object.freeze(Object.keys(WEAPON_EXP_PRESETS));

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return value;
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isOwnSafe(obj, key) {
  return Boolean(obj) && typeof obj === 'object' && !FORBIDDEN_KEYS.has(key) && Object.prototype.hasOwnProperty.call(obj, key);
}

function fail(code, message) {
  return Object.freeze({ ok: false, error: code, message });
}

function defaultResourceMap(fill = WEAPON_CALC_LIMITS.defaultResourceStat) {
  const out = Object.create(null);
  for (let i = 0; i < WEAPON_RESOURCE_ATTRS.length; i += 1) {
    out[WEAPON_RESOURCE_ATTRS[i]] = fill;
  }
  return out;
}

function emptyAllocation() {
  const out = Object.create(null);
  for (let i = 0; i < WEAPON_EXP_ATTRS.length; i += 1) {
    out[WEAPON_EXP_ATTRS[i]] = 0;
  }
  return out;
}

function clonePlain(source, keys) {
  const out = {};
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    out[k] = source[k];
  }
  return out;
}

function sumValues(obj, keys) {
  let total = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const v = obj[keys[i]];
    if (Number.isFinite(v)) total += v;
  }
  return total;
}

/**
 * Computes weighted assembly quality percentage (0..100) and maximum
 * experimentation cap for a schematic given 11-attribute resource stats.
 */
export function computeWeightedAssemblyQuality(schematicId, resourceStats) {
  const schematic = isOwnSafe(WEAPON_SCHEMATIC_CATALOG, schematicId)
    ? WEAPON_SCHEMATIC_CATALOG[schematicId]
    : WEAPON_SCHEMATIC_CATALOG.rifle;

  let weightedSum = 0;
  let weightSum = 0;
  const contributions = {};

  for (let i = 0; i < WEAPON_RESOURCE_ATTRS.length; i += 1) {
    const attr = WEAPON_RESOURCE_ATTRS[i];
    const weight = schematic.weights[attr] ?? 0;
    const rawStat = resourceStats && isOwnSafe(resourceStats, attr) ? Number(resourceStats[attr]) : 0;
    const stat = clamp(rawStat, WEAPON_CALC_LIMITS.minResourceStat, WEAPON_CALC_LIMITS.maxResourceStat);
    const contrib = weight > 0 ? (stat / WEAPON_CALC_LIMITS.maxResourceStat) * weight : 0;
    weightedSum += contrib;
    weightSum += weight;
    contributions[attr] = Object.freeze({
      weight: round(weight, 4),
      value: round(stat, 1),
      weightedPct: round(contrib * 100, 2),
    });
  }

  const normalizedRatio = weightSum > 0 ? clamp(weightedSum / weightSum, 0, 1) : 0;
  const qualityPct = round(normalizedRatio * 100, 2);
  const maxExpCap = round(clamp(qualityPct, 10, 100), 2);
  const maxExpPointsPerBar = Math.max(1, Math.min(WEAPON_CALC_LIMITS.maxPointsPerAttr, Math.round(maxExpCap / 10)));

  return deepFreeze({
    schematicId: schematic.id,
    weightSum: round(weightSum, 4),
    qualityRatio: round(normalizedRatio, 4),
    qualityPct,
    maxExpCap,
    maxExpPointsPerBar,
    contributions,
  });
}

/**
 * Computes deterministic experimentation outcome probability bands (summing to 100%)
 * and selects the exact outcome tier for a deterministic roll value in [0, 99.99].
 */
export function projectDeterministicRoll({
  qualityPct = 70,
  experimentationSkill = WEAPON_CALC_LIMITS.defaultExperimentationSkill,
  assemblySkill = WEAPON_CALC_LIMITS.defaultAssemblySkill,
  pointsAllocated = 1,
  rollIndex = 50,
} = {}) {
  const q = clamp(Number(qualityPct), 0, 100);
  const expSk = clamp(Number(experimentationSkill), WEAPON_CALC_LIMITS.minSkillLevel, WEAPON_CALC_LIMITS.maxSkillLevel);
  const asmSk = clamp(Number(assemblySkill), WEAPON_CALC_LIMITS.minSkillLevel, WEAPON_CALC_LIMITS.maxSkillLevel);
  const pts = clamp(Number(pointsAllocated), 0, WEAPON_CALC_LIMITS.maxPointPool);
  const roll = clamp(Number(rollIndex), 0, 99.99);

  // Higher skill and resource quality push mass toward upper tiers; risking many points at once increases variance.
  const skillFactor = (expSk * 0.72 + asmSk * 0.28) / WEAPON_CALC_LIMITS.maxSkillLevel;
  const score = clamp(skillFactor * 68 + (q / 100) * 32 - Math.max(0, pts - 2) * 1.4, 0, 100);

  let amazing = round(clamp((score - 60) * 0.65, 2, 26), 2);
  let great = round(clamp((score - 35) * 0.55 + 8, 5, 34), 2);
  let good = round(clamp(22 + (score - 50) * 0.12, 12, 30), 2);
  let moderate = round(clamp(22 - (score - 50) * 0.18, 6, 28), 2);
  let marginal = round(clamp(16 - (score - 50) * 0.16, 4, 24), 2);
  let critFail = round(clamp(10 - score * 0.08 + Math.max(0, pts - 4) * 0.8, 0.5, 14), 2);

  const partial = amazing + great + good + moderate + marginal + critFail;
  let failure = round(Math.max(1, 100 - partial), 2);
  const total = amazing + great + good + moderate + marginal + failure + critFail;
  if (total !== 100) {
    good = round(Math.max(1, good + (100 - total)), 2);
  }

  const chances = {
    amazing_success: amazing,
    great_success: great,
    good_success: good,
    moderate_success: moderate,
    marginal_success: marginal,
    failure,
    critical_failure: critFail,
  };

  let cursor = 0;
  let selectedTier = 'critical_failure';
  for (let i = 0; i < WEAPON_OUTCOME_TIERS.length; i += 1) {
    const tier = WEAPON_OUTCOME_TIERS[i];
    cursor += chances[tier];
    if (roll < cursor) {
      selectedTier = tier;
      break;
    }
  }

  let expectedMultiplier = 0;
  for (let i = 0; i < WEAPON_OUTCOME_TIERS.length; i += 1) {
    const tier = WEAPON_OUTCOME_TIERS[i];
    expectedMultiplier += (chances[tier] / 100) * OUTCOME_MULTIPLIERS[tier];
  }

  const successPct = round(amazing + great + good + moderate + marginal, 2);
  const failurePct = round(failure + critFail, 2);

  return deepFreeze({
    rollIndex: round(roll, 2),
    qualityScore: round(score, 2),
    selectedTier,
    selectedMultiplier: OUTCOME_MULTIPLIERS[selectedTier],
    expectedMultiplier: round(expectedMultiplier, 4),
    successPct,
    failurePct,
    chances,
  });
}

/**
 * Inspects a CommoditiesResourceTypeListResponse wire packet via existing parity modules.
 * Returns a frozen result without throwing on malformed input.
 */
export function inspectResourceCatalogWire(packet) {
  if (!(packet instanceof Uint8Array)) {
    return fail('invalid_packet', 'packet must be a Uint8Array');
  }
  try {
    const parsed = parseCommoditiesResourceTypeListResponse(packet);
    return deepFreeze({
      ok: true,
      owner: WEAPON_CALC_PARITY_WIRING.resourceListOwner,
      version: parsed.version,
      classCount: parsed.resourceTypes.length,
    });
  } catch {
    try {
      const generic = parseParityMessage(packet);
      return deepFreeze({
        ok: true,
        owner: WEAPON_CALC_PARITY_WIRING.resourceListOwner,
        type: generic.type,
        classCount: Array.isArray(generic.resourceTypes) ? generic.resourceTypes.length : 0,
      });
    } catch {
      return fail('protocol_error', 'failed to decode resource catalog packet');
    }
  }
}

export function createWeaponExperimentationCalcRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxDrafts = (() => {
    const raw = Number(options.maxDrafts);
    if (!Number.isFinite(raw)) return WEAPON_CALC_LIMITS.maxDrafts;
    return Math.max(1, Math.min(WEAPON_CALC_LIMITS.hardMaxDrafts, Math.trunc(raw)));
  })();

  let currentNowMs = (() => {
    const initial = Number(options.initialNowMs);
    if (Number.isFinite(initial) && initial >= 0) return initial;
    if (clockFn) {
      const v = Number(clockFn());
      if (Number.isFinite(v) && v >= 0) return v;
    }
    return WEAPON_CALC_LIMITS.defaultNowMs;
  })();

  let schematicId = isOwnSafe(WEAPON_SCHEMATIC_CATALOG, options.initialSchematic)
    ? options.initialSchematic
    : 'rifle';
  let resourceStats = defaultResourceMap(WEAPON_CALC_LIMITS.defaultResourceStat);
  let bonuses = {
    skillBonus: 0,
    foodBonus: 0,
    tapeBonus: 0,
    assemblySkill: WEAPON_CALC_LIMITS.defaultAssemblySkill,
    experimentationSkill: WEAPON_CALC_LIMITS.defaultExperimentationSkill,
  };
  let allocation = emptyAllocation();
  let lastSimulation = null;
  let drafts = new Map();
  let draftOrder = 0;
  let revision = 0;
  const subscribers = new Set();

  if (options.initialResources && typeof options.initialResources === 'object') {
    for (let i = 0; i < WEAPON_RESOURCE_ATTRS.length; i += 1) {
      const attr = WEAPON_RESOURCE_ATTRS[i];
      if (isOwnSafe(options.initialResources, attr)) {
        const val = Number(options.initialResources[attr]);
        if (Number.isFinite(val)) {
          resourceStats[attr] = clamp(val, WEAPON_CALC_LIMITS.minResourceStat, WEAPON_CALC_LIMITS.maxResourceStat);
        }
      }
    }
  }

  function advanceClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      const next = Number(explicitNowMs);
      if (Number.isFinite(next) && next > currentNowMs) {
        currentNowMs = next;
      }
      return currentNowMs;
    }
    if (clockFn) {
      const next = Number(clockFn());
      if (Number.isFinite(next) && next > currentNowMs) {
        currentNowMs = next;
      }
    }
    return currentNowMs;
  }

  function getPointPool() {
    const rawPool =
      WEAPON_CALC_LIMITS.baseExpPoints +
      bonuses.skillBonus +
      bonuses.foodBonus +
      bonuses.tapeBonus;
    const total = Math.min(WEAPON_CALC_LIMITS.maxPointPool, Math.max(0, Math.trunc(rawPool)));
    const spent = sumValues(allocation, WEAPON_EXP_ATTRS);
    return {
      base: WEAPON_CALC_LIMITS.baseExpPoints,
      skillBonus: bonuses.skillBonus,
      foodBonus: bonuses.foodBonus,
      tapeBonus: bonuses.tapeBonus,
      total,
      spent,
      remaining: Math.max(0, total - spent),
    };
  }

  function computeDerivedOutput(weighted, pool, outcomeMultiplier = 1.0) {
    const sch = WEAPON_SCHEMATIC_CATALOG[schematicId];
    const qualityRatio = weighted.qualityRatio;
    const capRatio = weighted.maxExpCap / 100;
    const barCap = weighted.maxExpPointsPerBar;

    const effRatio = (attr) => {
      const pts = clamp(allocation[attr] ?? 0, 0, barCap);
      const frac = clamp((pts / WEAPON_CALC_LIMITS.maxPointsPerAttr) * capRatio, 0, capRatio);
      return clamp(frac * outcomeMultiplier, -0.35, 1.35);
    };

    const baseScale = 0.72 + qualityRatio * 0.28;
    const dmgGain = sch.maxDamageGain * effRatio('damage');
    const minDamage = Math.max(1, Math.min(WEAPON_CALC_LIMITS.maxDamage, Math.round(sch.baseMinDamage * baseScale + dmgGain * 0.55)));
    const maxDamage = Math.max(minDamage, Math.min(WEAPON_CALC_LIMITS.maxDamage, Math.round(sch.baseMaxDamage * baseScale + dmgGain)));
    const avgDamage = round((minDamage + maxDamage) / 2, 2);

    const speed = round(
      clamp(sch.baseSpeed - sch.maxSpeedGain * effRatio('speed'), WEAPON_CALC_LIMITS.minSpeed, WEAPON_CALC_LIMITS.maxSpeed),
      2,
    );
    const elementalDamage = Math.round(
      clamp(
        sch.baseElementalDamage * (0.8 + qualityRatio * 0.2) + sch.maxElementalDamageGain * effRatio('elemental_damage'),
        0,
        WEAPON_CALC_LIMITS.maxElementalDamage,
      ),
    );
    const actionCost = Math.max(
      WEAPON_CALC_LIMITS.minActionCost,
      Math.round(sch.baseActionCost * (1.08 - qualityRatio * 0.08) - sch.maxActionReduction * effRatio('action_cost')),
    );
    const range = round(
      clamp(sch.baseRange + sch.maxRangeGain * effRatio('range'), WEAPON_CALC_LIMITS.minRange, WEAPON_CALC_LIMITS.maxRange),
      1,
    );

    const dps = round(avgDamage / speed, 2);
    const dpsPerAction = round(dps / Math.max(1, actionCost), 4);
    const damagePerAction = round(avgDamage / Math.max(1, actionCost), 3);
    const poolRatio = safePoolRatio(pool.spent, pool.total);

    return {
      minDamage,
      maxDamage,
      avgDamage,
      speed,
      dps,
      elementalDamage,
      actionCost,
      range,
      dpsPerAction,
      damagePerAction,
      poolUtilizationPct: poolRatio.percent,
      damageType: sch.damageType,
      category: sch.category,
    };
  }

  function buildSnapshot() {
    const sch = WEAPON_SCHEMATIC_CATALOG[schematicId];
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    const pool = getPointPool();
    const activeMultiplier = lastSimulation ? lastSimulation.selectedMultiplier : 1.0;
    const output = computeDerivedOutput(weighted, pool, activeMultiplier);
    const baselineOutput = computeDerivedOutput(weighted, pool, 1.0);
    const draftList = [];
    for (const draft of drafts.values()) {
      draftList.push(draft);
    }
    draftList.sort((a, b) => a.order - b.order);

    return deepFreeze({
      revision,
      nowMs: currentNowMs,
      schematic: {
        id: sch.id,
        label: sch.label,
        category: sch.category,
        damageType: sch.damageType,
        weights: clonePlain(sch.weights, WEAPON_RESOURCE_ATTRS),
      },
      resources: clonePlain(resourceStats, WEAPON_RESOURCE_ATTRS),
      weighted,
      bonuses: { ...bonuses },
      pool,
      allocation: clonePlain(allocation, WEAPON_EXP_ATTRS),
      output,
      baselineOutput,
      lastSimulation,
      drafts: draftList,
      draftCap: maxDrafts,
      parity: WEAPON_CALC_PARITY_WIRING,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      fn(snap);
    }
  }

  function commit() {
    revision += 1;
    advanceClock();
    notify();
  }

  function selectSchematic(id) {
    if (!isSafeKey(id) || !isOwnSafe(WEAPON_SCHEMATIC_CATALOG, id)) {
      return fail('invalid_schematic', 'unknown weapon schematic id');
    }
    schematicId = id;
    lastSimulation = null;
    commit();
    return deepFreeze({ ok: true, schematicId });
  }

  function setResourceStats(patch) {
    if (!patch || typeof patch !== 'object') {
      return fail('invalid_input', 'resource stats must be an object');
    }
    const keys = Object.keys(patch);
    const staged = {};
    let updated = 0;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (FORBIDDEN_KEYS.has(key)) {
        return fail('forbidden_key', `disallowed key: ${key}`);
      }
      if (!WEAPON_RESOURCE_ATTRS.includes(key)) {
        return fail('invalid_attribute', `unknown resource attribute: ${key}`);
      }
      const value = Number(patch[key]);
      if (!Number.isFinite(value)) {
        return fail('non_finite', `attribute ${key} must be finite`);
      }
      staged[key] = round(
        clamp(value, WEAPON_CALC_LIMITS.minResourceStat, WEAPON_CALC_LIMITS.maxResourceStat),
        1,
      );
      updated += 1;
    }
    if (updated === 0) {
      return fail('empty_update', 'no valid resource attributes provided');
    }
    // RT-21-11: commit staged stats atomically only after every entry passes validation.
    for (const [key, val] of Object.entries(staged)) {
      resourceStats[key] = val;
    }
    // Clamp existing allocations down if lower quality lowered per-bar cap.
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    for (let i = 0; i < WEAPON_EXP_ATTRS.length; i += 1) {
      const attr = WEAPON_EXP_ATTRS[i];
      if (allocation[attr] > weighted.maxExpPointsPerBar) {
        allocation[attr] = weighted.maxExpPointsPerBar;
      }
    }
    lastSimulation = null;
    commit();
    return deepFreeze({ ok: true, updated, qualityPct: weighted.qualityPct });
  }

  function setSkillBonus(patch) {
    if (!patch || typeof patch !== 'object') {
      return fail('invalid_input', 'skill bonus patch must be an object');
    }
    const keys = Object.keys(patch);
    const staged = {};
    let updated = 0;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (FORBIDDEN_KEYS.has(key)) {
        return fail('forbidden_key', `disallowed key: ${key}`);
      }
      const raw = Number(patch[key]);
      if (!Number.isFinite(raw)) {
        return fail('non_finite', `${key} must be finite`);
      }
      if (key === 'skillBonus') {
        staged.skillBonus = Math.trunc(clamp(raw, WEAPON_CALC_LIMITS.minBonusPoints, WEAPON_CALC_LIMITS.maxSkillBonus));
      } else if (key === 'foodBonus') {
        staged.foodBonus = Math.trunc(clamp(raw, WEAPON_CALC_LIMITS.minBonusPoints, WEAPON_CALC_LIMITS.maxFoodBonus));
      } else if (key === 'tapeBonus') {
        staged.tapeBonus = Math.trunc(clamp(raw, WEAPON_CALC_LIMITS.minBonusPoints, WEAPON_CALC_LIMITS.maxTapeBonus));
      } else if (key === 'assemblySkill') {
        staged.assemblySkill = Math.trunc(clamp(raw, WEAPON_CALC_LIMITS.minSkillLevel, WEAPON_CALC_LIMITS.maxSkillLevel));
      } else if (key === 'experimentationSkill') {
        staged.experimentationSkill = Math.trunc(clamp(raw, WEAPON_CALC_LIMITS.minSkillLevel, WEAPON_CALC_LIMITS.maxSkillLevel));
      } else {
        return fail('invalid_field', `unknown bonus field: ${key}`);
      }
      updated += 1;
    }
    if (updated === 0) {
      return fail('empty_update', 'no valid bonus fields provided');
    }
    Object.assign(bonuses, staged);
    // Trim allocations if total pool decreased.
    let pool = getPointPool();
    if (pool.spent > pool.total) {
      let excess = pool.spent - pool.total;
      for (let i = WEAPON_EXP_ATTRS.length - 1; i >= 0 && excess > 0; i -= 1) {
        const attr = WEAPON_EXP_ATTRS[i];
        const take = Math.min(allocation[attr], excess);
        allocation[attr] -= take;
        excess -= take;
      }
      pool = getPointPool();
    }
    lastSimulation = null;
    commit();
    return deepFreeze({ ok: true, pool });
  }

  function allocatePoint(attr, delta = 1) {
    if (!isSafeKey(attr) || !WEAPON_EXP_ATTRS.includes(attr)) {
      return fail('invalid_attribute', 'unknown experimentation attribute');
    }
    const step = Number(delta);
    if (!Number.isFinite(step) || !Number.isInteger(step) || step === 0) {
      return fail('invalid_delta', 'delta must be a non-zero finite integer');
    }
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    const pool = getPointPool();
    const current = allocation[attr];

    if (step > 0) {
      if (pool.remaining <= 0) {
        return fail('pool_exhausted', 'no experimentation points remaining');
      }
      if (current >= weighted.maxExpPointsPerBar) {
        return fail('bar_capped', `${attr} reached max cap (${weighted.maxExpPointsPerBar})`);
      }
      const allowed = Math.min(step, pool.remaining, weighted.maxExpPointsPerBar - current);
      allocation[attr] = current + allowed;
      lastSimulation = null;
      commit();
      return deepFreeze({ ok: true, attr, points: allocation[attr], applied: allowed });
    }

    if (current <= 0) {
      return fail('bar_empty', `${attr} already at 0 points`);
    }
    const removed = Math.min(Math.abs(step), current);
    allocation[attr] = current - removed;
    lastSimulation = null;
    commit();
    return deepFreeze({ ok: true, attr, points: allocation[attr], applied: -removed });
  }

  function resetPoints() {
    allocation = emptyAllocation();
    lastSimulation = null;
    commit();
    return deepFreeze({ ok: true, remaining: getPointPool().remaining });
  }

  function applyPresetAllocation(presetId) {
    if (!isSafeKey(presetId) || !isOwnSafe(WEAPON_EXP_PRESETS, presetId)) {
      return fail('invalid_preset', 'unknown experimentation preset');
    }
    const preset = WEAPON_EXP_PRESETS[presetId];
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    const pool = getPointPool();
    const next = emptyAllocation();
    let remaining = pool.total;

    for (let i = 0; i < WEAPON_EXP_ATTRS.length; i += 1) {
      const attr = WEAPON_EXP_ATTRS[i];
      const desired = preset.allocation[attr] ?? 0;
      const grant = Math.min(desired, weighted.maxExpPointsPerBar, remaining);
      next[attr] = grant;
      remaining -= grant;
    }

    allocation = next;
    lastSimulation = null;
    commit();
    return deepFreeze({
      ok: true,
      presetId,
      allocation: clonePlain(allocation, WEAPON_EXP_ATTRS),
      remaining,
    });
  }

  function simulateRollOutcome(optsRoll = {}) {
    const cfg = optsRoll && typeof optsRoll === 'object' ? optsRoll : {};
    const rollIndex = cfg.rollIndex === undefined ? 50 : Number(cfg.rollIndex);
    if (!Number.isFinite(rollIndex)) {
      return fail('non_finite', 'rollIndex must be finite');
    }
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    const pool = getPointPool();
    const pointsAllocated = cfg.pointsAllocated === undefined ? Math.max(1, pool.spent) : Number(cfg.pointsAllocated);
    if (!Number.isFinite(pointsAllocated)) {
      return fail('non_finite', 'pointsAllocated must be finite');
    }

    const sim = projectDeterministicRoll({
      qualityPct: weighted.qualityPct,
      experimentationSkill: bonuses.experimentationSkill,
      assemblySkill: bonuses.assemblySkill,
      pointsAllocated,
      rollIndex,
    });
    lastSimulation = sim;
    commit();
    return deepFreeze({ ok: true, simulation: sim });
  }

  function saveDraft(id, label = '') {
    if (!isSafeKey(id)) {
      return fail('invalid_id', 'draft id must match safe key pattern');
    }
    if (!drafts.has(id) && drafts.size >= maxDrafts) {
      return fail('draft_cap_reached', `draft limit reached (${maxDrafts})`);
    }
    const cleanLabel = sanitizeMacroText(
      typeof label === 'string' && label.length > 0 ? label : `${WEAPON_SCHEMATIC_CATALOG[schematicId].label} ${id}`,
      WEAPON_CALC_LIMITS.maxLabelLength,
    );
    const weighted = computeWeightedAssemblyQuality(schematicId, resourceStats);
    const pool = getPointPool();
    const output = computeDerivedOutput(weighted, pool, lastSimulation ? lastSimulation.selectedMultiplier : 1.0);
    const existing = drafts.get(id);
    const order = existing ? existing.order : (draftOrder += 1);

    const record = deepFreeze({
      id,
      label: cleanLabel || id,
      order,
      savedAtMs: currentNowMs,
      schematicId,
      qualityPct: weighted.qualityPct,
      maxExpCap: weighted.maxExpCap,
      resources: clonePlain(resourceStats, WEAPON_RESOURCE_ATTRS),
      bonuses: { ...bonuses },
      allocation: clonePlain(allocation, WEAPON_EXP_ATTRS),
      output,
    });
    drafts.set(id, record);
    commit();
    return deepFreeze({ ok: true, draft: record });
  }

  function deleteDraft(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_id', 'draft id must match safe key pattern');
    }
    if (!drafts.has(id)) {
      return fail('not_found', `draft not found: ${id}`);
    }
    drafts.delete(id);
    commit();
    return deepFreeze({ ok: true, deletedId: id });
  }

  function tick(nowMs) {
    if (nowMs === undefined) {
      return advanceClock();
    }
    const parsed = Number(nowMs);
    if (!Number.isFinite(parsed)) return currentNowMs;
    if (parsed > currentNowMs) {
      currentNowMs = parsed;
      notify();
    }
    return currentNowMs;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (subscribers.size >= WEAPON_CALC_LIMITS.maxSubscribers && !subscribers.has(listener)) {
      throw new RangeError('subscriber limit reached');
    }
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  }

  function reset() {
    schematicId = 'rifle';
    resourceStats = defaultResourceMap(WEAPON_CALC_LIMITS.defaultResourceStat);
    bonuses = {
      skillBonus: 0,
      foodBonus: 0,
      tapeBonus: 0,
      assemblySkill: WEAPON_CALC_LIMITS.defaultAssemblySkill,
      experimentationSkill: WEAPON_CALC_LIMITS.defaultExperimentationSkill,
    };
    allocation = emptyAllocation();
    lastSimulation = null;
    drafts = new Map();
    draftOrder = 0;
    commit();
    return deepFreeze({ ok: true });
  }

  return Object.freeze({
    selectSchematic,
    setResourceStats,
    setSkillBonus,
    allocatePoint,
    resetPoints,
    applyPresetAllocation,
    simulateRollOutcome,
    saveDraft,
    deleteDraft,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
    tick,
  });
}

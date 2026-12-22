// Classic SWG Source Armor Segment Decay, Resist Curve & Repair Kit Planner runtime.
// Pure browser/Node-safe ESM: zero Node built-ins, zero DOM globals, zero random or wall-clock calls.
// Wired to existing parity modules:
//   - lib/parity/object-baselines.js   (OBJECT_TAGS.TANO, WIRE_TAG_TO_NAME)
//   - lib/parity/combat-state-rules.js (ATTRIBUTES, computeHamPoolState)
//   - lib/parity/ui-mediators.js       (SAFE_KEY_RE, SAFE_SLOT_RE, safePoolRatio)
//   - lib/parity/index.js              (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from './object-baselines.js';
import { ATTRIBUTES, computeHamPoolState } from './combat-state-rules.js';
import { SAFE_KEY_RE, SAFE_SLOT_RE, safePoolRatio } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const ARMOR_SLOTS = Object.freeze([
  Object.freeze({ id: 'helmet', label: 'Helmet', hamPool: 'mind', attributeIndex: ATTRIBUTES.Mind, hitWeight: 0.14 }),
  Object.freeze({ id: 'chest', label: 'Chest', hamPool: 'health', attributeIndex: ATTRIBUTES.Health, hitWeight: 0.24 }),
  Object.freeze({ id: 'biceps_l', label: 'Left Bicep', hamPool: 'health', attributeIndex: ATTRIBUTES.Health, hitWeight: 0.08 }),
  Object.freeze({ id: 'biceps_r', label: 'Right Bicep', hamPool: 'health', attributeIndex: ATTRIBUTES.Health, hitWeight: 0.08 }),
  Object.freeze({ id: 'bracer_l', label: 'Left Bracer', hamPool: 'action', attributeIndex: ATTRIBUTES.Action, hitWeight: 0.07 }),
  Object.freeze({ id: 'bracer_r', label: 'Right Bracer', hamPool: 'action', attributeIndex: ATTRIBUTES.Action, hitWeight: 0.07 }),
  Object.freeze({ id: 'gloves', label: 'Gloves', hamPool: 'action', attributeIndex: ATTRIBUTES.Action, hitWeight: 0.08 }),
  Object.freeze({ id: 'leggings', label: 'Leggings', hamPool: 'health', attributeIndex: ATTRIBUTES.Health, hitWeight: 0.16 }),
  Object.freeze({ id: 'boots', label: 'Boots', hamPool: 'action', attributeIndex: ATTRIBUTES.Action, hitWeight: 0.08 }),
]);

export const ARMOR_SLOT_IDS = Object.freeze(ARMOR_SLOTS.map((slot) => slot.id));
const SLOT_MAP = new Map(ARMOR_SLOTS.map((slot) => [slot.id, slot]));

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

export const REPAIR_KIT_TIERS = Object.freeze([
  Object.freeze({
    tier: 1,
    id: 'kit_basic',
    label: 'Field Repair Kit',
    baseRestoreFraction: 0.25,
    maxConditionPenalty: 0.10,
    costCredits: 500,
    minSkill: 0,
  }),
  Object.freeze({
    tier: 2,
    id: 'kit_standard',
    label: 'Standard Armor Kit',
    baseRestoreFraction: 0.45,
    maxConditionPenalty: 0.07,
    costCredits: 1500,
    minSkill: 25,
  }),
  Object.freeze({
    tier: 3,
    id: 'kit_advanced',
    label: 'Advanced Armor Kit',
    baseRestoreFraction: 0.65,
    maxConditionPenalty: 0.045,
    costCredits: 4000,
    minSkill: 50,
  }),
  Object.freeze({
    tier: 4,
    id: 'kit_master',
    label: 'Master Armorsmith Kit',
    baseRestoreFraction: 0.85,
    maxConditionPenalty: 0.025,
    costCredits: 9500,
    minSkill: 75,
  }),
]);

const KIT_BY_ID = new Map(REPAIR_KIT_TIERS.map((kit) => [kit.id, kit]));
const KIT_BY_TIER = new Map(REPAIR_KIT_TIERS.map((kit) => [kit.tier, kit]));

export const ARMOR_LIMITS = Object.freeze({
  slotCount: ARMOR_SLOTS.length,
  damageTypeCount: DAMAGE_TYPES.length,
  maxConditionCap: 200_000,
  minBaseMaxCondition: 1_000,
  defaultMaxCondition: 45_000,
  minResistPercent: 0,
  maxResistPercent: 90,
  decayThresholdRatio: 0.50,
  criticalRatio: 0.25,
  replaceAlertRatio: 0.35,
  wearFloorRatio: 0.20,
  minRepairSkill: 0,
  maxRepairSkill: 100,
  maxSingleDamage: 100_000,
  maxSimulateHits: 500,
  defaultMaxHistory: 128,
  hardMaxHistory: 512,
  defaultMaxSubscribers: 64,
  hardMaxSubscribers: 256,
  maxTextChars: 64,
  defaultMitigationWearFactor: 0.35,
  defaultBaseWearFactor: 0.12,
  tanoWireTag: OBJECT_TAGS.TANO,
});

function makePresetResists(values) {
  const out = {};
  for (const type of DAMAGE_TYPES) {
    out[type] = Object.prototype.hasOwnProperty.call(values, type) ? values[type] : 0;
  }
  return Object.freeze(out);
}

export const ARMOR_PRESETS = Object.freeze({
  composite: Object.freeze({
    id: 'composite',
    label: 'Composite Segment',
    template: 'object/tangible/wearables/armor/composite/armor_composite.iff',
    maxCondition: 45_000,
    resists: makePresetResists({
      kinetic: 60,
      energy: 60,
      blast: 55,
      heat: 50,
      cold: 45,
      electricity: 50,
      acid: 40,
      stun: 35,
      lightsaber: 0,
    }),
  }),
  ubese: Object.freeze({
    id: 'ubese',
    label: 'Ubese Segment',
    template: 'object/tangible/wearables/armor/ubese/armor_ubese.iff',
    maxCondition: 32_000,
    resists: makePresetResists({
      kinetic: 45,
      energy: 50,
      blast: 35,
      heat: 40,
      cold: 55,
      electricity: 40,
      acid: 30,
      stun: 30,
      lightsaber: 0,
    }),
  }),
  chitin: Object.freeze({
    id: 'chitin',
    label: 'Chitin Segment',
    template: 'object/tangible/wearables/armor/chitin/armor_chitin.iff',
    maxCondition: 28_000,
    resists: makePresetResists({
      kinetic: 40,
      energy: 35,
      blast: 25,
      heat: 30,
      cold: 30,
      electricity: 25,
      acid: 45,
      stun: 20,
      lightsaber: 0,
    }),
  }),
  ris: Object.freeze({
    id: 'ris',
    label: 'RIS Segment',
    template: 'object/tangible/wearables/armor/ris/armor_ris.iff',
    maxCondition: 60_000,
    resists: makePresetResists({
      kinetic: 72,
      energy: 70,
      blast: 65,
      heat: 65,
      cold: 60,
      electricity: 60,
      acid: 55,
      stun: 50,
      lightsaber: 15,
    }),
  }),
});

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeSlot(slot) {
  return (
    typeof slot === 'string' &&
    !isForbiddenKey(slot) &&
    SAFE_SLOT_RE.test(slot) &&
    SLOT_MAP.has(slot)
  );
}

function isSafeDamageType(type) {
  return (
    typeof type === 'string' &&
    !isForbiddenKey(type) &&
    SAFE_KEY_RE.test(type) &&
    DAMAGE_TYPE_SET.has(type)
  );
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function sanitizeText(input, maxLen = ARMOR_LIMITS.maxTextChars) {
  if (typeof input !== 'string') return '';
  const cleaned = input.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : ARMOR_LIMITS.maxTextChars;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function toCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return clamp(Math.trunc(value), min, max);
}

function lookupRepairKit(kitTierOrId) {
  if (typeof kitTierOrId === 'number') {
    if (!Number.isInteger(kitTierOrId)) return null;
    return KIT_BY_TIER.get(kitTierOrId) ?? null;
  }
  if (typeof kitTierOrId === 'string' && !isForbiddenKey(kitTierOrId)) {
    return KIT_BY_ID.get(kitTierOrId) ?? null;
  }
  return null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

/**
 * Classic SWG Source condition-to-effectiveness curve:
 * - At 100% condition: effectiveness = 1.0
 * - From 100% down to 50% (decayThresholdRatio): gentle linear drop (1.0 -> 0.90)
 * - Below 50% condition: sharp quadratic falloff (0.90 -> 0.0)
 * - At 0% condition or invalid maxCondition: effectiveness = 0.0
 */
export function computeEffectivenessFactor(condition, maxCondition) {
  const pool = safePoolRatio(condition, maxCondition);
  if (!pool.valid || pool.ratio <= 0) return 0;
  const threshold = ARMOR_LIMITS.decayThresholdRatio;
  if (pool.ratio >= threshold) {
    const span = 1 - threshold;
    return round4(0.90 + 0.10 * ((pool.ratio - threshold) / span));
  }
  const scaled = pool.ratio / threshold;
  return round4(0.90 * scaled * scaled);
}

export function computeEffectiveResists(resists, condition, maxCondition) {
  const eff = computeEffectivenessFactor(condition, maxCondition);
  const out = {};
  for (const type of DAMAGE_TYPES) {
    const raw =
      isPlainObject(resists) &&
      Object.prototype.hasOwnProperty.call(resists, type) &&
      typeof resists[type] === 'number' &&
      Number.isFinite(resists[type])
        ? clamp(resists[type], ARMOR_LIMITS.minResistPercent, ARMOR_LIMITS.maxResistPercent)
        : 0;
    out[type] = round2(raw * eff);
  }
  return Object.freeze(out);
}

function classifyAlert(piece) {
  if (!piece) return 'empty';
  if (piece.condition <= 0 || piece.maxCondition <= 0) return 'broken';
  const condPool = safePoolRatio(piece.condition, piece.maxCondition);
  const wearPool = safePoolRatio(piece.maxCondition, piece.originalMaxCondition);
  if (wearPool.ratio <= ARMOR_LIMITS.replaceAlertRatio || piece.maxCondition <= piece.wearFloor) {
    return 'replace';
  }
  if (condPool.ratio <= ARMOR_LIMITS.criticalRatio) return 'critical';
  if (condPool.ratio < ARMOR_LIMITS.decayThresholdRatio) return 'decay';
  return 'ok';
}

function recommendKitTierForPiece(piece, repairSkill) {
  if (!piece || piece.condition >= piece.maxCondition || piece.maxCondition <= piece.wearFloor) {
    return null;
  }
  const missingRatio = (piece.maxCondition - piece.condition) / piece.originalMaxCondition;
  let desiredTier = 1;
  if (missingRatio >= 0.60) desiredTier = 4;
  else if (missingRatio >= 0.40) desiredTier = 3;
  else if (missingRatio >= 0.20) desiredTier = 2;

  for (let t = desiredTier; t >= 1; t -= 1) {
    const kit = KIT_BY_TIER.get(t);
    if (kit && repairSkill >= kit.minSkill) return kit;
  }
  return KIT_BY_TIER.get(1);
}

function computeRepairOutcome(piece, kit, skill) {
  const effectiveSkill = clamp(skill, ARMOR_LIMITS.minRepairSkill, ARMOR_LIMITS.maxRepairSkill);
  const skillEfficiency = 0.60 + 0.65 * (effectiveSkill / 100);
  const penaltyReduction = 1 - 0.50 * (effectiveSkill / 100);
  const rawDegradation = Math.max(
    1,
    Math.round(piece.originalMaxCondition * kit.maxConditionPenalty * penaltyReduction),
  );
  const newMaxCondition = Math.max(piece.wearFloor, piece.maxCondition - rawDegradation);
  const actualDegradation = piece.maxCondition - newMaxCondition;
  const rawRestore = Math.round(
    piece.originalMaxCondition * kit.baseRestoreFraction * skillEfficiency,
  );
  const newCondition = Math.min(newMaxCondition, piece.condition + rawRestore);
  const actualRestored = Math.max(0, newCondition - piece.condition);
  return {
    effectiveSkill,
    skillEfficiency: round4(skillEfficiency),
    penaltyReduction: round4(penaltyReduction),
    newMaxCondition,
    actualDegradation,
    newCondition,
    actualRestored,
  };
}

function computeConditionLoss(piece, rawDamage, mitigatedDamage) {
  if (piece.condition <= 0) return 0;
  const loss = Math.max(
    1,
    Math.round(
      mitigatedDamage * ARMOR_LIMITS.defaultMitigationWearFactor +
        rawDamage * ARMOR_LIMITS.defaultBaseWearFactor,
    ),
  );
  return Math.min(piece.condition, loss);
}

function normalizeResists(input) {
  if (input === undefined) {
    const zeroes = {};
    for (const type of DAMAGE_TYPES) zeroes[type] = 0;
    return { ok: true, resists: zeroes };
  }
  if (!isPlainObject(input)) {
    return { ok: false, reason: 'invalid_resists' };
  }
  const ownKeys = Object.keys(input);
  for (const key of ownKeys) {
    if (isForbiddenKey(key)) {
      return { ok: false, reason: 'forbidden_key' };
    }
  }
  const out = {};
  for (const type of DAMAGE_TYPES) {
    if (Object.prototype.hasOwnProperty.call(input, type)) {
      const value = input[type];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { ok: false, reason: 'invalid_resist_value', damageType: type };
      }
      out[type] = round2(clamp(value, ARMOR_LIMITS.minResistPercent, ARMOR_LIMITS.maxResistPercent));
    } else {
      out[type] = 0;
    }
  }
  return { ok: true, resists: out };
}

function clonePiece(piece) {
  return {
    name: piece.name,
    template: piece.template,
    presetId: piece.presetId,
    objectTag: piece.objectTag,
    wireTagName: piece.wireTagName,
    originalMaxCondition: piece.originalMaxCondition,
    maxCondition: piece.maxCondition,
    condition: piece.condition,
    wearFloor: piece.wearFloor,
    resists: { ...piece.resists },
    repairsCount: piece.repairsCount,
    hitsTaken: piece.hitsTaken,
    totalMitigated: round2(piece.totalMitigated),
    totalPassedThrough: round2(piece.totalPassedThrough),
  };
}

export function createArmorDecayRepairRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxHistory = toCap(
    options.maxHistory,
    ARMOR_LIMITS.defaultMaxHistory,
    1,
    ARMOR_LIMITS.hardMaxHistory,
  );
  const maxSubscribers = toCap(
    options.maxSubscribers,
    ARMOR_LIMITS.defaultMaxSubscribers,
    1,
    ARMOR_LIMITS.hardMaxSubscribers,
  );

  function readClockInitial() {
    if (clockFn) {
      const sample = clockFn();
      if (typeof sample === 'number' && Number.isFinite(sample) && sample >= 0) {
        return sample;
      }
    }
    if (
      typeof options.initialNowMs === 'number' &&
      Number.isFinite(options.initialNowMs) &&
      options.initialNowMs >= 0
    ) {
      return options.initialNowMs;
    }
    return 0;
  }

  let nowMs = readClockInitial();
  const initialRepairSkill =
    typeof options.repairSkill === 'number' && Number.isFinite(options.repairSkill)
      ? clamp(Math.round(options.repairSkill), ARMOR_LIMITS.minRepairSkill, ARMOR_LIMITS.maxRepairSkill)
      : 50;
  let repairSkill = initialRepairSkill;

  const equipped = new Map();
  let history = [];
  const subscribers = new Set();

  let totals = {
    hitsTaken: 0,
    totalRawDamage: 0,
    totalMitigated: 0,
    totalNetDamage: 0,
    totalRepairs: 0,
    totalRepairCredits: 0,
  };

  function pushHistory(entry) {
    history.push({ ...entry, timestampMs: nowMs });
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function buildSnapshot() {
    const slotEntries = [];
    const alertCounts = { ok: 0, decay: 0, critical: 0, replace: 0, broken: 0, empty: 0 };
    const alerts = [];
    const repairPlan = [];
    const resistSums = {};
    for (const type of DAMAGE_TYPES) resistSums[type] = 0;

    let equippedCount = 0;
    let effSum = 0;

    for (const slotDef of ARMOR_SLOTS) {
      const piece = equipped.get(slotDef.id) ?? null;
      const alertLevel = classifyAlert(piece);
      alertCounts[alertLevel] += 1;

      if (!piece) {
        slotEntries.push({
          slot: slotDef.id,
          label: slotDef.label,
          hamPool: slotDef.hamPool,
          attributeIndex: slotDef.attributeIndex,
          hitWeight: slotDef.hitWeight,
          equipped: false,
          piece: null,
          conditionRatio: 0,
          maxConditionRatio: 0,
          effectiveness: 0,
          effectiveResists: computeEffectiveResists(null, 0, 0),
          alertLevel,
          recommendedKitTier: null,
        });
        continue;
      }

      equippedCount += 1;
      const condRatio = safePoolRatio(piece.condition, piece.maxCondition).ratio;
      const maxCondRatio = safePoolRatio(piece.maxCondition, piece.originalMaxCondition).ratio;
      const effectiveness = computeEffectivenessFactor(piece.condition, piece.maxCondition);
      const effectiveResists = computeEffectiveResists(piece.resists, piece.condition, piece.maxCondition);
      effSum += effectiveness;

      for (const type of DAMAGE_TYPES) {
        resistSums[type] += effectiveResists[type];
      }

      const recKit = recommendKitTierForPiece(piece, repairSkill);
      if (alertLevel !== 'ok') {
        alerts.push({
          slot: slotDef.id,
          label: slotDef.label,
          level: alertLevel,
          pieceName: piece.name,
          conditionRatio: round4(condRatio),
          maxConditionRatio: round4(maxCondRatio),
          effectiveness,
          atWearFloor: piece.maxCondition <= piece.wearFloor,
        });
      }

      if (piece.condition < piece.maxCondition) {
        const atWearFloor = piece.maxCondition <= piece.wearFloor;
        const outcome = recKit && !atWearFloor ? computeRepairOutcome(piece, recKit, repairSkill) : null;
        repairPlan.push({
          slot: slotDef.id,
          label: slotDef.label,
          pieceName: piece.name,
          condition: piece.condition,
          maxCondition: piece.maxCondition,
          originalMaxCondition: piece.originalMaxCondition,
          wearFloor: piece.wearFloor,
          atWearFloor,
          recommendedKitId: recKit ? recKit.id : null,
          recommendedKitTier: recKit ? recKit.tier : null,
          recommendedKitLabel: recKit ? recKit.label : null,
          estimatedCost: recKit && !atWearFloor ? recKit.costCredits : 0,
          projectedCondition: outcome ? outcome.newCondition : piece.condition,
          projectedMaxCondition: outcome ? outcome.newMaxCondition : piece.maxCondition,
          projectedDegradation: outcome ? outcome.actualDegradation : 0,
        });
      }

      slotEntries.push({
        slot: slotDef.id,
        label: slotDef.label,
        hamPool: slotDef.hamPool,
        attributeIndex: slotDef.attributeIndex,
        hitWeight: slotDef.hitWeight,
        equipped: true,
        piece: clonePiece(piece),
        conditionRatio: round4(condRatio),
        maxConditionRatio: round4(maxCondRatio),
        effectiveness,
        effectiveResists,
        alertLevel,
        recommendedKitTier: recKit ? recKit.tier : null,
      });
    }

    const averageResists = {};
    for (const type of DAMAGE_TYPES) {
      averageResists[type] = equippedCount > 0 ? round2(resistSums[type] / equippedCount) : 0;
    }

    return deepFreeze({
      nowMs,
      repairSkill,
      parity: {
        tanoTag: OBJECT_TAGS.TANO,
        tanoName: WIRE_TAG_TO_NAME[OBJECT_TAGS.TANO],
        objectTagCount: PARITY_OBJECT_TAGS.length,
        coverageSummary: getParityCoverageSummary(),
        attributes: {
          health: ATTRIBUTES.Health,
          action: ATTRIBUTES.Action,
          mind: ATTRIBUTES.Mind,
        },
      },
      slots: slotEntries,
      coverage: {
        equippedCount,
        totalSlots: ARMOR_SLOTS.length,
        averageEffectiveness: equippedCount > 0 ? round4(effSum / equippedCount) : 0,
        averageResists,
        alertCounts,
      },
      alerts,
      repairPlan,
      totals: {
        hitsTaken: totals.hitsTaken,
        totalRawDamage: round2(totals.totalRawDamage),
        totalMitigated: round2(totals.totalMitigated),
        totalNetDamage: round2(totals.totalNetDamage),
        totalRepairs: totals.totalRepairs,
        totalRepairCredits: totals.totalRepairCredits,
      },
      history: history.map((item) => ({ ...item })),
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function tick(explicitNowMs) {
    let candidate = explicitNowMs;
    if (candidate === undefined) {
      candidate = clockFn ? clockFn() : nowMs;
    }
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      return deepFreeze({ ok: false, reason: 'invalid_time', nowMs, deltaMs: 0 });
    }
    if (candidate < nowMs) {
      return deepFreeze({ ok: false, reason: 'non_monotonic', nowMs, deltaMs: 0 });
    }
    const deltaMs = candidate - nowMs;
    nowMs = candidate;
    return deepFreeze({ ok: true, nowMs, deltaMs });
  }

  function equipPiece(slot, spec) {
    if (isForbiddenKey(slot)) {
      return deepFreeze({ ok: false, reason: 'forbidden_key' });
    }
    if (!isSafeSlot(slot)) {
      return deepFreeze({ ok: false, reason: 'invalid_slot', slot: String(slot) });
    }
    if (!isPlainObject(spec)) {
      return deepFreeze({ ok: false, reason: 'invalid_spec', slot });
    }
    for (const key of Object.keys(spec)) {
      if (isForbiddenKey(key)) {
        return deepFreeze({ ok: false, reason: 'forbidden_key', slot });
      }
    }

    const preset =
      typeof spec.preset === 'string' &&
      !isForbiddenKey(spec.preset) &&
      Object.prototype.hasOwnProperty.call(ARMOR_PRESETS, spec.preset)
        ? ARMOR_PRESETS[spec.preset]
        : null;

    const rawOriginalMax =
      spec.originalMaxCondition !== undefined
        ? spec.originalMaxCondition
        : spec.maxCondition !== undefined
          ? spec.maxCondition
          : preset
            ? preset.maxCondition
            : ARMOR_LIMITS.defaultMaxCondition;
    if (typeof rawOriginalMax !== 'number' || !Number.isFinite(rawOriginalMax) || rawOriginalMax <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_max_condition', slot });
    }
    const originalMaxCondition = Math.round(
      clamp(rawOriginalMax, ARMOR_LIMITS.minBaseMaxCondition, ARMOR_LIMITS.maxConditionCap),
    );

    const rawMax = spec.maxCondition !== undefined ? spec.maxCondition : originalMaxCondition;
    if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_max_condition', slot });
    }
    const wearFloor = Math.max(1, Math.round(originalMaxCondition * ARMOR_LIMITS.wearFloorRatio));
    const maxCondition = Math.round(clamp(rawMax, wearFloor, originalMaxCondition));

    const rawCond = spec.condition !== undefined ? spec.condition : maxCondition;
    if (typeof rawCond !== 'number' || !Number.isFinite(rawCond) || rawCond < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_condition', slot });
    }
    const condition = Math.round(clamp(rawCond, 0, maxCondition));

    const resistCheck =
      spec.resists !== undefined
        ? normalizeResists(spec.resists)
        : preset
          ? { ok: true, resists: { ...preset.resists } }
          : normalizeResists(undefined);
    if (!resistCheck.ok) {
      return deepFreeze({ ...resistCheck, slot });
    }

    const slotDef = SLOT_MAP.get(slot);
    const name =
      sanitizeText(spec.name) ||
      (preset ? `${preset.label} (${slotDef.label})` : `Armor ${slotDef.label}`);
    const template =
      sanitizeText(spec.template, 128) ||
      (preset ? preset.template : `object/tangible/wearables/armor/generic/${slot}.iff`);

    const piece = {
      name,
      template,
      presetId: preset ? preset.id : null,
      objectTag: OBJECT_TAGS.TANO,
      wireTagName: WIRE_TAG_TO_NAME[OBJECT_TAGS.TANO],
      originalMaxCondition,
      maxCondition,
      condition,
      wearFloor,
      resists: resistCheck.resists,
      repairsCount: 0,
      hitsTaken: 0,
      totalMitigated: 0,
      totalPassedThrough: 0,
    };

    equipped.set(slot, piece);
    pushHistory({
      kind: 'equip',
      slot,
      name: piece.name,
      condition: piece.condition,
      maxCondition: piece.maxCondition,
    });
    notify();

    return deepFreeze({ ok: true, slot, piece: clonePiece(piece) });
  }

  function unequipPiece(slot) {
    if (isForbiddenKey(slot)) {
      return deepFreeze({ ok: false, reason: 'forbidden_key' });
    }
    if (!isSafeSlot(slot)) {
      return deepFreeze({ ok: false, reason: 'invalid_slot', slot: String(slot) });
    }
    const existing = equipped.get(slot);
    if (!existing) {
      return deepFreeze({ ok: false, reason: 'slot_empty', slot });
    }
    equipped.delete(slot);
    pushHistory({ kind: 'unequip', slot, name: existing.name });
    notify();
    return deepFreeze({ ok: true, slot, removedName: existing.name });
  }

  function applyDamageHit(slot, damageType, rawAmount, hitOpts = {}) {
    if (isForbiddenKey(slot) || isForbiddenKey(damageType)) {
      return deepFreeze({ ok: false, reason: 'forbidden_key' });
    }
    if (!isSafeSlot(slot)) {
      return deepFreeze({ ok: false, reason: 'invalid_slot', slot: String(slot) });
    }
    if (!isSafeDamageType(damageType)) {
      return deepFreeze({ ok: false, reason: 'invalid_damage_type', damageType: String(damageType) });
    }
    if (typeof rawAmount !== 'number' || !Number.isFinite(rawAmount) || rawAmount <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_damage_amount' });
    }

    const optsObj = isPlainObject(hitOpts) ? hitOpts : {};
    const rawDamage = round2(Math.min(rawAmount, ARMOR_LIMITS.maxSingleDamage));
    const slotDef = SLOT_MAP.get(slot);
    const piece = equipped.get(slot) ?? null;

    const hamMax =
      typeof optsObj.hamMax === 'number' && Number.isFinite(optsObj.hamMax) && optsObj.hamMax > 0
        ? optsObj.hamMax
        : 1_000;
    const hamCurrent =
      typeof optsObj.hamCurrent === 'number' && Number.isFinite(optsObj.hamCurrent)
        ? optsObj.hamCurrent
        : hamMax;
    const hamWounds =
      typeof optsObj.hamWounds === 'number' && Number.isFinite(optsObj.hamWounds) && optsObj.hamWounds >= 0
        ? optsObj.hamWounds
        : 0;

    if (!piece) {
      totals.hitsTaken += 1;
      totals.totalRawDamage += rawDamage;
      totals.totalNetDamage += rawDamage;
      const hamState = computeHamPoolState(hamCurrent - rawDamage, hamMax, hamWounds);
      pushHistory({
        kind: 'hit',
        slot,
        damageType,
        rawDamage,
        mitigatedDamage: 0,
        netDamage: rawDamage,
        conditionLoss: 0,
        unarmored: true,
      });
      notify();
      return deepFreeze({
        ok: true,
        unarmored: true,
        slot,
        hamPool: slotDef.hamPool,
        attributeIndex: slotDef.attributeIndex,
        damageType,
        rawDamage,
        effectiveness: 0,
        effectiveResist: 0,
        mitigatedDamage: 0,
        netDamage: rawDamage,
        conditionLoss: 0,
        remainingCondition: 0,
        alertLevel: 'empty',
        hamState,
      });
    }

    const effectiveness = computeEffectivenessFactor(piece.condition, piece.maxCondition);
    const baseResist = piece.resists[damageType] ?? 0;
    const effectiveResist = round2(baseResist * effectiveness);
    const mitigatedDamage = round2(rawDamage * (effectiveResist / 100));
    const netDamage = round2(rawDamage - mitigatedDamage);
    const conditionLoss = computeConditionLoss(piece, rawDamage, mitigatedDamage);

    piece.condition = Math.max(0, piece.condition - conditionLoss);
    piece.hitsTaken += 1;
    piece.totalMitigated += mitigatedDamage;
    piece.totalPassedThrough += netDamage;

    totals.hitsTaken += 1;
    totals.totalRawDamage += rawDamage;
    totals.totalMitigated += mitigatedDamage;
    totals.totalNetDamage += netDamage;

    const alertLevel = classifyAlert(piece);
    const hamState = computeHamPoolState(hamCurrent - netDamage, hamMax, hamWounds);

    pushHistory({
      kind: 'hit',
      slot,
      damageType,
      rawDamage,
      mitigatedDamage,
      netDamage,
      conditionLoss,
      effectiveResist,
      remainingCondition: piece.condition,
      alertLevel,
    });
    notify();

    return deepFreeze({
      ok: true,
      unarmored: false,
      slot,
      hamPool: slotDef.hamPool,
      attributeIndex: slotDef.attributeIndex,
      damageType,
      rawDamage,
      effectiveness,
      effectiveResist,
      mitigatedDamage,
      netDamage,
      conditionLoss,
      remainingCondition: piece.condition,
      maxCondition: piece.maxCondition,
      alertLevel,
      hamState,
    });
  }

  function repairPiece(slot, kitTierOrId, repairOpts = {}) {
    if (isForbiddenKey(slot) || isForbiddenKey(String(kitTierOrId ?? ''))) {
      if (typeof kitTierOrId === 'string' && isForbiddenKey(kitTierOrId)) {
        return deepFreeze({ ok: false, reason: 'forbidden_key' });
      }
      if (isForbiddenKey(slot)) {
        return deepFreeze({ ok: false, reason: 'forbidden_key' });
      }
    }
    if (!isSafeSlot(slot)) {
      return deepFreeze({ ok: false, reason: 'invalid_slot', slot: String(slot) });
    }
    const kit = lookupRepairKit(kitTierOrId);
    if (!kit) {
      return deepFreeze({ ok: false, reason: 'invalid_repair_kit' });
    }
    const piece = equipped.get(slot);
    if (!piece) {
      return deepFreeze({ ok: false, reason: 'slot_empty', slot });
    }

    const optsObj = isPlainObject(repairOpts) ? repairOpts : {};
    const useSkill =
      optsObj.skill !== undefined ? optsObj.skill : repairSkill;
    if (typeof useSkill !== 'number' || !Number.isFinite(useSkill)) {
      return deepFreeze({ ok: false, reason: 'invalid_skill' });
    }
    const clampedSkill = clamp(Math.round(useSkill), ARMOR_LIMITS.minRepairSkill, ARMOR_LIMITS.maxRepairSkill);

    if (clampedSkill < kit.minSkill) {
      return deepFreeze({
        ok: false,
        reason: 'insufficient_skill',
        slot,
        kitId: kit.id,
        requiredSkill: kit.minSkill,
        skill: clampedSkill,
      });
    }
    if (piece.maxCondition <= piece.wearFloor) {
      return deepFreeze({
        ok: false,
        reason: 'at_wear_floor',
        slot,
        maxCondition: piece.maxCondition,
        wearFloor: piece.wearFloor,
      });
    }
    if (piece.condition >= piece.maxCondition) {
      return deepFreeze({ ok: false, reason: 'no_damage', slot });
    }

    const outcome = computeRepairOutcome(piece, kit, clampedSkill);
    piece.maxCondition = outcome.newMaxCondition;
    piece.condition = outcome.newCondition;
    piece.repairsCount += 1;
    totals.totalRepairs += 1;
    totals.totalRepairCredits += kit.costCredits;

    const alertLevel = classifyAlert(piece);
    pushHistory({
      kind: 'repair',
      slot,
      kitId: kit.id,
      kitTier: kit.tier,
      skill: outcome.effectiveSkill,
      restored: outcome.actualRestored,
      maxConditionLoss: outcome.actualDegradation,
      condition: piece.condition,
      maxCondition: piece.maxCondition,
      costCredits: kit.costCredits,
      alertLevel,
    });
    notify();

    return deepFreeze({
      ok: true,
      slot,
      kitId: kit.id,
      kitTier: kit.tier,
      costCredits: kit.costCredits,
      skill: outcome.effectiveSkill,
      skillEfficiency: outcome.skillEfficiency,
      restored: outcome.actualRestored,
      maxConditionLoss: outcome.actualDegradation,
      condition: piece.condition,
      maxCondition: piece.maxCondition,
      wearFloor: piece.wearFloor,
      atWearFloor: piece.maxCondition <= piece.wearFloor,
      effectiveness: computeEffectivenessFactor(piece.condition, piece.maxCondition),
      alertLevel,
    });
  }

  function simulateHits(spec) {
    if (!isPlainObject(spec)) {
      return deepFreeze({ ok: false, reason: 'invalid_spec' });
    }
    for (const key of Object.keys(spec)) {
      if (isForbiddenKey(key)) {
        return deepFreeze({ ok: false, reason: 'forbidden_key' });
      }
    }
    const { slot, damageType, hitDamage, hitCount } = spec;
    if (isForbiddenKey(slot) || isForbiddenKey(damageType)) {
      return deepFreeze({ ok: false, reason: 'forbidden_key' });
    }
    if (!isSafeSlot(slot)) {
      return deepFreeze({ ok: false, reason: 'invalid_slot', slot: String(slot) });
    }
    if (!isSafeDamageType(damageType)) {
      return deepFreeze({ ok: false, reason: 'invalid_damage_type', damageType: String(damageType) });
    }
    if (typeof hitDamage !== 'number' || !Number.isFinite(hitDamage) || hitDamage <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_damage_amount' });
    }
    if (typeof hitCount !== 'number' || !Number.isFinite(hitCount) || hitCount < 1) {
      return deepFreeze({ ok: false, reason: 'invalid_hit_count' });
    }

    const clampedCount = Math.min(Math.trunc(hitCount), ARMOR_LIMITS.maxSimulateHits);
    const rawDamage = round2(Math.min(hitDamage, ARMOR_LIMITS.maxSingleDamage));
    const livePiece = equipped.get(slot);
    if (!livePiece) {
      return deepFreeze({ ok: false, reason: 'slot_empty', slot });
    }

    const simPiece = clonePiece(livePiece);
    const startCondition = simPiece.condition;
    const startEffectiveness = computeEffectivenessFactor(simPiece.condition, simPiece.maxCondition);

    let totalRawDamage = 0;
    let totalMitigated = 0;
    let totalNetDamage = 0;
    let hitsUntilThreshold =
      safePoolRatio(simPiece.condition, simPiece.maxCondition).ratio < ARMOR_LIMITS.decayThresholdRatio
        ? 0
        : null;
    let hitsUntilBreak = simPiece.condition <= 0 ? 0 : null;
    const samples = [];

    for (let i = 1; i <= clampedCount; i += 1) {
      const eff = computeEffectivenessFactor(simPiece.condition, simPiece.maxCondition);
      const effResist = round2((simPiece.resists[damageType] ?? 0) * eff);
      const mitigated = round2(rawDamage * (effResist / 100));
      const net = round2(rawDamage - mitigated);
      const loss = computeConditionLoss(simPiece, rawDamage, mitigated);
      simPiece.condition = Math.max(0, simPiece.condition - loss);

      totalRawDamage += rawDamage;
      totalMitigated += mitigated;
      totalNetDamage += net;

      const ratio = safePoolRatio(simPiece.condition, simPiece.maxCondition).ratio;
      if (hitsUntilThreshold === null && ratio < ARMOR_LIMITS.decayThresholdRatio) {
        hitsUntilThreshold = i;
      }
      if (hitsUntilBreak === null && simPiece.condition <= 0) {
        hitsUntilBreak = i;
      }

      if (i <= 5 || i === clampedCount || i === hitsUntilThreshold || i === hitsUntilBreak) {
        samples.push({
          hit: i,
          effectiveness: eff,
          effectiveResist: effResist,
          mitigatedDamage: mitigated,
          netDamage: net,
          condition: simPiece.condition,
          alertLevel: classifyAlert(simPiece),
        });
      }
    }

    return deepFreeze({
      ok: true,
      slot,
      damageType,
      hitDamage: rawDamage,
      hitCount: clampedCount,
      startCondition,
      endCondition: simPiece.condition,
      maxCondition: simPiece.maxCondition,
      startEffectiveness,
      endEffectiveness: computeEffectivenessFactor(simPiece.condition, simPiece.maxCondition),
      totalRawDamage: round2(totalRawDamage),
      totalMitigated: round2(totalMitigated),
      totalNetDamage: round2(totalNetDamage),
      hitsUntilThreshold,
      hitsUntilBreak,
      endAlertLevel: classifyAlert(simPiece),
      samples,
    });
  }

  function setRepairSkill(skill) {
    if (typeof skill !== 'number' || !Number.isFinite(skill)) {
      return deepFreeze({ ok: false, reason: 'invalid_skill' });
    }
    repairSkill = clamp(Math.round(skill), ARMOR_LIMITS.minRepairSkill, ARMOR_LIMITS.maxRepairSkill);
    pushHistory({ kind: 'skill', repairSkill });
    notify();
    return deepFreeze({ ok: true, repairSkill });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
      throw new RangeError('armor-decay-repair subscriber limit reached');
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(resetOpts = {}) {
    const optsObj = isPlainObject(resetOpts) ? resetOpts : {};
    equipped.clear();
    history = [];
    totals = {
      hitsTaken: 0,
      totalRawDamage: 0,
      totalMitigated: 0,
      totalNetDamage: 0,
      totalRepairs: 0,
      totalRepairCredits: 0,
    };
    repairSkill =
      typeof optsObj.repairSkill === 'number' && Number.isFinite(optsObj.repairSkill)
        ? clamp(Math.round(optsObj.repairSkill), ARMOR_LIMITS.minRepairSkill, ARMOR_LIMITS.maxRepairSkill)
        : initialRepairSkill;
    if (optsObj.resetClock === true) {
      nowMs = readClockInitial();
    }
    notify();
    return deepFreeze({ ok: true, nowMs, repairSkill });
  }

  return Object.freeze({
    equipPiece,
    unequipPiece,
    applyDamageHit,
    repairPiece,
    simulateHits,
    setRepairSkill,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

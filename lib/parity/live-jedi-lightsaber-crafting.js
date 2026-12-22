// Live Jedi Lightsaber Crafting, Color/Power Crystals & Force Tuning runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS, parseExtObjectMessage)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, parseParityObjectMessage)
//
// Pure, zero-host-path, zero-DOM, zero-Node-dep ESM (uses only typed arrays).
// Deterministic SWG Source math, prototype-safe, bounded caps, deeply frozen snapshots.

import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS, parseExtObjectMessage } from './object-baselines-ext.js';
import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const LIGHTSABER_WEAO_TAG = OBJECT_TAGS.WEAO;
export const LIGHTSABER_WEAO_INDEXED = PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WEAO);

export const LIGHTSABER_WEAO_SHARED_FIELDS = Object.freeze(
  (EXT_OBJECT_SCHEMAS[OBJECT_TAGS.WEAO]?.[BASELINE_PACKAGE_IDS.SHARED] ?? []).map(([name]) => name),
);

export const LIGHTSABER_WEAO_SHARED_NP_FIELDS = Object.freeze(
  (EXT_OBJECT_SCHEMAS[OBJECT_TAGS.WEAO]?.[BASELINE_PACKAGE_IDS.SHARED_NP] ?? []).map(([name]) => name),
);

export const LIGHTSABER_DAMAGE_TYPE_ENERGY = 2;

export const LIGHTSABER_ELEMENTAL_TYPES = Object.freeze({
  none: 0,
  heat: 32,
  cold: 64,
  acid: 128,
  electricity: 256,
});

export const LIGHTSABER_LIMITS = Object.freeze({
  minGen: 1,
  maxGen: 5,
  maxColorSlots: 1,
  maxPowerSlots: 5,
  defaultMaxInventory: 32,
  hardMaxInventory: 128,
  maxSubscribers: 128,
  maxLabelLength: 64,
  maxStatValue: 10000,
  maxSpeedMod: 3.0,
  minSpeed: 0.6,
  maxSpeed: 5.0,
  minForceCost: 1,
  maxForceCost: 100,
  minDurability: 100,
  maxDurability: 10000,
  maxQuality: 1000,
});

export const LIGHTSABER_HILT_KINDS = Object.freeze(['1h', '2h', 'polearm']);

export const LIGHTSABER_HILTS = Object.freeze({
  '1h': Object.freeze({
    kind: '1h',
    label: 'One-Handed Hilt',
    shortLabel: '1H',
    weaponType: 4,
    baseMinDamage: 65,
    baseMaxDamage: 135,
    baseSpeed: 1.8,
    baseForceCost: 6,
    baseDurability: 1000,
    baseAccuracy: 25,
    maxRange: 5,
    genMinStep: 15,
    genMaxStep: 30,
    genDurabilityStep: 150,
  }),
  '2h': Object.freeze({
    kind: '2h',
    label: 'Two-Handed Hilt',
    shortLabel: '2H',
    weaponType: 5,
    baseMinDamage: 85,
    baseMaxDamage: 175,
    baseSpeed: 2.4,
    baseForceCost: 8,
    baseDurability: 1200,
    baseAccuracy: 20,
    maxRange: 6,
    genMinStep: 18,
    genMaxStep: 36,
    genDurabilityStep: 180,
  }),
  polearm: Object.freeze({
    kind: 'polearm',
    label: 'Double-Bladed Polearm Hilt',
    shortLabel: 'Polearm',
    weaponType: 6,
    baseMinDamage: 75,
    baseMaxDamage: 155,
    baseSpeed: 2.1,
    baseForceCost: 7,
    baseDurability: 1100,
    baseAccuracy: 22,
    maxRange: 6,
    genMinStep: 16,
    genMaxStep: 33,
    genDurabilityStep: 165,
  }),
});

export const LIGHTSABER_CRYSTAL_TYPES = Object.freeze(['color', 'power', 'krayt_pearl']);

export const LIGHTSABER_COLOR_PALETTE = Object.freeze({
  blue: '#3b82f6',
  green: '#22c55e',
  red: '#ef4444',
  yellow: '#eab308',
  purple: '#a855f7',
  cyan: '#06b6d4',
  orange: '#f97316',
  white: '#f8fafc',
  silver: '#cbd5e1',
  gold: '#facc15',
  magenta: '#d946ef',
  teal: '#14b8a6',
  indigo: '#6366f1',
  bronze: '#d97706',
});

export const KRAYT_PEARL_TIERS = Object.freeze({
  cracked: Object.freeze({
    tier: 'cracked',
    label: 'Cracked Krayt Pearl',
    minDamage: 15,
    maxDamage: 25,
    speedMod: 0,
    forceCostMod: 1,
    durabilityMod: 25,
    elementalType: LIGHTSABER_ELEMENTAL_TYPES.none,
    elementalValue: 0,
  }),
  flawed: Object.freeze({
    tier: 'flawed',
    label: 'Flawed Krayt Pearl',
    minDamage: 25,
    maxDamage: 45,
    speedMod: -0.05,
    forceCostMod: 0.5,
    durabilityMod: 50,
    elementalType: LIGHTSABER_ELEMENTAL_TYPES.none,
    elementalValue: 0,
  }),
  select: Object.freeze({
    tier: 'select',
    label: 'Select Krayt Pearl',
    minDamage: 40,
    maxDamage: 70,
    speedMod: -0.1,
    forceCostMod: 0,
    durabilityMod: 100,
    elementalType: LIGHTSABER_ELEMENTAL_TYPES.none,
    elementalValue: 0,
  }),
  premium: Object.freeze({
    tier: 'premium',
    label: 'Premium Krayt Pearl',
    minDamage: 55,
    maxDamage: 95,
    speedMod: -0.15,
    forceCostMod: -0.5,
    durabilityMod: 150,
    elementalType: LIGHTSABER_ELEMENTAL_TYPES.none,
    elementalValue: 0,
  }),
  flawless: Object.freeze({
    tier: 'flawless',
    label: 'Flawless Krayt Pearl',
    minDamage: 75,
    maxDamage: 130,
    speedMod: -0.2,
    forceCostMod: -1,
    durabilityMod: 225,
    elementalType: LIGHTSABER_ELEMENTAL_TYPES.none,
    elementalValue: 0,
  }),
});

export const DEFAULT_PRESET_CRYSTALS = Object.freeze([
  Object.freeze({
    id: 'color_adeghan_blue',
    name: 'Blue Color Crystal',
    type: 'color',
    color: 'blue',
  }),
  Object.freeze({
    id: 'color_emerald_green',
    name: 'Green Color Crystal',
    type: 'color',
    color: 'green',
  }),
  Object.freeze({
    id: 'power_sigil_1',
    name: 'Balanced Power Crystal',
    type: 'power',
    minDamage: 20,
    maxDamage: 40,
    speedMod: -0.05,
    forceCostMod: 0.5,
    durabilityMod: 60,
  }),
  Object.freeze({
    id: 'pearl_select_1',
    name: 'Select Krayt Dragon Pearl',
    type: 'krayt_pearl',
    tier: 'select',
  }),
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HILT_KIND_SET = new Set(LIGHTSABER_HILT_KINDS);
const CRYSTAL_TYPE_SET = new Set(LIGHTSABER_CRYSTAL_TYPES);
const ELEMENTAL_VALUE_SET = new Set(Object.values(LIGHTSABER_ELEMENTAL_TYPES));

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (FORBIDDEN_KEYS.has(names[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeLabel(input, fallback = 'Unnamed Crystal') {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > LIGHTSABER_LIMITS.maxLabelLength
    ? cleaned.slice(0, LIGHTSABER_LIMITS.maxLabelLength)
    : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.getOwnPropertyNames(value);
  for (let i = 0; i < keys.length; i += 1) {
    const child = value[keys[i]];
    if (child && typeof child === 'object') deepFreeze(child, seen);
  }
  return Object.freeze(value);
}

function normalizeHiltKind(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (HILT_KIND_SET.has(key)) return key;
  return null;
}

function normalizeGeneration(raw) {
  if (!isFiniteNumber(raw) || !Number.isInteger(raw)) return null;
  if (raw < LIGHTSABER_LIMITS.minGen || raw > LIGHTSABER_LIMITS.maxGen) return null;
  return raw;
}

function normalizeElementalType(raw) {
  if (raw === undefined || raw === null) return LIGHTSABER_ELEMENTAL_TYPES.none;
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if (!FORBIDDEN_KEYS.has(key) && Object.hasOwn(LIGHTSABER_ELEMENTAL_TYPES, key)) {
      return LIGHTSABER_ELEMENTAL_TYPES[key];
    }
    return null;
  }
  if (isFiniteNumber(raw) && Number.isInteger(raw) && ELEMENTAL_VALUE_SET.has(raw)) {
    return raw;
  }
  return null;
}

function readBoundedFinite(obj, key, fallback, min, max) {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined) return fallback;
  const v = obj[key];
  if (!isFiniteNumber(v)) return null;
  if (v < min || v > max) return null;
  return v;
}

function validateAndNormalizeCrystal(raw, autoIndex) {
  if (!isPlainObject(raw)) {
    return { ok: false, code: 'INVALID_CRYSTAL', error: 'Crystal must be a plain object.' };
  }
  if (hasForbiddenOwnKey(raw)) {
    return { ok: false, code: 'FORBIDDEN_KEY', error: 'Crystal contains a forbidden prototype key.' };
  }

  let id;
  if (Object.hasOwn(raw, 'id') && raw.id !== undefined) {
    if (!isSafeKey(raw.id)) {
      return { ok: false, code: 'INVALID_ID', error: 'Crystal id must match SAFE_KEY_RE and not be forbidden.' };
    }
    id = raw.id;
  } else {
    id = `crystal_${autoIndex}`;
  }

  const rawType = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : 'power';
  if (!CRYSTAL_TYPE_SET.has(rawType)) {
    return { ok: false, code: 'INVALID_TYPE', error: 'Crystal type must be color, power, or krayt_pearl.' };
  }

  const tuned = raw.tuned === true;
  if (Object.hasOwn(raw, 'tuned') && raw.tuned !== undefined && typeof raw.tuned !== 'boolean') {
    return { ok: false, code: 'INVALID_TUNED', error: 'Crystal tuned flag must be a boolean.' };
  }

  let color = null;
  let colorHex = null;
  let tier = null;
  let quality = null;
  let baseMin = 0;
  let baseMax = 0;
  let baseSpeedMod = 0;
  let baseForceCostMod = 0;
  let baseDurabilityMod = 0;
  let baseElementalType = LIGHTSABER_ELEMENTAL_TYPES.none;
  let baseElementalValue = 0;
  let defaultName = 'Power Crystal';

  if (rawType === 'color') {
    const rawColor = typeof raw.color === 'string' ? raw.color.trim().toLowerCase() : 'blue';
    if (FORBIDDEN_KEYS.has(rawColor) || !Object.hasOwn(LIGHTSABER_COLOR_PALETTE, rawColor)) {
      return { ok: false, code: 'INVALID_COLOR', error: 'Unsupported blade color crystal hue.' };
    }
    color = rawColor;
    colorHex = LIGHTSABER_COLOR_PALETTE[rawColor];
    defaultName = `${rawColor[0].toUpperCase()}${rawColor.slice(1)} Color Crystal`;
  } else if (rawType === 'krayt_pearl') {
    const rawTier = typeof raw.tier === 'string' ? raw.tier.trim().toLowerCase() : 'select';
    if (FORBIDDEN_KEYS.has(rawTier) || !Object.hasOwn(KRAYT_PEARL_TIERS, rawTier)) {
      return { ok: false, code: 'INVALID_PEARL_TIER', error: 'Unknown Krayt pearl tier.' };
    }
    const preset = KRAYT_PEARL_TIERS[rawTier];
    tier = preset.tier;
    defaultName = preset.label;

    let scale = 1;
    if (Object.hasOwn(raw, 'quality') && raw.quality !== undefined) {
      if (!isFiniteNumber(raw.quality) || raw.quality < 0 || raw.quality > LIGHTSABER_LIMITS.maxQuality) {
        return { ok: false, code: 'INVALID_QUALITY', error: 'Krayt pearl quality must be finite in [0, 1000].' };
      }
      quality = Math.round(raw.quality);
      // Deterministic linear scale: quality 0 -> 0.5x, 500 -> 1.0x, 1000 -> 1.5x.
      scale = 0.5 + quality / LIGHTSABER_LIMITS.maxQuality;
    }

    baseMin = Math.round(preset.minDamage * scale);
    baseMax = Math.round(preset.maxDamage * scale);
    baseSpeedMod = preset.speedMod;
    baseForceCostMod = preset.forceCostMod;
    baseDurabilityMod = Math.round(preset.durabilityMod * scale);
    baseElementalType = preset.elementalType;
    baseElementalValue = preset.elementalValue;
  }

  const minDamage = readBoundedFinite(
    raw,
    'minDamage',
    baseMin,
    -LIGHTSABER_LIMITS.maxStatValue,
    LIGHTSABER_LIMITS.maxStatValue,
  );
  if (minDamage === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'minDamage must be a finite bounded number.' };
  }

  const maxDamage = readBoundedFinite(
    raw,
    'maxDamage',
    baseMax,
    -LIGHTSABER_LIMITS.maxStatValue,
    LIGHTSABER_LIMITS.maxStatValue,
  );
  if (maxDamage === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'maxDamage must be a finite bounded number.' };
  }

  if (minDamage > maxDamage) {
    return { ok: false, code: 'INVALID_DAMAGE_RANGE', error: 'minDamage must not exceed maxDamage.' };
  }

  const speedMod = readBoundedFinite(
    raw,
    'speedMod',
    baseSpeedMod,
    -LIGHTSABER_LIMITS.maxSpeedMod,
    LIGHTSABER_LIMITS.maxSpeedMod,
  );
  if (speedMod === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'speedMod must be a finite bounded number.' };
  }

  const forceCostMod = readBoundedFinite(
    raw,
    'forceCostMod',
    baseForceCostMod,
    -LIGHTSABER_LIMITS.maxForceCost,
    LIGHTSABER_LIMITS.maxForceCost,
  );
  if (forceCostMod === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'forceCostMod must be a finite bounded number.' };
  }

  const durabilityMod = readBoundedFinite(
    raw,
    'durabilityMod',
    baseDurabilityMod,
    -LIGHTSABER_LIMITS.maxDurability,
    LIGHTSABER_LIMITS.maxDurability,
  );
  if (durabilityMod === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'durabilityMod must be a finite bounded number.' };
  }

  const accuracyMod = readBoundedFinite(raw, 'accuracyMod', 0, -500, 500);
  if (accuracyMod === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'accuracyMod must be a finite bounded number.' };
  }

  const elementalType = normalizeElementalType(raw.elementalType ?? baseElementalType);
  if (elementalType === null) {
    return { ok: false, code: 'INVALID_ELEMENTAL_TYPE', error: 'Unsupported elementalType.' };
  }

  const elementalValue = readBoundedFinite(
    raw,
    'elementalValue',
    baseElementalValue,
    0,
    LIGHTSABER_LIMITS.maxStatValue,
  );
  if (elementalValue === null) {
    return { ok: false, code: 'INVALID_NUMBER', error: 'elementalValue must be a finite non-negative number.' };
  }

  const name = sanitizeLabel(raw.name, defaultName);

  return {
    ok: true,
    crystal: {
      id,
      name,
      type: rawType,
      color,
      colorHex,
      tier,
      quality,
      tuned,
      tuneCount: tuned ? 1 : 0,
      minDamage: round2(minDamage),
      maxDamage: round2(maxDamage),
      speedMod: round2(speedMod),
      forceCostMod: round2(forceCostMod),
      durabilityMod: Math.trunc(durabilityMod),
      accuracyMod: Math.trunc(accuracyMod),
      elementalType,
      elementalValue: Math.trunc(elementalValue),
    },
  };
}

/**
 * Decode a raw WEAO BaselinesMessage / DeltasMessage packet using the repo's
 * parity dispatchers (`index.js` + `object-baselines-ext.js`).
 * Returns null for non-WEAO or unsupported packets.
 */
export function extractWeaoBaseline(packet) {
  if (!(packet instanceof Uint8Array)) return null;
  let parsed;
  try {
    parsed = parseParityObjectMessage(packet) ?? parseExtObjectMessage(packet);
  } catch {
    return null;
  }
  if (!parsed || !parsed.supported || parsed.wireTag !== OBJECT_TAGS.WEAO) return null;
  return deepFreeze({
    type: parsed.type,
    target: String(parsed.target ?? '0'),
    wireTag: parsed.wireTag,
    tagName: 'WEAO',
    packageId: parsed.packageId,
    fields: parsed.fields ? { ...parsed.fields } : {},
  });
}

function fail(code, error, snapshot) {
  return deepFreeze({ ok: false, code, error, snapshot });
}

export function createJediLightsaberCraftingRuntime(opts) {
  if (opts !== undefined && !isPlainObject(opts)) {
    throw new TypeError('opts must be a plain object when provided.');
  }
  if (hasForbiddenOwnKey(opts)) {
    throw new TypeError('opts contains a forbidden prototype key.');
  }

  const options = opts ?? {};
  const defaultHiltKind = Object.hasOwn(options, 'defaultHilt') && options.defaultHilt !== undefined
    ? normalizeHiltKind(options.defaultHilt)
    : '1h';
  if (!defaultHiltKind) {
    throw new RangeError('defaultHilt must be one of 1h, 2h, or polearm.');
  }

  const defaultGen = Object.hasOwn(options, 'defaultGen') && options.defaultGen !== undefined
    ? normalizeGeneration(options.defaultGen)
    : 1;
  if (defaultGen === null) {
    throw new RangeError('defaultGen must be an integer between 1 and 5.');
  }

  let maxInventory = LIGHTSABER_LIMITS.defaultMaxInventory;
  if (Object.hasOwn(options, 'maxInventory') && options.maxInventory !== undefined) {
    if (
      !isFiniteNumber(options.maxInventory) ||
      !Number.isInteger(options.maxInventory) ||
      options.maxInventory < 1 ||
      options.maxInventory > LIGHTSABER_LIMITS.hardMaxInventory
    ) {
      throw new RangeError(`maxInventory must be an integer between 1 and ${LIGHTSABER_LIMITS.hardMaxInventory}.`);
    }
    maxInventory = options.maxInventory;
  }

  const seedPresets = options.seedPresets === true;

  let hiltKind = defaultHiltKind;
  let hiltGen = defaultGen;
  let colorSlotId = null;
  let powerSlots = new Array(LIGHTSABER_LIMITS.maxPowerSlots).fill(null);
  let inventory = new Map();
  let nextCrystalSeq = 1;
  let version = 0;
  const subscribers = new Set();

  function loadPresets() {
    for (let i = 0; i < DEFAULT_PRESET_CRYSTALS.length; i += 1) {
      if (inventory.size >= maxInventory) break;
      const result = validateAndNormalizeCrystal(DEFAULT_PRESET_CRYSTALS[i], nextCrystalSeq);
      if (result.ok && !inventory.has(result.crystal.id)) {
        inventory.set(result.crystal.id, result.crystal);
        nextCrystalSeq += 1;
      }
    }
  }

  if (seedPresets) loadPresets();

  function getSlottedMap() {
    const map = new Map();
    if (colorSlotId !== null) map.set(colorSlotId, 'color');
    for (let i = 0; i < powerSlots.length; i += 1) {
      if (powerSlots[i] !== null) map.set(powerSlots[i], i);
    }
    return map;
  }

  function buildStats() {
    const hilt = LIGHTSABER_HILTS[hiltKind];
    const genOffset = hiltGen - 1;
    const baseMin = hilt.baseMinDamage + genOffset * hilt.genMinStep;
    const baseMax = hilt.baseMaxDamage + genOffset * hilt.genMaxStep;
    const baseDurability = hilt.baseDurability + genOffset * hilt.genDurabilityStep;

    let minDelta = 0;
    let maxDelta = 0;
    let speedDelta = 0;
    let forceDelta = 0;
    let durabilityDelta = 0;
    let accuracyDelta = 0;
    const elementalTotals = new Map();

    let slottedPowerCount = 0;
    for (let i = 0; i < hiltGen; i += 1) {
      const cid = powerSlots[i];
      if (cid === null) continue;
      const crystal = inventory.get(cid);
      if (!crystal) continue;
      slottedPowerCount += 1;
      minDelta += crystal.minDamage;
      maxDelta += crystal.maxDamage;
      speedDelta += crystal.speedMod;
      forceDelta += crystal.forceCostMod;
      durabilityDelta += crystal.durabilityMod;
      accuracyDelta += crystal.accuracyMod;
      if (crystal.elementalType > 0 && crystal.elementalValue > 0) {
        elementalTotals.set(
          crystal.elementalType,
          (elementalTotals.get(crystal.elementalType) ?? 0) + crystal.elementalValue,
        );
      }
    }

    let bladeColor = 'unlit';
    let bladeHex = '#64748b';
    if (colorSlotId !== null) {
      const colorCrystal = inventory.get(colorSlotId);
      if (colorCrystal) {
        bladeColor = colorCrystal.color ?? 'blue';
        bladeHex = colorCrystal.colorHex ?? LIGHTSABER_COLOR_PALETTE.blue;
        minDelta += colorCrystal.minDamage;
        maxDelta += colorCrystal.maxDamage;
        speedDelta += colorCrystal.speedMod;
        forceDelta += colorCrystal.forceCostMod;
        durabilityDelta += colorCrystal.durabilityMod;
        accuracyDelta += colorCrystal.accuracyMod;
        if (colorCrystal.elementalType > 0 && colorCrystal.elementalValue > 0) {
          elementalTotals.set(
            colorCrystal.elementalType,
            (elementalTotals.get(colorCrystal.elementalType) ?? 0) + colorCrystal.elementalValue,
          );
        }
      }
    }

    const minDamage = round2(Math.max(1, baseMin + minDelta));
    const maxDamage = round2(Math.max(minDamage, baseMax + maxDelta));
    const averageDamage = round2((minDamage + maxDamage) / 2);
    const speed = round2(clamp(hilt.baseSpeed + speedDelta, LIGHTSABER_LIMITS.minSpeed, LIGHTSABER_LIMITS.maxSpeed));
    const forceCost = round2(
      clamp(hilt.baseForceCost + forceDelta, LIGHTSABER_LIMITS.minForceCost, LIGHTSABER_LIMITS.maxForceCost),
    );
    const durabilityMax = Math.trunc(
      clamp(baseDurability + durabilityDelta, LIGHTSABER_LIMITS.minDurability, LIGHTSABER_LIMITS.maxDurability),
    );
    const accuracy = Math.trunc(hilt.baseAccuracy + accuracyDelta);
    const dps = round2(averageDamage / speed);
    const damagePerForce = round2(averageDamage / forceCost);

    let elementalType = LIGHTSABER_ELEMENTAL_TYPES.none;
    let elementalValue = 0;
    for (const [type, val] of elementalTotals.entries()) {
      if (val > elementalValue || (val === elementalValue && type < elementalType)) {
        elementalType = type;
        elementalValue = Math.trunc(val);
      }
    }

    return {
      minDamage,
      maxDamage,
      averageDamage,
      speed,
      dps,
      forceCost,
      damagePerForce,
      accuracy,
      durability: {
        current: durabilityMax,
        max: durabilityMax,
      },
      bladeColor,
      bladeHex,
      damageType: LIGHTSABER_DAMAGE_TYPE_ENERGY,
      elementalType,
      elementalValue,
      slotCounts: {
        colorFilled: colorSlotId !== null ? 1 : 0,
        colorCap: LIGHTSABER_LIMITS.maxColorSlots,
        powerFilled: slottedPowerCount,
        powerCap: hiltGen,
      },
      weao: {
        wireTag: LIGHTSABER_WEAO_TAG,
        tagName: 'WEAO',
        indexed: LIGHTSABER_WEAO_INDEXED,
        package3: {
          attackSpeed: speed,
          accuracy,
          minRange: 0,
          maxRange: hilt.maxRange,
          damageType: LIGHTSABER_DAMAGE_TYPE_ENERGY,
          elementalType,
          elementalValue,
          maxHitPoints: durabilityMax,
          damageTaken: 0,
          condition: durabilityMax,
        },
        package6: {
          weaponType: hilt.weaponType,
        },
      },
    };
  }

  function buildSnapshot() {
    const hilt = LIGHTSABER_HILTS[hiltKind];
    const slottedMap = getSlottedMap();
    const colorCrystal = colorSlotId !== null ? inventory.get(colorSlotId) ?? null : null;

    const powerSlotViews = [];
    for (let i = 0; i < LIGHTSABER_LIMITS.maxPowerSlots; i += 1) {
      const unlocked = i < hiltGen;
      const cid = unlocked ? powerSlots[i] : null;
      const crystal = cid !== null ? inventory.get(cid) ?? null : null;
      powerSlotViews.push({
        index: i,
        unlocked,
        crystalId: cid,
        crystal: crystal ? { ...crystal, slottedAt: i } : null,
      });
    }

    const inventoryList = [];
    for (const crystal of inventory.values()) {
      inventoryList.push({
        ...crystal,
        slottedAt: slottedMap.has(crystal.id) ? slottedMap.get(crystal.id) : null,
      });
    }

    return deepFreeze({
      version,
      hilt: {
        kind: hilt.kind,
        label: hilt.label,
        shortLabel: hilt.shortLabel,
        gen: hiltGen,
        slotCap: hiltGen,
        maxSlots: LIGHTSABER_LIMITS.maxPowerSlots,
        weaponType: hilt.weaponType,
        maxRange: hilt.maxRange,
      },
      slots: {
        color: {
          crystalId: colorSlotId,
          crystal: colorCrystal ? { ...colorCrystal, slottedAt: 'color' } : null,
        },
        power: powerSlotViews,
      },
      inventory: inventoryList,
      inventoryCount: inventoryList.length,
      maxInventory,
      stats: buildStats(),
    });
  }

  function notify() {
    version += 1;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions so runtime state remains consistent.
      }
    }
    return snap;
  }

  function selectHilt(kind, generation) {
    let rawKind = kind;
    let rawGen = generation;

    if (isPlainObject(kind)) {
      if (hasForbiddenOwnKey(kind)) {
        return fail('FORBIDDEN_KEY', 'Hilt spec contains a forbidden prototype key.', buildSnapshot());
      }
      rawKind = kind.kind;
      rawGen = Object.hasOwn(kind, 'gen') ? kind.gen : kind.generation;
    }

    const nextKind = normalizeHiltKind(rawKind);
    if (!nextKind) {
      return fail('INVALID_HILT_KIND', 'Hilt kind must be 1h, 2h, or polearm.', buildSnapshot());
    }

    let nextGen = hiltGen;
    if (rawGen !== undefined) {
      const parsedGen = normalizeGeneration(rawGen);
      if (parsedGen === null) {
        return fail('INVALID_HILT_GEN', 'Hilt generation must be an integer between 1 and 5.', buildSnapshot());
      }
      nextGen = parsedGen;
    }

    const unslottedIds = [];
    for (let i = nextGen; i < LIGHTSABER_LIMITS.maxPowerSlots; i += 1) {
      if (powerSlots[i] !== null) {
        unslottedIds.push(powerSlots[i]);
        powerSlots[i] = null;
      }
    }

    hiltKind = nextKind;
    hiltGen = nextGen;
    const snapshot = notify();
    return deepFreeze({
      ok: true,
      hilt: snapshot.hilt,
      unslottedIds,
      snapshot,
    });
  }

  function addCrystal(crystal) {
    if (inventory.size >= maxInventory) {
      return fail('INVENTORY_FULL', `Crystal inventory is full (${maxInventory}).`, buildSnapshot());
    }

    const normalized = validateAndNormalizeCrystal(crystal, nextCrystalSeq);
    if (!normalized.ok) {
      return fail(normalized.code, normalized.error, buildSnapshot());
    }

    if (inventory.has(normalized.crystal.id)) {
      return fail('DUPLICATE_CRYSTAL_ID', `Crystal id "${normalized.crystal.id}" already exists.`, buildSnapshot());
    }

    inventory.set(normalized.crystal.id, normalized.crystal);
    if (!Object.hasOwn(crystal, 'id') || crystal.id === undefined) {
      nextCrystalSeq += 1;
    }
    const snapshot = notify();
    return deepFreeze({
      ok: true,
      crystal: { ...normalized.crystal, slottedAt: null },
      snapshot,
    });
  }

  function tuneCrystal(crystalId) {
    if (!isSafeKey(crystalId)) {
      return fail('INVALID_ID', 'Invalid crystal id.', buildSnapshot());
    }
    const crystal = inventory.get(crystalId);
    if (!crystal) {
      return fail('CRYSTAL_NOT_FOUND', `Crystal "${crystalId}" not found.`, buildSnapshot());
    }
    if (crystal.tuned) {
      return deepFreeze({
        ok: true,
        alreadyTuned: true,
        crystal: { ...crystal, slottedAt: getSlottedMap().get(crystal.id) ?? null },
        snapshot: buildSnapshot(),
      });
    }
    crystal.tuned = true;
    crystal.tuneCount += 1;
    const snapshot = notify();
    return deepFreeze({
      ok: true,
      alreadyTuned: false,
      crystal: { ...crystal, slottedAt: getSlottedMap().get(crystal.id) ?? null },
      snapshot,
    });
  }

  function slotColorCrystal(crystalId) {
    if (!isSafeKey(crystalId)) {
      return fail('INVALID_ID', 'Invalid crystal id.', buildSnapshot());
    }
    const crystal = inventory.get(crystalId);
    if (!crystal) {
      return fail('CRYSTAL_NOT_FOUND', `Crystal "${crystalId}" not found.`, buildSnapshot());
    }
    if (crystal.type !== 'color') {
      return fail('WRONG_CRYSTAL_TYPE', 'Only a color crystal can be placed in the color slot.', buildSnapshot());
    }
    if (!crystal.tuned) {
      return fail('UNTUNED_CRYSTAL', 'Crystal must be Force-tuned before slotting.', buildSnapshot());
    }
    if (colorSlotId === crystalId) {
      return deepFreeze({ ok: true, alreadySlotted: true, slot: 'color', crystalId, snapshot: buildSnapshot() });
    }
    const previousId = colorSlotId;
    colorSlotId = crystalId;
    const snapshot = notify();
    return deepFreeze({
      ok: true,
      alreadySlotted: false,
      slot: 'color',
      crystalId,
      previousId,
      snapshot,
    });
  }

  function slotPowerCrystal(slotIdx, crystalId) {
    if (!isFiniteNumber(slotIdx) || !Number.isInteger(slotIdx)) {
      return fail('INVALID_SLOT_INDEX', 'slotIdx must be a finite integer.', buildSnapshot());
    }
    if (slotIdx < 0 || slotIdx >= LIGHTSABER_LIMITS.maxPowerSlots) {
      return fail('INVALID_SLOT_INDEX', `slotIdx must be between 0 and ${LIGHTSABER_LIMITS.maxPowerSlots - 1}.`, buildSnapshot());
    }
    if (slotIdx >= hiltGen) {
      return fail(
        'SLOT_LOCKED_BY_GEN',
        `Power slot ${slotIdx} requires a Gen ${slotIdx + 1} or higher hilt.`,
        buildSnapshot(),
      );
    }
    if (!isSafeKey(crystalId)) {
      return fail('INVALID_ID', 'Invalid crystal id.', buildSnapshot());
    }
    const crystal = inventory.get(crystalId);
    if (!crystal) {
      return fail('CRYSTAL_NOT_FOUND', `Crystal "${crystalId}" not found.`, buildSnapshot());
    }
    if (crystal.type !== 'power' && crystal.type !== 'krayt_pearl') {
      return fail('WRONG_CRYSTAL_TYPE', 'Only power crystals or Krayt pearls fit in power slots.', buildSnapshot());
    }
    if (!crystal.tuned) {
      return fail('UNTUNED_CRYSTAL', 'Crystal must be Force-tuned before slotting.', buildSnapshot());
    }

    const existingIdx = powerSlots.indexOf(crystalId);
    if (existingIdx === slotIdx) {
      return deepFreeze({ ok: true, alreadySlotted: true, slot: slotIdx, crystalId, snapshot: buildSnapshot() });
    }
    if (existingIdx >= 0) {
      return fail(
        'CRYSTAL_ALREADY_SLOTTED',
        `Crystal "${crystalId}" is already slotted in slot ${existingIdx}.`,
        buildSnapshot(),
      );
    }

    const previousId = powerSlots[slotIdx];
    powerSlots[slotIdx] = crystalId;
    const snapshot = notify();
    return deepFreeze({
      ok: true,
      alreadySlotted: false,
      slot: slotIdx,
      crystalId,
      previousId,
      snapshot,
    });
  }

  function unslotCrystal(slotIdx) {
    if (slotIdx === 'color') {
      if (colorSlotId === null) {
        return deepFreeze({ ok: true, cleared: false, slot: 'color', crystalId: null, snapshot: buildSnapshot() });
      }
      const removed = colorSlotId;
      colorSlotId = null;
      const snapshot = notify();
      return deepFreeze({ ok: true, cleared: true, slot: 'color', crystalId: removed, snapshot });
    }

    if (!isFiniteNumber(slotIdx) || !Number.isInteger(slotIdx)) {
      return fail('INVALID_SLOT_INDEX', 'slotIdx must be "color" or an integer 0..4.', buildSnapshot());
    }
    if (slotIdx < 0 || slotIdx >= LIGHTSABER_LIMITS.maxPowerSlots) {
      return fail('INVALID_SLOT_INDEX', `slotIdx must be between 0 and ${LIGHTSABER_LIMITS.maxPowerSlots - 1}.`, buildSnapshot());
    }

    if (powerSlots[slotIdx] === null) {
      return deepFreeze({ ok: true, cleared: false, slot: slotIdx, crystalId: null, snapshot: buildSnapshot() });
    }

    const removed = powerSlots[slotIdx];
    powerSlots[slotIdx] = null;
    const snapshot = notify();
    return deepFreeze({ ok: true, cleared: true, slot: slotIdx, crystalId: removed, snapshot });
  }

  function computeStats() {
    return deepFreeze(buildStats());
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (subscribers.size >= LIGHTSABER_LIMITS.maxSubscribers) {
      return () => {};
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
    hiltKind = defaultHiltKind;
    hiltGen = defaultGen;
    colorSlotId = null;
    powerSlots = new Array(LIGHTSABER_LIMITS.maxPowerSlots).fill(null);
    inventory = new Map();
    nextCrystalSeq = 1;
    if (seedPresets) loadPresets();
    const snapshot = notify();
    return deepFreeze({ ok: true, snapshot });
  }

  return Object.freeze({
    selectHilt,
    addCrystal,
    tuneCrystal,
    slotColorCrystal,
    slotPowerCrystal,
    unslotCrystal,
    computeStats,
    getSnapshot,
    subscribe,
    reset,
  });
}

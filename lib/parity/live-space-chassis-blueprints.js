// Live JTL Reverse Engineering, Shipwright Chassis Blueprints & Part Comparison runtime.
// Pure, browser/Node-safe ESM module with zero external dependencies.
// Reuses existing SWG Source parity modules:
//   - ui-mediators-space-custom.js (ShipComponentModel, SWG_SHIP_LIMITS)
//   - object-baselines-ship.js     (SHIP_OBJECT_TAGS, SHIP_OBJECT_SCHEMAS)
//   - ui-mediators.js              (SAFE_KEY_RE)
//   - index.js                     (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import {
  PARITY_OBJECT_TAGS,
  getParityCoverageSummary,
} from './index.js';
import {
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
} from './object-baselines-ship.js';
import {
  SAFE_KEY_RE,
} from './ui-mediators.js';
import {
  ShipComponentModel,
  SWG_SHIP_LIMITS,
} from './ui-mediators-space-custom.js';

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'hasOwnProperty',
  'toString',
  'valueOf',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const SPACE_CHASSIS_BLUEPRINTS_LIMITS = Object.freeze({
  minReLevel: 1,
  maxReLevel: 10,
  maxReInputs: 12,
  maxParts: 128,
  maxHistory: 64,
  maxSubscribers: 32,
  maxTextLength: 80,
  maxCerts: 64,
});

export const RE_PART_KINDS = Object.freeze([
  'reactor',
  'engine',
  'shield',
  'armor',
  'capacitor',
  'booster',
  'weapon',
  'droid_interface',
]);

const PART_KIND_SET = new Set(RE_PART_KINDS);

// Canonical JTL Reverse Engineering level rules (levels 1..10).
// Required bit count = level + 1 (2 parts for L1 up to 11 parts for L10).
const RE_LEVEL_LIST = [];
for (let level = 1; level <= 10; level += 1) {
  RE_LEVEL_LIST.push(Object.freeze({
    level,
    label: `RE Level ${level}`,
    requiredBits: level + 1,
    bonusMultiplier: Number((1 + 0.03 * level).toFixed(4)),
    massReduction: Number((0.015 * level).toFixed(4)),
    drainReduction: Number((0.02 * level).toFixed(4)),
    refireReduction: Number((0.018 * level).toFixed(4)),
    synergyBonus: Number((0.005 * level).toFixed(4)),
  }));
}

export const RE_LEVEL_REQUIREMENTS = Object.freeze(RE_LEVEL_LIST);
const RE_LEVEL_MAP = new Map(RE_LEVEL_REQUIREMENTS.map((entry) => [entry.level, entry]));

// Stat comparison metadata. `direction: 'lower'` means smaller values are better.
export const PART_STAT_DEFS = Object.freeze([
  Object.freeze({ key: 'mass', label: 'Mass', unit: 'kg', direction: 'lower', reMode: 'reduce_mass', decimals: 1 }),
  Object.freeze({ key: 'energyDrain', label: 'Energy Drain', unit: 'MW', direction: 'lower', reMode: 'reduce_drain', decimals: 1 }),
  Object.freeze({ key: 'energyGeneration', label: 'Reactor Output', unit: 'MW', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'armor', label: 'Armor Current', unit: 'HP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'maxArmor', label: 'Armor Max', unit: 'HP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'hitpoints', label: 'Component HP', unit: 'HP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'maxHitpoints', label: 'Component Max HP', unit: 'HP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'shieldFront', label: 'Front Shield', unit: 'SP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'shieldBack', label: 'Rear Shield', unit: 'SP', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'shieldRecharge', label: 'Shield Recharge', unit: 'SP/s', direction: 'higher', reMode: 'boost', decimals: 2 }),
  Object.freeze({ key: 'engineSpeed', label: 'Top Speed', unit: 'm/s', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'engineAccel', label: 'Acceleration', unit: 'm/s2', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'capacitorMax', label: 'Capacitor Max', unit: 'EU', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'capacitorRecharge', label: 'Capacitor Recharge', unit: 'EU/s', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'boosterMax', label: 'Booster Energy', unit: 'BU', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'boosterSpeed', label: 'Booster Speed', unit: 'm/s', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'damageMin', label: 'Damage Min', unit: 'dmg', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'damageMax', label: 'Damage Max', unit: 'dmg', direction: 'higher', reMode: 'boost', decimals: 1 }),
  Object.freeze({ key: 'vsShields', label: 'vs Shields', unit: 'x', direction: 'higher', reMode: 'boost', decimals: 3 }),
  Object.freeze({ key: 'vsArmor', label: 'vs Armor', unit: 'x', direction: 'higher', reMode: 'boost', decimals: 3 }),
  Object.freeze({ key: 'energyPerShot', label: 'Energy/Shot', unit: 'EU', direction: 'lower', reMode: 'reduce_drain', decimals: 1 }),
  Object.freeze({ key: 'refireRate', label: 'Refire Rate', unit: 's', direction: 'lower', reMode: 'reduce_refire', decimals: 3 }),
]);

const PART_STAT_KEYS = Object.freeze(PART_STAT_DEFS.map((d) => d.key));
const RE_BEST_WEIGHT = 0.75;
const RE_MEAN_WEIGHT = 0.25;

// Shipwright chassis blueprint catalog (classic SWG Source JTL hulls).
export const CHASSIS_BLUEPRINTS = Object.freeze([
  Object.freeze({
    id: 'bp_xwing',
    name: 'T-65 X-Wing Chassis',
    chassisKey: 'xwing_chassis',
    category: 'fighter',
    tier: 3,
    complexity: 28,
    xpReward: 1450,
    maxMass: 100_000,
    reactorOutput: 12_000,
    baseHull: 1_500,
    baseArmor: 1_200,
    baseShieldFront: 400,
    baseShieldBack: 300,
    baseSpeed: 85,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
    requiredCerts: Object.freeze([
      Object.freeze({ id: 'cert_trader_engineering_1', label: 'Trader: Engineering I', category: 'engineering' }),
      Object.freeze({ id: 'cert_trader_engineering_chassis_2', label: 'Trader: Engineering Chassis II', category: 'engineering' }),
      Object.freeze({ id: 'cert_pilot_rebel_t3', label: 'Alliance Starfighter III', category: 'pilot' }),
    ]),
    materials: Object.freeze([
      Object.freeze({ id: 'mat_steel', name: 'Reinforced Duralloy Steel', category: 'steel', quantity: 2600, statWeights: Object.freeze({ OQ: 0.5, SR: 0.3, UT: 0.2 }) }),
      Object.freeze({ id: 'mat_aluminum', name: 'Aerospace Aluminum', category: 'aluminum', quantity: 1400, statWeights: Object.freeze({ OQ: 0.6, MA: 0.4 }) }),
      Object.freeze({ id: 'mat_copper', name: 'Conductive Copper', category: 'copper', quantity: 650, statWeights: Object.freeze({ OQ: 0.4, CD: 0.6 }) }),
      Object.freeze({ id: 'mat_armor_core', name: 'Micro-Composite Frame Core', category: 'component', quantity: 1, statWeights: Object.freeze({ OQ: 0.5, SR: 0.5 }) }),
    ]),
  }),
  Object.freeze({
    id: 'bp_tie_interceptor',
    name: 'TIE/IN Interceptor Chassis',
    chassisKey: 'tie_interceptor_chassis',
    category: 'fighter',
    tier: 3,
    complexity: 26,
    xpReward: 1380,
    maxMass: 80_000,
    reactorOutput: 10_500,
    baseHull: 950,
    baseArmor: 700,
    baseShieldFront: 150,
    baseShieldBack: 150,
    baseSpeed: 105,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
    requiredCerts: Object.freeze([
      Object.freeze({ id: 'cert_trader_engineering_1', label: 'Trader: Engineering I', category: 'engineering' }),
      Object.freeze({ id: 'cert_trader_engineering_chassis_2', label: 'Trader: Engineering Chassis II', category: 'engineering' }),
      Object.freeze({ id: 'cert_pilot_imperial_t3', label: 'Imperial Navy III', category: 'pilot' }),
    ]),
    materials: Object.freeze([
      Object.freeze({ id: 'mat_steel', name: 'High-Tensile Imperial Steel', category: 'steel', quantity: 2100, statWeights: Object.freeze({ OQ: 0.5, SR: 0.3, MA: 0.2 }) }),
      Object.freeze({ id: 'mat_aluminum', name: 'Ultralight Wing Aluminum', category: 'aluminum', quantity: 1800, statWeights: Object.freeze({ OQ: 0.7, MA: 0.3 }) }),
      Object.freeze({ id: 'mat_solar_panel', name: 'Twin Ion Solar Struts', category: 'component', quantity: 2, statWeights: Object.freeze({ OQ: 0.5, CD: 0.5 }) }),
    ]),
  }),
  Object.freeze({
    id: 'bp_z95',
    name: 'Z-95 Headhunter Chassis',
    chassisKey: 'z95_chassis',
    category: 'fighter',
    tier: 1,
    complexity: 18,
    xpReward: 720,
    maxMass: 75_000,
    reactorOutput: 9_000,
    baseHull: 1_050,
    baseArmor: 850,
    baseShieldFront: 260,
    baseShieldBack: 220,
    baseSpeed: 80,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster',
      'weapon_0', 'weapon_1',
    ]),
    requiredCerts: Object.freeze([
      Object.freeze({ id: 'cert_trader_engineering_1', label: 'Trader: Engineering I', category: 'engineering' }),
      Object.freeze({ id: 'cert_pilot_novice', label: 'Novice Starfighter Pilot', category: 'pilot' }),
    ]),
    materials: Object.freeze([
      Object.freeze({ id: 'mat_steel', name: 'Carbonate Steel', category: 'steel', quantity: 1500, statWeights: Object.freeze({ OQ: 0.6, SR: 0.4 }) }),
      Object.freeze({ id: 'mat_aluminum', name: 'Chromium Aluminum', category: 'aluminum', quantity: 900, statWeights: Object.freeze({ OQ: 0.5, MA: 0.5 }) }),
      Object.freeze({ id: 'mat_copper', name: 'Wiring Copper', category: 'copper', quantity: 350, statWeights: Object.freeze({ OQ: 0.5, CD: 0.5 }) }),
    ]),
  }),
  Object.freeze({
    id: 'bp_yt1300',
    name: 'YT-1300 Light Freighter Chassis',
    chassisKey: 'yt1300_chassis',
    category: 'freighter',
    tier: 4,
    complexity: 38,
    xpReward: 2600,
    maxMass: 220_000,
    reactorOutput: 22_000,
    baseHull: 4_200,
    baseArmor: 3_100,
    baseShieldFront: 1_100,
    baseShieldBack: 950,
    baseSpeed: 68,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'shield_1', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface', 'cargo_hold',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
    requiredCerts: Object.freeze([
      Object.freeze({ id: 'cert_trader_engineering_1', label: 'Trader: Engineering I', category: 'engineering' }),
      Object.freeze({ id: 'cert_trader_engineering_master', label: 'Master Trader: Engineering', category: 'engineering' }),
      Object.freeze({ id: 'cert_pilot_freighter', label: 'Multi-Crew Freighter Pilot', category: 'pilot' }),
    ]),
    materials: Object.freeze([
      Object.freeze({ id: 'mat_steel', name: 'Heavy Hull Steel', category: 'steel', quantity: 6200, statWeights: Object.freeze({ OQ: 0.45, SR: 0.35, UT: 0.2 }) }),
      Object.freeze({ id: 'mat_aluminum', name: 'Bulkhead Aluminum', category: 'aluminum', quantity: 3800, statWeights: Object.freeze({ OQ: 0.5, MA: 0.5 }) }),
      Object.freeze({ id: 'mat_copper', name: 'Relay Conduit Copper', category: 'copper', quantity: 1450, statWeights: Object.freeze({ OQ: 0.35, CD: 0.65 }) }),
      Object.freeze({ id: 'mat_hull_plate', name: 'Reinforced Ribbing Assembly', category: 'component', quantity: 3, statWeights: Object.freeze({ OQ: 0.5, SR: 0.5 }) }),
    ]),
  }),
  Object.freeze({
    id: 'bp_rihkxyrk',
    name: 'Rihkxyrk Assault Fighter Chassis',
    chassisKey: 'rihkxyrk_chassis',
    category: 'heavy_fighter',
    tier: 4,
    complexity: 34,
    xpReward: 2150,
    maxMass: 135_000,
    reactorOutput: 15_500,
    baseHull: 2_300,
    baseArmor: 1_800,
    baseShieldFront: 650,
    baseShieldBack: 500,
    baseSpeed: 78,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3', 'weapon_4',
    ]),
    requiredCerts: Object.freeze([
      Object.freeze({ id: 'cert_trader_engineering_1', label: 'Trader: Engineering I', category: 'engineering' }),
      Object.freeze({ id: 'cert_trader_engineering_chassis_3', label: 'Trader: Engineering Chassis III', category: 'engineering' }),
      Object.freeze({ id: 'cert_pilot_heavy_t4', label: 'Freelancer Assault IV', category: 'pilot' }),
    ]),
    materials: Object.freeze([
      Object.freeze({ id: 'mat_steel', name: 'Kessel Alloy Steel', category: 'steel', quantity: 3600, statWeights: Object.freeze({ OQ: 0.55, SR: 0.45 }) }),
      Object.freeze({ id: 'mat_aluminum', name: 'Vane Titanium-Aluminum', category: 'aluminum', quantity: 2200, statWeights: Object.freeze({ OQ: 0.6, MA: 0.4 }) }),
      Object.freeze({ id: 'mat_copper', name: 'Weapon Bus Copper', category: 'copper', quantity: 900, statWeights: Object.freeze({ OQ: 0.3, CD: 0.7 }) }),
      Object.freeze({ id: 'mat_weapon_mount', name: 'Hardpoint Gimbal Frame', category: 'component', quantity: 2, statWeights: Object.freeze({ OQ: 0.5, UT: 0.5 }) }),
    ]),
  }),
]);

export const DEFAULT_PLAYER_CERTS = Object.freeze([
  'cert_trader_engineering_1',
  'cert_pilot_novice',
]);

// Curated starter parts covering weapons, engines, reactors, shields, and armor.
export const DEFAULT_SEED_PARTS = Object.freeze([
  Object.freeze({
    id: 'wpn_borstel_a',
    name: 'Borstel Heavy Blaster Mk I',
    kind: 'weapon',
    reLevel: 1,
    maker: 'Corellia Arms',
    mass: 3200,
    energyDrain: 1450,
    armor: 520,
    maxArmor: 520,
    hitpoints: 600,
    maxHitpoints: 600,
    damageMin: 185,
    damageMax: 295,
    vsShields: 0.85,
    vsArmor: 0.62,
    energyPerShot: 42,
    refireRate: 0.48,
  }),
  Object.freeze({
    id: 'wpn_borstel_b',
    name: 'Borstel Heavy Blaster Mk II',
    kind: 'weapon',
    reLevel: 1,
    maker: 'Rendili Foundry',
    mass: 3050,
    energyDrain: 1380,
    armor: 540,
    maxArmor: 540,
    hitpoints: 620,
    maxHitpoints: 620,
    damageMin: 205,
    damageMax: 320,
    vsShields: 0.9,
    vsArmor: 0.68,
    energyPerShot: 39,
    refireRate: 0.44,
  }),
  Object.freeze({
    id: 'wpn_slayn_a',
    name: 'Slayn Ion Cannon',
    kind: 'weapon',
    reLevel: 2,
    maker: 'SoroSuub Works',
    mass: 4100,
    energyDrain: 1820,
    armor: 640,
    maxArmor: 640,
    hitpoints: 720,
    maxHitpoints: 720,
    damageMin: 240,
    damageMax: 375,
    vsShields: 1.15,
    vsArmor: 0.48,
    energyPerShot: 55,
    refireRate: 0.56,
  }),
  Object.freeze({
    id: 'eng_novaldex_1',
    name: 'Novaldex Drive Alpha',
    kind: 'engine',
    reLevel: 1,
    maker: 'Novaldex Corp',
    mass: 7800,
    energyDrain: 2400,
    armor: 750,
    maxArmor: 750,
    hitpoints: 850,
    maxHitpoints: 850,
    engineSpeed: 96,
    engineAccel: 52,
  }),
  Object.freeze({
    id: 'eng_incom_2',
    name: 'Incom Fusial Thrust',
    kind: 'engine',
    reLevel: 2,
    maker: 'Incom Yards',
    mass: 7400,
    energyDrain: 2250,
    armor: 820,
    maxArmor: 820,
    hitpoints: 910,
    maxHitpoints: 910,
    engineSpeed: 108,
    engineAccel: 61,
  }),
  Object.freeze({
    id: 'rct_kuati_1',
    name: 'Kuati Micro-Reactor',
    kind: 'reactor',
    reLevel: 1,
    maker: 'Kuat Drive',
    mass: 11200,
    energyDrain: 0,
    energyGeneration: 14500,
    armor: 900,
    maxArmor: 900,
    hitpoints: 1050,
    maxHitpoints: 1050,
  }),
  Object.freeze({
    id: 'shd_chempat_1',
    name: 'Chempat Deflector Array',
    kind: 'shield',
    reLevel: 1,
    maker: 'Chempat Labs',
    mass: 6900,
    energyDrain: 2800,
    armor: 720,
    maxArmor: 720,
    hitpoints: 840,
    maxHitpoints: 840,
    shieldFront: 950,
    shieldBack: 820,
    shieldRecharge: 24,
  }),
  Object.freeze({
    id: 'arm_duralloy_1',
    name: 'Duralloy Hull Plating',
    kind: 'armor',
    reLevel: 1,
    maker: 'Corellia Steel',
    mass: 8500,
    energyDrain: 0,
    armor: 1450,
    maxArmor: 1450,
    hitpoints: 1650,
    maxHitpoints: 1650,
  }),
]);

// Extract canonical metadata from existing SHIP baseline schemas.
const SHIP_WIRE_TAG = SHIP_OBJECT_TAGS.SHIP;
const SHIP_SCHEMA_PACKAGES = SHIP_OBJECT_SCHEMAS.SHIP;
const SHIP_PACKAGE_FIELD_COUNTS = Object.freeze(
  Object.fromEntries(
    Object.entries(SHIP_SCHEMA_PACKAGES).map(([pkgId, fields]) => [pkgId, fields.length]),
  ),
);
const SHIP_COMPONENT_FIELD_NAMES = Object.freeze(
  SHIP_SCHEMA_PACKAGES[1]
    .map((f) => f.name)
    .filter((name) => name.startsWith('component') || name.startsWith('weapon'))
    .concat(
      SHIP_SCHEMA_PACKAGES[3]
        .map((f) => f.name)
        .filter((name) => name.startsWith('component') || name.startsWith('shield')),
    ),
);
const PARITY_REGISTERED_SHIP = PARITY_OBJECT_TAGS.includes(SHIP_WIRE_TAG);
const PARITY_COVERAGE = getParityCoverageSummary();

const SCHEMA_META = Object.freeze({
  shipWireTag: SHIP_WIRE_TAG,
  parityRegistered: PARITY_REGISTERED_SHIP,
  parityObjectTagCount: PARITY_COVERAGE.objectTags,
  maxShipSlots: SWG_SHIP_LIMITS.maxSlots,
  packageFieldCounts: SHIP_PACKAGE_FIELD_COUNTS,
  componentFieldNames: SHIP_COMPONENT_FIELD_NAMES,
});

function isSafeKey(value) {
  return (
    typeof value === 'string' &&
    SAFE_KEY_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function sanitizeText(input, maxLength = SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxTextLength) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'boolean') {
    return '';
  }
  const raw = String(input);
  if (!raw) return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 80;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) deepFreeze(value[i], seen);
    return Object.freeze(value);
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function parseFiniteNonNeg(raw, fieldName) {
  if (raw === undefined || raw === null) return { ok: true, value: 0 };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return { ok: false, code: 'invalid_number', error: `Stat "${fieldName}" must be a finite non-negative number.` };
  }
  return { ok: true, value: raw };
}

function normalizePart(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'invalid_part', error: 'Part must be a plain object.' };
  }
  if (hasForbiddenOwnKey(raw)) {
    return { ok: false, code: 'forbidden_key', error: 'Prototype-polluting keys are not allowed.' };
  }
  if (!isSafeKey(raw.id)) {
    return { ok: false, code: 'invalid_part_id', error: 'Part id must match SAFE_KEY_RE and not be a reserved key.' };
  }
  const kind = typeof raw.kind === 'string' ? raw.kind.trim().toLowerCase() : '';
  if (!PART_KIND_SET.has(kind)) {
    return { ok: false, code: 'invalid_part_kind', error: `Unsupported part kind "${sanitizeText(raw.kind, 24)}".` };
  }
  const reLevelRaw = raw.reLevel === undefined ? 1 : raw.reLevel;
  if (
    typeof reLevelRaw !== 'number' ||
    !Number.isInteger(reLevelRaw) ||
    reLevelRaw < SPACE_CHASSIS_BLUEPRINTS_LIMITS.minReLevel ||
    reLevelRaw > SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxReLevel
  ) {
    return { ok: false, code: 'invalid_re_level', error: 'Part reLevel must be an integer between 1 and 10.' };
  }

  const stats = {};
  for (const def of PART_STAT_DEFS) {
    const parsed = parseFiniteNonNeg(raw[def.key], def.key);
    if (!parsed.ok) return parsed;
    stats[def.key] = roundTo(parsed.value, def.decimals);
  }
  // Ensure maxArmor/maxHitpoints are at least current when omitted.
  if (raw.maxArmor === undefined && stats.armor > 0) stats.maxArmor = stats.armor;
  if (raw.maxHitpoints === undefined && stats.hitpoints > 0) stats.maxHitpoints = stats.hitpoints;

  const sourceInputIds = Array.isArray(raw.sourceInputIds)
    ? raw.sourceInputIds.filter((x) => isSafeKey(x)).slice(0, SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxReInputs)
    : [];

  return {
    ok: true,
    part: deepFreeze({
      id: raw.id,
      name: sanitizeText(raw.name ?? raw.id, 64) || raw.id,
      kind,
      reLevel: reLevelRaw,
      maker: sanitizeText(raw.maker ?? 'Unknown', 48) || 'Unknown',
      isReOutput: Boolean(raw.isReOutput),
      sourceInputIds,
      ...stats,
    }),
  };
}

function getReRequirement(level) {
  return RE_LEVEL_MAP.get(level) ?? null;
}

/**
 * Pure deterministic JTL Reverse Engineering preview calculation.
 * Formula for each stat across selected input parts:
 *   - Higher-is-better: (best * 0.75 + mean * 0.25) * bonusMultiplier * synergyFactor
 *   - Lower-is-better mass: (best * 0.75 + mean * 0.25) * (1 - massReduction)
 *   - Lower-is-better drain/energyPerShot: (best * 0.75 + mean * 0.25) * (1 - drainReduction)
 *   - Lower-is-better refireRate: (best * 0.75 + mean * 0.25) * (1 - refireReduction)
 * Zero-valued stats remain 0 so irrelevant stats (e.g. engineSpeed on a weapon) stay clean.
 */
export function computeRePreview(selectedParts, targetLevel) {
  if (
    typeof targetLevel !== 'number' ||
    !Number.isInteger(targetLevel) ||
    !RE_LEVEL_MAP.has(targetLevel)
  ) {
    return deepFreeze({
      ok: false,
      canCommit: false,
      level: null,
      requiredBits: 0,
      selectedCount: 0,
      bitMatch: 'invalid_level',
      kind: null,
      kindMatch: false,
      allLevelsMatch: false,
      errors: [{ code: 'invalid_re_level', message: 'RE level must be an integer between 1 and 10.' }],
      formulaMeta: null,
      output: null,
    });
  }

  const req = getReRequirement(targetLevel);
  const parts = Array.isArray(selectedParts) ? selectedParts.filter(Boolean) : [];
  const selectedCount = parts.length;
  const errors = [];

  let bitMatch = 'exact';
  if (selectedCount === 0) {
    bitMatch = 'empty';
    errors.push({ code: 'empty_inputs', message: `Select ${req.requiredBits} parts to reverse engineer Level ${targetLevel}.` });
  } else if (selectedCount < req.requiredBits) {
    bitMatch = 'insufficient';
    errors.push({
      code: 'insufficient_bits',
      message: `RE Level ${targetLevel} requires ${req.requiredBits} bits (${selectedCount} selected).`,
    });
  } else if (selectedCount > req.requiredBits) {
    bitMatch = 'excess';
    errors.push({
      code: 'excess_bits',
      message: `RE Level ${targetLevel} requires exactly ${req.requiredBits} bits (${selectedCount} selected).`,
    });
  }

  const distinctKinds = [...new Set(parts.map((p) => p.kind))];
  const kindMatch = distinctKinds.length <= 1;
  const primaryKind = distinctKinds.length === 1 ? distinctKinds[0] : null;
  if (selectedCount > 0 && !kindMatch) {
    errors.push({
      code: 'kind_mismatch',
      message: `All RE input parts must share one kind (found: ${distinctKinds.join(', ')}).`,
    });
  }

  const allLevelsMatch = selectedCount > 0 && parts.every((p) => p.reLevel === targetLevel);
  const synergyFactor = allLevelsMatch ? 1 + req.synergyBonus : 1;

  const formulaMeta = {
    bestWeight: RE_BEST_WEIGHT,
    meanWeight: RE_MEAN_WEIGHT,
    bonusMultiplier: req.bonusMultiplier,
    massReduction: req.massReduction,
    drainReduction: req.drainReduction,
    refireReduction: req.refireReduction,
    synergyBonusApplied: allLevelsMatch ? req.synergyBonus : 0,
  };

  const canCommit = bitMatch === 'exact' && kindMatch && selectedCount === req.requiredBits;
  let output = null;

  if (selectedCount > 0 && kindMatch && primaryKind) {
    const outStats = {};
    for (const def of PART_STAT_DEFS) {
      const vals = parts.map((p) => (Number.isFinite(p[def.key]) ? p[def.key] : 0));
      const allZero = vals.every((v) => v === 0);
      if (allZero) {
        outStats[def.key] = 0;
        continue;
      }
      const positiveVals = def.direction === 'lower' ? vals.filter((v) => v > 0) : vals;
      if (positiveVals.length === 0) {
        outStats[def.key] = 0;
        continue;
      }
      const mean = positiveVals.reduce((sum, v) => sum + v, 0) / positiveVals.length;
      if (def.direction === 'lower') {
        const best = Math.min(...positiveVals);
        const blended = best * RE_BEST_WEIGHT + mean * RE_MEAN_WEIGHT;
        const reduction = def.reMode === 'reduce_mass'
          ? req.massReduction
          : def.reMode === 'reduce_refire'
            ? req.refireReduction
            : req.drainReduction;
        outStats[def.key] = roundTo(Math.max(0, blended * (1 - reduction)), def.decimals);
      } else {
        const best = Math.max(...positiveVals);
        const blended = best * RE_BEST_WEIGHT + mean * RE_MEAN_WEIGHT;
        outStats[def.key] = roundTo(blended * req.bonusMultiplier * synergyFactor, def.decimals);
      }
    }

    output = {
      name: `RE L${targetLevel} ${primaryKind.replace(/_/g, ' ')}`,
      kind: primaryKind,
      reLevel: targetLevel,
      isReOutput: true,
      sourceInputIds: parts.map((p) => p.id),
      ...outStats,
    };
  }

  return deepFreeze({
    ok: canCommit,
    canCommit,
    level: targetLevel,
    requiredBits: req.requiredBits,
    selectedCount,
    bitMatch,
    kind: primaryKind,
    kindMatch,
    allLevelsMatch,
    errors,
    formulaMeta,
    output,
  });
}

function evaluatePartOnBlueprint(part, blueprint) {
  if (!part || !blueprint) return null;
  const model = new ShipComponentModel({
    chassisKey: blueprint.chassisKey,
    maxMass: blueprint.maxMass,
    reactorOutput: blueprint.reactorOutput,
  });
  const slotKey = PART_KIND_SET.has(part.kind) ? part.kind : 'generic';
  model.defineSlot(slotKey, { kind: slotKey, allowed: true });
  model.installComponent(slotKey, {
    key: part.id,
    name: part.name,
    mass: part.mass,
    energyDrain: part.energyDrain,
    energyGeneration: part.energyGeneration,
    armor: part.armor,
    maxArmor: part.maxArmor,
    hitpoints: part.hitpoints,
    maxHitpoints: part.maxHitpoints,
  });
  const balance = model.getBalance();
  return {
    chassisKey: balance.chassisKey,
    totalMass: balance.totalMass,
    maxMass: balance.maxMass,
    massRatio: roundTo(balance.massRatio, 4),
    massOverload: balance.massOverload,
    totalEnergyDrain: balance.totalEnergyDrain,
    reactorGeneration: balance.reactorGeneration,
    surplusEnergy: balance.surplusEnergy,
    reactorRatio: roundTo(balance.reactorRatio, 4),
    reactorOverload: balance.reactorOverload,
  };
}

/**
 * Pure deterministic comparison of two ship components.
 */
export function compareParts(partA, partB, blueprint = null) {
  if (!partA || !partB) {
    return deepFreeze({
      ok: false,
      idA: partA?.id ?? null,
      idB: partB?.id ?? null,
      sameKind: false,
      diffs: [],
      summary: { aWins: 0, bWins: 0, ties: 0 },
      fitA: null,
      fitB: null,
    });
  }
  const diffs = [];
  let aWins = 0;
  let bWins = 0;
  let ties = 0;

  for (const def of PART_STAT_DEFS) {
    const a = Number.isFinite(partA[def.key]) ? partA[def.key] : 0;
    const b = Number.isFinite(partB[def.key]) ? partB[def.key] : 0;
    if (a === 0 && b === 0) continue;
    const delta = roundTo(b - a, def.decimals);
    const pct = a !== 0 ? roundTo(((b - a) / Math.abs(a)) * 100, 1) : null;
    let better = 'tie';
    if (delta !== 0) {
      if (def.direction === 'higher') {
        better = b > a ? 'b' : 'a';
      } else {
        better = b < a ? 'b' : 'a';
      }
    }
    if (better === 'a') aWins += 1;
    else if (better === 'b') bWins += 1;
    else ties += 1;

    diffs.push({
      key: def.key,
      label: def.label,
      unit: def.unit,
      direction: def.direction,
      a,
      b,
      delta,
      sign: delta > 0 ? '+' : delta < 0 ? '-' : '0',
      pct,
      better,
      decimals: def.decimals,
    });
  }

  return deepFreeze({
    ok: true,
    idA: partA.id,
    idB: partB.id,
    nameA: partA.name,
    nameB: partB.name,
    kindA: partA.kind,
    kindB: partB.kind,
    sameKind: partA.kind === partB.kind,
    diffs,
    summary: { aWins, bWins, ties },
    fitA: blueprint ? evaluatePartOnBlueprint(partA, blueprint) : null,
    fitB: blueprint ? evaluatePartOnBlueprint(partB, blueprint) : null,
  });
}

export function validateChassisBlueprint(blueprint, playerCertIds = []) {
  if (!blueprint) {
    return deepFreeze({ ok: false, hasAllCerts: false, missingCerts: [], metCerts: [] });
  }
  const certSet = new Set(Array.isArray(playerCertIds) ? playerCertIds.filter((c) => isSafeKey(c)) : []);
  const metCerts = [];
  const missingCerts = [];
  for (const cert of blueprint.requiredCerts) {
    if (certSet.has(cert.id)) metCerts.push(cert);
    else missingCerts.push(cert);
  }
  return deepFreeze({
    ok: true,
    blueprintId: blueprint.id,
    hasAllCerts: missingCerts.length === 0,
    metCerts,
    missingCerts,
    totalMaterials: blueprint.materials.reduce((sum, m) => sum + m.quantity, 0),
    slotCount: blueprint.allowedSlots.length,
  });
}

export function createSpaceChassisBlueprintsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxParts = Number.isInteger(options.maxParts) && options.maxParts > 0
    ? Math.min(options.maxParts, SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxParts)
    : SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxParts;
  const maxReInputs = Number.isInteger(options.maxReInputs) && options.maxReInputs > 0
    ? Math.min(options.maxReInputs, SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxReInputs)
    : SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxReInputs;

  const blueprintList = CHASSIS_BLUEPRINTS;
  const blueprintMap = new Map(blueprintList.map((bp) => [bp.id, bp]));

  const defaultBlueprintId = isSafeKey(options.blueprintId) && blueprintMap.has(options.blueprintId)
    ? options.blueprintId
    : blueprintList[0].id;

  const defaultReLevel = Number.isInteger(options.reLevel) && RE_LEVEL_MAP.has(options.reLevel)
    ? options.reLevel
    : 1;

  const playerCerts = deepFreeze(
    Array.isArray(options.playerCerts)
      ? options.playerCerts.filter((c) => isSafeKey(c)).slice(0, SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxCerts)
      : [...DEFAULT_PLAYER_CERTS],
  );

  const initialSeedList = (() => {
    if (Array.isArray(options.seedParts)) return options.seedParts;
    if (Array.isArray(options.initialParts)) return options.initialParts;
    if (options.includeDefaults === false) return [];
    return DEFAULT_SEED_PARTS;
  })();

  const partsMap = new Map();
  let reInputIds = [];
  let reLevel = defaultReLevel;
  let selectedBlueprintId = defaultBlueprintId;
  let compareIdA = null;
  let compareIdB = null;
  let history = [];
  let combineSeq = 0;
  let mutationSeq = 0;
  let rejectedCount = 0;
  const subscribers = new Set();

  function loadInitialState() {
    partsMap.clear();
    for (const raw of initialSeedList) {
      if (partsMap.size >= maxParts) break;
      const norm = normalizePart(raw);
      if (norm.ok && !partsMap.has(norm.part.id)) {
        partsMap.set(norm.part.id, norm.part);
      }
    }
    reInputIds = [];
    reLevel = defaultReLevel;
    selectedBlueprintId = defaultBlueprintId;
    const ids = [...partsMap.keys()];
    compareIdA = ids[0] ?? null;
    compareIdB = ids[1] ?? ids[0] ?? null;
    history = [];
    combineSeq = 0;
    mutationSeq = 0;
    rejectedCount = 0;
  }

  loadInitialState();

  function buildSnapshot() {
    const parts = [...partsMap.values()];
    const selectedParts = reInputIds.map((id) => partsMap.get(id)).filter(Boolean);
    const rePreview = computeRePreview(selectedParts, reLevel);
    const activeBlueprint = blueprintMap.get(selectedBlueprintId) ?? blueprintList[0];
    const certStatus = validateChassisBlueprint(activeBlueprint, playerCerts);
    const partA = compareIdA ? partsMap.get(compareIdA) ?? null : null;
    const partB = compareIdB ? partsMap.get(compareIdB) ?? null : null;
    const compare = compareParts(partA, partB, activeBlueprint);

    return deepFreeze({
      seq: mutationSeq,
      parts,
      partCount: parts.length,
      maxParts,
      re: {
        level: reLevel,
        requirement: getReRequirement(reLevel),
        levels: RE_LEVEL_REQUIREMENTS,
        inputIds: [...reInputIds],
        maxInputs: maxReInputs,
        preview: rePreview,
        history: [...history],
        totalCombines: combineSeq,
      },
      compare,
      selectedCompareIds: { a: compareIdA, b: compareIdB },
      blueprints: {
        list: blueprintList,
        selectedId: selectedBlueprintId,
        selected: activeBlueprint,
        validation: certStatus,
        playerCerts,
      },
      schema: SCHEMA_META,
      stats: {
        rejectedOps: rejectedCount,
        totalCombines: combineSeq,
      },
    });
  }

  function notify() {
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      fn(snap);
    }
    return snap;
  }

  function addPart(part) {
    const norm = normalizePart(part);
    if (!norm.ok) {
      rejectedCount += 1;
      return fail(norm.code, norm.error);
    }
    if (!partsMap.has(norm.part.id) && partsMap.size >= maxParts) {
      rejectedCount += 1;
      return fail('parts_limit_reached', `Cannot exceed max parts limit (${maxParts}).`);
    }
    partsMap.set(norm.part.id, norm.part);
    if (compareIdA === null) compareIdA = norm.part.id;
    else if (compareIdB === null) compareIdB = norm.part.id;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ part: norm.part, snapshot });
  }

  function removePart(id) {
    if (!isSafeKey(id)) {
      rejectedCount += 1;
      return fail('invalid_part_id', 'Invalid part id.');
    }
    if (!partsMap.has(id)) {
      rejectedCount += 1;
      return fail('unknown_part', 'Part not found.');
    }
    partsMap.delete(id);
    reInputIds = reInputIds.filter((x) => x !== id);
    const remaining = [...partsMap.keys()];
    if (compareIdA === id) compareIdA = remaining[0] ?? null;
    if (compareIdB === id) compareIdB = remaining.find((k) => k !== compareIdA) ?? remaining[0] ?? null;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ removedId: id, snapshot });
  }

  function toggleReInput(id) {
    if (!isSafeKey(id)) {
      rejectedCount += 1;
      return fail('invalid_part_id', 'Invalid part id.');
    }
    if (!partsMap.has(id)) {
      rejectedCount += 1;
      return fail('unknown_part', 'Part not found.');
    }
    const idx = reInputIds.indexOf(id);
    let selected;
    if (idx >= 0) {
      reInputIds.splice(idx, 1);
      selected = false;
    } else {
      if (reInputIds.length >= maxReInputs) {
        rejectedCount += 1;
        return fail('re_input_limit_reached', `Cannot select more than ${maxReInputs} RE input parts.`);
      }
      reInputIds.push(id);
      selected = true;
    }
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ id, selected, inputIds: [...reInputIds], snapshot });
  }

  function setReLevel(level) {
    if (typeof level !== 'number' || !Number.isInteger(level) || !RE_LEVEL_MAP.has(level)) {
      rejectedCount += 1;
      return fail('invalid_re_level', 'RE level must be an integer between 1 and 10.');
    }
    reLevel = level;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ level: reLevel, requirement: getReRequirement(reLevel), snapshot });
  }

  function previewReOutput() {
    const selectedParts = reInputIds.map((id) => partsMap.get(id)).filter(Boolean);
    return computeRePreview(selectedParts, reLevel);
  }

  function commitReCombine() {
    const preview = previewReOutput();
    if (!preview.canCommit || !preview.output) {
      rejectedCount += 1;
      const firstErr = preview.errors[0] ?? { code: 'invalid_re_combine', message: 'RE combine requirements not met.' };
      return fail(firstErr.code, firstErr.message, { preview });
    }
    const consumedIds = [...reInputIds];
    combineSeq += 1;
    const outId = `re_l${reLevel}_${preview.kind}_${combineSeq}`;
    const norm = normalizePart({
      ...preview.output,
      id: outId,
      name: `RE L${reLevel} ${preview.kind.replace(/_/g, ' ')} #${combineSeq}`,
      maker: 'RE Workbench',
      isReOutput: true,
      sourceInputIds: consumedIds,
    });
    if (!norm.ok) {
      rejectedCount += 1;
      return fail(norm.code, norm.error);
    }

    for (const cid of consumedIds) partsMap.delete(cid);
    partsMap.set(norm.part.id, norm.part);
    reInputIds = [];
    compareIdB = norm.part.id;
    if (!compareIdA || !partsMap.has(compareIdA)) {
      compareIdA = [...partsMap.keys()][0] ?? norm.part.id;
    }

    const entry = {
      seq: combineSeq,
      outputId: norm.part.id,
      outputName: norm.part.name,
      kind: norm.part.kind,
      level: reLevel,
      consumedIds,
    };
    history.unshift(entry);
    if (history.length > SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxHistory) {
      history.length = SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxHistory;
    }

    mutationSeq += 1;
    const snapshot = notify();
    return ok({ part: norm.part, consumedIds, entry, snapshot });
  }

  function selectChassisBlueprint(id) {
    if (!isSafeKey(id) || !blueprintMap.has(id)) {
      rejectedCount += 1;
      return fail('unknown_blueprint', 'Chassis blueprint not found.');
    }
    selectedBlueprintId = id;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ blueprintId: id, blueprint: blueprintMap.get(id), snapshot });
  }

  function setComparePair(idA, idB) {
    if (!isSafeKey(idA) || !isSafeKey(idB)) {
      rejectedCount += 1;
      return fail('invalid_part_id', 'Compare part ids must be valid safe keys.');
    }
    if (!partsMap.has(idA) || !partsMap.has(idB)) {
      rejectedCount += 1;
      return fail('unknown_part', 'Both parts must exist to compare.');
    }
    compareIdA = idA;
    compareIdB = idB;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ idA, idB, compare: snapshot.compare, snapshot });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (subscribers.size >= SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxSubscribers) {
      return () => {};
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    loadInitialState();
    const snapshot = notify();
    return ok({ snapshot });
  }

  return Object.freeze({
    addPart,
    removePart,
    toggleReInput,
    setReLevel,
    previewReOutput,
    commitReCombine,
    selectChassisBlueprint,
    setComparePair,
    getSnapshot,
    subscribe,
    reset,
  });
}

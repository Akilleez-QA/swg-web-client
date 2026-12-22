// Classic SWG Source Droid Engineer Crafting Bench & Component Slot Budgeter.
// Pure browser ES module: zero node:* imports, deterministic injectable clock only.
//
// Wires existing parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.CREO, OBJECT_TAGS.TANO)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, SAFE_ACTION_ID_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE, SAFE_ACTION_ID_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const DROID_CREO_TAG = OBJECT_TAGS.CREO;
export const DROID_TANO_TAG = OBJECT_TAGS.TANO;

export const DROID_PARITY_BINDINGS = Object.freeze({
  creoTag: DROID_CREO_TAG,
  tanoTag: DROID_TANO_TAG,
  creoRegistered: PARITY_OBJECT_TAGS.includes(DROID_CREO_TAG),
  tanoRegistered: PARITY_OBJECT_TAGS.includes(DROID_TANO_TAG),
  parityObjectTagCount: getParityCoverageSummary().objectTags,
});

export const DROID_BENCH_LIMITS = Object.freeze({
  defaultChassisId: 'r2',
  defaultWorkload: 'standard',
  defaultMaxSavedBuilds: 16,
  hardMaxSavedBuilds: 64,
  defaultMaxSubscribers: 64,
  hardMaxSubscribers: 256,
  maxLabelLength: 64,
  maxBuildIdLength: 48,
  lowBatteryPctThreshold: 20,
  shortRuntimeHoursThreshold: 2,
  highComplexityRatio: 0.85,
});

export const DROID_SLOT_TYPES = Object.freeze([
  'storage',
  'utility',
  'medical',
  'combat',
  'power',
  'data',
]);

export const DROID_COMPONENT_CATEGORIES = Object.freeze([
  'storage',
  'merchant',
  'crafting_station',
  'medical_module',
  'combat_armor',
  'battery_pack',
  'harvest_module',
  'stim_dispenser',
  'effect_projector',
  'data_module',
]);

export const DROID_WORKLOAD_MULTIPLIERS = Object.freeze({
  idle: 0.25,
  standby: 0.5,
  standard: 1.0,
  heavy: 1.5,
  combat: 2.0,
});

export const DROID_COMPLEXITY_TIERS = Object.freeze([
  Object.freeze({ id: 'simple', label: 'Simple', max: 25 }),
  Object.freeze({ id: 'moderate', label: 'Moderate', max: 50 }),
  Object.freeze({ id: 'advanced', label: 'Advanced', max: 80 }),
  Object.freeze({ id: 'masterwork', label: 'Masterwork', max: Infinity }),
]);

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

export const DROID_CHASSIS_CATALOG = deepFreeze({
  r2: {
    id: 'r2',
    name: 'R2 Astromech Droid',
    family: 'astromech',
    template: 'object/creature/npc/droid/crafted/r2.iff',
    maxMass: 120,
    powerBudget: 100,
    maxComplexity: 65,
    maxTotalSlots: 6,
    baseMass: 42,
    basePowerDraw: 14,
    baseBatteryCapacity: 180,
    baseArmor: 12,
    baseStorage: 10,
    baseComplexity: 18,
    slots: { storage: 2, utility: 2, medical: 1, combat: 1, power: 2, data: 2 },
  },
  r3: {
    id: 'r3',
    name: 'R3 Astromech Droid',
    family: 'astromech',
    template: 'object/creature/npc/droid/crafted/r3.iff',
    maxMass: 125,
    powerBudget: 108,
    maxComplexity: 68,
    maxTotalSlots: 6,
    baseMass: 44,
    basePowerDraw: 15,
    baseBatteryCapacity: 190,
    baseArmor: 14,
    baseStorage: 10,
    baseComplexity: 20,
    slots: { storage: 2, utility: 2, medical: 1, combat: 1, power: 2, data: 2 },
  },
  r4: {
    id: 'r4',
    name: 'R4 Astromech Droid',
    family: 'astromech',
    template: 'object/creature/npc/droid/crafted/r4.iff',
    maxMass: 130,
    powerBudget: 112,
    maxComplexity: 70,
    maxTotalSlots: 6,
    baseMass: 46,
    basePowerDraw: 16,
    baseBatteryCapacity: 200,
    baseArmor: 15,
    baseStorage: 12,
    baseComplexity: 21,
    slots: { storage: 2, utility: 2, medical: 1, combat: 1, power: 2, data: 2 },
  },
  r5: {
    id: 'r5',
    name: 'R5 Astromech Droid',
    family: 'astromech',
    template: 'object/creature/npc/droid/crafted/r5.iff',
    maxMass: 118,
    powerBudget: 96,
    maxComplexity: 62,
    maxTotalSlots: 5,
    baseMass: 41,
    basePowerDraw: 13,
    baseBatteryCapacity: 170,
    baseArmor: 11,
    baseStorage: 8,
    baseComplexity: 17,
    slots: { storage: 2, utility: 2, medical: 1, combat: 1, power: 1, data: 2 },
  },
  mse6: {
    id: 'mse6',
    name: 'MSE-6 Mouse Droid',
    family: 'courier',
    template: 'object/creature/npc/droid/crafted/mouse_droid.iff',
    maxMass: 55,
    powerBudget: 60,
    maxComplexity: 42,
    maxTotalSlots: 4,
    baseMass: 16,
    basePowerDraw: 8,
    baseBatteryCapacity: 110,
    baseArmor: 4,
    baseStorage: 5,
    baseComplexity: 10,
    slots: { storage: 1, utility: 2, medical: 0, combat: 0, power: 1, data: 2 },
  },
  wed: {
    id: 'wed',
    name: 'WED-15 Treadwell Droid',
    family: 'utility',
    template: 'object/creature/npc/droid/crafted/wed_treadwell.iff',
    maxMass: 145,
    powerBudget: 110,
    maxComplexity: 66,
    maxTotalSlots: 6,
    baseMass: 58,
    basePowerDraw: 16,
    baseBatteryCapacity: 210,
    baseArmor: 16,
    baseStorage: 14,
    baseComplexity: 19,
    slots: { storage: 2, utility: 3, medical: 1, combat: 1, power: 2, data: 1 },
  },
  probot: {
    id: 'probot',
    name: 'Viper Probe Droid',
    family: 'recon',
    template: 'object/creature/npc/droid/crafted/probot.iff',
    maxMass: 110,
    powerBudget: 118,
    maxComplexity: 74,
    maxTotalSlots: 5,
    baseMass: 39,
    basePowerDraw: 18,
    baseBatteryCapacity: 175,
    baseArmor: 18,
    baseStorage: 4,
    baseComplexity: 24,
    slots: { storage: 1, utility: 1, medical: 0, combat: 2, power: 1, data: 2 },
  },
  droideka: {
    id: 'droideka',
    name: 'Droideka Combat Droid',
    family: 'combat',
    template: 'object/creature/npc/droid/crafted/droideka.iff',
    maxMass: 190,
    powerBudget: 150,
    maxComplexity: 88,
    maxTotalSlots: 6,
    baseMass: 85,
    basePowerDraw: 28,
    baseBatteryCapacity: 220,
    baseArmor: 36,
    baseStorage: 0,
    baseComplexity: 32,
    slots: { storage: 0, utility: 1, medical: 0, combat: 3, power: 2, data: 1 },
  },
  medical: {
    id: 'medical',
    name: '2-1B Medical Droid',
    family: 'medical',
    template: 'object/creature/npc/droid/crafted/medical_droid.iff',
    maxMass: 135,
    powerBudget: 120,
    maxComplexity: 78,
    maxTotalSlots: 6,
    baseMass: 52,
    basePowerDraw: 17,
    baseBatteryCapacity: 210,
    baseArmor: 10,
    baseStorage: 10,
    baseComplexity: 25,
    slots: { storage: 1, utility: 1, medical: 3, combat: 0, power: 2, data: 2 },
  },
  le_repair: {
    id: 'le_repair',
    name: 'LE-Series Repair Droid',
    family: 'repair',
    template: 'object/creature/npc/droid/crafted/le_repair_droid.iff',
    maxMass: 150,
    powerBudget: 116,
    maxComplexity: 72,
    maxTotalSlots: 6,
    baseMass: 60,
    basePowerDraw: 16,
    baseBatteryCapacity: 205,
    baseArmor: 18,
    baseStorage: 12,
    baseComplexity: 22,
    slots: { storage: 2, utility: 3, medical: 1, combat: 1, power: 2, data: 1 },
  },
  binary_load_lifter: {
    id: 'binary_load_lifter',
    name: 'CLL-8 Binary Load Lifter',
    family: 'heavy',
    template: 'object/creature/npc/droid/crafted/binary_load_lifter.iff',
    maxMass: 260,
    powerBudget: 140,
    maxComplexity: 75,
    maxTotalSlots: 7,
    baseMass: 110,
    basePowerDraw: 22,
    baseBatteryCapacity: 260,
    baseArmor: 28,
    baseStorage: 40,
    baseComplexity: 23,
    slots: { storage: 3, utility: 2, medical: 0, combat: 2, power: 2, data: 1 },
  },
});

export const DROID_CHASSIS_IDS = Object.freeze(Object.keys(DROID_CHASSIS_CATALOG));

export const DROID_COMPONENT_CATALOG = deepFreeze({
  storage_standard: {
    id: 'storage_standard',
    name: 'Standard Storage Bay',
    category: 'storage',
    slot: 'storage',
    mass: 16,
    powerDraw: 4,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 25,
    complexity: 8,
  },
  storage_expanded: {
    id: 'storage_expanded',
    name: 'Expanded Cargo Compartment',
    category: 'storage',
    slot: 'storage',
    mass: 28,
    powerDraw: 7,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 2,
    storageBonus: 50,
    complexity: 13,
  },
  merchant_barker: {
    id: 'merchant_barker',
    name: 'Merchant Barker Module',
    category: 'merchant',
    slot: 'utility',
    mass: 12,
    powerDraw: 11,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 10,
    complexity: 12,
  },
  crafting_station_general: {
    id: 'crafting_station_general',
    name: 'Crafting Station Module',
    category: 'crafting_station',
    slot: 'utility',
    mass: 26,
    powerDraw: 22,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 0,
    complexity: 19,
  },
  medical_module_triage: {
    id: 'medical_module_triage',
    name: 'Medical Triage Module',
    category: 'medical_module',
    slot: 'medical',
    mass: 18,
    powerDraw: 16,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 4,
    complexity: 16,
  },
  medical_module_surgical: {
    id: 'medical_module_surgical',
    name: 'Surgical Suite Module',
    category: 'medical_module',
    slot: 'medical',
    mass: 30,
    powerDraw: 28,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 6,
    complexity: 24,
  },
  combat_armor_light: {
    id: 'combat_armor_light',
    name: 'Composite Armor Plating',
    category: 'combat_armor',
    slot: 'combat',
    mass: 22,
    powerDraw: 6,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 24,
    storageBonus: 0,
    complexity: 14,
  },
  combat_armor_heavy: {
    id: 'combat_armor_heavy',
    name: 'Reinforced Battle Armor',
    category: 'combat_armor',
    slot: 'combat',
    mass: 42,
    powerDraw: 14,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 48,
    storageBonus: 0,
    complexity: 22,
  },
  battery_pack_standard: {
    id: 'battery_pack_standard',
    name: 'Standard Battery Pack',
    category: 'battery_pack',
    slot: 'power',
    mass: 14,
    powerDraw: 0,
    powerBudgetBonus: 20,
    batteryBonus: 120,
    armorBonus: 0,
    storageBonus: 0,
    complexity: 9,
  },
  battery_pack_industrial: {
    id: 'battery_pack_industrial',
    name: 'Industrial Capacitor Bank',
    category: 'battery_pack',
    slot: 'power',
    mass: 26,
    powerDraw: 0,
    powerBudgetBonus: 42,
    batteryBonus: 240,
    armorBonus: 2,
    storageBonus: 0,
    complexity: 15,
  },
  harvest_module_auto: {
    id: 'harvest_module_auto',
    name: 'Auto-Harvest Module',
    category: 'harvest_module',
    slot: 'utility',
    mass: 20,
    powerDraw: 15,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 2,
    storageBonus: 8,
    complexity: 15,
  },
  stim_dispenser_bacta: {
    id: 'stim_dispenser_bacta',
    name: 'Bacta Stim Dispenser',
    category: 'stim_dispenser',
    slot: 'medical',
    mass: 11,
    powerDraw: 9,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 5,
    complexity: 11,
  },
  effect_projector_holo: {
    id: 'effect_projector_holo',
    name: 'Holo Effect Projector',
    category: 'effect_projector',
    slot: 'utility',
    mass: 8,
    powerDraw: 13,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 0,
    complexity: 10,
  },
  data_module_nav: {
    id: 'data_module_nav',
    name: 'Nav-Computer Data Module',
    category: 'data_module',
    slot: 'data',
    mass: 9,
    powerDraw: 10,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 2,
    complexity: 12,
  },
  data_module_encryption: {
    id: 'data_module_encryption',
    name: 'Encryption Core Module',
    category: 'data_module',
    slot: 'data',
    mass: 14,
    powerDraw: 17,
    powerBudgetBonus: 0,
    batteryBonus: 0,
    armorBonus: 0,
    storageBonus: 0,
    complexity: 18,
  },
});

export const DROID_COMPONENT_IDS = Object.freeze(Object.keys(DROID_COMPONENT_CATALOG));

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const MS_PER_HOUR = 3_600_000;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function fail(code, error, extra = null) {
  if (extra && typeof extra === 'object') {
    return deepFreeze({ ok: false, code, error, ...extra });
  }
  return Object.freeze({ ok: false, code, error });
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeKey(value) {
  return (
    typeof value === 'string'
    && SAFE_KEY_RE.test(value)
    && !FORBIDDEN_KEYS.has(value)
  );
}

function isSafeActionKey(value) {
  return (
    typeof value === 'string'
    && SAFE_ACTION_ID_RE.test(value)
    && !FORBIDDEN_KEYS.has(value)
  );
}

function sanitizeLabel(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > DROID_BENCH_LIMITS.maxLabelLength
    ? cleaned.slice(0, DROID_BENCH_LIMITS.maxLabelLength)
    : cleaned;
}

function slugifyBuildId(label, seq) {
  const base = sanitizeLabel(label, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (base && isSafeKey(base) && !FORBIDDEN_KEYS.has(base)) {
    return base;
  }
  return `build-${seq}`;
}

function normalizeBoundedInt(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < min || value > max) return null;
  return value;
}

function resolveComplexityTier(complexity) {
  for (const tier of DROID_COMPLEXITY_TIERS) {
    if (complexity <= tier.max) return tier.id;
  }
  return 'masterwork';
}

function countSlotUsage(componentIds) {
  const bySlot = {
    storage: 0,
    utility: 0,
    medical: 0,
    combat: 0,
    power: 0,
    data: 0,
  };
  for (const cid of componentIds) {
    const comp = DROID_COMPONENT_CATALOG[cid];
    if (comp) {
      bySlot[comp.slot] += 1;
    }
  }
  return bySlot;
}

function computeDerived(chassis, componentIds, batteryChargeRaw, workload) {
  const bySlot = countSlotUsage(componentIds);
  let componentMass = 0;
  let componentPowerDraw = 0;
  let powerBudgetBonus = 0;
  let batteryBonus = 0;
  let armorBonus = 0;
  let storageBonus = 0;
  let componentComplexity = 0;

  for (const cid of componentIds) {
    const comp = DROID_COMPONENT_CATALOG[cid];
    if (!comp) continue;
    componentMass += comp.mass;
    componentPowerDraw += comp.powerDraw;
    powerBudgetBonus += comp.powerBudgetBonus;
    batteryBonus += comp.batteryBonus;
    armorBonus += comp.armorBonus;
    storageBonus += comp.storageBonus;
    componentComplexity += comp.complexity;
  }

  const totalMass = round2(chassis.baseMass + componentMass);
  const powerDraw = round2(chassis.basePowerDraw + componentPowerDraw);
  const effectivePowerBudget = round2(chassis.powerBudget + powerBudgetBonus);
  const massMargin = round2(chassis.maxMass - totalMass);
  const powerMargin = round2(effectivePowerBudget - powerDraw);
  const batteryCapacity = round2(chassis.baseBatteryCapacity + batteryBonus);
  const batteryCharge = round3(Math.max(0, Math.min(batteryCapacity, batteryChargeRaw)));
  const batteryChargePct = batteryCapacity > 0 ? round2((batteryCharge / batteryCapacity) * 100) : 0;
  const workloadMultiplier = DROID_WORKLOAD_MULTIPLIERS[workload] ?? 1.0;
  const batteryDrainRate = round3(powerDraw * workloadMultiplier);
  const runtimeHours = batteryDrainRate > 0 ? round3(batteryCharge / batteryDrainRate) : 0;
  const fullRuntimeHours = batteryDrainRate > 0 ? round3(batteryCapacity / batteryDrainRate) : 0;
  const armorRating = round2(chassis.baseArmor + armorBonus);
  const storageCapacity = round2(chassis.baseStorage + storageBonus);
  const complexity = round2(chassis.baseComplexity + componentComplexity);
  const complexityTier = resolveComplexityTier(complexity);
  const usedSlots = componentIds.length;

  const warnings = [];
  if (totalMass > chassis.maxMass) {
    warnings.push({
      code: 'mass_overrun',
      severity: 'error',
      message: `Mass ${totalMass} exceeds chassis budget ${chassis.maxMass}.`,
      value: totalMass,
      limit: chassis.maxMass,
    });
  }
  if (powerDraw > effectivePowerBudget) {
    warnings.push({
      code: 'power_overrun',
      severity: 'error',
      message: `Power draw ${powerDraw} exceeds effective budget ${effectivePowerBudget}.`,
      value: powerDraw,
      limit: effectivePowerBudget,
    });
  }
  if (usedSlots > chassis.maxTotalSlots) {
    warnings.push({
      code: 'slot_overrun',
      severity: 'error',
      message: `Installed modules ${usedSlots} exceed chassis slot cap ${chassis.maxTotalSlots}.`,
      value: usedSlots,
      limit: chassis.maxTotalSlots,
    });
  }
  for (const slot of DROID_SLOT_TYPES) {
    const used = bySlot[slot];
    const cap = chassis.slots[slot];
    if (used > cap) {
      warnings.push({
        code: 'slot_type_overrun',
        severity: 'error',
        message: `Slot ${slot} uses ${used}/${cap}.`,
        value: used,
        limit: cap,
        slot,
      });
    }
  }
  if (complexity > chassis.maxComplexity) {
    warnings.push({
      code: 'complexity_overrun',
      severity: 'warning',
      message: `Complexity ${complexity} exceeds recommended chassis rating ${chassis.maxComplexity}.`,
      value: complexity,
      limit: chassis.maxComplexity,
    });
  } else if (complexity >= chassis.maxComplexity * DROID_BENCH_LIMITS.highComplexityRatio) {
    warnings.push({
      code: 'complexity_high',
      severity: 'info',
      message: `Complexity ${complexity} is nearing chassis rating ${chassis.maxComplexity}.`,
      value: complexity,
      limit: chassis.maxComplexity,
    });
  }
  if (batteryCharge === 0) {
    warnings.push({
      code: 'depleted_battery',
      severity: 'error',
      message: 'Battery charge is depleted.',
      value: 0,
      limit: batteryCapacity,
    });
  } else if (batteryChargePct <= DROID_BENCH_LIMITS.lowBatteryPctThreshold) {
    warnings.push({
      code: 'low_battery',
      severity: 'warning',
      message: `Battery charge ${batteryChargePct}% is low.`,
      value: batteryChargePct,
      limit: DROID_BENCH_LIMITS.lowBatteryPctThreshold,
    });
  }
  if (batteryCharge > 0 && batteryDrainRate > 0 && runtimeHours < DROID_BENCH_LIMITS.shortRuntimeHoursThreshold) {
    warnings.push({
      code: 'short_runtime',
      severity: 'warning',
      message: `Estimated runtime ${runtimeHours}h is below ${DROID_BENCH_LIMITS.shortRuntimeHoursThreshold}h.`,
      value: runtimeHours,
      limit: DROID_BENCH_LIMITS.shortRuntimeHoursThreshold,
    });
  }

  return {
    totalMass,
    maxMass: chassis.maxMass,
    massMargin,
    powerDraw,
    basePowerBudget: chassis.powerBudget,
    powerBudgetBonus: round2(powerBudgetBonus),
    effectivePowerBudget,
    powerMargin,
    batteryCapacity,
    batteryCharge,
    batteryChargePct,
    workload,
    workloadMultiplier,
    batteryDrainRate,
    runtimeHours,
    fullRuntimeHours,
    armorRating,
    storageCapacity,
    complexity,
    maxComplexity: chassis.maxComplexity,
    complexityTier,
    slotUsage: {
      used: usedSlots,
      max: chassis.maxTotalSlots,
      bySlot,
    },
    warnings,
    hasOverrun: warnings.some((w) => w.severity === 'error'),
  };
}

export function createDroidCraftingBenchRuntime(opts = {}) {
  if (opts !== undefined && !isPlainObject(opts)) {
    throw new TypeError('createDroidCraftingBenchRuntime options must be a plain object');
  }
  const options = opts ?? {};
  if (hasForbiddenOwnKey(options)) {
    throw new TypeError('createDroidCraftingBenchRuntime options contain a forbidden key');
  }

  let clockFn = null;
  if (options.clock !== undefined) {
    if (typeof options.clock !== 'function') {
      throw new TypeError('opts.clock must be a function');
    }
    clockFn = options.clock;
  }

  const initialNowMs = options.initialNowMs === undefined ? 0 : options.initialNowMs;
  if (typeof initialNowMs !== 'number' || !Number.isFinite(initialNowMs) || initialNowMs < 0) {
    throw new RangeError('opts.initialNowMs must be a finite non-negative number');
  }

  const maxSavedBuilds = normalizeBoundedInt(
    options.maxSavedBuilds,
    DROID_BENCH_LIMITS.defaultMaxSavedBuilds,
    1,
    DROID_BENCH_LIMITS.hardMaxSavedBuilds,
  );
  if (maxSavedBuilds === null) {
    throw new RangeError(`opts.maxSavedBuilds must be an integer between 1 and ${DROID_BENCH_LIMITS.hardMaxSavedBuilds}`);
  }

  const maxSubscribers = normalizeBoundedInt(
    options.maxSubscribers,
    DROID_BENCH_LIMITS.defaultMaxSubscribers,
    1,
    DROID_BENCH_LIMITS.hardMaxSubscribers,
  );
  if (maxSubscribers === null) {
    throw new RangeError(`opts.maxSubscribers must be an integer between 1 and ${DROID_BENCH_LIMITS.hardMaxSubscribers}`);
  }

  const startChassisId = options.initialChassisId === undefined
    ? DROID_BENCH_LIMITS.defaultChassisId
    : options.initialChassisId;
  if (isForbiddenKey(startChassisId) || !Object.hasOwn(DROID_CHASSIS_CATALOG, startChassisId)) {
    throw new RangeError('opts.initialChassisId must be a valid droid chassis id');
  }

  const startWorkload = options.initialWorkload === undefined
    ? DROID_BENCH_LIMITS.defaultWorkload
    : options.initialWorkload;
  if (isForbiddenKey(startWorkload) || !Object.hasOwn(DROID_WORKLOAD_MULTIPLIERS, startWorkload)) {
    throw new RangeError('opts.initialWorkload must be a valid workload preset');
  }

  const subscribers = new Set();
  const savedBuilds = new Map();
  let buildSeq = 1;

  const state = {
    chassisId: startChassisId,
    componentIds: [],
    batteryCharge: DROID_CHASSIS_CATALOG[startChassisId].baseBatteryCapacity,
    workload: startWorkload,
    nowMs: initialNowMs,
    revision: 0,
  };

  function readClockFallback() {
    if (!clockFn) return state.nowMs;
    const sample = clockFn();
    return typeof sample === 'number' && Number.isFinite(sample) ? sample : NaN;
  }

  function currentDerived() {
    const chassis = DROID_CHASSIS_CATALOG[state.chassisId];
    return computeDerived(chassis, state.componentIds, state.batteryCharge, state.workload);
  }

  function buildSnapshot() {
    const chassis = DROID_CHASSIS_CATALOG[state.chassisId];
    const derived = computeDerived(chassis, state.componentIds, state.batteryCharge, state.workload);
    const installedComponents = state.componentIds.map((id) => {
      const c = DROID_COMPONENT_CATALOG[id];
      return {
        id: c.id,
        name: c.name,
        category: c.category,
        slot: c.slot,
        mass: c.mass,
        powerDraw: c.powerDraw,
        powerBudgetBonus: c.powerBudgetBonus,
        batteryBonus: c.batteryBonus,
        armorBonus: c.armorBonus,
        storageBonus: c.storageBonus,
        complexity: c.complexity,
      };
    });
    const buildsList = [];
    for (const entry of savedBuilds.values()) {
      buildsList.push({
        id: entry.id,
        name: entry.name,
        chassisId: entry.chassisId,
        chassisName: entry.chassisName,
        componentIds: [...entry.componentIds],
        workload: entry.workload,
        batteryCharge: entry.batteryCharge,
        savedAtMs: entry.savedAtMs,
        summary: { ...entry.summary },
      });
    }
    return deepFreeze({
      nowMs: state.nowMs,
      revision: state.revision,
      chassis: {
        id: chassis.id,
        name: chassis.name,
        family: chassis.family,
        template: chassis.template,
        maxMass: chassis.maxMass,
        powerBudget: chassis.powerBudget,
        maxComplexity: chassis.maxComplexity,
        maxTotalSlots: chassis.maxTotalSlots,
        baseMass: chassis.baseMass,
        basePowerDraw: chassis.basePowerDraw,
        baseBatteryCapacity: chassis.baseBatteryCapacity,
        baseArmor: chassis.baseArmor,
        baseStorage: chassis.baseStorage,
        baseComplexity: chassis.baseComplexity,
        slots: { ...chassis.slots },
      },
      installedComponentIds: [...state.componentIds],
      installedComponents,
      derived,
      savedBuilds: buildsList,
      limits: {
        maxSavedBuilds,
        maxSubscribers,
      },
      parity: {
        creoTag: DROID_PARITY_BINDINGS.creoTag,
        tanoTag: DROID_PARITY_BINDINGS.tanoTag,
        creoRegistered: DROID_PARITY_BINDINGS.creoRegistered,
        tanoRegistered: DROID_PARITY_BINDINGS.tanoRegistered,
        parityObjectTagCount: DROID_PARITY_BINDINGS.parityObjectTagCount,
      },
    });
  }

  function emit() {
    state.revision += 1;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
    return snap;
  }

  function selectChassis(chassisId, selectOpts = {}) {
    if (selectOpts !== undefined && !isPlainObject(selectOpts)) {
      return fail('invalid_options', 'selectChassis options must be a plain object');
    }
    if (hasForbiddenOwnKey(selectOpts)) {
      return fail('forbidden_key', 'Options contain a forbidden prototype key');
    }
    if (isForbiddenKey(chassisId)) {
      return fail('forbidden_key', 'Forbidden chassis identifier');
    }
    if (!isSafeKey(chassisId) || !Object.hasOwn(DROID_CHASSIS_CATALOG, chassisId)) {
      return fail('unknown_chassis', `Unknown droid chassis: ${String(chassisId)}`);
    }

    const nextChassis = DROID_CHASSIS_CATALOG[chassisId];
    const clearComponents = Boolean(selectOpts.clearComponents);
    const removedComponentIds = [];
    const keptComponentIds = [];

    if (clearComponents) {
      for (const cid of state.componentIds) removedComponentIds.push(cid);
    } else {
      const counts = {
        storage: 0,
        utility: 0,
        medical: 0,
        combat: 0,
        power: 0,
        data: 0,
      };
      for (const cid of state.componentIds) {
        const comp = DROID_COMPONENT_CATALOG[cid];
        if (!comp) {
          removedComponentIds.push(cid);
          continue;
        }
        const slotCap = nextChassis.slots[comp.slot] ?? 0;
        if (keptComponentIds.length < nextChassis.maxTotalSlots && counts[comp.slot] < slotCap) {
          keptComponentIds.push(cid);
          counts[comp.slot] += 1;
        } else {
          removedComponentIds.push(cid);
        }
      }
    }

    state.chassisId = chassisId;
    state.componentIds = keptComponentIds;
    const derivedAfter = currentDerived();
    state.batteryCharge = Math.min(state.batteryCharge, derivedAfter.batteryCapacity);

    const snapshot = emit();
    return deepFreeze({
      ok: true,
      chassisId,
      removedComponentIds,
      snapshot,
    });
  }

  function installComponent(componentId) {
    if (isForbiddenKey(componentId)) {
      return fail('forbidden_key', 'Forbidden component identifier');
    }
    if (!isSafeKey(componentId) || !Object.hasOwn(DROID_COMPONENT_CATALOG, componentId)) {
      return fail('unknown_component', `Unknown droid component: ${String(componentId)}`);
    }

    const comp = DROID_COMPONENT_CATALOG[componentId];
    const chassis = DROID_CHASSIS_CATALOG[state.chassisId];

    if (state.componentIds.includes(componentId)) {
      return fail('component_already_installed', `Component ${componentId} is already installed`);
    }

    const slotCap = chassis.slots[comp.slot] ?? 0;
    if (slotCap <= 0) {
      return fail('slot_unsupported', `Chassis ${chassis.id} has no ${comp.slot} slots`, {
        slot: comp.slot,
      });
    }

    const bySlot = countSlotUsage(state.componentIds);
    if (bySlot[comp.slot] >= slotCap) {
      return fail('slot_full', `Slot ${comp.slot} is full (${bySlot[comp.slot]}/${slotCap})`, {
        slot: comp.slot,
        used: bySlot[comp.slot],
        limit: slotCap,
      });
    }

    if (state.componentIds.length >= chassis.maxTotalSlots) {
      return fail('total_slots_full', `Chassis ${chassis.id} has reached max slots (${chassis.maxTotalSlots})`, {
        used: state.componentIds.length,
        limit: chassis.maxTotalSlots,
      });
    }

    state.componentIds.push(componentId);
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      componentId,
      slot: comp.slot,
      snapshot,
    });
  }

  function removeComponent(componentId) {
    if (isForbiddenKey(componentId)) {
      return fail('forbidden_key', 'Forbidden component identifier');
    }
    if (!isSafeKey(componentId)) {
      return fail('invalid_component_id', `Invalid component identifier: ${String(componentId)}`);
    }

    const idx = state.componentIds.indexOf(componentId);
    if (idx === -1) {
      return fail('component_not_installed', `Component ${componentId} is not installed`);
    }

    state.componentIds.splice(idx, 1);
    const derivedAfter = currentDerived();
    state.batteryCharge = Math.min(state.batteryCharge, derivedAfter.batteryCapacity);

    const snapshot = emit();
    return deepFreeze({
      ok: true,
      componentId,
      snapshot,
    });
  }

  function setBatteryCharge(charge) {
    if (typeof charge !== 'number' || !Number.isFinite(charge)) {
      return fail('invalid_charge', 'Battery charge must be a finite number');
    }
    if (charge < 0) {
      return fail('invalid_charge', 'Battery charge cannot be negative');
    }

    const derivedNow = currentDerived();
    const clamped = round3(Math.min(charge, derivedNow.batteryCapacity));
    const wasClamped = charge > derivedNow.batteryCapacity;
    state.batteryCharge = clamped;

    const snapshot = emit();
    return deepFreeze({
      ok: true,
      batteryCharge: clamped,
      batteryCapacity: derivedNow.batteryCapacity,
      clamped: wasClamped,
      snapshot,
    });
  }

  function setWorkload(workload) {
    if (isForbiddenKey(workload)) {
      return fail('forbidden_key', 'Forbidden workload identifier');
    }
    if (!isSafeKey(workload) || !Object.hasOwn(DROID_WORKLOAD_MULTIPLIERS, workload)) {
      return fail('unknown_workload', `Unknown workload preset: ${String(workload)}`);
    }

    state.workload = workload;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      workload,
      multiplier: DROID_WORKLOAD_MULTIPLIERS[workload],
      snapshot,
    });
  }

  function saveBuild(nameOrInput, saveOpts = {}) {
    if (saveOpts !== undefined && !isPlainObject(saveOpts)) {
      return fail('invalid_options', 'saveBuild options must be a plain object');
    }
    if (hasForbiddenOwnKey(saveOpts)) {
      return fail('forbidden_key', 'Options contain a forbidden prototype key');
    }

    let rawName = '';
    let requestedId = saveOpts.id;

    if (typeof nameOrInput === 'string') {
      rawName = nameOrInput;
    } else if (isPlainObject(nameOrInput)) {
      if (hasForbiddenOwnKey(nameOrInput)) {
        return fail('forbidden_key', 'Build descriptor contains a forbidden prototype key');
      }
      rawName = nameOrInput.name;
      if (nameOrInput.id !== undefined) requestedId = nameOrInput.id;
    } else {
      return fail('invalid_build', 'Build name must be a non-empty string or plain object');
    }

    const name = sanitizeLabel(rawName, '');
    if (!name) {
      return fail('invalid_build_name', 'Build name must contain visible characters');
    }

    let id = requestedId;
    if (id !== undefined) {
      if (isForbiddenKey(id)) {
        return fail('forbidden_key', 'Forbidden build identifier');
      }
      if (!isSafeActionKey(id) || id.length > DROID_BENCH_LIMITS.maxBuildIdLength) {
        return fail('invalid_build_id', 'Build id contains invalid characters or exceeds max length');
      }
    } else {
      let candidate = slugifyBuildId(name, buildSeq);
      while (savedBuilds.has(candidate) && !saveOpts.overwrite) {
        buildSeq += 1;
        candidate = `${slugifyBuildId(name, buildSeq).slice(0, 32)}-${buildSeq}`;
      }
      id = candidate;
    }

    const exists = savedBuilds.has(id);
    if (exists && !saveOpts.overwrite) {
      return fail('build_exists', `Build ${id} already exists`, { id });
    }
    if (!exists && savedBuilds.size >= maxSavedBuilds) {
      return fail('build_limit_reached', `Saved build cap reached (${maxSavedBuilds})`, {
        limit: maxSavedBuilds,
      });
    }

    const chassis = DROID_CHASSIS_CATALOG[state.chassisId];
    const derived = currentDerived();
    const record = {
      id,
      name,
      chassisId: state.chassisId,
      chassisName: chassis.name,
      componentIds: [...state.componentIds],
      workload: state.workload,
      batteryCharge: derived.batteryCharge,
      savedAtMs: state.nowMs,
      summary: {
        totalMass: derived.totalMass,
        powerDraw: derived.powerDraw,
        effectivePowerBudget: derived.effectivePowerBudget,
        batteryDrainRate: derived.batteryDrainRate,
        runtimeHours: derived.runtimeHours,
        armorRating: derived.armorRating,
        storageCapacity: derived.storageCapacity,
        complexity: derived.complexity,
        complexityTier: derived.complexityTier,
        warningCount: derived.warnings.length,
        hasOverrun: derived.hasOverrun,
      },
    };
    savedBuilds.set(id, record);
    buildSeq += 1;

    const snapshot = emit();
    return deepFreeze({
      ok: true,
      id,
      build: snapshot.savedBuilds.find((b) => b.id === id),
      snapshot,
    });
  }

  function deleteBuild(buildId) {
    if (isForbiddenKey(buildId)) {
      return fail('forbidden_key', 'Forbidden build identifier');
    }
    if (!isSafeActionKey(buildId)) {
      return fail('invalid_build_id', `Invalid build identifier: ${String(buildId)}`);
    }
    if (!savedBuilds.has(buildId)) {
      return fail('build_not_found', `Saved build not found: ${buildId}`);
    }

    savedBuilds.delete(buildId);
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      id: buildId,
      snapshot,
    });
  }

  function tick(nowMs) {
    const sample = nowMs === undefined ? readClockFallback() : nowMs;
    if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0) {
      return fail('invalid_time', 'tick timestamp must be a finite non-negative number');
    }
    if (sample < state.nowMs) {
      return fail('non_monotonic_time', `tick timestamp ${sample} precedes current clock ${state.nowMs}`, {
        nowMs: state.nowMs,
        requestedNowMs: sample,
      });
    }

    const deltaMs = sample - state.nowMs;
    const beforeCharge = state.batteryCharge;
    const derivedBefore = currentDerived();
    const drained = deltaMs > 0
      ? round3(Math.min(beforeCharge, derivedBefore.batteryDrainRate * (deltaMs / MS_PER_HOUR)))
      : 0;

    state.nowMs = sample;
    if (drained > 0) {
      state.batteryCharge = round3(Math.max(0, beforeCharge - drained));
    }

    const derivedAfter = currentDerived();
    const snapshot = deltaMs > 0 ? emit() : buildSnapshot();
    return deepFreeze({
      ok: true,
      nowMs: state.nowMs,
      deltaMs,
      drained,
      batteryCharge: derivedAfter.batteryCharge,
      runtimeHours: derivedAfter.runtimeHours,
      snapshot,
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(listener) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return subscribers.delete(listener);
    };
  }

  function reset(resetOpts = {}) {
    if (resetOpts !== undefined && !isPlainObject(resetOpts)) {
      return fail('invalid_options', 'reset options must be a plain object');
    }
    if (hasForbiddenOwnKey(resetOpts)) {
      return fail('forbidden_key', 'Options contain a forbidden prototype key');
    }
    let nextNowMs = initialNowMs;
    if (resetOpts.nowMs !== undefined) {
      if (typeof resetOpts.nowMs !== 'number' || !Number.isFinite(resetOpts.nowMs) || resetOpts.nowMs < 0) {
        return fail('invalid_time', 'reset nowMs must be a finite non-negative number');
      }
      nextNowMs = resetOpts.nowMs;
    }

    state.chassisId = startChassisId;
    state.componentIds = [];
    state.batteryCharge = DROID_CHASSIS_CATALOG[startChassisId].baseBatteryCapacity;
    state.workload = startWorkload;
    state.nowMs = nextNowMs;
    if (!resetOpts.keepBuilds) {
      savedBuilds.clear();
      buildSeq = 1;
    }

    const snapshot = emit();
    return deepFreeze({
      ok: true,
      snapshot,
    });
  }

  return Object.freeze({
    selectChassis,
    installComponent,
    removeComponent,
    setBatteryCharge,
    setWorkload,
    saveBuild,
    deleteBuild,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

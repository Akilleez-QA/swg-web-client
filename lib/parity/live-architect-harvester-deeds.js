// Live Classic SWG Source Architect Structure & Harvester Deed Lot/Maintenance Planner runtime.
// Pure browser ES module: zero node:* imports, zero host paths, zero DOM globals,
// zero wall-clock fallback, zero non-deterministic RNG.
//
// Wires existing lib/parity/ exports:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.INSO, OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS for INSO and BUIO)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const ARCHITECT_DEED_LIMITS = Object.freeze({
  defaultMaxLots: 10,
  minMaxLots: 1,
  maxAllowedLots: 100,
  defaultMaxPlans: 64,
  maxAllowedPlans: 128,
  maxCompareIds: 16,
  defaultCityTaxRate: 0,
  minCityTaxRate: -25,
  maxCityTaxRate: 50,
  minQuantity: 1,
  maxQuantity: 100,
  minBerMultiplier: 0.25,
  maxBerMultiplier: 4,
  minConcentrationPct: 0,
  maxConcentrationPct: 100,
  minDays: 1,
  maxDays: 365,
  defaultDays: 30,
  maxCredits: 100_000_000_000,
  maxPowerReserve: 100_000_000,
  maxEnergyUnitCost: 1000,
  maxLabelLength: 64,
  maxSubscribers: 64,
});

export const ARCHITECT_DEED_CATEGORIES = Object.freeze([
  'housing',
  'civic',
  'harvester',
  'factory',
]);

export const ARCHITECT_DEFAULT_COMPARE_IDS = Object.freeze([
  'small_house',
  'medium_house',
  'large_house',
  'personal_mineral_harvester',
  'heavy_mineral_harvester',
  'elite_mineral_harvester',
]);

function deedEntry(spec) {
  return Object.freeze({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    tier: spec.tier ?? 'standard',
    resourceType: spec.resourceType ?? null,
    objectTag: spec.objectTag,
    lots: spec.lots,
    maintPerHour: spec.maintPerHour,
    powerPerHour: spec.powerPerHour,
    ber: spec.ber ?? 0,
    hopperCapacity: spec.hopperCapacity ?? 0,
    storageItems: spec.storageItems ?? 0,
    cityExempt: Boolean(spec.cityExempt),
    selfPowered: Boolean(spec.selfPowered),
  });
}

export const ARCHITECT_DEED_CATALOG = Object.freeze([
  // Housing structures (BUIO)
  deedEntry({
    id: 'small_house',
    name: 'Small Generic House',
    category: 'housing',
    tier: 'small',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 0,
    storageItems: 100,
  }),
  deedEntry({
    id: 'medium_house',
    name: 'Medium Generic House',
    category: 'housing',
    tier: 'medium',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 0,
    storageItems: 250,
  }),
  deedEntry({
    id: 'large_house',
    name: 'Large Generic House',
    category: 'housing',
    tier: 'large',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 5,
    maintPerHour: 50,
    powerPerHour: 0,
    storageItems: 400,
  }),
  deedEntry({
    id: 'merchant_tent',
    name: 'Merchant Tent',
    category: 'housing',
    tier: 'small',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 1,
    maintPerHour: 10,
    powerPerHour: 0,
    storageItems: 50,
  }),

  // Civic & Guild structures (BUIO)
  deedEntry({
    id: 'guild_hall',
    name: 'Guild Hall',
    category: 'civic',
    tier: 'guild',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 5,
    maintPerHour: 100,
    powerPerHour: 0,
    storageItems: 500,
  }),
  deedEntry({
    id: 'city_hall',
    name: 'City Hall',
    category: 'civic',
    tier: 'civic',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 0,
    maintPerHour: 150,
    powerPerHour: 0,
    storageItems: 150,
    cityExempt: true,
  }),
  deedEntry({
    id: 'cantina',
    name: 'Cantina',
    category: 'civic',
    tier: 'civic',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 0,
    maintPerHour: 125,
    powerPerHour: 0,
    storageItems: 100,
    cityExempt: true,
  }),
  deedEntry({
    id: 'shuttleport',
    name: 'Shuttleport',
    category: 'civic',
    tier: 'civic',
    objectTag: OBJECT_TAGS.BUIO,
    lots: 0,
    maintPerHour: 200,
    powerPerHour: 0,
    storageItems: 50,
    cityExempt: true,
  }),

  // Mineral Harvesters (INSO)
  deedEntry({
    id: 'personal_mineral_harvester',
    name: 'Personal Mineral Harvester',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'mineral',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 25,
    ber: 3,
    hopperCapacity: 25_000,
  }),
  deedEntry({
    id: 'heavy_mineral_harvester',
    name: 'Heavy Mineral Harvester',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'mineral',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 50,
    ber: 7,
    hopperCapacity: 65_000,
  }),
  deedEntry({
    id: 'elite_mineral_harvester',
    name: 'Elite Mineral Harvester',
    category: 'harvester',
    tier: 'elite',
    resourceType: 'mineral',
    objectTag: OBJECT_TAGS.INSO,
    lots: 5,
    maintPerHour: 46,
    powerPerHour: 75,
    ber: 13,
    hopperCapacity: 100_000,
  }),

  // Chemical Harvesters (INSO)
  deedEntry({
    id: 'personal_chemical_harvester',
    name: 'Personal Chemical Harvester',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'chemical',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 25,
    ber: 3,
    hopperCapacity: 25_000,
  }),
  deedEntry({
    id: 'heavy_chemical_harvester',
    name: 'Heavy Chemical Harvester',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'chemical',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 50,
    ber: 7,
    hopperCapacity: 65_000,
  }),
  deedEntry({
    id: 'elite_chemical_harvester',
    name: 'Elite Chemical Harvester',
    category: 'harvester',
    tier: 'elite',
    resourceType: 'chemical',
    objectTag: OBJECT_TAGS.INSO,
    lots: 5,
    maintPerHour: 46,
    powerPerHour: 75,
    ber: 13,
    hopperCapacity: 100_000,
  }),

  // Gas Harvesters (INSO)
  deedEntry({
    id: 'personal_gas_harvester',
    name: 'Personal Gas Harvester',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'gas',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 25,
    ber: 3,
    hopperCapacity: 25_000,
  }),
  deedEntry({
    id: 'heavy_gas_harvester',
    name: 'Heavy Gas Harvester',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'gas',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 50,
    ber: 7,
    hopperCapacity: 65_000,
  }),
  deedEntry({
    id: 'elite_gas_harvester',
    name: 'Elite Gas Harvester',
    category: 'harvester',
    tier: 'elite',
    resourceType: 'gas',
    objectTag: OBJECT_TAGS.INSO,
    lots: 5,
    maintPerHour: 46,
    powerPerHour: 75,
    ber: 13,
    hopperCapacity: 100_000,
  }),

  // Flora Harvesters (INSO)
  deedEntry({
    id: 'personal_flora_harvester',
    name: 'Personal Flora Farm',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'flora',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 25,
    ber: 3,
    hopperCapacity: 25_000,
  }),
  deedEntry({
    id: 'heavy_flora_harvester',
    name: 'Heavy Flora Farm',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'flora',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 50,
    ber: 7,
    hopperCapacity: 65_000,
  }),
  deedEntry({
    id: 'elite_flora_harvester',
    name: 'Elite Flora Farm',
    category: 'harvester',
    tier: 'elite',
    resourceType: 'flora',
    objectTag: OBJECT_TAGS.INSO,
    lots: 5,
    maintPerHour: 46,
    powerPerHour: 75,
    ber: 13,
    hopperCapacity: 100_000,
  }),

  // Water Harvesters (INSO)
  deedEntry({
    id: 'personal_water_harvester',
    name: 'Personal Moisture Vaporator',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'water',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 25,
    ber: 3,
    hopperCapacity: 25_000,
  }),
  deedEntry({
    id: 'heavy_water_harvester',
    name: 'Heavy Moisture Vaporator',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'water',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 50,
    ber: 7,
    hopperCapacity: 65_000,
  }),
  deedEntry({
    id: 'elite_water_harvester',
    name: 'Elite Moisture Vaporator',
    category: 'harvester',
    tier: 'elite',
    resourceType: 'water',
    objectTag: OBJECT_TAGS.INSO,
    lots: 5,
    maintPerHour: 46,
    powerPerHour: 75,
    ber: 13,
    hopperCapacity: 100_000,
  }),

  // Solar & Wind Power Generators (INSO, self-powered)
  deedEntry({
    id: 'solar_harvester',
    name: 'Solar Energy Generator',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'solar_energy',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 0,
    ber: 6,
    hopperCapacity: 30_000,
    selfPowered: true,
  }),
  deedEntry({
    id: 'heavy_solar_harvester',
    name: 'Heavy Solar Energy Generator',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'solar_energy',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 0,
    ber: 12,
    hopperCapacity: 75_000,
    selfPowered: true,
  }),
  deedEntry({
    id: 'wind_harvester',
    name: 'Wind Power Generator',
    category: 'harvester',
    tier: 'personal',
    resourceType: 'wind_energy',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 15,
    powerPerHour: 0,
    ber: 8,
    hopperCapacity: 40_000,
    selfPowered: true,
  }),
  deedEntry({
    id: 'heavy_wind_harvester',
    name: 'Heavy Wind Power Generator',
    category: 'harvester',
    tier: 'heavy',
    resourceType: 'wind_energy',
    objectTag: OBJECT_TAGS.INSO,
    lots: 2,
    maintPerHour: 30,
    powerPerHour: 0,
    ber: 15,
    hopperCapacity: 90_000,
    selfPowered: true,
  }),

  // Factories (INSO)
  deedEntry({
    id: 'equipment_factory',
    name: 'Equipment Factory',
    category: 'factory',
    tier: 'factory',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 40,
    powerPerHour: 60,
  }),
  deedEntry({
    id: 'food_chemical_factory',
    name: 'Food & Chemical Factory',
    category: 'factory',
    tier: 'factory',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 40,
    powerPerHour: 60,
  }),
  deedEntry({
    id: 'structure_factory',
    name: 'Structure & Furniture Factory',
    category: 'factory',
    tier: 'factory',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 40,
    powerPerHour: 60,
  }),
  deedEntry({
    id: 'wearables_factory',
    name: 'Wearables Factory',
    category: 'factory',
    tier: 'factory',
    objectTag: OBJECT_TAGS.INSO,
    lots: 1,
    maintPerHour: 40,
    powerPerHour: 60,
  }),
]);

const DEED_BY_ID = new Map(ARCHITECT_DEED_CATALOG.map((d) => [d.id, d]));

const INSO_SCHEMA_ENTRY = EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO] ?? null;
const BUIO_SCHEMA_ENTRY = EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO] ?? null;

export const ARCHITECT_DEED_INSO_SCHEMA_READY = Boolean(
  INSO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.SHARED] &&
    INSO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.SHARED_NP] &&
    INSO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.UI],
);

export const ARCHITECT_DEED_BUIO_SCHEMA_READY = Boolean(
  BUIO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.SHARED] &&
    BUIO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.SHARED_NP],
);

const INSO_UI_FIELD_NAMES = Object.freeze(
  Array.isArray(INSO_SCHEMA_ENTRY?.[BASELINE_PACKAGE_IDS.UI])
    ? INSO_SCHEMA_ENTRY[BASELINE_PACKAGE_IDS.UI].map(([name]) => name)
    : [],
);
const INSO_REGISTERED_IN_INDEX = PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.INSO);
const BUIO_REGISTERED_IN_INDEX = PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.BUIO);
const PARITY_COVERAGE = getParityCoverageSummary();

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function round2(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function hasForbiddenOwnKey(obj) {
  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return true;
  }
  return false;
}

function sanitizeLabel(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(CONTROL_AND_BIDI_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > ARCHITECT_DEED_LIMITS.maxLabelLength
    ? cleaned.slice(0, ARCHITECT_DEED_LIMITS.maxLabelLength)
    : cleaned;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return value;
}

function fail(code, error) {
  return deepFreeze({ ok: false, code, error });
}

function isFiniteInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isSafeIntegerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function computeTaxMultiplier(cityTaxRate) {
  return round2(1 + cityTaxRate / 100);
}

function evaluateDeedMetrics(deed, opts) {
  const quantity = opts.quantity;
  const active = opts.active;
  const taxMultiplier = opts.taxMultiplier;
  const berMultiplier = opts.berMultiplier;
  const concentrationPct = opts.concentrationPct;
  const powerReserve = opts.powerReserve;
  const escrowCredits = opts.escrowCredits;

  const lotsUsed = deed.lots * quantity;
  const baseMaintPerHour = round2(deed.maintPerHour * quantity);
  const effectiveMaintPerHour = round2(deed.maintPerHour * taxMultiplier * quantity);
  const maintPerDay = round2(effectiveMaintPerHour * 24);
  const maintPerWeek = round2(effectiveMaintPerHour * 168);

  const unitEffectiveMaintPerHour = round2(deed.maintPerHour * taxMultiplier);
  const maintPerLotPerHour = deed.lots > 0 ? round2(unitEffectiveMaintPerHour / deed.lots) : 0;

  const powerPerHour = active ? round2(deed.powerPerHour * quantity) : 0;
  const powerPerDay = round2(powerPerHour * 24);
  const powerPerWeek = round2(powerPerHour * 168);

  const effectiveBer = deed.ber > 0 ? round2(deed.ber * berMultiplier) : 0;
  const extractionPerHour =
    active && effectiveBer > 0
      ? round2(effectiveBer * 60 * (concentrationPct / 100) * quantity)
      : 0;
  const extractionPerDay = round2(extractionPerHour * 24);
  const extractionPerWeek = round2(extractionPerHour * 168);

  const berPerLot = deed.lots > 0 ? round2(effectiveBer / deed.lots) : 0;
  const berPerPower = deed.powerPerHour > 0 ? round2(effectiveBer / deed.powerPerHour) : 0;
  const berPerMaint = unitEffectiveMaintPerHour > 0 ? round2(effectiveBer / unitEffectiveMaintPerHour) : 0;

  const totalHopperCapacity = deed.hopperCapacity * quantity;
  const hopperFillHours =
    extractionPerHour > 0 && totalHopperCapacity > 0
      ? round2(totalHopperCapacity / extractionPerHour)
      : null;
  const powerDepletionHours =
    powerPerHour > 0 && powerReserve > 0 ? round2(powerReserve / powerPerHour) : null;
  const escrowRunwayHours =
    effectiveMaintPerHour > 0 ? round2(escrowCredits / effectiveMaintPerHour) : null;

  return Object.freeze({
    lotsUsed,
    baseMaintPerHour,
    effectiveMaintPerHour,
    maintPerDay,
    maintPerWeek,
    maintPerLotPerHour,
    powerPerHour,
    powerPerDay,
    powerPerWeek,
    effectiveBer,
    extractionPerHour,
    extractionPerDay,
    extractionPerWeek,
    berPerLot,
    berPerPower,
    berPerMaint,
    totalHopperCapacity,
    hopperFillHours,
    powerDepletionHours,
    escrowRunwayHours,
  });
}

function buildComparisonMatrix(deedIds, cityTaxRate, compareOpts) {
  const opts = isPlainObject(compareOpts) ? compareOpts : {};
  const berMultiplier =
    opts.berMultiplier === undefined ? 1 : opts.berMultiplier;
  const concentrationPct =
    opts.concentrationPct === undefined ? 100 : opts.concentrationPct;

  if (
    !isFiniteInRange(
      berMultiplier,
      ARCHITECT_DEED_LIMITS.minBerMultiplier,
      ARCHITECT_DEED_LIMITS.maxBerMultiplier,
    )
  ) {
    return fail('invalid_ber_multiplier', 'BER multiplier out of valid range');
  }
  if (
    !isFiniteInRange(
      concentrationPct,
      ARCHITECT_DEED_LIMITS.minConcentrationPct,
      ARCHITECT_DEED_LIMITS.maxConcentrationPct,
    )
  ) {
    return fail('invalid_concentration', 'Concentration percent must be between 0 and 100');
  }

  const taxMultiplier = computeTaxMultiplier(cityTaxRate);
  const seen = new Set();
  const entries = [];

  for (let i = 0; i < deedIds.length; i += 1) {
    const rawId = deedIds[i];
    if (!isSafeKey(rawId)) {
      return fail('invalid_deed_id', 'Deed ID is invalid or forbidden');
    }
    const deed = DEED_BY_ID.get(rawId);
    if (!deed) {
      return fail('unknown_deed', `Unknown deed ID: ${rawId}`);
    }
    if (seen.has(rawId)) continue;
    seen.add(rawId);
    if (entries.length >= ARCHITECT_DEED_LIMITS.maxCompareIds) break;

    const metrics = evaluateDeedMetrics(deed, {
      quantity: 1,
      active: true,
      taxMultiplier,
      berMultiplier,
      concentrationPct,
      powerReserve: 0,
      escrowCredits: 0,
    });

    entries.push(
      Object.freeze({
        id: deed.id,
        name: deed.name,
        category: deed.category,
        tier: deed.tier,
        resourceType: deed.resourceType,
        objectTag: deed.objectTag,
        lots: deed.lots,
        cityExempt: deed.cityExempt,
        selfPowered: deed.selfPowered,
        baseMaintPerHour: metrics.baseMaintPerHour,
        effectiveMaintPerHour: metrics.effectiveMaintPerHour,
        maintPerDay: metrics.maintPerDay,
        maintPerWeek: metrics.maintPerWeek,
        maintPerLotPerHour: metrics.maintPerLotPerHour,
        powerPerHour: metrics.powerPerHour,
        powerPerDay: metrics.powerPerDay,
        ber: deed.ber,
        effectiveBer: metrics.effectiveBer,
        extractionPerHour: metrics.extractionPerHour,
        extractionPerDay: metrics.extractionPerDay,
        berPerLot: metrics.berPerLot,
        berPerPower: metrics.berPerPower,
        berPerMaint: metrics.berPerMaint,
        hopperCapacity: deed.hopperCapacity,
        hopperFillHours: metrics.hopperFillHours,
        storageItems: deed.storageItems,
      }),
    );
  }

  let lowestMaintPerHourId = null;
  let lowestMaintPerLotId = null;
  let highestBerPerLotId = null;
  let highestBerPerPowerId = null;
  let highestBerPerMaintId = null;

  for (const e of entries) {
    if (
      lowestMaintPerHourId === null ||
      e.effectiveMaintPerHour <
        entries.find((x) => x.id === lowestMaintPerHourId).effectiveMaintPerHour
    ) {
      lowestMaintPerHourId = e.id;
    }
    if (e.lots > 0) {
      if (
        lowestMaintPerLotId === null ||
        e.maintPerLotPerHour <
          entries.find((x) => x.id === lowestMaintPerLotId).maintPerLotPerHour
      ) {
        lowestMaintPerLotId = e.id;
      }
      if (
        e.effectiveBer > 0 &&
        (highestBerPerLotId === null ||
          e.berPerLot > entries.find((x) => x.id === highestBerPerLotId).berPerLot)
      ) {
        highestBerPerLotId = e.id;
      }
    }
    if (e.powerPerHour > 0 && e.effectiveBer > 0) {
      if (
        highestBerPerPowerId === null ||
        e.berPerPower > entries.find((x) => x.id === highestBerPerPowerId).berPerPower
      ) {
        highestBerPerPowerId = e.id;
      }
    }
    if (e.effectiveBer > 0 && e.effectiveMaintPerHour > 0) {
      if (
        highestBerPerMaintId === null ||
        e.berPerMaint > entries.find((x) => x.id === highestBerPerMaintId).berPerMaint
      ) {
        highestBerPerMaintId = e.id;
      }
    }
  }

  return deepFreeze({
    ok: true,
    cityTaxRate,
    taxMultiplier,
    berMultiplier: round2(berMultiplier),
    concentrationPct: round2(concentrationPct),
    entries,
    bestBy: {
      lowestMaintPerHour: lowestMaintPerHourId,
      lowestMaintPerLot: lowestMaintPerLotId,
      highestBerPerLot: highestBerPerLotId,
      highestBerPerPower: highestBerPerPowerId,
      highestBerPerMaint: highestBerPerMaintId,
    },
  });
}

function buildEscrowProjection(plansList, days, cityTaxRate, simOpts) {
  if (
    !isSafeIntegerInRange(
      days,
      ARCHITECT_DEED_LIMITS.minDays,
      ARCHITECT_DEED_LIMITS.maxDays,
    )
  ) {
    return fail(
      'invalid_days',
      `Days must be an integer between ${ARCHITECT_DEED_LIMITS.minDays} and ${ARCHITECT_DEED_LIMITS.maxDays}`,
    );
  }

  const opts = isPlainObject(simOpts) ? simOpts : {};
  if (hasForbiddenOwnKey(opts)) {
    return fail('forbidden_key', 'Simulation options contain a forbidden key');
  }

  const taxRate =
    opts.cityTaxRateOverride === undefined ? cityTaxRate : opts.cityTaxRateOverride;
  if (
    !isFiniteInRange(
      taxRate,
      ARCHITECT_DEED_LIMITS.minCityTaxRate,
      ARCHITECT_DEED_LIMITS.maxCityTaxRate,
    )
  ) {
    return fail('invalid_tax_rate', 'City tax rate override out of valid range');
  }

  const energyUnitCost = opts.energyUnitCost === undefined ? 0 : opts.energyUnitCost;
  if (!isFiniteInRange(energyUnitCost, 0, ARCHITECT_DEED_LIMITS.maxEnergyUnitCost)) {
    return fail('invalid_energy_cost', 'Energy unit cost out of valid range');
  }

  const taxMultiplier = computeTaxMultiplier(taxRate);
  let defaultTreasury = 0;
  let defaultPowerReserve = 0;
  let dailyMaintCredits = 0;
  let dailyPowerUnits = 0;
  let dailyExtractionUnits = 0;

  for (let i = 0; i < plansList.length; i += 1) {
    const plan = plansList[i];
    const deed = DEED_BY_ID.get(plan.deedId);
    if (!deed) continue;
    defaultTreasury += plan.escrowCredits;
    defaultPowerReserve += plan.powerReserve;
    const metrics = evaluateDeedMetrics(deed, {
      quantity: plan.quantity,
      active: plan.active,
      taxMultiplier,
      berMultiplier: plan.berMultiplier,
      concentrationPct: plan.concentrationPct,
      powerReserve: plan.powerReserve,
      escrowCredits: plan.escrowCredits,
    });
    dailyMaintCredits += metrics.maintPerDay;
    dailyPowerUnits += metrics.powerPerDay;
    dailyExtractionUnits += metrics.extractionPerDay;
  }

  dailyMaintCredits = round2(dailyMaintCredits);
  dailyPowerUnits = round2(dailyPowerUnits);
  dailyExtractionUnits = round2(dailyExtractionUnits);
  const dailyEnergyCredits = round2(dailyPowerUnits * energyUnitCost);
  const dailyTotalCredits = round2(dailyMaintCredits + dailyEnergyCredits);

  const isDefaultTreasury = opts.startingTreasury === undefined;
  const maxDefaultPlanCount = Math.min(
    Math.max(1, plansList.length),
    ARCHITECT_DEED_LIMITS.maxAllowedPlans,
  );
  const startingTreasury = isDefaultTreasury ? round2(defaultTreasury) : opts.startingTreasury;
  const maxAllowedTreasury = isDefaultTreasury
    ? ARCHITECT_DEED_LIMITS.maxCredits * maxDefaultPlanCount
    : ARCHITECT_DEED_LIMITS.maxCredits;
  if (!isFiniteInRange(startingTreasury, 0, maxAllowedTreasury)) {
    return fail('invalid_treasury', 'Starting treasury out of valid range');
  }

  const isDefaultPowerReserve = opts.powerReserveTotal === undefined;
  const startingPowerReserve = isDefaultPowerReserve
    ? round2(defaultPowerReserve)
    : opts.powerReserveTotal;
  const maxAllowedPowerReserve = isDefaultPowerReserve
    ? ARCHITECT_DEED_LIMITS.maxPowerReserve * maxDefaultPlanCount
    : ARCHITECT_DEED_LIMITS.maxPowerReserve;
  if (!isFiniteInRange(startingPowerReserve, 0, maxAllowedPowerReserve)) {
    return fail('invalid_power_reserve', 'Power reserve out of valid range');
  }

  let remainingTreasury = round2(startingTreasury);
  let remainingPowerUnits = round2(startingPowerReserve);
  let cumulativeMaintCredits = 0;
  let cumulativeEnergyCredits = 0;
  let cumulativeTotalCredits = 0;
  let cumulativePowerUnits = 0;
  let cumulativeExtractionUnits = 0;
  let daysFunded = 0;
  let firstShortfallDay = null;
  let firstPowerDepletionDay = null;

  const schedule = [];
  for (let day = 1; day <= days; day += 1) {
    cumulativeMaintCredits = round2(cumulativeMaintCredits + dailyMaintCredits);
    cumulativeEnergyCredits = round2(cumulativeEnergyCredits + dailyEnergyCredits);
    cumulativeTotalCredits = round2(cumulativeTotalCredits + dailyTotalCredits);
    cumulativePowerUnits = round2(cumulativePowerUnits + dailyPowerUnits);
    cumulativeExtractionUnits = round2(cumulativeExtractionUnits + dailyExtractionUnits);

    remainingTreasury = round2(startingTreasury - cumulativeTotalCredits);
    const funded = remainingTreasury >= 0;
    if (funded) {
      daysFunded += 1;
    } else if (firstShortfallDay === null) {
      firstShortfallDay = day;
    }

    remainingPowerUnits = round2(Math.max(0, startingPowerReserve - cumulativePowerUnits));
    if (dailyPowerUnits > 0 && remainingPowerUnits <= 0 && firstPowerDepletionDay === null) {
      firstPowerDepletionDay = day;
    }

    schedule.push(
      Object.freeze({
        day,
        dailyMaintCredits,
        dailyEnergyCredits,
        dailyTotalCredits,
        cumulativeMaintCredits,
        cumulativeTotalCredits,
        remainingTreasury,
        funded,
        dailyPowerUnits,
        remainingPowerUnits,
        dailyExtractionUnits,
        cumulativeExtractionUnits,
      }),
    );
  }

  const totalMaintCredits = cumulativeMaintCredits;
  const totalEnergyCredits = cumulativeEnergyCredits;
  const totalCredits = cumulativeTotalCredits;
  const endingTreasury = remainingTreasury;
  const shortfallCredits = endingTreasury < 0 ? round2(-endingTreasury) : 0;

  return deepFreeze({
    ok: true,
    days,
    cityTaxRate: round2(taxRate),
    taxMultiplier,
    energyUnitCost: round2(energyUnitCost),
    startingTreasury: round2(startingTreasury),
    startingPowerReserve: round2(startingPowerReserve),
    dailyMaintCredits,
    dailyEnergyCredits,
    dailyTotalCredits,
    dailyPowerUnits,
    dailyExtractionUnits,
    totalMaintCredits,
    totalEnergyCredits,
    totalCredits,
    endingTreasury,
    shortfallCredits,
    daysFunded,
    firstShortfallDay,
    totalPowerUnits: cumulativePowerUnits,
    endingPowerUnits: remainingPowerUnits,
    firstPowerDepletionDay,
    totalExtractionUnits: cumulativeExtractionUnits,
    schedule,
  });
}

export function createArchitectHarvesterDeedsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteInRange(options.initialNowMs, 0, Number.MAX_SAFE_INTEGER)
    ? Math.trunc(options.initialNowMs)
    : isFiniteInRange(options.nowMs, 0, Number.MAX_SAFE_INTEGER)
      ? Math.trunc(options.nowMs)
      : 0;

  const initialMaxLots = isSafeIntegerInRange(
    options.maxLots,
    ARCHITECT_DEED_LIMITS.minMaxLots,
    ARCHITECT_DEED_LIMITS.maxAllowedLots,
  )
    ? options.maxLots
    : ARCHITECT_DEED_LIMITS.defaultMaxLots;

  const maxPlans = isSafeIntegerInRange(
    options.maxPlans,
    1,
    ARCHITECT_DEED_LIMITS.maxAllowedPlans,
  )
    ? options.maxPlans
    : ARCHITECT_DEED_LIMITS.defaultMaxPlans;

  const initialCityTaxRate = isFiniteInRange(
    options.cityTaxRate,
    ARCHITECT_DEED_LIMITS.minCityTaxRate,
    ARCHITECT_DEED_LIMITS.maxCityTaxRate,
  )
    ? round2(options.cityTaxRate)
    : ARCHITECT_DEED_LIMITS.defaultCityTaxRate;

  let currentNowMs = initialNowMs;
  let maxLots = initialMaxLots;
  let cityTaxRate = initialCityTaxRate;
  let nextPlanSeq = 1;
  const plans = new Map();
  const subscribers = new Set();

  function readClock(explicitNowMs) {
    let raw = explicitNowMs;
    if (raw === undefined && clockFn) {
      try {
        raw = clockFn();
      } catch {
        raw = currentNowMs;
      }
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const candidate = Math.trunc(raw);
      if (candidate > currentNowMs) {
        currentNowMs = candidate;
      }
    }
    return currentNowMs;
  }

  function currentUsedLots() {
    let total = 0;
    for (const plan of plans.values()) {
      const deed = DEED_BY_ID.get(plan.deedId);
      if (deed) total += deed.lots * plan.quantity;
    }
    return total;
  }

  function enrichPlan(plan) {
    const deed = DEED_BY_ID.get(plan.deedId);
    const taxMultiplier = computeTaxMultiplier(cityTaxRate);
    const metrics = evaluateDeedMetrics(deed, {
      quantity: plan.quantity,
      active: plan.active,
      taxMultiplier,
      berMultiplier: plan.berMultiplier,
      concentrationPct: plan.concentrationPct,
      powerReserve: plan.powerReserve,
      escrowCredits: plan.escrowCredits,
    });
    return Object.freeze({
      id: plan.id,
      deedId: plan.deedId,
      name: deed.name,
      category: deed.category,
      tier: deed.tier,
      resourceType: deed.resourceType,
      objectTag: deed.objectTag,
      label: plan.label,
      quantity: plan.quantity,
      lotsEach: deed.lots,
      cityExempt: deed.cityExempt,
      selfPowered: deed.selfPowered,
      active: plan.active,
      berMultiplier: plan.berMultiplier,
      concentrationPct: plan.concentrationPct,
      powerReserve: plan.powerReserve,
      escrowCredits: plan.escrowCredits,
      metrics,
    });
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs = readClock(explicitNowMs);
    const taxMultiplier = computeTaxMultiplier(cityTaxRate);
    const enrichedPlans = [];

    let usedLots = 0;
    let totalStructures = 0;
    let activeStructures = 0;
    let baseMaintPerHour = 0;
    let effectiveMaintPerHour = 0;
    let powerPerHour = 0;
    let extractionPerHour = 0;
    let totalEscrowCredits = 0;
    let totalPowerReserve = 0;

    for (const plan of plans.values()) {
      const entry = enrichPlan(plan);
      enrichedPlans.push(entry);
      usedLots += entry.metrics.lotsUsed;
      totalStructures += entry.quantity;
      if (entry.active) activeStructures += entry.quantity;
      baseMaintPerHour += entry.metrics.baseMaintPerHour;
      effectiveMaintPerHour += entry.metrics.effectiveMaintPerHour;
      powerPerHour += entry.metrics.powerPerHour;
      extractionPerHour += entry.metrics.extractionPerHour;
      totalEscrowCredits += entry.escrowCredits;
      totalPowerReserve += entry.powerReserve;
    }

    baseMaintPerHour = round2(baseMaintPerHour);
    effectiveMaintPerHour = round2(effectiveMaintPerHour);
    powerPerHour = round2(powerPerHour);
    extractionPerHour = round2(extractionPerHour);
    totalEscrowCredits = round2(totalEscrowCredits);
    totalPowerReserve = round2(totalPowerReserve);

    const remainingLots = maxLots - usedLots;
    const utilizationPct = maxLots > 0 ? round2((usedLots / maxLots) * 100) : 0;

    return deepFreeze({
      nowMs,
      lotBudget: {
        maxLots,
        usedLots,
        remainingLots,
        overBudget: usedLots > maxLots,
        utilizationPct,
      },
      cityTaxRate,
      taxMultiplier,
      totals: {
        planCount: enrichedPlans.length,
        maxPlans,
        totalStructures,
        activeStructures,
        baseMaintPerHour,
        effectiveMaintPerHour,
        maintPerDay: round2(effectiveMaintPerHour * 24),
        maintPerWeek: round2(effectiveMaintPerHour * 168),
        powerPerHour,
        powerPerDay: round2(powerPerHour * 24),
        powerPerWeek: round2(powerPerHour * 168),
        extractionPerHour,
        extractionPerDay: round2(extractionPerHour * 24),
        extractionPerWeek: round2(extractionPerHour * 168),
        totalEscrowCredits,
        totalPowerReserve,
      },
      plans: enrichedPlans,
      catalog: ARCHITECT_DEED_CATALOG,
      defaultComparison: buildComparisonMatrix(
        ARCHITECT_DEFAULT_COMPARE_IDS,
        cityTaxRate,
        {},
      ),
      defaultEscrow: buildEscrowProjection(
        [...plans.values()],
        ARCHITECT_DEED_LIMITS.defaultDays,
        cityTaxRate,
        {},
      ),
      parity: {
        insoTag: OBJECT_TAGS.INSO,
        buioTag: OBJECT_TAGS.BUIO,
        insoSchemaReady: ARCHITECT_DEED_INSO_SCHEMA_READY,
        buioSchemaReady: ARCHITECT_DEED_BUIO_SCHEMA_READY,
        insoRegisteredInIndex: INSO_REGISTERED_IN_INDEX,
        buioRegisteredInIndex: BUIO_REGISTERED_IN_INDEX,
        insoUiFields: INSO_UI_FIELD_NAMES,
        objectTagsCount: PARITY_COVERAGE.objectTags,
        wireMessageCount: PARITY_COVERAGE.wireMessages,
        controllerCodecsCount: PARITY_COVERAGE.controllerCodecs,
      },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Keep other subscribers healthy if one throws.
      }
    }
  }

  function setLotBudget(nextMaxLots) {
    if (
      !isSafeIntegerInRange(
        nextMaxLots,
        ARCHITECT_DEED_LIMITS.minMaxLots,
        ARCHITECT_DEED_LIMITS.maxAllowedLots,
      )
    ) {
      return fail(
        'invalid_lot_budget',
        `Lot budget must be an integer between ${ARCHITECT_DEED_LIMITS.minMaxLots} and ${ARCHITECT_DEED_LIMITS.maxAllowedLots}`,
      );
    }
    maxLots = nextMaxLots;
    const usedLots = currentUsedLots();
    notify();
    return deepFreeze({
      ok: true,
      maxLots,
      usedLots,
      remainingLots: maxLots - usedLots,
      overBudget: usedLots > maxLots,
    });
  }

  function setCityTaxRate(ratePct) {
    if (
      !isFiniteInRange(
        ratePct,
        ARCHITECT_DEED_LIMITS.minCityTaxRate,
        ARCHITECT_DEED_LIMITS.maxCityTaxRate,
      )
    ) {
      return fail(
        'invalid_tax_rate',
        `City tax rate must be between ${ARCHITECT_DEED_LIMITS.minCityTaxRate}% and ${ARCHITECT_DEED_LIMITS.maxCityTaxRate}%`,
      );
    }
    cityTaxRate = round2(ratePct);
    notify();
    return deepFreeze({
      ok: true,
      cityTaxRate,
      taxMultiplier: computeTaxMultiplier(cityTaxRate),
    });
  }

  function addDeedPlan(input) {
    if (!isPlainObject(input)) {
      return fail('invalid_input', 'Deed plan input must be a plain object');
    }
    if (hasForbiddenOwnKey(input)) {
      return fail('forbidden_key', 'Deed plan input contains a forbidden key');
    }
    if (plans.size >= maxPlans) {
      return fail('plan_limit_reached', `Plan cap (${maxPlans}) reached`);
    }

    const deedId = input.deedId;
    if (!isSafeKey(deedId)) {
      return fail('invalid_deed_id', 'Deed ID is invalid or forbidden');
    }
    const deed = DEED_BY_ID.get(deedId);
    if (!deed) {
      return fail('unknown_deed', `Unknown deed ID: ${deedId}`);
    }

    let id;
    if (input.id !== undefined) {
      if (!isSafeKey(input.id)) {
        return fail('invalid_plan_id', 'Plan ID is invalid or forbidden');
      }
      if (plans.has(input.id)) {
        return fail('duplicate_plan_id', `Plan ID already exists: ${input.id}`);
      }
      id = input.id;
    } else {
      do {
        id = `plan_${nextPlanSeq}`;
        nextPlanSeq += 1;
      } while (plans.has(id));
    }

    const quantity = input.quantity === undefined ? 1 : input.quantity;
    if (
      !isSafeIntegerInRange(
        quantity,
        ARCHITECT_DEED_LIMITS.minQuantity,
        ARCHITECT_DEED_LIMITS.maxQuantity,
      )
    ) {
      return fail(
        'invalid_quantity',
        `Quantity must be an integer between ${ARCHITECT_DEED_LIMITS.minQuantity} and ${ARCHITECT_DEED_LIMITS.maxQuantity}`,
      );
    }

    const active = input.active === undefined ? true : Boolean(input.active);
    const berMultiplier = input.berMultiplier === undefined ? 1 : input.berMultiplier;
    if (
      !isFiniteInRange(
        berMultiplier,
        ARCHITECT_DEED_LIMITS.minBerMultiplier,
        ARCHITECT_DEED_LIMITS.maxBerMultiplier,
      )
    ) {
      return fail('invalid_ber_multiplier', 'BER multiplier out of valid range');
    }

    const concentrationPct =
      input.concentrationPct === undefined ? 100 : input.concentrationPct;
    if (
      !isFiniteInRange(
        concentrationPct,
        ARCHITECT_DEED_LIMITS.minConcentrationPct,
        ARCHITECT_DEED_LIMITS.maxConcentrationPct,
      )
    ) {
      return fail('invalid_concentration', 'Concentration percent must be between 0 and 100');
    }

    const powerReserve = input.powerReserve === undefined ? 0 : input.powerReserve;
    if (!isFiniteInRange(powerReserve, 0, ARCHITECT_DEED_LIMITS.maxPowerReserve)) {
      return fail('invalid_power_reserve', 'Power reserve out of valid range');
    }

    const escrowCredits = input.escrowCredits === undefined ? 0 : input.escrowCredits;
    if (!isFiniteInRange(escrowCredits, 0, ARCHITECT_DEED_LIMITS.maxCredits)) {
      return fail('invalid_escrow', 'Escrow credits out of valid range');
    }

    const lotsNeeded = deed.lots * quantity;
    const usedBefore = currentUsedLots();
    if (usedBefore + lotsNeeded > maxLots) {
      return fail(
        'lot_budget_exceeded',
        `Requires ${lotsNeeded} lot(s); only ${Math.max(0, maxLots - usedBefore)} remaining of ${maxLots}`,
      );
    }

    const plan = {
      id,
      deedId,
      label: sanitizeLabel(input.label, deed.name),
      quantity,
      active,
      berMultiplier: round2(berMultiplier),
      concentrationPct: round2(concentrationPct),
      powerReserve: round2(powerReserve),
      escrowCredits: round2(escrowCredits),
    };
    plans.set(id, plan);
    const enriched = enrichPlan(plan);
    const usedLots = usedBefore + lotsNeeded;
    notify();

    return deepFreeze({
      ok: true,
      plan: enriched,
      usedLots,
      remainingLots: maxLots - usedLots,
    });
  }

  function removeDeedPlan(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_plan_id', 'Plan ID is invalid or forbidden');
    }
    if (!plans.has(id)) {
      return fail('plan_not_found', `Plan not found: ${id}`);
    }
    plans.delete(id);
    const usedLots = currentUsedLots();
    notify();
    return deepFreeze({
      ok: true,
      removedId: id,
      usedLots,
      remainingLots: maxLots - usedLots,
    });
  }

  function updateDeedPlan(id, patch) {
    if (!isSafeKey(id)) {
      return fail('invalid_plan_id', 'Plan ID is invalid or forbidden');
    }
    const existing = plans.get(id);
    if (!existing) {
      return fail('plan_not_found', `Plan not found: ${id}`);
    }
    if (!isPlainObject(patch)) {
      return fail('invalid_patch', 'Patch must be a plain object');
    }
    if (hasForbiddenOwnKey(patch)) {
      return fail('forbidden_key', 'Patch contains a forbidden key');
    }

    const deed = DEED_BY_ID.get(existing.deedId);
    const next = { ...existing };

    if (Object.prototype.hasOwnProperty.call(patch, 'label')) {
      next.label = sanitizeLabel(patch.label, deed.name);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'active')) {
      next.active = Boolean(patch.active);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'quantity')) {
      if (
        !isSafeIntegerInRange(
          patch.quantity,
          ARCHITECT_DEED_LIMITS.minQuantity,
          ARCHITECT_DEED_LIMITS.maxQuantity,
        )
      ) {
        return fail('invalid_quantity', 'Quantity out of valid range');
      }
      next.quantity = patch.quantity;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'berMultiplier')) {
      if (
        !isFiniteInRange(
          patch.berMultiplier,
          ARCHITECT_DEED_LIMITS.minBerMultiplier,
          ARCHITECT_DEED_LIMITS.maxBerMultiplier,
        )
      ) {
        return fail('invalid_ber_multiplier', 'BER multiplier out of valid range');
      }
      next.berMultiplier = round2(patch.berMultiplier);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'concentrationPct')) {
      if (
        !isFiniteInRange(
          patch.concentrationPct,
          ARCHITECT_DEED_LIMITS.minConcentrationPct,
          ARCHITECT_DEED_LIMITS.maxConcentrationPct,
        )
      ) {
        return fail('invalid_concentration', 'Concentration percent must be between 0 and 100');
      }
      next.concentrationPct = round2(patch.concentrationPct);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'powerReserve')) {
      if (!isFiniteInRange(patch.powerReserve, 0, ARCHITECT_DEED_LIMITS.maxPowerReserve)) {
        return fail('invalid_power_reserve', 'Power reserve out of valid range');
      }
      next.powerReserve = round2(patch.powerReserve);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'escrowCredits')) {
      if (!isFiniteInRange(patch.escrowCredits, 0, ARCHITECT_DEED_LIMITS.maxCredits)) {
        return fail('invalid_escrow', 'Escrow credits out of valid range');
      }
      next.escrowCredits = round2(patch.escrowCredits);
    }

    const oldLots = deed.lots * existing.quantity;
    const newLots = deed.lots * next.quantity;
    const usedAfter = currentUsedLots() - oldLots + newLots;
    if (usedAfter > maxLots) {
      return fail(
        'lot_budget_exceeded',
        `Update requires ${usedAfter} total lot(s), exceeding budget of ${maxLots}`,
      );
    }

    plans.set(id, next);
    const enriched = enrichPlan(next);
    notify();

    return deepFreeze({
      ok: true,
      plan: enriched,
      usedLots: usedAfter,
      remainingLots: maxLots - usedAfter,
    });
  }

  function compareDeeds(deedIds, compareOpts = {}) {
    const ids =
      deedIds === undefined
        ? ARCHITECT_DEFAULT_COMPARE_IDS
        : Array.isArray(deedIds)
          ? deedIds
          : null;
    if (!ids) {
      return fail('invalid_deed_list', 'compareDeeds expects an array of deed IDs');
    }
    if (ids.length === 0) {
      return fail('empty_deed_list', 'compareDeeds requires at least one deed ID');
    }
    return buildComparisonMatrix(ids, cityTaxRate, compareOpts);
  }

  function simulateDays(days, simOpts = {}) {
    return buildEscrowProjection([...plans.values()], days, cityTaxRate, simOpts);
  }

  function tick(nowMs) {
    const before = currentNowMs;
    const after = readClock(nowMs);
    return deepFreeze({
      ok: true,
      nowMs: after,
      advanced: after > before,
      elapsedMs: after - before,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= ARCHITECT_DEED_LIMITS.maxSubscribers) {
      return () => {};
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
    const ro = isPlainObject(resetOpts) ? resetOpts : {};
    plans.clear();
    nextPlanSeq = 1;
    maxLots = isSafeIntegerInRange(
      ro.maxLots,
      ARCHITECT_DEED_LIMITS.minMaxLots,
      ARCHITECT_DEED_LIMITS.maxAllowedLots,
    )
      ? ro.maxLots
      : initialMaxLots;
    cityTaxRate = isFiniteInRange(
      ro.cityTaxRate,
      ARCHITECT_DEED_LIMITS.minCityTaxRate,
      ARCHITECT_DEED_LIMITS.maxCityTaxRate,
    )
      ? round2(ro.cityTaxRate)
      : initialCityTaxRate;
    if (ro.resetClock === true) {
      currentNowMs = initialNowMs;
    }
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    setLotBudget,
    addDeedPlan,
    removeDeedPlan,
    updateDeedPlan,
    setCityTaxRate,
    compareDeeds,
    simulateDays,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

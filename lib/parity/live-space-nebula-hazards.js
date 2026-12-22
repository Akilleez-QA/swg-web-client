// Live SWG Source JTL Space Nebula Zones, Asteroid Fields & Hazard Mitigation runtime.
// Pure browser/Node-safe ESM: zero DOM globals, zero Node built-ins, zero RNG.
//
// Wires directly to existing lib/parity/ exports:
//   - object-baselines-ship.js (SHIP_OBJECT_TAGS, WIRE_TAG_TO_SHIP_OBJECT,
//                               BASELINE_PACKAGE_IDS, parseShipObjectMessage)
//   - ui-mediators.js          (SAFE_KEY_RE, sanitizeMacroText)
//   - index.js                 (PARITY_OBJECT_TAGS, parseParityObjectMessage,
//                               getParityCoverageSummary)

import {
  PARITY_OBJECT_TAGS,
  getParityCoverageSummary,
  parseParityObjectMessage,
} from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import {
  SAFE_KEY_RE,
  sanitizeMacroText,
} from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const SPACE_HAZARD_TYPES = Object.freeze([
  'ion_nebula',
  'radiation_cloud',
  'corrosive_gas',
  'micro_asteroid_belt',
  'gravity_well',
  'emp_squall',
]);

const HAZARD_TYPE_SET = new Set(SPACE_HAZARD_TYPES);

export const SPACE_HAZARD_SEVERITY_TIERS = Object.freeze([
  Object.freeze({
    key: 'low',
    rank: 1,
    label: 'Low',
    damageMultiplier: 0.5,
    warningBase: 0.28,
  }),
  Object.freeze({
    key: 'moderate',
    rank: 2,
    label: 'Moderate',
    damageMultiplier: 1.0,
    warningBase: 0.42,
  }),
  Object.freeze({
    key: 'high',
    rank: 3,
    label: 'High',
    damageMultiplier: 1.5,
    warningBase: 0.56,
  }),
  Object.freeze({
    key: 'severe',
    rank: 4,
    label: 'Severe',
    damageMultiplier: 2.2,
    warningBase: 0.72,
  }),
  Object.freeze({
    key: 'critical',
    rank: 5,
    label: 'Critical',
    damageMultiplier: 3.0,
    warningBase: 0.88,
  }),
]);

const SEVERITY_BY_KEY = new Map(
  SPACE_HAZARD_SEVERITY_TIERS.map((entry) => [entry.key, entry]),
);

export const SPACE_HAZARD_COUNTERMEASURES = Object.freeze([
  'shield_polarity',
  'booster_diversion',
  'hull_plating',
  'ecm_filter',
]);

const COUNTERMEASURE_SET = new Set(SPACE_HAZARD_COUNTERMEASURES);

export const SPACE_HAZARD_COUNTERMEASURE_CATALOG = Object.freeze([
  Object.freeze({
    key: 'shield_polarity',
    label: 'Shield Polarity',
    description: 'Re-phases deflectors against ion nebula and EMP squall discharge.',
    capacitorUpkeepPerSec: 1.5,
  }),
  Object.freeze({
    key: 'booster_diversion',
    label: 'Booster Diversion',
    description: 'Channels thrust to counter gravity well drag and shorten exit ETA.',
    capacitorUpkeepPerSec: 1.0,
  }),
  Object.freeze({
    key: 'hull_plating',
    label: 'Hull Plating',
    description: 'Reinforces chassis plating against corrosive gas, radiation, and impacts.',
    capacitorUpkeepPerSec: 0.5,
  }),
  Object.freeze({
    key: 'ecm_filter',
    label: 'ECM Filter',
    description: 'Filters sensor noise and dampens EMP and radiation disruption.',
    capacitorUpkeepPerSec: 0.75,
  }),
]);

export const SPACE_HAZARD_LIMITS = Object.freeze({
  defaultMaxZones: 32,
  maxAllowedZones: 64,
  defaultMaxLogEntries: 64,
  maxAllowedLogEntries: 256,
  maxSubscribers: 64,
  maxLabelLength: 64,
  maxSectorLength: 48,
  maxMessageLength: 160,
  minRadius: 100,
  maxRadius: 50_000,
  defaultRadius: 1_200,
  defaultShipSpeed: 80,
  maxShipSpeed: 500,
  defaultMaxSpeed: 120,
  defaultShieldFrontMax: 500,
  defaultShieldBackMax: 500,
  defaultCapacitorMax: 400,
  defaultHullMax: 1_200,
  defaultSensorsMax: 100,
  defaultShieldRechargePerSec: 12,
  defaultCapacitorRechargePerSec: 14,
  defaultSensorRecoveryPerSec: 8,
  maxMetricValue: 1_000_000,
  maxDtMs: 60_000,
  minPulseIntensity: 0.25,
  maxPulseIntensity: 3.0,
  warnEnterThreshold: 0.45,
  warnExitThreshold: 0.25,
  pulseWarningDecayPerSec: 0.12,
  shieldBleedRatio: 0.5,
  maxElapsedMs: 86_400_000,
});

export const SPACE_HAZARD_TYPE_CATALOG = Object.freeze({
  ion_nebula: Object.freeze({
    key: 'ion_nebula',
    label: 'Ion Nebula',
    description: 'Charged plasma drains deflector shields and capacitor banks.',
    shieldDmgPerSec: 18,
    capacitorDmgPerSec: 14,
    hullDmgPerSec: 0,
    sensorDrainPerSec: 5,
    speedDragFactor: 0.92,
    speedDmgScale: 0.25,
    recommendedCountermeasure: 'shield_polarity',
  }),
  radiation_cloud: Object.freeze({
    key: 'radiation_cloud',
    label: 'Radiation Cloud',
    description: 'Ionizing emissions bypass deflectors to degrade hull and sensors.',
    shieldDmgPerSec: 6,
    capacitorDmgPerSec: 4,
    hullDmgPerSec: 9,
    sensorDrainPerSec: 8,
    speedDragFactor: 0.96,
    speedDmgScale: 0.2,
    recommendedCountermeasure: 'ecm_filter',
  }),
  corrosive_gas: Object.freeze({
    key: 'corrosive_gas',
    label: 'Corrosive Gas',
    description: 'Caustic vapor etches outer hull plating and abrades shields.',
    shieldDmgPerSec: 8,
    capacitorDmgPerSec: 0,
    hullDmgPerSec: 14,
    sensorDrainPerSec: 3,
    speedDragFactor: 0.9,
    speedDmgScale: 0.25,
    recommendedCountermeasure: 'hull_plating',
  }),
  micro_asteroid_belt: Object.freeze({
    key: 'micro_asteroid_belt',
    label: 'Micro-Asteroid Belt',
    description: 'High-density debris causes kinetic impacts that escalate with speed.',
    shieldDmgPerSec: 12,
    capacitorDmgPerSec: 0,
    hullDmgPerSec: 10,
    sensorDrainPerSec: 2,
    speedDragFactor: 0.85,
    speedDmgScale: 1.5,
    recommendedCountermeasure: 'hull_plating',
  }),
  gravity_well: Object.freeze({
    key: 'gravity_well',
    label: 'Gravity Well',
    description: 'Tidal shear slows ships, strains engines, and lengthens exit ETA.',
    shieldDmgPerSec: 6,
    capacitorDmgPerSec: 10,
    hullDmgPerSec: 5,
    sensorDrainPerSec: 4,
    speedDragFactor: 0.55,
    speedDmgScale: 0.5,
    recommendedCountermeasure: 'booster_diversion',
  }),
  emp_squall: Object.freeze({
    key: 'emp_squall',
    label: 'EMP Squall',
    description: 'Electromagnetic surges spike capacitor drain and disrupt sensors.',
    shieldDmgPerSec: 14,
    capacitorDmgPerSec: 22,
    hullDmgPerSec: 2,
    sensorDrainPerSec: 14,
    speedDragFactor: 0.88,
    speedDmgScale: 0.3,
    recommendedCountermeasure: 'ecm_filter',
  }),
});

export const DEFAULT_SPACE_HAZARD_ZONES = Object.freeze([
  Object.freeze({
    id: 'tat_ion_nebula',
    label: 'Krayt Ion Nebula',
    sector: 'space_tatooine',
    type: 'ion_nebula',
    severity: 'moderate',
    radius: 1_200,
    origin: Object.freeze({ x: 2_400, y: 300, z: -1_800 }),
  }),
  Object.freeze({
    id: 'dath_radiation_cloud',
    label: 'Rancor Radiation Cloud',
    sector: 'space_dathomir',
    type: 'radiation_cloud',
    severity: 'high',
    radius: 1_500,
    origin: Object.freeze({ x: -3_100, y: -450, z: 2_200 }),
  }),
  Object.freeze({
    id: 'ord_corrosive_gas',
    label: 'Mantell Acidic Drift',
    sector: 'space_ord_mantell',
    type: 'corrosive_gas',
    severity: 'moderate',
    radius: 1_100,
    origin: Object.freeze({ x: 1_500, y: -200, z: 3_400 }),
  }),
  Object.freeze({
    id: 'cor_micro_asteroids',
    label: 'Corellian Shrapnel Belt',
    sector: 'space_corellia',
    type: 'micro_asteroid_belt',
    severity: 'high',
    radius: 1_800,
    origin: Object.freeze({ x: -1_900, y: 600, z: -2_600 }),
  }),
  Object.freeze({
    id: 'kash_gravity_well',
    label: 'Kashyyyk Tidal Singularity',
    sector: 'space_kashyyyk',
    type: 'gravity_well',
    severity: 'severe',
    radius: 2_000,
    origin: Object.freeze({ x: 4_200, y: 0, z: 1_100 }),
  }),
  Object.freeze({
    id: 'nab_emp_squall',
    label: 'Theed EMP Squall',
    sector: 'space_naboo',
    type: 'emp_squall',
    severity: 'low',
    radius: 950,
    origin: Object.freeze({ x: 800, y: 150, z: -3_200 }),
  }),
]);

export const SPACE_HAZARD_WIRE_TAGS = Object.freeze({
  shipObjectTag: 'SHIP',
  shipWireTag: SHIP_OBJECT_TAGS.SHIP,
  resolvedObjectType: WIRE_TAG_TO_SHIP_OBJECT[SHIP_OBJECT_TAGS.SHIP],
  baselinePackageIds: BASELINE_PACKAGE_IDS,
  paritySupportsShipTag: PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.SHIP),
});

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function clamp(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function round2(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function cleanText(raw, maxLength, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const sanitized = sanitizeMacroText(raw.replace(CONTROL_AND_BIDI_RE, ' '), maxLength);
  return sanitized || fallback;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function normalizeOrigin(raw) {
  if (!raw || typeof raw !== 'object') {
    return { x: 0, y: 0, z: 0 };
  }
  return {
    x: round2(clamp(raw.x, -500_000, 500_000)),
    y: round2(clamp(raw.y, -500_000, 500_000)),
    z: round2(clamp(raw.z, -500_000, 500_000)),
  };
}

function validateZoneSpec(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_zone_spec' };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!isSafeKey(id)) {
    return { ok: false, reason: 'invalid_zone_id' };
  }
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!HAZARD_TYPE_SET.has(type)) {
    return { ok: false, reason: 'invalid_hazard_type' };
  }
  const severity = typeof raw.severity === 'string' ? raw.severity.trim() : 'moderate';
  if (!SEVERITY_BY_KEY.has(severity)) {
    return { ok: false, reason: 'invalid_severity' };
  }
  if (raw.radius !== undefined && (typeof raw.radius !== 'number' || !Number.isFinite(raw.radius) || raw.radius <= 0)) {
    return { ok: false, reason: 'invalid_radius' };
  }
  const radius = round2(
    clamp(
      raw.radius === undefined ? SPACE_HAZARD_LIMITS.defaultRadius : raw.radius,
      SPACE_HAZARD_LIMITS.minRadius,
      SPACE_HAZARD_LIMITS.maxRadius,
    ),
  );
  const profile = SPACE_HAZARD_TYPE_CATALOG[type];
  const label = cleanText(raw.label, SPACE_HAZARD_LIMITS.maxLabelLength, profile.label);
  const sector = cleanText(raw.sector, SPACE_HAZARD_LIMITS.maxSectorLength, 'space_tatooine');
  return {
    ok: true,
    zone: {
      id,
      label,
      sector,
      type,
      severity,
      radius,
      origin: normalizeOrigin(raw.origin),
    },
  };
}

function readFiniteField(map, key) {
  if (!map || !Object.hasOwn(map, key)) return undefined;
  const val = map[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

/**
 * Decodes a SWG SHIP ('PIHS') baseline or delta packet via lib/parity/index.js
 * and object-baselines-ship.js into normalized hazard-relevant ship vitals.
 * Returns null if the packet is missing, malformed, or not a SHIP ('PIHS') message.
 */
export function decodeShipHazardContext(packet) {
  if (!(packet instanceof Uint8Array) || packet.byteLength < 18) return null;
  let parsed = null;
  try {
    parsed = parseParityObjectMessage(packet);
  } catch {
    return null;
  }
  if (!parsed || parsed.wireTag !== SHIP_OBJECT_TAGS.SHIP || !parsed.decoded) {
    try {
      const direct = parseShipObjectMessage(packet);
      if (!direct || direct.wireTag !== SHIP_OBJECT_TAGS.SHIP || !direct.decoded) return null;
      parsed = direct;
    } catch {
      return null;
    }
  }

  const values = Object.create(null);
  if (parsed.type === 'BaselinesMessage' && parsed.fields) {
    for (const [key, val] of Object.entries(parsed.fields)) {
      if (typeof val === 'number' && Number.isFinite(val)) values[key] = val;
    }
  } else if (parsed.type === 'DeltasMessage' && Array.isArray(parsed.updates)) {
    for (const upd of parsed.updates) {
      if (upd && typeof upd.name === 'string' && typeof upd.value === 'number' && Number.isFinite(upd.value)) {
        values[upd.name] = upd.value;
      }
    }
  } else {
    return null;
  }

  const context = {
    wireTag: parsed.wireTag,
    objectType: WIRE_TAG_TO_SHIP_OBJECT[parsed.wireTag] ?? 'SHIP',
    packageId: parsed.packageId,
    messageType: parsed.type,
    shieldRechargeRate: readFiniteField(values, 'shieldRechargeRate'),
    capacitorEnergyMaximum: readFiniteField(values, 'capacitorEnergyMaximum'),
    capacitorEnergyRechargeRate: readFiniteField(values, 'capacitorEnergyRechargeRate'),
    capacitorEnergyCurrent: readFiniteField(values, 'capacitorEnergyCurrent'),
    engineSpeedMaximum: readFiniteField(values, 'engineSpeedMaximum'),
    shipActualSpeedMaximum: readFiniteField(values, 'shipActualSpeedMaximum'),
    currentChassisHitPoints: readFiniteField(values, 'currentChassisHitPoints'),
    maximumChassisHitPoints: readFiniteField(values, 'maximumChassisHitPoints'),
    shieldHitpointsFrontMaximum: readFiniteField(values, 'shieldHitpointsFrontMaximum'),
    shieldHitpointsBackMaximum: readFiniteField(values, 'shieldHitpointsBackMaximum'),
    shieldHitpointsFrontCurrent: readFiniteField(values, 'shieldHitpointsFrontCurrent'),
    shieldHitpointsBackCurrent: readFiniteField(values, 'shieldHitpointsBackCurrent'),
  };
  return Object.freeze(context);
}

/**
 * Pure deterministic calculation of per-second hazard exposure rates and
 * effective ship exit speed for a given zone and ship state.
 */
export function computeHazardTickRates(zone, shipState = {}) {
  const profile = zone && Object.hasOwn(SPACE_HAZARD_TYPE_CATALOG, zone.type)
    ? SPACE_HAZARD_TYPE_CATALOG[zone.type]
    : null;
  const severity = zone ? SEVERITY_BY_KEY.get(zone.severity) : null;
  if (!profile || !severity) {
    const baseSpeed = clamp(shipState.speed ?? 0, 0, SPACE_HAZARD_LIMITS.maxShipSpeed);
    return Object.freeze({
      shieldDmgPerSec: 0,
      capacitorDmgPerSec: 0,
      hullDmgPerSec: 0,
      sensorDrainPerSec: 0,
      upkeepCapPerSec: 0,
      effectiveSpeed: round2(baseSpeed),
      speedFactor: 1,
      severityMultiplier: 0,
      warningBase: 0,
    });
  }

  const cm = shipState.countermeasures && typeof shipState.countermeasures === 'object'
    ? shipState.countermeasures
    : {};
  const shieldPolarity = Boolean(cm.shield_polarity);
  const boosterDiversion = Boolean(cm.booster_diversion);
  const hullPlating = Boolean(cm.hull_plating);
  const ecmFilter = Boolean(cm.ecm_filter);

  const speed = clamp(shipState.speed ?? 0, 0, SPACE_HAZARD_LIMITS.maxShipSpeed);
  const maxSpeed = clamp(
    shipState.maxSpeed ?? SPACE_HAZARD_LIMITS.defaultMaxSpeed,
    1,
    SPACE_HAZARD_LIMITS.maxShipSpeed,
  );
  const speedRatio = clamp(speed / maxSpeed, 0, 1);

  const sevMult = severity.damageMultiplier;
  const speedMult = zone.type === 'micro_asteroid_belt'
    ? 1 + speedRatio * profile.speedDmgScale
    : zone.type === 'gravity_well'
      ? 0.85 + speedRatio * profile.speedDmgScale
      : 0.9 + speedRatio * profile.speedDmgScale;

  let shieldDmg = profile.shieldDmgPerSec * sevMult * speedMult;
  let capDmg = profile.capacitorDmgPerSec * sevMult;
  let hullDmg = profile.hullDmgPerSec * sevMult * speedMult;
  let sensorDrain = profile.sensorDrainPerSec * sevMult;

  if (shieldPolarity) {
    const factor = zone.type === 'ion_nebula' || zone.type === 'emp_squall' ? 0.55 : 0.8;
    shieldDmg *= factor;
  }
  if (hullPlating) {
    const factor = zone.type === 'corrosive_gas' || zone.type === 'micro_asteroid_belt'
      ? 0.5
      : zone.type === 'radiation_cloud'
        ? 0.7
        : 0.8;
    hullDmg *= factor;
  }
  if (ecmFilter) {
    sensorDrain *= 0.45;
    if (zone.type === 'emp_squall' || zone.type === 'radiation_cloud') {
      capDmg *= 0.65;
      hullDmg *= 0.75;
    }
  }

  let upkeepCap = 0;
  for (const def of SPACE_HAZARD_COUNTERMEASURE_CATALOG) {
    if (cm[def.key]) upkeepCap += def.capacitorUpkeepPerSec;
  }

  let speedFactor = profile.speedDragFactor;
  if (boosterDiversion) {
    speedFactor = zone.type === 'gravity_well'
      ? Math.max(speedFactor, 0.88)
      : Math.min(1.45, speedFactor * 1.25);
  }
  const effectiveSpeed = clamp(speed * speedFactor, 0, SPACE_HAZARD_LIMITS.maxShipSpeed);

  return Object.freeze({
    shieldDmgPerSec: round2(shieldDmg),
    capacitorDmgPerSec: round2(capDmg),
    hullDmgPerSec: round2(hullDmg),
    sensorDrainPerSec: round2(sensorDrain),
    upkeepCapPerSec: round2(upkeepCap),
    effectiveSpeed: round2(effectiveSpeed),
    speedFactor: round2(speedFactor),
    severityMultiplier: sevMult,
    warningBase: severity.warningBase,
  });
}

function classifyWarningLevel(warningActive, warningScore) {
  if (!warningActive) return 'clear';
  if (warningScore >= 0.8) return 'critical';
  if (warningScore >= 0.55) return 'caution';
  return 'advisory';
}

function makeInitialShipState(shipContext) {
  const shieldFrontMax = clamp(
    shipContext?.shieldHitpointsFrontMaximum ?? SPACE_HAZARD_LIMITS.defaultShieldFrontMax,
    1,
    SPACE_HAZARD_LIMITS.maxMetricValue,
  );
  const shieldBackMax = clamp(
    shipContext?.shieldHitpointsBackMaximum ?? SPACE_HAZARD_LIMITS.defaultShieldBackMax,
    1,
    SPACE_HAZARD_LIMITS.maxMetricValue,
  );
  const shieldFront = clamp(
    shipContext?.shieldHitpointsFrontCurrent ?? shieldFrontMax,
    0,
    shieldFrontMax,
  );
  const shieldBack = clamp(
    shipContext?.shieldHitpointsBackCurrent ?? shieldBackMax,
    0,
    shieldBackMax,
  );
  const capacitorMax = clamp(
    shipContext?.capacitorEnergyMaximum ?? SPACE_HAZARD_LIMITS.defaultCapacitorMax,
    1,
    SPACE_HAZARD_LIMITS.maxMetricValue,
  );
  const capacitor = clamp(
    shipContext?.capacitorEnergyCurrent ?? capacitorMax,
    0,
    capacitorMax,
  );
  const hullMax = clamp(
    shipContext?.maximumChassisHitPoints ?? SPACE_HAZARD_LIMITS.defaultHullMax,
    1,
    SPACE_HAZARD_LIMITS.maxMetricValue,
  );
  const hull = clamp(
    shipContext?.currentChassisHitPoints ?? hullMax,
    0,
    hullMax,
  );
  const maxSpeed = clamp(
    shipContext?.shipActualSpeedMaximum ?? shipContext?.engineSpeedMaximum ?? SPACE_HAZARD_LIMITS.defaultMaxSpeed,
    1,
    SPACE_HAZARD_LIMITS.maxShipSpeed,
  );
  const speed = clamp(SPACE_HAZARD_LIMITS.defaultShipSpeed, 0, maxSpeed);

  return {
    shieldFront: round2(shieldFront),
    shieldBack: round2(shieldBack),
    shieldFrontMax: round2(shieldFrontMax),
    shieldBackMax: round2(shieldBackMax),
    allocationFrontPct: 50,
    capacitor: round2(capacitor),
    capacitorMax: round2(capacitorMax),
    hull: round2(hull),
    hullMax: round2(hullMax),
    sensors: SPACE_HAZARD_LIMITS.defaultSensorsMax,
    sensorsMax: SPACE_HAZARD_LIMITS.defaultSensorsMax,
    speed: round2(speed),
    maxSpeed: round2(maxSpeed),
    shieldRechargePerSec: round2(
      clamp(
        shipContext?.shieldRechargeRate ?? SPACE_HAZARD_LIMITS.defaultShieldRechargePerSec,
        0,
        SPACE_HAZARD_LIMITS.maxMetricValue,
      ),
    ),
    capacitorRechargePerSec: round2(
      clamp(
        shipContext?.capacitorEnergyRechargeRate ?? SPACE_HAZARD_LIMITS.defaultCapacitorRechargePerSec,
        0,
        SPACE_HAZARD_LIMITS.maxMetricValue,
      ),
    ),
    sensorRecoveryPerSec: SPACE_HAZARD_LIMITS.defaultSensorRecoveryPerSec,
    countermeasures: {
      shield_polarity: false,
      booster_diversion: false,
      hull_plating: false,
      ecm_filter: false,
    },
  };
}

export function createSpaceNebulaHazardsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxZones = clampInt(
    options.maxZones,
    SPACE_HAZARD_LIMITS.defaultMaxZones,
    1,
    SPACE_HAZARD_LIMITS.maxAllowedZones,
  );
  const maxLogEntries = clampInt(
    options.maxLogEntries,
    SPACE_HAZARD_LIMITS.defaultMaxLogEntries,
    1,
    SPACE_HAZARD_LIMITS.maxAllowedLogEntries,
  );
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
    ? Math.max(0, options.initialNowMs)
    : 0;
  const warnEnterThreshold = clamp(
    options.warnEnterThreshold ?? SPACE_HAZARD_LIMITS.warnEnterThreshold,
    0.1,
    0.95,
  );
  const warnExitThreshold = clamp(
    options.warnExitThreshold ?? SPACE_HAZARD_LIMITS.warnExitThreshold,
    0,
    Math.max(0, warnEnterThreshold - 0.05),
  );
  const paritySummary = getParityCoverageSummary();
  const initialShipContext = options.initialShipPacket
    ? decodeShipHazardContext(options.initialShipPacket)
    : null;

  let nowMs = initialNowMs;
  let totalElapsedMs = 0;
  let tickCount = 0;
  let pulseCount = 0;
  let logSeq = 0;
  let activeZoneId = null;
  let distanceToExit = 0;
  let warningActive = false;
  let warningScore = 0;
  let pulseWarningBoost = 0;
  let ship = makeInitialShipState(initialShipContext);
  let lastTickRates = computeHazardTickRates(null, ship);
  let totals = {
    shieldDamage: 0,
    capacitorDrain: 0,
    hullDamage: 0,
    sensorDrain: 0,
  };

  const zones = new Map();
  const log = [];
  const subscribers = new Set();

  function seedZones() {
    zones.clear();
    const seedList = Array.isArray(options.zones) && options.zones.length > 0
      ? options.zones
      : DEFAULT_SPACE_HAZARD_ZONES;
    for (let i = 0; i < seedList.length && zones.size < maxZones; i += 1) {
      const checked = validateZoneSpec(seedList[i]);
      if (checked.ok && !zones.has(checked.zone.id)) {
        zones.set(checked.zone.id, checked.zone);
      }
    }
  }

  seedZones();

  function readClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs)) {
        return nowMs;
      }
      if (explicitNowMs < nowMs) return nowMs;
      return explicitNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (typeof sampled === 'number' && Number.isFinite(sampled) && sampled >= nowMs) {
        return sampled;
      }
    }
    return nowMs;
  }

  function appendLog(kind, zoneId, message, meta = null) {
    logSeq += 1;
    const entry = {
      seq: logSeq,
      atMs: round2(nowMs),
      kind: cleanText(kind, 24, 'info'),
      zoneId: zoneId && isSafeKey(zoneId) ? zoneId : null,
      message: cleanText(message, SPACE_HAZARD_LIMITS.maxMessageLength, ''),
      meta: meta && typeof meta === 'object' ? { ...meta } : null,
    };
    log.push(entry);
    while (log.length > maxLogEntries) {
      log.shift();
    }
    return entry;
  }

  function updateWarningHysteresis() {
    const activeZone = activeZoneId ? zones.get(activeZoneId) ?? null : null;
    const rates = computeHazardTickRates(activeZone, ship);
    lastTickRates = rates;

    let rawScore = pulseWarningBoost;
    if (activeZone) {
      const shieldPct = (ship.shieldFront + ship.shieldBack) / Math.max(1, ship.shieldFrontMax + ship.shieldBackMax);
      const hullPct = ship.hull / Math.max(1, ship.hullMax);
      const sensorPct = ship.sensors / Math.max(1, ship.sensorsMax);
      const damageStress = (1 - shieldPct) * 0.25 + (1 - hullPct) * 0.35 + (1 - sensorPct) * 0.15;
      const cmKeys = SPACE_HAZARD_COUNTERMEASURES.filter((k) => ship.countermeasures[k]).length;
      const mitigationRelief = cmKeys * 0.04;
      rawScore += Math.max(0.05, rates.warningBase + damageStress - mitigationRelief);
    } else {
      const hullPct = ship.hull / Math.max(1, ship.hullMax);
      if (hullPct < 0.35) {
        rawScore += (0.35 - hullPct) * 0.8;
      }
    }

    warningScore = round2(clamp(rawScore, 0, 1));
    const prevWarning = warningActive;
    if (!warningActive && warningScore >= warnEnterThreshold) {
      warningActive = true;
    } else if (warningActive && warningScore <= warnExitThreshold) {
      warningActive = false;
    }
    if (warningActive !== prevWarning) {
      appendLog(
        warningActive ? 'warning_on' : 'warning_off',
        activeZoneId,
        warningActive
          ? `Hazard warning engaged (score ${warningScore.toFixed(2)}).`
          : `Hazard warning cleared (score ${warningScore.toFixed(2)}).`,
        { warningScore, warningLevel: classifyWarningLevel(warningActive, warningScore) },
      );
    }
  }

  function applyShieldDamage(amount) {
    if (amount <= 0) return { absorbed: 0, overflow: 0 };
    const frontWeight = clamp(ship.allocationFrontPct / 100, 0, 1);
    const backWeight = 1 - frontWeight;
    const frontDmg = amount * frontWeight;
    const backDmg = amount * backWeight;

    const frontBefore = ship.shieldFront;
    const backBefore = ship.shieldBack;

    ship.shieldFront = round2(Math.max(0, ship.shieldFront - frontDmg));
    ship.shieldBack = round2(Math.max(0, ship.shieldBack - backDmg));

    const absorbedFront = frontBefore - ship.shieldFront;
    const absorbedBack = backBefore - ship.shieldBack;
    const absorbed = round2(absorbedFront + absorbedBack);
    const overflow = round2(Math.max(0, amount - absorbed));
    return { absorbed, overflow };
  }

  function computeSafeExitEtaSec() {
    if (!activeZoneId) return 0;
    if (distanceToExit <= 0) return 0;
    if (lastTickRates.effectiveSpeed <= 0) return null;
    return round2(distanceToExit / lastTickRates.effectiveSpeed);
  }

  function buildSnapshot() {
    const activeZone = activeZoneId ? zones.get(activeZoneId) ?? null : null;
    const zoneList = Array.from(zones.values()).map((z) => ({
      id: z.id,
      label: z.label,
      sector: z.sector,
      type: z.type,
      severity: z.severity,
      radius: z.radius,
      origin: { ...z.origin },
      active: z.id === activeZoneId,
      profile: { ...SPACE_HAZARD_TYPE_CATALOG[z.type] },
    }));
    const snap = {
      nowMs: round2(nowMs),
      totalElapsedMs: round2(totalElapsedMs),
      tickCount,
      pulseCount,
      activeZoneId,
      activeZone: activeZone
        ? {
            id: activeZone.id,
            label: activeZone.label,
            sector: activeZone.sector,
            type: activeZone.type,
            severity: activeZone.severity,
            radius: activeZone.radius,
            origin: { ...activeZone.origin },
            distanceToExit: round2(distanceToExit),
            safeExitEtaSec: computeSafeExitEtaSec(),
            rates: { ...lastTickRates },
          }
        : null,
      warning: {
        active: warningActive,
        level: classifyWarningLevel(warningActive, warningScore),
        score: warningScore,
        enterThreshold: warnEnterThreshold,
        exitThreshold: warnExitThreshold,
        pulseBoost: round2(pulseWarningBoost),
      },
      ship: {
        shieldFront: ship.shieldFront,
        shieldBack: ship.shieldBack,
        shieldFrontMax: ship.shieldFrontMax,
        shieldBackMax: ship.shieldBackMax,
        shieldTotal: round2(ship.shieldFront + ship.shieldBack),
        shieldTotalMax: round2(ship.shieldFrontMax + ship.shieldBackMax),
        allocationFrontPct: ship.allocationFrontPct,
        capacitor: ship.capacitor,
        capacitorMax: ship.capacitorMax,
        hull: ship.hull,
        hullMax: ship.hullMax,
        sensors: ship.sensors,
        sensorsMax: ship.sensorsMax,
        speed: ship.speed,
        maxSpeed: ship.maxSpeed,
        effectiveSpeed: lastTickRates.effectiveSpeed,
        shieldRechargePerSec: ship.shieldRechargePerSec,
        capacitorRechargePerSec: ship.capacitorRechargePerSec,
        sensorRecoveryPerSec: ship.sensorRecoveryPerSec,
        countermeasures: { ...ship.countermeasures },
      },
      totals: {
        shieldDamage: round2(totals.shieldDamage),
        capacitorDrain: round2(totals.capacitorDrain),
        hullDamage: round2(totals.hullDamage),
        sensorDrain: round2(totals.sensorDrain),
      },
      zones: zoneList,
      zoneCount: zoneList.length,
      maxZones,
      log: log.map((entry) => ({
        ...entry,
        meta: entry.meta ? { ...entry.meta } : null,
      })),
      maxLogEntries,
      parity: {
        shipObjectTag: SPACE_HAZARD_WIRE_TAGS.shipObjectTag,
        shipWireTag: SPACE_HAZARD_WIRE_TAGS.shipWireTag,
        paritySupportsShipTag: SPACE_HAZARD_WIRE_TAGS.paritySupportsShipTag,
        objectTagCount: paritySummary.objectTags,
        wireMessageCount: paritySummary.wireMessages,
        shipContextLoaded: Boolean(initialShipContext),
      },
    };
    return deepFreeze(snap);
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function registerZone(spec) {
    const checked = validateZoneSpec(spec);
    if (!checked.ok) {
      return Object.freeze({ ok: false, reason: checked.reason, snapshot: buildSnapshot() });
    }
    const { zone } = checked;
    const isUpdate = zones.has(zone.id);
    if (!isUpdate && zones.size >= maxZones) {
      return Object.freeze({ ok: false, reason: 'max_zones_reached', snapshot: buildSnapshot() });
    }
    zones.set(zone.id, zone);
    if (activeZoneId === zone.id) {
      distanceToExit = Math.min(distanceToExit, zone.radius);
      updateWarningHysteresis();
    }
    appendLog(
      isUpdate ? 'zone_updated' : 'zone_registered',
      zone.id,
      `${isUpdate ? 'Updated' : 'Registered'} ${zone.label} (${zone.type}, ${zone.severity}).`,
    );
    notify();
    return Object.freeze({ ok: true, zone: deepFreeze({ ...zone, origin: { ...zone.origin } }), snapshot: buildSnapshot() });
  }

  function enterZone(zoneId) {
    if (!isSafeKey(zoneId)) {
      return Object.freeze({ ok: false, reason: 'invalid_zone_id', snapshot: buildSnapshot() });
    }
    const zone = zones.get(zoneId);
    if (!zone) {
      return Object.freeze({ ok: false, reason: 'unknown_zone', snapshot: buildSnapshot() });
    }
    activeZoneId = zone.id;
    distanceToExit = zone.radius;
    updateWarningHysteresis();
    appendLog('enter', zone.id, `Entered ${zone.label} (${zone.sector}, ${zone.severity}).`, {
      type: zone.type,
      severity: zone.severity,
      radius: zone.radius,
    });
    notify();
    return Object.freeze({ ok: true, zoneId: zone.id, snapshot: buildSnapshot() });
  }

  function leaveZone() {
    if (!activeZoneId) {
      return Object.freeze({ ok: false, reason: 'not_in_zone', snapshot: buildSnapshot() });
    }
    const previousId = activeZoneId;
    const previous = zones.get(previousId);
    activeZoneId = null;
    distanceToExit = 0;
    updateWarningHysteresis();
    appendLog('leave', previousId, `Exited ${previous ? previous.label : previousId}.`);
    notify();
    return Object.freeze({ ok: true, previousZoneId: previousId, snapshot: buildSnapshot() });
  }

  function setShields(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) {
        return Object.freeze({ ok: false, reason: 'non_finite_value', snapshot: buildSnapshot() });
      }
      ship.allocationFrontPct = round2(clamp(input, 0, 100));
      updateWarningHysteresis();
      notify();
      return Object.freeze({ ok: true, snapshot: buildSnapshot() });
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return Object.freeze({ ok: false, reason: 'invalid_shields_input', snapshot: buildSnapshot() });
    }
    const numericFields = [
      'front',
      'back',
      'shieldFront',
      'shieldBack',
      'frontMax',
      'backMax',
      'allocationFrontPct',
    ];
    for (const key of numericFields) {
      if (Object.hasOwn(input, key) && input[key] !== undefined) {
        if (typeof input[key] !== 'number' || !Number.isFinite(input[key])) {
          return Object.freeze({ ok: false, reason: 'non_finite_value', snapshot: buildSnapshot() });
        }
      }
    }
    if (Object.hasOwn(input, 'frontMax') && input.frontMax !== undefined) {
      ship.shieldFrontMax = round2(clamp(input.frontMax, 1, SPACE_HAZARD_LIMITS.maxMetricValue));
    }
    if (Object.hasOwn(input, 'backMax') && input.backMax !== undefined) {
      ship.shieldBackMax = round2(clamp(input.backMax, 1, SPACE_HAZARD_LIMITS.maxMetricValue));
    }
    if (Object.hasOwn(input, 'front') && input.front !== undefined) {
      ship.shieldFront = round2(clamp(input.front, 0, ship.shieldFrontMax));
    }
    if (Object.hasOwn(input, 'shieldFront') && input.shieldFront !== undefined) {
      ship.shieldFront = round2(clamp(input.shieldFront, 0, ship.shieldFrontMax));
    }
    if (Object.hasOwn(input, 'back') && input.back !== undefined) {
      ship.shieldBack = round2(clamp(input.back, 0, ship.shieldBackMax));
    }
    if (Object.hasOwn(input, 'shieldBack') && input.shieldBack !== undefined) {
      ship.shieldBack = round2(clamp(input.shieldBack, 0, ship.shieldBackMax));
    }
    if (Object.hasOwn(input, 'allocationFrontPct') && input.allocationFrontPct !== undefined) {
      ship.allocationFrontPct = round2(clamp(input.allocationFrontPct, 0, 100));
    }
    ship.shieldFront = round2(clamp(ship.shieldFront, 0, ship.shieldFrontMax));
    ship.shieldBack = round2(clamp(ship.shieldBack, 0, ship.shieldBackMax));
    updateWarningHysteresis();
    notify();
    return Object.freeze({ ok: true, snapshot: buildSnapshot() });
  }

  function setCountermeasure(name, enabled) {
    if (typeof name !== 'string' || FORBIDDEN_KEYS.has(name) || !COUNTERMEASURE_SET.has(name)) {
      return Object.freeze({ ok: false, reason: 'invalid_countermeasure', snapshot: buildSnapshot() });
    }
    if (typeof enabled !== 'boolean') {
      return Object.freeze({ ok: false, reason: 'invalid_countermeasure_state', snapshot: buildSnapshot() });
    }
    ship.countermeasures[name] = enabled;
    updateWarningHysteresis();
    appendLog(
      'countermeasure',
      activeZoneId,
      `${name} set to ${enabled ? 'ON' : 'OFF'}.`,
      { countermeasure: name, enabled },
    );
    notify();
    return Object.freeze({ ok: true, name, enabled, snapshot: buildSnapshot() });
  }

  function setShipSpeed(speed) {
    if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0) {
      return Object.freeze({ ok: false, reason: 'invalid_speed', snapshot: buildSnapshot() });
    }
    ship.speed = round2(clamp(speed, 0, ship.maxSpeed));
    updateWarningHysteresis();
    notify();
    return Object.freeze({ ok: true, speed: ship.speed, snapshot: buildSnapshot() });
  }

  function triggerHazardPulse(intensity = 1) {
    if (!activeZoneId) {
      return Object.freeze({ ok: false, reason: 'no_active_zone', snapshot: buildSnapshot() });
    }
    if (typeof intensity !== 'number' || !Number.isFinite(intensity) || intensity <= 0) {
      return Object.freeze({ ok: false, reason: 'invalid_intensity', snapshot: buildSnapshot() });
    }
    const zone = zones.get(activeZoneId);
    const clampedIntensity = round2(
      clamp(intensity, SPACE_HAZARD_LIMITS.minPulseIntensity, SPACE_HAZARD_LIMITS.maxPulseIntensity),
    );
    const rates = computeHazardTickRates(zone, ship);
    const shieldRes = applyShieldDamage(rates.shieldDmgPerSec * clampedIntensity);
    const directHull = rates.hullDmgPerSec * clampedIntensity;
    const bleedHull = shieldRes.overflow * SPACE_HAZARD_LIMITS.shieldBleedRatio;
    const totalHull = round2(directHull + bleedHull);
    const capLoss = round2(rates.capacitorDmgPerSec * clampedIntensity);
    const sensorLoss = round2(rates.sensorDrainPerSec * clampedIntensity);

    ship.hull = round2(Math.max(0, ship.hull - totalHull));
    ship.capacitor = round2(Math.max(0, ship.capacitor - capLoss));
    ship.sensors = round2(Math.max(0, ship.sensors - sensorLoss));

    totals.shieldDamage = round2(totals.shieldDamage + shieldRes.absorbed);
    totals.hullDamage = round2(totals.hullDamage + totalHull);
    totals.capacitorDrain = round2(totals.capacitorDrain + capLoss);
    totals.sensorDrain = round2(totals.sensorDrain + sensorLoss);

    pulseCount += 1;
    pulseWarningBoost = round2(clamp(pulseWarningBoost + 0.2 * clampedIntensity, 0, 0.75));
    updateWarningHysteresis();

    appendLog(
      'pulse',
      zone.id,
      `Hazard pulse (x${clampedIntensity.toFixed(2)}) in ${zone.label}: SHD -${shieldRes.absorbed}, HULL -${totalHull}, CAP -${capLoss}, SNS -${sensorLoss}.`,
      { intensity: clampedIntensity, shieldLoss: shieldRes.absorbed, hullLoss: totalHull, capLoss, sensorLoss },
    );
    notify();
    return Object.freeze({
      ok: true,
      intensity: clampedIntensity,
      shieldLoss: shieldRes.absorbed,
      hullLoss: totalHull,
      capLoss,
      sensorLoss,
      snapshot: buildSnapshot(),
    });
  }

  function tick(explicitNowMs) {
    const nextMs = readClock(explicitNowMs);
    const rawDtMs = nextMs - nowMs;
    if (rawDtMs <= 0) {
      return buildSnapshot();
    }
    const dtMs = Math.min(rawDtMs, SPACE_HAZARD_LIMITS.maxDtMs);
    const dtSec = dtMs / 1000;
    nowMs = nextMs;
    totalElapsedMs = Math.min(SPACE_HAZARD_LIMITS.maxElapsedMs, totalElapsedMs + dtMs);
    tickCount += 1;

    if (pulseWarningBoost > 0) {
      pulseWarningBoost = round2(
        Math.max(0, pulseWarningBoost - SPACE_HAZARD_LIMITS.pulseWarningDecayPerSec * dtSec),
      );
    }

    const activeZone = activeZoneId ? zones.get(activeZoneId) ?? null : null;
    if (activeZone) {
      const rates = computeHazardTickRates(activeZone, ship);
      const shieldRes = applyShieldDamage(rates.shieldDmgPerSec * dtSec);
      const directHull = rates.hullDmgPerSec * dtSec;
      const bleedHull = shieldRes.overflow * SPACE_HAZARD_LIMITS.shieldBleedRatio;
      const totalHull = round2(directHull + bleedHull);
      const capLoss = round2((rates.capacitorDmgPerSec + rates.upkeepCapPerSec) * dtSec);
      const sensorLoss = round2(rates.sensorDrainPerSec * dtSec);

      ship.hull = round2(Math.max(0, ship.hull - totalHull));
      ship.capacitor = round2(Math.max(0, ship.capacitor - capLoss));
      ship.sensors = round2(Math.max(0, ship.sensors - sensorLoss));

      totals.shieldDamage = round2(totals.shieldDamage + shieldRes.absorbed);
      totals.hullDamage = round2(totals.hullDamage + totalHull);
      totals.capacitorDrain = round2(totals.capacitorDrain + capLoss);
      totals.sensorDrain = round2(totals.sensorDrain + sensorLoss);

      if (distanceToExit > 0 && rates.effectiveSpeed > 0) {
        distanceToExit = round2(Math.max(0, distanceToExit - rates.effectiveSpeed * dtSec));
      }
    } else {
      const frontWeight = clamp(ship.allocationFrontPct / 100, 0, 1);
      const backWeight = 1 - frontWeight;
      const shieldGain = ship.shieldRechargePerSec * dtSec;
      ship.shieldFront = round2(Math.min(ship.shieldFrontMax, ship.shieldFront + shieldGain * frontWeight));
      ship.shieldBack = round2(Math.min(ship.shieldBackMax, ship.shieldBack + shieldGain * backWeight));
      ship.capacitor = round2(Math.min(ship.capacitorMax, ship.capacitor + ship.capacitorRechargePerSec * dtSec));
      ship.sensors = round2(Math.min(ship.sensorsMax, ship.sensors + ship.sensorRecoveryPerSec * dtSec));
    }

    updateWarningHysteresis();
    const snap = buildSnapshot();
    notify();
    return snap;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (subscribers.size >= SPACE_HAZARD_LIMITS.maxSubscribers) {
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

  function reset() {
    nowMs = initialNowMs;
    totalElapsedMs = 0;
    tickCount = 0;
    pulseCount = 0;
    logSeq = 0;
    activeZoneId = null;
    distanceToExit = 0;
    warningActive = false;
    warningScore = 0;
    pulseWarningBoost = 0;
    ship = makeInitialShipState(initialShipContext);
    totals = {
      shieldDamage: 0,
      capacitorDrain: 0,
      hullDamage: 0,
      sensorDrain: 0,
    };
    log.length = 0;
    seedZones();
    lastTickRates = computeHazardTickRates(null, ship);
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    enterZone,
    leaveZone,
    registerZone,
    setShields,
    setCountermeasure,
    setShipSpeed,
    triggerHazardPulse,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

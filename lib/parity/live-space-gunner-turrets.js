// Live Classic SWG Source JTL POB Multi-Crew Turret Stations, Firing Arcs & Reload Queue runtime.
// Wires directly to existing SWG parity modules:
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS, WIRE_TAG_TO_SHIP_OBJECT, SHIP_OBJECT_SCHEMAS)
//   - lib/parity/ui-mediators.js          (SAFE_KEY_RE)
//   - lib/parity/index.js                 (PARITY_OBJECT_TAGS)
//
// Pure browser-safe ES module: zero Node imports, zero global binary helpers,
// zero randomness, zero wall-clock fallback.

import {
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
} from './object-baselines-ship.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const SHIP_WIRE_TAG = SHIP_OBJECT_TAGS.SHIP;
const SHIP_OBJECT_TYPE = WIRE_TAG_TO_SHIP_OBJECT[SHIP_WIRE_TAG] ?? 'SHIP';
const SHIP_TAG_REGISTERED = PARITY_OBJECT_TAGS.includes(SHIP_WIRE_TAG);

const SHIP_PKG_1_FIELDS = new Set(
  (SHIP_OBJECT_SCHEMAS.SHIP?.[1] ?? []).map((f) => f.name),
);
const SHIP_PKG_4_FIELDS = new Set(
  (SHIP_OBJECT_SCHEMAS.SHIP?.[4] ?? []).map((f) => f.name),
);
const SHIP_AMMO_FIELDS_VERIFIED = (
  SHIP_PKG_1_FIELDS.has('weaponAmmoCurrent') &&
  SHIP_PKG_1_FIELDS.has('weaponAmmoMaximum') &&
  SHIP_PKG_1_FIELDS.has('weaponEnergyPerShot') &&
  SHIP_PKG_1_FIELDS.has('weaponRefireRate') &&
  SHIP_PKG_1_FIELDS.has('capacitorEnergyMaximum') &&
  SHIP_PKG_1_FIELDS.has('capacitorEnergyRechargeRate') &&
  SHIP_PKG_4_FIELDS.has('capacitorEnergyCurrent')
);

export const TURRET_PARITY_META = Object.freeze({
  shipWireTag: SHIP_WIRE_TAG,
  shipObjectType: SHIP_OBJECT_TYPE,
  shipTagRegistered: SHIP_TAG_REGISTERED,
  shipPackageIds: Object.freeze(Object.keys(SHIP_OBJECT_SCHEMAS.SHIP ?? {}).map(Number)),
  shipAmmoFieldsVerified: SHIP_AMMO_FIELDS_VERIFIED,
  safeKeySource: 'ui-mediators',
});

export const TURRET_POSITIONS = Object.freeze([
  'upper',
  'lower',
  'port',
  'starboard',
  'aft',
]);

export const TURRET_TABS = Object.freeze([
  'stations',
  'coverage',
  'log',
]);

export const TURRET_LIMITS = Object.freeze({
  maxFireLog: 64,
  maxFireLogCap: 256,
  maxReloadQueue: 16,
  maxReloadQueueCap: 64,
  maxSubscribers: 64,
  maxSubscribersCap: 256,
  maxTextLength: 64,
  maxCapacitor: 100_000,
  maxAmmo: 10_000,
  maxDistanceM: 10_000,
  maxDurationMs: 3_600_000,
  defaultReloadConcurrency: 1,
  defaultOptimalRangeM: 450,
  defaultGunnerSkill: 0.75,
  defaultTargetAzimuthDeg: 0,
  defaultTargetElevationDeg: 10,
  defaultTargetDistanceM: 400,
  minHitRate: 0.05,
  maxHitRate: 0.99,
  shipWireTag: SHIP_WIRE_TAG,
  shipObjectType: SHIP_OBJECT_TYPE,
  shipTagRegistered: SHIP_TAG_REGISTERED,
});

function makeStationSpec({
  id,
  position,
  label,
  weaponName,
  arcCenterAzimuthDeg,
  halfAzimuthDeg,
  minElevationDeg,
  maxElevationDeg,
  energyPerShot,
  refireIntervalMs,
  ammoMax,
  reserveAmmo,
  reloadDurationMs,
  damagePerShot,
  optimalRangeM = TURRET_LIMITS.defaultOptimalRangeM,
}) {
  return Object.freeze({
    id,
    position,
    label,
    weaponName,
    arcCenterAzimuthDeg,
    halfAzimuthDeg,
    minElevationDeg,
    maxElevationDeg,
    energyPerShot,
    refireIntervalMs,
    ammoMax,
    reserveAmmo,
    reloadDurationMs,
    damagePerShot,
    optimalRangeM,
  });
}

// Classic SWG Source JTL multi-crew POB hulls covering upper, lower, port, starboard, and aft turrets.
export const POB_HULL_CATALOG = Object.freeze({
  yt1300: Object.freeze({
    id: 'yt1300',
    name: 'YT-1300',
    chassisLabel: 'YT-1300 Light Freighter',
    crewCap: 2,
    capacitorMax: 1200,
    capacitorRechargeRatePerSec: 85,
    stations: Object.freeze([
      makeStationSpec({
        id: 'upper',
        position: 'upper',
        label: 'Upper Dorsal Turret',
        weaponName: 'AG-2G Quad Laser Cannon',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 180,
        minElevationDeg: -5,
        maxElevationDeg: 90,
        energyPerShot: 55,
        refireIntervalMs: 450,
        ammoMax: 12,
        reserveAmmo: 48,
        reloadDurationMs: 2500,
        damagePerShot: 145,
        optimalRangeM: 450,
      }),
      makeStationSpec({
        id: 'lower',
        position: 'lower',
        label: 'Lower Ventral Turret',
        weaponName: 'AG-2G Quad Laser Cannon',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 180,
        minElevationDeg: -90,
        maxElevationDeg: 5,
        energyPerShot: 55,
        refireIntervalMs: 450,
        ammoMax: 12,
        reserveAmmo: 48,
        reloadDurationMs: 2500,
        damagePerShot: 145,
        optimalRangeM: 450,
      }),
    ]),
  }),
  vt49_decimator: Object.freeze({
    id: 'vt49_decimator',
    name: 'VT-49 Decimator',
    chassisLabel: 'VT-49 Decimator',
    crewCap: 2,
    capacitorMax: 1500,
    capacitorRechargeRatePerSec: 110,
    stations: Object.freeze([
      makeStationSpec({
        id: 'upper',
        position: 'upper',
        label: 'Upper Heavy Turret',
        weaponName: 'Twin Heavy Laser Turret',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 150,
        minElevationDeg: -10,
        maxElevationDeg: 85,
        energyPerShot: 75,
        refireIntervalMs: 550,
        ammoMax: 10,
        reserveAmmo: 40,
        reloadDurationMs: 3000,
        damagePerShot: 210,
        optimalRangeM: 500,
      }),
      makeStationSpec({
        id: 'lower',
        position: 'lower',
        label: 'Lower Heavy Turret',
        weaponName: 'Twin Heavy Laser Turret',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 150,
        minElevationDeg: -85,
        maxElevationDeg: 10,
        energyPerShot: 75,
        refireIntervalMs: 550,
        ammoMax: 10,
        reserveAmmo: 40,
        reloadDurationMs: 3000,
        damagePerShot: 210,
        optimalRangeM: 500,
      }),
    ]),
  }),
  ykl37r: Object.freeze({
    id: 'ykl37r',
    name: 'YKL-37R',
    chassisLabel: 'YKL-37R Nova Courier',
    crewCap: 2,
    capacitorMax: 1100,
    capacitorRechargeRatePerSec: 80,
    stations: Object.freeze([
      makeStationSpec({
        id: 'upper',
        position: 'upper',
        label: 'Upper Dorsal Turret',
        weaponName: 'Medium Repeating Laser',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 135,
        minElevationDeg: 0,
        maxElevationDeg: 85,
        energyPerShot: 45,
        refireIntervalMs: 380,
        ammoMax: 15,
        reserveAmmo: 60,
        reloadDurationMs: 2200,
        damagePerShot: 120,
        optimalRangeM: 420,
      }),
      makeStationSpec({
        id: 'aft',
        position: 'aft',
        label: 'Aft Tail Turret',
        weaponName: 'Twin Rear Defense Cannon',
        arcCenterAzimuthDeg: 180,
        halfAzimuthDeg: 75,
        minElevationDeg: -45,
        maxElevationDeg: 45,
        energyPerShot: 50,
        refireIntervalMs: 420,
        ammoMax: 10,
        reserveAmmo: 40,
        reloadDurationMs: 2400,
        damagePerShot: 135,
        optimalRangeM: 400,
      }),
    ]),
  }),
  sorosuub_luxury_yacht: Object.freeze({
    id: 'sorosuub_luxury_yacht',
    name: 'Sorosuub Luxury Yacht',
    chassisLabel: 'Sorosuub Personal Luxury Yacht',
    crewCap: 2,
    capacitorMax: 1000,
    capacitorRechargeRatePerSec: 75,
    stations: Object.freeze([
      makeStationSpec({
        id: 'port',
        position: 'port',
        label: 'Port Defense Pod',
        weaponName: 'Light Sullustan Repeater',
        arcCenterAzimuthDeg: -90,
        halfAzimuthDeg: 85,
        minElevationDeg: -45,
        maxElevationDeg: 55,
        energyPerShot: 40,
        refireIntervalMs: 400,
        ammoMax: 10,
        reserveAmmo: 30,
        reloadDurationMs: 2000,
        damagePerShot: 110,
        optimalRangeM: 380,
      }),
      makeStationSpec({
        id: 'starboard',
        position: 'starboard',
        label: 'Starboard Defense Pod',
        weaponName: 'Light Sullustan Repeater',
        arcCenterAzimuthDeg: 90,
        halfAzimuthDeg: 85,
        minElevationDeg: -45,
        maxElevationDeg: 55,
        energyPerShot: 40,
        refireIntervalMs: 400,
        ammoMax: 10,
        reserveAmmo: 30,
        reloadDurationMs: 2000,
        damagePerShot: 110,
        optimalRangeM: 380,
      }),
    ]),
  }),
  gunship: Object.freeze({
    id: 'gunship',
    name: 'Gunship',
    chassisLabel: 'Multi-Crew Assault Gunship',
    crewCap: 5,
    capacitorMax: 2400,
    capacitorRechargeRatePerSec: 165,
    stations: Object.freeze([
      makeStationSpec({
        id: 'upper',
        position: 'upper',
        label: 'Upper Dorsal Turret',
        weaponName: 'Heavy Flak Battery',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 160,
        minElevationDeg: 0,
        maxElevationDeg: 90,
        energyPerShot: 80,
        refireIntervalMs: 500,
        ammoMax: 12,
        reserveAmmo: 48,
        reloadDurationMs: 2800,
        damagePerShot: 230,
        optimalRangeM: 520,
      }),
      makeStationSpec({
        id: 'lower',
        position: 'lower',
        label: 'Lower Ventral Turret',
        weaponName: 'Heavy Flak Battery',
        arcCenterAzimuthDeg: 0,
        halfAzimuthDeg: 160,
        minElevationDeg: -90,
        maxElevationDeg: 0,
        energyPerShot: 80,
        refireIntervalMs: 500,
        ammoMax: 12,
        reserveAmmo: 48,
        reloadDurationMs: 2800,
        damagePerShot: 230,
        optimalRangeM: 520,
      }),
      makeStationSpec({
        id: 'port',
        position: 'port',
        label: 'Port Broadside Turret',
        weaponName: 'Twin Broadside Laser',
        arcCenterAzimuthDeg: -90,
        halfAzimuthDeg: 70,
        minElevationDeg: -40,
        maxElevationDeg: 40,
        energyPerShot: 60,
        refireIntervalMs: 420,
        ammoMax: 10,
        reserveAmmo: 40,
        reloadDurationMs: 2400,
        damagePerShot: 175,
        optimalRangeM: 460,
      }),
      makeStationSpec({
        id: 'starboard',
        position: 'starboard',
        label: 'Starboard Broadside Turret',
        weaponName: 'Twin Broadside Laser',
        arcCenterAzimuthDeg: 90,
        halfAzimuthDeg: 70,
        minElevationDeg: -40,
        maxElevationDeg: 40,
        energyPerShot: 60,
        refireIntervalMs: 420,
        ammoMax: 10,
        reserveAmmo: 40,
        reloadDurationMs: 2400,
        damagePerShot: 175,
        optimalRangeM: 460,
      }),
      makeStationSpec({
        id: 'aft',
        position: 'aft',
        label: 'Aft Chase Turret',
        weaponName: 'Rear Interceptor Cannon',
        arcCenterAzimuthDeg: 180,
        halfAzimuthDeg: 65,
        minElevationDeg: -35,
        maxElevationDeg: 35,
        energyPerShot: 55,
        refireIntervalMs: 400,
        ammoMax: 8,
        reserveAmmo: 32,
        reloadDurationMs: 2200,
        damagePerShot: 165,
        optimalRangeM: 430,
      }),
    ]),
  }),
});

export const POB_HULL_IDS = Object.freeze(Object.keys(POB_HULL_CATALOG));

const COVERAGE_SECTORS = Object.freeze([
  Object.freeze({ id: 'fore_high', label: 'Fore High', azimuthDeg: 0, elevationDeg: 35 }),
  Object.freeze({ id: 'fore_low', label: 'Fore Low', azimuthDeg: 0, elevationDeg: -35 }),
  Object.freeze({ id: 'stbd_level', label: 'Starboard Level', azimuthDeg: 90, elevationDeg: 0 }),
  Object.freeze({ id: 'stbd_high', label: 'Starboard High', azimuthDeg: 90, elevationDeg: 35 }),
  Object.freeze({ id: 'port_level', label: 'Port Level', azimuthDeg: -90, elevationDeg: 0 }),
  Object.freeze({ id: 'port_high', label: 'Port High', azimuthDeg: -90, elevationDeg: 35 }),
  Object.freeze({ id: 'aft_level', label: 'Aft Level', azimuthDeg: 180, elevationDeg: 0 }),
  Object.freeze({ id: 'aft_low', label: 'Aft Low', azimuthDeg: 180, elevationDeg: -35 }),
  Object.freeze({ id: 'zenith', label: 'Zenith', azimuthDeg: 0, elevationDeg: 85 }),
  Object.freeze({ id: 'nadir', label: 'Nadir', azimuthDeg: 0, elevationDeg: -85 }),
]);

const SAMPLE_AZIMUTHS = Object.freeze([-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150]);
const SAMPLE_ELEVATIONS = Object.freeze([-75, -45, -15, 15, 45, 75]);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampIntCap(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function sanitizeText(raw, maxLen = TURRET_LIMITS.maxTextLength) {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/[\t\r\n]+/g, ' ');
  if (typeof text.toWellFormed === 'function') text = text.toWellFormed();
  text = text.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  if (text.length > maxLen) text = text.slice(0, maxLen);
  return text;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) deepFreeze(value[i], seen);
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) deepFreeze(value[keys[i]], seen);
  return Object.freeze(value);
}

function normalizeAzimuthDeg(deg) {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (Object.is(a, -0)) a = 0;
  // Keep +180 canonical when exactly opposite the bow.
  if (a === -180 && deg > 0) a = 180;
  return a;
}

function angularDiffDeg(a, b) {
  const diff = Math.abs(normalizeAzimuthDeg(a) - normalizeAzimuthDeg(b));
  return diff > 180 ? 360 - diff : diff;
}

function roundTo(value, decimals = 2) {
  if (!isFiniteNumber(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function evaluateStationArc(spec, azimuthDeg, elevationDeg) {
  const fullAzimuth = spec.halfAzimuthDeg >= 180;
  const azimuthDeltaDeg = angularDiffDeg(azimuthDeg, spec.arcCenterAzimuthDeg);
  const azimuthOk = fullAzimuth || azimuthDeltaDeg <= spec.halfAzimuthDeg + 1e-9;
  const elevationOk = elevationDeg >= spec.minElevationDeg - 1e-9 && elevationDeg <= spec.maxElevationDeg + 1e-9;
  const inArc = azimuthOk && elevationOk;
  const azimuthMarginDeg = fullAzimuth ? 180 : spec.halfAzimuthDeg - azimuthDeltaDeg;
  const elevationMarginDeg = Math.min(elevationDeg - spec.minElevationDeg, spec.maxElevationDeg - elevationDeg);
  return {
    inArc,
    azimuthOk,
    elevationOk,
    azimuthDeltaDeg: roundTo(azimuthDeltaDeg, 2),
    azimuthMarginDeg: roundTo(azimuthMarginDeg, 2),
    elevationMarginDeg: roundTo(elevationMarginDeg, 2),
  };
}

function estimateHitRate(station, arcEval, distanceM, capacitorRatio) {
  const spec = station.spec;
  const gunnerSkill = station.gunner ? station.gunner.skill : 0;
  if (!station.gunner || !arcEval.inArc) {
    return { rate: 0, pct: 0 };
  }

  const azSpan = spec.halfAzimuthDeg >= 180 ? 180 : Math.max(1, spec.halfAzimuthDeg);
  const azCentrality = clamp(1 - (arcEval.azimuthDeltaDeg / azSpan) * 0.28, 0.72, 1);

  const elHalfSpan = Math.max(1, (spec.maxElevationDeg - spec.minElevationDeg) / 2);
  const elOffset = Math.abs(arcEval.elevationMarginDeg - elHalfSpan);
  const elFactor = clamp(1 - (elOffset / elHalfSpan) * 0.14, 0.86, 1);

  const optRange = spec.optimalRangeM > 0 ? spec.optimalRangeM : TURRET_LIMITS.defaultOptimalRangeM;
  const rangeRatio = distanceM / optRange;
  const rangeFactor = rangeRatio <= 1
    ? clamp(0.95 + 0.05 * rangeRatio, 0.92, 1)
    : clamp(1 - (rangeRatio - 1) * 0.22, 0.4, 1);

  const capFactor = clamp(0.85 + 0.15 * capacitorRatio, 0.85, 1);
  const skillFactor = clamp(0.55 + 0.45 * gunnerSkill, 0.55, 1);

  const raw = skillFactor * azCentrality * elFactor * rangeFactor * capFactor;
  const clamped = clamp(raw, TURRET_LIMITS.minHitRate, TURRET_LIMITS.maxHitRate);
  const rate = roundTo(clamped, 4);
  return { rate, pct: roundTo(rate * 100, 1) };
}

export function computeArcCoverage(stationStates) {
  const list = Array.isArray(stationStates) ? stationStates : [];
  let coveredSamples = 0;
  let mannedCoveredSamples = 0;
  const totalSamples = SAMPLE_AZIMUTHS.length * SAMPLE_ELEVATIONS.length;

  for (let ai = 0; ai < SAMPLE_AZIMUTHS.length; ai += 1) {
    const az = SAMPLE_AZIMUTHS[ai];
    for (let ei = 0; ei < SAMPLE_ELEVATIONS.length; ei += 1) {
      const el = SAMPLE_ELEVATIONS[ei];
      let anyCover = false;
      let mannedCover = false;
      for (let si = 0; si < list.length; si += 1) {
        const st = list[si];
        const spec = st.spec ?? st;
        if (evaluateStationArc(spec, az, el).inArc) {
          anyCover = true;
          if (st.gunner) mannedCover = true;
        }
      }
      if (anyCover) coveredSamples += 1;
      if (mannedCover) mannedCoveredSamples += 1;
    }
  }

  const blindSpotSamples = Math.max(0, totalSamples - coveredSamples);
  const sectors = COVERAGE_SECTORS.map((sector) => {
    const covering = [];
    const mannedCovering = [];
    for (let si = 0; si < list.length; si += 1) {
      const st = list[si];
      const spec = st.spec ?? st;
      if (evaluateStationArc(spec, sector.azimuthDeg, sector.elevationDeg).inArc) {
        covering.push(spec.id);
        if (st.gunner) mannedCovering.push(spec.id);
      }
    }
    return {
      id: sector.id,
      label: sector.label,
      azimuthDeg: sector.azimuthDeg,
      elevationDeg: sector.elevationDeg,
      coveringStations: covering,
      mannedCoveringStations: mannedCovering,
      isBlindSpot: covering.length === 0,
      isUnmannedGap: covering.length > 0 && mannedCovering.length === 0,
    };
  });

  return {
    totalSamples,
    coveredSamples,
    mannedCoveredSamples,
    blindSpotSamples,
    totalCoveragePct: totalSamples > 0 ? roundTo((coveredSamples / totalSamples) * 100, 1) : 0,
    mannedCoveragePct: totalSamples > 0 ? roundTo((mannedCoveredSamples / totalSamples) * 100, 1) : 0,
    blindSpotPct: totalSamples > 0 ? roundTo((blindSpotSamples / totalSamples) * 100, 1) : 0,
    sectors,
  };
}

function createEmptyStats() {
  return {
    shotsFired: 0,
    reloadsQueued: 0,
    reloadsCompleted: 0,
    blindSpotRejections: 0,
    capacitorRejections: 0,
    ammoRejections: 0,
    refireRejections: 0,
    outOfArcRejections: 0,
    lastError: null,
  };
}

export function createSpaceGunnerTurretsRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const maxFireLog = clampIntCap(
    options.maxFireLog,
    TURRET_LIMITS.maxFireLog,
    1,
    TURRET_LIMITS.maxFireLogCap,
  );
  const maxReloadQueue = clampIntCap(
    options.maxReloadQueue,
    TURRET_LIMITS.maxReloadQueue,
    1,
    TURRET_LIMITS.maxReloadQueueCap,
  );
  const maxSubscribers = clampIntCap(
    options.maxSubscribers,
    TURRET_LIMITS.maxSubscribers,
    1,
    TURRET_LIMITS.maxSubscribersCap,
  );
  const reloadConcurrency = clampIntCap(
    options.reloadConcurrency,
    TURRET_LIMITS.defaultReloadConcurrency,
    1,
    5,
  );
  const initialNowMs = isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const defaultHullId = typeof options.hullId === 'string' && !FORBIDDEN_KEYS.has(options.hullId) && Object.hasOwn(POB_HULL_CATALOG, options.hullId)
    ? options.hullId
    : 'yt1300';

  const stations = new Map();
  const reloadQueue = [];
  const fireLog = [];
  const subscribers = new Set();

  let nowMs = initialNowMs;
  let activeHull = POB_HULL_CATALOG[defaultHullId];
  let capacitorCurrent = activeHull.capacitorMax;
  let initialTotalAmmo = 0;
  let target = {
    azimuthDeg: TURRET_LIMITS.defaultTargetAzimuthDeg,
    elevationDeg: TURRET_LIMITS.defaultTargetElevationDeg,
    distanceM: TURRET_LIMITS.defaultTargetDistanceM,
  };
  let reloadSeq = 0;
  let logSeq = 0;
  let stats = createEmptyStats();

  function loadHull(hullId) {
    activeHull = POB_HULL_CATALOG[hullId];
    stations.clear();
    reloadQueue.length = 0;
    let totalAmmo = 0;
    for (let i = 0; i < activeHull.stations.length; i += 1) {
      const spec = activeHull.stations[i];
      stations.set(spec.id, {
        spec,
        gunner: null,
        ammoCurrent: spec.ammoMax,
        reserveAmmo: spec.reserveAmmo,
        shotsFired: 0,
        refireRemainingMs: 0,
      });
      totalAmmo += spec.ammoMax + spec.reserveAmmo;
    }
    initialTotalAmmo = totalAmmo;
    capacitorCurrent = activeHull.capacitorMax;
  }

  function pushLog(entry) {
    logSeq += 1;
    fireLog.unshift({
      seq: logSeq,
      atMs: nowMs,
      ...entry,
    });
    if (fireLog.length > maxFireLog) {
      fireLog.length = maxFireLog;
    }
  }

  function fail(reason, message, statField = null) {
    stats.lastError = message;
    if (statField && Object.hasOwn(stats, statField)) {
      stats[statField] += 1;
    }
    return Object.freeze({ ok: false, reason, error: message });
  }

  function readClockIfNeeded(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs)) return { ok: false };
      return { ok: true, value: explicitNowMs };
    }
    if (clockFn) {
      let polled;
      try {
        polled = clockFn();
      } catch {
        return { ok: false };
      }
      if (!isFiniteNumber(polled)) return { ok: false };
      return { ok: true, value: polled };
    }
    return { ok: true, value: nowMs };
  }

  function findReloadJobIndex(stationId) {
    for (let i = 0; i < reloadQueue.length; i += 1) {
      if (reloadQueue[i].stationId === stationId) return i;
    }
    return -1;
  }

  function promoteQueuedReloads() {
    let activeCount = 0;
    for (let i = 0; i < reloadQueue.length; i += 1) {
      if (reloadQueue[i].status === 'active') activeCount += 1;
    }
    for (let i = 0; i < reloadQueue.length && activeCount < reloadConcurrency; i += 1) {
      if (reloadQueue[i].status === 'queued') {
        reloadQueue[i].status = 'active';
        reloadQueue[i].startedAtMs = nowMs;
        activeCount += 1;
      }
    }
  }

  function computeTargetStatus(targetSpec = target) {
    const coveringStations = [];
    const mannedCoveringStations = [];
    for (const st of stations.values()) {
      const arcEval = evaluateStationArc(st.spec, targetSpec.azimuthDeg, targetSpec.elevationDeg);
      if (arcEval.inArc) {
        coveringStations.push(st.spec.id);
        if (st.gunner) mannedCoveringStations.push(st.spec.id);
      }
    }
    const isBlindSpot = coveringStations.length === 0;
    const isUnmannedGap = !isBlindSpot && mannedCoveringStations.length === 0;
    let blindSpotReason = null;
    if (isBlindSpot) {
      blindSpotReason = `No turret covers azimuth ${targetSpec.azimuthDeg}° / elevation ${targetSpec.elevationDeg}°.`;
    } else if (isUnmannedGap) {
      blindSpotReason = `Covering station(s) unmanned: ${coveringStations.join(', ')}.`;
    }
    return {
      azimuthDeg: targetSpec.azimuthDeg,
      elevationDeg: targetSpec.elevationDeg,
      distanceM: targetSpec.distanceM,
      coveringStations,
      mannedCoveringStations,
      isBlindSpot,
      isUnmannedGap,
      blindSpotReason,
    };
  }

  function computeAmmoSummary() {
    let current = 0;
    let reserve = 0;
    let inReload = 0;
    let fired = 0;
    for (const st of stations.values()) {
      current += st.ammoCurrent;
      reserve += st.reserveAmmo;
      fired += st.shotsFired;
    }
    for (let i = 0; i < reloadQueue.length; i += 1) {
      inReload += reloadQueue[i].amount;
    }
    const totalAccounted = current + reserve + inReload + fired;
    return {
      current,
      reserve,
      inReload,
      fired,
      initialTotal: initialTotalAmmo,
      conservationDelta: totalAccounted - initialTotalAmmo,
    };
  }

  function buildSnapshot() {
    const capRatio = activeHull.capacitorMax > 0
      ? clamp(capacitorCurrent / activeHull.capacitorMax, 0, 1)
      : 0;
    const targetStatus = computeTargetStatus(target);
    const stationList = [];
    const rawStationStates = [];

    for (const st of stations.values()) {
      rawStationStates.push(st);
      const spec = st.spec;
      const arcEval = evaluateStationArc(spec, target.azimuthDeg, target.elevationDeg);
      const hitEst = estimateHitRate(st, arcEval, target.distanceM, capRatio);
      const jobIdx = findReloadJobIndex(spec.id);
      const job = jobIdx >= 0 ? reloadQueue[jobIdx] : null;
      const reloadProgress = job && job.durationMs > 0
        ? clamp(1 - job.remainingMs / job.durationMs, 0, 1)
        : 0;

      stationList.push({
        id: spec.id,
        position: spec.position,
        label: spec.label,
        weaponName: spec.weaponName,
        arcCenterAzimuthDeg: spec.arcCenterAzimuthDeg,
        halfAzimuthDeg: spec.halfAzimuthDeg,
        minElevationDeg: spec.minElevationDeg,
        maxElevationDeg: spec.maxElevationDeg,
        energyPerShot: spec.energyPerShot,
        refireIntervalMs: spec.refireIntervalMs,
        reloadDurationMs: spec.reloadDurationMs,
        damagePerShot: spec.damagePerShot,
        optimalRangeM: spec.optimalRangeM,
        ammoCurrent: st.ammoCurrent,
        ammoMax: spec.ammoMax,
        reserveAmmo: st.reserveAmmo,
        shotsFired: st.shotsFired,
        refireRemainingMs: roundTo(st.refireRemainingMs, 2),
        gunner: st.gunner ? { ...st.gunner } : null,
        manned: st.gunner !== null,
        reloading: job !== null,
        reloadStatus: job ? job.status : null,
        reloadRemainingMs: job ? roundTo(job.remainingMs, 2) : 0,
        reloadProgress: roundTo(reloadProgress, 4),
        inArc: arcEval.inArc,
        azimuthDeltaDeg: arcEval.azimuthDeltaDeg,
        azimuthOk: arcEval.azimuthOk,
        elevationOk: arcEval.elevationOk,
        estimatedHitRate: hitEst.rate,
        estimatedHitRatePct: hitEst.pct,
        canFire: (
          st.gunner !== null &&
          job === null &&
          st.refireRemainingMs <= 0 &&
          st.ammoCurrent > 0 &&
          capacitorCurrent >= spec.energyPerShot &&
          arcEval.inArc
        ),
        canReload: (
          job === null &&
          st.ammoCurrent < spec.ammoMax &&
          st.reserveAmmo > 0 &&
          reloadQueue.length < maxReloadQueue
        ),
      });
    }

    const queueSnapshot = reloadQueue.map((job, idx) => ({
      jobId: job.jobId,
      stationId: job.stationId,
      stationLabel: job.stationLabel,
      amount: job.amount,
      durationMs: job.durationMs,
      remainingMs: roundTo(job.remainingMs, 2),
      progress: roundTo(job.durationMs > 0 ? clamp(1 - job.remainingMs / job.durationMs, 0, 1) : 1, 4),
      status: job.status,
      queuePosition: idx,
      queuedAtMs: job.queuedAtMs,
      startedAtMs: job.startedAtMs,
    }));

    return deepFreeze({
      nowMs,
      parity: TURRET_PARITY_META,
      hull: {
        id: activeHull.id,
        name: activeHull.name,
        chassisLabel: activeHull.chassisLabel,
        crewCap: activeHull.crewCap,
        capacitorMax: activeHull.capacitorMax,
        capacitorRechargeRatePerSec: activeHull.capacitorRechargeRatePerSec,
        stationCount: activeHull.stations.length,
      },
      availableHulls: POB_HULL_IDS.map((id) => {
        const h = POB_HULL_CATALOG[id];
        return {
          id: h.id,
          name: h.name,
          chassisLabel: h.chassisLabel,
          stationCount: h.stations.length,
          positions: h.stations.map((s) => s.position),
        };
      }),
      capacitor: {
        current: roundTo(capacitorCurrent, 2),
        max: activeHull.capacitorMax,
        ratio: roundTo(capRatio, 4),
        percent: roundTo(capRatio * 100, 1),
        rechargeRatePerSec: activeHull.capacitorRechargeRatePerSec,
      },
      target: targetStatus,
      stations: stationList,
      reloadQueue: queueSnapshot,
      ammoSummary: computeAmmoSummary(),
      arcCoverage: computeArcCoverage(rawStationStates),
      fireLog: fireLog.map((e) => ({ ...e })),
      stats: { ...stats },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays intact.
      }
    }
  }

  loadHull(defaultHullId);

  function selectPobShip(hullId) {
    if (typeof hullId !== 'string' || FORBIDDEN_KEYS.has(hullId) || !isSafeKey(hullId)) {
      return fail('invalid_hull', 'Invalid POB hull identifier.');
    }
    if (!Object.hasOwn(POB_HULL_CATALOG, hullId)) {
      return fail('unknown_hull', `Unknown POB hull: ${hullId}.`);
    }
    loadHull(hullId);
    stats.lastError = null;
    pushLog({
      kind: 'hull_select',
      stationId: null,
      stationLabel: activeHull.name,
      gunnerName: null,
      summary: `Switched to ${activeHull.chassisLabel} (${activeHull.stations.length} turret stations).`,
      hitRatePct: null,
      energyCost: 0,
      ammoDelta: 0,
    });
    notify();
    return Object.freeze({
      ok: true,
      hullId: activeHull.id,
      hullName: activeHull.name,
      stationCount: activeHull.stations.length,
    });
  }

  function assignGunner(stationId, gunnerOrName, maybeSkill) {
    if (!isSafeKey(stationId)) {
      return fail('invalid_station', 'Invalid turret station identifier.');
    }
    const station = stations.get(stationId);
    if (!station) {
      return fail('unknown_station', `Station not found on ${activeHull.name}: ${stationId}.`);
    }

    let rawId = '';
    let rawName = '';
    let rawSkill = TURRET_LIMITS.defaultGunnerSkill;

    if (typeof gunnerOrName === 'string') {
      rawName = gunnerOrName;
      rawId = sanitizeText(gunnerOrName, TURRET_LIMITS.maxTextLength)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || `gunner_${stationId}`;
      if (maybeSkill !== undefined) rawSkill = maybeSkill;
    } else if (isPlainObject(gunnerOrName)) {
      if (hasForbiddenOwnKey(gunnerOrName)) {
        return fail('forbidden_key', 'Forbidden property key in gunner payload.');
      }
      rawId = typeof gunnerOrName.gunnerId === 'string'
        ? gunnerOrName.gunnerId
        : (typeof gunnerOrName.id === 'string' ? gunnerOrName.id : '');
      rawName = typeof gunnerOrName.gunnerName === 'string'
        ? gunnerOrName.gunnerName
        : (typeof gunnerOrName.name === 'string' ? gunnerOrName.name : rawId);
      if (gunnerOrName.skill !== undefined) rawSkill = gunnerOrName.skill;
    } else {
      return fail('invalid_gunner', 'Gunner must be a name string or plain object.');
    }

    const name = sanitizeText(rawName, TURRET_LIMITS.maxTextLength);
    if (!name) {
      return fail('invalid_gunner_name', 'Gunner name is required.');
    }
    const id = rawId && isSafeKey(rawId) ? rawId : `gunner_${stationId}`;
    if (FORBIDDEN_KEYS.has(rawId)) {
      return fail('forbidden_key', 'Forbidden gunner identifier.');
    }
    if (!isFiniteNumber(rawSkill)) {
      return fail('non_finite_skill', 'Gunner skill must be a finite number.');
    }
    const skill = roundTo(clamp(rawSkill, 0, 1), 3);

    station.gunner = { id, name, skill };
    stats.lastError = null;
    pushLog({
      kind: 'assign',
      stationId: station.spec.id,
      stationLabel: station.spec.label,
      gunnerName: name,
      summary: `${name} manned ${station.spec.label} (skill ${Math.round(skill * 100)}%).`,
      hitRatePct: null,
      energyCost: 0,
      ammoDelta: 0,
    });
    notify();
    return Object.freeze({
      ok: true,
      stationId: station.spec.id,
      gunner: Object.freeze({ ...station.gunner }),
    });
  }

  function vacateStation(stationId) {
    if (!isSafeKey(stationId)) {
      return fail('invalid_station', 'Invalid turret station identifier.');
    }
    const station = stations.get(stationId);
    if (!station) {
      return fail('unknown_station', `Station not found on ${activeHull.name}: ${stationId}.`);
    }
    const prev = station.gunner;
    if (!prev) {
      return fail('already_vacant', `${station.spec.label} is already vacant.`);
    }
    station.gunner = null;
    stats.lastError = null;
    pushLog({
      kind: 'vacate',
      stationId: station.spec.id,
      stationLabel: station.spec.label,
      gunnerName: prev.name,
      summary: `${prev.name} vacated ${station.spec.label}.`,
      hitRatePct: null,
      energyCost: 0,
      ammoDelta: 0,
    });
    notify();
    return Object.freeze({
      ok: true,
      stationId: station.spec.id,
      previousGunnerId: prev.id,
      previousGunnerName: prev.name,
    });
  }

  function setTargetBearing(azOrObj, maybeEl, maybeDist) {
    let rawAz;
    let rawEl;
    let rawDist;

    if (isPlainObject(azOrObj)) {
      if (hasForbiddenOwnKey(azOrObj)) {
        return fail('forbidden_key', 'Forbidden property key in target bearing payload.');
      }
      rawAz = azOrObj.azimuthDeg;
      rawEl = azOrObj.elevationDeg;
      rawDist = azOrObj.distanceM !== undefined ? azOrObj.distanceM : target.distanceM;
    } else {
      rawAz = azOrObj;
      rawEl = maybeEl;
      rawDist = maybeDist !== undefined ? maybeDist : target.distanceM;
    }

    if (!isFiniteNumber(rawAz) || !isFiniteNumber(rawEl) || !isFiniteNumber(rawDist)) {
      return fail('non_finite_bearing', 'Target azimuth, elevation, and distance must be finite numbers.');
    }
    if (rawEl < -90 || rawEl > 90) {
      return fail('invalid_elevation', 'Target elevation must be between -90 and +90 degrees.');
    }
    if (rawDist <= 0 || rawDist > TURRET_LIMITS.maxDistanceM) {
      return fail('invalid_distance', `Target distance must be between 1 and ${TURRET_LIMITS.maxDistanceM} m.`);
    }

    target = {
      azimuthDeg: roundTo(normalizeAzimuthDeg(rawAz), 2),
      elevationDeg: roundTo(rawEl, 2),
      distanceM: roundTo(rawDist, 1),
    };
    stats.lastError = null;
    const status = computeTargetStatus(target);
    notify();
    return deepFreeze({
      ok: true,
      target: status,
      isBlindSpot: status.isBlindSpot,
      isUnmannedGap: status.isUnmannedGap,
      coveringStations: status.coveringStations,
      mannedCoveringStations: status.mannedCoveringStations,
    });
  }

  function setCapacitorLevel(level) {
    if (!isFiniteNumber(level)) {
      return fail('non_finite_capacitor', 'Capacitor level must be a finite number.');
    }
    capacitorCurrent = clamp(level, 0, activeHull.capacitorMax);
    stats.lastError = null;
    notify();
    return Object.freeze({
      ok: true,
      capacitorCurrent: roundTo(capacitorCurrent, 2),
      capacitorMax: activeHull.capacitorMax,
      ratio: roundTo(activeHull.capacitorMax > 0 ? capacitorCurrent / activeHull.capacitorMax : 0, 4),
    });
  }

  function fireTurret(stationId, fireOpts) {
    if (!isSafeKey(stationId)) {
      return fail('invalid_station', 'Invalid turret station identifier.');
    }
    const station = stations.get(stationId);
    if (!station) {
      return fail('unknown_station', `Station not found on ${activeHull.name}: ${stationId}.`);
    }
    if (fireOpts !== undefined && (!isPlainObject(fireOpts) || hasForbiddenOwnKey(fireOpts))) {
      return fail('invalid_fire_opts', 'Invalid fire options.');
    }

    let aimAz = target.azimuthDeg;
    let aimEl = target.elevationDeg;
    let aimDist = target.distanceM;
    if (fireOpts) {
      if (fireOpts.targetAzimuthDeg !== undefined) {
        if (!isFiniteNumber(fireOpts.targetAzimuthDeg)) {
          return fail('non_finite_bearing', 'Target azimuth must be a finite number.');
        }
        aimAz = normalizeAzimuthDeg(fireOpts.targetAzimuthDeg);
      }
      if (fireOpts.targetElevationDeg !== undefined) {
        if (!isFiniteNumber(fireOpts.targetElevationDeg) || fireOpts.targetElevationDeg < -90 || fireOpts.targetElevationDeg > 90) {
          return fail('invalid_elevation', 'Target elevation must be between -90 and +90 degrees.');
        }
        aimEl = fireOpts.targetElevationDeg;
      }
      if (fireOpts.targetDistanceM !== undefined) {
        if (!isFiniteNumber(fireOpts.targetDistanceM) || fireOpts.targetDistanceM <= 0 || fireOpts.targetDistanceM > TURRET_LIMITS.maxDistanceM) {
          return fail('invalid_distance', `Target distance must be between 1 and ${TURRET_LIMITS.maxDistanceM} m.`);
        }
        aimDist = fireOpts.targetDistanceM;
      }
    }

    if (!station.gunner) {
      return fail('station_unmanned', `${station.spec.label} requires an assigned gunner.`);
    }
    if (findReloadJobIndex(stationId) >= 0) {
      return fail('station_reloading', `${station.spec.label} is queued or actively reloading.`);
    }
    if (station.refireRemainingMs > 0) {
      return fail('refire_cooldown', `${station.spec.label} refire cooldown active (${Math.ceil(station.refireRemainingMs)} ms).`, 'refireRejections');
    }
    if (station.ammoCurrent <= 0) {
      return fail('empty_magazine', `${station.spec.label} magazine empty. Queue a reload.`, 'ammoRejections');
    }
    if (capacitorCurrent < station.spec.energyPerShot) {
      return fail('low_capacitor', `Insufficient capacitor (${Math.round(capacitorCurrent)} / ${station.spec.energyPerShot} needed).`, 'capacitorRejections');
    }

    const arcEval = evaluateStationArc(station.spec, aimAz, aimEl);
    if (!arcEval.inArc) {
      const targetStatus = computeTargetStatus({ azimuthDeg: aimAz, elevationDeg: aimEl, distanceM: aimDist });
      const statKey = targetStatus.isBlindSpot ? 'blindSpotRejections' : 'outOfArcRejections';
      const message = targetStatus.isBlindSpot
        ? `Target (${roundTo(aimAz, 1)}°, ${roundTo(aimEl, 1)}°) is in a hull blind spot.`
        : `Target (${roundTo(aimAz, 1)}°, ${roundTo(aimEl, 1)}°) is outside ${station.spec.label} firing arc.`;
      return fail(targetStatus.isBlindSpot ? 'blind_spot' : 'out_of_arc', message, statKey);
    }

    const capRatioBefore = activeHull.capacitorMax > 0
      ? clamp(capacitorCurrent / activeHull.capacitorMax, 0, 1)
      : 0;
    const hitEst = estimateHitRate(station, arcEval, aimDist, capRatioBefore);

    capacitorCurrent = Math.max(0, capacitorCurrent - station.spec.energyPerShot);
    station.ammoCurrent -= 1;
    station.shotsFired += 1;
    station.refireRemainingMs = station.spec.refireIntervalMs;
    stats.shotsFired += 1;
    stats.lastError = null;

    const entry = {
      kind: 'fire',
      stationId: station.spec.id,
      stationLabel: station.spec.label,
      gunnerName: station.gunner.name,
      summary: `${station.gunner.name} fired ${station.spec.weaponName} at ${roundTo(aimAz, 1)}° / ${roundTo(aimEl, 1)}° (${hitEst.pct}% est. hit).`,
      hitRatePct: hitEst.pct,
      energyCost: station.spec.energyPerShot,
      ammoDelta: -1,
      azimuthDeg: roundTo(aimAz, 1),
      elevationDeg: roundTo(aimEl, 1),
      distanceM: roundTo(aimDist, 1),
    };
    pushLog(entry);
    notify();

    return deepFreeze({
      ok: true,
      stationId: station.spec.id,
      entry: { seq: logSeq, atMs: nowMs, ...entry },
      capacitorCurrent: roundTo(capacitorCurrent, 2),
      ammoCurrent: station.ammoCurrent,
      estimatedHitRate: hitEst.rate,
      estimatedHitRatePct: hitEst.pct,
    });
  }

  function startReload(stationId) {
    if (!isSafeKey(stationId)) {
      return fail('invalid_station', 'Invalid turret station identifier.');
    }
    const station = stations.get(stationId);
    if (!station) {
      return fail('unknown_station', `Station not found on ${activeHull.name}: ${stationId}.`);
    }
    if (findReloadJobIndex(stationId) >= 0) {
      return fail('already_reloading', `${station.spec.label} already has a pending reload job.`);
    }
    if (reloadQueue.length >= maxReloadQueue) {
      return fail('queue_full', `Reload queue is at capacity (${maxReloadQueue}).`);
    }
    const needed = station.spec.ammoMax - station.ammoCurrent;
    if (needed <= 0) {
      return fail('magazine_full', `${station.spec.label} magazine is already full.`);
    }
    if (station.reserveAmmo <= 0) {
      return fail('no_reserve_ammo', `${station.spec.label} has no reserve ordnance remaining.`, 'ammoRejections');
    }

    const amount = Math.min(needed, station.reserveAmmo);
    station.reserveAmmo -= amount;
    reloadSeq += 1;

    const job = {
      jobId: `reload_${reloadSeq}`,
      stationId: station.spec.id,
      stationLabel: station.spec.label,
      amount,
      durationMs: station.spec.reloadDurationMs,
      remainingMs: station.spec.reloadDurationMs,
      status: 'queued',
      queuedAtMs: nowMs,
      startedAtMs: null,
    };
    reloadQueue.push(job);
    promoteQueuedReloads();
    stats.reloadsQueued += 1;
    stats.lastError = null;

    const queuePosition = reloadQueue.indexOf(job);
    pushLog({
      kind: 'reload_start',
      stationId: station.spec.id,
      stationLabel: station.spec.label,
      gunnerName: station.gunner ? station.gunner.name : null,
      summary: `Queued ${amount} ordnance for ${station.spec.label} (${job.status}, ${(job.durationMs / 1000).toFixed(1)}s).`,
      hitRatePct: null,
      energyCost: 0,
      ammoDelta: 0,
    });
    notify();

    return deepFreeze({
      ok: true,
      job: { ...job, queuePosition },
      queuePosition,
      reserveAmmo: station.reserveAmmo,
    });
  }

  function tick(explicitNowMs) {
    const read = readClockIfNeeded(explicitNowMs);
    if (!read.ok) {
      return fail('non_finite_now_ms', 'tick(nowMs) requires a finite timestamp.');
    }
    if (read.value < nowMs) {
      return Object.freeze({
        ok: true,
        advanced: false,
        dtMs: 0,
        nowMs,
        completedReloads: Object.freeze([]),
        capacitorCurrent: roundTo(capacitorCurrent, 2),
      });
    }

    const dtMs = read.value - nowMs;
    nowMs = read.value;

    if (dtMs === 0) {
      return Object.freeze({
        ok: true,
        advanced: false,
        dtMs: 0,
        nowMs,
        completedReloads: Object.freeze([]),
        capacitorCurrent: roundTo(capacitorCurrent, 2),
      });
    }

    // Recharge capacitor monotonically.
    const rechargeGain = (activeHull.capacitorRechargeRatePerSec * dtMs) / 1000;
    capacitorCurrent = Math.min(activeHull.capacitorMax, capacitorCurrent + rechargeGain);

    // Advance per-station refire cooldowns.
    for (const st of stations.values()) {
      if (st.refireRemainingMs > 0) {
        st.refireRemainingMs = Math.max(0, st.refireRemainingMs - dtMs);
      }
    }

    // Advance FIFO reload queue with explicit per-slot active jobs and event-stepped time.
    const completedReloads = [];
    if (reloadQueue.length > 0) {
      const slotBudgets = new Array(reloadConcurrency).fill(dtMs);
      const slotJobs = new Array(reloadConcurrency).fill(null);

      // Seed currently active jobs into explicit slots in FIFO queue order.
      const existingActive = reloadQueue.filter((j) => j.status === 'active');
      for (let i = 0; i < existingActive.length && i < reloadConcurrency; i += 1) {
        slotJobs[i] = existingActive[i];
      }

      const assignQueuedToOpenSlots = () => {
        for (let slot = 0; slot < reloadConcurrency; slot += 1) {
          if (slotJobs[slot] !== null || slotBudgets[slot] <= 0) continue;
          const nextQueued = reloadQueue.find((j) => j.status === 'queued');
          if (!nextQueued) break;
          nextQueued.status = 'active';
          nextQueued.startedAtMs = nowMs;
          slotJobs[slot] = nextQueued;
        }
      };

      const completeJob = (job) => {
        job.remainingMs = 0;
        const idx = reloadQueue.indexOf(job);
        if (idx >= 0) reloadQueue.splice(idx, 1);
        const st = stations.get(job.stationId);
        if (st) {
          st.ammoCurrent += job.amount;
        }
        stats.reloadsCompleted += 1;
        const doneInfo = {
          jobId: job.jobId,
          stationId: job.stationId,
          stationLabel: job.stationLabel,
          amount: job.amount,
          completedAtMs: nowMs,
        };
        completedReloads.push(doneInfo);
        pushLog({
          kind: 'reload_complete',
          stationId: job.stationId,
          stationLabel: job.stationLabel,
          gunnerName: st && st.gunner ? st.gunner.name : null,
          summary: `Reload complete on ${job.stationLabel}: +${job.amount} ordnance loaded.`,
          hitRatePct: null,
          energyCost: 0,
          ammoDelta: job.amount,
        });
      };

      let safety = 0;
      while (reloadQueue.length > 0 && safety < 256) {
        safety += 1;
        assignQueuedToOpenSlots();

        let stepDt = Infinity;
        for (let slot = 0; slot < reloadConcurrency; slot += 1) {
          const job = slotJobs[slot];
          if (!job || slotBudgets[slot] <= 0) continue;
          stepDt = Math.min(stepDt, job.remainingMs, slotBudgets[slot]);
        }
        if (!Number.isFinite(stepDt)) break;

        if (stepDt > 0) {
          for (let slot = 0; slot < reloadConcurrency; slot += 1) {
            const job = slotJobs[slot];
            if (!job || slotBudgets[slot] <= 0) continue;
            job.remainingMs = Math.max(0, job.remainingMs - stepDt);
            slotBudgets[slot] = Math.max(0, slotBudgets[slot] - stepDt);
          }
        }

        const finished = [];
        for (let slot = 0; slot < reloadConcurrency; slot += 1) {
          const job = slotJobs[slot];
          if (job && job.remainingMs <= 0) {
            finished.push({ slot, job });
          }
        }
        if (finished.length > 0) {
          finished.sort((a, b) => reloadQueue.indexOf(a.job) - reloadQueue.indexOf(b.job));
          for (const item of finished) {
            slotJobs[item.slot] = null;
            completeJob(item.job);
          }
        } else if (stepDt === 0) {
          break;
        }
      }
      promoteQueuedReloads();
    }

    notify();
    return deepFreeze({
      ok: true,
      advanced: true,
      dtMs,
      nowMs,
      completedReloads,
      capacitorCurrent: roundTo(capacitorCurrent, 2),
    });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe listener must be a function.');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(listener)) {
      throw new RangeError(`Subscriber limit reached (${maxSubscribers}).`);
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(resetOpts) {
    const rOpts = isPlainObject(resetOpts) && !hasForbiddenOwnKey(resetOpts) ? resetOpts : {};
    const targetHull = typeof rOpts.hullId === 'string' && !FORBIDDEN_KEYS.has(rOpts.hullId) && Object.hasOwn(POB_HULL_CATALOG, rOpts.hullId)
      ? rOpts.hullId
      : defaultHullId;
    nowMs = isFiniteNumber(rOpts.initialNowMs) && rOpts.initialNowMs >= 0
      ? rOpts.initialNowMs
      : initialNowMs;
    target = {
      azimuthDeg: TURRET_LIMITS.defaultTargetAzimuthDeg,
      elevationDeg: TURRET_LIMITS.defaultTargetElevationDeg,
      distanceM: TURRET_LIMITS.defaultTargetDistanceM,
    };
    fireLog.length = 0;
    reloadSeq = 0;
    logSeq = 0;
    stats = createEmptyStats();
    loadHull(targetHull);
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    selectPobShip,
    assignGunner,
    vacateStation,
    fireTurret,
    startReload,
    setCapacitorLevel,
    setTargetBearing,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

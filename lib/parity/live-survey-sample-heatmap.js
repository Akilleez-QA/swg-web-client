// Classic SWG Source Survey Ping Heatmap, Concentration Interpolator & Sample Estimator.
// Wires existing parity modules:
//   - lib/parity/economy-messages.js (BazaarSurveyModel, SURVEY_THRESHOLD_MIN, SURVEY_MAP_BUFFER, ECONOMY_MESSAGE_NAMES)
//   - lib/parity/ui-mediators.js (HudCooldownTracker, SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js (PARITY_WIRE_MESSAGE_NAMES, UI_MEDIATOR_MODEL_NAMES, getParityWireOwner)
//
// Pure browser/Node ES module: zero node:* imports, zero Math.random, zero Date.now fallback,
// zero DOM globals. All timestamps are driven strictly by injected clock or monotonic tick(nowMs).

import {
  BazaarSurveyModel,
  ECONOMY_MESSAGE_NAMES,
  SURVEY_MAP_BUFFER,
  SURVEY_THRESHOLD_MIN,
} from './economy-messages.js';
import {
  HudCooldownTracker,
  SAFE_KEY_RE,
  sanitizeMacroText,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  UI_MEDIATOR_MODEL_NAMES,
  getParityWireOwner,
} from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SAMPLE_COOLDOWN_GROUP = 'sample_action';

export const SURVEY_HEATMAP_TABS = Object.freeze(['heatmap', 'samples', 'estimator']);

export const SURVEY_PLANETS = Object.freeze([
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'lok',
  'naboo',
  'rori',
  'talus',
  'tatooine',
  'yavin4',
]);

export const SURVEY_RESOURCE_CLASSES = Object.freeze([
  'mineral',
  'chemical',
  'gas',
  'flora',
  'water',
  'solar',
  'wind',
]);

const PLANET_SET = new Set(SURVEY_PLANETS);
const RESOURCE_CLASS_SET = new Set(SURVEY_RESOURCE_CLASSES);

const SURVEY_WIRE_OWNER = getParityWireOwner('SurveyMessage') ?? 'unknown';
const SURVEY_WIRE_PRESENT =
  ECONOMY_MESSAGE_NAMES.includes('SurveyMessage') &&
  ECONOMY_MESSAGE_NAMES.includes('ResourceListForSurveyMessage') &&
  PARITY_WIRE_MESSAGE_NAMES.includes('SurveyMessage') &&
  PARITY_WIRE_MESSAGE_NAMES.includes('ResourceListForSurveyMessage');
const HUD_COOLDOWN_PRESENT = UI_MEDIATOR_MODEL_NAMES.includes('HudCooldownTracker');

export const SURVEY_HEATMAP_LIMITS = Object.freeze({
  minGridSize: 4,
  maxGridSize: 24,
  defaultGridSize: 9,
  minRange: 64,
  maxRange: 2048,
  defaultRange: 512,
  minCoord: -8192,
  maxCoord: 8192,
  defaultMaxPings: 128,
  maxPingsCap: 512,
  defaultMaxSamples: 128,
  maxSamplesCap: 512,
  defaultPingTtlMs: 300_000,
  minPingTtlMs: 1_000,
  maxPingTtlMs: 86_400_000,
  defaultSampleCooldownMs: 15_000,
  minSampleCooldownMs: 1_000,
  maxSampleCooldownMs: 120_000,
  defaultIdwPower: 2,
  minIdwPower: 1,
  maxIdwPower: 6,
  exactDistanceEpsilon: 1e-6,
  minConcentration: 0,
  maxConcentration: 100,
  maxSkillLevel: 100,
  maxBuffBonus: 100,
  maxFatigue: 100,
  defaultBaseYieldPerSample: 25,
  maxUnitsPerSample: 5_000,
  maxResourceNameLength: 64,
  maxNoteLength: 160,
  surveyThresholdMin: SURVEY_THRESHOLD_MIN,
  surveyMapBuffer: SURVEY_MAP_BUFFER,
  surveyWireOwner: SURVEY_WIRE_OWNER,
  surveyWirePresent: SURVEY_WIRE_PRESENT,
  hudCooldownPresent: HUD_COOLDOWN_PRESENT,
});

export const SURVEY_HEATMAP_DEFAULTS = Object.freeze({
  planet: 'tatooine',
  resourceClass: 'mineral',
  centerX: 0,
  centerZ: 0,
  range: SURVEY_HEATMAP_LIMITS.defaultRange,
  gridSize: SURVEY_HEATMAP_LIMITS.defaultGridSize,
  idwPower: SURVEY_HEATMAP_LIMITS.defaultIdwPower,
  skillLevel: 0,
  buffBonus: 0,
  fatigue: 0,
  cooldownMs: SURVEY_HEATMAP_LIMITS.defaultSampleCooldownMs,
  baseYieldPerSample: SURVEY_HEATMAP_LIMITS.defaultBaseYieldPerSample,
});

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function sanitizeText(input, maxLength) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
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
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : SURVEY_HEATMAP_LIMITS.maxResourceNameLength;
  return sanitizeMacroText(cleaned, limit);
}

function normalizeScopeToken(value, allowedSet) {
  if (typeof value !== 'string') return null;
  const lowered = value.trim().toLowerCase();
  if (!lowered || isForbiddenKey(lowered) || !SAFE_KEY_RE.test(lowered)) return null;
  return allowedSet.has(lowered) ? lowered : null;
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

function fail(reason, extra) {
  return deepFreeze({ ok: false, reason, ...(extra ?? {}) });
}

function makeScopeKey(planet, resourceClass) {
  return `${planet}::${resourceClass}`;
}

function isInsideBounds(x, z, bounds) {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

function computeBounds(centerX, centerZ, range) {
  const half = range / 2;
  return {
    minX: centerX - half,
    maxX: centerX + half,
    minZ: centerZ - half,
    maxZ: centerZ + half,
  };
}

export function interpolateIdwConcentration(
  pings,
  x,
  z,
  power = SURVEY_HEATMAP_LIMITS.defaultIdwPower,
) {
  if (!Array.isArray(pings) || pings.length === 0) return 0;
  if (typeof x !== 'number' || !Number.isFinite(x)) return 0;
  if (typeof z !== 'number' || !Number.isFinite(z)) return 0;
  const p = clamp(
    typeof power === 'number' && Number.isFinite(power) ? power : SURVEY_HEATMAP_LIMITS.defaultIdwPower,
    SURVEY_HEATMAP_LIMITS.minIdwPower,
    SURVEY_HEATMAP_LIMITS.maxIdwPower,
  );
  const eps = SURVEY_HEATMAP_LIMITS.exactDistanceEpsilon;

  let exactSum = 0;
  let exactCount = 0;
  let weightedSum = 0;
  let weightTotal = 0;

  for (let i = 0; i < pings.length; i += 1) {
    const ping = pings[i];
    if (!ping || typeof ping !== 'object') continue;
    if (
      typeof ping.x !== 'number' || !Number.isFinite(ping.x) ||
      typeof ping.z !== 'number' || !Number.isFinite(ping.z) ||
      typeof ping.concentration !== 'number' || !Number.isFinite(ping.concentration)
    ) {
      continue;
    }
    const dx = x - ping.x;
    const dz = z - ping.z;
    const dist = Math.hypot(dx, dz);
    const conc = clamp(
      ping.concentration,
      SURVEY_HEATMAP_LIMITS.minConcentration,
      SURVEY_HEATMAP_LIMITS.maxConcentration,
    );
    if (dist <= eps) {
      exactSum += conc;
      exactCount += 1;
      continue;
    }
    const weight = 1 / Math.pow(dist, p);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    weightedSum += weight * conc;
    weightTotal += weight;
  }

  if (exactCount > 0) {
    const exactAvg = exactCount === 1 ? exactSum : exactSum / exactCount;
    return clamp(exactAvg, SURVEY_HEATMAP_LIMITS.minConcentration, SURVEY_HEATMAP_LIMITS.maxConcentration);
  }
  if (weightTotal <= 0) return 0;
  const raw = weightedSum / weightTotal;
  const rounded = Math.round(raw * 1e6) / 1e6;
  return clamp(rounded, SURVEY_HEATMAP_LIMITS.minConcentration, SURVEY_HEATMAP_LIMITS.maxConcentration);
}

export function computeYieldEstimate({
  concentration = 0,
  skillLevel = 0,
  buffBonus = 0,
  fatigue = 0,
  cooldownMs = SURVEY_HEATMAP_LIMITS.defaultSampleCooldownMs,
  baseYieldPerSample = SURVEY_HEATMAP_LIMITS.defaultBaseYieldPerSample,
} = {}) {
  const safeConc = clamp(
    typeof concentration === 'number' ? concentration : 0,
    SURVEY_HEATMAP_LIMITS.minConcentration,
    SURVEY_HEATMAP_LIMITS.maxConcentration,
  );
  const safeSkill = clamp(
    typeof skillLevel === 'number' ? skillLevel : 0,
    0,
    SURVEY_HEATMAP_LIMITS.maxSkillLevel,
  );
  const safeBuff = clamp(
    typeof buffBonus === 'number' ? buffBonus : 0,
    0,
    SURVEY_HEATMAP_LIMITS.maxBuffBonus,
  );
  const safeFatigue = clamp(
    typeof fatigue === 'number' ? fatigue : 0,
    0,
    SURVEY_HEATMAP_LIMITS.maxFatigue,
  );
  const safeCooldown = clamp(
    typeof cooldownMs === 'number' ? cooldownMs : SURVEY_HEATMAP_LIMITS.defaultSampleCooldownMs,
    SURVEY_HEATMAP_LIMITS.minSampleCooldownMs,
    SURVEY_HEATMAP_LIMITS.maxSampleCooldownMs,
  );
  const safeBaseYield = clamp(
    typeof baseYieldPerSample === 'number' ? baseYieldPerSample : SURVEY_HEATMAP_LIMITS.defaultBaseYieldPerSample,
    0,
    SURVEY_HEATMAP_LIMITS.maxUnitsPerSample,
  );

  const normalizedConc = safeConc / 100;
  const skillFactor = 1 + (safeSkill / 100) * 0.6;
  const buffFactor = 1 + (safeBuff / 100) * 0.5;
  const fatiguePenalty = 1 - (safeFatigue / 100) * 0.65;

  const expectedPerSample = Math.max(0, safeBaseYield * normalizedConc * skillFactor * buffFactor * fatiguePenalty);
  const samplesPerHour = 3_600_000 / safeCooldown;
  const estimatedYieldPerHour = expectedPerSample * samplesPerHour;
  const successChance = clamp(
    0.15 + normalizedConc * 0.55 + (safeSkill / 100) * 0.25 + (safeBuff / 100) * 0.1 - (safeFatigue / 100) * 0.35,
    0.05,
    0.99,
  );
  const effectiveYieldPerHour = estimatedYieldPerHour * successChance;

  return deepFreeze({
    concentration: safeConc,
    skillLevel: safeSkill,
    buffBonus: safeBuff,
    fatigue: safeFatigue,
    cooldownMs: safeCooldown,
    baseYieldPerSample: safeBaseYield,
    skillFactor,
    buffFactor,
    fatiguePenalty,
    successChance,
    expectedPerSample,
    samplesPerHour,
    estimatedYieldPerHour,
    effectiveYieldPerHour,
  });
}

function buildSurveySummary(surveyModel) {
  const s = surveyModel.getSurvey();
  return {
    hasSurvey: Boolean(s.hasSurvey),
    foundAny: Boolean(s.foundAny),
    baseRange: s.baseRange,
    displayRange: s.displayRange,
    minEfficiency: s.minEfficiency,
    maxEfficiency: s.maxEfficiency,
    sampleCount: s.samples.length,
    visibleSampleCount: s.visibleSamples.length,
    center: s.center ? { x: s.center.x, y: s.center.y, z: s.center.z } : null,
    thresholdMin: SURVEY_THRESHOLD_MIN,
  };
}

export function createSurveySampleHeatmapRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs) && options.initialNowMs >= 0
      ? options.initialNowMs
      : 0;

  const maxPings = clampInt(
    options.maxPings,
    SURVEY_HEATMAP_LIMITS.defaultMaxPings,
    1,
    SURVEY_HEATMAP_LIMITS.maxPingsCap,
  );
  const maxSamples = clampInt(
    options.maxSamples,
    SURVEY_HEATMAP_LIMITS.defaultMaxSamples,
    1,
    SURVEY_HEATMAP_LIMITS.maxSamplesCap,
  );
  const defaultPingTtlMs = clampInt(
    options.defaultPingTtlMs,
    SURVEY_HEATMAP_LIMITS.defaultPingTtlMs,
    SURVEY_HEATMAP_LIMITS.minPingTtlMs,
    SURVEY_HEATMAP_LIMITS.maxPingTtlMs,
  );
  const defaultSampleCooldownMs = clampInt(
    options.sampleCooldownMs,
    SURVEY_HEATMAP_LIMITS.defaultSampleCooldownMs,
    SURVEY_HEATMAP_LIMITS.minSampleCooldownMs,
    SURVEY_HEATMAP_LIMITS.maxSampleCooldownMs,
  );
  const defaultBaseYieldPerSample =
    typeof options.baseYieldPerSample === 'number' && Number.isFinite(options.baseYieldPerSample) && options.baseYieldPerSample >= 0
      ? clamp(options.baseYieldPerSample, 0, SURVEY_HEATMAP_LIMITS.maxUnitsPerSample)
      : SURVEY_HEATMAP_LIMITS.defaultBaseYieldPerSample;

  const initialPlanet =
    normalizeScopeToken(options.planet, PLANET_SET) ?? SURVEY_HEATMAP_DEFAULTS.planet;
  const initialResourceClass =
    normalizeScopeToken(options.resourceClass, RESOURCE_CLASS_SET) ?? SURVEY_HEATMAP_DEFAULTS.resourceClass;
  const initialCenterX =
    typeof options.centerX === 'number' && Number.isFinite(options.centerX)
      ? clamp(options.centerX, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord)
      : SURVEY_HEATMAP_DEFAULTS.centerX;
  const initialCenterZ =
    typeof options.centerZ === 'number' && Number.isFinite(options.centerZ)
      ? clamp(options.centerZ, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord)
      : SURVEY_HEATMAP_DEFAULTS.centerZ;
  const initialRange =
    typeof options.range === 'number' && Number.isFinite(options.range)
      ? clamp(options.range, SURVEY_HEATMAP_LIMITS.minRange, SURVEY_HEATMAP_LIMITS.maxRange)
      : SURVEY_HEATMAP_DEFAULTS.range;
  const initialGridSize = clampInt(
    options.gridSize,
    SURVEY_HEATMAP_DEFAULTS.gridSize,
    SURVEY_HEATMAP_LIMITS.minGridSize,
    SURVEY_HEATMAP_LIMITS.maxGridSize,
  );
  const initialIdwPower =
    typeof options.idwPower === 'number' && Number.isFinite(options.idwPower)
      ? clamp(options.idwPower, SURVEY_HEATMAP_LIMITS.minIdwPower, SURVEY_HEATMAP_LIMITS.maxIdwPower)
      : SURVEY_HEATMAP_DEFAULTS.idwPower;

  let currentNowMs = initialNowMs;
  let planet = initialPlanet;
  let resourceClass = initialResourceClass;
  let centerX = initialCenterX;
  let centerZ = initialCenterZ;
  let range = initialRange;
  let gridSize = initialGridSize;
  let idwPower = initialIdwPower;

  let pings = [];
  let sampleLog = [];
  let nextPingId = 1;
  let nextSampleId = 1;
  let expiredCount = 0;

  let surveyModel = new BazaarSurveyModel();
  let cooldownTracker = new HudCooldownTracker({ clock: () => currentNowMs });
  const listeners = new Set();

  function readClockMonotonic() {
    if (!clockFn) return currentNowMs;
    const raw = clockFn();
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > currentNowMs) {
      currentNowMs = raw;
    }
    return currentNowMs;
  }

  function activeScopePings(targetPlanet = planet, targetClass = resourceClass) {
    const out = [];
    for (let i = 0; i < pings.length; i += 1) {
      const p = pings[i];
      if (p.planet === targetPlanet && p.resourceClass === targetClass) {
        out.push(p);
      }
    }
    return out;
  }

  function syncSurveyModel() {
    const scoped = activeScopePings();
    const data = scoped.map((p) => ({
      location: { x: p.x, y: 0, z: p.z },
      efficiency: p.concentration / 100,
    }));
    surveyModel.apply({
      type: 'SurveyMessage',
      data,
    });
  }

  function expireOldPings() {
    if (pings.length === 0) return 0;
    const kept = [];
    let removed = 0;
    for (let i = 0; i < pings.length; i += 1) {
      const p = pings[i];
      if (currentNowMs >= p.expiresAtMs) {
        removed += 1;
      } else {
        kept.push(p);
      }
    }
    if (removed > 0) {
      pings = kept;
      expiredCount += removed;
      syncSurveyModel();
    }
    return removed;
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function buildGridCells(scopedPings) {
    const bounds = computeBounds(centerX, centerZ, range);
    const cellWidth = range / gridSize;
    const cellHeight = range / gridSize;
    const eps = SURVEY_HEATMAP_LIMITS.exactDistanceEpsilon;
    const cells = [];

    for (let row = 0; row < gridSize; row += 1) {
      const z = bounds.minZ + (row + 0.5) * cellHeight;
      for (let col = 0; col < gridSize; col += 1) {
        const x = bounds.minX + (col + 0.5) * cellWidth;
        const concentration = interpolateIdwConcentration(scopedPings, x, z, idwPower);
        const efficiency = concentration / 100;
        let hasExactPing = false;
        for (let i = 0; i < scopedPings.length; i += 1) {
          if (Math.hypot(x - scopedPings[i].x, z - scopedPings[i].z) <= eps) {
            hasExactPing = true;
            break;
          }
        }
        cells.push({
          row,
          col,
          x,
          z,
          concentration,
          efficiency,
          aboveThreshold: efficiency > SURVEY_THRESHOLD_MIN,
          hasExactPing,
        });
      }
    }

    return {
      centerX,
      centerZ,
      range,
      gridSize,
      idwPower,
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
      cellWidth,
      cellHeight,
      cells,
    };
  }

  function computeBestSpot(targetOpts) {
    const req = isPlainObject(targetOpts) && !hasForbiddenOwnKey(targetOpts) ? targetOpts : {};
    const targetPlanet =
      req.planet !== undefined ? normalizeScopeToken(req.planet, PLANET_SET) : planet;
    const targetClass =
      req.resourceClass !== undefined ? normalizeScopeToken(req.resourceClass, RESOURCE_CLASS_SET) : resourceClass;
    if (!targetPlanet || !targetClass) {
      return deepFreeze({
        found: false,
        planet: targetPlanet ?? planet,
        resourceClass: targetClass ?? resourceClass,
        x: centerX,
        z: centerZ,
        concentration: 0,
        efficiency: 0,
        aboveThreshold: false,
        source: 'invalid_scope',
        distanceFromCenter: 0,
        pingCount: 0,
      });
    }

    const withinGrid = req.withinGrid !== false;
    const scopedPings = activeScopePings(targetPlanet, targetClass);
    if (scopedPings.length === 0) {
      return deepFreeze({
        found: false,
        planet: targetPlanet,
        resourceClass: targetClass,
        x: centerX,
        z: centerZ,
        concentration: 0,
        efficiency: 0,
        aboveThreshold: false,
        source: 'none',
        distanceFromCenter: 0,
        pingCount: 0,
      });
    }

    const bounds = computeBounds(centerX, centerZ, range);
    const candidates = [];

    for (let i = 0; i < scopedPings.length; i += 1) {
      const p = scopedPings[i];
      if (withinGrid && !isInsideBounds(p.x, p.z, bounds)) continue;
      const concentration = interpolateIdwConcentration(scopedPings, p.x, p.z, idwPower);
      candidates.push({
        x: p.x,
        z: p.z,
        concentration,
        source: 'ping',
        distanceFromCenter: Math.hypot(p.x - centerX, p.z - centerZ),
      });
    }

    const grid = buildGridCells(scopedPings);
    for (let i = 0; i < grid.cells.length; i += 1) {
      const cell = grid.cells[i];
      candidates.push({
        x: cell.x,
        z: cell.z,
        concentration: cell.concentration,
        source: 'grid',
        distanceFromCenter: Math.hypot(cell.x - centerX, cell.z - centerZ),
      });
    }

    if (candidates.length === 0) {
      return deepFreeze({
        found: false,
        planet: targetPlanet,
        resourceClass: targetClass,
        x: centerX,
        z: centerZ,
        concentration: 0,
        efficiency: 0,
        aboveThreshold: false,
        source: 'none',
        distanceFromCenter: 0,
        pingCount: scopedPings.length,
      });
    }

    candidates.sort((a, b) => {
      if (b.concentration !== a.concentration) return b.concentration - a.concentration;
      if (a.source !== b.source) return a.source === 'ping' ? -1 : 1;
      if (a.distanceFromCenter !== b.distanceFromCenter) return a.distanceFromCenter - b.distanceFromCenter;
      if (a.z !== b.z) return a.z - b.z;
      return a.x - b.x;
    });

    const best = candidates[0];
    const efficiency = best.concentration / 100;
    return deepFreeze({
      found: true,
      planet: targetPlanet,
      resourceClass: targetClass,
      x: best.x,
      z: best.z,
      concentration: best.concentration,
      efficiency,
      aboveThreshold: efficiency > SURVEY_THRESHOLD_MIN,
      source: best.source,
      distanceFromCenter: best.distanceFromCenter,
      pingCount: scopedPings.length,
    });
  }

  function buildTrackedScopes() {
    const counts = new Map();
    for (let i = 0; i < pings.length; i += 1) {
      const p = pings[i];
      const key = makeScopeKey(p.planet, p.resourceClass);
      const prev = counts.get(key);
      if (prev) {
        prev.pingCount += 1;
      } else {
        counts.set(key, {
          planet: p.planet,
          resourceClass: p.resourceClass,
          pingCount: 1,
        });
      }
    }
    const list = [...counts.values()];
    list.sort((a, b) => {
      if (a.planet !== b.planet) return a.planet < b.planet ? -1 : 1;
      if (a.resourceClass !== b.resourceClass) return a.resourceClass < b.resourceClass ? -1 : 1;
      return 0;
    });
    return list;
  }

  function getCooldownState() {
    return cooldownTracker.getState(SAMPLE_COOLDOWN_GROUP, { now: currentNowMs });
  }

  function setPlanet(nextPlanet) {
    if (typeof nextPlanet === 'string' && isForbiddenKey(nextPlanet.trim().toLowerCase())) {
      return fail('forbidden_key');
    }
    const normalized = normalizeScopeToken(nextPlanet, PLANET_SET);
    if (!normalized) return fail('invalid_planet');
    if (normalized !== planet) {
      planet = normalized;
      syncSurveyModel();
      emit();
    }
    return deepFreeze({ ok: true, planet });
  }

  function setResourceClass(nextClass) {
    if (typeof nextClass === 'string' && isForbiddenKey(nextClass.trim().toLowerCase())) {
      return fail('forbidden_key');
    }
    const normalized = normalizeScopeToken(nextClass, RESOURCE_CLASS_SET);
    if (!normalized) return fail('invalid_resource_class');
    if (normalized !== resourceClass) {
      resourceClass = normalized;
      syncSurveyModel();
      emit();
    }
    return deepFreeze({ ok: true, resourceClass });
  }

  function setGridRange(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input) || input <= 0) return fail('invalid_range');
      range = clamp(input, SURVEY_HEATMAP_LIMITS.minRange, SURVEY_HEATMAP_LIMITS.maxRange);
      emit();
      return deepFreeze({ ok: true, centerX, centerZ, range, gridSize, idwPower });
    }
    if (!isPlainObject(input)) return fail('invalid_grid_options');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    let nextCenterX = centerX;
    let nextCenterZ = centerZ;
    let nextRange = range;
    let nextGridSize = gridSize;
    let nextIdwPower = idwPower;

    if (input.centerX !== undefined) {
      if (typeof input.centerX !== 'number' || !Number.isFinite(input.centerX)) return fail('invalid_center_x');
      nextCenterX = clamp(input.centerX, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    }
    if (input.centerZ !== undefined) {
      if (typeof input.centerZ !== 'number' || !Number.isFinite(input.centerZ)) return fail('invalid_center_z');
      nextCenterZ = clamp(input.centerZ, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    }
    if (input.range !== undefined) {
      if (typeof input.range !== 'number' || !Number.isFinite(input.range) || input.range <= 0) {
        return fail('invalid_range');
      }
      nextRange = clamp(input.range, SURVEY_HEATMAP_LIMITS.minRange, SURVEY_HEATMAP_LIMITS.maxRange);
    }
    if (input.gridSize !== undefined) {
      if (typeof input.gridSize !== 'number' || !Number.isFinite(input.gridSize) || input.gridSize <= 0) {
        return fail('invalid_grid_size');
      }
      nextGridSize = clampInt(
        input.gridSize,
        gridSize,
        SURVEY_HEATMAP_LIMITS.minGridSize,
        SURVEY_HEATMAP_LIMITS.maxGridSize,
      );
    }
    if (input.idwPower !== undefined) {
      if (typeof input.idwPower !== 'number' || !Number.isFinite(input.idwPower) || input.idwPower <= 0) {
        return fail('invalid_idw_power');
      }
      nextIdwPower = clamp(input.idwPower, SURVEY_HEATMAP_LIMITS.minIdwPower, SURVEY_HEATMAP_LIMITS.maxIdwPower);
    }

    centerX = nextCenterX;
    centerZ = nextCenterZ;
    range = nextRange;
    gridSize = nextGridSize;
    idwPower = nextIdwPower;
    emit();
    return deepFreeze({ ok: true, centerX, centerZ, range, gridSize, idwPower });
  }

  function recordSurveyPing(input) {
    if (!isPlainObject(input)) return fail('invalid_ping');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    readClockMonotonic();
    expireOldPings();

    const targetPlanet =
      input.planet !== undefined ? normalizeScopeToken(input.planet, PLANET_SET) : planet;
    if (!targetPlanet) {
      if (typeof input.planet === 'string' && isForbiddenKey(input.planet.trim().toLowerCase())) {
        return fail('forbidden_key');
      }
      return fail('invalid_planet');
    }

    const targetClass =
      input.resourceClass !== undefined
        ? normalizeScopeToken(input.resourceClass, RESOURCE_CLASS_SET)
        : resourceClass;
    if (!targetClass) {
      if (typeof input.resourceClass === 'string' && isForbiddenKey(input.resourceClass.trim().toLowerCase())) {
        return fail('forbidden_key');
      }
      return fail('invalid_resource_class');
    }

    if (typeof input.x !== 'number' || !Number.isFinite(input.x)) return fail('invalid_x');
    if (typeof input.z !== 'number' || !Number.isFinite(input.z)) return fail('invalid_z');
    if (typeof input.concentration !== 'number' || !Number.isFinite(input.concentration)) {
      return fail('invalid_concentration');
    }
    if (
      input.concentration < SURVEY_HEATMAP_LIMITS.minConcentration ||
      input.concentration > SURVEY_HEATMAP_LIMITS.maxConcentration
    ) {
      return fail('concentration_out_of_range');
    }

    let ttlMs = defaultPingTtlMs;
    if (input.ttlMs !== undefined) {
      if (typeof input.ttlMs !== 'number' || !Number.isFinite(input.ttlMs) || input.ttlMs <= 0) {
        return fail('invalid_ttl');
      }
      ttlMs = clampInt(
        input.ttlMs,
        defaultPingTtlMs,
        SURVEY_HEATMAP_LIMITS.minPingTtlMs,
        SURVEY_HEATMAP_LIMITS.maxPingTtlMs,
      );
    }

    const x = clamp(input.x, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    const z = clamp(input.z, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    const resourceName =
      input.resourceName !== undefined
        ? sanitizeText(input.resourceName, SURVEY_HEATMAP_LIMITS.maxResourceNameLength)
        : `${targetPlanet}_${targetClass}`;

    const entry = {
      id: `ping_${nextPingId}`,
      planet: targetPlanet,
      resourceClass: targetClass,
      resourceName: resourceName || `${targetPlanet}_${targetClass}`,
      x,
      z,
      concentration: input.concentration,
      efficiency: input.concentration / 100,
      recordedAtMs: currentNowMs,
      expiresAtMs: currentNowMs + ttlMs,
    };
    nextPingId += 1;

    pings.push(entry);
    let evicted = 0;
    while (pings.length > maxPings) {
      pings.shift();
      evicted += 1;
    }

    if (targetPlanet === planet && targetClass === resourceClass) {
      syncSurveyModel();
    }
    emit();
    return deepFreeze({ ok: true, ping: entry, evictedCount: evicted, pingCount: pings.length });
  }

  function recordSampleResult(input = {}) {
    if (!isPlainObject(input)) return fail('invalid_sample');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    readClockMonotonic();
    expireOldPings();

    const currentCooldown = getCooldownState();
    if (!currentCooldown.ready) {
      return fail('cooldown_active', {
        remainingMs: currentCooldown.remainingMs,
        cooldown: currentCooldown,
      });
    }

    const targetPlanet =
      input.planet !== undefined ? normalizeScopeToken(input.planet, PLANET_SET) : planet;
    if (!targetPlanet) return fail('invalid_planet');

    const targetClass =
      input.resourceClass !== undefined
        ? normalizeScopeToken(input.resourceClass, RESOURCE_CLASS_SET)
        : resourceClass;
    if (!targetClass) return fail('invalid_resource_class');

    const scoped = activeScopePings(targetPlanet, targetClass);
    const spot = computeBestSpot({ planet: targetPlanet, resourceClass: targetClass });

    let x = spot.found ? spot.x : centerX;
    if (input.x !== undefined) {
      if (typeof input.x !== 'number' || !Number.isFinite(input.x)) return fail('invalid_x');
      x = clamp(input.x, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    }

    let z = spot.found ? spot.z : centerZ;
    if (input.z !== undefined) {
      if (typeof input.z !== 'number' || !Number.isFinite(input.z)) return fail('invalid_z');
      z = clamp(input.z, SURVEY_HEATMAP_LIMITS.minCoord, SURVEY_HEATMAP_LIMITS.maxCoord);
    }

    let concentration = interpolateIdwConcentration(scoped, x, z, idwPower);
    if (input.concentration !== undefined) {
      if (
        typeof input.concentration !== 'number' ||
        !Number.isFinite(input.concentration) ||
        input.concentration < SURVEY_HEATMAP_LIMITS.minConcentration ||
        input.concentration > SURVEY_HEATMAP_LIMITS.maxConcentration
      ) {
        return fail('invalid_concentration');
      }
      concentration = input.concentration;
    }

    const skillLevel =
      input.skillLevel !== undefined
        ? input.skillLevel
        : SURVEY_HEATMAP_DEFAULTS.skillLevel;
    const buffBonus =
      input.buffBonus !== undefined
        ? input.buffBonus
        : SURVEY_HEATMAP_DEFAULTS.buffBonus;
    const fatigue =
      input.fatigue !== undefined
        ? input.fatigue
        : SURVEY_HEATMAP_DEFAULTS.fatigue;
    const cooldownMsInput =
      input.cooldownMs !== undefined
        ? input.cooldownMs
        : defaultSampleCooldownMs;

    if (typeof skillLevel !== 'number' || !Number.isFinite(skillLevel)) return fail('invalid_skill_level');
    if (typeof buffBonus !== 'number' || !Number.isFinite(buffBonus)) return fail('invalid_buff_bonus');
    if (typeof fatigue !== 'number' || !Number.isFinite(fatigue)) return fail('invalid_fatigue');
    if (typeof cooldownMsInput !== 'number' || !Number.isFinite(cooldownMsInput) || cooldownMsInput <= 0) {
      return fail('invalid_cooldown');
    }

    const effectiveCooldownMs = clampInt(
      cooldownMsInput,
      defaultSampleCooldownMs,
      SURVEY_HEATMAP_LIMITS.minSampleCooldownMs,
      SURVEY_HEATMAP_LIMITS.maxSampleCooldownMs,
    );

    const estimate = computeYieldEstimate({
      concentration,
      skillLevel,
      buffBonus,
      fatigue,
      cooldownMs: effectiveCooldownMs,
      baseYieldPerSample: defaultBaseYieldPerSample,
    });

    let units;
    if (input.units !== undefined) {
      if (typeof input.units !== 'number' || !Number.isFinite(input.units) || input.units < 0) {
        return fail('invalid_units');
      }
      units = clampInt(input.units, 0, 0, SURVEY_HEATMAP_LIMITS.maxUnitsPerSample);
    } else {
      units = Math.round(estimate.expectedPerSample);
    }

    const success = typeof input.success === 'boolean' ? input.success : units > 0;
    const resourceName =
      input.resourceName !== undefined
        ? sanitizeText(input.resourceName, SURVEY_HEATMAP_LIMITS.maxResourceNameLength)
        : `${targetPlanet}_${targetClass}`;
    const note =
      input.note !== undefined
        ? sanitizeText(input.note, SURVEY_HEATMAP_LIMITS.maxNoteLength)
        : '';

    const entry = {
      id: `sample_${nextSampleId}`,
      planet: targetPlanet,
      resourceClass: targetClass,
      resourceName: resourceName || `${targetPlanet}_${targetClass}`,
      x,
      z,
      concentration,
      units: success ? units : 0,
      success,
      skillLevel: estimate.skillLevel,
      buffBonus: estimate.buffBonus,
      fatigue: estimate.fatigue,
      cooldownMs: effectiveCooldownMs,
      recordedAtMs: currentNowMs,
      note,
    };
    nextSampleId += 1;

    sampleLog.push(entry);
    while (sampleLog.length > maxSamples) {
      sampleLog.shift();
    }

    cooldownTracker.start(SAMPLE_COOLDOWN_GROUP, effectiveCooldownMs, { now: currentNowMs });
    const nextCooldown = getCooldownState();
    emit();
    return deepFreeze({ ok: true, entry, cooldown: nextCooldown });
  }

  function findBestSpot(targetOpts) {
    return computeBestSpot(targetOpts);
  }

  function estimateYieldPerHour(targetOpts = {}) {
    if (!isPlainObject(targetOpts)) {
      return computeYieldEstimate({
        concentration: computeBestSpot().concentration,
        cooldownMs: defaultSampleCooldownMs,
        baseYieldPerSample: defaultBaseYieldPerSample,
      });
    }
    if (hasForbiddenOwnKey(targetOpts)) return fail('forbidden_key');

    const spot = computeBestSpot();
    const concentration =
      targetOpts.concentration !== undefined ? targetOpts.concentration : spot.concentration;
    const skillLevel =
      targetOpts.skillLevel !== undefined ? targetOpts.skillLevel : SURVEY_HEATMAP_DEFAULTS.skillLevel;
    const buffBonus =
      targetOpts.buffBonus !== undefined ? targetOpts.buffBonus : SURVEY_HEATMAP_DEFAULTS.buffBonus;
    const fatigue =
      targetOpts.fatigue !== undefined ? targetOpts.fatigue : SURVEY_HEATMAP_DEFAULTS.fatigue;
    const cooldownMs =
      targetOpts.cooldownMs !== undefined ? targetOpts.cooldownMs : defaultSampleCooldownMs;
    const baseYieldPerSample =
      targetOpts.baseYieldPerSample !== undefined ? targetOpts.baseYieldPerSample : defaultBaseYieldPerSample;

    if (
      typeof concentration !== 'number' || !Number.isFinite(concentration) ||
      typeof skillLevel !== 'number' || !Number.isFinite(skillLevel) ||
      typeof buffBonus !== 'number' || !Number.isFinite(buffBonus) ||
      typeof fatigue !== 'number' || !Number.isFinite(fatigue) ||
      typeof cooldownMs !== 'number' || !Number.isFinite(cooldownMs) || cooldownMs <= 0 ||
      typeof baseYieldPerSample !== 'number' || !Number.isFinite(baseYieldPerSample) || baseYieldPerSample < 0
    ) {
      return fail('invalid_estimate_input');
    }

    return computeYieldEstimate({
      concentration,
      skillLevel,
      buffBonus,
      fatigue,
      cooldownMs,
      baseYieldPerSample,
    });
  }

  function clearPings(targetOpts) {
    if (targetOpts !== undefined && !isPlainObject(targetOpts)) return fail('invalid_clear_options');
    if (targetOpts && hasForbiddenOwnKey(targetOpts)) return fail('forbidden_key');

    const filterPlanet =
      targetOpts && targetOpts.planet !== undefined ? normalizeScopeToken(targetOpts.planet, PLANET_SET) : null;
    const filterClass =
      targetOpts && targetOpts.resourceClass !== undefined
        ? normalizeScopeToken(targetOpts.resourceClass, RESOURCE_CLASS_SET)
        : null;

    if (targetOpts && targetOpts.planet !== undefined && !filterPlanet) return fail('invalid_planet');
    if (targetOpts && targetOpts.resourceClass !== undefined && !filterClass) {
      return fail('invalid_resource_class');
    }

    const before = pings.length;
    if (!filterPlanet && !filterClass) {
      pings = [];
    } else {
      pings = pings.filter((p) => {
        if (filterPlanet && p.planet !== filterPlanet) return true;
        if (filterClass && p.resourceClass !== filterClass) return true;
        return false;
      });
    }
    const clearedCount = before - pings.length;
    syncSurveyModel();
    emit();
    return deepFreeze({ ok: true, clearedCount, pingCount: pings.length });
  }

  function tick(nowMs) {
    const prevCooldown = getCooldownState();
    const prevNow = currentNowMs;

    if (nowMs !== undefined) {
      if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
        return fail('invalid_now_ms');
      }
      if (nowMs > currentNowMs) {
        currentNowMs = nowMs;
      }
    } else {
      readClockMonotonic();
    }

    const removed = expireOldPings();
    cooldownTracker.prune(currentNowMs);
    const nextCooldown = getCooldownState();

    const changed =
      removed > 0 ||
      currentNowMs !== prevNow ||
      prevCooldown.ready !== nextCooldown.ready ||
      prevCooldown.remainingMs !== nextCooldown.remainingMs;

    if (changed) {
      emit();
    }

    return deepFreeze({
      ok: true,
      nowMs: currentNowMs,
      expiredCount: removed,
      activePingCount: pings.length,
      cooldownRemainingMs: nextCooldown.remainingMs,
    });
  }

  function getSnapshot() {
    const scoped = activeScopePings();
    const orderedPings = [...scoped].sort((a, b) => {
      if (b.recordedAtMs !== a.recordedAtMs) return b.recordedAtMs - a.recordedAtMs;
      if (a.id !== b.id) return a.id < b.id ? 1 : -1;
      return 0;
    });
    const grid = buildGridCells(scoped);
    const bestSpot = computeBestSpot();
    const cooldown = getCooldownState();
    const estimator = computeYieldEstimate({
      concentration: bestSpot.concentration,
      skillLevel: SURVEY_HEATMAP_DEFAULTS.skillLevel,
      buffBonus: SURVEY_HEATMAP_DEFAULTS.buffBonus,
      fatigue: SURVEY_HEATMAP_DEFAULTS.fatigue,
      cooldownMs: defaultSampleCooldownMs,
      baseYieldPerSample: defaultBaseYieldPerSample,
    });
    let totalSampledUnits = 0;
    for (let i = 0; i < sampleLog.length; i += 1) {
      totalSampledUnits += sampleLog[i].units;
    }

    return deepFreeze({
      nowMs: currentNowMs,
      planet,
      resourceClass,
      grid,
      pings: orderedPings.map((p) => ({ ...p })),
      allPingCount: pings.length,
      expiredCount,
      trackedScopes: buildTrackedScopes(),
      bestSpot,
      sampleLog: [...sampleLog].reverse().map((s) => ({ ...s })),
      sampleCount: sampleLog.length,
      totalSampledUnits,
      cooldown: { ...cooldown },
      estimator,
      surveyModel: buildSurveySummary(surveyModel),
      wiring: {
        wireOwner: SURVEY_WIRE_OWNER,
        economySurveyMessagePresent: SURVEY_WIRE_PRESENT,
        mediatorHudCooldownPresent: HUD_COOLDOWN_PRESENT,
      },
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
    };
  }

  function reset() {
    currentNowMs = initialNowMs;
    planet = initialPlanet;
    resourceClass = initialResourceClass;
    centerX = initialCenterX;
    centerZ = initialCenterZ;
    range = initialRange;
    gridSize = initialGridSize;
    idwPower = initialIdwPower;
    pings = [];
    sampleLog = [];
    nextPingId = 1;
    nextSampleId = 1;
    expiredCount = 0;
    surveyModel = new BazaarSurveyModel();
    cooldownTracker = new HudCooldownTracker({ clock: () => currentNowMs });
    syncSurveyModel();
    emit();
    return getSnapshot();
  }

  syncSurveyModel();

  return Object.freeze({
    setPlanet,
    setResourceClass,
    setGridRange,
    recordSurveyPing,
    recordSampleResult,
    findBestSpot,
    estimateYieldPerHour,
    clearPings,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

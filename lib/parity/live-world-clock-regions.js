// Live World Clock, Weather, Regions & Buildout Area Hitter runtime (R35).
// Pure, zero-DOM, zero-host-path, Uint8Array-only ESM wired to existing lib/parity/:
//   - environment-messages.js      (ALL 9 exports)
//   - galaxy-messages.js           (parseMessageRegionListCircleResponse, parseMessageRegionListRectResponse)
//   - tutorial-holocron-messages.js (parseGodClientSaveBuildoutArea)
//   - world-tier0.js               (EnvironmentClock, WorldSpatialIndex, ExclusionIndex)
//   - index.js                     (parseParityMessage)

import {
  ENVIRONMENT_MESSAGE_NAMES,
  ENVIRONMENT_OPCODES,
  encodeServerNowEpochTime,
  encodeServerTimeMessage,
  encodeServerWeatherMessage,
  parseEnvironmentMessage,
  parseServerNowEpochTime,
  parseServerTimeMessage,
  parseServerWeatherMessage,
} from './environment-messages.js';
import {
  parseMessageRegionListCircleResponse,
  parseMessageRegionListRectResponse,
} from './galaxy-messages.js';
import { parseGodClientSaveBuildoutArea } from './tutorial-holocron-messages.js';
import {
  EnvironmentClock,
  ExclusionIndex,
  WorldSpatialIndex,
} from './world-tier0.js';
import { parseParityMessage } from './index.js';

export const WORLD_CLOCK_ENVIRONMENT_MESSAGES = ENVIRONMENT_MESSAGE_NAMES;
export const WORLD_CLOCK_ENVIRONMENT_OPCODES = ENVIRONMENT_OPCODES;

export const DEFAULT_WEATHER_PROFILES = Object.freeze({
  0: Object.freeze({ label: 'Clear', cloud: 0.1, rain: 0.0, fog: 0.05 }),
  1: Object.freeze({ label: 'Partly Cloudy', cloud: 0.45, rain: 0.0, fog: 0.12 }),
  2: Object.freeze({ label: 'Overcast / Rain', cloud: 0.8, rain: 0.5, fog: 0.35 }),
  3: Object.freeze({ label: 'Heavy Storm', cloud: 1.0, rain: 0.95, fog: 0.65 }),
});

export const DEFAULT_MOONS = Object.freeze([
  Object.freeze({
    id: 'primary',
    name: 'Primary Moon',
    periodSeconds: 7200,
    phaseOffset: 0.15,
    inclinationRad: 0.2,
  }),
  Object.freeze({
    id: 'secondary',
    name: 'Secondary Moon',
    periodSeconds: 10800,
    phaseOffset: 0.62,
    inclinationRad: -0.35,
  }),
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_STRING_LEN = 128;
const DEFAULT_MAX_REGIONS = 512;
const DEFAULT_MAX_BUILDOUT_AREAS = 256;
const DEFAULT_MAX_BUILDOUT_ROWS_PER_AREA = 512;
const DEFAULT_QUERY_RADIUS = 128;
const TWO_PI = Math.PI * 2;
const RAD_TO_DEG = 180 / Math.PI;

const ENV_OPCODE_SET = new Set(Object.values(ENVIRONMENT_OPCODES));

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clamp01(value, fallback = 0) {
  if (!isFiniteNumber(value)) return fallback;
  return clamp(value, 0, 1);
}

function clampPositiveInt(value, fallback, maxLimit = 16384) {
  if (!Number.isInteger(value) || value <= 0) return fallback;
  return Math.min(value, maxLimit);
}

function euclidMod(value, modulus) {
  const r = value % modulus;
  return r < 0 ? r + modulus : r;
}

function sanitizeString(value, fallback = '', maxLen = MAX_STRING_LEN) {
  if (typeof value !== 'string') return fallback;
  const clean = value.slice(0, maxLen);
  return FORBIDDEN_KEYS.has(clean) ? fallback : clean;
}

function coerceSeconds(value) {
  if (typeof value === 'bigint') {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  if (isFiniteNumber(value)) return value;
  return null;
}

function coerceExactTimeString(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (isFiniteNumber(value)) return String(Math.trunc(value));
  return '0';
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
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function asUint8View(packet) {
  if (!(packet instanceof Uint8Array)) return null;
  try {
    const backing = packet.buffer;
    if (!backing || backing.detached) return null;
    return new Uint8Array(backing, packet.byteOffset, packet.byteLength);
  } catch {
    return null;
  }
}

function normalizeWind(msg) {
  if (Array.isArray(msg?.wind) && msg.wind.length === 3) {
    const [x, y, z] = msg.wind;
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)) {
      return [x, y, z];
    }
  }
  const wv = msg?.windVelocity;
  if (
    wv &&
    typeof wv === 'object' &&
    isFiniteNumber(wv.x) &&
    isFiniteNumber(wv.y) &&
    isFiniteNumber(wv.z)
  ) {
    return [wv.x, wv.y, wv.z];
  }
  return null;
}

function normalizeMoonList(rawMoons) {
  if (!Array.isArray(rawMoons) || rawMoons.length === 0) {
    return DEFAULT_MOONS.map((m) => ({ ...m }));
  }
  const out = [];
  const cap = Math.min(rawMoons.length, 8);
  for (let i = 0; i < cap; i += 1) {
    const m = rawMoons[i];
    if (!isPlainObject(m)) continue;
    const id = sanitizeString(m.id, `moon-${i}`, 32);
    const name = sanitizeString(m.name, `Moon ${i + 1}`, 64);
    const periodSeconds = isFiniteNumber(m.periodSeconds) && m.periodSeconds > 0
      ? m.periodSeconds
      : 7200;
    const phaseOffset = isFiniteNumber(m.phaseOffset)
      ? euclidMod(m.phaseOffset, 1)
      : 0;
    const inclinationRad = isFiniteNumber(m.inclinationRad)
      ? clamp(m.inclinationRad, -Math.PI / 2, Math.PI / 2)
      : 0;
    out.push({ id, name, periodSeconds, phaseOffset, inclinationRad });
  }
  return out.length > 0 ? out : DEFAULT_MOONS.map((m) => ({ ...m }));
}

function computeMoonStates(timeSeconds, moons) {
  const safeTime = isFiniteNumber(timeSeconds) ? timeSeconds : 0;
  const out = [];
  for (let i = 0; i < moons.length; i += 1) {
    const moon = moons[i];
    const orbitRatio = euclidMod(safeTime / moon.periodSeconds + moon.phaseOffset, 1);
    const angle = orbitRatio * TWO_PI;
    const x = Math.cos(angle);
    const rawY = Math.sin(angle);
    const z = Math.sin(moon.inclinationRad) * Math.cos(angle * 0.5);
    const len = Math.hypot(x, rawY, z) || 1;
    const dirX = x / len;
    const dirY = rawY / len;
    const dirZ = z / len;
    const elevation = Math.asin(clamp(dirY, -1, 1));
    const azimuth = Math.atan2(dirZ, dirX);
    const illumination = (1 - Math.cos(angle)) * 0.5;
    let phaseLabel = 'New';
    if (orbitRatio >= 0.0625 && orbitRatio < 0.1875) phaseLabel = 'Waxing Crescent';
    else if (orbitRatio >= 0.1875 && orbitRatio < 0.3125) phaseLabel = 'First Quarter';
    else if (orbitRatio >= 0.3125 && orbitRatio < 0.4375) phaseLabel = 'Waxing Gibbous';
    else if (orbitRatio >= 0.4375 && orbitRatio < 0.5625) phaseLabel = 'Full';
    else if (orbitRatio >= 0.5625 && orbitRatio < 0.6875) phaseLabel = 'Waning Gibbous';
    else if (orbitRatio >= 0.6875 && orbitRatio < 0.8125) phaseLabel = 'Last Quarter';
    else if (orbitRatio >= 0.8125 && orbitRatio < 0.9375) phaseLabel = 'Waning Crescent';

    out.push({
      id: moon.id,
      name: moon.name,
      orbitRatio,
      phaseLabel,
      illumination,
      elevation,
      elevationDeg: elevation * RAD_TO_DEG,
      azimuth,
      azimuthDeg: azimuth * RAD_TO_DEG,
      direction: [dirX, dirY, dirZ],
      visible: dirY > 0,
    });
  }
  return out;
}

function resolveDayPhase(timeRatio) {
  if (timeRatio >= 0.2 && timeRatio < 0.3) return 'dawn';
  if (timeRatio >= 0.45 && timeRatio < 0.55) return 'noon';
  if (timeRatio >= 0.3 && timeRatio < 0.7) return 'day';
  if (timeRatio >= 0.7 && timeRatio < 0.8) return 'dusk';
  return 'night';
}

function resolveWeatherProfile(index, profiles) {
  const safeIndex = Number.isInteger(index) ? index : 0;
  if (profiles && Object.hasOwn(profiles, safeIndex)) {
    const p = profiles[safeIndex];
    if (p && typeof p === 'object') {
      return {
        label: sanitizeString(p.label, `Index ${safeIndex}`, 64),
        cloud: clamp01(p.cloud, 0),
        rain: clamp01(p.rain, 0),
        fog: clamp01(p.fog, 0),
      };
    }
  }
  const fallbackKey = safeIndex >= 3 ? 3 : safeIndex <= 0 ? 0 : safeIndex;
  const base = DEFAULT_WEATHER_PROFILES[fallbackKey];
  return safeIndex > 3
    ? { ...base, label: `${base.label} (${safeIndex})` }
    : { ...base };
}

function copyWeatherProfiles(rawProfiles) {
  const out = {};
  for (const key of Object.keys(DEFAULT_WEATHER_PROFILES)) {
    out[key] = { ...DEFAULT_WEATHER_PROFILES[key] };
  }
  if (!isPlainObject(rawProfiles)) return out;
  for (const key of Object.keys(rawProfiles)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const idx = Number(key);
    if (!Number.isInteger(idx) || idx < 0 || idx > 65535) continue;
    const entry = rawProfiles[key];
    if (!isPlainObject(entry)) continue;
    out[idx] = {
      label: sanitizeString(entry.label, `Index ${idx}`, 64),
      cloud: clamp01(entry.cloud, 0),
      rain: clamp01(entry.rain, 0),
      fog: clamp01(entry.fog, 0),
    };
  }
  return out;
}

function readWeatherHeadingDeg(wind) {
  const speed2d = Math.hypot(wind[0], wind[2]);
  if (speed2d <= 0) return 0;
  const rad = Math.atan2(wind[0], wind[2]);
  return euclidMod(rad * RAD_TO_DEG, 360);
}

function buildClockAndSky(sample, moons, exactTimeSeconds) {
  const hh = String(sample.hour).padStart(2, '0');
  const mm = String(sample.minute).padStart(2, '0');
  const elevation = sample.solar.elevation;
  const azimuth = sample.solar.azimuth;
  const phase = resolveDayPhase(sample.timeRatio);
  const clockState = {
    timeSeconds: sample.timeSeconds,
    serverTimeSeconds: exactTimeSeconds,
    hasServerTime: sample.hasServerTime,
    epochSeconds: sample.epochSeconds,
    cycleSeconds: sample.cycleSeconds,
    secondsInCycle: sample.secondsInCycle,
    timeRatio: sample.timeRatio,
    locked: sample.locked,
    hour: sample.hour,
    minute: sample.minute,
    formattedTime: `${hh}:${mm}`,
    isDay: sample.isDay,
    isNight: sample.isNight,
    phase,
    renderSettings: { ...sample.renderSettings },
  };
  const skyState = {
    timeRatio: sample.timeRatio,
    phase,
    isDay: sample.isDay,
    isNight: sample.isNight,
    solar: {
      elevation,
      elevationDeg: elevation * RAD_TO_DEG,
      azimuth,
      azimuthDeg: azimuth * RAD_TO_DEG,
      direction: [...sample.solar.direction],
      intensity: sample.solar.intensity,
    },
    moons: computeMoonStates(sample.timeSeconds, moons),
    renderSettings: { ...sample.renderSettings },
  };
  return { clockState, skyState };
}

function buildWeatherState(sample, profiles) {
  const w = sample.weather;
  const profile = resolveWeatherProfile(w.index, profiles);
  return {
    index: w.index,
    previousIndex: w.previousIndex,
    label: profile.label,
    cloud: profile.cloud,
    rain: profile.rain,
    fog: profile.fog,
    transitionProgress: w.transitionProgress,
    wind: { x: w.wind[0], y: w.wind[1], z: w.wind[2] },
    windArray: [...w.wind],
    targetWind: { x: w.targetWind[0], y: w.targetWind[1], z: w.targetWind[2] },
    windSpeed: w.windSpeed,
    windDirection: [...w.windDirection],
    windHeadingDeg: readWeatherHeadingDeg(w.wind),
  };
}

function compareRegions(a, b) {
  if (a.planet !== b.planet) return a.planet.localeCompare(b.planet);
  if (a.name !== b.name) return a.name.localeCompare(b.name);
  return a.key.localeCompare(b.key);
}

function compareBuildoutAreas(a, b) {
  if (a.scene !== b.scene) return a.scene.localeCompare(b.scene);
  return a.area.localeCompare(b.area);
}

function cloneRegionRecord(record) {
  return {
    key: record.key,
    shape: record.shape,
    name: record.name,
    planet: record.planet,
    worldX: record.worldX,
    worldZ: record.worldZ,
    radius: record.radius,
    urWorldX: record.urWorldX,
    urWorldZ: record.urWorldZ,
    bounds: { ...record.bounds },
    pvp: record.pvp,
    buildable: record.buildable,
    spawnable: record.spawnable,
    mission: record.mission,
    municipal: record.municipal,
    geographical: record.geographical,
    minDifficulty: record.minDifficulty,
    maxDifficulty: record.maxDifficulty,
    exclusionKind: record.exclusionKind,
  };
}

function cloneBuildoutAreaRecord(record) {
  return {
    key: record.key,
    areaIndex: record.areaIndex,
    scene: record.scene,
    area: record.area,
    rect: [...record.rect],
    bounds: { ...record.bounds },
    serverRowCount: record.serverRowCount,
    clientRowCount: record.clientRowCount,
    truncatedServerRows: record.truncatedServerRows,
    truncatedClientRows: record.truncatedClientRows,
  };
}

function toIntOrZero(value) {
  return Number.isInteger(value) ? value : 0;
}

/**
 * Pure encoder helper wiring all 3 environment-messages.js encoders.
 * Returns a standalone Uint8Array wire packet or null on invalid input.
 */
export function encodeWorldClockPacket(msg) {
  if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) return null;
  try {
    switch (msg.type) {
      case 'ServerTimeMessage':
        return encodeServerTimeMessage(msg.timeSeconds);
      case 'ServerWeatherMessage': {
        const wind = normalizeWind(msg);
        if (!wind) return null;
        return encodeServerWeatherMessage({
          index: msg.index,
          windVelocity: { x: wind[0], y: wind[1], z: wind[2] },
        });
      }
      case 'ServerNowEpochTime':
        return encodeServerNowEpochTime(msg.epoch);
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * Create a live, deterministic World Clock, Weather, Regions & Buildout Area runtime.
 */
export function createWorldClockRegionsRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const planet = sanitizeString(options.planet ?? options.sceneName, 'tatooine', 64);
  const weatherProfiles = copyWeatherProfiles(options.weatherProfiles);
  const moons = normalizeMoonList(options.moons);

  const maxRegions = clampPositiveInt(options.maxRegions, DEFAULT_MAX_REGIONS, 4096);
  const maxBuildoutAreas = clampPositiveInt(
    options.maxBuildoutAreas,
    DEFAULT_MAX_BUILDOUT_AREAS,
    4096,
  );
  const maxBuildoutRowsPerArea = clampPositiveInt(
    options.maxBuildoutRowsPerArea,
    DEFAULT_MAX_BUILDOUT_ROWS_PER_AREA,
    4096,
  );
  const defaultQueryRadius = isFiniteNumber(options.queryRadius) && options.queryRadius >= 0
    ? Math.min(options.queryRadius, 8192)
    : DEFAULT_QUERY_RADIUS;

  const cellSize = isFiniteNumber(options.cellSize) && options.cellSize > 0
    ? options.cellSize
    : 128;

  const renderProfile = options.renderProfile === 'hd' ? 'hd' : 'historical';
  const renderOverrides = isPlainObject(options.renderOverrides) && !hasForbiddenOwnKey(options.renderOverrides)
    ? options.renderOverrides
    : {};

  const clockConfig = {
    dayCycleSeconds: isFiniteNumber(options.dayCycleSeconds) && options.dayCycleSeconds > 0
      ? options.dayCycleSeconds
      : 3600,
    lockedRatio:
      isFiniteNumber(options.lockedRatio) && options.lockedRatio >= 0 && options.lockedRatio <= 1
        ? options.lockedRatio
        : null,
    windTransitionSeconds:
      isFiniteNumber(options.windTransitionSeconds) && options.windTransitionSeconds >= 0
        ? options.windTransitionSeconds
        : 0,
    renderProfile,
    renderOverrides,
  };

  let clock = new EnvironmentClock(clockConfig);
  let exclusionIndex = new ExclusionIndex({ cellSize });
  let spatialIndex = new WorldSpatialIndex({
    cellSize,
    maxAreas: maxBuildoutAreas,
    maxNodes: Math.max(256, maxBuildoutAreas * maxBuildoutRowsPerArea),
    eviction: 'lru',
  });

  const regions = new Map();
  const buildoutAreas = new Map();
  const buildoutNodeIdsByArea = new Map();
  const listeners = new Set();

  let currentPlanet = planet;
  let serverTimeSecondsStr = '0';
  let lastNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : null;
  let nextAreaIndex = 1;
  let nextNodeSeq = 1;
  let lastQuery = null;

  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    ignoredCount: 0,
  };

  function computeSnapshot(targetNowMs = undefined) {
    let activeClock = clock;
    let projectedServerTimeStr = serverTimeSecondsStr;
    if (isFiniteNumber(targetNowMs) && lastNowMs !== null && targetNowMs > lastNowMs) {
      const deltaSeconds = (targetNowMs - lastNowMs) / 1000;
      const cloned = EnvironmentClock.fromSnapshot(clock.snapshot());
      cloned.advance(deltaSeconds);
      activeClock = cloned;
      if (clock.snapshot().hasServerTime) {
        const baseSec = coerceSeconds(serverTimeSecondsStr);
        if (baseSec !== null && Number.isFinite(baseSec + deltaSeconds)) {
          projectedServerTimeStr = String(Math.trunc(baseSec + deltaSeconds));
        }
      }
    }
    const sample = activeClock.sample();
    const { clockState, skyState } = buildClockAndSky(sample, moons, projectedServerTimeStr);
    const weatherState = buildWeatherState(sample, weatherProfiles);
    const regionList = Array.from(regions.values(), cloneRegionRecord).sort(compareRegions);
    const areaList = Array.from(buildoutAreas.values(), cloneBuildoutAreaRecord).sort(
      compareBuildoutAreas,
    );
    const spStats = spatialIndex.stats();
    const exStats = exclusionIndex.stats();
    return deepFreeze({
      planet: currentPlanet,
      clock: clockState,
      sky: skyState,
      weather: weatherState,
      regions: regionList,
      buildoutAreas: areaList,
      lastQuery: lastQuery ? structuredCloneSafe(lastQuery) : null,
      stats: {
        packetsApplied: stats.packetsApplied,
        messagesApplied: stats.messagesApplied,
        ignoredCount: stats.ignoredCount,
        regionCount: regions.size,
        buildoutAreaCount: buildoutAreas.size,
        buildoutNodeCount: spStats.nodeCount,
        exclusionShapeCount: exStats.shapeCount,
        maxRegions,
        maxBuildoutAreas,
        maxBuildoutRowsPerArea,
        lastNowMs,
      },
    });
  }

  function structuredCloneSafe(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(structuredCloneSafe);
    const out = {};
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      out[key] = structuredCloneSafe(value[key]);
    }
    return out;
  }

  function notify(precomputedSnap) {
    if (listeners.size === 0) return;
    const snap = precomputedSnap ?? computeSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function upsertRegion(msg, shape) {
    const name = sanitizeString(msg.name, '', MAX_STRING_LEN);
    const regionPlanet = sanitizeString(msg.planet, currentPlanet, 64);
    if (!name) return { ok: false, reason: 'missing-region-name' };

    const worldX = msg.worldX;
    const worldZ = msg.worldZ;
    if (!isFiniteNumber(worldX) || !isFiniteNumber(worldZ)) {
      return { ok: false, reason: 'non-finite-coords' };
    }

    const key = `${regionPlanet}:${shape}:${name}`;
    let exclusionShape;
    let bounds;
    let radius = 0;
    let urWorldX = null;
    let urWorldZ = null;

    const exclusionKind =
      msg.blocked === true || msg.exclusionKind === 'blocked'
        ? 'blocked'
        : msg.buildable === 0
          ? 'exclude'
          : 'passable';

    if (shape === 'circle') {
      if (!isFiniteNumber(msg.radius) || msg.radius < 0) {
        return { ok: false, reason: 'invalid-radius' };
      }
      radius = msg.radius;
      bounds = {
        minX: worldX - radius,
        minZ: worldZ - radius,
        maxX: worldX + radius,
        maxZ: worldZ + radius,
      };
      exclusionShape = {
        id: key,
        type: 'circle',
        x: worldX,
        z: worldZ,
        radius,
        kind: exclusionKind,
        featherDistance: 0,
      };
    } else {
      if (!isFiniteNumber(msg.urWorldX) || !isFiniteNumber(msg.urWorldZ)) {
        return { ok: false, reason: 'non-finite-rect-corner' };
      }
      urWorldX = msg.urWorldX;
      urWorldZ = msg.urWorldZ;
      radius = isFiniteNumber(msg.radius) && msg.radius >= 0 ? msg.radius : 0;
      const minX = Math.min(worldX, urWorldX);
      const maxX = Math.max(worldX, urWorldX);
      const minZ = Math.min(worldZ, urWorldZ);
      const maxZ = Math.max(worldZ, urWorldZ);
      bounds = { minX, minZ, maxX, maxZ };
      exclusionShape = {
        id: key,
        type: 'rect',
        x0: minX,
        z0: minZ,
        x1: maxX,
        z1: maxZ,
        kind: exclusionKind,
        featherDistance: 0,
      };
    }

    if (!regions.has(key) && regions.size >= maxRegions) {
      const oldestKey = regions.keys().next().value;
      regions.delete(oldestKey);
      exclusionIndex.remove(oldestKey);
    }

    try {
      exclusionIndex.add(exclusionShape);
    } catch {
      return { ok: false, reason: 'exclusion-index-error' };
    }

    const record = {
      key,
      shape,
      name,
      planet: regionPlanet,
      worldX,
      worldZ,
      radius,
      urWorldX,
      urWorldZ,
      bounds,
      pvp: toIntOrZero(msg.pvp),
      buildable: toIntOrZero(msg.buildable),
      spawnable: toIntOrZero(msg.spawnable),
      mission: toIntOrZero(msg.mission),
      municipal: toIntOrZero(msg.municipal),
      geographical: toIntOrZero(msg.geographical),
      minDifficulty: toIntOrZero(msg.minDifficulty),
      maxDifficulty: toIntOrZero(msg.maxDifficulty),
      exclusionKind,
    };

    if (regions.has(key)) regions.delete(key);
    regions.set(key, record);
    return { ok: true, key };
  }

  function removeBuildoutAreaByKey(areaKey) {
    const existing = buildoutAreas.get(areaKey);
    if (!existing) return;
    buildoutAreas.delete(areaKey);
    spatialIndex.removeArea(existing.areaIndex);
    const oldNodes = buildoutNodeIdsByArea.get(areaKey);
    if (oldNodes) {
      for (let i = 0; i < oldNodes.length; i += 1) {
        spatialIndex.removeNode(oldNodes[i]);
      }
      buildoutNodeIdsByArea.delete(areaKey);
    }
  }

  function upsertBuildoutArea(msg) {
    const scene = sanitizeString(msg.scene, currentPlanet, 64);
    const area = sanitizeString(msg.area, '', MAX_STRING_LEN);
    if (!area) return { ok: false, reason: 'missing-area-name' };

    const rawServerRows = Array.isArray(msg.serverRows) ? msg.serverRows : [];
    const rawClientRows = Array.isArray(msg.clientRows) ? msg.clientRows : [];
    const serverLimit = Math.min(rawServerRows.length, maxBuildoutRowsPerArea);
    const clientLimit = Math.min(rawClientRows.length, maxBuildoutRowsPerArea);
    const truncatedServerRows = rawServerRows.length > maxBuildoutRowsPerArea;
    const truncatedClientRows = rawClientRows.length > maxBuildoutRowsPerArea;

    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;

    const validClientNodes = [];
    for (let i = 0; i < clientLimit; i += 1) {
      const row = rawClientRows[i];
      if (!row || typeof row !== 'object' || hasForbiddenOwnKey(row)) continue;
      const pos = row.position;
      if (!pos || typeof pos !== 'object') continue;
      const px = Array.isArray(pos) ? pos[0] : pos.x;
      const py = Array.isArray(pos) ? pos[1] : pos.y;
      const pz = Array.isArray(pos) ? pos[2] : pos.z;
      if (!isFiniteNumber(px) || !isFiniteNumber(py) || !isFiniteNumber(pz)) continue;
      const radius = isFiniteNumber(row.radius) && row.radius >= 0 ? row.radius : 0;
      if (px - radius < minX) minX = px - radius;
      if (px + radius > maxX) maxX = px + radius;
      if (pz - radius < minZ) minZ = pz - radius;
      if (pz + radius > maxZ) maxZ = pz + radius;
      validClientNodes.push({
        id: nextNodeSeq++,
        rowId: toIntOrZero(row.id),
        position: [px, py, pz],
        radius,
        sharedTemplateCrc: Number.isInteger(row.sharedTemplateCrc) ? row.sharedTemplateCrc : 0,
        portalLayoutCrc: Number.isInteger(row.portalLayoutCrc) ? row.portalLayoutCrc : 0,
        cellIndex: toIntOrZero(row.cellIndex),
      });
    }

    for (let i = 0; i < serverLimit; i += 1) {
      const row = rawServerRows[i];
      if (!row || typeof row !== 'object' || hasForbiddenOwnKey(row)) continue;
      const pos = row.position;
      if (!pos || typeof pos !== 'object') continue;
      const px = Array.isArray(pos) ? pos[0] : pos.x;
      const pz = Array.isArray(pos) ? pos[2] : pos.z;
      if (!isFiniteNumber(px) || !isFiniteNumber(pz)) continue;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }

    if (
      Array.isArray(msg.rect) &&
      msg.rect.length === 4 &&
      msg.rect.every(isFiniteNumber)
    ) {
      minX = Math.min(msg.rect[0], msg.rect[2]);
      minZ = Math.min(msg.rect[1], msg.rect[3]);
      maxX = Math.max(msg.rect[0], msg.rect[2]);
      maxZ = Math.max(msg.rect[1], msg.rect[3]);
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minZ) || !Number.isFinite(maxX) || !Number.isFinite(maxZ)) {
      minX = 0;
      minZ = 0;
      maxX = 0;
      maxZ = 0;
    }

    const areaKey = `${scene}:${area}`;
    const existing = buildoutAreas.get(areaKey);
    const areaIndex = existing ? existing.areaIndex : nextAreaIndex++;

    if (existing) {
      removeBuildoutAreaByKey(areaKey);
    } else if (buildoutAreas.size >= maxBuildoutAreas) {
      const oldestKey = buildoutAreas.keys().next().value;
      removeBuildoutAreaByKey(oldestKey);
    }

    const rect = [minX, minZ, maxX, maxZ];
    const bounds = { minX, minZ, maxX, maxZ };
    const record = {
      key: areaKey,
      areaIndex,
      scene,
      area,
      rect,
      bounds,
      serverRowCount: serverLimit,
      clientRowCount: clientLimit,
      truncatedServerRows,
      truncatedClientRows,
    };

    try {
      spatialIndex.addArea({
        areaIndex,
        areaName: areaKey,
        scene,
        area,
        rect,
        serverRowCount: serverLimit,
        clientRowCount: clientLimit,
        requiredEvent: '',
      });
    } catch {
      return { ok: false, reason: 'spatial-index-error' };
    }

    const nodeIds = [];
    for (let i = 0; i < validClientNodes.length; i += 1) {
      const n = validClientNodes[i];
      const added = spatialIndex.addNode({
        id: n.id,
        parent: 0,
        position: n.position,
        radius: n.radius,
        areaKey,
        scene,
        area,
        rowId: n.rowId,
        cellIndex: n.cellIndex,
        sharedTemplateCrc: n.sharedTemplateCrc,
        portalLayoutCrc: n.portalLayoutCrc,
      });
      if (added) nodeIds.push(n.id);
    }

    buildoutAreas.set(areaKey, record);
    buildoutNodeIdsByArea.set(areaKey, nodeIds);
    return { ok: true, key: areaKey, areaIndex };
  }

  function applyMessageInternal(msg, fromPacket = false) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      stats.ignoredCount += 1;
      return { ok: false, reason: 'invalid-message' };
    }
    const type = sanitizeString(msg.type, '', 64);
    if (!type) {
      stats.ignoredCount += 1;
      return { ok: false, reason: 'missing-type' };
    }

    let result = null;
    if (type === 'ServerTimeMessage') {
      const seconds = coerceSeconds(msg.timeSeconds);
      if (seconds === null) {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'invalid-time-seconds' };
      }
      serverTimeSecondsStr = coerceExactTimeString(msg.timeSeconds);
      clock.applyServerTime({ timeSeconds: seconds });
      result = { ok: true, type };
    } else if (type === 'ServerNowEpochTime') {
      const epoch = coerceSeconds(msg.epoch);
      if (epoch === null) {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'invalid-epoch' };
      }
      clock.applyServerEpoch({ epoch });
      result = { ok: true, type };
    } else if (type === 'ServerWeatherMessage') {
      const index = msg.index;
      const wind = normalizeWind(msg);
      if (!Number.isInteger(index) || index < 0 || index > 65535 || !wind) {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'invalid-weather' };
      }
      clock.applyServerWeather({ index, wind });
      result = { ok: true, type };
    } else if (type === 'MessageRegionListCircleResponse') {
      const res = upsertRegion(msg, 'circle');
      if (!res.ok) {
        stats.ignoredCount += 1;
        return res;
      }
      result = { ok: true, type, key: res.key };
    } else if (type === 'MessageRegionListRectResponse') {
      const res = upsertRegion(msg, 'rect');
      if (!res.ok) {
        stats.ignoredCount += 1;
        return res;
      }
      result = { ok: true, type, key: res.key };
    } else if (type === 'GodClientSaveBuildoutArea') {
      const res = upsertBuildoutArea(msg);
      if (!res.ok) {
        stats.ignoredCount += 1;
        return res;
      }
      result = { ok: true, type, key: res.key, areaIndex: res.areaIndex };
    } else if (type === 'SceneChange') {
      const nextPlanet = sanitizeString(msg.planet ?? msg.sceneName, '', 64);
      if (!nextPlanet) {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'invalid-scene' };
      }
      currentPlanet = nextPlanet;
      result = { ok: true, type, planet: currentPlanet };
    } else {
      stats.ignoredCount += 1;
      return { ok: false, reason: 'unsupported-type', type };
    }

    if (fromPacket) {
      stats.packetsApplied += 1;
    } else {
      stats.messagesApplied += 1;
    }
    notify();
    return result;
  }

  function decodeEnvironmentByOpcode(bytes, cmd) {
    if (cmd === ENVIRONMENT_OPCODES.ServerTimeMessage) {
      return parseServerTimeMessage(bytes);
    }
    if (cmd === ENVIRONMENT_OPCODES.ServerWeatherMessage) {
      return parseServerWeatherMessage(bytes);
    }
    if (cmd === ENVIRONMENT_OPCODES.ServerNowEpochTime) {
      return parseServerNowEpochTime(bytes);
    }
    return parseEnvironmentMessage(bytes);
  }

  function applyPacket(packet) {
    const bytes = asUint8View(packet);
    if (!bytes || bytes.byteLength < 6) {
      stats.ignoredCount += 1;
      return { ok: false, reason: 'invalid-packet' };
    }

    let parsed;
    try {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const cmd = view.getUint32(2, true);
      if (ENV_OPCODE_SET.has(cmd)) {
        parsed = decodeEnvironmentByOpcode(bytes, cmd);
      } else {
        parsed = parseParityMessage(bytes);
      }
    } catch {
      // Fallback to explicit region/buildout decoders if parity index threw or differed.
      try {
        parsed = parseMessageRegionListCircleResponse(bytes);
      } catch {
        try {
          parsed = parseMessageRegionListRectResponse(bytes);
        } catch {
          try {
            parsed = parseGodClientSaveBuildoutArea(bytes);
          } catch {
            stats.ignoredCount += 1;
            return { ok: false, reason: 'decode-error' };
          }
        }
      }
    }

    if (!parsed) {
      stats.ignoredCount += 1;
      return { ok: false, reason: 'unknown-opcode' };
    }

    // Re-normalize environment messages via parseEnvironmentMessage guarantee
    // so both direct opcode parsers and dispatcher paths stay consistent.
    if (parsed.type === 'MessageRegionListCircleResponse') {
      try {
        parsed = parseMessageRegionListCircleResponse(bytes);
      } catch {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'decode-error' };
      }
    } else if (parsed.type === 'MessageRegionListRectResponse') {
      try {
        parsed = parseMessageRegionListRectResponse(bytes);
      } catch {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'decode-error' };
      }
    } else if (parsed.type === 'GodClientSaveBuildoutArea') {
      try {
        parsed = parseGodClientSaveBuildoutArea(bytes);
      } catch {
        stats.ignoredCount += 1;
        return { ok: false, reason: 'decode-error' };
      }
    }

    const applied = applyMessageInternal(parsed, true);
    if (!applied.ok) return applied;
    return { ok: true, type: parsed.type, message: deepFreeze(structuredCloneSafe(parsed)) };
  }

  function applyMessage(msg) {
    return applyMessageInternal(msg, false);
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return computeSnapshot();
    }
    let changed = false;
    if (lastNowMs === null) {
      lastNowMs = nowMs;
    } else if (nowMs > lastNowMs) {
      const deltaSeconds = (nowMs - lastNowMs) / 1000;
      lastNowMs = nowMs;
      clock.advance(deltaSeconds);
      if (clock.snapshot().hasServerTime) {
        const baseSec = coerceSeconds(serverTimeSecondsStr);
        if (baseSec !== null && Number.isFinite(baseSec + deltaSeconds)) {
          serverTimeSecondsStr = String(Math.trunc(baseSec + deltaSeconds));
        }
      }
      changed = true;
    }
    const snap = computeSnapshot();
    if (changed) {
      notify(snap);
    }
    return snap;
  }

  function queryPoint(x, z, queryOpts = {}) {
    if (!isFiniteNumber(x) || !isFiniteNumber(z)) {
      const invalidResult = deepFreeze({
        x: null,
        z: null,
        valid: false,
        regions: [],
        exclusion: { excluded: false, blocked: false, amount: 0, matches: [] },
        buildoutAreas: [],
        nearbyBuildoutNodes: [],
      });
      lastQuery = invalidResult;
      notify();
      return invalidResult;
    }

    const exclusion = exclusionIndex.query(x, z);
    const matchingRegions = [];
    for (let i = 0; i < exclusion.matches.length; i += 1) {
      const m = exclusion.matches[i];
      const rec = regions.get(m.id);
      if (rec) matchingRegions.push(cloneRegionRecord(rec));
    }
    matchingRegions.sort(compareRegions);

    const areasAtPoint = spatialIndex.queryAreasAt(x, z).map((area) => {
      const rec = buildoutAreas.get(area.areaName);
      return rec ? cloneBuildoutAreaRecord(rec) : {
        key: sanitizeString(area.areaName, '', MAX_STRING_LEN),
        areaIndex: area.areaIndex,
        scene: sanitizeString(area.scene, '', 64),
        area: sanitizeString(area.area, '', MAX_STRING_LEN),
        rect: Array.isArray(area.rect) ? [...area.rect] : [0, 0, 0, 0],
        bounds: { minX: 0, minZ: 0, maxX: 0, maxZ: 0 },
        serverRowCount: toIntOrZero(area.serverRowCount),
        clientRowCount: toIntOrZero(area.clientRowCount),
        truncatedServerRows: false,
        truncatedClientRows: false,
      };
    });

    const radius =
      isPlainObject(queryOpts) && isFiniteNumber(queryOpts.radius) && queryOpts.radius >= 0
        ? Math.min(queryOpts.radius, 8192)
        : defaultQueryRadius;
    const nearbyNodes = spatialIndex
      .queryRadius(x, z, radius, { sortBy: 'distance' })
      .map((node) => ({
        id: node.id,
        rowId: toIntOrZero(node.rowId),
        areaKey: sanitizeString(node.areaKey, '', MAX_STRING_LEN),
        scene: sanitizeString(node.scene, '', 64),
        area: sanitizeString(node.area, '', MAX_STRING_LEN),
        position: Array.isArray(node.position) ? [...node.position] : [0, 0, 0],
        radius: isFiniteNumber(node.radius) ? node.radius : 0,
        sharedTemplateCrc: Number.isInteger(node.sharedTemplateCrc) ? node.sharedTemplateCrc : 0,
        portalLayoutCrc: Number.isInteger(node.portalLayoutCrc) ? node.portalLayoutCrc : 0,
      }));

    const result = deepFreeze({
      x,
      z,
      valid: true,
      regions: matchingRegions,
      exclusion: {
        excluded: Boolean(exclusion.excluded),
        blocked: Boolean(exclusion.blocked),
        amount: isFiniteNumber(exclusion.amount) ? exclusion.amount : 0,
        matches: exclusion.matches.map((m) => ({
          id: m.id,
          type: m.type,
          kind: m.kind,
          amount: m.amount,
        })),
      },
      buildoutAreas: areasAtPoint,
      nearbyBuildoutNodes: nearbyNodes,
    });
    lastQuery = result;
    notify();
    return result;
  }

  function getWeather() {
    return deepFreeze(buildWeatherState(clock.sample(), weatherProfiles));
  }

  function getSkyState() {
    const sample = clock.sample();
    return deepFreeze(buildClockAndSky(sample, moons, serverTimeSecondsStr).skyState);
  }

  function listRegions() {
    const list = Array.from(regions.values(), cloneRegionRecord).sort(compareRegions);
    return deepFreeze(list);
  }

  function getSnapshot(nowMs) {
    return computeSnapshot(nowMs);
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    clock = new EnvironmentClock(clockConfig);
    exclusionIndex = new ExclusionIndex({ cellSize });
    spatialIndex = new WorldSpatialIndex({
      cellSize,
      maxAreas: maxBuildoutAreas,
      maxNodes: Math.max(256, maxBuildoutAreas * maxBuildoutRowsPerArea),
      eviction: 'lru',
    });
    regions.clear();
    buildoutAreas.clear();
    buildoutNodeIdsByArea.clear();
    currentPlanet = planet;
    serverTimeSecondsStr = '0';
    lastNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : null;
    nextAreaIndex = 1;
    nextNodeSeq = 1;
    lastQuery = null;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      ignoredCount: 0,
    };
    notify();
    return computeSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    queryPoint,
    getWeather,
    getSkyState,
    listRegions,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Live JTL Space Mining, Asteroids, Tractor Beam & Cargo Sale parity runtime.
// Reuses existing SWG parity codecs and pure state models:
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage)
//   - lib/parity/space-messages.js (SPACE_MESSAGE_OPCODES, SpaceFlightTracker, parseSpaceMessage)
//   - lib/parity/space-flight-math.js (IDENTITY_QUATERNION, computeNebulaBoundsIntersection)
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS, BASELINE_PACKAGE_IDS, parseShipObjectMessage)
//   - lib/parity/ui-mediators-space-custom.js (SpaceRadarModel)
//   - lib/parity/controller-wave2.js (CONTROLLER_WAVE2_CODES, parseSpaceMiningSellResource)
//   - lib/parity/controller-wave4.js (CONTROLLER_WAVE4_CODES, parseSpaceMiningSaleOpen)
//   - lib/parity/controller-wave7.js (CONTROLLER_WAVE7_CODES, parseServerAsteroidDebugData)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero node:* imports, zero Buffer).

import { opcode, Reader } from '../login.js';
import {
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseSpaceMessage,
} from './space-messages.js';
import {
  IDENTITY_QUATERNION,
  computeNebulaBoundsIntersection,
} from './space-flight-math.js';
import {
  SHIP_OBJECT_TAGS,
  MAP_DELTA_CMDS,
  BASELINE_PACKAGE_IDS,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import { SpaceRadarModel } from './ui-mediators-space-custom.js';
import {
  CONTROLLER_WAVE2_CODES,
  parseSpaceMiningSellResource,
} from './controller-wave2.js';
import {
  CONTROLLER_WAVE4_CODES,
  parseSpaceMiningSaleOpen,
} from './controller-wave4.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseServerAsteroidDebugData,
} from './controller-wave7.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const SPACE_MINING_CM_CODES = Object.freeze({
  CM_serverAsteroidDebugData: CONTROLLER_WAVE7_CODES.CM_serverAsteroidDebugData, // 1014
  CM_spaceMiningSaleOpen: CONTROLLER_WAVE4_CODES.CM_spaceMiningSaleOpen, // 1204
  CM_spaceMiningSaleSellResource: CONTROLLER_WAVE2_CODES.CM_spaceMiningSaleSellResource, // 1206
});

export const SPACE_MINING_RESOURCE_TYPES = Object.freeze([
  'obsidian',
  'silicate',
  'carbonaceous',
  'metallic',
  'diamond',
  'acid',
]);

const RESOURCE_TYPE_SET = new Set(SPACE_MINING_RESOURCE_TYPES);

export const SPACE_MINING_RESOURCES = Object.freeze({
  obsidian: Object.freeze({
    key: 'obsidian',
    label: 'Obsidian',
    basePrice: 18,
    massPerUnit: 2,
    baseYield: 24,
    defaultHp: 120,
    color: '#6b7280',
  }),
  silicate: Object.freeze({
    key: 'silicate',
    label: 'Silicate',
    basePrice: 12,
    massPerUnit: 1.5,
    baseYield: 30,
    defaultHp: 100,
    color: '#93c5fd',
  }),
  carbonaceous: Object.freeze({
    key: 'carbonaceous',
    label: 'Carbonaceous',
    basePrice: 10,
    massPerUnit: 1.2,
    baseYield: 32,
    defaultHp: 90,
    color: '#9ca3af',
  }),
  metallic: Object.freeze({
    key: 'metallic',
    label: 'Metallic',
    basePrice: 28,
    massPerUnit: 3,
    baseYield: 20,
    defaultHp: 160,
    color: '#f59e0b',
  }),
  diamond: Object.freeze({
    key: 'diamond',
    label: 'Diamond',
    basePrice: 75,
    massPerUnit: 0.8,
    baseYield: 12,
    defaultHp: 220,
    color: '#38bdf8',
  }),
  acid: Object.freeze({
    key: 'acid',
    label: 'Acid',
    basePrice: 42,
    massPerUnit: 1.8,
    baseYield: 18,
    defaultHp: 140,
    color: '#84cc16',
  }),
});

export const SPACE_MINING_LIMITS = Object.freeze({
  defaultMaxAsteroids: 128,
  maxAsteroidsCap: 256,
  defaultMaxChunks: 256,
  maxChunksCap: 512,
  defaultMaxStations: 32,
  maxStationsCap: 64,
  defaultMaxSales: 256,
  maxSalesCap: 512,
  defaultCargoCapacity: 1000,
  maxCargoCapacityCap: 1000000,
  defaultMaxSubscribers: 64,
  maxSubscribersCap: 256,
  defaultTractorRange: 250,
  defaultTractorDurationMs: 1500,
  defaultChunkTtlMs: 120000,
  maxPacketBytes: 1048576,
});

const DEFAULT_STATIONS = Object.freeze([
  Object.freeze({
    id: 'station_tatooine',
    name: 'Mos Eisley Orbital',
    zone: 'space_tatooine',
    priceMultiplier: 1.0,
    resourceMultipliers: Object.freeze({ silicate: 1.15, carbonaceous: 1.1 }),
  }),
  Object.freeze({
    id: 'station_corellia',
    name: 'Corellia Mining Exchange',
    zone: 'space_corellia',
    priceMultiplier: 1.1,
    resourceMultipliers: Object.freeze({ metallic: 1.25, obsidian: 1.1 }),
  }),
  Object.freeze({
    id: 'station_naboo',
    name: 'Naboo Deep Space Refinery',
    zone: 'space_naboo',
    priceMultiplier: 1.05,
    resourceMultipliers: Object.freeze({ diamond: 1.2, acid: 1.15 }),
  }),
]);

const SPACE_TRACKER_TYPES = new Set(Object.keys(SPACE_MESSAGE_OPCODES));

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteVec3(v) {
  return Boolean(v) && typeof v === 'object' && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.z);
}

function sanitizeText(input, maxLength = 64) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return '';
  }
  const raw = String(input);
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function normalizeResourceType(value) {
  if (typeof value !== 'string') return null;
  if (isForbiddenKey(value)) return null;
  const key = value.trim().toLowerCase();
  if (isForbiddenKey(key)) return null;
  if (!RESOURCE_TYPE_SET.has(key)) return null;
  return key;
}

function inferResourceTypeFromText(text) {
  if (typeof text !== 'string' || !text) return null;
  const lower = text.toLowerCase();
  for (const rType of SPACE_MINING_RESOURCE_TYPES) {
    if (lower.includes(rType)) return rType;
  }
  return null;
}

function normalizeVec3(v, fallback = { x: 0, y: 0, z: 0 }) {
  if (v === undefined || v === null) {
    return { x: fallback.x, y: fallback.y, z: fallback.z };
  }
  if (!isFiniteVec3(v)) return null;
  return { x: v.x, y: v.y, z: v.z };
}

function clampCap(value, fallback, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < 1) return fallback;
  return Math.min(n, max);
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function distance3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function computeStationQuote(station, resourceType) {
  const resDef = SPACE_MINING_RESOURCES[resourceType];
  if (!resDef || !station) return 0;
  const mult = isFiniteNumber(station.priceMultiplier) && station.priceMultiplier > 0
    ? station.priceMultiplier
    : 1.0;
  const specific = station.resourceMultipliers && Object.hasOwn(station.resourceMultipliers, resourceType)
    ? station.resourceMultipliers[resourceType]
    : 1.0;
  const rMult = isFiniteNumber(specific) && specific > 0 ? specific : 1.0;
  return Math.max(1, Math.round(resDef.basePrice * mult * rMult));
}

function normalizeStationSpec(raw, fallbackId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = raw.id !== undefined ? String(raw.id) : fallbackId;
  if (!isSafeKey(id)) return null;
  const name = sanitizeText(raw.name ?? id, 64) || id;
  const zone = sanitizeText(raw.zone ?? 'space_tatooine', 48) || 'space_tatooine';
  const priceMultiplier = raw.priceMultiplier === undefined
    ? 1.0
    : (isFiniteNumber(raw.priceMultiplier) && raw.priceMultiplier > 0 ? raw.priceMultiplier : NaN);
  if (!Number.isFinite(priceMultiplier)) return null;
  const resourceMultipliers = Object.create(null);
  if (raw.resourceMultipliers && typeof raw.resourceMultipliers === 'object' && !Array.isArray(raw.resourceMultipliers)) {
    for (const key of Object.keys(raw.resourceMultipliers)) {
      if (isForbiddenKey(key)) continue;
      const rKey = normalizeResourceType(key);
      if (!rKey) continue;
      const val = raw.resourceMultipliers[key];
      if (isFiniteNumber(val) && val > 0) {
        resourceMultipliers[rKey] = val;
      }
    }
  }
  return { id, name, zone, priceMultiplier, resourceMultipliers };
}

function sanitizePacketBytes(input) {
  if (!(input instanceof Uint8Array)) return null;
  try {
    if (input.buffer?.detached) return null;
    if (input.byteLength < 6 || input.byteLength > SPACE_MINING_LIMITS.maxPacketBytes) return null;
    return Uint8Array.from(input);
  } catch {
    return null;
  }
}

export function createSpaceMiningSalvageRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  let lastNowMs = 0;
  const clockFn = typeof options.now === 'function' ? options.now : () => lastNowMs;

  const maxAsteroids = clampCap(
    options.maxAsteroids,
    SPACE_MINING_LIMITS.defaultMaxAsteroids,
    SPACE_MINING_LIMITS.maxAsteroidsCap,
  );
  const maxChunks = clampCap(
    options.maxChunks,
    SPACE_MINING_LIMITS.defaultMaxChunks,
    SPACE_MINING_LIMITS.maxChunksCap,
  );
  const maxStations = clampCap(
    options.maxStations,
    SPACE_MINING_LIMITS.defaultMaxStations,
    SPACE_MINING_LIMITS.maxStationsCap,
  );
  const maxSales = clampCap(
    options.maxSales,
    SPACE_MINING_LIMITS.defaultMaxSales,
    SPACE_MINING_LIMITS.maxSalesCap,
  );
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    SPACE_MINING_LIMITS.defaultMaxSubscribers,
    SPACE_MINING_LIMITS.maxSubscribersCap,
  );

  const defaultCargoCap = clampCap(
    options.cargoCapacity,
    SPACE_MINING_LIMITS.defaultCargoCapacity,
    SPACE_MINING_LIMITS.maxCargoCapacityCap,
  );
  const defaultTractorRange = isFiniteNumber(options.tractorRange) && options.tractorRange > 0
    ? options.tractorRange
    : SPACE_MINING_LIMITS.defaultTractorRange;
  const defaultTractorDurationMs = isFiniteNumber(options.tractorDurationMs) && options.tractorDurationMs >= 0
    ? options.tractorDurationMs
    : SPACE_MINING_LIMITS.defaultTractorDurationMs;
  const defaultChunkTtlMs = isFiniteNumber(options.chunkTtlMs) && options.chunkTtlMs > 0
    ? options.chunkTtlMs
    : SPACE_MINING_LIMITS.defaultChunkTtlMs;
  const startingCredits = isFiniteNumber(options.startingCredits) && options.startingCredits >= 0
    ? Math.trunc(options.startingCredits)
    : 0;
  const initialShipId = typeof options.shipId === 'string' && !isForbiddenKey(options.shipId)
    ? (sanitizeText(options.shipId, 64) || 'player_ship')
    : 'player_ship';
  const initialShipPos = normalizeVec3(options.shipPosition, { x: 0, y: 0, z: 0 }) ?? { x: 0, y: 0, z: 0 };

  const radarModel = new SpaceRadarModel();
  const flightTracker = new SpaceFlightTracker();
  let shipId = initialShipId;
  let shipPosition = { ...initialShipPos };
  let shipOrientation = { ...IDENTITY_QUATERNION };
  let shipDestroyed = false;
  let inHyperspace = false;

  let cargoCapacity = defaultCargoCap;
  let cargo = new Map(); // resourceType -> units
  let cargoWireUnits = new Map(); // resourceObjectId -> { resourceType, units }
  let cargoWireMeta = new Map(); // resourceObjectId -> { resourceName, parentName }

  let tractorRange = defaultTractorRange;
  let tractorDurationMs = defaultTractorDurationMs;
  let activeTractorChunkId = null;

  let asteroids = new Map(); // astId -> asteroid record
  let chunks = new Map(); // chunkId -> chunk record
  let stations = new Map(); // stationId -> station record
  let sales = []; // bounded SpaceMiningSale ledger

  let miningSaleOpen = false;
  let miningSaleStationId = null;
  let miningSaleStationName = '';
  let credits = startingCredits;
  let totalCreditsEarned = 0;
  let totalUnitsSold = 0;

  let nextChunkSeq = 1;
  let nextSaleSeq = 1;
  let nextDebugAstSeq = 1;

  let stats = {
    packetsApplied: 0,
    packetsRejected: 0,
    messagesApplied: 0,
    asteroidsRegistered: 0,
    asteroidsFractured: 0,
    chunksSpawned: 0,
    chunksCollected: 0,
    chunksExpired: 0,
    salesCount: 0,
    lastError: null,
  };

  const subscribers = new Set();

  function readNow(explicitNow) {
    const raw = explicitNow !== undefined ? explicitNow : clockFn();
    if (!isFiniteNumber(raw)) return lastNowMs;
    if (raw < lastNowMs) return lastNowMs;
    lastNowMs = raw;
    return raw;
  }

  function seedDefaultStations() {
    stations.clear();
    const list = Array.isArray(options.stations) && options.stations.length > 0
      ? options.stations
      : DEFAULT_STATIONS;
    for (let i = 0; i < list.length && stations.size < maxStations; i += 1) {
      const normalized = normalizeStationSpec(list[i], `station_${i + 1}`);
      if (normalized) stations.set(normalized.id, normalized);
    }
    if (stations.size === 0) {
      for (const def of DEFAULT_STATIONS) {
        if (stations.size >= maxStations) break;
        stations.set(def.id, {
          id: def.id,
          name: def.name,
          zone: def.zone,
          priceMultiplier: def.priceMultiplier,
          resourceMultipliers: { ...def.resourceMultipliers },
        });
      }
    }
  }

  function getCargoUsed() {
    let total = 0;
    for (const units of cargo.values()) {
      total += units;
    }
    return total;
  }

  function getReservedCargoUnits() {
    let reserved = 0;
    for (const rec of chunks.values()) {
      if (rec.status === 'tractoring' && Number.isSafeInteger(rec.units) && rec.units > 0) {
        reserved += rec.units;
      }
    }
    return reserved;
  }

  function normalizeWireCargoQty(rawValue) {
    if (!isFiniteNumber(rawValue) || rawValue <= 0) return 0;
    const truncated = Math.trunc(rawValue);
    if (!Number.isSafeInteger(truncated) || truncated <= 0) return 0;
    return Math.min(SPACE_MINING_LIMITS.maxCargoCapacityCap, truncated);
  }

  function getCargoMass() {
    let total = 0;
    for (const [rType, units] of cargo.entries()) {
      const def = SPACE_MINING_RESOURCES[rType];
      if (def) total += units * def.massPerUnit;
    }
    return Math.round(total * 100) / 100;
  }

  function recordError(code) {
    stats.lastError = code;
  }

  function pushSale(entry) {
    sales.push(entry);
    if (sales.length > maxSales) {
      sales.shift();
    }
    stats.salesCount += 1;
  }

  function makeChunkRecord(resourceType, units, position, nowMs) {
    if (chunks.size >= maxChunks) {
      // Evict oldest terminal chunk first.
      let evicted = false;
      for (const [id, rec] of chunks.entries()) {
        if (rec.status === 'collected' || rec.status === 'expired') {
          chunks.delete(id);
          evicted = true;
          break;
        }
      }
      if (!evicted) return null;
    }
    const def = SPACE_MINING_RESOURCES[resourceType];
    const id = `chunk_${nextChunkSeq}`;
    nextChunkSeq += 1;
    const rec = {
      id,
      resourceType,
      units,
      mass: Math.round(units * def.massPerUnit * 100) / 100,
      position: { x: position.x, y: position.y, z: position.z },
      status: 'floating',
      spawnedAtMs: nowMs,
      expiresAtMs: nowMs + defaultChunkTtlMs,
      tractorStartedAtMs: null,
      tractorCompleteAtMs: null,
      tractorDurationMs,
      tractorShipId: null,
    };
    chunks.set(id, rec);
    stats.chunksSpawned += 1;
    return rec;
  }

  function sweepState(nowMs) {
    let changed = false;
    for (const rec of chunks.values()) {
      if (rec.status === 'tractoring' && rec.tractorCompleteAtMs !== null && nowMs >= rec.tractorCompleteAtMs) {
        const used = getCargoUsed();
        if (used + rec.units <= cargoCapacity) {
          cargo.set(rec.resourceType, (cargo.get(rec.resourceType) ?? 0) + rec.units);
          rec.status = 'collected';
          rec.tractorCompleteAtMs = null;
          stats.chunksCollected += 1;
          if (activeTractorChunkId === rec.id) activeTractorChunkId = null;
          changed = true;
        } else {
          rec.status = 'floating';
          rec.tractorStartedAtMs = null;
          rec.tractorCompleteAtMs = null;
          rec.tractorShipId = null;
          if (activeTractorChunkId === rec.id) activeTractorChunkId = null;
          recordError('cargo_full');
          changed = true;
        }
      } else if (rec.status === 'floating' && nowMs >= rec.expiresAtMs) {
        rec.status = 'expired';
        stats.chunksExpired += 1;
        changed = true;
      }
    }
    return changed;
  }

  function buildSnapshot(nowMs) {
    const used = getCargoUsed();
    const ratio = cargoCapacity > 0 ? Math.min(1, Math.max(0, used / cargoCapacity)) : 0;
    const activeChunk = activeTractorChunkId ? chunks.get(activeTractorChunkId) ?? null : null;
    const activeRemainingMs = activeChunk && activeChunk.status === 'tractoring' && activeChunk.tractorCompleteAtMs !== null
      ? Math.max(0, activeChunk.tractorCompleteAtMs - nowMs)
      : 0;
    const activeProgress = activeChunk && activeChunk.status === 'tractoring' && activeChunk.tractorDurationMs > 0
      ? Math.min(1, Math.max(0, (nowMs - activeChunk.tractorStartedAtMs) / activeChunk.tractorDurationMs))
      : 0;

    const asteroidList = [];
    for (const ast of asteroids.values()) {
      const dist = distance3(shipPosition, ast.position);
      const blipClass = radarModel.classifyBlip({ isAsteroid: true });
      asteroidList.push({
        id: ast.id,
        name: ast.name,
        resourceType: ast.resourceType,
        hp: ast.hp,
        maxHp: ast.maxHp,
        hpRatio: ast.maxHp > 0 ? Math.min(1, Math.max(0, ast.hp / ast.maxHp)) : 0,
        radius: ast.radius,
        position: { x: ast.position.x, y: ast.position.y, z: ast.position.z },
        distance: Math.round(dist * 100) / 100,
        zone: ast.zone,
        remainingOre: ast.remainingOre,
        totalOre: ast.totalOre,
        fractured: ast.fractured,
        chunksSpawned: ast.chunksSpawned,
        blipClass,
        registeredAtMs: ast.registeredAtMs,
      });
    }

    const chunkList = [];
    for (const rec of chunks.values()) {
      const dist = distance3(shipPosition, rec.position);
      const tRemaining = rec.status === 'tractoring' && rec.tractorCompleteAtMs !== null
        ? Math.max(0, rec.tractorCompleteAtMs - nowMs)
        : 0;
      const tProgress = rec.status === 'tractoring' && rec.tractorDurationMs > 0
        ? Math.min(1, Math.max(0, (nowMs - rec.tractorStartedAtMs) / rec.tractorDurationMs))
        : (rec.status === 'collected' ? 1 : 0);
      chunkList.push({
        id: rec.id,
        resourceType: rec.resourceType,
        units: rec.units,
        mass: rec.mass,
        position: { x: rec.position.x, y: rec.position.y, z: rec.position.z },
        distance: Math.round(dist * 100) / 100,
        inRange: dist <= tractorRange,
        status: rec.status,
        spawnedAtMs: rec.spawnedAtMs,
        remainingTtlMs: rec.status === 'floating' ? Math.max(0, rec.expiresAtMs - nowMs) : 0,
        tractorProgress: tProgress,
        tractorRemainingMs: tRemaining,
      });
    }

    const cargoItems = [];
    for (const rType of SPACE_MINING_RESOURCE_TYPES) {
      const units = cargo.get(rType) ?? 0;
      if (units <= 0) continue;
      const def = SPACE_MINING_RESOURCES[rType];
      cargoItems.push({
        resourceType: rType,
        label: def.label,
        units,
        mass: Math.round(units * def.massPerUnit * 100) / 100,
        basePrice: def.basePrice,
      });
    }

    const stationList = [];
    for (const st of stations.values()) {
      const quotes = {};
      for (const rType of SPACE_MINING_RESOURCE_TYPES) {
        quotes[rType] = computeStationQuote(st, rType);
      }
      stationList.push({
        id: st.id,
        name: st.name,
        zone: st.zone,
        priceMultiplier: st.priceMultiplier,
        open: miningSaleOpen && miningSaleStationId === st.id,
        blipClass: radarModel.classifyBlip({ isStation: true }),
        quotes,
      });
    }

    const salesCopy = sales.map((s) => ({
      id: s.id,
      type: s.type,
      stationId: s.stationId,
      stationName: s.stationName,
      resourceType: s.resourceType,
      units: s.units,
      unitPrice: s.unitPrice,
      totalCredits: s.totalCredits,
      timestampMs: s.timestampMs,
      source: s.source,
    }));

    return deepFreeze({
      nowMs,
      ship: {
        shipId,
        position: { x: shipPosition.x, y: shipPosition.y, z: shipPosition.z },
        orientation: {
          w: shipOrientation.w,
          x: shipOrientation.x,
          y: shipOrientation.y,
          z: shipOrientation.z,
        },
        destroyed: shipDestroyed,
        inHyperspace,
      },
      cargo: {
        used,
        capacity: cargoCapacity,
        remaining: Math.max(0, cargoCapacity - used),
        ratio,
        mass: getCargoMass(),
        items: cargoItems,
      },
      tractor: {
        range: tractorRange,
        durationMs: tractorDurationMs,
        activeChunkId: activeTractorChunkId,
        activeRemainingMs,
        activeProgress,
      },
      asteroids: asteroidList,
      chunks: chunkList,
      stations: stationList,
      miningSale: {
        open: miningSaleOpen,
        stationId: miningSaleStationId,
        stationName: miningSaleStationName,
        credits,
        totalCreditsEarned,
        totalUnitsSold,
        sales: salesCopy,
      },
      resources: SPACE_MINING_RESOURCES,
      stats: { ...stats },
    });
  }

  function emit(nowMs) {
    const snap = buildSnapshot(nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not break runtime updates.
      }
    }
    return snap;
  }

  function registerAsteroidInternal(raw, nowMs) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail('invalid_asteroid', 'Asteroid must be an object.');
    }
    if (typeof raw.id !== 'string' || !isSafeKey(raw.id)) {
      return fail('invalid_asteroid_id', 'Asteroid id must be a safe key.');
    }
    const resourceType = normalizeResourceType(raw.resourceType ?? raw.resource);
    if (!resourceType) {
      return fail('invalid_resource_type', 'Unsupported asteroid resource type.');
    }
    const def = SPACE_MINING_RESOURCES[resourceType];
    const maxHp = raw.maxHp !== undefined ? raw.maxHp : (raw.hp !== undefined ? raw.hp : def.defaultHp);
    if (!isFiniteNumber(maxHp) || maxHp <= 0) {
      return fail('invalid_hp', 'Asteroid maxHp must be a positive finite number.');
    }
    const hp = raw.hp !== undefined ? raw.hp : maxHp;
    if (!isFiniteNumber(hp) || hp < 0 || hp > maxHp) {
      return fail('invalid_hp', 'Asteroid hp must be a finite number in [0, maxHp].');
    }
    const radius = raw.radius !== undefined ? raw.radius : 20;
    if (!isFiniteNumber(radius) || radius <= 0) {
      return fail('invalid_radius', 'Asteroid radius must be a positive finite number.');
    }
    const position = normalizeVec3(raw.position, { x: 0, y: 0, z: 0 });
    if (!position) {
      return fail('invalid_position', 'Asteroid position must have finite x, y, z coordinates.');
    }
    const totalOre = raw.totalOre !== undefined ? raw.totalOre : def.baseYield;
    if (!isFiniteNumber(totalOre) || totalOre <= 0) {
      return fail('invalid_ore', 'Asteroid totalOre must be a positive finite number.');
    }
    const oreInt = Math.max(1, Math.trunc(totalOre));

    if (!asteroids.has(raw.id) && asteroids.size >= maxAsteroids) {
      // Evict oldest fractured asteroid if possible.
      let evicted = false;
      for (const [id, ast] of asteroids.entries()) {
        if (ast.fractured) {
          asteroids.delete(id);
          evicted = true;
          break;
        }
      }
      if (!evicted) {
        return fail('asteroid_cap_reached', 'Maximum asteroid cap reached.');
      }
    }

    const name = sanitizeText(raw.name ?? `${def.label} Asteroid`, 64) || `${def.label} Asteroid`;
    const zone = sanitizeText(raw.zone ?? 'space_tatooine', 48) || 'space_tatooine';
    const rec = {
      id: raw.id,
      name,
      resourceType,
      hp,
      maxHp,
      radius,
      position,
      zone,
      totalOre: oreInt,
      remainingOre: raw.remainingOre !== undefined && isFiniteNumber(raw.remainingOre)
        ? Math.max(0, Math.min(oreInt, Math.trunc(raw.remainingOre)))
        : oreInt,
      fractured: hp <= 0,
      chunksSpawned: 0,
      registeredAtMs: nowMs,
    };
    asteroids.set(rec.id, rec);
    stats.asteroidsRegistered += 1;
    const snap = emit(nowMs);
    return deepFreeze({ ok: true, asteroidId: rec.id, asteroid: snap.asteroids.find((a) => a.id === rec.id) ?? null });
  }

  function applyShipCargoBaseline(msg) {
    const fields = msg.fields;
    if (!fields || typeof fields !== 'object') return false;
    let changed = false;

    if (msg.packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER) {
      if (isFiniteNumber(fields.cargoHoldContentsMaximum) && fields.cargoHoldContentsMaximum >= 0) {
        cargoCapacity = Math.min(
          SPACE_MINING_LIMITS.maxCargoCapacityCap,
          Math.max(0, Math.trunc(fields.cargoHoldContentsMaximum)),
        );
        changed = true;
      }
      if (fields.cargoHoldContents && Array.isArray(fields.cargoHoldContents.entries)) {
        cargoWireUnits.clear();
        for (const entry of fields.cargoHoldContents.entries) {
          if (!entry || typeof entry !== 'object') continue;
          const id = String(entry.key ?? '');
          if (!id || isForbiddenKey(id)) continue;
          const qty = normalizeWireCargoQty(entry.value);
          if (qty <= 0) continue;
          const meta = cargoWireMeta.get(id);
          const inferred = inferResourceTypeFromText(meta?.parentName)
            ?? inferResourceTypeFromText(meta?.resourceName)
            ?? 'obsidian';
          cargoWireUnits.set(id, { resourceType: inferred, units: qty });
        }
        syncWireCargoMap();
        changed = true;
      } else if (isFiniteNumber(fields.cargoHoldContentsCurrent) && fields.cargoHoldContentsCurrent >= 0) {
        changed = true;
      }
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP) {
      if (fields.cargoHoldContentsResourceTypeInfo && Array.isArray(fields.cargoHoldContentsResourceTypeInfo.entries)) {
        cargoWireMeta.clear();
        for (const entry of fields.cargoHoldContentsResourceTypeInfo.entries) {
          const id = String(entry.key ?? '');
          if (!id || isForbiddenKey(id)) continue;
          const pair = entry.value;
          const resourceName = typeof pair?.first === 'string' ? sanitizeText(pair.first, 64) : '';
          const parentName = typeof pair?.second === 'string' ? sanitizeText(pair.second, 64) : '';
          cargoWireMeta.set(id, { resourceName, parentName });
          const existing = cargoWireUnits.get(id);
          if (existing) {
            const inferred = inferResourceTypeFromText(parentName)
              ?? inferResourceTypeFromText(resourceName)
              ?? existing.resourceType;
            existing.resourceType = inferred;
          }
        }
        syncWireCargoMap();
        changed = true;
      }
    }

    if (msg.target !== undefined && msg.target !== null) {
      const targetStr = String(msg.target);
      if (targetStr && !isForbiddenKey(targetStr)) {
        shipId = targetStr;
        changed = true;
      }
    }
    return changed;
  }

  function applyShipCargoDelta(msg) {
    if (!Array.isArray(msg.updates)) return false;
    let changed = false;
    for (const upd of msg.updates) {
      if (!upd || typeof upd !== 'object') continue;
      if (msg.packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER) {
        if (upd.name === 'cargoHoldContentsMaximum' && isFiniteNumber(upd.value) && upd.value >= 0) {
          cargoCapacity = Math.min(
            SPACE_MINING_LIMITS.maxCargoCapacityCap,
            Math.max(0, Math.trunc(upd.value)),
          );
          changed = true;
        } else if (upd.name === 'cargoHoldContents' && Array.isArray(upd.value?.entries)) {
          cargoWireUnits.clear();
          for (const entry of upd.value.entries) {
            if (!entry || typeof entry !== 'object') continue;
            const id = String(entry.key ?? '');
            if (!id || isForbiddenKey(id)) continue;
            const qty = normalizeWireCargoQty(entry.value);
            if (qty <= 0) continue;
            const meta = cargoWireMeta.get(id);
            const inferred = inferResourceTypeFromText(meta?.parentName)
              ?? inferResourceTypeFromText(meta?.resourceName)
              ?? 'obsidian';
            cargoWireUnits.set(id, { resourceType: inferred, units: qty });
          }
          syncWireCargoMap();
          changed = true;
        }
      } else if (msg.packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP) {
        if (upd.name === 'cargoHoldContentsResourceTypeInfo' && Array.isArray(upd.value?.commands)) {
          for (const cmd of upd.value.commands) {
            const id = String(cmd.key ?? '');
            if (!id || isForbiddenKey(id)) continue;
            if (cmd.cmd === MAP_DELTA_CMDS.ERASE) {
              cargoWireMeta.delete(id);
            } else {
              const pair = cmd.value;
              const resourceName = typeof pair?.first === 'string' ? sanitizeText(pair.first, 64) : '';
              const parentName = typeof pair?.second === 'string' ? sanitizeText(pair.second, 64) : '';
              cargoWireMeta.set(id, { resourceName, parentName });
              const existing = cargoWireUnits.get(id);
              if (existing) {
                existing.resourceType = inferResourceTypeFromText(parentName)
                  ?? inferResourceTypeFromText(resourceName)
                  ?? existing.resourceType;
              }
            }
          }
          syncWireCargoMap();
          changed = true;
        }
      }
    }
    return changed;
  }

  function syncWireCargoMap() {
    cargo.clear();
    let total = 0;
    for (const rec of cargoWireUnits.values()) {
      if (!Number.isSafeInteger(rec.units) || rec.units <= 0) continue;
      const remaining = Math.max(0, SPACE_MINING_LIMITS.maxCargoCapacityCap - total);
      if (remaining <= 0) break;
      const clampedUnits = Math.min(rec.units, remaining);
      const next = (cargo.get(rec.resourceType) ?? 0) + clampedUnits;
      if (!Number.isSafeInteger(next)) continue;
      cargo.set(rec.resourceType, Math.min(SPACE_MINING_LIMITS.maxCargoCapacityCap, next));
      total += clampedUnits;
    }
  }

  function applyMiningSaleOpen(payload, nowMs) {
    const rawId = payload?.id !== undefined && payload?.id !== null ? String(payload.id) : '';
    const stationId = rawId && isSafeKey(rawId) ? rawId : `station_${rawId.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'wire'}`;
    if (isForbiddenKey(stationId)) return fail('invalid_station', 'Forbidden station id.');
    const stationName = sanitizeText(payload?.text ?? stationId, 64) || stationId;
    miningSaleOpen = true;
    miningSaleStationId = stationId;
    miningSaleStationName = stationName;
    if (!stations.has(stationId) && stations.size < maxStations) {
      stations.set(stationId, {
        id: stationId,
        name: stationName,
        zone: 'space_tatooine',
        priceMultiplier: 1.0,
        resourceMultipliers: Object.create(null),
      });
    } else if (stations.has(stationId)) {
      const existing = stations.get(stationId);
      existing.name = stationName;
    }
    stats.messagesApplied += 1;
    emit(nowMs);
    return deepFreeze({ ok: true, type: 'CM_spaceMiningSaleOpen', stationId, stationName });
  }

  function applyMiningSaleSellResource(payload, nowMs) {
    const rawStationId = payload?.spaceStationId !== undefined ? String(payload.spaceStationId) : '';
    const amount = payload?.amount;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > SPACE_MINING_LIMITS.maxCargoCapacityCap) {
      recordError('invalid_units');
      return fail('invalid_units', `Sale amount must be a positive safe integer <= ${SPACE_MINING_LIMITS.maxCargoCapacityCap}.`);
    }
    const station = stations.get(rawStationId)
      ?? (miningSaleStationId ? stations.get(miningSaleStationId) : null)
      ?? null;
    const rawResourceId = payload?.resourceId !== undefined && payload?.resourceId !== null ? String(payload.resourceId) : '';
    const wireEntry = rawResourceId && !isForbiddenKey(rawResourceId) ? cargoWireUnits.get(rawResourceId) : null;
    const resourceType = normalizeResourceType(payload?.resourceType)
      ?? wireEntry?.resourceType
      ?? inferResourceTypeFromText(rawResourceId)
      ?? 'obsidian';
    const available = cargo.get(resourceType) ?? 0;
    if (available < amount) {
      recordError('insufficient_cargo');
      return fail('insufficient_cargo', `Insufficient ${resourceType} cargo (${available} available, ${amount} requested).`, {
        available,
        requested: amount,
      });
    }
    const unitPrice = station ? computeStationQuote(station, resourceType) : SPACE_MINING_RESOURCES[resourceType].basePrice;
    const totalCredits = unitPrice * amount;
    if (!Number.isSafeInteger(totalCredits) || totalCredits < 0) {
      recordError('credit_overflow');
      return fail('credit_overflow', 'Sale total credits exceeds safe integer limit.');
    }
    if (
      !Number.isSafeInteger(credits + totalCredits)
      || !Number.isSafeInteger(totalCreditsEarned + totalCredits)
      || !Number.isSafeInteger(totalUnitsSold + amount)
    ) {
      recordError('credit_overflow');
      return fail('credit_overflow', 'Account credit or sales total would exceed safe integer limit.');
    }
    let toDeductWire = amount;
    if (wireEntry) {
      const take = Math.min(wireEntry.units, toDeductWire);
      const remWire = wireEntry.units - take;
      if (remWire <= 0) cargoWireUnits.delete(rawResourceId);
      else wireEntry.units = remWire;
      toDeductWire -= take;
    }
    if (toDeductWire > 0) {
      for (const [id, rec] of cargoWireUnits.entries()) {
        if (toDeductWire <= 0) break;
        if (rec.resourceType !== resourceType) continue;
        const take = Math.min(rec.units, toDeductWire);
        const remWire = rec.units - take;
        if (remWire <= 0) cargoWireUnits.delete(id);
        else rec.units = remWire;
        toDeductWire -= take;
      }
    }
    const remaining = available - amount;
    if (remaining <= 0) cargo.delete(resourceType);
    else cargo.set(resourceType, remaining);
    const sale = {
      id: `sale_${nextSaleSeq}`,
      type: 'SpaceMiningSale',
      stationId: rawStationId || (station?.id ?? 'unknown'),
      stationName: station?.name ?? sanitizeText(rawStationId || 'Mining Station', 64),
      resourceType,
      units: amount,
      unitPrice,
      totalCredits,
      timestampMs: nowMs,
      source: 'wire',
    };
    nextSaleSeq += 1;
    pushSale(sale);
    credits += totalCredits;
    totalCreditsEarned += totalCredits;
    totalUnitsSold += amount;
    stats.messagesApplied += 1;
    emit(nowMs);
    return deepFreeze({ ok: true, type: 'CM_spaceMiningSaleSellResource', sale });
  }

  function applyServerAsteroidSpheres(payload, nowMs) {
    if (!Array.isArray(payload?.spheres)) return fail('invalid_spheres', 'Missing spheres array.');
    let added = 0;
    for (let i = 0; i < payload.spheres.length; i += 1) {
      const s = payload.spheres[i];
      if (!s || !isFiniteVec3(s.center) || !isFiniteNumber(s.radius) || s.radius <= 0) continue;
      if (asteroids.size >= maxAsteroids) break;
      const rType = SPACE_MINING_RESOURCE_TYPES[(nextDebugAstSeq - 1) % SPACE_MINING_RESOURCE_TYPES.length];
      const id = `ast_srv_${nextDebugAstSeq}`;
      nextDebugAstSeq += 1;
      const res = registerAsteroidInternal({
        id,
        name: `${SPACE_MINING_RESOURCES[rType].label} Cluster`,
        resourceType: rType,
        radius: s.radius,
        position: { x: s.center.x, y: s.center.y, z: s.center.z },
      }, nowMs);
      if (res.ok) added += 1;
    }
    stats.messagesApplied += 1;
    return deepFreeze({ ok: true, type: 'CM_serverAsteroidDebugData', added });
  }

  function applyMessageInternal(msg, nowMs) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return fail('invalid_message', 'Message must be a non-null object.');
    }
    const msgType = typeof msg.type === 'string' ? msg.type : '';
    if (isForbiddenKey(msgType)) {
      return fail('invalid_message', 'Forbidden message type.');
    }

    // 1. Space flight wire messages
    if (SPACE_TRACKER_TYPES.has(msgType)) {
      const applied = flightTracker.apply(msg);
      if (!applied) return fail('ignored', `Message ${msgType} ignored by flight tracker.`);
      if (msgType === 'ShipUpdateTransformMessage' || msgType === 'ShipUpdateTransformCollisionMessage') {
        const pos = msg.transform?.position;
        if (isFiniteVec3(pos)) {
          shipPosition = { x: pos.x, y: pos.y, z: pos.z };
        }
        const rot = msg.transform?.rotation;
        if (rot && isFiniteNumber(rot.w) && isFiniteNumber(rot.x) && isFiniteNumber(rot.y) && isFiniteNumber(rot.z)) {
          shipOrientation = { w: rot.w, x: rot.x, y: rot.y, z: rot.z };
        }
      } else if (msgType === 'DestroyShipMessage') {
        shipDestroyed = true;
      } else if (msgType === 'HyperspaceMessage') {
        inHyperspace = true;
      }
      stats.messagesApplied += 1;
      emit(nowMs);
      return deepFreeze({ ok: true, type: msgType });
    }

    // 2. SHIP Baselines / Deltas
    if (msg.objectType === 'SHIP' || msg.wireTag === SHIP_OBJECT_TAGS.SHIP) {
      if (msgType === 'BaselinesMessage' && msg.decoded !== false) {
        const ok = applyShipCargoBaseline(msg);
        if (ok) {
          stats.messagesApplied += 1;
          emit(nowMs);
          return deepFreeze({ ok: true, type: 'BaselinesMessage', objectType: 'SHIP' });
        }
        return fail('ignored', 'SHIP baseline carried no cargo fields.');
      }
      if (msgType === 'DeltasMessage' && msg.decoded !== false) {
        const ok = applyShipCargoDelta(msg);
        if (ok) {
          stats.messagesApplied += 1;
          emit(nowMs);
          return deepFreeze({ ok: true, type: 'DeltasMessage', objectType: 'SHIP' });
        }
        return fail('ignored', 'SHIP delta carried no cargo fields.');
      }
    }

    // 3. Space Mining ObjController payloads
    if (msgType === 'CM_spaceMiningSaleOpen' || msg.code === SPACE_MINING_CM_CODES.CM_spaceMiningSaleOpen) {
      return applyMiningSaleOpen(msg.payload ?? msg, nowMs);
    }
    if (msgType === 'CM_spaceMiningSaleSellResource' || msg.code === SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource) {
      return applyMiningSaleSellResource(msg.payload ?? msg, nowMs);
    }
    if (msgType === 'CM_serverAsteroidDebugData' || msg.code === SPACE_MINING_CM_CODES.CM_serverAsteroidDebugData) {
      return applyServerAsteroidSpheres(msg.payload ?? msg, nowMs);
    }
    if (msgType === 'SpaceMiningSale') {
      return applyMiningSaleSellResource({
        spaceStationId: msg.stationId ?? msg.spaceStationId,
        resourceId: msg.resourceId ?? msg.resourceType,
        resourceType: msg.resourceType,
        amount: msg.units ?? msg.amount,
      }, nowMs);
    }

    return fail('unsupported_message', `Unsupported message type: ${msgType || 'unknown'}.`);
  }

  function applyPacket(bytes) {
    const safeBytes = sanitizePacketBytes(bytes);
    if (!safeBytes) {
      stats.packetsRejected += 1;
      recordError('protocol');
      return fail('protocol', 'Invalid or oversized packet buffer.');
    }
    const nowMs = readNow();
    try {
      const peek = new Reader(safeBytes);
      const memberCount = peek.u16();
      const cmd = peek.u32();

      // ObjControllerMessage envelope handling (CM_spaceMiningSaleOpen/SellResource, CM_serverAsteroidDebugData)
      if (cmd === OPCODE_OBJ_CONTROLLER) {
        if (memberCount !== 5 || safeBytes.byteLength < 26) {
          stats.packetsRejected += 1;
          recordError('protocol');
          return fail('protocol', 'Malformed ObjControllerMessage header.');
        }
        peek.u32(); // flags
        const code = peek.int();
        peek.id(); // target
        peek.float(); // value
        const remaining = safeBytes.subarray(peek.pos);
        if (code === SPACE_MINING_CM_CODES.CM_spaceMiningSaleOpen) {
          const parsed = parseSpaceMiningSaleOpen(remaining);
          const res = applyMiningSaleOpen(parsed, nowMs);
          if (res.ok) stats.packetsApplied += 1;
          else stats.packetsRejected += 1;
          return res;
        }
        if (code === SPACE_MINING_CM_CODES.CM_spaceMiningSaleSellResource) {
          const parsed = parseSpaceMiningSellResource(remaining);
          const res = applyMiningSaleSellResource(parsed, nowMs);
          if (res.ok) stats.packetsApplied += 1;
          else stats.packetsRejected += 1;
          return res;
        }
        if (code === SPACE_MINING_CM_CODES.CM_serverAsteroidDebugData) {
          const parsed = parseServerAsteroidDebugData(remaining);
          const res = applyServerAsteroidSpheres(parsed, nowMs);
          if (res.ok) stats.packetsApplied += 1;
          else stats.packetsRejected += 1;
          return res;
        }
        stats.packetsRejected += 1;
        return fail('unsupported_cm', `Unsupported ObjController code: ${code}.`);
      }

      // BaselinesMessage / DeltasMessage (SHIP cargo hold)
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        const parsed = parseShipObjectMessage(safeBytes) ?? parseParityObjectMessage(safeBytes);
        if (!parsed) {
          stats.packetsRejected += 1;
          return fail('unsupported_object', 'Unsupported object message.');
        }
        const res = applyMessageInternal(parsed, nowMs);
        if (res.ok) stats.packetsApplied += 1;
        else stats.packetsRejected += 1;
        return res;
      }

      // Space flight messages
      const parsed = parseSpaceMessage(safeBytes) ?? parseParityMessage(safeBytes);
      if (!parsed) {
        stats.packetsRejected += 1;
        return fail('unsupported_packet', 'Unrecognized packet opcode.');
      }
      const res = applyMessageInternal(parsed, nowMs);
      if (res.ok) stats.packetsApplied += 1;
      else stats.packetsRejected += 1;
      return res;
    } catch {
      stats.packetsRejected += 1;
      recordError('protocol');
      return fail('protocol', 'Failed to decode packet.');
    }
  }

  function applyMessage(msg) {
    const nowMs = readNow();
    return applyMessageInternal(msg, nowMs);
  }

  function registerAsteroid(ast) {
    const nowMs = readNow();
    return registerAsteroidInternal(ast, nowMs);
  }

  function mineAsteroid(astId, beamDamage) {
    if (typeof astId !== 'string' || !isSafeKey(astId)) {
      recordError('invalid_asteroid_id');
      return fail('invalid_asteroid_id', 'Invalid asteroid id.');
    }
    const ast = asteroids.get(astId);
    if (!ast) {
      recordError('unknown_asteroid');
      return fail('unknown_asteroid', `Asteroid "${astId}" not found.`);
    }
    if (ast.fractured || ast.hp <= 0) {
      recordError('already_fractured');
      return fail('already_fractured', `Asteroid "${astId}" is already fractured.`);
    }
    if (!isFiniteNumber(beamDamage) || beamDamage <= 0) {
      recordError('invalid_damage');
      return fail('invalid_damage', 'Beam damage must be a positive finite number.');
    }

    const nowMs = readNow();
    // Validate beam ray/segment hits asteroid sphere using space-flight-math helper.
    const beamHit = computeNebulaBoundsIntersection({
      origin: shipPosition,
      end: ast.position,
      center: ast.position,
      radius: ast.radius,
    });
    if (!beamHit) {
      recordError('beam_miss');
      return fail('beam_miss', 'Mining laser missed asteroid bounds.');
    }

    const appliedDamage = Math.min(ast.hp, beamDamage);
    ast.hp = Math.max(0, ast.hp - appliedDamage);
    const fractured = ast.hp <= 0;
    if (fractured) {
      ast.fractured = true;
      stats.asteroidsFractured += 1;
    }

    const spawnedChunks = [];
    if (ast.remainingOre > 0) {
      let unitsToSpawn;
      if (fractured) {
        unitsToSpawn = ast.remainingOre;
      } else {
        const share = Math.round((appliedDamage / ast.maxHp) * ast.totalOre);
        unitsToSpawn = Math.max(1, Math.min(ast.remainingOre, share));
      }
      if (unitsToSpawn > 0) {
        const offsetAngle = (ast.chunksSpawned + 1) * 1.1;
        const chunkPos = {
          x: ast.position.x + Math.cos(offsetAngle) * Math.min(12, ast.radius * 0.4),
          y: ast.position.y,
          z: ast.position.z + Math.sin(offsetAngle) * Math.min(12, ast.radius * 0.4),
        };
        const chunk = makeChunkRecord(ast.resourceType, unitsToSpawn, chunkPos, nowMs);
        if (chunk) {
          ast.remainingOre -= unitsToSpawn;
          ast.chunksSpawned += 1;
          spawnedChunks.push({
            id: chunk.id,
            resourceType: chunk.resourceType,
            units: chunk.units,
            mass: chunk.mass,
            position: { ...chunk.position },
            status: chunk.status,
          });
        } else {
          recordError('chunk_cap_reached');
        }
      }
    }

    emit(nowMs);
    return deepFreeze({
      ok: true,
      asteroidId: ast.id,
      damageApplied: appliedDamage,
      remainingHp: ast.hp,
      remainingOre: ast.remainingOre,
      fractured,
      spawnedChunks,
      chunkIds: spawnedChunks.map((c) => c.id),
    });
  }

  function spawnChunk(resource, units, spawnOpts = {}) {
    const resourceType = normalizeResourceType(resource);
    if (!resourceType) {
      recordError('invalid_resource_type');
      return fail('invalid_resource_type', 'Unsupported resource type.');
    }
    if (!isFiniteNumber(units) || units <= 0 || !Number.isInteger(units)) {
      recordError('invalid_units');
      return fail('invalid_units', 'Chunk units must be a positive integer.');
    }
    const pos = normalizeVec3(spawnOpts?.position, shipPosition);
    if (!pos) {
      recordError('invalid_position');
      return fail('invalid_position', 'Chunk position must have finite x, y, z.');
    }
    const nowMs = readNow();
    const rec = makeChunkRecord(resourceType, units, pos, nowMs);
    if (!rec) {
      recordError('chunk_cap_reached');
      return fail('chunk_cap_reached', 'Maximum chunk cap reached.');
    }
    emit(nowMs);
    return deepFreeze({
      ok: true,
      chunk: {
        id: rec.id,
        resourceType: rec.resourceType,
        units: rec.units,
        mass: rec.mass,
        position: { ...rec.position },
        status: rec.status,
        spawnedAtMs: rec.spawnedAtMs,
        expiresAtMs: rec.expiresAtMs,
      },
    });
  }

  function tractorChunk(chunkId, shipPos) {
    if (typeof chunkId !== 'string' || !isSafeKey(chunkId)) {
      recordError('invalid_chunk_id');
      return fail('invalid_chunk_id', 'Invalid chunk id.');
    }
    const rec = chunks.get(chunkId);
    if (!rec) {
      recordError('unknown_chunk');
      return fail('unknown_chunk', `Chunk "${chunkId}" not found.`);
    }
    const nowMs = readNow();
    sweepState(nowMs);

    if (rec.status === 'expired') {
      recordError('chunk_expired');
      return fail('chunk_expired', `Chunk "${chunkId}" has expired.`);
    }
    if (rec.status === 'collected') {
      recordError('already_collected');
      return fail('already_collected', `Chunk "${chunkId}" is already collected.`);
    }
    if (rec.status === 'tractoring') {
      recordError('already_tractoring');
      return fail('already_tractoring', `Chunk "${chunkId}" is already being tractored.`);
    }
    if (activeTractorChunkId !== null) {
      const active = chunks.get(activeTractorChunkId);
      if (active && active.status === 'tractoring') {
        recordError('tractor_busy');
        return fail('tractor_busy', `Tractor beam is already busy with chunk "${activeTractorChunkId}".`, {
          activeChunkId: activeTractorChunkId,
        });
      }
      activeTractorChunkId = null;
    }

    const pos = normalizeVec3(shipPos, shipPosition);
    if (!pos) {
      recordError('invalid_position');
      return fail('invalid_position', 'Ship position must have finite x, y, z coordinates.');
    }
    if (shipPos !== undefined && shipPos !== null) {
      shipPosition = { ...pos };
    }

    const dist = distance3(pos, rec.position);
    if (!Number.isFinite(dist) || dist > tractorRange) {
      recordError('out_of_range');
      return fail('out_of_range', `Chunk is out of tractor range (${dist.toFixed(1)}m > ${tractorRange}m).`, {
        distance: Math.round(dist * 100) / 100,
        maxRange: tractorRange,
      });
    }

    const used = getCargoUsed() + getReservedCargoUnits();
    if (used + rec.units > cargoCapacity) {
      recordError('cargo_full');
      return fail('cargo_full', `Insufficient cargo space (${Math.max(0, cargoCapacity - used)} available, ${rec.units} required).`, {
        available: Math.max(0, cargoCapacity - used),
        required: rec.units,
      });
    }

    if (tractorDurationMs <= 0) {
      cargo.set(rec.resourceType, (cargo.get(rec.resourceType) ?? 0) + rec.units);
      rec.status = 'collected';
      rec.tractorStartedAtMs = nowMs;
      rec.tractorCompleteAtMs = nowMs;
      rec.tractorShipId = shipId;
      stats.chunksCollected += 1;
      emit(nowMs);
      return deepFreeze({
        ok: true,
        chunkId: rec.id,
        status: 'collected',
        distance: Math.round(dist * 100) / 100,
        completeAtMs: nowMs,
        cargoUsed: getCargoUsed(),
        cargoCapacity,
      });
    }

    rec.status = 'tractoring';
    rec.tractorStartedAtMs = nowMs;
    rec.tractorCompleteAtMs = nowMs + tractorDurationMs;
    rec.tractorDurationMs = tractorDurationMs;
    rec.tractorShipId = shipId;
    activeTractorChunkId = rec.id;
    emit(nowMs);
    return deepFreeze({
      ok: true,
      chunkId: rec.id,
      status: 'tractoring',
      distance: Math.round(dist * 100) / 100,
      durationMs: tractorDurationMs,
      completeAtMs: rec.tractorCompleteAtMs,
    });
  }

  function sellCargo(stationId, resourceType, units) {
    if (typeof stationId !== 'string' || !isSafeKey(stationId)) {
      recordError('invalid_station');
      return fail('invalid_station', 'Invalid station id.');
    }
    const station = stations.get(stationId);
    if (!station) {
      recordError('unknown_station');
      return fail('unknown_station', `Station "${stationId}" not found.`);
    }
    const rType = normalizeResourceType(resourceType);
    if (!rType) {
      recordError('invalid_resource_type');
      return fail('invalid_resource_type', 'Unsupported resource type.');
    }
    if (!isFiniteNumber(units) || units <= 0 || !Number.isInteger(units)) {
      recordError('invalid_units');
      return fail('invalid_units', 'Units to sell must be a positive integer.');
    }

    const available = cargo.get(rType) ?? 0;
    if (available < units) {
      recordError('insufficient_cargo');
      return fail('insufficient_cargo', `Insufficient ${rType} cargo (${available} available, ${units} requested).`, {
        available,
        requested: units,
      });
    }

    const nowMs = readNow();
    const unitPrice = computeStationQuote(station, rType);
    const totalCredits = unitPrice * units;
    const remaining = available - units;
    if (remaining <= 0) cargo.delete(rType);
    else cargo.set(rType, remaining);

    const sale = {
      id: `sale_${nextSaleSeq}`,
      type: 'SpaceMiningSale',
      stationId: station.id,
      stationName: station.name,
      resourceType: rType,
      units,
      unitPrice,
      totalCredits,
      timestampMs: nowMs,
      source: 'local',
    };
    nextSaleSeq += 1;
    pushSale(sale);
    credits += totalCredits;
    totalCreditsEarned += totalCredits;
    totalUnitsSold += units;
    emit(nowMs);
    return deepFreeze({
      ok: true,
      sale,
      credits,
      cargoUsed: getCargoUsed(),
      cargoCapacity,
    });
  }

  function tick(nowMs) {
    if (nowMs !== undefined && !isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number.');
    }
    const t = readNow(nowMs);
    const changed = sweepState(t);
    const snapshot = changed ? emit(t) : buildSnapshot(t);
    return deepFreeze({ ok: true, nowMs: t, changed, snapshot });
  }

  function getSnapshot(nowMs) {
    const t = nowMs !== undefined && isFiniteNumber(nowMs) ? Math.max(lastNowMs, nowMs) : lastNowMs;
    return buildSnapshot(t);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      recordError('subscriber_cap_reached');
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
    lastNowMs = 0;
    shipId = initialShipId;
    shipPosition = { ...initialShipPos };
    shipOrientation = { ...IDENTITY_QUATERNION };
    shipDestroyed = false;
    inHyperspace = false;
    cargoCapacity = defaultCargoCap;
    cargo = new Map();
    cargoWireUnits = new Map();
    cargoWireMeta = new Map();
    tractorRange = defaultTractorRange;
    tractorDurationMs = defaultTractorDurationMs;
    activeTractorChunkId = null;
    asteroids = new Map();
    chunks = new Map();
    sales = [];
    miningSaleOpen = false;
    miningSaleStationId = null;
    miningSaleStationName = '';
    credits = startingCredits;
    totalCreditsEarned = 0;
    totalUnitsSold = 0;
    nextChunkSeq = 1;
    nextSaleSeq = 1;
    nextDebugAstSeq = 1;
    stats = {
      packetsApplied: 0,
      packetsRejected: 0,
      messagesApplied: 0,
      asteroidsRegistered: 0,
      asteroidsFractured: 0,
      chunksSpawned: 0,
      chunksCollected: 0,
      chunksExpired: 0,
      salesCount: 0,
      lastError: null,
    };
    seedDefaultStations();
    return emit(0);
  }

  seedDefaultStations();

  return Object.freeze({
    applyPacket,
    applyMessage,
    registerAsteroid,
    mineAsteroid,
    spawnChunk,
    tractorChunk,
    sellCargo,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

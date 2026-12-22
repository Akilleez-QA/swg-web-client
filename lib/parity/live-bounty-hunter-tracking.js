// Live Bounty Hunter Tracking, Probe Droids & Mission Terminal Hitter runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no DOM globals).
//
// Reuses existing lib/parity/ codecs & models:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.MISO/WAYP, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS for MISO/WAYP)
//   - lib/parity/ui-mediators-wave2.js (MissionBrowserModel, SWG_MISSION_TYPES)
//   - lib/parity/galaxy-messages.js (GALAXY_MESSAGE_NAMES, parsePopulateMissionBrowserMessage)
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage, parseParityControllerPayload)
//   - lib/parity/radial-examine-models.js (WAYPOINT_COLORS)
//   - lib/login.js (opcode)

import { opcode } from '../login.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import {
  GALAXY_MESSAGE_NAMES,
  parsePopulateMissionBrowserMessage,
} from './galaxy-messages.js';
import { MissionBrowserModel, SWG_MISSION_TYPES } from './ui-mediators-wave2.js';
import { WAYPOINT_COLORS } from './radial-examine-models.js';

export const PROBE_TYPES = Object.freeze(['arakyd', 'seeker']);

export const PROBE_SPECS = Object.freeze({
  arakyd: Object.freeze({
    type: 'arakyd',
    label: 'Arakyd Probe Droid',
    scope: 'planet',
    cooldownMs: 60_000,
    travelMs: 15_000,
    maxRange: null,
    description: 'Orbital sweep locating target planet and approximate region.',
  }),
  seeker: Object.freeze({
    type: 'seeker',
    label: 'Seeker Probe Droid',
    scope: 'local',
    cooldownMs: 20_000,
    travelMs: 5_000,
    maxRange: 8192,
    description: 'Local tracking ping triangulating target coordinates and bearing.',
  }),
});

export const BOUNTY_TRACKING_LIMITS = Object.freeze({
  defaultMaxBounties: 50,
  maxAllowedBounties: 200,
  defaultMaxPingHistory: 100,
  maxAllowedPingHistory: 500,
  defaultMaxTerminalHits: 100,
  maxAllowedTerminalHits: 500,
  maxSubscribers: 64,
  maxSubscribersCap: 256,
  maxNameLength: 64,
  maxRegionLength: 64,
  maxNotesLength: 160,
});

export const WAYPOINT_COLOR_NAMES = WAYPOINT_COLORS;

const MISO_TAG = OBJECT_TAGS.MISO;
const WAYP_TAG = OBJECT_TAGS.WAYP;
const MISO_SHARED_SCHEMA = EXT_OBJECT_SCHEMAS[MISO_TAG][BASELINE_PACKAGE_IDS.SHARED];
const WAYP_SHARED_SCHEMA = EXT_OBJECT_SCHEMAS[WAYP_TAG][BASELINE_PACKAGE_IDS.SHARED];

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_POPULATE_MISSIONS = opcode('PopulateMissionBrowserMessage');
const OPCODE_MISSION_TYPE_BOUNTY = opcode('bounty');
const CM_MISSION_LIST_RESPONSE = 246;

const PROBE_TYPE_SET = new Set(PROBE_TYPES);
const MISSION_TYPE_SET = new Set(SWG_MISSION_TYPES);
const WAYPOINT_COLOR_SET = new Set(WAYPOINT_COLORS);
const MISSION_TYPE_BY_CRC = new Map(
  SWG_MISSION_TYPES.filter((t) => t !== 'other').map((t) => [opcode(t), t]),
);

const PING_STATUS_SET = new Set([
  'hit',
  'miss',
  'planet_found',
  'coordinates_updated',
  'expired',
]);

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
const PLANET_NAME_RE = /^[a-z0-9_]{1,32}$/i;
const SIGNED_ID_RE = /^-?[1-9]\d{0,18}$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const CARDINAL_POINTS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

const SCENE_CRC_TO_PLANET = (() => {
  const names = [
    'tatooine',
    'naboo',
    'corellia',
    'dathomir',
    'endor',
    'lok',
    'rori',
    'talus',
    'yavin4',
    'dantooine',
    'kashyyyk_main',
    'mustafar',
  ];
  const map = new Map();
  for (const name of names) {
    map.set(opcode(name), name);
    map.set(opcode(`terrain/${name}.trn`), name);
  }
  return map;
})();

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function clampNum(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(value, max));
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return wellFormed.replace(CONTROL_CHAR_RE, '').slice(0, maxLen).trim();
}

function normalizeKey(value) {
  if (typeof value === 'bigint') {
    if (value === 0n || value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value === 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 64 || isForbiddenKey(trimmed)) return null;
    if (SIGNED_ID_RE.test(trimmed)) return BigInt(trimmed).toString();
    return sanitizeText(trimmed, 64) || null;
  }
  return null;
}

function normalizePlanet(value) {
  if (typeof value !== 'string' || isForbiddenKey(value)) return null;
  const trimmed = value.trim().toLowerCase();
  if (!PLANET_NAME_RE.test(trimmed) || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function resolvePlanetFromCrc(crc) {
  if (!isFiniteNumber(crc)) return null;
  const u = crc >>> 0;
  return SCENE_CRC_TO_PLANET.get(u) ?? null;
}

function normalizeVec3(value) {
  if (!isPlainObject(value)) return null;
  if (!isFiniteNumber(value.x) || !isFiniteNumber(value.z)) return null;
  const y = value.y === undefined ? 0 : value.y;
  if (!isFiniteNumber(y)) return null;
  return {
    x: normalizeZero(value.x),
    y: normalizeZero(y),
    z: normalizeZero(value.z),
  };
}

function normalizeWaypointColor(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return WAYPOINT_COLORS[value] ?? 'orange';
  }
  if (typeof value === 'string' && !isForbiddenKey(value)) {
    const lower = value.trim().toLowerCase();
    if (WAYPOINT_COLOR_SET.has(lower)) return lower;
  }
  return 'orange';
}

function normalizePlayerPosition(value) {
  if (!isPlainObject(value)) return null;
  const planet = normalizePlanet(value.planet);
  const coords = normalizeVec3(value);
  if (!planet || !coords) return null;
  return { planet, x: coords.x, y: coords.y, z: coords.z };
}

function extractStringIdText(value, fallback = '') {
  if (typeof value === 'string') return sanitizeText(value, BOUNTY_TRACKING_LIMITS.maxNameLength);
  if (isPlainObject(value)) {
    if (typeof value.key === 'string' && value.key) {
      return sanitizeText(value.key, BOUNTY_TRACKING_LIMITS.maxNameLength);
    }
    if (typeof value.table === 'string' && value.table) {
      return sanitizeText(value.table, BOUNTY_TRACKING_LIMITS.maxNameLength);
    }
  }
  return fallback;
}

function normalizeMissionType(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return MISSION_TYPE_BY_CRC.get(value >>> 0) ?? 'other';
  }
  if (typeof value === 'string' && !isForbiddenKey(value)) {
    const lower = value.trim().toLowerCase();
    if (MISSION_TYPE_SET.has(lower)) return lower;
    if (lower.includes('bounty')) return 'bounty';
  }
  return 'other';
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function setBoundedMapEntry(map, key, value, maxSize) {
  if (map.has(key)) {
    map.set(key, value);
    return;
  }
  while (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, value);
}

function readPacketOpcode(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.buffer?.detached) return null;
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    memberCount: view.getUint16(0, true),
    cmd: view.getUint32(2, true),
  };
}

function normalizeBearingDeg(rad) {
  const raw = (rad * 180) / Math.PI;
  const wrapped = ((raw % 360) + 360) % 360;
  return normalizeZero(wrapped);
}

function bearingDegToCardinal(deg) {
  const idx = Math.floor(((deg + 22.5) % 360) / 45);
  return CARDINAL_POINTS[idx] ?? 'N';
}

export function computeTargetBearing(fromPos, toPos) {
  if (!isPlainObject(fromPos) || !isPlainObject(toPos)) return null;
  const fromPlanet = normalizePlanet(fromPos.planet);
  const toPlanet = normalizePlanet(toPos.planet);
  if (!fromPlanet || !toPlanet) return null;

  const fromVec = normalizeVec3(fromPos);
  const toVec = normalizeVec3(toPos);
  if (!fromVec || !toVec) return null;

  if (fromPlanet !== toPlanet) {
    return Object.freeze({
      samePlanet: false,
      distance2d: null,
      distance3d: null,
      bearingRad: null,
      bearingDeg: null,
      cardinal: null,
    });
  }

  const dx = toVec.x - fromVec.x;
  const dy = toVec.y - fromVec.y;
  const dz = toVec.z - fromVec.z;
  const distance2d = Math.hypot(dx, dz);
  const distance3d = Math.hypot(dx, dy, dz);
  if (![dx, dy, dz, distance2d, distance3d].every(isFiniteNumber)) return null;

  // SWG ground plane: 0 rad = +Z (North), +pi/2 rad = +X (East).
  const bearingRad = normalizeZero(Math.atan2(dx, dz));
  const bearingDeg = normalizeBearingDeg(bearingRad);
  return Object.freeze({
    samePlanet: true,
    distance2d: normalizeZero(distance2d),
    distance3d: normalizeZero(distance3d),
    bearingRad,
    bearingDeg,
    cardinal: bearingDegToCardinal(bearingDeg),
  });
}

function normalizeWaypointRecord(raw, fallbackPlanet = null) {
  if (!isPlainObject(raw)) return null;
  const coords = normalizeVec3(raw.location?.coordinates ?? raw.location ?? raw.coordinates ?? raw);
  if (!coords) return null;
  const planet =
    normalizePlanet(raw.planet ?? raw.planetName ?? raw.location?.planet) ??
    resolvePlanetFromCrc(raw.location?.sceneIdCrc ?? raw.sceneIdCrc) ??
    fallbackPlanet;
  const id = normalizeKey(raw.networkId ?? raw.id);
  const name = sanitizeText(
    raw.name ?? raw.objectName ?? raw.regionName ?? '',
    BOUNTY_TRACKING_LIMITS.maxNameLength,
  );
  const region = sanitizeText(
    raw.region ?? raw.regionName ?? '',
    BOUNTY_TRACKING_LIMITS.maxRegionLength,
  );
  return {
    id,
    planet,
    region: region || null,
    x: coords.x,
    y: coords.y,
    z: coords.z,
    name: name || null,
    color: normalizeWaypointColor(raw.color ?? raw.waypointColor),
    active: raw.active !== undefined ? Boolean(raw.active) : (raw.waypointActive !== undefined ? Boolean(raw.waypointActive) : true),
  };
}

function createInitialProbeState(spec, cooldownMs, travelMs) {
  return {
    type: spec.type,
    label: spec.label,
    scope: spec.scope,
    description: spec.description,
    maxRange: spec.maxRange,
    cooldownMs,
    travelMs,
    lastDispatchedAtMs: null,
    readyAtMs: 0,
    dispatchCount: 0,
  };
}

function resultOk(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function resultFail(reason, extra = {}) {
  return deepFreeze({ ok: false, reason, ...extra });
}

export function createBountyHunterTrackingRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const externalNow = typeof options.now === 'function' ? options.now : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;

  const maxBounties = clampInt(
    options.maxBounties,
    BOUNTY_TRACKING_LIMITS.defaultMaxBounties,
    1,
    BOUNTY_TRACKING_LIMITS.maxAllowedBounties,
  );
  const maxPingHistory = clampInt(
    options.maxPingHistory,
    BOUNTY_TRACKING_LIMITS.defaultMaxPingHistory,
    1,
    BOUNTY_TRACKING_LIMITS.maxAllowedPingHistory,
  );
  const maxTerminalHits = clampInt(
    options.maxTerminalHits,
    BOUNTY_TRACKING_LIMITS.defaultMaxTerminalHits,
    1,
    BOUNTY_TRACKING_LIMITS.maxAllowedTerminalHits,
  );
  const maxSubscribers = clampInt(
    options.maxSubscribers,
    BOUNTY_TRACKING_LIMITS.maxSubscribers,
    1,
    BOUNTY_TRACKING_LIMITS.maxSubscribersCap,
  );

  const probeConfig = {
    arakyd: {
      cooldownMs: clampInt(options.arakydCooldownMs, PROBE_SPECS.arakyd.cooldownMs, 0, 86_400_000),
      travelMs: clampInt(options.arakydTravelMs, PROBE_SPECS.arakyd.travelMs, 0, 86_400_000),
    },
    seeker: {
      cooldownMs: clampInt(options.seekerCooldownMs, PROBE_SPECS.seeker.cooldownMs, 0, 86_400_000),
      travelMs: clampInt(options.seekerTravelMs, PROBE_SPECS.seeker.travelMs, 0, 86_400_000),
    },
  };

  let clockMs = initialNowMs;
  let playerPosition = normalizePlayerPosition(options.playerPosition);
  let selectedBountyId = null;
  let pingSeq = 0;
  let dispatchSeq = 0;
  let terminalHitSeq = 0;

  const bounties = new Map();
  const waypointsById = new Map();
  const missionEntries = new Map();
  const inFlightProbes = [];
  const pingHistory = [];
  const terminalHits = [];
  const subscribers = new Set();

  let browser = new MissionBrowserModel({ maxMissions: maxBounties * 2 });
  const probes = {
    arakyd: createInitialProbeState(PROBE_SPECS.arakyd, probeConfig.arakyd.cooldownMs, probeConfig.arakyd.travelMs),
    seeker: createInitialProbeState(PROBE_SPECS.seeker, probeConfig.seeker.cooldownMs, probeConfig.seeker.travelMs),
  };

  function currentNow(explicitNowMs) {
    if (isFiniteNumber(explicitNowMs)) return explicitNowMs;
    if (externalNow) {
      const value = externalNow();
      if (isFiniteNumber(value)) return value;
    }
    return clockMs;
  }

  function syncBrowserMissions() {
    browser.setMissions(Array.from(missionEntries.values()));
  }

  function recordTerminalHit(entry) {
    terminalHitSeq += 1;
    terminalHits.unshift({
      seq: terminalHitSeq,
      timestampMs: currentNow(),
      source: sanitizeText(entry.source ?? 'terminal', 32) || 'terminal',
      missionId: entry.missionId ?? null,
      count: clampInt(entry.count, 0, 0, 100_000),
      bountyTerminal: Boolean(entry.bountyTerminal),
      planet: entry.planet ?? null,
      reward: clampInt(entry.reward, 0, 0, Number.MAX_SAFE_INTEGER),
      difficulty: clampInt(entry.difficulty, 0, 0, Number.MAX_SAFE_INTEGER),
      targetName: entry.targetName ? sanitizeText(entry.targetName, BOUNTY_TRACKING_LIMITS.maxNameLength) : null,
    });
    while (terminalHits.length > maxTerminalHits) {
      terminalHits.pop();
    }
  }

  function upsertBounty(id, patch, optionsForUpsert = {}) {
    const cleanId = normalizeKey(id);
    if (!cleanId) return null;

    const existing = bounties.get(cleanId);
    const now = currentNow();
    const next = existing
      ? { ...existing }
      : {
          id: cleanId,
          targetName: 'Unknown Target',
          title: 'Bounty Contract',
          description: '',
          creator: 'Bounty Guild',
          difficulty: 0,
          reward: 0,
          status: 'active',
          missionType: 'bounty',
          planet: null,
          region: null,
          lastKnownPlanet: null,
          lastKnownRegion: null,
          waypoint: null,
          waypointId: null,
          lastProbeType: null,
          lastPingAtMs: null,
          updatedAtMs: now,
        };

    if (patch.targetName !== undefined) {
      const targetName = sanitizeText(patch.targetName, BOUNTY_TRACKING_LIMITS.maxNameLength);
      if (targetName) next.targetName = targetName;
    }
    if (patch.title !== undefined) {
      const title = extractStringIdText(patch.title, next.title);
      if (title) next.title = title;
    }
    if (patch.description !== undefined) {
      const desc = extractStringIdText(patch.description, next.description);
      if (desc) next.description = desc;
    }
    if (patch.creator !== undefined) {
      const creator = sanitizeText(patch.creator, BOUNTY_TRACKING_LIMITS.maxNameLength);
      if (creator) next.creator = creator;
    }
    if (patch.difficulty !== undefined && isFiniteNumber(patch.difficulty)) {
      next.difficulty = Math.max(0, Math.trunc(patch.difficulty));
    }
    if (patch.reward !== undefined && isFiniteNumber(patch.reward)) {
      next.reward = Math.max(0, Math.trunc(patch.reward));
    }
    if (patch.status !== undefined) {
      if (typeof patch.status === 'number' && Number.isInteger(patch.status)) {
        next.status = patch.status === 0 ? 'active' : `status_${patch.status}`;
      } else if (typeof patch.status === 'string') {
        const s = sanitizeText(patch.status, 32).toLowerCase();
        if (s) next.status = s;
      }
    }
    if (patch.missionType !== undefined) {
      next.missionType = normalizeMissionType(patch.missionType);
    }
    if (patch.planet !== undefined) {
      const p = normalizePlanet(patch.planet);
      if (p) {
        next.planet = p;
        if (!next.lastKnownPlanet) next.lastKnownPlanet = p;
      }
    }
    if (patch.region !== undefined) {
      const r = sanitizeText(patch.region, BOUNTY_TRACKING_LIMITS.maxRegionLength);
      if (r) {
        next.region = r;
        if (!next.lastKnownRegion) next.lastKnownRegion = r;
      }
    }
    if (patch.lastKnownPlanet !== undefined) {
      const p = normalizePlanet(patch.lastKnownPlanet);
      if (p) next.lastKnownPlanet = p;
    }
    if (patch.lastKnownRegion !== undefined) {
      const r = sanitizeText(patch.lastKnownRegion, BOUNTY_TRACKING_LIMITS.maxRegionLength);
      if (r) next.lastKnownRegion = r;
    }
    if (patch.waypoint !== undefined && patch.waypoint !== null) {
      const wp = normalizeWaypointRecord(patch.waypoint, next.lastKnownPlanet ?? next.planet);
      if (wp) {
        next.waypoint = wp;
        if (wp.id) {
          next.waypointId = wp.id;
          setBoundedMapEntry(waypointsById, wp.id, wp, maxBounties * 2);
        }
        if (wp.planet) next.lastKnownPlanet = wp.planet;
        if (wp.region) next.lastKnownRegion = wp.region;
      }
    }
    next.updatedAtMs = now;

    if (!existing && bounties.size >= maxBounties) {
      const oldestId = bounties.keys().next().value;
      if (oldestId !== undefined) {
        const evicted = bounties.get(oldestId);
        bounties.delete(oldestId);
        if (evicted?.waypointId) {
          let waypointStillUsed = next.waypointId === evicted.waypointId;
          if (!waypointStillUsed) {
            for (const other of bounties.values()) {
              if (other.waypointId === evicted.waypointId) {
                waypointStillUsed = true;
                break;
              }
            }
          }
          if (!waypointStillUsed) {
            waypointsById.delete(evicted.waypointId);
          }
        }
        for (let i = inFlightProbes.length - 1; i >= 0; i -= 1) {
          if (inFlightProbes[i].bountyId === oldestId) {
            inFlightProbes.splice(i, 1);
          }
        }
        if (selectedBountyId === oldestId) selectedBountyId = null;
      }
    }
    bounties.set(cleanId, next);

    if (optionsForUpsert.syncMission !== false) {
      const dist = playerPosition && next.waypoint
        ? (computeTargetBearing(playerPosition, next.waypoint)?.distance2d ?? 0)
        : 0;
      setBoundedMapEntry(
        missionEntries,
        cleanId,
        {
          key: cleanId,
          type: 'bounty',
          creator: next.creator,
          title: next.title,
          planet: next.lastKnownPlanet ?? next.planet,
          difficulty: next.difficulty,
          payment: next.reward,
          distance: dist,
        },
        maxBounties * 2,
      );
      syncBrowserMissions();
    }

    if (selectedBountyId === null) {
      selectedBountyId = cleanId;
    }
    return next;
  }

  function applyMisoFields(targetId, fields, isDelta) {
    const cleanId = normalizeKey(targetId);
    if (!cleanId || !isPlainObject(fields)) return resultFail('invalid_miso');

    const rawMissionType = fields.missionType;
    const isExisting = bounties.has(cleanId);
    const hasMissionType = rawMissionType !== undefined;
    const resolvedType = hasMissionType ? normalizeMissionType(rawMissionType) : (isExisting ? 'bounty' : 'other');
    const isBountyCrc = typeof rawMissionType === 'number' && (rawMissionType >>> 0) === OPCODE_MISSION_TYPE_BOUNTY;
    const isBounty = isExisting || resolvedType === 'bounty' || isBountyCrc || (!isDelta && !hasMissionType);

    const startPlanet = resolvePlanetFromCrc(fields.startLocation?.sceneIdCrc);
    const endPlanet = resolvePlanetFromCrc(fields.endLocation?.sceneIdCrc);
    const wp = fields.waypoint ? normalizeWaypointRecord(fields.waypoint, endPlanet ?? startPlanet) : null;

    if (!isBounty) {
      setBoundedMapEntry(
        missionEntries,
        cleanId,
        {
          key: cleanId,
          type: resolvedType,
          creator: sanitizeText(fields.missionCreator ?? 'Unknown', 48) || 'Unknown',
          title: extractStringIdText(fields.title, 'Mission') || 'Mission',
          planet: endPlanet ?? startPlanet,
          difficulty: isFiniteNumber(fields.difficulty) ? Math.max(0, Math.trunc(fields.difficulty)) : 0,
          payment: isFiniteNumber(fields.reward) ? Math.max(0, Math.trunc(fields.reward)) : 0,
          distance: 0,
        },
        maxBounties * 2,
      );
      syncBrowserMissions();
      emit();
      return resultOk({ kind: 'mission_non_bounty', missionId: cleanId, missionType: resolvedType });
    }

    const patch = {};
    if (fields.targetName !== undefined) patch.targetName = fields.targetName;
    if (fields.title !== undefined) patch.title = fields.title;
    if (fields.description !== undefined) patch.description = fields.description;
    if (fields.missionCreator !== undefined) patch.creator = fields.missionCreator;
    if (fields.difficulty !== undefined) patch.difficulty = fields.difficulty;
    if (fields.reward !== undefined) patch.reward = fields.reward;
    if (fields.status !== undefined) patch.status = fields.status;
    if (hasMissionType) patch.missionType = resolvedType;
    if (endPlanet ?? startPlanet) patch.planet = endPlanet ?? startPlanet;
    if (wp) patch.waypoint = wp;

    upsertBounty(cleanId, patch);
    emit();
    return resultOk({ kind: 'bounty_miso', bountyId: cleanId, isDelta });
  }

  function applyWaypFields(targetId, fields) {
    const wpId = normalizeKey(targetId);
    if (!wpId || !isPlainObject(fields)) return resultFail('invalid_wayp');

    const prev = waypointsById.get(wpId) ?? {};
    const merged = {
      id: wpId,
      planet: normalizePlanet(fields.planetName ?? fields.planet) ?? prev.planet ?? null,
      region: sanitizeText(fields.regionName ?? fields.region ?? prev.region ?? '', BOUNTY_TRACKING_LIMITS.maxRegionLength) || null,
      name: sanitizeText(fields.objectName ?? fields.name ?? prev.name ?? '', BOUNTY_TRACKING_LIMITS.maxNameLength) || null,
      x: isFiniteNumber(fields.location?.x) ? normalizeZero(fields.location.x) : (isFiniteNumber(prev.x) ? prev.x : null),
      y: isFiniteNumber(fields.location?.y) ? normalizeZero(fields.location.y) : (isFiniteNumber(prev.y) ? prev.y : 0),
      z: isFiniteNumber(fields.location?.z) ? normalizeZero(fields.location.z) : (isFiniteNumber(prev.z) ? prev.z : null),
      color: fields.waypointColor !== undefined || fields.color !== undefined
        ? normalizeWaypointColor(fields.waypointColor ?? fields.color)
        : (prev.color ?? 'orange'),
      active: fields.waypointActive !== undefined
        ? Boolean(fields.waypointActive)
        : (fields.active !== undefined ? Boolean(fields.active) : (prev.active ?? true)),
    };

    if (!isFiniteNumber(merged.x) || !isFiniteNumber(merged.z)) {
      return resultFail('invalid_waypoint_coords');
    }

    setBoundedMapEntry(waypointsById, wpId, merged, maxBounties * 2);

    let updatedCount = 0;
    for (const bounty of bounties.values()) {
      const idMatch = bounty.waypointId === wpId;
      const fallbackNameMatch =
        bounty.waypointId === null &&
        Boolean(merged.name) &&
        bounty.targetName === merged.name &&
        Boolean(merged.planet) &&
        Boolean(bounty.lastKnownPlanet) &&
        merged.planet === bounty.lastKnownPlanet;
      if (idMatch || fallbackNameMatch) {
        bounty.waypointId = wpId;
        bounty.waypoint = { ...merged };
        if (merged.planet) bounty.lastKnownPlanet = merged.planet;
        if (merged.region) bounty.lastKnownRegion = merged.region;
        bounty.updatedAtMs = currentNow();
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) emit();
    return resultOk({ kind: 'wayp', waypointId: wpId, updatedBounties: updatedCount });
  }

  function applyMissionListResponse(msg) {
    if (!isPlainObject(msg)) return resultFail('invalid_message');
    const entries = Array.isArray(msg.entries) ? msg.entries : [];
    const isBountyTerminal = Boolean(msg.bountyTerminal);
    const limit = Math.min(entries.length, maxBounties * 2);
    let addedBounties = 0;

    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(entries, i)) continue;
      const e = entries[i];
      if (!isPlainObject(e)) continue;
      const missionId = normalizeKey(e.missionData ?? e.id ?? e.key);
      if (!missionId) continue;

      const missionType = normalizeMissionType(e.missionType ?? (isBountyTerminal ? 'bounty' : 'other'));
      const isBounty = isBountyTerminal || missionType === 'bounty';
      const planet = normalizePlanet(e.endLocationPlanetName ?? e.planet ?? e.startLocationPlanetName);
      const region = sanitizeText(e.endLocationRegionName ?? e.region ?? e.startLocationRegionName ?? '', BOUNTY_TRACKING_LIMITS.maxRegionLength);
      const title = extractStringIdText(e.title, isBounty ? 'Bounty Contract' : 'Mission');
      const description = extractStringIdText(e.description, '');
      const reward = isFiniteNumber(e.reward) ? Math.max(0, Math.trunc(e.reward)) : 0;
      const difficulty = isFiniteNumber(e.difficulty) ? Math.max(0, Math.trunc(e.difficulty)) : 0;
      const targetName = sanitizeText(e.targetName ?? '', BOUNTY_TRACKING_LIMITS.maxNameLength);

      setBoundedMapEntry(
        missionEntries,
        missionId,
        {
          key: missionId,
          type: missionType,
          creator: sanitizeText(e.creatorName ?? e.creator ?? 'Unknown', 48) || 'Unknown',
          title,
          planet,
          difficulty,
          payment: reward,
          distance: 0,
        },
        maxBounties * 2,
      );

      if (isBounty) {
        upsertBounty(
          missionId,
          {
            targetName: targetName || title || 'Unknown Target',
            title,
            description,
            creator: e.creatorName ?? e.creator ?? 'Bounty Guild',
            difficulty,
            reward,
            missionType: 'bounty',
            planet,
            region,
          },
          { syncMission: false },
        );
        addedBounties += 1;
      }
    }

    syncBrowserMissions();
    recordTerminalHit({
      source: 'CM_missionListResponse',
      count: limit,
      bountyTerminal: isBountyTerminal,
    });
    emit();
    return resultOk({ kind: 'CM_missionListResponse', count: limit, addedBounties, bountyTerminal: isBountyTerminal });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) return resultFail('invalid_message');
    if (isForbiddenKey(msg.type)) return resultFail('forbidden_key');

    if (msg.code === CM_MISSION_LIST_RESPONSE || msg.type === 'CM_missionListResponse') {
      return applyMissionListResponse(msg);
    }

    switch (msg.type) {
      case 'BaselinesMessage':
      case 'DeltasMessage': {
        const isDelta = msg.type === 'DeltasMessage';
        const tag = msg.wireTag ?? msg.tagName;
        if (tag === MISO_TAG || tag === 'MISO') {
          return applyMisoFields(msg.target, msg.fields, isDelta);
        }
        if (tag === WAYP_TAG || tag === 'WAYP') {
          return applyWaypFields(msg.target, msg.fields);
        }
        return resultFail('unsupported_object_tag');
      }

      case 'PopulateMissionBrowserMessage': {
        const missions = Array.isArray(msg.missions) ? msg.missions : [];
        const limit = Math.min(missions.length, maxBounties * 2);
        let registered = 0;
        for (let i = 0; i < limit; i += 1) {
          if (!Object.hasOwn(missions, i)) continue;
          const m = missions[i];
          const missionId = normalizeKey(isPlainObject(m) ? (m.id ?? m.key ?? m.missionData) : m);
          if (!missionId) continue;
          registered += 1;
          recordTerminalHit({
            source: 'PopulateMissionBrowserMessage',
            missionId,
            count: limit,
            bountyTerminal: Boolean(msg.bountyTerminal),
          });
          if (isPlainObject(m)) {
            const type = normalizeMissionType(m.type ?? m.missionType ?? 'bounty');
            setBoundedMapEntry(
              missionEntries,
              missionId,
              {
                key: missionId,
                type,
                creator: sanitizeText(m.creator ?? 'Terminal', 48) || 'Terminal',
                title: extractStringIdText(m.title, 'Mission'),
                planet: normalizePlanet(m.planet),
                difficulty: isFiniteNumber(m.difficulty) ? Math.max(0, Math.trunc(m.difficulty)) : 0,
                payment: isFiniteNumber(m.payment ?? m.reward) ? Math.max(0, Math.trunc(m.payment ?? m.reward)) : 0,
                distance: isFiniteNumber(m.distance) && m.distance >= 0 ? m.distance : 0,
              },
              maxBounties * 2,
            );
            if (type === 'bounty') {
              upsertBounty(missionId, {
                targetName: m.targetName ?? m.title,
                title: m.title,
                creator: m.creator,
                difficulty: m.difficulty,
                reward: m.payment ?? m.reward,
                planet: m.planet,
                region: m.region,
                waypoint: m.waypoint,
              }, { syncMission: false });
            }
          }
        }
        syncBrowserMissions();
        if (registered === 0 && limit === 0) {
          recordTerminalHit({
            source: 'PopulateMissionBrowserMessage',
            count: 0,
            bountyTerminal: Boolean(msg.bountyTerminal),
          });
        }
        emit();
        return resultOk({ kind: 'PopulateMissionBrowserMessage', count: registered });
      }

      case 'SceneDestroyObject': {
        const id = normalizeKey(msg.networkId);
        if (!id) return resultFail('invalid_id');
        if (!bounties.has(id) && !missionEntries.has(id)) {
          return resultOk({ kind: 'SceneDestroyObject', removed: false, id });
        }
        return clearBounty(id);
      }

      case 'BountyTargetUpdate':
      case 'bounty': {
        const id = normalizeKey(msg.id ?? msg.bountyId ?? msg.missionId);
        if (!id) return resultFail('invalid_id');
        upsertBounty(id, msg);
        emit();
        return resultOk({ kind: 'bounty', bountyId: id });
      }

      case 'ProbeDroidResult': {
        const id = normalizeKey(msg.bountyId ?? msg.id);
        if (!id) return resultFail('invalid_id');
        return recordPingResult(id, msg.result ?? msg);
      }

      case 'PlayerPositionUpdate': {
        const nextPos = normalizePlayerPosition(msg.position ?? msg);
        if (!nextPos) return resultFail('invalid_position');
        playerPosition = nextPos;
        emit();
        return resultOk({ kind: 'PlayerPositionUpdate', playerPosition: nextPos });
      }

      default:
        return resultFail('unsupported_message_type');
    }
  }

  function applyPacket(bytes) {
    const header = readPacketOpcode(bytes);
    if (!header) return resultFail('invalid_packet');

    try {
      if (header.cmd === OPCODE_BASELINES || header.cmd === OPCODE_DELTAS) {
        const parsed = parseParityObjectMessage(bytes);
        if (!parsed || !parsed.supported) return resultFail('unsupported_object_packet');
        return applyMessage(parsed);
      }

      if (header.cmd === OPCODE_POPULATE_MISSIONS) {
        const parsed = parsePopulateMissionBrowserMessage(bytes);
        return applyMessage(parsed);
      }

      const parsed = parseParityMessage(bytes);
      if (!parsed) return resultFail('unsupported_packet');
      return applyMessage(parsed);
    } catch {
      return resultFail('protocol_error');
    }
  }

  function selectBounty(id) {
    if (id === null || id === undefined) {
      if (selectedBountyId === null) return resultOk({ selectedBountyId: null });
      selectedBountyId = null;
      emit();
      return resultOk({ selectedBountyId: null });
    }
    const cleanId = normalizeKey(id);
    if (!cleanId) return resultFail('invalid_id');
    if (!bounties.has(cleanId)) return resultFail('not_found');
    if (selectedBountyId !== cleanId) {
      selectedBountyId = cleanId;
      emit();
    }
    return resultOk({ selectedBountyId });
  }

  function dispatchProbeDroid(bountyId, probeType) {
    const cleanId = normalizeKey(bountyId);
    if (!cleanId) return resultFail('invalid_id');
    const bounty = bounties.get(cleanId);
    if (!bounty) return resultFail('bounty_not_found');

    if (typeof probeType !== 'string' || isForbiddenKey(probeType)) {
      return resultFail('invalid_probe_type');
    }
    const normalizedType = probeType.trim().toLowerCase();
    if (!PROBE_TYPE_SET.has(normalizedType)) {
      return resultFail('invalid_probe_type');
    }

    const now = currentNow();
    const probe = probes[normalizedType];
    if (now < probe.readyAtMs) {
      return resultFail('cooldown', {
        probeType: normalizedType,
        remainingMs: Math.max(0, probe.readyAtMs - now),
        readyAtMs: probe.readyAtMs,
      });
    }

    dispatchSeq += 1;
    const dispatchedAtMs = now;
    const etaMs = dispatchedAtMs + probe.travelMs;
    const readyAtMs = dispatchedAtMs + probe.cooldownMs;

    probe.lastDispatchedAtMs = dispatchedAtMs;
    probe.readyAtMs = readyAtMs;
    probe.dispatchCount += 1;

    const job = {
      id: `probe_${dispatchSeq}`,
      bountyId: cleanId,
      targetName: bounty.targetName,
      probeType: normalizedType,
      scope: probe.scope,
      dispatchedAtMs,
      etaMs,
      readyAtMs,
      status: probe.travelMs === 0 ? 'awaiting_result' : 'in_flight',
    };
    inFlightProbes.push(job);
    while (inFlightProbes.length > maxBounties * 2) {
      inFlightProbes.shift();
    }

    bounty.lastProbeType = normalizedType;
    bounty.updatedAtMs = now;

    emit();
    return resultOk({
      jobId: job.id,
      bountyId: cleanId,
      probeType: normalizedType,
      scope: probe.scope,
      dispatchedAtMs,
      etaMs,
      readyAtMs,
      cooldownMs: probe.cooldownMs,
    });
  }

  function recordPingResult(bountyId, result) {
    const cleanId = normalizeKey(bountyId);
    if (!cleanId) return resultFail('invalid_id');
    const bounty = bounties.get(cleanId);
    if (!bounty) return resultFail('bounty_not_found');
    if (!isPlainObject(result)) return resultFail('invalid_result');

    const now = isFiniteNumber(result.timestampMs) ? result.timestampMs : currentNow();
    const rawProbe = typeof result.probeType === 'string' ? result.probeType.trim().toLowerCase() : '';
    const probeType = PROBE_TYPE_SET.has(rawProbe)
      ? rawProbe
      : (bounty.lastProbeType ?? 'seeker');

    const rawStatus = typeof result.status === 'string' ? result.status.trim().toLowerCase() : '';
    const planet = normalizePlanet(result.planet ?? result.waypoint?.planet);
    const region = sanitizeText(result.region ?? result.waypoint?.region ?? '', BOUNTY_TRACKING_LIMITS.maxRegionLength) || null;
    const coords = normalizeVec3(result.coordinates ?? result.waypoint ?? result.location);
    const notes = sanitizeText(result.notes ?? '', BOUNTY_TRACKING_LIMITS.maxNotesLength);
    const confidence = clampNum(result.confidence, coords ? 95 : (planet ? 65 : 0), 0, 100);

    let status;
    if (PING_STATUS_SET.has(rawStatus)) {
      status = rawStatus;
    } else if (coords) {
      status = 'coordinates_updated';
    } else if (planet) {
      status = 'planet_found';
    } else {
      status = 'miss';
    }

    if (planet) bounty.lastKnownPlanet = planet;
    if (region) bounty.lastKnownRegion = region;

    let waypointSnapshot = null;
    if (coords) {
      const wpPlanet = planet ?? bounty.lastKnownPlanet ?? bounty.planet;
      const wp = {
        id: bounty.waypointId ?? `bounty_wp_${cleanId}`,
        planet: wpPlanet,
        region: region ?? bounty.lastKnownRegion ?? bounty.region ?? null,
        x: coords.x,
        y: coords.y,
        z: coords.z,
        name: bounty.targetName,
        color: probeType === 'arakyd' ? 'yellow' : 'orange',
        active: true,
      };
      bounty.waypointId = wp.id;
      bounty.waypoint = wp;
      setBoundedMapEntry(waypointsById, wp.id, wp, maxBounties * 2);
      waypointSnapshot = { ...wp };
    }

    const bearing = playerPosition && (waypointSnapshot ?? bounty.waypoint)
      ? computeTargetBearing(playerPosition, waypointSnapshot ?? bounty.waypoint)
      : null;

    // Complete oldest matching in-flight probe for this bounty/type.
    const matchIdx = inFlightProbes.findIndex(
      (job) => job.bountyId === cleanId && job.probeType === probeType,
    );
    if (matchIdx >= 0) {
      inFlightProbes.splice(matchIdx, 1);
    }

    bounty.lastProbeType = probeType;
    bounty.lastPingAtMs = now;
    bounty.updatedAtMs = now;

    // Update browser mission distance/planet.
    const existingMission = missionEntries.get(cleanId);
    if (existingMission) {
      missionEntries.set(cleanId, {
        ...existingMission,
        planet: bounty.lastKnownPlanet ?? bounty.planet,
        distance: bearing?.distance2d ?? existingMission.distance,
      });
      syncBrowserMissions();
    }

    pingSeq += 1;
    const entry = {
      seq: pingSeq,
      bountyId: cleanId,
      targetName: bounty.targetName,
      probeType,
      scope: PROBE_SPECS[probeType].scope,
      status,
      timestampMs: now,
      planet: planet ?? bounty.lastKnownPlanet ?? null,
      region: region ?? bounty.lastKnownRegion ?? null,
      coordinates: coords ? { ...coords } : null,
      bearing: bearing ? { ...bearing } : null,
      confidence,
      notes,
    };

    pingHistory.unshift(entry);
    while (pingHistory.length > maxPingHistory) {
      pingHistory.pop();
    }

    emit();
    return resultOk({ entry });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) return resultFail('invalid_time');
    const nextClock = Math.max(clockMs, nowMs);
    const clockChanged = nextClock !== clockMs;
    clockMs = nextClock;

    let updatedProbes = 0;
    for (let i = 0; i < inFlightProbes.length; i += 1) {
      const job = inFlightProbes[i];
      if (job.status === 'in_flight' && clockMs >= job.etaMs) {
        job.status = 'awaiting_result';
        updatedProbes += 1;
      }
    }

    if (clockChanged || updatedProbes > 0) {
      emit();
    }

    return resultOk({
      nowMs: clockMs,
      updatedProbes,
      activeCooldowns: {
        arakyd: Math.max(0, probes.arakyd.readyAtMs - clockMs),
        seeker: Math.max(0, probes.seeker.readyAtMs - clockMs),
      },
    });
  }

  function clearBounty(id) {
    const cleanId = normalizeKey(id);
    if (!cleanId) return resultFail('invalid_id');
    const bounty = bounties.get(cleanId);
    const hadMission = missionEntries.delete(cleanId);
    if (!bounty && !hadMission) return resultFail('not_found');

    if (bounty?.waypointId) {
      waypointsById.delete(bounty.waypointId);
    }
    bounties.delete(cleanId);
    for (let i = inFlightProbes.length - 1; i >= 0; i -= 1) {
      if (inFlightProbes[i].bountyId === cleanId) {
        inFlightProbes.splice(i, 1);
      }
    }
    if (selectedBountyId === cleanId) {
      selectedBountyId = bounties.keys().next().value ?? null;
    }
    syncBrowserMissions();
    emit();
    return resultOk({ removed: true, id: cleanId });
  }

  function buildProbeSnapshot(probe, now) {
    const remainingMs = Math.max(0, probe.readyAtMs - now);
    const progress = probe.cooldownMs > 0
      ? Math.max(0, Math.min(1, 1 - remainingMs / probe.cooldownMs))
      : 1;
    const activeJobs = inFlightProbes.filter((j) => j.probeType === probe.type).length;
    return {
      type: probe.type,
      label: probe.label,
      scope: probe.scope,
      description: probe.description,
      maxRange: probe.maxRange,
      cooldownMs: probe.cooldownMs,
      travelMs: probe.travelMs,
      lastDispatchedAtMs: probe.lastDispatchedAtMs,
      readyAtMs: probe.readyAtMs,
      remainingMs,
      progress,
      ready: remainingMs === 0,
      dispatchCount: probe.dispatchCount,
      activeJobs,
    };
  }

  function getSnapshot(explicitNowMs) {
    const now = currentNow(explicitNowMs);

    const bountyList = Array.from(bounties.values()).map((b) => {
      const wp = b.waypoint ? { ...b.waypoint } : null;
      const bearing = playerPosition && wp ? computeTargetBearing(playerPosition, wp) : null;
      const activeProbe = inFlightProbes.find((j) => j.bountyId === b.id) ?? null;
      return {
        id: b.id,
        targetName: b.targetName,
        title: b.title,
        description: b.description,
        creator: b.creator,
        difficulty: b.difficulty,
        reward: b.reward,
        status: b.status,
        missionType: b.missionType,
        planet: b.planet,
        region: b.region,
        lastKnownPlanet: b.lastKnownPlanet,
        lastKnownRegion: b.lastKnownRegion,
        waypoint: wp,
        waypointId: b.waypointId,
        bearing: bearing ? { ...bearing } : null,
        lastProbeType: b.lastProbeType,
        lastPingAtMs: b.lastPingAtMs,
        activeProbe: activeProbe ? { ...activeProbe } : null,
        updatedAtMs: b.updatedAtMs,
      };
    });

    bountyList.sort((a, b) => (b.reward - a.reward) || compareText(a.id, b.id));
    const selectedBounty = selectedBountyId
      ? (bountyList.find((b) => b.id === selectedBountyId) ?? null)
      : null;

    const arakydSnap = buildProbeSnapshot(probes.arakyd, now);
    const seekerSnap = buildProbeSnapshot(probes.seeker, now);
    const missionBrowserList = browser.getFiltered().map((m) => ({ ...m }));

    const snapshot = {
      nowMs: now,
      playerPosition: playerPosition ? { ...playerPosition } : null,
      selectedBountyId: selectedBounty ? selectedBounty.id : null,
      selectedBounty: selectedBounty ? { ...selectedBounty } : null,
      bounties: bountyList,
      probes: {
        arakyd: arakydSnap,
        seeker: seekerSnap,
      },
      inFlightProbes: inFlightProbes.map((j) => ({ ...j })),
      pingHistory: pingHistory.map((p) => ({
        ...p,
        coordinates: p.coordinates ? { ...p.coordinates } : null,
        bearing: p.bearing ? { ...p.bearing } : null,
      })),
      missionBrowser: missionBrowserList,
      terminalHits: terminalHits.map((t) => ({ ...t })),
      counts: {
        bounties: bountyList.length,
        trackedWithWaypoint: bountyList.filter((b) => b.waypoint !== null).length,
        inFlightProbes: inFlightProbes.length,
        pingHistory: pingHistory.length,
        terminalHits: terminalHits.length,
        missionBrowser: missionBrowserList.length,
      },
      schemas: {
        misoTag: MISO_TAG,
        waypTag: WAYP_TAG,
        misoFields: MISO_SHARED_SCHEMA.length,
        waypFields: WAYP_SHARED_SCHEMA.length,
        galaxyMessages: GALAXY_MESSAGE_NAMES.length,
      },
    };

    return deepFreeze(snapshot);
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of Array.from(subscribers)) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions so runtime state and other listeners remain healthy.
      }
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) return () => {};
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    bounties.clear();
    waypointsById.clear();
    missionEntries.clear();
    inFlightProbes.length = 0;
    pingHistory.length = 0;
    terminalHits.length = 0;
    selectedBountyId = null;
    pingSeq = 0;
    dispatchSeq = 0;
    terminalHitSeq = 0;
    if (!externalNow) {
      clockMs = initialNowMs;
    }
    playerPosition = normalizePlayerPosition(options.playerPosition);
    browser = new MissionBrowserModel({ maxMissions: maxBounties * 2 });
    probes.arakyd = createInitialProbeState(PROBE_SPECS.arakyd, probeConfig.arakyd.cooldownMs, probeConfig.arakyd.travelMs);
    probes.seeker = createInitialProbeState(PROBE_SPECS.seeker, probeConfig.seeker.cooldownMs, probeConfig.seeker.travelMs);
    emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectBounty,
    dispatchProbeDroid,
    recordPingResult,
    tick,
    clearBounty,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Re-export parseParityControllerPayload helper for mission-terminal callers.
export { parseParityControllerPayload };

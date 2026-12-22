// Live Projectiles, Client Events & WEAO Combat VFX runtime.
// Reuses existing SWG parity codecs and state models:
//   - lib/parity/combat-messages.js (CombatEffectTracker + all 5 projectile &
//     2 PlayClientEvent* messages + SlowDownEffectMessage)
//   - lib/parity/object-baselines.js (OBJECT_TAGS, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (WEAO package 3/6 decoders)
//   - lib/parity/controller-messages.js (OBJ_CONTROLLER_MESSAGE_OPCODE, parseObjControllerMessage)
//   - lib/parity/controller-wave7.js (CM_combatAimToClient 295, CM_removeSlowDownEffect 1094,
//     CM_clientIntendedTarget 1221)
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage, parseParityControllerPayload)
//
// Pure, zero-host-path, zero-DOM, zero-Node-dep ESM. Deterministic injectable clock.

import { CombatEffectTracker } from './combat-messages.js';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from './object-baselines.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  parseObjControllerMessage,
} from './controller-messages.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  parseParityMessage,
  parseParityObjectMessage,
  parseParityControllerPayload,
} from './index.js';

export const PROJECTILE_EVENT_MESSAGE_NAMES = Object.freeze([
  'CreateProjectileMessage',
  'CreateClientProjectileMessage',
  'CreateClientProjectileObjectToObjectMessage',
  'CreateClientProjectileObjectToLocationMessage',
  'CreateClientProjectileLocationToObjectMessage',
  'PlayClientEventObjectMessage',
  'PlayClientEventLocMessage',
]);

export const PROJECTILE_EVENT_CM_CODES = Object.freeze({
  CM_combatAimToClient: CONTROLLER_WAVE7_CODES.CM_combatAimToClient,
  CM_removeSlowDownEffect: CONTROLLER_WAVE7_CODES.CM_removeSlowDownEffect,
  CM_clientIntendedTarget: CONTROLLER_WAVE7_CODES.CM_clientIntendedTarget,
});

export const DEFAULT_PROJECTILES_EVENTS_OPTIONS = Object.freeze({
  maxProjectiles: 256,
  maxEventLog: 256,
  maxWeapons: 128,
  maxTargets: 256,
  maxSlowDowns: 64,
  defaultSpeed: 60,
  defaultExpirationSec: 2.5,
  initialNowMs: 0,
});

const PROJECTILE_TYPE_SET = new Set([
  'CreateProjectileMessage',
  'CreateClientProjectileMessage',
  'CreateClientProjectileObjectToObjectMessage',
  'CreateClientProjectileObjectToLocationMessage',
  'CreateClientProjectileLocationToObjectMessage',
]);

const HANDLED_CM_CODES = new Set([
  PROJECTILE_EVENT_CM_CODES.CM_combatAimToClient,
  PROJECTILE_EVENT_CM_CODES.CM_removeSlowDownEffect,
  PROJECTILE_EVENT_CM_CODES.CM_clientIntendedTarget,
]);

const MAX_CAP = 10_000;
const BASELINES_OPCODE = 0x68a75f0c;
const DELTAS_OPCODE = 0x12862153;

const ELEMENTAL_LABELS = Object.freeze([
  [32, 'heat'],
  [64, 'cold'],
  [128, 'acid'],
  [256, 'electricity'],
  [512, 'env-heat'],
  [1024, 'env-cold'],
  [2048, 'env-acid'],
  [4096, 'env-electricity'],
]);

const DAMAGE_TYPE_LABELS = Object.freeze([
  [1, 'kinetic'],
  [2, 'energy'],
  [4, 'blast'],
  [8, 'stun'],
  [16, 'restraint'],
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp01(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function positiveInt(value, fallback, max = MAX_CAP) {
  if (!Number.isInteger(value) || value < 1 || value > max) return fallback;
  return value;
}

function positiveFinite(value, fallback) {
  return isFiniteNumber(value) && value > 0 ? value : fallback;
}

function nonNegativeFinite(value, fallback) {
  return isFiniteNumber(value) && value >= 0 ? value : fallback;
}

function normalizeId(value, fallback = '0') {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    if (isForbiddenKey(trimmed)) return null;
    return trimmed;
  }
  return null;
}

function readVec3(input) {
  if (!input || typeof input !== 'object') return null;
  if (Array.isArray(input)) {
    if (input.length < 3) return null;
    const [x, y, z] = input;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
    return { x, y, z };
  }
  const { x, y, z } = input;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  return { x, y, z };
}

function hasAnyNonFiniteCoord(input) {
  if (input === undefined || input === null) return false;
  if (typeof input !== 'object') return true;
  if (Array.isArray(input)) {
    return input.length < 3 || !isFiniteNumber(input[0]) || !isFiniteNumber(input[1]) || !isFiniteNumber(input[2]);
  }
  return !isFiniteNumber(input.x) || !isFiniteNumber(input.y) || !isFiniteNumber(input.z);
}

function deriveElementLabel(elementalType, damageType) {
  const elem = Number.isInteger(elementalType) ? elementalType : 0;
  for (const [mask, label] of ELEMENTAL_LABELS) {
    if ((elem & mask) !== 0) return label;
  }
  const dmg = Number.isInteger(damageType) ? damageType : 0;
  for (const [mask, label] of ELEMENTAL_LABELS) {
    if ((dmg & mask) !== 0) return label;
  }
  for (const [mask, label] of DAMAGE_TYPE_LABELS) {
    if ((dmg & mask) !== 0) return label;
  }
  return 'none';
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

function evictOldest(map, maxSize) {
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function asUint8(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached) return null;
    return new Uint8Array(backing, bytes.byteOffset, bytes.byteLength);
  } catch {
    return null;
  }
}

function interpolateVec3(origin, target, progress) {
  const t = clamp01(progress);
  return {
    x: origin.x + (target.x - origin.x) * t,
    y: origin.y + (target.y - origin.y) * t,
    z: origin.z + (target.z - origin.z) * t,
  };
}

function computeProjectileView(entry, nowMs) {
  const elapsedMs = Math.max(0, nowMs - entry.spawnTimeMs);
  const flightProgress = entry.flightDurationMs > 0
    ? clamp01(elapsedMs / entry.flightDurationMs)
    : 1;
  const position = interpolateVec3(entry.origin, entry.target, flightProgress);
  const remainingMs = Math.max(0, entry.expiresAtMs - nowMs);
  const out = {
    id: entry.id,
    type: entry.type,
    weaponObjectTemplateName: entry.weaponObjectTemplateName,
    sourceId: entry.sourceId,
    sourceHardpoint: entry.sourceHardpoint,
    targetId: entry.targetId,
    targetHardpoint: entry.targetHardpoint,
    startCell: entry.startCell,
    origin: { x: entry.origin.x, y: entry.origin.y, z: entry.origin.z },
    target: { x: entry.target.x, y: entry.target.y, z: entry.target.z },
    position,
    direction: { x: entry.direction.x, y: entry.direction.y, z: entry.direction.z },
    speed: entry.speed,
    travelDistance: entry.travelDistance,
    expirationSec: entry.expirationSec,
    flightDurationMs: entry.flightDurationMs,
    spawnTimeMs: entry.spawnTimeMs,
    expiresAtMs: entry.expiresAtMs,
    elapsedMs,
    remainingMs,
    progress: flightProgress,
    trail: entry.trail,
    trailArgb: entry.trailArgb,
  };
  if (entry.type === 'CreateProjectileMessage') {
    out.shipId = entry.shipId;
    out.weaponIndex = entry.weaponIndex;
    out.projectileIndex = entry.projectileIndex;
    out.targetedComponent = entry.targetedComponent;
    out.syncStampLong = entry.syncStampLong;
  }
  return out;
}

function cloneWeaponProfile(profile) {
  return {
    objectId: profile.objectId,
    wireTag: profile.wireTag,
    objectName: profile.objectName,
    appearanceData: profile.appearanceData,
    attackSpeed: profile.attackSpeed,
    speed: profile.speed,
    accuracy: profile.accuracy,
    minRange: profile.minRange,
    maxRange: profile.maxRange,
    minDamage: profile.minDamage,
    maxDamage: profile.maxDamage,
    damageType: profile.damageType,
    elementalType: profile.elementalType,
    elementalValue: profile.elementalValue,
    element: profile.element,
    weaponType: profile.weaponType,
    condition: profile.condition,
    damageTaken: profile.damageTaken,
    maxHitPoints: profile.maxHitPoints,
    inCombat: profile.inCombat,
    updatedAtMs: profile.updatedAtMs,
  };
}

function createEmptyWeaponProfile(objectId, nowMs) {
  return {
    objectId,
    wireTag: OBJECT_TAGS.WEAO,
    objectName: '',
    appearanceData: '',
    attackSpeed: 0,
    speed: 0,
    accuracy: 0,
    minRange: 0,
    maxRange: 0,
    minDamage: null,
    maxDamage: null,
    damageType: 0,
    elementalType: 0,
    elementalValue: 0,
    element: 'none',
    weaponType: 0,
    condition: 0,
    damageTaken: 0,
    maxHitPoints: 0,
    inCombat: false,
    updatedAtMs: nowMs,
  };
}

function cloneEventEntry(entry) {
  const out = {
    seq: entry.seq,
    kind: entry.kind,
    type: entry.type,
    timestampMs: entry.timestampMs,
  };
  if (entry.kind === 'event-object') {
    out.eventName = entry.eventName;
    out.hardpoint = entry.hardpoint;
    out.objectId = entry.objectId;
  } else if (entry.kind === 'event-loc') {
    out.eventSourceName = entry.eventSourceName;
    out.eventDestName = entry.eventDestName;
    out.planet = entry.planet;
    out.location = { x: entry.location.x, y: entry.location.y, z: entry.location.z };
    out.cell = entry.cell;
    out.terrainDelta = entry.terrainDelta;
  } else if (entry.kind === 'controller') {
    out.code = entry.code;
    out.actorId = entry.actorId;
    out.targetId = entry.targetId;
    if (entry.removedCount !== undefined) out.removedCount = entry.removedCount;
  }
  return out;
}

function cloneSlowDown(sd) {
  return {
    source: sd.source,
    target: sd.target,
    coneLength: sd.coneLength,
    coneAngle: sd.coneAngle,
    slopeAngle: sd.slopeAngle,
    expireTime: sd.expireTime,
  };
}

function normalizeControllerCode(msg) {
  if (Number.isInteger(msg.code) && HANDLED_CM_CODES.has(msg.code)) {
    return msg.code;
  }
  if (typeof msg.type === 'string' && Object.hasOwn(PROJECTILE_EVENT_CM_CODES, msg.type)) {
    return PROJECTILE_EVENT_CM_CODES[msg.type];
  }
  return null;
}

export function createProjectilesEventsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};

  const maxProjectiles = positiveInt(
    options.maxProjectiles,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.maxProjectiles,
  );
  const maxEventLog = positiveInt(
    options.maxEventLog,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.maxEventLog,
  );
  const maxWeapons = positiveInt(
    options.maxWeapons,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.maxWeapons,
  );
  const maxTargets = positiveInt(
    options.maxTargets,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.maxTargets,
  );
  const maxSlowDowns = positiveInt(
    options.maxSlowDowns,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.maxSlowDowns,
  );
  const defaultSpeed = positiveFinite(
    options.defaultSpeed,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.defaultSpeed,
  );
  const defaultExpirationSec = positiveFinite(
    options.defaultExpirationSec,
    DEFAULT_PROJECTILES_EVENTS_OPTIONS.defaultExpirationSec,
  );
  const initialNowMs = isFiniteNumber(options.initialNowMs)
    ? options.initialNowMs
    : DEFAULT_PROJECTILES_EVENTS_OPTIONS.initialNowMs;
  const clockFn = typeof options.now === 'function' ? options.now : null;
  const resolvePositionFn = typeof options.getObjectPosition === 'function'
    ? options.getObjectPosition
    : null;

  const seedPositions = new Map();
  if (options.entityPositions && typeof options.entityPositions === 'object' && !Array.isArray(options.entityPositions)) {
    for (const [rawKey, rawPos] of Object.entries(options.entityPositions)) {
      if (isForbiddenKey(rawKey)) continue;
      const id = normalizeId(rawKey, null);
      const pos = readVec3(rawPos);
      if (id && pos) seedPositions.set(id, pos);
    }
  }

  const tracker = new CombatEffectTracker({ maxProjectiles, maxSlowDowns });
  const listeners = new Set();

  let currentNowMs = initialNowMs;
  let nextProjectileSeq = 1;
  let nextEventSeq = 1;
  const projectiles = new Map();
  const weapons = new Map();
  const eventLog = [];
  const aimTargets = new Map();
  const intendedTargets = new Map();
  let slowDowns = [];
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    ignoredPackets: 0,
    rejectedCount: 0,
    projectilesSpawned: 0,
    projectilesExpired: 0,
    eventsQueued: 0,
    weaponUpdates: 0,
    controllerUpdates: 0,
    slowDownsRemoved: 0,
    lastError: null,
  };

  function readClock(explicitNowMs) {
    if (isFiniteNumber(explicitNowMs)) return explicitNowMs;
    if (clockFn) {
      const value = clockFn();
      if (isFiniteNumber(value)) return value;
    }
    return currentNowMs;
  }

  function resolveObjectPosition(objectId) {
    if (objectId && objectId !== '0') {
      if (resolvePositionFn) {
        const resolved = readVec3(resolvePositionFn(objectId));
        if (resolved) return resolved;
      }
      const seeded = seedPositions.get(objectId);
      if (seeded) return { x: seeded.x, y: seeded.y, z: seeded.z };
    }
    return { x: 0, y: 0, z: 0 };
  }

  function pushEvent(entry) {
    eventLog.push(entry);
    while (eventLog.length > maxEventLog) {
      eventLog.shift();
    }
    stats.eventsQueued += 1;
  }

  function sweepExpired(nowMs) {
    let expired = 0;
    for (const [id, entry] of projectiles.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        projectiles.delete(id);
        expired += 1;
      }
    }
    if (expired > 0) {
      stats.projectilesExpired += expired;
    }
    return expired;
  }

  function buildActiveProjectilesView(nowMs) {
    const out = [];
    for (const entry of projectiles.values()) {
      if (nowMs >= entry.expiresAtMs) continue;
      out.push(computeProjectileView(entry, nowMs));
    }
    return out;
  }

  function buildSnapshot(nowMs) {
    const t = readClock(nowMs);
    const weaponsObj = [];
    for (const profile of weapons.values()) {
      weaponsObj.push(cloneWeaponProfile(profile));
    }
    const aimList = [];
    for (const rec of aimTargets.values()) {
      aimList.push({
        actorId: rec.actorId,
        aimTargetId: rec.aimTargetId,
        updatedAtMs: rec.updatedAtMs,
      });
    }
    const intendedList = [];
    for (const rec of intendedTargets.values()) {
      intendedList.push({
        actorId: rec.actorId,
        intendedTargetId: rec.intendedTargetId,
        updatedAtMs: rec.updatedAtMs,
      });
    }
    return deepFreeze({
      nowMs: t,
      projectiles: buildActiveProjectilesView(t),
      weapons: weaponsObj,
      events: eventLog.map(cloneEventEntry),
      aimTargets: aimList,
      intendedTargets: intendedList,
      slowDowns: slowDowns.map(cloneSlowDown),
      stats: { ...stats },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function applyProjectileMessage(msg, nowMs) {
    const type = msg.type;
    let origin = null;
    let target = null;
    let direction = null;
    let speed = defaultSpeed;
    let expirationSec = defaultExpirationSec;
    let sourceId = '0';
    let sourceHardpoint = '';
    let targetId = '0';
    let targetHardpoint = '';
    let startCell = '0';
    let weaponObjectTemplateName = typeof msg.weaponObjectTemplateName === 'string'
      ? msg.weaponObjectTemplateName
      : '';
    let trail = Boolean(msg.trail);
    let trailArgb = Number.isInteger(msg.trailArgb) ? msg.trailArgb >>> 0 : 0;
    let shipId;
    let weaponIndex;
    let projectileIndex;
    let targetedComponent;
    let syncStampLong;

    if (type === 'CreateProjectileMessage') {
      if (hasAnyNonFiniteCoord(msg.startPosition) || hasAnyNonFiniteCoord(msg.direction)) {
        return { applied: false, reason: 'nonFinite' };
      }
      origin = readVec3(msg.startPosition);
      const rawDir = readVec3(msg.direction);
      if (!origin || !rawDir) return { applied: false, reason: 'invalidValue' };
      if (msg.speed !== undefined) {
        if (!isFiniteNumber(msg.speed) || msg.speed <= 0) {
          return { applied: false, reason: 'nonFinite' };
        }
        speed = msg.speed;
      }
      if (msg.expiration !== undefined) {
        if (!isFiniteNumber(msg.expiration) || msg.expiration <= 0) {
          return { applied: false, reason: 'nonFinite' };
        }
        expirationSec = msg.expiration;
      }
      const mag = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
      direction = mag > 1e-8
        ? { x: rawDir.x / mag, y: rawDir.y / mag, z: rawDir.z / mag }
        : { x: 0, y: 0, z: 0 };
      const reach = speed * expirationSec;
      target = {
        x: origin.x + direction.x * reach,
        y: origin.y + direction.y * reach,
        z: origin.z + direction.z * reach,
      };
      shipId = Number.isInteger(msg.shipId) ? msg.shipId : 0;
      weaponIndex = Number.isInteger(msg.weaponIndex) ? msg.weaponIndex : 0;
      projectileIndex = Number.isInteger(msg.projectileIndex) ? msg.projectileIndex : 0;
      targetedComponent = Number.isInteger(msg.targetedComponent) ? msg.targetedComponent : 0;
      syncStampLong = Number.isInteger(msg.syncStampLong) ? msg.syncStampLong >>> 0 : 0;
    } else {
      if (msg.speed !== undefined && (!isFiniteNumber(msg.speed) || msg.speed <= 0)) {
        return { applied: false, reason: 'nonFinite' };
      }
      if (msg.expiration !== undefined && (!isFiniteNumber(msg.expiration) || msg.expiration <= 0)) {
        return { applied: false, reason: 'nonFinite' };
      }
      speed = positiveFinite(msg.speed, defaultSpeed);
      expirationSec = positiveFinite(msg.expiration, defaultExpirationSec);

      if (msg.startCell !== undefined) {
        const cellNorm = normalizeId(msg.startCell, null);
        if (cellNorm === null) return { applied: false, reason: 'invalidKey' };
        startCell = cellNorm;
      }
      if (msg.sourceId !== undefined) {
        const srcNorm = normalizeId(msg.sourceId, null);
        if (srcNorm === null) return { applied: false, reason: 'invalidKey' };
        sourceId = srcNorm;
      }
      if (msg.targetId !== undefined) {
        const tgtNorm = normalizeId(msg.targetId, null);
        if (tgtNorm === null) return { applied: false, reason: 'invalidKey' };
        targetId = tgtNorm;
      }
      sourceHardpoint = typeof msg.sourceHardpoint === 'string' ? msg.sourceHardpoint : '';
      targetHardpoint = typeof msg.targetHardpoint === 'string' ? msg.targetHardpoint : '';

      if (type === 'CreateClientProjectileMessage') {
        if (hasAnyNonFiniteCoord(msg.startLocation) || hasAnyNonFiniteCoord(msg.endLocation)) {
          return { applied: false, reason: 'nonFinite' };
        }
        origin = readVec3(msg.startLocation);
        target = readVec3(msg.endLocation);
        if (!origin || !target) return { applied: false, reason: 'invalidValue' };
      } else if (type === 'CreateClientProjectileObjectToObjectMessage') {
        origin = resolveObjectPosition(sourceId);
        target = resolveObjectPosition(targetId);
      } else if (type === 'CreateClientProjectileObjectToLocationMessage') {
        if (hasAnyNonFiniteCoord(msg.targetLocation)) {
          return { applied: false, reason: 'nonFinite' };
        }
        origin = resolveObjectPosition(sourceId);
        target = readVec3(msg.targetLocation);
        if (!target) return { applied: false, reason: 'invalidValue' };
      } else if (type === 'CreateClientProjectileLocationToObjectMessage') {
        if (hasAnyNonFiniteCoord(msg.startLocation)) {
          return { applied: false, reason: 'nonFinite' };
        }
        origin = readVec3(msg.startLocation);
        target = resolveObjectPosition(targetId);
        if (!origin) return { applied: false, reason: 'invalidValue' };
      }

      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      const dz = target.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      direction = dist > 1e-8
        ? { x: dx / dist, y: dy / dist, z: dz / dist }
        : { x: 0, y: 0, z: 0 };
    }

    const travelDistance = Math.hypot(
      target.x - origin.x,
      target.y - origin.y,
      target.z - origin.z,
    );
    if (!isFiniteNumber(travelDistance)) {
      return { applied: false, reason: 'nonFinite' };
    }

    const flightDurationMs = travelDistance > 0 && speed > 0
      ? (travelDistance / speed) * 1000
      : expirationSec * 1000;
    const expiresAtMs = nowMs + expirationSec * 1000;
    if (!isFiniteNumber(flightDurationMs) || !isFiniteNumber(expiresAtMs)) {
      return { applied: false, reason: 'nonFinite' };
    }

    tracker.apply(msg);
    const id = nextProjectileSeq++;
    const entry = {
      id,
      type,
      weaponObjectTemplateName,
      sourceId,
      sourceHardpoint,
      targetId,
      targetHardpoint,
      startCell,
      origin,
      target,
      direction,
      speed,
      travelDistance,
      expirationSec,
      flightDurationMs,
      spawnTimeMs: nowMs,
      expiresAtMs,
      trail,
      trailArgb,
      shipId,
      weaponIndex,
      projectileIndex,
      targetedComponent,
      syncStampLong,
    };

    projectiles.set(id, entry);
    evictOldest(projectiles, maxProjectiles);
    stats.projectilesSpawned += 1;
    return { applied: true, projectileId: id };
  }

  function applyClientEventObject(msg, nowMs) {
    const objectId = normalizeId(msg.objectId, null);
    if (objectId === null) return { applied: false, reason: 'invalidKey' };
    tracker.apply(msg);
    const entry = {
      seq: nextEventSeq++,
      kind: 'event-object',
      type: 'PlayClientEventObjectMessage',
      timestampMs: nowMs,
      eventName: typeof msg.eventName === 'string' ? msg.eventName : '',
      hardpoint: typeof msg.hardpoint === 'string' ? msg.hardpoint : '',
      objectId,
    };
    pushEvent(entry);
    return { applied: true, seq: entry.seq };
  }

  function applyClientEventLoc(msg, nowMs) {
    if (hasAnyNonFiniteCoord(msg.location)) return { applied: false, reason: 'nonFinite' };
    const location = readVec3(msg.location);
    if (!location) return { applied: false, reason: 'invalidValue' };
    if (msg.terrainDelta !== undefined && !isFiniteNumber(msg.terrainDelta)) {
      return { applied: false, reason: 'nonFinite' };
    }
    const cell = normalizeId(msg.cell, null);
    if (cell === null) return { applied: false, reason: 'invalidKey' };

    tracker.apply(msg);
    const entry = {
      seq: nextEventSeq++,
      kind: 'event-loc',
      type: 'PlayClientEventLocMessage',
      timestampMs: nowMs,
      eventSourceName: typeof msg.eventSourceName === 'string' ? msg.eventSourceName : '',
      eventDestName: typeof msg.eventDestName === 'string' ? msg.eventDestName : '',
      planet: typeof msg.planet === 'string' ? msg.planet : '',
      location,
      cell,
      terrainDelta: isFiniteNumber(msg.terrainDelta) ? msg.terrainDelta : 0,
    };
    pushEvent(entry);
    return { applied: true, seq: entry.seq };
  }

  function applySlowDown(msg) {
    const source = normalizeId(msg.source, null);
    const target = normalizeId(msg.target, null);
    if (source === null || target === null) return { applied: false, reason: 'invalidKey' };
    const coneLength = msg.coneLength === undefined ? 0 : msg.coneLength;
    const coneAngle = msg.coneAngle === undefined ? 0 : msg.coneAngle;
    const slopeAngle = msg.slopeAngle === undefined ? 0 : msg.slopeAngle;
    const expireTime = msg.expireTime === undefined ? 0 : msg.expireTime;
    if (
      !isFiniteNumber(coneLength) ||
      !isFiniteNumber(coneAngle) ||
      !isFiniteNumber(slopeAngle) ||
      !isFiniteNumber(expireTime)
    ) {
      return { applied: false, reason: 'nonFinite' };
    }
    const normalized = {
      type: 'SlowDownEffectMessage',
      source,
      target,
      coneLength,
      coneAngle,
      slopeAngle,
      expireTime: expireTime <= 0 ? 0 : Math.min(0xffffffff, Math.trunc(expireTime)),
    };
    tracker.apply(normalized);
    slowDowns.push({
      source: normalized.source,
      target: normalized.target,
      coneLength: normalized.coneLength,
      coneAngle: normalized.coneAngle,
      slopeAngle: normalized.slopeAngle,
      expireTime: normalized.expireTime,
    });
    while (slowDowns.length > maxSlowDowns) {
      slowDowns.shift();
    }
    return { applied: true };
  }

  function applyWeaponBaselineOrDelta(msg, nowMs) {
    const wireTag = msg.wireTag ?? OBJECT_TAGS.WEAO;
    if (wireTag !== OBJECT_TAGS.WEAO && wireTag !== 'WEAO') {
      return { applied: false, reason: 'unsupportedTag' };
    }
    const rawTarget = msg.target ?? msg.objectId;
    const objectId = normalizeId(rawTarget, null);
    if (!objectId || objectId === '0') return { applied: false, reason: 'invalidKey' };

    const fields = msg.fields && typeof msg.fields === 'object' && !Array.isArray(msg.fields)
      ? msg.fields
      : msg;
    const isBaseline = msg.type === 'BaselinesMessage' || msg.type === 'WeaponBaseline';
    const isPackage3 = msg.packageId === undefined || msg.packageId === BASELINE_PACKAGE_IDS.SHARED;
    const isPackage6 = msg.packageId === BASELINE_PACKAGE_IDS.SHARED_NP;
    if (!isPackage3 && !isPackage6) {
      return { applied: false, reason: 'unsupportedPackage' };
    }

    const numericKeys = [
      'attackSpeed',
      'speed',
      'accuracy',
      'minRange',
      'maxRange',
      'minDamage',
      'maxDamage',
      'damageType',
      'elementalType',
      'elementalValue',
      'weaponType',
      'condition',
      'damageTaken',
      'maxHitPoints',
    ];
    for (const key of numericKeys) {
      if (Object.hasOwn(fields, key) && fields[key] !== null && fields[key] !== undefined) {
        if (!isFiniteNumber(fields[key])) {
          return { applied: false, reason: 'nonFinite' };
        }
      }
    }

    const existing = weapons.get(objectId);
    let profile;
    if (isBaseline && isPackage3) {
      profile = createEmptyWeaponProfile(objectId, nowMs);
      if (existing) {
        profile.weaponType = existing.weaponType;
        profile.inCombat = existing.inCombat;
        profile.minDamage = existing.minDamage;
        profile.maxDamage = existing.maxDamage;
      }
    } else {
      profile = existing ? cloneWeaponProfile(existing) : createEmptyWeaponProfile(objectId, nowMs);
    }

    if (Object.hasOwn(fields, 'objectName') && typeof fields.objectName === 'string') {
      profile.objectName = fields.objectName;
    }
    if (Object.hasOwn(fields, 'appearanceData') && typeof fields.appearanceData === 'string') {
      profile.appearanceData = fields.appearanceData;
    }
    if (Object.hasOwn(fields, 'attackSpeed') && isFiniteNumber(fields.attackSpeed)) {
      profile.attackSpeed = Math.max(0, fields.attackSpeed);
      profile.speed = profile.attackSpeed;
    }
    if (Object.hasOwn(fields, 'speed') && isFiniteNumber(fields.speed)) {
      profile.speed = Math.max(0, fields.speed);
      if (!Object.hasOwn(fields, 'attackSpeed')) {
        profile.attackSpeed = profile.speed;
      }
    }
    if (Object.hasOwn(fields, 'accuracy') && isFiniteNumber(fields.accuracy)) {
      profile.accuracy = Math.trunc(fields.accuracy);
    }
    if (Object.hasOwn(fields, 'minRange') && isFiniteNumber(fields.minRange)) {
      profile.minRange = nonNegativeFinite(fields.minRange, profile.minRange);
    }
    if (Object.hasOwn(fields, 'maxRange') && isFiniteNumber(fields.maxRange)) {
      profile.maxRange = nonNegativeFinite(fields.maxRange, profile.maxRange);
    }
    if (Object.hasOwn(fields, 'minDamage')) {
      profile.minDamage = isFiniteNumber(fields.minDamage) ? fields.minDamage : null;
    }
    if (Object.hasOwn(fields, 'maxDamage')) {
      profile.maxDamage = isFiniteNumber(fields.maxDamage) ? fields.maxDamage : null;
    }
    if (Object.hasOwn(fields, 'damageType') && isFiniteNumber(fields.damageType)) {
      profile.damageType = Math.trunc(fields.damageType);
    }
    if (Object.hasOwn(fields, 'elementalType') && isFiniteNumber(fields.elementalType)) {
      profile.elementalType = Math.trunc(fields.elementalType);
    }
    if (Object.hasOwn(fields, 'elementalValue') && isFiniteNumber(fields.elementalValue)) {
      profile.elementalValue = Math.trunc(fields.elementalValue);
    }
    if (Object.hasOwn(fields, 'weaponType') && isFiniteNumber(fields.weaponType)) {
      profile.weaponType = Math.trunc(fields.weaponType);
    }
    if (Object.hasOwn(fields, 'condition') && isFiniteNumber(fields.condition)) {
      profile.condition = Math.trunc(fields.condition);
    }
    if (Object.hasOwn(fields, 'damageTaken') && isFiniteNumber(fields.damageTaken)) {
      profile.damageTaken = Math.trunc(fields.damageTaken);
    }
    if (Object.hasOwn(fields, 'maxHitPoints') && isFiniteNumber(fields.maxHitPoints)) {
      profile.maxHitPoints = Math.trunc(fields.maxHitPoints);
    }
    if (Object.hasOwn(fields, 'inCombat')) {
      profile.inCombat = Boolean(fields.inCombat);
    }
    if (Object.hasOwn(fields, 'element') && typeof fields.element === 'string' && fields.element) {
      profile.element = fields.element;
    } else {
      profile.element = deriveElementLabel(profile.elementalType, profile.damageType);
    }

    profile.updatedAtMs = nowMs;
    weapons.delete(objectId);
    weapons.set(objectId, profile);
    evictOldest(weapons, maxWeapons);
    stats.weaponUpdates += 1;
    return { applied: true, objectId };
  }

  function applyControllerMessage(code, msg, nowMs) {
    const actorId = normalizeId(msg.target ?? msg.actorId, null);
    if (actorId === null) return { applied: false, reason: 'invalidKey' };

    if (code === PROJECTILE_EVENT_CM_CODES.CM_combatAimToClient) {
      const aimTargetId = normalizeId(msg.id ?? msg.targetId, null);
      if (aimTargetId === null) return { applied: false, reason: 'invalidKey' };
      aimTargets.delete(actorId);
      aimTargets.set(actorId, {
        actorId,
        aimTargetId,
        updatedAtMs: nowMs,
      });
      evictOldest(aimTargets, maxTargets);
      stats.controllerUpdates += 1;
      pushEvent({
        seq: nextEventSeq++,
        kind: 'controller',
        type: 'CM_combatAimToClient',
        code,
        actorId,
        targetId: aimTargetId,
        timestampMs: nowMs,
      });
      return { applied: true, code, actorId, targetId: aimTargetId };
    }

    if (code === PROJECTILE_EVENT_CM_CODES.CM_clientIntendedTarget) {
      const intendedTargetId = normalizeId(msg.id ?? msg.targetId, null);
      if (intendedTargetId === null) return { applied: false, reason: 'invalidKey' };
      intendedTargets.delete(actorId);
      intendedTargets.set(actorId, {
        actorId,
        intendedTargetId,
        updatedAtMs: nowMs,
      });
      evictOldest(intendedTargets, maxTargets);
      stats.controllerUpdates += 1;
      pushEvent({
        seq: nextEventSeq++,
        kind: 'controller',
        type: 'CM_clientIntendedTarget',
        code,
        actorId,
        targetId: intendedTargetId,
        timestampMs: nowMs,
      });
      return { applied: true, code, actorId, targetId: intendedTargetId };
    }

    if (code === PROJECTILE_EVENT_CM_CODES.CM_removeSlowDownEffect) {
      const before = slowDowns.length;
      if (actorId === '0') {
        slowDowns = [];
      } else {
        slowDowns = slowDowns.filter((sd) => sd.target !== actorId && sd.source !== actorId);
      }
      const removedCount = before - slowDowns.length;
      stats.slowDownsRemoved += removedCount;
      stats.controllerUpdates += 1;
      pushEvent({
        seq: nextEventSeq++,
        kind: 'controller',
        type: 'CM_removeSlowDownEffect',
        code,
        actorId,
        targetId: actorId,
        removedCount,
        timestampMs: nowMs,
      });
      return { applied: true, code, actorId, removedCount };
    }

    return { applied: false, reason: 'unhandledController' };
  }

  function applyMessage(msg, explicitNowMs) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      stats.rejectedCount += 1;
      return { applied: false, reason: 'invalidMessage' };
    }

    const nowMs = readClock(explicitNowMs);
    if (isFiniteNumber(explicitNowMs) && explicitNowMs > currentNowMs) {
      currentNowMs = explicitNowMs;
    } else if (clockFn && nowMs > currentNowMs) {
      currentNowMs = nowMs;
    }

    let result;
    try {
      const cmCode = normalizeControllerCode(msg);
      if (cmCode !== null) {
        result = applyControllerMessage(cmCode, msg, currentNowMs);
      } else if (PROJECTILE_TYPE_SET.has(msg.type)) {
        result = applyProjectileMessage(msg, currentNowMs);
      } else if (msg.type === 'PlayClientEventObjectMessage') {
        result = applyClientEventObject(msg, currentNowMs);
      } else if (msg.type === 'PlayClientEventLocMessage') {
        result = applyClientEventLoc(msg, currentNowMs);
      } else if (msg.type === 'SlowDownEffectMessage') {
        result = applySlowDown(msg);
      } else if (
        msg.type === 'BaselinesMessage' ||
        msg.type === 'DeltasMessage' ||
        msg.type === 'WeaponBaseline' ||
        msg.type === 'WeaponDelta'
      ) {
        result = applyWeaponBaselineOrDelta(msg, currentNowMs);
      } else {
        return { applied: false, reason: 'unhandled', type: msg.type };
      }
    } catch (err) {
      stats.rejectedCount += 1;
      stats.lastError = err?.message ?? String(err);
      return { applied: false, reason: 'error', error: stats.lastError };
    }

    if (result.applied) {
      stats.messagesApplied += 1;
      stats.lastError = null;
      emit();
    } else if (result.reason === 'nonFinite' || result.reason === 'invalidKey' || result.reason === 'invalidValue') {
      stats.rejectedCount += 1;
    }
    return { ...result, type: msg.type };
  }

  function applyPacket(bytes, explicitNowMs) {
    const u8 = asUint8(bytes);
    if (!u8 || u8.byteLength < 6) {
      stats.ignoredPackets += 1;
      return { applied: false, reason: 'invalidPacket' };
    }

    try {
      const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const cmd = view.getUint32(2, true);

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        const env = parseObjControllerMessage(u8);
        if (!HANDLED_CM_CODES.has(env.code)) {
          stats.ignoredPackets += 1;
          return { applied: false, reason: 'unhandledController', code: env.code };
        }
        const decoded = parseParityControllerPayload(env.code, env.rawPayload);
        if (!decoded) {
          stats.ignoredPackets += 1;
          return { applied: false, reason: 'unknownControllerPayload', code: env.code };
        }
        const res = applyMessage(
          {
            ...decoded,
            target: env.target,
            flags: env.flags,
            value: env.value,
          },
          explicitNowMs,
        );
        if (res.applied) stats.packetsApplied += 1;
        else stats.ignoredPackets += 1;
        return res;
      }

      if (cmd === BASELINES_OPCODE || cmd === DELTAS_OPCODE) {
        const objMsg = parseParityObjectMessage(u8);
        if (!objMsg || !objMsg.supported || objMsg.wireTag !== OBJECT_TAGS.WEAO) {
          stats.ignoredPackets += 1;
          return { applied: false, reason: 'unhandledObjectPacket' };
        }
        const res = applyMessage(objMsg, explicitNowMs);
        if (res.applied) stats.packetsApplied += 1;
        else stats.ignoredPackets += 1;
        return res;
      }

      const decoded = parseParityMessage(u8);
      if (!decoded) {
        stats.ignoredPackets += 1;
        return { applied: false, reason: 'unknownPacket' };
      }
      const res = applyMessage(decoded, explicitNowMs);
      if (res.applied) stats.packetsApplied += 1;
      else stats.ignoredPackets += 1;
      return res;
    } catch (err) {
      stats.ignoredPackets += 1;
      stats.lastError = err?.message ?? String(err);
      return { applied: false, reason: 'decodeError', error: stats.lastError };
    }
  }

  function tick(nowMs) {
    const t = readClock(nowMs);
    if (!isFiniteNumber(t)) {
      return deepFreeze({ nowMs: currentNowMs, activeCount: projectiles.size, expiredCount: 0 });
    }
    const prevNowMs = currentNowMs;
    if (t > currentNowMs) {
      currentNowMs = t;
    }
    const expiredCount = sweepExpired(currentNowMs);
    if (expiredCount > 0 || (currentNowMs !== prevNowMs && projectiles.size > 0)) {
      emit();
    }
    return deepFreeze({
      nowMs: currentNowMs,
      activeCount: projectiles.size,
      expiredCount,
    });
  }

  function getActiveProjectiles(nowMs) {
    const t = readClock(nowMs);
    return deepFreeze(buildActiveProjectilesView(t));
  }

  function getWeaponProfile(objectId) {
    const key = normalizeId(objectId, null);
    if (!key || key === '0') return null;
    const profile = weapons.get(key);
    return profile ? deepFreeze(cloneWeaponProfile(profile)) : null;
  }

  function getEventLog() {
    return deepFreeze(eventLog.map(cloneEventEntry));
  }

  function clearLog() {
    eventLog.length = 0;
    emit();
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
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
    tracker.clear();
    projectiles.clear();
    weapons.clear();
    eventLog.length = 0;
    aimTargets.clear();
    intendedTargets.clear();
    slowDowns = [];
    currentNowMs = initialNowMs;
    nextProjectileSeq = 1;
    nextEventSeq = 1;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      ignoredPackets: 0,
      rejectedCount: 0,
      projectilesSpawned: 0,
      projectilesExpired: 0,
      eventsQueued: 0,
      weaponUpdates: 0,
      controllerUpdates: 0,
      slowDownsRemoved: 0,
      lastError: null,
    };
    emit();
    return buildSnapshot(currentNowMs);
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    getActiveProjectiles,
    getWeaponProfile,
    getEventLog,
    clearLog,
    getSnapshot,
    subscribe,
    reset,
  });
}

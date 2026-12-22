// Live Space Group, Launch Queue & Flight Math runtime.
// Pure, zero-host-path ESM (no Node built-ins, no Node byte-buffer globals, no DOM globals).
//
// Reuses existing lib/parity/ codecs & helpers:
//   - lib/parity/index.js                  (parseParityMessage, parseParityControllerPayload, getParityControllerOwner)
//   - lib/parity/controller-wave3.js       (CONTROLLER_WAVE3_CODES.CM_updateShipOnCollision = 1021)
//   - lib/parity/controller-wave4.js       (CONTROLLER_WAVE4_CODES.CM_groupMemberInvitationToLaunchIntoSpaceResponse = 1081)
//   - lib/parity/controller-wave5.js       (CONTROLLER_WAVE5_CODES.CM_askGroupMemberToLaunchIntoSpace = 1080,
//                                           CONTROLLER_WAVE5_CODES.CM_relayGroupMemberInvitationToLaunchAnswer = 1082)
//   - lib/parity/controller-wave6.js       (CONTROLLER_WAVE6_CODES.CM_hyperspaceOrientShipToPointAndLockPlayerInput = 1069,
//                                           CONTROLLER_WAVE6_CODES.CM_inviteOtherGroupMembersToLaunchIntoSpace = 1079)
//   - lib/parity/controller-wave7.js       (CONTROLLER_WAVE7_CODES.CM_lockPlayerShipInputOnClient = 1070,
//                                           CONTROLLER_WAVE7_CODES.CM_unlockPlayerShipInputOnClient = 1071)
//   - lib/parity/space-messages.js         (SPACE_MESSAGE_OPCODES, SpaceFlightTracker)
//   - lib/parity/space-flight-math.js      (IDENTITY_QUATERNION, normalizeQuaternion, multiplyQuaternions,
//                                           quaternionFromAxisAngle, slerpQuaternions, rotateVectorByQuaternion,
//                                           rotateVectorByQuaternionInverse, predictTargetLeadPoint,
//                                           integrateShipTransform, computeShipTurnRates,
//                                           computeNebulaBoundsIntersection, interpolatePackedShipSample)
//   - lib/parity/ui-mediators-space-custom.js (SWG_HYPERSPACE_ZONES)
//   - lib/login.js                         (opcode)

import { opcode } from '../login.js';
import {
  getParityControllerOwner,
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { CONTROLLER_WAVE3_CODES } from './controller-wave3.js';
import { CONTROLLER_WAVE4_CODES } from './controller-wave4.js';
import { CONTROLLER_WAVE5_CODES } from './controller-wave5.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
} from './space-messages.js';
import {
  IDENTITY_QUATERNION,
  computeNebulaBoundsIntersection,
  computeShipTurnRates,
  integrateShipTransform,
  interpolatePackedShipSample,
  multiplyQuaternions,
  normalizeQuaternion,
  predictTargetLeadPoint,
  quaternionFromAxisAngle,
  rotateVectorByQuaternion,
  rotateVectorByQuaternionInverse,
  slerpQuaternions,
} from './space-flight-math.js';
import { SWG_HYPERSPACE_ZONES } from './ui-mediators-space-custom.js';

export const SPACE_GROUP_LAUNCH_CM_CODES = Object.freeze({
  CM_updateShipOnCollision: CONTROLLER_WAVE3_CODES.CM_updateShipOnCollision,
  CM_hyperspaceOrientShipToPointAndLockPlayerInput:
    CONTROLLER_WAVE6_CODES.CM_hyperspaceOrientShipToPointAndLockPlayerInput,
  CM_lockPlayerShipInputOnClient:
    CONTROLLER_WAVE7_CODES.CM_lockPlayerShipInputOnClient,
  CM_unlockPlayerShipInputOnClient:
    CONTROLLER_WAVE7_CODES.CM_unlockPlayerShipInputOnClient,
  CM_inviteOtherGroupMembersToLaunchIntoSpace:
    CONTROLLER_WAVE6_CODES.CM_inviteOtherGroupMembersToLaunchIntoSpace,
  CM_askGroupMemberToLaunchIntoSpace:
    CONTROLLER_WAVE5_CODES.CM_askGroupMemberToLaunchIntoSpace,
  CM_groupMemberInvitationToLaunchIntoSpaceResponse:
    CONTROLLER_WAVE4_CODES.CM_groupMemberInvitationToLaunchIntoSpaceResponse,
  CM_relayGroupMemberInvitationToLaunchAnswer:
    CONTROLLER_WAVE5_CODES.CM_relayGroupMemberInvitationToLaunchAnswer,
});

export const SPACE_GROUP_LAUNCH_CM_OWNERS = Object.freeze(
  Object.fromEntries(
    Object.entries(SPACE_GROUP_LAUNCH_CM_CODES).map(([name, code]) => [
      name,
      getParityControllerOwner(code),
    ]),
  ),
);

export const SPACE_CREW_ROLES = Object.freeze([
  'pilot',
  'gunner',
  'engineer',
  'copilot',
]);

export const SPACE_GROUP_LAUNCH_LIMITS = Object.freeze({
  defaultMaxCrew: 8,
  maxAllowedCrew: 20,
  defaultMaxEvents: 64,
  maxAllowedEvents: 256,
  defaultMaxPendingInvites: 16,
  maxAllowedPendingInvites: 64,
  defaultMaxNebulas: 16,
  maxAllowedNebulas: 64,
  defaultMaxLightningEvents: 64,
  defaultInviteTimeoutMs: 60_000,
  defaultCountdownMs: 3_000,
  defaultZoneHalfExtent: 8_000,
  defaultMaxLinearSpeed: 220,
  defaultMaxAngularRate: 1.5,
  defaultProjectileSpeed: 320,
  maxNameLength: 64,
  maxIdLength: 64,
});

const ZONE_METADATA = Object.freeze({
  space_corellia: Object.freeze({
    label: 'Corellia System',
    entryPoint: Object.freeze({ x: 1200, y: 150, z: -2400 }),
    maxCrew: 8,
    hazardLevel: 'moderate',
    nebulaCount: 2,
  }),
  space_dantooine: Object.freeze({
    label: 'Dantooine System',
    entryPoint: Object.freeze({ x: -1800, y: 300, z: 1600 }),
    maxCrew: 8,
    hazardLevel: 'moderate',
    nebulaCount: 1,
  }),
  space_dathomir: Object.freeze({
    label: 'Dathomir System',
    entryPoint: Object.freeze({ x: 2600, y: -200, z: 2200 }),
    maxCrew: 8,
    hazardLevel: 'high',
    nebulaCount: 3,
  }),
  space_endor: Object.freeze({
    label: 'Endor System',
    entryPoint: Object.freeze({ x: -900, y: 400, z: -3100 }),
    maxCrew: 8,
    hazardLevel: 'high',
    nebulaCount: 2,
  }),
  space_lok: Object.freeze({
    label: 'Lok System',
    entryPoint: Object.freeze({ x: 3100, y: 100, z: -1200 }),
    maxCrew: 8,
    hazardLevel: 'high',
    nebulaCount: 2,
  }),
  space_naboo: Object.freeze({
    label: 'Naboo System',
    entryPoint: Object.freeze({ x: -600, y: 80, z: 1100 }),
    maxCrew: 8,
    hazardLevel: 'low',
    nebulaCount: 1,
  }),
  space_rori: Object.freeze({
    label: 'Rori System',
    entryPoint: Object.freeze({ x: 450, y: -120, z: 1950 }),
    maxCrew: 8,
    hazardLevel: 'low',
    nebulaCount: 1,
  }),
  space_talus: Object.freeze({
    label: 'Talus System',
    entryPoint: Object.freeze({ x: -1350, y: 210, z: -850 }),
    maxCrew: 8,
    hazardLevel: 'moderate',
    nebulaCount: 1,
  }),
  space_tatooine: Object.freeze({
    label: 'Tatooine System',
    entryPoint: Object.freeze({ x: 0, y: 0, z: 1500 }),
    maxCrew: 8,
    hazardLevel: 'low',
    nebulaCount: 1,
  }),
  space_yavin4: Object.freeze({
    label: 'Yavin 4 System',
    entryPoint: Object.freeze({ x: 2100, y: 350, z: -2600 }),
    maxCrew: 8,
    hazardLevel: 'high',
    nebulaCount: 2,
  }),
  space_kashyyyk: Object.freeze({
    label: 'Kashyyyk System',
    entryPoint: Object.freeze({ x: -2400, y: -150, z: 2700 }),
    maxCrew: 8,
    hazardLevel: 'high',
    nebulaCount: 3,
  }),
  space_ord_mantell: Object.freeze({
    label: 'Ord Mantell System',
    entryPoint: Object.freeze({ x: 1750, y: 250, z: 1750 }),
    maxCrew: 8,
    hazardLevel: 'moderate',
    nebulaCount: 2,
  }),
});

export const SPACE_LAUNCH_ZONES = Object.freeze(
  SWG_HYPERSPACE_ZONES.map((id) => {
    const meta = ZONE_METADATA[id];
    return Object.freeze({
      id,
      label: meta?.label ?? id,
      entryPoint: meta?.entryPoint ?? Object.freeze({ x: 0, y: 0, z: 0 }),
      maxCrew: meta?.maxCrew ?? 8,
      hazardLevel: meta?.hazardLevel ?? 'moderate',
      nebulaCount: meta?.nebulaCount ?? 0,
    });
  }),
);

const ZONE_BY_ID = new Map(SPACE_LAUNCH_ZONES.map((z) => [z.id, z]));
const ROLE_SET = new Set(SPACE_CREW_ROLES);
const HANDLED_CM_CODES = new Set(Object.values(SPACE_GROUP_LAUNCH_CM_CODES));
const SPACE_TRACKER_TYPES = new Set(Object.keys(SPACE_MESSAGE_OPCODES));
const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2) + u32(4) + u32(4) + i32(4) + i64(8) + f32(4)

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
const SAFE_KEY_RE = /^[a-z0-9_.:-]{1,64}$/i;
const SIGNED_ID_RE = /^(?:0|-?[1-9]\d{0,18})$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteVec3(vec) {
  return isPlainObject(vec) && isFiniteNum(vec.x) && isFiniteNum(vec.y) && isFiniteNum(vec.z);
}

function isFiniteQuat(q) {
  return (
    isPlainObject(q) &&
    isFiniteNum(q.w) &&
    isFiniteNum(q.x) &&
    isFiniteNum(q.y) &&
    isFiniteNum(q.z)
  );
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function cloneVec3(v) {
  return {
    x: normalizeZero(v.x),
    y: normalizeZero(v.y),
    z: normalizeZero(v.z),
  };
}

function cloneQuat(q) {
  return {
    w: normalizeZero(q.w),
    x: normalizeZero(q.x),
    y: normalizeZero(q.y),
    z: normalizeZero(q.z),
  };
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNum(value)) return fallback;
  return Math.max(min, Math.min(Math.floor(value), max));
}

function clampPositive(value, fallback, max) {
  if (!isFiniteNum(value) || value <= 0) return fallback;
  return Math.min(value, max);
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return wellFormed.replace(CONTROL_CHAR_RE, '').slice(0, maxLen);
}

function normalizeMemberId(value) {
  if (typeof value === 'bigint') {
    return value >= 0n ? value.toString() : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SPACE_GROUP_LAUNCH_LIMITS.maxIdLength) return null;
  if (isForbiddenKey(trimmed)) return null;
  if (!SAFE_KEY_RE.test(trimmed) && !SIGNED_ID_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeNetworkIdString(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || isForbiddenKey(trimmed) || !SIGNED_ID_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeZoneId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  return ZONE_BY_ID.has(trimmed) ? trimmed : null;
}

function normalizeNebula(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteVec3(raw.center) || !isFiniteNum(raw.radius) || raw.radius <= 0) return null;
  const capsuleEnd = raw.capsuleEnd === undefined || raw.capsuleEnd === null
    ? null
    : (isFiniteVec3(raw.capsuleEnd) ? cloneVec3(raw.capsuleEnd) : null);
  if (raw.capsuleEnd !== undefined && raw.capsuleEnd !== null && !capsuleEnd) return null;
  const id = typeof raw.id === 'string' && !isForbiddenKey(raw.id)
    ? sanitizeText(raw.id, SPACE_GROUP_LAUNCH_LIMITS.maxIdLength)
    : 'nebula';
  return {
    id: id || 'nebula',
    center: cloneVec3(raw.center),
    radius: raw.radius,
    capsuleEnd,
  };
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

function makeVecDist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function createInitialShipState(seedPos, seedOrient, seedVel) {
  const orientation = isFiniteQuat(seedOrient)
    ? normalizeQuaternion(seedOrient)
    : { ...IDENTITY_QUATERNION };
  const position = isFiniteVec3(seedPos) ? cloneVec3(seedPos) : { x: 0, y: 0, z: 0 };
  const velocity = isFiniteVec3(seedVel) ? cloneVec3(seedVel) : { x: 0, y: 0, z: 0 };
  return {
    position,
    orientation,
    velocity,
    forward: rotateVectorByQuaternion({ x: 0, y: 0, z: 1 }, orientation),
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    yawError: 0,
    pitchError: 0,
    localBearing: { x: 0, y: 0, z: 1 },
    interpolationMode: 'idle',
    extrapolatedTime: 0,
    lastCollisionStrength: 0,
    collisionCount: 0,
    destroyed: false,
  };
}

function readObjControllerEnvelope(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.buffer?.detached) return null;
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const members = view.getUint16(0, true);
  const opcodeVal = view.getUint32(2, true);
  if (members !== 5 || opcodeVal !== OPCODE_OBJ_CONTROLLER) return null;
  const flags = view.getUint32(6, true);
  const code = view.getInt32(10, true);
  const target = view.getBigInt64(14, true).toString();
  const value = view.getFloat32(22, true);
  if (!Number.isFinite(value)) return null;
  const rawPayload = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
  return { flags, code, target, value, rawPayload };
}

export function createSpaceGroupLaunchRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxCrew = clampInt(
    options.maxCrew,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxCrew,
    1,
    SPACE_GROUP_LAUNCH_LIMITS.maxAllowedCrew,
  );
  const maxEvents = clampInt(
    options.maxEvents,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxEvents,
    1,
    SPACE_GROUP_LAUNCH_LIMITS.maxAllowedEvents,
  );
  const maxPendingInvites = clampInt(
    options.maxPendingInvites,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxPendingInvites,
    1,
    SPACE_GROUP_LAUNCH_LIMITS.maxAllowedPendingInvites,
  );
  const maxNebulas = clampInt(
    options.maxNebulas,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxNebulas,
    1,
    SPACE_GROUP_LAUNCH_LIMITS.maxAllowedNebulas,
  );
  const maxSubscribers = clampInt(options.maxSubscribers, 64, 1, 256);
  const inviteTimeoutMs = clampPositive(
    options.inviteTimeoutMs,
    SPACE_GROUP_LAUNCH_LIMITS.defaultInviteTimeoutMs,
    3_600_000,
  );
  const countdownMs = clampPositive(
    options.countdownMs,
    SPACE_GROUP_LAUNCH_LIMITS.defaultCountdownMs,
    60_000,
  );
  const zoneHalfExtent = clampPositive(
    options.zoneHalfExtent,
    SPACE_GROUP_LAUNCH_LIMITS.defaultZoneHalfExtent,
    100_000,
  );
  const maxLinearSpeed = clampPositive(
    options.maxLinearSpeed,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxLinearSpeed,
    10_000,
  );
  const maxAngularRate = clampPositive(
    options.maxAngularRate,
    SPACE_GROUP_LAUNCH_LIMITS.defaultMaxAngularRate,
    Math.PI * 4,
  );
  const defaultProjectileSpeed = clampPositive(
    options.projectileSpeed,
    SPACE_GROUP_LAUNCH_LIMITS.defaultProjectileSpeed,
    10_000,
  );
  const exclusivePilot = options.exclusivePilot !== false;
  const initialNowMs = isFiniteNum(options.nowMs) ? options.nowMs : 0;
  const initialShipId = normalizeNetworkIdString(options.shipId) ?? '0';
  const initialZoneId = normalizeZoneId(options.initialZoneId) ?? SPACE_LAUNCH_ZONES[0].id;
  const initialCrewSeed = Array.isArray(options.crew) ? options.crew.slice(0, maxCrew) : [];
  const initialNebulasSeed = Array.isArray(options.nebulas)
    ? options.nebulas.slice(0, maxNebulas).map(normalizeNebula).filter(Boolean)
    : [];

  const tracker = new SpaceFlightTracker({
    maxLightningEvents: SPACE_GROUP_LAUNCH_LIMITS.defaultMaxLightningEvents,
  });

  const listeners = new Set();

  let nowMs = initialNowMs;
  let shipId = initialShipId;
  let selectedZoneId = initialZoneId;
  let launchState = 'idle'; // idle | inviting | orienting | counting_down | hyperspacing | in_space | destroyed
  let inputLocked = false;
  let hyperspaceTarget = null; // { sceneName, position }
  let pendingAskShipId = null;
  let countdownEndMs = null;
  let lastLockChangeMs = null;
  let launchSequence = 0;
  let relayedAnswers = 0;
  let lastLeadIntercept = null;
  let lastNebulaIntersection = null;
  let ship = createInitialShipState(options.initialPosition, options.initialOrientation, options.initialVelocity);
  let samplePrev = null;
  let sampleNext = null;
  let nebulas = [];
  let crew = new Map();
  let pendingInvites = new Map();
  let events = [];
  let stats = {
    packetsApplied: 0,
    packetsRejected: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    cmHandled: 0,
    ticks: 0,
  };

  function seedInitialState() {
    nowMs = initialNowMs;
    shipId = initialShipId;
    selectedZoneId = initialZoneId;
    launchState = 'idle';
    inputLocked = false;
    hyperspaceTarget = null;
    pendingAskShipId = null;
    countdownEndMs = null;
    lastLockChangeMs = null;
    launchSequence = 0;
    relayedAnswers = 0;
    lastLeadIntercept = null;
    lastNebulaIntersection = null;
    ship = createInitialShipState(options.initialPosition, options.initialOrientation, options.initialVelocity);
    samplePrev = null;
    sampleNext = null;
    nebulas = initialNebulasSeed.map((n) => ({
      id: n.id,
      center: cloneVec3(n.center),
      radius: n.radius,
      capsuleEnd: n.capsuleEnd ? cloneVec3(n.capsuleEnd) : null,
    }));
    crew = new Map();
    pendingInvites = new Map();
    events = [];
    stats = {
      packetsApplied: 0,
      packetsRejected: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      cmHandled: 0,
      ticks: 0,
    };

    for (let i = 0; i < initialCrewSeed.length; i += 1) {
      const entry = initialCrewSeed[i];
      if (!isPlainObject(entry)) continue;
      const memberId = normalizeMemberId(entry.memberId ?? entry.id);
      if (!memberId || crew.size >= maxCrew) continue;
      const role = typeof entry.role === 'string' && ROLE_SET.has(entry.role)
        ? entry.role
        : (crew.size === 0 ? 'pilot' : 'gunner');
      crew.set(memberId, {
        memberId,
        name: sanitizeText(entry.name ?? memberId, SPACE_GROUP_LAUNCH_LIMITS.maxNameLength) || memberId,
        role,
        ready: entry.ready === true,
        inviteStatus: entry.inviteStatus === 'declined'
          ? 'declined'
          : (entry.inviteStatus === 'pending' ? 'pending' : 'accepted'),
        joinedAtMs: nowMs,
      });
    }
    tracker.reset();
  }

  seedInitialState();

  function recordEvent(kind, detail, code = null) {
    events.push({
      seq: events.length > 0 ? events[events.length - 1].seq + 1 : 1,
      atMs: nowMs,
      kind,
      code,
      detail: sanitizeText(detail, 128),
    });
    if (events.length > maxEvents) {
      events.splice(0, events.length - maxEvents);
    }
  }

  function ensureCrewMember(memberId, defaults = {}) {
    const existing = crew.get(memberId);
    if (existing) return existing;
    if (crew.size >= maxCrew) return null;
    const role = typeof defaults.role === 'string' && ROLE_SET.has(defaults.role)
      ? defaults.role
      : (crew.size === 0 ? 'pilot' : 'gunner');
    const created = {
      memberId,
      name: sanitizeText(defaults.name ?? memberId, SPACE_GROUP_LAUNCH_LIMITS.maxNameLength) || memberId,
      role,
      ready: defaults.ready === true,
      inviteStatus: defaults.inviteStatus ?? 'accepted',
      joinedAtMs: nowMs,
    };
    crew.set(memberId, created);
    return created;
  }

  function pushTransformSample(position, orientation, velocity, yawRate, pitchRate, rollRate, timeSec) {
    if (!isFiniteVec3(position) || !isFiniteQuat(orientation) || !isFiniteNum(timeSec)) return;
    const next = {
      position: cloneVec3(position),
      orientation: normalizeQuaternion(orientation),
      velocity: isFiniteVec3(velocity) ? cloneVec3(velocity) : { x: 0, y: 0, z: 0 },
      yawRate: isFiniteNum(yawRate) ? yawRate : 0,
      pitchRate: isFiniteNum(pitchRate) ? pitchRate : 0,
      rollRate: isFiniteNum(rollRate) ? rollRate : 0,
      time: timeSec,
    };
    if (sampleNext && timeSec >= sampleNext.time) {
      samplePrev = sampleNext;
      sampleNext = next;
    } else if (!sampleNext) {
      sampleNext = next;
    } else if (!samplePrev || timeSec < sampleNext.time) {
      samplePrev = next;
    }
  }

  function checkNebulaAlongSegment(origin, end) {
    let closest = null;
    for (let i = 0; i < nebulas.length; i += 1) {
      const neb = nebulas[i];
      const hit = computeNebulaBoundsIntersection({
        origin,
        end,
        center: neb.center,
        radius: neb.radius,
        capsuleEnd: neb.capsuleEnd,
      });
      if (hit && (!closest || hit.tEnter < closest.tEnter)) {
        closest = {
          nebulaId: neb.id,
          tEnter: hit.tEnter,
          tExit: hit.tExit,
          entryPoint: cloneVec3(hit.entryPoint),
          exitPoint: cloneVec3(hit.exitPoint),
          insideStart: hit.insideStart,
        };
      }
    }
    return closest;
  }

  function refreshSteeringToTarget(targetPos, slerpAlpha = 0) {
    if (!isFiniteVec3(targetPos)) return;
    const rates = computeShipTurnRates({
      shipPosition: ship.position,
      shipOrientation: ship.orientation,
      targetPosition: targetPos,
      maxYawRate: maxAngularRate,
      maxPitchRate: maxAngularRate,
      maxRollRate: maxAngularRate * 0.5,
      deadzoneRadians: 0.005,
      gain: 1.0,
      bankIntoTurn: true,
    });
    ship.yawRate = rates.yawRate;
    ship.pitchRate = rates.pitchRate;
    ship.rollRate = rates.rollRate;
    ship.yawError = rates.yawError;
    ship.pitchError = rates.pitchError;
    ship.localBearing = cloneVec3(rates.localBearing);

    if (slerpAlpha > 0) {
      const yawQ = quaternionFromAxisAngle({ x: 0, y: 1, z: 0 }, rates.yawError);
      const pitchQ = quaternionFromAxisAngle({ x: 1, y: 0, z: 0 }, rates.pitchError);
      const deltaQ = multiplyQuaternions(yawQ, pitchQ);
      const goalQ = normalizeQuaternion(multiplyQuaternions(ship.orientation, deltaQ));
      ship.orientation = slerpQuaternions(ship.orientation, goalQ, slerpAlpha);
      ship.forward = rotateVectorByQuaternion({ x: 0, y: 0, z: 1 }, ship.orientation);
    }

    lastNebulaIntersection = checkNebulaAlongSegment(ship.position, targetPos);
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime stays consistent.
      }
    }
  }

  function handleControllerMessage(msg) {
    switch (msg.code) {
      case SPACE_GROUP_LAUNCH_CM_CODES.CM_updateShipOnCollision: {
        if (!isFiniteVec3(msg.deltaToMove) || !isFiniteVec3(msg.newVelocity)) return false;
        if (!isFiniteNum(msg.clampedStrengthOfImpact)) return false;
        const nextPos = {
          x: ship.position.x + msg.deltaToMove.x,
          y: ship.position.y + msg.deltaToMove.y,
          z: ship.position.z + msg.deltaToMove.z,
        };
        if (!isFiniteVec3(nextPos)) return false;
        ship.position = nextPos;
        ship.velocity = cloneVec3(msg.newVelocity);
        ship.lastCollisionStrength = msg.clampedStrengthOfImpact;
        ship.collisionCount += 1;
        pushTransformSample(
          ship.position,
          ship.orientation,
          ship.velocity,
          ship.yawRate,
          ship.pitchRate,
          ship.rollRate,
          nowMs / 1000,
        );
        recordEvent(
          'collision',
          `Collision impact ${msg.clampedStrengthOfImpact.toFixed(2)}`,
          1021,
        );
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_hyperspaceOrientShipToPointAndLockPlayerInput: {
        if (typeof msg.sceneName !== 'string' || isForbiddenKey(msg.sceneName)) return false;
        if (!isFiniteVec3(msg.position)) return false;
        const cleanScene = sanitizeText(msg.sceneName, SPACE_GROUP_LAUNCH_LIMITS.maxIdLength);
        if (!cleanScene) return false;
        inputLocked = true;
        lastLockChangeMs = nowMs;
        hyperspaceTarget = {
          sceneName: cleanScene,
          position: cloneVec3(msg.position),
        };
        if (ZONE_BY_ID.has(cleanScene)) {
          selectedZoneId = cleanScene;
        }
        launchState = 'orienting';
        refreshSteeringToTarget(hyperspaceTarget.position, 0.25);
        recordEvent('hyperspace_orient', `Orient & lock -> ${cleanScene}`, 1069);
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_lockPlayerShipInputOnClient: {
        inputLocked = true;
        lastLockChangeMs = nowMs;
        recordEvent('input_lock', 'Player ship input locked', 1070);
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_unlockPlayerShipInputOnClient: {
        inputLocked = false;
        lastLockChangeMs = nowMs;
        if (launchState === 'orienting') {
          launchState = 'idle';
        }
        recordEvent('input_unlock', 'Player ship input unlocked', 1071);
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_inviteOtherGroupMembersToLaunchIntoSpace: {
        const invitedShipId = normalizeNetworkIdString(msg.id);
        if (!invitedShipId) return false;
        shipId = invitedShipId;
        if (launchState === 'idle') launchState = 'inviting';
        recordEvent('group_invite', `Invited group members to ship ${invitedShipId}`, 1079);
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_askGroupMemberToLaunchIntoSpace: {
        const targetShipId = normalizeNetworkIdString(msg.id);
        if (!targetShipId) return false;
        pendingAskShipId = targetShipId;
        if (pendingInvites.size >= maxPendingInvites && !pendingInvites.has(targetShipId)) {
          const oldestKey = pendingInvites.keys().next().value;
          if (oldestKey !== undefined) pendingInvites.delete(oldestKey);
        }
        pendingInvites.set(targetShipId, {
          shipId: targetShipId,
          askedAtMs: nowMs,
          expiresAtMs: nowMs + inviteTimeoutMs,
          status: 'pending',
        });
        if (launchState === 'idle') launchState = 'inviting';
        recordEvent('group_ask', `Ask launch for ship ${targetShipId}`, 1080);
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_groupMemberInvitationToLaunchIntoSpaceResponse: {
        const memberId = normalizeMemberId(msg.memberId);
        if (!memberId || typeof msg.accepted !== 'boolean') return false;
        const member = ensureCrewMember(memberId, {
          role: crew.size === 0 ? 'pilot' : 'gunner',
          ready: msg.accepted,
          inviteStatus: msg.accepted ? 'accepted' : 'declined',
        });
        if (!member) return false;
        member.inviteStatus = msg.accepted ? 'accepted' : 'declined';
        member.ready = msg.accepted;
        recordEvent(
          'invite_response',
          `Member ${memberId} ${msg.accepted ? 'accepted' : 'declined'} launch`,
          1081,
        );
        stats.cmHandled += 1;
        return true;
      }

      case SPACE_GROUP_LAUNCH_CM_CODES.CM_relayGroupMemberInvitationToLaunchAnswer: {
        const memberId = normalizeMemberId(msg.memberId);
        if (!memberId || typeof msg.accepted !== 'boolean') return false;
        const member = ensureCrewMember(memberId, {
          role: crew.size === 0 ? 'pilot' : 'gunner',
          ready: msg.accepted,
          inviteStatus: msg.accepted ? 'accepted' : 'declined',
        });
        if (!member) return false;
        member.inviteStatus = msg.accepted ? 'accepted' : 'declined';
        member.ready = msg.accepted;
        relayedAnswers += 1;
        recordEvent(
          'relay_answer',
          `Relayed ${memberId}: ${msg.accepted ? 'accepted' : 'declined'}`,
          1082,
        );
        stats.cmHandled += 1;
        return true;
      }

      default:
        return false;
    }
  }

  function applyMessageInternal(msg) {
    if (!isPlainObject(msg)) return false;

    if (typeof msg.code === 'number' && Number.isInteger(msg.code) && HANDLED_CM_CODES.has(msg.code)) {
      return handleControllerMessage(msg);
    }

    if (typeof msg.type === 'string' && !isForbiddenKey(msg.type) && SPACE_TRACKER_TYPES.has(msg.type)) {
      const ok = tracker.apply(msg);
      if (!ok) return false;

      if (msg.type === 'ShipUpdateTransformMessage') {
        const pos = msg.transform?.position;
        const rot = msg.transform?.rotation;
        const vel = msg.velocity;
        if (isFiniteVec3(pos) && isFiniteQuat(rot) && isFiniteVec3(vel)) {
          ship.position = cloneVec3(pos);
          ship.orientation = normalizeQuaternion(rot);
          ship.velocity = cloneVec3(vel);
          ship.forward = rotateVectorByQuaternion({ x: 0, y: 0, z: 1 }, ship.orientation);
          ship.yawRate = isFiniteNum(msg.yawRate) ? msg.yawRate : 0;
          ship.pitchRate = isFiniteNum(msg.pitchRate) ? msg.pitchRate : 0;
          ship.rollRate = isFiniteNum(msg.rollRate) ? msg.rollRate : 0;
          pushTransformSample(
            ship.position,
            ship.orientation,
            ship.velocity,
            ship.yawRate,
            ship.pitchRate,
            ship.rollRate,
            nowMs / 1000,
          );
          recordEvent('ship_transform', `Transform sync ${msg.syncStampLong}`);
        }
      } else if (msg.type === 'ShipUpdateTransformCollisionMessage') {
        const pos = msg.transform?.position;
        const rot = msg.transform?.rotation;
        const vel = msg.velocity;
        if (isFiniteVec3(pos) && isFiniteQuat(rot) && isFiniteVec3(vel)) {
          ship.position = cloneVec3(pos);
          ship.orientation = normalizeQuaternion(rot);
          ship.velocity = cloneVec3(vel);
          ship.forward = rotateVectorByQuaternion({ x: 0, y: 0, z: 1 }, ship.orientation);
          ship.collisionCount += 1;
          pushTransformSample(
            ship.position,
            ship.orientation,
            ship.velocity,
            ship.yawRate,
            ship.pitchRate,
            ship.rollRate,
            nowMs / 1000,
          );
          recordEvent('ship_collision_transform', `Collision sync ${msg.syncStampLong}`);
        }
      } else if (msg.type === 'HyperspaceMessage') {
        launchState = 'hyperspacing';
        recordEvent('hyperspace', `Hyperspace initiated for ${msg.ownerId}`);
      } else if (msg.type === 'DestroyShipMessage') {
        if (shipId === '0' || String(msg.shipId) === shipId) {
          ship.destroyed = true;
          launchState = 'destroyed';
        }
        recordEvent('ship_destroyed', `Ship ${msg.shipId} destroyed (${msg.severity})`);
      } else if (msg.type === 'DestroyShipComponentMessage') {
        recordEvent('component_destroyed', `Slot ${msg.chassisSlot} destroyed on ${msg.shipId}`);
      } else if (msg.type === 'CreateNebulaLightningMessage') {
        recordEvent('nebula_lightning', `Lightning #${msg.lightningId} in nebula ${msg.nebulaId}`);
      } else if (msg.type === 'CreateMissileMessage') {
        recordEvent('missile_create', `Missile #${msg.missileId} active`);
      } else if (msg.type === 'UpdateMissileMessage') {
        recordEvent('missile_update', `Missile #${msg.missileId} -> ${msg.updateTypeName}`);
      }
      return true;
    }

    return false;
  }

  function applyMessage(msg) {
    const ok = applyMessageInternal(msg);
    if (ok) {
      stats.messagesApplied += 1;
      notify();
    } else {
      stats.messagesRejected += 1;
    }
    return ok;
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.buffer?.detached || bytes.byteLength < 6) {
      stats.packetsRejected += 1;
      return false;
    }

    // 1. Check ObjControllerMessage envelope first for our 8 CM_* codes.
    const env = readObjControllerEnvelope(bytes);
    if (env) {
      if (!HANDLED_CM_CODES.has(env.code)) {
        stats.packetsRejected += 1;
        return false;
      }
      let decoded;
      try {
        decoded = parseParityControllerPayload(env.code, env.rawPayload);
      } catch {
        stats.packetsRejected += 1;
        return false;
      }
      if (!decoded) {
        stats.packetsRejected += 1;
        return false;
      }
      const ok = applyMessageInternal(decoded);
      if (ok) {
        stats.packetsApplied += 1;
        notify();
      } else {
        stats.packetsRejected += 1;
      }
      return ok;
    }

    // 2. Otherwise dispatch standalone wire GameNetworkMessage via parity index.
    let parsed;
    try {
      parsed = parseParityMessage(bytes);
    } catch {
      stats.packetsRejected += 1;
      return false;
    }
    if (!parsed) {
      stats.packetsRejected += 1;
      return false;
    }
    const ok = applyMessageInternal(parsed);
    if (ok) {
      stats.packetsApplied += 1;
      notify();
    } else {
      stats.packetsRejected += 1;
    }
    return ok;
  }

  function selectLaunchZone(zoneId) {
    const normalized = normalizeZoneId(zoneId);
    if (!normalized) {
      return Object.freeze({ ok: false, reason: 'invalid_zone', zoneId: selectedZoneId });
    }
    selectedZoneId = normalized;
    const zone = ZONE_BY_ID.get(normalized);
    if (zone) {
      lastNebulaIntersection = checkNebulaAlongSegment(ship.position, zone.entryPoint);
    }
    recordEvent('zone_select', `Selected launch zone ${normalized}`);
    notify();
    return Object.freeze({ ok: true, reason: null, zoneId: normalized });
  }

  function setRole(memberId, role) {
    const id = normalizeMemberId(memberId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalid_member_id' });
    if (typeof role !== 'string' || !ROLE_SET.has(role)) {
      return Object.freeze({ ok: false, reason: 'invalid_role' });
    }
    const existing = crew.get(id);
    if (!existing && crew.size >= maxCrew) {
      return Object.freeze({ ok: false, reason: 'crew_full' });
    }
    if (exclusivePilot && role === 'pilot') {
      for (const other of crew.values()) {
        if (other.memberId !== id && other.role === 'pilot') {
          other.role = 'copilot';
        }
      }
    }
    const member = existing ?? ensureCrewMember(id, { role, ready: false, inviteStatus: 'accepted' });
    member.role = role;
    recordEvent('role_change', `${member.memberId} assigned ${role}`);
    notify();
    return Object.freeze({ ok: true, reason: null, memberId: member.memberId, role });
  }

  function toggleReady(memberId, ready) {
    const id = normalizeMemberId(memberId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalid_member_id' });
    const existing = crew.get(id);
    if (!existing && crew.size >= maxCrew) {
      return Object.freeze({ ok: false, reason: 'crew_full' });
    }
    const member = existing ?? ensureCrewMember(id, { ready: false, inviteStatus: 'accepted' });
    const nextReady = typeof ready === 'boolean' ? ready : !member.ready;
    member.ready = nextReady;
    if (nextReady && member.inviteStatus === 'pending') {
      member.inviteStatus = 'accepted';
    }
    recordEvent('ready_toggle', `${member.memberId} ${nextReady ? 'ready' : 'not ready'}`);
    notify();
    return Object.freeze({ ok: true, reason: null, memberId: member.memberId, ready: nextReady });
  }

  function evaluateLaunchReadiness(targetZoneId) {
    const resolvedZoneId = targetZoneId === undefined ? selectedZoneId : normalizeZoneId(targetZoneId);
    if (!resolvedZoneId) {
      return { ok: false, reason: 'invalid_zone', zone: null, activeCrew: [], pilot: null, missingMemberIds: [] };
    }
    const zone = ZONE_BY_ID.get(resolvedZoneId);
    if (ship.destroyed) {
      return { ok: false, reason: 'ship_destroyed', zone, activeCrew: [], pilot: null, missingMemberIds: [] };
    }
    if (inputLocked) {
      return { ok: false, reason: 'input_locked', zone, activeCrew: [], pilot: null, missingMemberIds: [] };
    }
    const activeCrew = [...crew.values()].filter((m) => m.inviteStatus !== 'declined');
    if (activeCrew.length === 0) {
      return { ok: false, reason: 'no_crew', zone, activeCrew, pilot: null, missingMemberIds: [] };
    }
    if (activeCrew.length > zone.maxCrew) {
      return { ok: false, reason: 'crew_exceeds_zone_limit', zone, activeCrew, pilot: null, missingMemberIds: [] };
    }
    const pilot = activeCrew.find((m) => m.role === 'pilot') ?? null;
    if (!pilot) {
      return { ok: false, reason: 'missing_pilot', zone, activeCrew, pilot: null, missingMemberIds: [] };
    }
    const missingMemberIds = activeCrew.filter((m) => !m.ready).map((m) => m.memberId);
    if (missingMemberIds.length > 0) {
      return { ok: false, reason: 'crew_not_ready', zone, activeCrew, pilot, missingMemberIds };
    }
    return { ok: true, reason: null, zone, activeCrew, pilot, missingMemberIds: [] };
  }

  function buildLaunchRequest(zoneId) {
    const check = evaluateLaunchReadiness(zoneId);
    if (!check.ok) {
      return deepFreeze({
        ok: false,
        reason: check.reason,
        missingMemberIds: check.missingMemberIds,
        request: null,
        command: null,
      });
    }
    selectedZoneId = check.zone.id;
    launchSequence += 1;
    launchState = 'counting_down';
    countdownEndMs = nowMs + countdownMs;
    hyperspaceTarget = {
      sceneName: check.zone.id,
      position: cloneVec3(check.zone.entryPoint),
    };
    refreshSteeringToTarget(hyperspaceTarget.position, 0);

    const request = {
      sequence: launchSequence,
      zoneId: check.zone.id,
      zoneLabel: check.zone.label,
      shipId,
      pilotId: check.pilot.memberId,
      requestedAtMs: nowMs,
      countdownEndMs,
      crew: check.activeCrew.map((m) => ({
        memberId: m.memberId,
        name: m.name,
        role: m.role,
        ready: m.ready,
      })),
      command: {
        type: 'CM_hyperspaceOrientShipToPointAndLockPlayerInput',
        code: SPACE_GROUP_LAUNCH_CM_CODES.CM_hyperspaceOrientShipToPointAndLockPlayerInput,
        sceneName: check.zone.id,
        position: cloneVec3(check.zone.entryPoint),
      },
      cmInvites: check.activeCrew
        .filter((m) => m.memberId !== check.pilot.memberId)
        .map((m) => ({
          type: 'CM_inviteOtherGroupMembersToLaunchIntoSpace',
          code: SPACE_GROUP_LAUNCH_CM_CODES.CM_inviteOtherGroupMembersToLaunchIntoSpace,
          id: shipId,
          memberId: m.memberId,
        })),
    };

    recordEvent('launch_requested', `Launch #${launchSequence} queued -> ${check.zone.id}`, 1069);
    notify();

    return deepFreeze({
      ok: true,
      reason: null,
      missingMemberIds: [],
      request,
      command: request.command,
    });
  }

  function computeLeadIntercept(targetPos, targetVel, shipPos, projSpeed) {
    const shooterPos = shipPos === undefined ? ship.position : shipPos;
    const projectileSpeed = projSpeed === undefined ? defaultProjectileSpeed : projSpeed;
    if (!isFiniteVec3(targetPos) || !isFiniteVec3(targetVel) || !isFiniteVec3(shooterPos)) {
      return deepFreeze({ ok: false, reason: 'invalid_vector', point: null, time: null });
    }
    if (!isFiniteNum(projectileSpeed) || projectileSpeed <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_speed', point: null, time: null });
    }

    const lead = predictTargetLeadPoint({
      shooterPosition: shooterPos,
      shooterVelocity: ship.velocity,
      targetPosition: targetPos,
      targetVelocity: targetVel,
      projectileSpeed,
    });
    if (!lead) {
      lastLeadIntercept = null;
      return deepFreeze({ ok: false, reason: 'no_solution', point: null, time: null });
    }

    const localBearing = rotateVectorByQuaternionInverse(
      {
        x: lead.point.x - shooterPos.x,
        y: lead.point.y - shooterPos.y,
        z: lead.point.z - shooterPos.z,
      },
      ship.orientation,
    );
    const turnRates = computeShipTurnRates({
      shipPosition: shooterPos,
      shipOrientation: ship.orientation,
      targetPosition: lead.point,
      maxYawRate: maxAngularRate,
      maxPitchRate: maxAngularRate,
      maxRollRate: maxAngularRate * 0.5,
      bankIntoTurn: true,
    });
    const nebulaHit = checkNebulaAlongSegment(shooterPos, lead.point);
    const result = {
      ok: true,
      reason: null,
      point: cloneVec3(lead.point),
      time: lead.time,
      distance: makeVecDist(shooterPos, lead.point),
      localBearing: cloneVec3(localBearing),
      turnRates: {
        yawRate: turnRates.yawRate,
        pitchRate: turnRates.pitchRate,
        rollRate: turnRates.rollRate,
        yawError: turnRates.yawError,
        pitchError: turnRates.pitchError,
      },
      nebulaClear: nebulaHit === null,
      nebulaHit,
      computedAtMs: nowMs,
    };
    lastLeadIntercept = result;
    return deepFreeze(result);
  }

  function tick(nextNowMs) {
    if (!isFiniteNum(nextNowMs)) {
      return buildSnapshot(nowMs);
    }
    const prevMs = nowMs;
    if (nextNowMs > nowMs) {
      nowMs = nextNowMs;
    }
    const dtSec = Math.max(0, Math.min((nextNowMs - prevMs) / 1000, 1.0));
    stats.ticks += 1;

    // 1. Expire stale pending group launch invites.
    for (const [key, entry] of pendingInvites.entries()) {
      if (entry.status === 'pending' && nowMs >= entry.expiresAtMs) {
        entry.status = 'expired';
        recordEvent('invite_expired', `Launch invite for ship ${key} expired`, 1080);
        pendingInvites.delete(key);
        if (pendingAskShipId === key) pendingAskShipId = null;
      }
    }

    // 2. Advance launch countdown.
    if (launchState === 'counting_down' && countdownEndMs !== null && nowMs >= countdownEndMs) {
      launchState = 'in_space';
      countdownEndMs = null;
      recordEvent('launched', `Launched into ${selectedZoneId}`);
    }

    // 3. Interpolate/extrapolate consecutive transform samples or integrate kinematics.
    if (!ship.destroyed && dtSec > 0) {
      const sampleTime = nowMs / 1000;
      if (samplePrev && sampleNext && sampleTime >= samplePrev.time) {
        const interp = interpolatePackedShipSample(samplePrev, sampleNext, sampleTime, {
          maxExtrapolation: 0.5,
          maxLinearSpeed,
          maxAngularRate,
        });
        if (interp) {
          ship.position = cloneVec3(interp.position);
          ship.orientation = normalizeQuaternion(interp.orientation);
          ship.velocity = cloneVec3(interp.velocity);
          ship.yawRate = interp.yawRate;
          ship.pitchRate = interp.pitchRate;
          ship.rollRate = interp.rollRate;
          ship.forward = rotateVectorByQuaternion({ x: 0, y: 0, z: 1 }, ship.orientation);
          ship.interpolationMode = interp.mode;
          ship.extrapolatedTime = interp.extrapolatedTime;
        }
      } else {
        const integrated = integrateShipTransform({
          position: ship.position,
          orientation: ship.orientation,
          velocity: ship.velocity,
          yawRate: ship.yawRate,
          pitchRate: ship.pitchRate,
          rollRate: ship.rollRate,
          dt: dtSec,
          maxLinearSpeed,
          maxAngularRate,
          zoneHalfExtent,
          zoneBoundary: 32,
        });
        if (integrated) {
          ship.position = cloneVec3(integrated.position);
          ship.orientation = normalizeQuaternion(integrated.orientation);
          ship.velocity = cloneVec3(integrated.velocity);
          ship.forward = cloneVec3(integrated.forward);
          ship.interpolationMode = 'integrated';
          ship.extrapolatedTime = 0;
        }
      }

      if (hyperspaceTarget && (launchState === 'orienting' || launchState === 'counting_down')) {
        refreshSteeringToTarget(hyperspaceTarget.position, Math.min(1, dtSec * 2));
      }
    }

    const snap = buildSnapshot(nowMs);
    notify();
    return snap;
  }

  function buildSnapshot(overrideNowMs) {
    const snapTime = isFiniteNum(overrideNowMs) ? overrideNowMs : nowMs;
    const crewList = [...crew.values()].map((m) => ({
      memberId: m.memberId,
      name: m.name,
      role: m.role,
      ready: m.ready,
      inviteStatus: m.inviteStatus,
      joinedAtMs: m.joinedAtMs,
    }));
    const activeCrew = crewList.filter((m) => m.inviteStatus !== 'declined');
    const readyCount = activeCrew.filter((m) => m.ready).length;
    const pilotMember = activeCrew.find((m) => m.role === 'pilot') ?? null;
    const readiness = evaluateLaunchReadiness(selectedZoneId);
    const trackerStats = tracker.getStats();

    return deepFreeze({
      nowMs: snapTime,
      shipId,
      launchState,
      inputLocked,
      lastLockChangeMs,
      selectedZoneId,
      countdownRemainingMs:
        countdownEndMs !== null ? Math.max(0, countdownEndMs - snapTime) : 0,
      launchSequence,
      relayedAnswers,
      pendingAskShipId,
      canLaunch: readiness.ok,
      launchBlockReason: readiness.reason,
      missingMemberIds: readiness.missingMemberIds,
      pilotId: pilotMember?.memberId ?? null,
      readyCount,
      activeCrewCount: activeCrew.length,
      crew: crewList,
      roles: [...SPACE_CREW_ROLES],
      pendingInvites: [...pendingInvites.values()].map((inv) => ({
        shipId: inv.shipId,
        askedAtMs: inv.askedAtMs,
        expiresAtMs: inv.expiresAtMs,
        status: inv.status,
      })),
      zones: SPACE_LAUNCH_ZONES.map((z) => ({
        id: z.id,
        label: z.label,
        entryPoint: cloneVec3(z.entryPoint),
        maxCrew: z.maxCrew,
        hazardLevel: z.hazardLevel,
        nebulaCount: z.nebulaCount,
      })),
      hyperspaceTarget: hyperspaceTarget
        ? {
          sceneName: hyperspaceTarget.sceneName,
          position: cloneVec3(hyperspaceTarget.position),
        }
        : null,
      telemetry: {
        position: cloneVec3(ship.position),
        orientation: cloneQuat(ship.orientation),
        velocity: cloneVec3(ship.velocity),
        forward: cloneVec3(ship.forward),
        yawRate: ship.yawRate,
        pitchRate: ship.pitchRate,
        rollRate: ship.rollRate,
        yawError: ship.yawError,
        pitchError: ship.pitchError,
        localBearing: cloneVec3(ship.localBearing),
        interpolationMode: ship.interpolationMode,
        extrapolatedTime: ship.extrapolatedTime,
        lastCollisionStrength: ship.lastCollisionStrength,
        collisionCount: ship.collisionCount,
        destroyed: ship.destroyed,
        activeMissileCount: tracker.getActiveMissiles().length,
        lightningEventCount: tracker.getLightningEvents().length,
        inHyperspace: tracker.isInHyperspace(shipId),
        lastLeadIntercept: lastLeadIntercept
          ? {
            ok: lastLeadIntercept.ok,
            point: lastLeadIntercept.point ? cloneVec3(lastLeadIntercept.point) : null,
            time: lastLeadIntercept.time,
            distance: lastLeadIntercept.distance,
            nebulaClear: lastLeadIntercept.nebulaClear,
            nebulaHit: lastLeadIntercept.nebulaHit,
            turnRates: { ...lastLeadIntercept.turnRates },
          }
          : null,
        lastNebulaIntersection: lastNebulaIntersection
          ? {
            nebulaId: lastNebulaIntersection.nebulaId,
            tEnter: lastNebulaIntersection.tEnter,
            tExit: lastNebulaIntersection.tExit,
            entryPoint: cloneVec3(lastNebulaIntersection.entryPoint),
            exitPoint: cloneVec3(lastNebulaIntersection.exitPoint),
            insideStart: lastNebulaIntersection.insideStart,
          }
          : null,
      },
      events: events.map((ev) => ({
        seq: ev.seq,
        atMs: ev.atMs,
        kind: ev.kind,
        code: ev.code,
        detail: ev.detail,
      })),
      stats: {
        ...stats,
        trackerApplied: trackerStats.applied,
        trackerStaleTransforms: trackerStats.staleTransforms,
        trackerIgnored: trackerStats.ignored,
      },
    });
  }

  function getSnapshot(overrideNowMs) {
    return buildSnapshot(overrideNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      return () => {};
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
    seedInitialState();
    notify();
    return buildSnapshot(nowMs);
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectLaunchZone,
    setRole,
    toggleReady,
    buildLaunchRequest,
    computeLeadIntercept,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

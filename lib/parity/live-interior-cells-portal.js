// Live Interior Cells, Portal Traversal & Ground Kinematics runtime.
// Wires existing SWG parity codecs & helpers from lib/parity/:
//   - index.js (parseParityMessage, parseParityControllerPayload)
//   - galaxy-messages.js (parseUpdateCellPermissionMessage)
//   - controller-messages.js (CM_CODES, CM_NAMES, OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - controller-wave6.js (CONTROLLER_WAVE6_CODES: 301, 1042, 1043)
//   - controller-wave7.js (CONTROLLER_WAVE7_CODES: 1215)
//   - ground-kinematics.js (all quantization, interpolation, range, bearing,
//       angle, sequence, and chase-camera helpers)
//
// Zero-dependency browser/Node-safe ESM (pure Uint8Array, zero DOM).

import { LoginError, Reader, opcode } from '../login.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { parseUpdateCellPermissionMessage } from './galaxy-messages.js';
import {
  CM_CODES,
  CM_NAMES,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
} from './controller-messages.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  CELL_POSITION_LIMIT,
  CELL_POSITION_SCALE,
  DEFAULT_INTERACT_RANGE,
  DEFAULT_WARP_DISTANCE,
  WORLD_POSITION_LIMIT,
  WORLD_POSITION_SCALE,
  YAW_QUANT_SCALE,
  compareSequenceUint32,
  computeCameraChasePose,
  computeGroundDistanceAndBearing,
  dequantizeUpdateTransform,
  evaluateRangeBand,
  interpolateGroundActor,
  quantizeUpdateTransform,
  shortestYawDelta,
  wrapAngle,
} from './ground-kinematics.js';

export const WORLD_PARENT_ID = '0';

export const INTERIOR_CM_CODES = Object.freeze({
  CM_netUpdateTransformWithParent: CM_CODES.CM_netUpdateTransformWithParent ?? 241,
  CM_transferObjectToCell: CONTROLLER_WAVE6_CODES.CM_transferObjectToCell ?? 301,
  CM_sitOnObject: CM_CODES.CM_sitOnObject ?? 315,
  CM_teleportAck: CM_CODES.CM_teleportAck ?? 319,
  CM_addIgnoreIntersect: CONTROLLER_WAVE6_CODES.CM_addIgnoreIntersect ?? 1042,
  CM_removeIgnoreIntersect: CONTROLLER_WAVE6_CODES.CM_removeIgnoreIntersect ?? 1043,
  CM_pushCreature: CM_CODES.CM_pushCreature ?? 1090,
  CM_jump: CONTROLLER_WAVE7_CODES.CM_jump ?? 1215,
});

const HANDLED_CM_CODE_SET = new Set(Object.values(INTERIOR_CM_CODES));
const OPCODE_UPDATE_CELL_PERMISSION = opcode('UpdateCellPermissionMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_ID_RE = /^[a-z0-9_.:-]{1,64}$/i;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
const EPS = 1e-6;

export const DEFAULT_CAPS = Object.freeze({
  maxBuildings: 64,
  maxCellsPerBuilding: 64,
  maxPortalsPerBuilding: 128,
  maxPermissions: 512,
  maxIgnoreIntersect: 128,
  maxActors: 64,
  maxHistory: 64,
  maxPushDistance: 64,
});

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(min, value, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isForbiddenKey(key) {
  if (typeof key !== 'string') return false;
  return FORBIDDEN_KEYS.has(key.toLowerCase());
}

function normalizeId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const s = String(raw).trim();
  if (!s || isForbiddenKey(s) || !SAFE_ID_RE.test(s)) return null;
  return s;
}

function sanitizeText(raw, maxLen = 96) {
  if (typeof raw !== 'string') return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  return wellFormed.replace(CONTROL_CHAR_RE, '').trim().slice(0, maxLen);
}

function capInt(raw, fallback, min, max) {
  if (!Number.isInteger(raw)) return fallback;
  return clamp(min, raw, max);
}

function positiveFinite(raw, fallback, max = 1e6) {
  if (!isFiniteNumber(raw) || raw <= 0) return fallback;
  return Math.min(raw, max);
}

function toVec3(raw, fallback = null) {
  if (!raw || typeof raw !== 'object') return fallback;
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y) || !isFiniteNumber(raw.z)) {
    return fallback;
  }
  return {
    x: normalizeZero(raw.x),
    y: normalizeZero(raw.y),
    z: normalizeZero(raw.z),
  };
}

function toQuat(raw, fallback = null) {
  if (!raw || typeof raw !== 'object') return fallback;
  const { x, y, z, w } = raw;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z) || !isFiniteNumber(w)) {
    return fallback;
  }
  const len = Math.hypot(x, y, z, w);
  if (!Number.isFinite(len) || len <= EPS) return fallback;
  return {
    x: normalizeZero(x / len),
    y: normalizeZero(y / len),
    z: normalizeZero(z / len),
    w: normalizeZero(w / len),
  };
}

function yawToQuat(yaw) {
  const half = wrapAngle(yaw) / 2;
  return { x: 0, y: normalizeZero(Math.sin(half)), z: 0, w: normalizeZero(Math.cos(half)) };
}

function quatToYaw(q) {
  const safe = toQuat(q);
  if (!safe) return 0;
  const sinyCosp = 2 * (safe.w * safe.y + safe.x * safe.z);
  const cosyCosp = 1 - 2 * (safe.y * safe.y + safe.x * safe.x);
  return wrapAngle(Math.atan2(sinyCosp, cosyCosp));
}

function rotateVecByQuat(v, q) {
  // q * v * q^-1 for unit quaternion q
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: normalizeZero(v.x + q.w * tx + (q.y * tz - q.z * ty)),
    y: normalizeZero(v.y + q.w * ty + (q.z * tx - q.x * tz)),
    z: normalizeZero(v.z + q.w * tz + (q.x * ty - q.y * tx)),
  };
}

function invRotateVecByQuat(v, q) {
  return rotateVecByQuat(v, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
}

function resolveBuildingRotation(building) {
  if (building?.rotation) {
    const q = toQuat(building.rotation);
    if (q) return q;
  }
  const yaw = isFiniteNumber(building?.yaw) ? wrapAngle(building.yaw) : 0;
  return yawToQuat(yaw);
}

export function localToWorldPosition(localPos, building) {
  const local = toVec3(localPos);
  if (!local) return null;
  if (!building) return { ...local };
  const origin = toVec3(building.position ?? building.origin, { x: 0, y: 0, z: 0 });
  const q = resolveBuildingRotation(building);
  const rotated = rotateVecByQuat(local, q);
  return {
    x: normalizeZero(origin.x + rotated.x),
    y: normalizeZero(origin.y + rotated.y),
    z: normalizeZero(origin.z + rotated.z),
  };
}

export function worldToLocalPosition(worldPos, building) {
  const world = toVec3(worldPos);
  if (!world) return null;
  if (!building) return { ...world };
  const origin = toVec3(building.position ?? building.origin, { x: 0, y: 0, z: 0 });
  const q = resolveBuildingRotation(building);
  const delta = {
    x: world.x - origin.x,
    y: world.y - origin.y,
    z: world.z - origin.z,
  };
  return invRotateVecByQuat(delta, q);
}

function normalizeBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { minX, maxX, minY, maxY, minZ, maxZ } = raw;
  if (
    !isFiniteNumber(minX) || !isFiniteNumber(maxX) ||
    !isFiniteNumber(minZ) || !isFiniteNumber(maxZ)
  ) {
    return null;
  }
  if (minX > maxX || minZ > maxZ) return null;
  const loY = isFiniteNumber(minY) ? minY : -CELL_POSITION_LIMIT;
  const hiY = isFiniteNumber(maxY) ? maxY : CELL_POSITION_LIMIT;
  if (loY > hiY) return null;
  return {
    minX: normalizeZero(clamp(-CELL_POSITION_LIMIT, minX, CELL_POSITION_LIMIT)),
    maxX: normalizeZero(clamp(-CELL_POSITION_LIMIT, maxX, CELL_POSITION_LIMIT)),
    minY: normalizeZero(clamp(-CELL_POSITION_LIMIT, loY, CELL_POSITION_LIMIT)),
    maxY: normalizeZero(clamp(-CELL_POSITION_LIMIT, hiY, CELL_POSITION_LIMIT)),
    minZ: normalizeZero(clamp(-CELL_POSITION_LIMIT, minZ, CELL_POSITION_LIMIT)),
    maxZ: normalizeZero(clamp(-CELL_POSITION_LIMIT, maxZ, CELL_POSITION_LIMIT)),
  };
}

function clampToLimit(pos, limit) {
  return {
    x: normalizeZero(clamp(-limit, pos.x, limit)),
    y: normalizeZero(clamp(-limit, pos.y, limit)),
    z: normalizeZero(clamp(-limit, pos.z, limit)),
  };
}

function clampToBounds(pos, bounds) {
  const limited = clampToLimit(pos, CELL_POSITION_LIMIT);
  if (!bounds) return { pos: limited, collided: false };
  const clamped = {
    x: normalizeZero(clamp(bounds.minX, limited.x, bounds.maxX)),
    y: normalizeZero(clamp(bounds.minY, limited.y, bounds.maxY)),
    z: normalizeZero(clamp(bounds.minZ, limited.z, bounds.maxZ)),
  };
  const collided = clamped.x !== limited.x || clamped.y !== limited.y || clamped.z !== limited.z;
  return { pos: clamped, collided };
}

function toUint8View(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached) return null;
    return new Uint8Array(backing, bytes.byteOffset, bytes.byteLength);
  } catch {
    return null;
  }
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) deepFreeze(value[i], seen);
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function failResult(reason, extra = {}) {
  return Object.freeze({ ok: false, reason, ...extra });
}

export function createInteriorCellsPortalRuntime(opts = {}) {
  const maxBuildings = capInt(opts.maxBuildings, DEFAULT_CAPS.maxBuildings, 1, 512);
  const maxCellsPerBuilding = capInt(opts.maxCellsPerBuilding, DEFAULT_CAPS.maxCellsPerBuilding, 1, 512);
  const maxPortalsPerBuilding = capInt(opts.maxPortalsPerBuilding, DEFAULT_CAPS.maxPortalsPerBuilding, 1, 1024);
  const maxPermissions = capInt(opts.maxPermissions, DEFAULT_CAPS.maxPermissions, 1, 4096);
  const maxIgnoreIntersect = capInt(opts.maxIgnoreIntersect, DEFAULT_CAPS.maxIgnoreIntersect, 1, 1024);
  const maxActors = capInt(opts.maxActors, DEFAULT_CAPS.maxActors, 1, 512);
  const maxHistory = capInt(opts.maxHistory, DEFAULT_CAPS.maxHistory, 1, 512);
  const maxSubscribers = capInt(opts.maxSubscribers, 64, 1, 256);
  const maxPushDistance = positiveFinite(opts.maxPushDistance, DEFAULT_CAPS.maxPushDistance, 512);

  const actorId = normalizeId(opts.actorId ?? 'player') ?? 'player';
  const runSpeed = positiveFinite(opts.playerSpeed, 5.3, 50);
  const walkSpeed = positiveFinite(opts.walkSpeed, 2.0, runSpeed);
  const jumpVelocity = positiveFinite(opts.jumpVelocity, 5.5, 40);
  const gravity = positiveFinite(opts.gravity, 14.0, 100);
  const maxDt = positiveFinite(opts.maxDt, 0.25, 2.0);
  const interactRange = positiveFinite(opts.interactRange, DEFAULT_INTERACT_RANGE, 64);
  const warpDistance = positiveFinite(opts.warpDistance, DEFAULT_WARP_DISTANCE, 512);

  const defaultPosition = clampToLimit(toVec3(opts.initialPosition, { x: 0, y: 0, z: 0 }), WORLD_POSITION_LIMIT);
  const defaultYaw = isFiniteNumber(opts.initialYaw) ? wrapAngle(opts.initialYaw) : 0;
  const defaultCameraDistance = positiveFinite(opts.cameraDistance, 6.0, 100);
  const defaultCameraPitch = isFiniteNumber(opts.cameraPitch) ? opts.cameraPitch : 0.25;
  const defaultMinClearance = positiveFinite(opts.minCameraClearance, 0.35, 10);

  const buildings = new Map(); // buildingId -> building record
  const cellIndex = new Map(); // cellId -> buildingId
  const cellPermissions = new Map(); // cellId -> boolean
  const ignoreIntersectIds = new Set();
  const actors = new Map(); // actorId -> actor kinematics record
  const subscribers = new Set();
  const history = [];

  let activeBuildingId = null;
  let activeCellId = WORLD_PARENT_ID;
  let localPosition = { ...defaultPosition };
  let worldPosition = { ...defaultPosition };
  let yaw = defaultYaw;
  let pitch = defaultCameraPitch;
  let cameraDistance = defaultCameraDistance;
  let firstPerson = Boolean(opts.firstPerson);
  let velocity = { x: 0, y: 0, z: 0 };
  let grounded = true;
  let seated = null;
  let sequence = 0;
  let interpState = null;
  let quantizedTransform = null;
  let dequantizedTransform = null;
  let cameraPose = null;
  let historySeq = 0;
  let lastError = null;
  let stats = createInitialStats();

  function createInitialStats() {
    return {
      packetsApplied: 0,
      messagesApplied: 0,
      packetsRejected: 0,
      portalTraversals: 0,
      portalBlocked: 0,
      doorChecks: 0,
      staleTransformsRejected: 0,
      lastSequence: 0,
      teleportAckSeq: null,
      teleportAckCount: 0,
      jumpCount: 0,
      pushCount: 0,
      accessRevoked: false,
      lastEvent: null,
    };
  }

  function recordHistory(kind, detail = '', extra = {}) {
    historySeq += 1;
    const entry = {
      seq: historySeq,
      kind: sanitizeText(kind, 48),
      detail: sanitizeText(detail, 160),
      cellId: activeCellId,
      ...extra,
    };
    history.push(entry);
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
    stats.lastEvent = entry.kind;
  }

  function refreshKinematics(groundHeight = null) {
    const parentId = activeCellId;
    const speed = Math.hypot(velocity.x, velocity.z);
    const activePos = parentId === WORLD_PARENT_ID ? worldPosition : localPosition;

    quantizedTransform = quantizeUpdateTransform({
      position: activePos,
      yaw,
      lookAtYaw: yaw,
      useLookAtYaw: false,
      speed,
      sequence,
      parentId,
      local: parentId !== WORLD_PARENT_ID,
    });
    dequantizedTransform = quantizedTransform ? dequantizeUpdateTransform(quantizedTransform) : null;

    const activeBuilding = activeBuildingId ? buildings.get(activeBuildingId) ?? null : null;
    const activeCell = activeBuilding && activeCellId !== WORLD_PARENT_ID
      ? activeBuilding.cells.get(activeCellId) ?? null
      : null;
    const floorRef = groundHeight !== null && isFiniteNumber(groundHeight)
      ? groundHeight
      : (activeCell ? activeCell.floorY : 0);

    cameraPose = computeCameraChasePose({
      anchor: { x: activePos.x, y: activePos.y + 1.6, z: activePos.z },
      yaw,
      pitch,
      distance: cameraDistance,
      firstPerson,
      groundHeight: floorRef,
      minClearance: defaultMinClearance,
    });
  }

  function syncWorldFromLocal() {
    const building = activeBuildingId ? buildings.get(activeBuildingId) ?? null : null;
    if (!building || activeCellId === WORLD_PARENT_ID) {
      worldPosition = clampToLimit(localPosition, WORLD_POSITION_LIMIT);
      localPosition = { ...worldPosition };
      return;
    }
    const converted = localToWorldPosition(localPosition, building);
    worldPosition = converted ? clampToLimit(converted, WORLD_POSITION_LIMIT) : { ...localPosition };
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    const list = [...subscribers];
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](snap);
      } catch {
        // Isolate subscriber errors so runtime updates continue.
      }
    }
  }

  function findCellLocation(rawCellId) {
    const cid = normalizeId(rawCellId);
    if (!cid) return null;
    const bid = cellIndex.get(cid);
    if (!bid) return null;
    const building = buildings.get(bid);
    if (!building) return null;
    const cell = building.cells.get(cid);
    if (!cell) return null;
    return { buildingId: bid, building, cellId: cid, cell };
  }

  function setCellPermissionInternal(cid, allowed) {
    if (cellPermissions.has(cid)) {
      cellPermissions.delete(cid);
    } else if (cellPermissions.size >= maxPermissions) {
      const oldest = cellPermissions.keys().next().value;
      if (oldest !== undefined) cellPermissions.delete(oldest);
    }
    cellPermissions.set(cid, allowed);
    const loc = findCellLocation(cid);
    if (loc) {
      loc.cell.allowed = allowed;
    }
    if (cid === activeCellId) {
      stats.accessRevoked = !allowed;
    }
  }

  function checkDoorAccess(rawCellId, rawActorId = actorId) {
    stats.doorChecks += 1;
    const cid = normalizeId(rawCellId);
    const aid = normalizeId(rawActorId);
    if (!cid || !aid) {
      return Object.freeze({
        allowed: false,
        reason: 'invalid_id',
        buildingId: null,
        cellId: cid,
        actorId: aid,
        cellAllowed: false,
        cellLocked: false,
        hasAclOverride: false,
      });
    }
    if (cid === WORLD_PARENT_ID) {
      return Object.freeze({
        allowed: true,
        reason: 'world',
        buildingId: null,
        cellId: WORLD_PARENT_ID,
        actorId: aid,
        cellAllowed: true,
        cellLocked: false,
        hasAclOverride: false,
      });
    }
    const loc = findCellLocation(cid);
    if (!loc) {
      const knownPerm = cellPermissions.has(cid) ? cellPermissions.get(cid) : false;
      return Object.freeze({
        allowed: knownPerm,
        reason: knownPerm ? 'unregistered_allowed' : 'unknown_cell',
        buildingId: null,
        cellId: cid,
        actorId: aid,
        cellAllowed: knownPerm,
        cellLocked: false,
        hasAclOverride: false,
      });
    }
    const { buildingId, building, cell } = loc;
    const hasAclOverride = cell.acl.has(aid);
    if (hasAclOverride) {
      const aclAllowed = cell.acl.get(aid) === true;
      return Object.freeze({
        allowed: aclAllowed,
        reason: aclAllowed ? 'acl_allowed' : 'acl_denied',
        buildingId,
        cellId: cid,
        actorId: aid,
        cellAllowed: cell.allowed,
        cellLocked: cell.locked,
        hasAclOverride: true,
      });
    }
    if (cell.allowed === false) {
      return Object.freeze({
        allowed: false,
        reason: 'permission_denied',
        buildingId,
        cellId: cid,
        actorId: aid,
        cellAllowed: false,
        cellLocked: cell.locked,
        hasAclOverride: false,
      });
    }
    if (cell.locked || building.doorLocked) {
      return Object.freeze({
        allowed: false,
        reason: cell.locked ? 'cell_locked' : 'building_locked',
        buildingId,
        cellId: cid,
        actorId: aid,
        cellAllowed: cell.allowed,
        cellLocked: cell.locked,
        hasAclOverride: false,
      });
    }
    return Object.freeze({
      allowed: true,
      reason: 'ok',
      buildingId,
      cellId: cid,
      actorId: aid,
      cellAllowed: cell.allowed,
      cellLocked: false,
      hasAclOverride: false,
    });
  }

  function registerBuilding(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      lastError = 'invalid_building';
      return failResult('invalid_building');
    }
    const bid = normalizeId(raw.id);
    if (!bid) {
      lastError = 'invalid_building_id';
      return failResult('invalid_building_id');
    }
    if (!buildings.has(bid) && buildings.size >= maxBuildings) {
      lastError = 'building_cap_reached';
      return failResult('building_cap_reached');
    }

    const pos = toVec3(raw.position ?? raw.origin, { x: 0, y: 0, z: 0 });
    const clampedOrigin = clampToLimit(pos, WORLD_POSITION_LIMIT);
    const bRotation = raw.rotation ? toQuat(raw.rotation) : null;
    const bYaw = bRotation
      ? quatToYaw(bRotation)
      : (isFiniteNumber(raw.yaw) ? wrapAngle(raw.yaw) : 0);
    const rotation = bRotation ?? yawToQuat(bYaw);

    const cellsMap = new Map();
    const rawCells = Array.isArray(raw.cells) ? raw.cells : [];
    let rejectedCells = 0;
    for (let i = 0; i < rawCells.length && cellsMap.size < maxCellsPerBuilding; i += 1) {
      const rc = rawCells[i];
      if (!rc || typeof rc !== 'object') {
        rejectedCells += 1;
        continue;
      }
      const cid = normalizeId(rc.id);
      if (!cid || cid === WORLD_PARENT_ID) {
        rejectedCells += 1;
        continue;
      }
      const aclMap = new Map();
      if (rc.acl && typeof rc.acl === 'object' && !Array.isArray(rc.acl)) {
        const aclKeys = Object.keys(rc.acl);
        for (let j = 0; j < aclKeys.length && aclMap.size < maxPermissions; j += 1) {
          const aid = normalizeId(aclKeys[j]);
          if (!aid) continue;
          if (typeof rc.acl[aclKeys[j]] === 'boolean') {
            aclMap.set(aid, rc.acl[aclKeys[j]]);
          }
        }
      }
      const hasPendingPerm = cellPermissions.has(cid);
      const allowed = hasPendingPerm
        ? cellPermissions.get(cid)
        : (typeof rc.allowed === 'boolean' ? rc.allowed : true);
      const floorY = isFiniteNumber(rc.floorY)
        ? normalizeZero(clamp(-CELL_POSITION_LIMIT, rc.floorY, CELL_POSITION_LIMIT))
        : 0;
      const exits = [];
      if (Array.isArray(rc.exits)) {
        for (let j = 0; j < rc.exits.length && exits.length < maxPortalsPerBuilding; j += 1) {
          const ex = normalizeId(rc.exits[j]);
          if (ex && !exits.includes(ex)) exits.push(ex);
        }
      }
      cellsMap.set(cid, {
        id: cid,
        name: sanitizeText(rc.name || cid, 64),
        index: Number.isInteger(rc.index) && rc.index >= 0 ? rc.index : i + 1,
        allowed,
        locked: Boolean(rc.locked),
        bounds: normalizeBounds(rc.bounds),
        floorY,
        spawn: toVec3(rc.spawn, null),
        exits,
        portalIds: [],
        acl: aclMap,
      });
    }

    const portals = [];
    const rawPortals = Array.isArray(raw.portals) ? raw.portals : [];
    let rejectedPortals = 0;
    for (let i = 0; i < rawPortals.length && portals.length < maxPortalsPerBuilding; i += 1) {
      const rp = rawPortals[i];
      if (!rp || typeof rp !== 'object') {
        rejectedPortals += 1;
        continue;
      }
      const pid = normalizeId(rp.id ?? `portal_${i}`);
      const fromCellId = normalizeId(rp.fromCellId ?? rp.from);
      const toCellId = normalizeId(rp.toCellId ?? rp.to);
      const pPos = toVec3(rp.position, null);
      if (!pid || !fromCellId || !toCellId || !pPos) {
        rejectedPortals += 1;
        continue;
      }
      if (fromCellId === toCellId) {
        rejectedPortals += 1;
        continue;
      }
      const radius = positiveFinite(rp.radius, Math.min(2.0, interactRange), 16);
      const portal = {
        id: pid,
        fromCellId,
        toCellId,
        position: clampToLimit(pPos, CELL_POSITION_LIMIT),
        radius,
        bidirectional: rp.bidirectional !== false,
        locked: Boolean(rp.locked),
        doorId: normalizeId(rp.doorId) ?? null,
      };
      portals.push(portal);

      const fromCell = cellsMap.get(fromCellId);
      if (fromCell) {
        if (!fromCell.portalIds.includes(pid)) fromCell.portalIds.push(pid);
        if (!fromCell.exits.includes(toCellId)) fromCell.exits.push(toCellId);
      }
      if (portal.bidirectional && toCellId !== WORLD_PARENT_ID) {
        const toCell = cellsMap.get(toCellId);
        if (toCell) {
          if (!toCell.portalIds.includes(pid)) toCell.portalIds.push(pid);
          if (!toCell.exits.includes(fromCellId)) toCell.exits.push(fromCellId);
        }
      }
    }

    // Clear old cellIndex entries if replacing an existing building.
    const previous = buildings.get(bid);
    if (previous) {
      for (const oldCid of previous.cells.keys()) {
        if (cellIndex.get(oldCid) === bid) cellIndex.delete(oldCid);
      }
    }

    const defaultCellId = normalizeId(raw.defaultCellId) ?? [...cellsMap.keys()][0] ?? null;
    const record = {
      id: bid,
      name: sanitizeText(raw.name || bid, 80),
      position: clampedOrigin,
      yaw: bYaw,
      rotation,
      doorLocked: Boolean(raw.doorLocked),
      defaultCellId: defaultCellId && cellsMap.has(defaultCellId) ? defaultCellId : ([...cellsMap.keys()][0] ?? null),
      cells: cellsMap,
      portals,
    };
    buildings.set(bid, record);
    for (const cid of cellsMap.keys()) {
      cellIndex.set(cid, bid);
    }

    lastError = null;
    recordHistory('building_registered', `${record.name} (${cellsMap.size} cells, ${portals.length} portals)`);
    notify();
    return Object.freeze({
      ok: true,
      buildingId: bid,
      cellCount: cellsMap.size,
      portalCount: portals.length,
      rejectedCells,
      rejectedPortals,
    });
  }

  function transitionIntoCell(building, cell, pos, reason, bypassAccess = false) {
    if (!bypassAccess) {
      const access = checkDoorAccess(cell.id, actorId);
      if (!access.allowed) {
        stats.portalBlocked += 1;
        lastError = access.reason;
        recordHistory('door_denied', `${cell.name}: ${access.reason}`, { allowed: false });
        notify();
        return failResult(access.reason, { buildingId: building.id, cellId: cell.id });
      }
    }

    const previousCellId = activeCellId;
    const parentChanged = previousCellId !== cell.id;
    const candidate = pos !== undefined && pos !== null
      ? toVec3(pos)
      : (cell.spawn ? { ...cell.spawn } : { x: 0, y: cell.floorY, z: 0 });
    if (!candidate) {
      lastError = 'invalid_position';
      return failResult('invalid_position');
    }
    const { pos: clampedLocal } = clampToBounds(candidate, cell.bounds);

    activeBuildingId = building.id;
    activeCellId = cell.id;
    localPosition = clampedLocal;
    syncWorldFromLocal();
    grounded = localPosition.y <= cell.floorY + EPS;
    velocity = { x: 0, y: 0, z: 0 };
    if (parentChanged) seated = null;
    stats.accessRevoked = cell.allowed === false;
    sequence = (sequence + 1) >>> 0;

    interpState = interpolateGroundActor(
      interpState,
      {
        position: localPosition,
        yaw,
        speed: 0,
        parentId: activeCellId,
        sequence,
      },
      0,
      { warpDistance, ignoreSequence: true },
    );

    refreshKinematics(cell.floorY);
    lastError = null;
    recordHistory(reason, `${building.name} / ${cell.name}`, {
      allowed: cell.allowed,
      fromCellId: previousCellId,
    });
    notify();

    return Object.freeze({
      ok: true,
      buildingId: building.id,
      cellId: cell.id,
      previousCellId,
      parentChanged,
      localPosition: Object.freeze({ ...localPosition }),
      worldPosition: Object.freeze({ ...worldPosition }),
    });
  }

  function enterCell(rawBuildingId, rawCellId, pos = null) {
    const bid = normalizeId(rawBuildingId);
    const cid = normalizeId(rawCellId);
    if (!bid || !cid) {
      lastError = 'invalid_id';
      return failResult('invalid_id');
    }
    const building = buildings.get(bid);
    if (!building) {
      lastError = 'unknown_building';
      return failResult('unknown_building');
    }
    const cell = building.cells.get(cid);
    if (!cell) {
      lastError = 'unknown_cell';
      return failResult('unknown_cell');
    }
    const res = transitionIntoCell(building, cell, pos, 'enter_cell', false);
    if (res.ok && res.parentChanged) {
      stats.portalTraversals += 1;
    }
    return res;
  }

  function exitToWorld(pos = null) {
    const previousCellId = activeCellId;
    let nextWorld;
    if (pos !== undefined && pos !== null) {
      const parsed = toVec3(pos);
      if (!parsed) {
        lastError = 'invalid_position';
        return failResult('invalid_position');
      }
      nextWorld = clampToLimit(parsed, WORLD_POSITION_LIMIT);
    } else if (activeBuildingId && activeCellId !== WORLD_PARENT_ID) {
      const building = buildings.get(activeBuildingId);
      const converted = building ? localToWorldPosition(localPosition, building) : null;
      nextWorld = converted ? clampToLimit(converted, WORLD_POSITION_LIMIT) : { ...worldPosition };
    } else {
      nextWorld = { ...worldPosition };
    }

    activeBuildingId = null;
    activeCellId = WORLD_PARENT_ID;
    worldPosition = nextWorld;
    localPosition = { ...nextWorld };
    velocity = { x: 0, y: 0, z: 0 };
    grounded = true;
    seated = null;
    stats.accessRevoked = false;
    sequence = (sequence + 1) >>> 0;

    interpState = interpolateGroundActor(
      interpState,
      {
        position: worldPosition,
        yaw,
        speed: 0,
        parentId: WORLD_PARENT_ID,
        sequence,
      },
      0,
      { warpDistance, ignoreSequence: true },
    );

    refreshKinematics(0);
    if (previousCellId !== WORLD_PARENT_ID) {
      stats.portalTraversals += 1;
    }
    lastError = null;
    recordHistory('exit_to_world', `Exited cell ${previousCellId}`, { fromCellId: previousCellId });
    notify();

    return Object.freeze({
      ok: true,
      buildingId: null,
      cellId: WORLD_PARENT_ID,
      previousCellId,
      localPosition: Object.freeze({ ...localPosition }),
      worldPosition: Object.freeze({ ...worldPosition }),
    });
  }

  function stepMovement(dtSec, input = {}) {
    if (!isFiniteNumber(dtSec) || dtSec < 0) {
      lastError = 'invalid_dt';
      return failResult('invalid_dt');
    }
    const safeInput = input && typeof input === 'object' ? input : {};
    const dt = Math.min(dtSec, maxDt);
    const forward = isFiniteNumber(safeInput.forward) ? clamp(-1, safeInput.forward, 1) : 0;
    const strafe = isFiniteNumber(safeInput.strafe) ? clamp(-1, safeInput.strafe, 1) : 0;
    const turn = isFiniteNumber(safeInput.turn) ? safeInput.turn : 0;

    if (isFiniteNumber(safeInput.yaw)) {
      const delta = shortestYawDelta(yaw, safeInput.yaw);
      yaw = wrapAngle(yaw + delta);
    } else if (turn !== 0) {
      yaw = wrapAngle(yaw + turn * dt);
    }
    if (isFiniteNumber(safeInput.pitch)) {
      pitch = safeInput.pitch;
    }
    if (isFiniteNumber(safeInput.cameraDistance) && safeInput.cameraDistance >= 0) {
      cameraDistance = Math.min(safeInput.cameraDistance, 100);
    }
    if (typeof safeInput.firstPerson === 'boolean') {
      firstPerson = safeInput.firstPerson;
    }

    const activeBuilding = activeBuildingId ? buildings.get(activeBuildingId) ?? null : null;
    const activeCell = activeBuilding && activeCellId !== WORLD_PARENT_ID
      ? activeBuilding.cells.get(activeCellId) ?? null
      : null;

    const floorY = isFiniteNumber(safeInput.groundHeight)
      ? safeInput.groundHeight
      : (activeCell ? activeCell.floorY : 0);

    const prevPos = activeCellId === WORLD_PARENT_ID ? { ...worldPosition } : { ...localPosition };
    const speed = safeInput.run ? runSpeed : walkSpeed;

    let jumped = false;
    if (safeInput.jump && grounded) {
      seated = null;
      velocity.y = jumpVelocity;
      grounded = false;
      jumped = true;
      stats.jumpCount += 1;
      recordHistory('jump', `vz/vy jump from y=${prevPos.y.toFixed(2)}`);
    }

    let desiredPos = { ...prevPos };
    const hasDirInput = Math.abs(forward) > EPS || Math.abs(strafe) > EPS;
    if (hasDirInput) {
      seated = null;
      const len = Math.hypot(forward, strafe);
      const nf = len > 1 ? forward / len : forward;
      const ns = len > 1 ? strafe / len : strafe;
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      const moveX = (sinY * nf + cosY * ns) * speed;
      const moveZ = (cosY * nf - sinY * ns) * speed;
      velocity.x = normalizeZero(moveX);
      velocity.z = normalizeZero(moveZ);
      desiredPos.x += moveX * dt;
      desiredPos.z += moveZ * dt;
    } else if (safeInput.targetPosition) {
      const target = toVec3(safeInput.targetPosition);
      if (target) {
        seated = null;
        const stepped = interpolateGroundActor(
          {
            position: prevPos,
            yaw,
            speed,
            parentId: activeCellId,
            sequence,
          },
          {
            position: target,
            yaw,
            speed,
            parentId: activeCellId,
            sequence: (sequence + 1) >>> 0,
          },
          dt,
          { maxSpeed: speed, warpDistance, ignoreSequence: true },
        );
        if (stepped) {
          desiredPos = { ...stepped.position };
          velocity.x = normalizeZero(stepped.velocity.x);
          velocity.z = normalizeZero(stepped.velocity.z);
        }
      }
    } else {
      velocity.x = 0;
      velocity.z = 0;
    }

    // Vertical integration
    if (!grounded || velocity.y !== 0) {
      velocity.y = normalizeZero(velocity.y - gravity * dt);
      desiredPos.y += velocity.y * dt;
      if (desiredPos.y <= floorY) {
        desiredPos.y = floorY;
        velocity.y = 0;
        grounded = true;
      }
    } else if (desiredPos.y < floorY) {
      desiredPos.y = floorY;
    }

    let collision = false;
    let portalEvent = null;

    if (activeCell && activeBuilding) {
      // Check proximity to unlocked portals before wall clamping
      const candidatePortals = activeBuilding.portals.filter(
        (p) => p.fromCellId === activeCell.id || (p.bidirectional && p.toCellId === activeCell.id),
      );
      let nearOpenPortal = false;
      for (let i = 0; i < candidatePortals.length; i += 1) {
        const portal = candidatePortals[i];
        const band = evaluateRangeBand({
          from: desiredPos,
          to: portal.position,
          mode: 'interact',
          interactRange: portal.radius,
          use3d: false,
        });
        if (!band.inRange) continue;

        const destCellId = portal.fromCellId === activeCell.id ? portal.toCellId : portal.fromCellId;
        if (portal.locked) {
          stats.portalBlocked += 1;
          portalEvent = { status: 'blocked', reason: 'portal_locked', portalId: portal.id, toCellId: destCellId };
          recordHistory('portal_blocked', `Portal ${portal.id} is locked`, { allowed: false });
          continue;
        }
        if (destCellId === WORLD_PARENT_ID) {
          const exitPos = localToWorldPosition(desiredPos, activeBuilding);
          exitToWorld(exitPos);
          portalEvent = { status: 'exited', portalId: portal.id, toCellId: WORLD_PARENT_ID };
          nearOpenPortal = true;
          break;
        }
        const access = checkDoorAccess(destCellId, actorId);
        if (!access.allowed) {
          stats.portalBlocked += 1;
          portalEvent = { status: 'blocked', reason: access.reason, portalId: portal.id, toCellId: destCellId };
          recordHistory('portal_blocked', `Door to ${destCellId}: ${access.reason}`, { allowed: false });
          continue;
        }
        const destCell = activeBuilding.cells.get(destCellId);
        if (destCell) {
          transitionIntoCell(activeBuilding, destCell, desiredPos, 'portal_traversal', true);
          stats.portalTraversals += 1;
          portalEvent = { status: 'traversed', portalId: portal.id, toCellId: destCellId };
          nearOpenPortal = true;
          break;
        }
      }

      if (!nearOpenPortal) {
        const clamped = clampToBounds(desiredPos, activeCell.bounds);
        collision = clamped.collided;
        localPosition = clamped.pos;
        syncWorldFromLocal();
      }
    } else {
      worldPosition = clampToLimit(desiredPos, WORLD_POSITION_LIMIT);
      localPosition = { ...worldPosition };
    }

    const currentPos = activeCellId === WORLD_PARENT_ID ? worldPosition : localPosition;
    const bearing = computeGroundDistanceAndBearing(prevPos, currentPos, yaw);
    const moved = Boolean(bearing && bearing.distance3d > EPS);

    sequence = (sequence + 1) >>> 0;
    interpState = interpolateGroundActor(
      interpState,
      {
        position: currentPos,
        yaw,
        speed: dt > 0 && bearing ? bearing.distance2d / dt : 0,
        parentId: activeCellId,
        sequence,
      },
      dt,
      { maxSpeed: runSpeed * 2, warpDistance, ignoreSequence: true },
    );

    refreshKinematics(floorY);
    if (!portalEvent) notify();

    return Object.freeze({
      ok: true,
      dt,
      moved,
      grounded,
      jumped,
      collision,
      distanceMoved: bearing ? bearing.distance3d : 0,
      buildingId: activeBuildingId,
      cellId: activeCellId,
      localPosition: Object.freeze({ ...localPosition }),
      worldPosition: Object.freeze({ ...worldPosition }),
      yaw,
      velocity: Object.freeze({ ...velocity }),
      portalEvent: portalEvent ? Object.freeze(portalEvent) : null,
      cameraPose: cameraPose ? deepFreeze({ ...cameraPose }) : null,
    });
  }

  function applyUpdateCellPermission(msg) {
    const cid = normalizeId(msg.target);
    if (!cid || typeof msg.allowed !== 'boolean') {
      stats.packetsRejected += 1;
      lastError = 'invalid_cell_permission';
      return failResult('invalid_cell_permission');
    }
    setCellPermissionInternal(cid, msg.allowed);
    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('cell_permission', `Cell ${cid} -> ${msg.allowed ? 'ALLOWED' : 'DENIED'}`, {
      allowed: msg.allowed,
    });
    notify();
    return Object.freeze({
      ok: true,
      type: 'UpdateCellPermissionMessage',
      cellId: cid,
      allowed: msg.allowed,
    });
  }

  function applyNetUpdateTransformWithParent(payload, targetActor) {
    if (!payload || typeof payload !== 'object') {
      stats.packetsRejected += 1;
      return failResult('invalid_transform_payload');
    }
    const seqNum = Number.isInteger(payload.sequenceNumber)
      ? payload.sequenceNumber >>> 0
      : (isFiniteNumber(payload.sequenceNumber) ? Math.trunc(payload.sequenceNumber) >>> 0 : null);
    const parentId = normalizeId(payload.parent ?? WORLD_PARENT_ID);
    const tPos = toVec3(payload.transform?.position);
    const tQuat = payload.transform?.quaternion ? toQuat(payload.transform.quaternion) : null;
    const speed = isFiniteNumber(payload.speed) ? payload.speed : 0;
    const lookAtYaw = isFiniteNumber(payload.lookAtYaw) ? wrapAngle(payload.lookAtYaw) : 0;
    if (seqNum === null || !parentId || !tPos) {
      stats.packetsRejected += 1;
      return failResult('invalid_transform_fields');
    }

    const nextYaw = payload.useLookAtYaw
      ? lookAtYaw
      : (tQuat ? quatToYaw(tQuat) : yaw);

    const aid = normalizeId(targetActor ?? actorId) ?? actorId;
    const isSelf = aid === actorId;

    if (isSelf) {
      if (stats.lastSequence > 0 && compareSequenceUint32(stats.lastSequence, seqNum) < 0) {
        stats.staleTransformsRejected += 1;
        recordHistory('stale_transform', `Dropped seq ${seqNum} < ${stats.lastSequence}`);
        notify();
        return Object.freeze({
          ok: true,
          type: 'CM_netUpdateTransformWithParent',
          stale: true,
          sequenceNumber: seqNum,
        });
      }
      stats.lastSequence = seqNum;
      sequence = seqNum;
      const limit = parentId === WORLD_PARENT_ID ? WORLD_POSITION_LIMIT : CELL_POSITION_LIMIT;
      const clampedPos = clampToLimit(tPos, limit);

      if (parentId === WORLD_PARENT_ID) {
        activeBuildingId = null;
        activeCellId = WORLD_PARENT_ID;
        worldPosition = clampedPos;
        localPosition = { ...clampedPos };
        stats.accessRevoked = false;
      } else {
        const loc = findCellLocation(parentId);
        activeBuildingId = loc ? loc.buildingId : activeBuildingId;
        activeCellId = parentId;
        localPosition = loc ? clampToBounds(clampedPos, loc.cell.bounds).pos : clampedPos;
        syncWorldFromLocal();
      }
      yaw = nextYaw;
      interpState = interpolateGroundActor(
        interpState,
        {
          position: activeCellId === WORLD_PARENT_ID ? worldPosition : localPosition,
          yaw,
          speed,
          parentId: activeCellId,
          sequence: seqNum,
        },
        0.016,
        { warpDistance },
      );
      refreshKinematics();
    } else {
      const existing = actors.get(aid) ?? null;
      if (!existing && actors.size >= maxActors) {
        const oldest = actors.keys().next().value;
        if (oldest !== undefined) actors.delete(oldest);
      }
      if (existing && compareSequenceUint32(existing.sequence, seqNum) < 0) {
        stats.staleTransformsRejected += 1;
        notify();
        return Object.freeze({
          ok: true,
          type: 'CM_netUpdateTransformWithParent',
          stale: true,
          actorId: aid,
          sequenceNumber: seqNum,
        });
      }
      const loc = parentId === WORLD_PARENT_ID ? null : findCellLocation(parentId);
      const limit = parentId === WORLD_PARENT_ID ? WORLD_POSITION_LIMIT : CELL_POSITION_LIMIT;
      const pos = clampToLimit(tPos, limit);
      const worldPos = loc ? (localToWorldPosition(pos, loc.building) ?? pos) : pos;
      const stepped = interpolateGroundActor(
        existing,
        { position: pos, yaw: nextYaw, speed, parentId, sequence: seqNum },
        0.016,
        { warpDistance },
      );
      actors.set(aid, {
        id: aid,
        parentId,
        position: stepped ? stepped.position : pos,
        worldPosition: clampToLimit(worldPos, WORLD_POSITION_LIMIT),
        yaw: nextYaw,
        speed,
        sequence: seqNum,
        event: stepped ? stepped.event : 'init',
      });
    }

    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('transform_update', `${aid} -> cell ${parentId} seq=${seqNum}`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_netUpdateTransformWithParent',
      stale: false,
      actorId: aid,
      parentId,
      sequenceNumber: seqNum,
    });
  }

  function applyTransferObjectToCell(payload) {
    const cid = normalizeId(payload?.cellId);
    const pos = toVec3(payload?.position);
    if (!cid || !pos) {
      stats.packetsRejected += 1;
      return failResult('invalid_transfer_payload');
    }
    if (payload.rotation) {
      const q = toQuat(payload.rotation);
      if (q) yaw = quatToYaw(q);
    }
    stats.messagesApplied += 1;
    if (cid === WORLD_PARENT_ID) {
      const res = exitToWorld(pos);
      return Object.freeze({ ...res, type: 'CM_transferObjectToCell', serverTransfer: true });
    }
    const loc = findCellLocation(cid);
    if (loc) {
      const res = transitionIntoCell(loc.building, loc.cell, pos, 'transfer_to_cell', true);
      if (res.ok && res.parentChanged) stats.portalTraversals += 1;
      return Object.freeze({ ...res, type: 'CM_transferObjectToCell', serverTransfer: true });
    }
    const prev = activeCellId;
    activeBuildingId = null;
    activeCellId = cid;
    localPosition = clampToLimit(pos, CELL_POSITION_LIMIT);
    worldPosition = clampToLimit(pos, WORLD_POSITION_LIMIT);
    seated = null;
    sequence = (sequence + 1) >>> 0;
    refreshKinematics();
    recordHistory('transfer_to_cell', `Server transfer -> unregistered cell ${cid}`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_transferObjectToCell',
      serverTransfer: true,
      buildingId: null,
      cellId: cid,
      previousCellId: prev,
      localPosition: Object.freeze({ ...localPosition }),
      worldPosition: Object.freeze({ ...worldPosition }),
    });
  }

  function applySitOnObject(payload) {
    const cid = normalizeId(payload?.chairCellId);
    const pos = toVec3(payload?.chairPosition);
    if (!cid || !pos) {
      stats.packetsRejected += 1;
      return failResult('invalid_sit_payload');
    }
    const limit = cid === WORLD_PARENT_ID ? WORLD_POSITION_LIMIT : CELL_POSITION_LIMIT;
    const clampedPos = clampToLimit(pos, limit);
    seated = {
      active: true,
      chairCellId: cid,
      chairPosition: clampedPos,
    };
    if (cid === WORLD_PARENT_ID) {
      activeBuildingId = null;
      activeCellId = WORLD_PARENT_ID;
      worldPosition = { ...clampedPos };
      localPosition = { ...clampedPos };
    } else {
      const loc = findCellLocation(cid);
      if (loc) {
        activeBuildingId = loc.buildingId;
        activeCellId = cid;
        localPosition = clampToBounds(clampedPos, loc.cell.bounds).pos;
        syncWorldFromLocal();
      } else {
        activeBuildingId = null;
        activeCellId = cid;
        localPosition = { ...clampedPos };
      }
    }
    velocity = { x: 0, y: 0, z: 0 };
    grounded = true;
    refreshKinematics();
    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('sit_on_object', `Seated in cell ${cid}`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_sitOnObject',
      chairCellId: cid,
      chairPosition: Object.freeze({ ...clampedPos }),
    });
  }

  function applyTeleportAck(payload) {
    if (!payload || !Number.isInteger(payload.sequenceId)) {
      stats.packetsRejected += 1;
      return failResult('invalid_teleport_ack');
    }
    stats.teleportAckSeq = payload.sequenceId;
    stats.teleportAckCount += 1;
    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('teleport_ack', `Ack seq ${payload.sequenceId}`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_teleportAck',
      sequenceId: payload.sequenceId,
    });
  }

  function applyAddIgnoreIntersect(payload) {
    const id = normalizeId(payload?.id);
    if (!id) {
      stats.packetsRejected += 1;
      return failResult('invalid_ignore_id');
    }
    if (!ignoreIntersectIds.has(id) && ignoreIntersectIds.size >= maxIgnoreIntersect) {
      stats.packetsRejected += 1;
      lastError = 'ignore_cap_reached';
      return failResult('ignore_cap_reached');
    }
    ignoreIntersectIds.add(id);
    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('add_ignore_intersect', `Ignore ${id}`);
    notify();
    return Object.freeze({ ok: true, type: 'CM_addIgnoreIntersect', id });
  }

  function applyRemoveIgnoreIntersect(payload) {
    const id = normalizeId(payload?.id);
    if (!id) {
      stats.packetsRejected += 1;
      return failResult('invalid_ignore_id');
    }
    const removed = ignoreIntersectIds.delete(id);
    stats.messagesApplied += 1;
    lastError = null;
    recordHistory('remove_ignore_intersect', `Unignore ${id}`);
    notify();
    return Object.freeze({ ok: true, type: 'CM_removeIgnoreIntersect', id, removed });
  }

  function applyPushCreature(payload) {
    const attackerPos = toVec3(payload?.attackerPos);
    const defenderPos = toVec3(payload?.defenderPos);
    const rawDist = payload?.distance;
    if (!attackerPos || !defenderPos || !isFiniteNumber(rawDist) || rawDist < 0) {
      stats.packetsRejected += 1;
      return failResult('invalid_push_payload');
    }
    const dist = Math.min(rawDist, maxPushDistance);
    const bearing = computeGroundDistanceAndBearing(attackerPos, defenderPos, yaw);
    const dirX = bearing && bearing.distance2d > EPS ? bearing.dx / bearing.distance2d : Math.sin(yaw);
    const dirZ = bearing && bearing.distance2d > EPS ? bearing.dz / bearing.distance2d : Math.cos(yaw);

    const activeBuilding = activeBuildingId ? buildings.get(activeBuildingId) ?? null : null;
    const activeCell = activeBuilding && activeCellId !== WORLD_PARENT_ID
      ? activeBuilding.cells.get(activeCellId) ?? null
      : null;

    const pushedRaw = {
      x: defenderPos.x + dirX * dist,
      y: defenderPos.y,
      z: defenderPos.z + dirZ * dist,
    };

    if (activeCell) {
      const clamped = clampToBounds(pushedRaw, activeCell.bounds);
      localPosition = clamped.pos;
      syncWorldFromLocal();
    } else {
      worldPosition = clampToLimit(pushedRaw, WORLD_POSITION_LIMIT);
      localPosition = { ...worldPosition };
    }

    seated = null;
    stats.pushCount += 1;
    stats.messagesApplied += 1;
    refreshKinematics();
    lastError = null;
    recordHistory('push_creature', `Pushed ${dist.toFixed(2)}m`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_pushCreature',
      distance: dist,
      localPosition: Object.freeze({ ...localPosition }),
      worldPosition: Object.freeze({ ...worldPosition }),
    });
  }

  function applyJump() {
    seated = null;
    velocity.y = jumpVelocity;
    grounded = false;
    stats.jumpCount += 1;
    stats.messagesApplied += 1;
    refreshKinematics();
    lastError = null;
    recordHistory('jump', `CM_jump (count=${stats.jumpCount})`);
    notify();
    return Object.freeze({
      ok: true,
      type: 'CM_jump',
      jumpCount: stats.jumpCount,
      velocityY: velocity.y,
    });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      stats.packetsRejected += 1;
      lastError = 'invalid_message';
      return failResult('invalid_message');
    }

    if (msg.type === 'UpdateCellPermissionMessage') {
      return applyUpdateCellPermission(msg);
    }

    if (msg.type === 'ObjControllerMessage') {
      const code = msg.code;
      const payload = msg.payload ?? msg;
      if (!Number.isInteger(code) || !HANDLED_CM_CODE_SET.has(code)) {
        stats.packetsRejected += 1;
        return failResult('unhandled_controller_code', { code });
      }
      return dispatchControllerCode(code, payload, msg.target);
    }

    if (Number.isInteger(msg.code) && HANDLED_CM_CODE_SET.has(msg.code)) {
      return dispatchControllerCode(msg.code, msg, msg.target);
    }

    stats.packetsRejected += 1;
    lastError = 'unhandled_message';
    return failResult('unhandled_message');
  }

  function dispatchControllerCode(code, payload, target) {
    switch (code) {
      case INTERIOR_CM_CODES.CM_netUpdateTransformWithParent:
        return applyNetUpdateTransformWithParent(payload, target);
      case INTERIOR_CM_CODES.CM_transferObjectToCell:
        return applyTransferObjectToCell(payload);
      case INTERIOR_CM_CODES.CM_sitOnObject:
        return applySitOnObject(payload);
      case INTERIOR_CM_CODES.CM_teleportAck:
        return applyTeleportAck(payload);
      case INTERIOR_CM_CODES.CM_addIgnoreIntersect:
        return applyAddIgnoreIntersect(payload);
      case INTERIOR_CM_CODES.CM_removeIgnoreIntersect:
        return applyRemoveIgnoreIntersect(payload);
      case INTERIOR_CM_CODES.CM_pushCreature:
        return applyPushCreature(payload);
      case INTERIOR_CM_CODES.CM_jump:
        return applyJump();
      default:
        stats.packetsRejected += 1;
        return failResult('unhandled_controller_code', { code });
    }
  }

  function applyPacket(bytes) {
    const view = toUint8View(bytes);
    if (!view) {
      stats.packetsRejected += 1;
      lastError = 'invalid_packet';
      return failResult('invalid_packet');
    }
    if (view.byteLength < 6) {
      stats.packetsRejected += 1;
      lastError = 'short_packet';
      return failResult('short_packet');
    }
    try {
      const r = new Reader(view);
      const members = r.u16();
      const cmd = r.u32();

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (members !== 5 || view.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          stats.packetsRejected += 1;
          lastError = 'short_controller_packet';
          return failResult('short_controller_packet');
        }
        const flags = r.u32();
        const code = r.int();
        const target = r.id();
        const value = r.float();
        if (!HANDLED_CM_CODE_SET.has(code)) {
          stats.packetsRejected += 1;
          lastError = 'unhandled_controller_code';
          return failResult('unhandled_controller_code', { code });
        }
        const body = view.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        const parsed = parseParityControllerPayload(code, body);
        if (!parsed || typeof parsed !== 'object') {
          stats.packetsRejected += 1;
          lastError = 'malformed_controller_payload';
          return failResult('malformed_controller_payload', { code });
        }
        const payload = Object.hasOwn(parsed, 'decoded') && Object.hasOwn(parsed, 'payload')
          ? (parsed.decoded ? parsed.payload : null)
          : parsed;
        if (!payload) {
          stats.packetsRejected += 1;
          lastError = 'undecoded_controller_payload';
          return failResult('undecoded_controller_payload', { code });
        }
        const result = applyMessage({
          type: 'ObjControllerMessage',
          flags,
          code,
          name: CM_NAMES[code] ?? null,
          target,
          value,
          payload,
        });
        if (result && result.ok) {
          stats.packetsApplied += 1;
        }
        return result;
      }

      const parsed = cmd === OPCODE_UPDATE_CELL_PERMISSION
        ? (parseParityMessage(view) ?? parseUpdateCellPermissionMessage(view))
        : parseParityMessage(view);
      if (!parsed) {
        stats.packetsRejected += 1;
        lastError = 'unhandled_packet';
        return failResult('unhandled_packet');
      }
      const result = applyMessage(parsed);
      if (result && result.ok) {
        stats.packetsApplied += 1;
      }
      return result;
    } catch (err) {
      stats.packetsRejected += 1;
      lastError = err instanceof LoginError ? err.message : 'malformed_packet';
      return failResult('malformed_packet', { error: lastError });
    }
  }

  function getSnapshot() {
    const buildingList = [];
    for (const b of buildings.values()) {
      const cells = [];
      for (const c of b.cells.values()) {
        const aclEntries = [];
        for (const [aid, allow] of c.acl.entries()) {
          aclEntries.push({ actorId: aid, allowed: allow });
        }
        cells.push({
          id: c.id,
          name: c.name,
          index: c.index,
          allowed: c.allowed,
          locked: c.locked,
          floorY: c.floorY,
          bounds: c.bounds ? { ...c.bounds } : null,
          exits: [...c.exits],
          portalIds: [...c.portalIds],
          acl: aclEntries,
        });
      }
      cells.sort((a, bCell) => a.index - bCell.index);
      const portals = b.portals.map((p) => ({
        id: p.id,
        fromCellId: p.fromCellId,
        toCellId: p.toCellId,
        position: { ...p.position },
        radius: p.radius,
        bidirectional: p.bidirectional,
        locked: p.locked,
        doorId: p.doorId,
      }));
      buildingList.push({
        id: b.id,
        name: b.name,
        position: { ...b.position },
        yaw: b.yaw,
        rotation: { ...b.rotation },
        doorLocked: b.doorLocked,
        defaultCellId: b.defaultCellId,
        cells,
        portals,
      });
    }

    const permissionsList = [];
    for (const [cid, allowed] of cellPermissions.entries()) {
      permissionsList.push({ cellId: cid, allowed });
    }
    permissionsList.sort((a, b) => a.cellId.localeCompare(b.cellId));

    const actorList = [];
    for (const a of actors.values()) {
      actorList.push({
        id: a.id,
        parentId: a.parentId,
        position: { ...a.position },
        worldPosition: { ...a.worldPosition },
        yaw: a.yaw,
        speed: a.speed,
        sequence: a.sequence,
        event: a.event,
      });
    }

    const activeBuilding = activeBuildingId ? buildings.get(activeBuildingId) ?? null : null;
    const activeCell = activeBuilding && activeCellId !== WORLD_PARENT_ID
      ? activeBuilding.cells.get(activeCellId) ?? null
      : null;

    return deepFreeze({
      actorId,
      buildingId: activeBuildingId,
      buildingName: activeBuilding ? activeBuilding.name : null,
      cellId: activeCellId,
      cellName: activeCell ? activeCell.name : (activeCellId === WORLD_PARENT_ID ? 'World' : activeCellId),
      parentId: activeCellId,
      inInterior: activeCellId !== WORLD_PARENT_ID,
      cellAllowed: activeCell ? activeCell.allowed : true,
      cellLocked: activeCell ? activeCell.locked : false,
      localPosition: { ...localPosition },
      worldPosition: { ...worldPosition },
      yaw,
      pitch,
      velocity: { ...velocity },
      grounded,
      seated: seated ? { ...seated, chairPosition: { ...seated.chairPosition } } : null,
      quantizedTransform: quantizedTransform ? { ...quantizedTransform } : null,
      dequantizedTransform: dequantizedTransform
        ? {
          ...dequantizedTransform,
          position: { ...dequantizedTransform.position },
          rotation: [...dequantizedTransform.rotation],
        }
        : null,
      cameraPose: cameraPose
        ? {
          ...cameraPose,
          position: { ...cameraPose.position },
          lookAt: { ...cameraPose.lookAt },
          forward: { ...cameraPose.forward },
        }
        : null,
      buildings: buildingList,
      cellPermissions: permissionsList,
      ignoreIntersectIds: [...ignoreIntersectIds].sort(),
      actors: actorList,
      history: history.map((h) => ({ ...h })),
      stats: { ...stats },
      lastError,
      caps: {
        maxBuildings,
        maxCellsPerBuilding,
        maxPortalsPerBuilding,
        maxPermissions,
        maxIgnoreIntersect,
        maxActors,
        maxHistory,
        maxPushDistance,
        worldPositionScale: WORLD_POSITION_SCALE,
        cellPositionScale: CELL_POSITION_SCALE,
        yawQuantScale: YAW_QUANT_SCALE,
        worldPositionLimit: WORLD_POSITION_LIMIT,
        cellPositionLimit: CELL_POSITION_LIMIT,
      },
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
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
    buildings.clear();
    cellIndex.clear();
    cellPermissions.clear();
    ignoreIntersectIds.clear();
    actors.clear();
    history.length = 0;

    activeBuildingId = null;
    activeCellId = WORLD_PARENT_ID;
    localPosition = { ...defaultPosition };
    worldPosition = { ...defaultPosition };
    yaw = defaultYaw;
    pitch = defaultCameraPitch;
    cameraDistance = defaultCameraDistance;
    firstPerson = Boolean(opts.firstPerson);
    velocity = { x: 0, y: 0, z: 0 };
    grounded = true;
    seated = null;
    sequence = 0;
    interpState = null;
    historySeq = 0;
    lastError = null;
    stats = createInitialStats();
    refreshKinematics(0);
    notify();
  }

  refreshKinematics(0);

  return Object.freeze({
    applyPacket,
    applyMessage,
    registerBuilding,
    enterCell,
    exitToWorld,
    checkDoorAccess,
    stepMovement,
    getSnapshot,
    subscribe,
    reset,
  });
}

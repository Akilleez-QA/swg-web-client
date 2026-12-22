// Live Waypoints, Client Paths & AI Pathing runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no DOM globals).
//
// Reuses existing lib/parity/ codecs & models:
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage)
//   - lib/parity/object-baselines.js (OBJECT_TAGS.WAYP, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (WAYP wire schema via index.js)
//   - lib/parity/tutorial-holocron-messages.js (AI_PATH_NODE_STATE; canonical
//     owner of AINodeInfo, AIPathInfo, CreateClientPathMessage, DestroyClientPathMessage)
//   - lib/parity/client-misc-messages.js (compatible Create/DestroyClientPath shapes)
//   - lib/parity/controller-wave5.js (CONTROLLER_WAVE5_CODES.CM_getWaypointForObject = 284)
//   - lib/parity/radial-examine-models.js (WaypointManagerModel, WAYPOINT_COLORS)
//   - lib/login.js (opcode)

import { opcode } from '../login.js';
import { parseParityMessage, parseParityObjectMessage } from './index.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { AI_PATH_NODE_STATE } from './tutorial-holocron-messages.js';
import { CONTROLLER_WAVE5_CODES } from './controller-wave5.js';
import { WaypointManagerModel, WAYPOINT_COLORS } from './radial-examine-models.js';

export { WAYPOINT_COLORS, AI_PATH_NODE_STATE };

export const CM_GET_WAYPOINT_FOR_OBJECT = CONTROLLER_WAVE5_CODES.CM_getWaypointForObject;

export const WAYPOINTS_PATHING_LIMITS = Object.freeze({
  defaultMaxWaypoints: 50,
  maxAllowedWaypoints: 200,
  defaultMaxClientPaths: 16,
  maxAllowedClientPaths: 128,
  defaultMaxPathPoints: 256,
  maxAllowedPathPoints: 1024,
  defaultMaxAiNodes: 256,
  maxAllowedAiNodes: 1024,
  defaultMaxAiPaths: 64,
  maxAllowedAiPaths: 256,
  defaultMaxAiPathNodes: 256,
  maxAllowedAiPathNodes: 1024,
  maxNeighborIds: 256,
  maxNameLength: 64,
  maxRegionLength: 64,
});

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const WAYP_TAG = OBJECT_TAGS.WAYP;
const WAYPOINT_COLOR_SET = new Set(WAYPOINT_COLORS);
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
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const CARDINAL_POINTS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
const AI_STATE_ENTRIES = Object.freeze(Object.entries(AI_PATH_NODE_STATE));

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
  return Math.max(min, Math.min(Math.floor(value), max));
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return wellFormed.replace(CONTROL_CHAR_RE, '').slice(0, maxLen);
}

function normalizeNetworkId(value) {
  let big;
  if (typeof value === 'bigint') {
    big = value;
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    big = BigInt(value);
  } else if (typeof value === 'string') {
    if (isForbiddenKey(value) || !SIGNED_ID_RE.test(value)) return null;
    big = BigInt(value);
  } else {
    return null;
  }
  if (big === 0n || big < INT64_MIN || big > INT64_MAX) return null;
  return big.toString();
}

function normalizeCellId(value) {
  if (value === undefined || value === null || value === '' || value === '0' || value === 0 || value === 0n) {
    return '0';
  }
  return normalizeNetworkId(value) ?? '0';
}

function normalizePlanet(value) {
  if (typeof value !== 'string' || isForbiddenKey(value)) return null;
  const trimmed = value.trim().toLowerCase();
  if (!PLANET_NAME_RE.test(trimmed) || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function normalizeColor(value) {
  if (typeof value !== 'string' || isForbiddenKey(value)) return null;
  const lower = value.trim().toLowerCase();
  return WAYPOINT_COLOR_SET.has(lower) ? lower : null;
}

function normalizeVec3(value) {
  if (!isPlainObject(value)) return null;
  if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y) || !isFiniteNumber(value.z)) {
    return null;
  }
  return {
    x: normalizeZero(value.x),
    y: normalizeZero(value.y),
    z: normalizeZero(value.z),
  };
}

function normalizeInt32(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < INT32_MIN || value > INT32_MAX) {
    return null;
  }
  return value === 0 ? 0 : value;
}

function normalizeInt32List(list, maxLen) {
  if (!Array.isArray(list)) return null;
  const cap = Math.min(list.length, maxLen);
  const out = [];
  for (let i = 0; i < cap; i += 1) {
    const n = normalizeInt32(list[i]);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

function isUsableUint8Array(value) {
  if (!(value instanceof Uint8Array)) return false;
  try {
    return !value.buffer?.detached;
  } catch {
    return false;
  }
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return value;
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

function bearingDegToCardinal(bearingDeg) {
  if (!isFiniteNumber(bearingDeg)) return null;
  const normalized = ((bearingDeg % 360) + 360) % 360;
  const idx = Math.round(normalized / 45) % 8;
  return CARDINAL_POINTS[idx];
}

function normalizeBearingDeg(bearingRad) {
  const deg = (bearingRad * 180) / Math.PI;
  const wrapped = ((deg % 360) + 360) % 360;
  return normalizeZero(wrapped >= 360 ? 0 : wrapped);
}

export function decodeAiNodeStateFlags(stateMask) {
  if (typeof stateMask !== 'number' || !Number.isInteger(stateMask)) {
    return Object.freeze([]);
  }
  const flags = [];
  for (let i = 0; i < AI_STATE_ENTRIES.length; i += 1) {
    const [name, bit] = AI_STATE_ENTRIES[i];
    if ((stateMask & bit) !== 0) flags.push(name);
  }
  return Object.freeze(flags);
}

export function computeDistanceBearing(from, to) {
  if (!isPlainObject(from) || !isPlainObject(to)) return null;
  const fromPlanet = normalizePlanet(from.planet);
  const toPlanet = normalizePlanet(to.planet);
  if (!fromPlanet || !toPlanet) return null;

  const fx = from.x;
  const fy = from.y ?? 0;
  const fz = from.z;
  const tx = to.x;
  const ty = to.y ?? 0;
  const tz = to.z;
  if (![fx, fy, fz, tx, ty, tz].every(isFiniteNumber)) return null;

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

  const dx = tx - fx;
  const dy = ty - fy;
  const dz = tz - fz;
  const distance2d = Math.hypot(dx, dz);
  const distance3d = Math.hypot(dx, dy, dz);
  if (![dx, dy, dz, distance2d, distance3d].every(isFiniteNumber)) {
    return null;
  }

  // SWG ground plane: 0 rad = +Z (north), +pi/2 rad = +X (east).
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

function compareWaypoints(a, b) {
  if (a.planet !== b.planet) return a.planet < b.planet ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
}

function compareIds(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

function cloneStringId(sid) {
  if (!isPlainObject(sid)) return null;
  return {
    table: sanitizeText(sid.table ?? '', 64),
    index: isFiniteNumber(sid.index) && sid.index > 0
      ? Math.min(0xffffffff, Math.trunc(sid.index))
      : 0,
    key: sanitizeText(sid.key ?? '', 64),
  };
}

function readWireHeader(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    memberCount: view.getUint16(0, true),
    cmd: view.getUint32(2, true),
  };
}

function encodeInt64LE(idStr) {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setBigInt64(0, BigInt(idStr), true);
  return out;
}

export function createWaypointsPathingRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxWaypoints = clampInt(
    options.maxWaypoints,
    WAYPOINTS_PATHING_LIMITS.defaultMaxWaypoints,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedWaypoints,
  );
  const maxClientPaths = clampInt(
    options.maxClientPaths,
    WAYPOINTS_PATHING_LIMITS.defaultMaxClientPaths,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedClientPaths,
  );
  const maxPathPoints = clampInt(
    options.maxPathPoints,
    WAYPOINTS_PATHING_LIMITS.defaultMaxPathPoints,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedPathPoints,
  );
  const maxAiNodes = clampInt(
    options.maxAiNodes,
    WAYPOINTS_PATHING_LIMITS.defaultMaxAiNodes,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedAiNodes,
  );
  const maxAiPaths = clampInt(
    options.maxAiPaths,
    WAYPOINTS_PATHING_LIMITS.defaultMaxAiPaths,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedAiPaths,
  );
  const maxAiPathNodes = clampInt(
    options.maxAiPathNodes,
    WAYPOINTS_PATHING_LIMITS.defaultMaxAiPathNodes,
    1,
    WAYPOINTS_PATHING_LIMITS.maxAllowedAiPathNodes,
  );
  const maxSubscribers = clampInt(options.maxSubscribers, 64, 1, 256);
  const singleActiveMode = Boolean(options.singleActiveMode);
  const defaultPlanet = normalizePlanet(options.defaultPlanet) ?? 'tatooine';

  const limits = Object.freeze({
    maxWaypoints,
    maxClientPaths,
    maxPathPoints,
    maxAiNodes,
    maxAiPaths,
    maxAiPathNodes,
    singleActiveMode,
  });

  let model = new WaypointManagerModel({ maxWaypoints, singleActiveMode });
  const waypointMeta = new Map();
  const clientPaths = [];
  let activeClientPath = null;
  let nextPathSeq = 1;
  let nextWaypointSeq = 1;
  const aiNodes = new Map();
  const aiPaths = new Map();
  let selectedWaypointId = null;
  let planetFilter = normalizePlanet(options.planetFilter) ?? null;
  const listeners = new Set();

  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    ignoredPackets: 0,
    waypointsApplied: 0,
    clientPathsCreated: 0,
    clientPathsDestroyed: 0,
    aiNodesApplied: 0,
    aiPathsApplied: 0,
    lastError: null,
  };

  function getModelWaypoint(wpId) {
    const all = model.list();
    for (let i = 0; i < all.length; i += 1) {
      if (all[i].id === wpId) return all[i];
    }
    return null;
  }

  function hydrateWaypoint(base) {
    const meta = waypointMeta.get(base.id);
    return {
      id: base.id,
      name: base.name,
      planet: base.planet,
      x: normalizeZero(base.x),
      y: normalizeZero(base.y),
      z: normalizeZero(base.z),
      color: base.color,
      active: Boolean(base.active),
      cell: meta?.cell ?? '0',
      regionName: meta?.regionName ?? '',
      visible: meta ? Boolean(meta.visible) : true,
      source: meta?.source ?? 'local',
      nameStringId: meta?.nameStringId ? { ...meta.nameStringId } : null,
      descriptionStringId: meta?.descriptionStringId ? { ...meta.descriptionStringId } : null,
      updatedSeq: meta?.updatedSeq ?? 0,
    };
  }

  function cloneClientPath(entry) {
    if (!entry) return null;
    return {
      id: entry.id,
      active: Boolean(entry.active),
      pointCount: entry.points.length,
      totalLength: entry.totalLength,
      points: entry.points.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      segments: entry.segments.slice(),
    };
  }

  function buildSnapshot() {
    const allBase = model.list();
    const waypoints = allBase.map(hydrateWaypoint).sort(compareWaypoints);
    const planetSet = new Set();
    const activeWaypoints = [];
    const filteredWaypoints = [];
    let selectedWaypoint = null;

    for (let i = 0; i < waypoints.length; i += 1) {
      const wp = waypoints[i];
      planetSet.add(wp.planet);
      if (wp.active) activeWaypoints.push(hydrateWaypoint(wp));
      if (!planetFilter || wp.planet === planetFilter) {
        filteredWaypoints.push(hydrateWaypoint(wp));
      }
      if (selectedWaypointId && wp.id === selectedWaypointId) {
        selectedWaypoint = hydrateWaypoint(wp);
      }
    }

    const planets = [...planetSet].sort();

    const aiNodeList = [...aiNodes.values()]
      .map((n) => ({
        nodeId: n.nodeId,
        location: { x: n.location.x, y: n.location.y, z: n.location.z },
        parent: n.parent,
        children: n.children.slice(),
        siblings: n.siblings.slice(),
        nodeType: n.nodeType,
        level: n.level,
      }))
      .sort((a, b) => a.nodeId - b.nodeId);

    const aiPathList = [...aiPaths.values()]
      .map((p) => ({
        objectId: p.objectId,
        nodeCount: p.nodes.length,
        nodes: p.nodes.map((entry) => {
          const nodeInfo = aiNodes.get(entry.node);
          return {
            node: entry.node,
            state: entry.state,
            flags: decodeAiNodeStateFlags(entry.state).slice(),
            location: nodeInfo
              ? { x: nodeInfo.location.x, y: nodeInfo.location.y, z: nodeInfo.location.z }
              : null,
          };
        }),
      }))
      .sort((a, b) => compareIds(a.objectId, b.objectId));

    return deepFreeze({
      waypoints,
      filteredWaypoints,
      activeWaypoints,
      selectedWaypointId: selectedWaypoint ? selectedWaypoint.id : null,
      selectedWaypoint,
      planetFilter,
      planets,
      activeClientPath: cloneClientPath(activeClientPath),
      clientPaths: clientPaths.map(cloneClientPath),
      aiNodes: aiNodeList,
      aiPaths: aiPathList,
      stats: { ...stats },
      limits: { ...limits },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime updates continue.
      }
    }
  }

  function commitWaypoint(candidate, metaPatch, source) {
    const existing = getModelWaypoint(candidate.id);
    if (existing) {
      // Atomic update: validate merged candidate before mutating model.
      const prevMeta = waypointMeta.get(candidate.id);
      model.remove(candidate.id);
      const res = model.add(candidate);
      if (!res.ok) {
        model.add(existing);
        return { ok: false, reason: res.reason };
      }
      waypointMeta.set(candidate.id, {
        cell: metaPatch.cell !== undefined ? metaPatch.cell : (prevMeta?.cell ?? '0'),
        regionName: metaPatch.regionName !== undefined ? metaPatch.regionName : (prevMeta?.regionName ?? ''),
        visible: metaPatch.visible !== undefined ? metaPatch.visible : (prevMeta?.visible ?? true),
        source: source ?? prevMeta?.source ?? 'local',
        nameStringId: metaPatch.nameStringId !== undefined ? metaPatch.nameStringId : (prevMeta?.nameStringId ?? null),
        descriptionStringId: metaPatch.descriptionStringId !== undefined
          ? metaPatch.descriptionStringId
          : (prevMeta?.descriptionStringId ?? null),
        updatedSeq: nextWaypointSeq++,
      });
      return { ok: true, waypoint: deepFreeze(hydrateWaypoint(res.waypoint)) };
    }

    const res = model.add(candidate);
    if (!res.ok) return { ok: false, reason: res.reason };
    waypointMeta.set(candidate.id, {
      cell: metaPatch.cell ?? '0',
      regionName: metaPatch.regionName ?? '',
      visible: metaPatch.visible ?? true,
      source: source ?? 'local',
      nameStringId: metaPatch.nameStringId ?? null,
      descriptionStringId: metaPatch.descriptionStringId ?? null,
      updatedSeq: nextWaypointSeq++,
    });
    return { ok: true, waypoint: deepFreeze(hydrateWaypoint(res.waypoint)) };
  }

  function upsertWaypoint(wp) {
    if (!isPlainObject(wp)) {
      return Object.freeze({ ok: false, reason: 'invalidWaypoint' });
    }
    const id = normalizeNetworkId(wp.id);
    if (!id) {
      return Object.freeze({ ok: false, reason: 'invalidId' });
    }
    const existing = getModelWaypoint(id);

    const rawPlanet = wp.planet !== undefined ? wp.planet : existing?.planet;
    const planet = normalizePlanet(rawPlanet);
    if (!planet) {
      return Object.freeze({ ok: false, reason: 'invalidPlanet' });
    }

    const x = wp.x !== undefined ? wp.x : existing?.x;
    const y = wp.y !== undefined ? wp.y : (existing?.y ?? 0);
    const z = wp.z !== undefined ? wp.z : existing?.z;
    if (![x, y, z].every(isFiniteNumber)) {
      return Object.freeze({ ok: false, reason: 'invalidCoordinates' });
    }

    const rawColor = wp.color !== undefined ? wp.color : (existing?.color ?? 'blue');
    const color = normalizeColor(rawColor);
    if (!color) {
      return Object.freeze({ ok: false, reason: 'invalidColor' });
    }

    const rawName = wp.name !== undefined ? wp.name : (existing?.name ?? 'Waypoint');
    const name = sanitizeText(String(rawName ?? ''), WAYPOINTS_PATHING_LIMITS.maxNameLength).trim() || 'Waypoint';
    const active = wp.active !== undefined ? Boolean(wp.active) : Boolean(existing?.active);

    const metaPatch = {};
    if (Object.hasOwn(wp, 'cell')) {
      metaPatch.cell = normalizeCellId(wp.cell);
    }
    if (Object.hasOwn(wp, 'regionName')) {
      metaPatch.regionName = sanitizeText(String(wp.regionName ?? ''), WAYPOINTS_PATHING_LIMITS.maxRegionLength).trim();
    }
    if (Object.hasOwn(wp, 'visible')) {
      metaPatch.visible = Boolean(wp.visible);
    }
    if (Object.hasOwn(wp, 'nameStringId')) {
      metaPatch.nameStringId = wp.nameStringId ? cloneStringId(wp.nameStringId) : null;
    }
    if (Object.hasOwn(wp, 'descriptionStringId')) {
      metaPatch.descriptionStringId = wp.descriptionStringId ? cloneStringId(wp.descriptionStringId) : null;
    }

    const source = typeof wp.source === 'string' && !isForbiddenKey(wp.source)
      ? sanitizeText(wp.source, 32)
      : undefined;

    const result = commitWaypoint(
      {
        id,
        name,
        planet,
        x: normalizeZero(x),
        y: normalizeZero(y),
        z: normalizeZero(z),
        color,
        active,
      },
      metaPatch,
      source,
    );
    if (!result.ok) {
      return Object.freeze({ ok: false, reason: result.reason });
    }
    emit();
    return Object.freeze({ ok: true, waypoint: result.waypoint });
  }

  function applyWaypObjectMessage(msg) {
    const id = normalizeNetworkId(msg.target);
    if (!id) return { applied: false, reason: 'invalidId' };
    const fields = msg.fields;
    if (!isPlainObject(fields)) return { applied: false, reason: 'invalidFields' };

    const isDelta = msg.type === 'DeltasMessage';
    const existing = getModelWaypoint(id);
    const prevMeta = waypointMeta.get(id);

    if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (!existing) return { applied: false, reason: 'missingBaseline' };
      const descSid = Object.hasOwn(fields, 'descriptionStringId')
        ? cloneStringId(fields.descriptionStringId)
        : (prevMeta?.descriptionStringId ?? null);
      waypointMeta.set(id, {
        cell: prevMeta?.cell ?? '0',
        regionName: prevMeta?.regionName ?? '',
        visible: prevMeta ? prevMeta.visible : true,
        source: prevMeta?.source ?? 'wire',
        nameStringId: prevMeta?.nameStringId ?? null,
        descriptionStringId: descSid,
        updatedSeq: nextWaypointSeq++,
      });
      stats.waypointsApplied += 1;
      return { applied: true, type: msg.type, wireTag: WAYP_TAG, waypointId: id };
    }

    if (msg.packageId !== BASELINE_PACKAGE_IDS.SHARED) {
      return { applied: false, reason: 'unsupportedPackage' };
    }

    let planet = existing?.planet ?? defaultPlanet;
    if (Object.hasOwn(fields, 'planetName')) {
      const parsedPlanet = normalizePlanet(fields.planetName);
      if (parsedPlanet) planet = parsedPlanet;
      else if (fields.planetName !== '') return { applied: false, reason: 'invalidPlanet' };
    }

    let x = existing?.x ?? 0;
    let y = existing?.y ?? 0;
    let z = existing?.z ?? 0;
    if (Object.hasOwn(fields, 'location')) {
      const loc = normalizeVec3(fields.location);
      if (!loc) return { applied: false, reason: 'invalidCoordinates' };
      x = loc.x;
      y = loc.y;
      z = loc.z;
    }

    let color = existing?.color ?? 'blue';
    if (Object.hasOwn(fields, 'waypointColor')) {
      const parsedColor = normalizeColor(fields.waypointColor);
      if (!parsedColor) return { applied: false, reason: 'invalidColor' };
      color = parsedColor;
    }

    const active = Object.hasOwn(fields, 'waypointActive')
      ? Boolean(fields.waypointActive)
      : Boolean(existing?.active);

    let name = existing?.name ?? 'Waypoint';
    if (Object.hasOwn(fields, 'objectName')) {
      const cleaned = sanitizeText(String(fields.objectName ?? ''), WAYPOINTS_PATHING_LIMITS.maxNameLength).trim();
      if (cleaned) name = cleaned;
      else if (!isDelta) name = 'Waypoint';
    } else if (!existing && Object.hasOwn(fields, 'nameStringId') && isPlainObject(fields.nameStringId)) {
      const key = sanitizeText(fields.nameStringId.key ?? '', WAYPOINTS_PATHING_LIMITS.maxNameLength).trim();
      if (key) name = key;
    }

    const metaPatch = {};
    if (Object.hasOwn(fields, 'cell')) {
      metaPatch.cell = normalizeCellId(fields.cell);
    }
    if (Object.hasOwn(fields, 'regionName')) {
      metaPatch.regionName = sanitizeText(String(fields.regionName ?? ''), WAYPOINTS_PATHING_LIMITS.maxRegionLength).trim();
    }
    if (Object.hasOwn(fields, 'waypointVisible')) {
      metaPatch.visible = Boolean(fields.waypointVisible);
    }
    if (Object.hasOwn(fields, 'nameStringId')) {
      metaPatch.nameStringId = cloneStringId(fields.nameStringId);
    }

    const committed = commitWaypoint(
      { id, name, planet, x, y, z, color, active },
      metaPatch,
      'wire',
    );
    if (!committed.ok) return { applied: false, reason: committed.reason };
    stats.waypointsApplied += 1;
    return { applied: true, type: msg.type, wireTag: WAYP_TAG, waypointId: id };
  }

  function applyCreateClientPath(msg) {
    const rawPoints = msg.pointList;
    if (!Array.isArray(rawPoints)) return { applied: false, reason: 'invalidPointList' };
    if (rawPoints.length > maxPathPoints) return { applied: false, reason: 'maxPathPointsExceeded' };

    const points = [];
    for (let i = 0; i < rawPoints.length; i += 1) {
      const pt = normalizeVec3(rawPoints[i]);
      if (!pt) return { applied: false, reason: 'invalidCoordinates' };
      points.push(pt);
    }

    const segments = [];
    let totalLength = 0;
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const cur = points[i];
      const seg = Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
      if (!isFiniteNumber(seg)) return { applied: false, reason: 'invalidCoordinates' };
      segments.push(normalizeZero(seg));
      totalLength += seg;
      if (!isFiniteNumber(totalLength)) return { applied: false, reason: 'invalidCoordinates' };
    }

    // Mark previous active path inactive before recording new active path.
    if (activeClientPath) {
      activeClientPath.active = false;
    }

    const entry = {
      id: nextPathSeq++,
      active: true,
      points,
      segments,
      totalLength: normalizeZero(totalLength),
    };
    activeClientPath = entry;
    clientPaths.push(entry);
    while (clientPaths.length > maxClientPaths) {
      clientPaths.shift();
    }
    stats.clientPathsCreated += 1;
    return { applied: true, type: 'CreateClientPathMessage', pathId: entry.id, pointCount: points.length };
  }

  function applyDestroyClientPath() {
    if (activeClientPath) {
      const activeId = activeClientPath.id;
      const idx = clientPaths.findIndex((p) => p.id === activeId);
      if (idx >= 0) clientPaths.splice(idx, 1);
      activeClientPath = null;
    }
    stats.clientPathsDestroyed += 1;
    return { applied: true, type: 'DestroyClientPathMessage' };
  }

  function applyAiNodeInfo(msg) {
    const nodeId = normalizeInt32(msg.nodeId);
    if (nodeId === null) return { applied: false, reason: 'invalidNodeId' };
    const location = normalizeVec3(msg.location);
    if (!location) return { applied: false, reason: 'invalidCoordinates' };
    const parent = normalizeInt32(msg.parent ?? -1);
    const nodeType = normalizeInt32(msg.nodeType ?? 0);
    const level = normalizeInt32(msg.level ?? 0);
    if (parent === null || nodeType === null || level === null) {
      return { applied: false, reason: 'invalidNodeFields' };
    }
    const children = normalizeInt32List(msg.children ?? [], WAYPOINTS_PATHING_LIMITS.maxNeighborIds);
    const siblings = normalizeInt32List(msg.siblings ?? [], WAYPOINTS_PATHING_LIMITS.maxNeighborIds);
    if (!children || !siblings) {
      return { applied: false, reason: 'invalidNodeNeighbors' };
    }

    setBoundedMapEntry(
      aiNodes,
      nodeId,
      { nodeId, location, parent, children, siblings, nodeType, level },
      maxAiNodes,
    );
    stats.aiNodesApplied += 1;
    return { applied: true, type: 'AINodeInfo::MESSAGE_TYPE', nodeId };
  }

  function applyAiPathInfo(msg) {
    const objectId = normalizeNetworkId(msg.objectId);
    if (!objectId) return { applied: false, reason: 'invalidObjectId' };
    if (!Array.isArray(msg.nodes)) return { applied: false, reason: 'invalidNodes' };
    if (msg.nodes.length > maxAiPathNodes) return { applied: false, reason: 'maxAiPathNodesExceeded' };

    const nodes = [];
    for (let i = 0; i < msg.nodes.length; i += 1) {
      const entry = msg.nodes[i];
      if (!isPlainObject(entry)) return { applied: false, reason: 'invalidNodeEntry' };
      const node = normalizeInt32(entry.node);
      if (node === null) return { applied: false, reason: 'invalidNodeId' };
      const state = typeof entry.state === 'number' && Number.isInteger(entry.state) && entry.state >= 0 && entry.state <= 255
        ? entry.state
        : null;
      if (state === null) return { applied: false, reason: 'invalidNodeState' };
      nodes.push({ node, state });
    }

    setBoundedMapEntry(aiPaths, objectId, { objectId, nodes }, maxAiPaths);
    stats.aiPathsApplied += 1;
    return { applied: true, type: 'AIPathInfo::MESSAGE_TYPE', objectId, nodeCount: nodes.length };
  }

  function applySceneDestroyObject(msg) {
    const id = normalizeNetworkId(msg.networkId);
    if (!id) return { applied: false, reason: 'invalidId' };
    let removed = false;
    if (model.remove(id)) {
      waypointMeta.delete(id);
      if (selectedWaypointId === id) selectedWaypointId = null;
      removed = true;
    }
    if (aiPaths.delete(id)) {
      removed = true;
    }
    return removed
      ? { applied: true, type: 'SceneDestroyObject', networkId: id }
      : { applied: false, reason: 'notTracked', type: 'SceneDestroyObject' };
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return Object.freeze({ applied: false, reason: 'invalidMessage' });
    }

    let result;
    if (
      (msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') &&
      (msg.wireTag === WAYP_TAG || msg.tagName === 'WAYP')
    ) {
      result = applyWaypObjectMessage(msg);
    } else if (msg.type === 'CreateClientPathMessage') {
      result = applyCreateClientPath(msg);
    } else if (msg.type === 'DestroyClientPathMessage') {
      result = applyDestroyClientPath();
    } else if (msg.type === 'AINodeInfo::MESSAGE_TYPE') {
      result = applyAiNodeInfo(msg);
    } else if (msg.type === 'AIPathInfo::MESSAGE_TYPE') {
      result = applyAiPathInfo(msg);
    } else if (msg.type === 'SceneDestroyObject') {
      result = applySceneDestroyObject(msg);
    } else if (msg.type === 'CM_getWaypointForObject' || msg.code === CM_GET_WAYPOINT_FOR_OBJECT) {
      const id = normalizeNetworkId(msg.id);
      if (!id) {
        result = { applied: false, reason: 'invalidId' };
      } else {
        result = {
          applied: true,
          type: 'CM_getWaypointForObject',
          code: CM_GET_WAYPOINT_FOR_OBJECT,
          id,
          found: getModelWaypoint(id) !== null,
        };
      }
    } else {
      return Object.freeze({ applied: false, reason: 'unhandled', type: typeof msg.type === 'string' ? msg.type : null });
    }

    if (result.applied) {
      stats.messagesApplied += 1;
      emit();
    }
    return Object.freeze(result);
  }

  function applyPacket(bytes) {
    if (!isUsableUint8Array(bytes)) {
      stats.ignoredPackets += 1;
      stats.lastError = 'invalidPacket';
      return Object.freeze({ applied: false, reason: 'invalidPacket' });
    }

    const header = readWireHeader(bytes);
    if (!header) {
      stats.ignoredPackets += 1;
      stats.lastError = 'protocol';
      return Object.freeze({ applied: false, reason: 'protocolError' });
    }

    let parsed;
    try {
      if (header.cmd === OPCODE_BASELINES || header.cmd === OPCODE_DELTAS) {
        parsed = parseParityObjectMessage(bytes);
      } else {
        parsed = parseParityMessage(bytes);
      }
    } catch (err) {
      stats.ignoredPackets += 1;
      stats.lastError = err?.message ?? 'protocol';
      return Object.freeze({ applied: false, reason: 'protocolError' });
    }

    if (!parsed) {
      stats.ignoredPackets += 1;
      return Object.freeze({ applied: false, reason: 'unknownOpcode' });
    }

    const res = applyMessage(parsed);
    if (res.applied) {
      stats.packetsApplied += 1;
      stats.lastError = null;
      return res;
    }
    stats.ignoredPackets += 1;
    return res;
  }

  function removeWaypoint(id) {
    const wpId = normalizeNetworkId(id);
    if (!wpId) return false;
    const removed = model.remove(wpId);
    if (!removed) return false;
    waypointMeta.delete(wpId);
    if (selectedWaypointId === wpId) selectedWaypointId = null;
    emit();
    return true;
  }

  function setWaypointActive(id, active = true) {
    const wpId = normalizeNetworkId(id);
    if (!wpId) return Object.freeze({ ok: false, reason: 'invalidId' });
    const res = model.setActive(wpId, Boolean(active));
    if (!res.ok) return Object.freeze({ ok: false, reason: res.reason });
    const meta = waypointMeta.get(wpId);
    if (meta) meta.updatedSeq = nextWaypointSeq++;
    emit();
    return Object.freeze({ ok: true, waypoint: deepFreeze(hydrateWaypoint(res.waypoint)) });
  }

  function selectWaypoint(id) {
    if (id === null || id === undefined || id === '') {
      if (selectedWaypointId !== null) {
        selectedWaypointId = null;
        emit();
      }
      return Object.freeze({ ok: true, selectedWaypointId: null });
    }
    const wpId = normalizeNetworkId(id);
    if (!wpId) return Object.freeze({ ok: false, reason: 'invalidId' });
    if (!getModelWaypoint(wpId)) return Object.freeze({ ok: false, reason: 'notFound' });
    if (selectedWaypointId !== wpId) {
      selectedWaypointId = wpId;
      emit();
    }
    return Object.freeze({ ok: true, selectedWaypointId });
  }

  function setPlanetFilter(planet) {
    if (planet === null || planet === undefined || planet === '' || planet === 'all') {
      if (planetFilter !== null) {
        planetFilter = null;
        emit();
      }
      return Object.freeze({ ok: true, planetFilter: null });
    }
    const normalized = normalizePlanet(planet);
    if (!normalized) {
      return Object.freeze({ ok: false, reason: 'invalidPlanet' });
    }
    if (planetFilter !== normalized) {
      planetFilter = normalized;
      emit();
    }
    return Object.freeze({ ok: true, planetFilter });
  }

  function buildRequestWaypoint(objectId) {
    const id = normalizeNetworkId(objectId);
    if (!id) {
      throw new TypeError('buildRequestWaypoint requires a valid non-zero signed int64 NetworkId');
    }
    return Object.freeze({
      code: CM_GET_WAYPOINT_FOR_OBJECT,
      type: 'CM_getWaypointForObject',
      id,
      payload: encodeInt64LE(id),
    });
  }

  function clearPaths() {
    const hadAny = activeClientPath !== null || clientPaths.length > 0 || aiNodes.size > 0 || aiPaths.size > 0;
    activeClientPath = null;
    clientPaths.length = 0;
    aiNodes.clear();
    aiPaths.clear();
    if (hadAny) emit();
    return buildSnapshot();
  }

  function getDistanceBearing(from, waypointId) {
    if (!isPlainObject(from)) return null;
    const wpId = normalizeNetworkId(waypointId);
    if (!wpId) return null;
    const wp = getModelWaypoint(wpId);
    if (!wp) return null;
    const db = computeDistanceBearing(from, wp);
    if (!db) return null;
    return Object.freeze({
      waypointId: wpId,
      samePlanet: db.samePlanet,
      distance2d: db.distance2d,
      distance3d: db.distance3d,
      bearingRad: db.bearingRad,
      bearingDeg: db.bearingDeg,
      cardinal: db.cardinal,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      return () => {};
    }
    listeners.add(fn);
    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      listeners.delete(fn);
    };
  }

  function reset() {
    model = new WaypointManagerModel({ maxWaypoints, singleActiveMode });
    waypointMeta.clear();
    clientPaths.length = 0;
    activeClientPath = null;
    nextPathSeq = 1;
    nextWaypointSeq = 1;
    aiNodes.clear();
    aiPaths.clear();
    selectedWaypointId = null;
    planetFilter = null;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      ignoredPackets: 0,
      waypointsApplied: 0,
      clientPathsCreated: 0,
      clientPathsDestroyed: 0,
      aiNodesApplied: 0,
      aiPathsApplied: 0,
      lastError: null,
    };
    emit();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    upsertWaypoint,
    removeWaypoint,
    setWaypointActive,
    selectWaypoint,
    setPlanetFilter,
    buildRequestWaypoint,
    clearPaths,
    getDistanceBearing,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

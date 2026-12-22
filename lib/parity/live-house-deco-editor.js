// Live Architect Furniture Placement, Yaw/Pitch/Roll & House Deco Editor runtime.
// Models SWG house decorator commands (/move, /rotate, /pickup), cell-bounds
// clamping, room item caps, undo/redo history stacks, strict schema-validated
// layout import/export, and deep-frozen immutable snapshots.
//
// Reuses existing SWG parity modules from lib/parity/:
//   - ground-kinematics.js (wrapAngle, CELL_POSITION_LIMIT, CELL_POSITION_SCALE,
//       YAW_QUANT_SCALE, quantizeUpdateTransform, dequantizeUpdateTransform)
//   - object-baselines.js (OBJECT_TAGS.BUIO)
//   - object-baselines-ext.js (EXT_OBJECT_SCHEMAS, parseExtObjectMessage)
//   - ui-mediators.js (SAFE_KEY_RE)
//   - index.js (PARITY_OBJECT_TAGS, parseParityObjectMessage)
//
// Zero-dependency browser/Node-safe ESM (no node:* imports, no Buffer, no DOM).

import {
  CELL_POSITION_LIMIT,
  CELL_POSITION_SCALE,
  YAW_QUANT_SCALE,
  dequantizeUpdateTransform,
  quantizeUpdateTransform,
  wrapAngle,
} from './ground-kinematics.js';
import { OBJECT_TAGS } from './object-baselines.js';
import {
  EXT_OBJECT_SCHEMAS,
  parseExtObjectMessage,
} from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  PARITY_OBJECT_TAGS,
  parseParityObjectMessage,
} from './index.js';

export const HOUSE_DECO_BUILDING_TAG = OBJECT_TAGS.BUIO;
export const HOUSE_DECO_SCHEMA_VERSION = 1;

export const HOUSE_DECO_DEFAULT_BOUNDS = Object.freeze({
  minX: -12,
  maxX: 12,
  minY: 0,
  maxY: 6,
  minZ: -12,
  maxZ: 12,
});

export const HOUSE_DECO_DEFAULTS = Object.freeze({
  roomId: 'room_1',
  maxItems: 100,
  maxAllowedItems: 1000,
  maxHistory: 64,
  maxCommandLog: 32,
  maxRooms: 32,
  maxSubscribers: 64,
  maxNameLength: 96,
  maxTemplateLength: 160,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_ROOT_KEYS = new Set([
  'version',
  'buildingTag',
  'roomId',
  'maxItems',
  'bounds',
  'items',
  'selectedId',
]);
const ALLOWED_BOUNDS_KEYS = new Set(['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ']);
const ALLOWED_ITEM_KEYS = new Set([
  'id',
  'name',
  'template',
  'x',
  'y',
  'z',
  'yaw',
  'pitch',
  'roll',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const RAD_TO_DEG = 180 / Math.PI;
const EPS = 1e-9;

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenKeyDeep(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  const keys = Object.getOwnPropertyNames(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) return true;
    const nested = value[key];
    if (nested && typeof nested === 'object' && hasForbiddenKeyDeep(nested, seen)) {
      return true;
    }
  }
  return false;
}

function validateSafeKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed.toLowerCase())) return null;
  if (!SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  return wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, maxLen);
}

function clamp(min, value, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function roundTo(value, decimals = 4) {
  const factor = 10 ** decimals;
  return normalizeZero(Math.round(value * factor) / factor);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return value;
  if (Object.isFrozen(value) || seen.has(value)) return value;
  seen.add(value);
  const keys = Object.getOwnPropertyNames(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function normalizeBounds(raw, fallback = HOUSE_DECO_DEFAULT_BOUNDS) {
  if (raw === undefined || raw === null) {
    return { ok: true, bounds: { ...fallback } };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'invalid_bounds' };
  }
  const keys = Object.getOwnPropertyNames(raw);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
      return { ok: false, reason: 'prototype_key' };
    }
    if (!ALLOWED_BOUNDS_KEYS.has(key)) {
      return { ok: false, reason: 'unknown_key' };
    }
  }
  const out = {};
  for (const key of ALLOWED_BOUNDS_KEYS) {
    const val = Object.hasOwn(raw, key) ? raw[key] : fallback[key];
    if (!isFiniteNumber(val)) {
      return { ok: false, reason: 'invalid_number' };
    }
    out[key] = normalizeZero(clamp(-CELL_POSITION_LIMIT, val, CELL_POSITION_LIMIT));
  }
  if (out.minX > out.maxX || out.minY > out.maxY || out.minZ > out.maxZ) {
    return { ok: false, reason: 'invalid_bounds' };
  }
  return { ok: true, bounds: out };
}

function clampPositionToBounds(x, y, z, bounds) {
  const cx = normalizeZero(clamp(bounds.minX, x, bounds.maxX));
  const cy = normalizeZero(clamp(bounds.minY, y, bounds.maxY));
  const cz = normalizeZero(clamp(bounds.minZ, z, bounds.maxZ));
  const clamped = Math.abs(cx - x) > EPS || Math.abs(cy - y) > EPS || Math.abs(cz - z) > EPS;
  return { x: cx, y: cy, z: cz, clamped };
}

function normalizeOptionalNumber(obj, key, fallback = 0) {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined) {
    return { ok: true, value: fallback };
  }
  if (!isFiniteNumber(obj[key])) {
    return { ok: false, reason: 'invalid_number' };
  }
  return { ok: true, value: normalizeZero(obj[key]) };
}

function normalizeDelta(raw) {
  if (raw === undefined) return { ok: true, value: 0 };
  if (!isFiniteNumber(raw)) return { ok: false, reason: 'invalid_number' };
  return { ok: true, value: normalizeZero(raw) };
}

function quantizeItemTransform(item, roomId) {
  const packed = quantizeUpdateTransform({
    position: { x: item.x, y: item.y, z: item.z },
    yaw: item.yaw,
    lookAtYaw: 0,
    useLookAtYaw: false,
    speed: 0,
    sequence: 0,
    parentId: roomId,
    local: true,
  });
  if (!packed) {
    return {
      qx: 0,
      qy: 0,
      qz: 0,
      qYaw: 0,
      parentId: roomId,
      local: true,
      cellScale: CELL_POSITION_SCALE,
      yawScale: YAW_QUANT_SCALE,
    };
  }
  const unpacked = dequantizeUpdateTransform(packed);
  return {
    qx: packed.qx,
    qy: packed.qy,
    qz: packed.qz,
    qYaw: packed.qYaw,
    parentId: packed.parentId,
    local: packed.local,
    cellScale: CELL_POSITION_SCALE,
    yawScale: YAW_QUANT_SCALE,
    dequantizedYaw: unpacked ? unpacked.yaw : 0,
  };
}

export function formatMoveCommands(dx, dy, dz) {
  const commands = [];
  if (isFiniteNumber(dz) && Math.abs(dz) > EPS) {
    const cm = Math.max(1, Math.round(Math.abs(dz) * 100));
    commands.push(dz > 0 ? `/move forward ${cm}` : `/move back ${cm}`);
  }
  if (isFiniteNumber(dx) && Math.abs(dx) > EPS) {
    const cm = Math.max(1, Math.round(Math.abs(dx) * 100));
    commands.push(dx > 0 ? `/move right ${cm}` : `/move left ${cm}`);
  }
  if (isFiniteNumber(dy) && Math.abs(dy) > EPS) {
    const cm = Math.max(1, Math.round(Math.abs(dy) * 100));
    commands.push(dy > 0 ? `/move up ${cm}` : `/move down ${cm}`);
  }
  return Object.freeze(commands);
}

export function formatRotateCommands(dYaw, dPitch, dRoll) {
  const commands = [];
  if (isFiniteNumber(dYaw) && Math.abs(dYaw) > EPS) {
    const deg = roundTo(dYaw * RAD_TO_DEG, 1);
    commands.push(`/rotate yaw ${deg}`);
  }
  if (isFiniteNumber(dPitch) && Math.abs(dPitch) > EPS) {
    const deg = roundTo(dPitch * RAD_TO_DEG, 1);
    commands.push(`/rotate pitch ${deg}`);
  }
  if (isFiniteNumber(dRoll) && Math.abs(dRoll) > EPS) {
    const deg = roundTo(dRoll * RAD_TO_DEG, 1);
    commands.push(`/rotate roll ${deg}`);
  }
  return Object.freeze(commands);
}

export function inspectBuildingPacket(packet) {
  if (!(packet instanceof Uint8Array)) return null;
  const parsed = parseParityObjectMessage(packet) ?? parseExtObjectMessage(packet);
  if (!parsed || parsed.wireTag !== HOUSE_DECO_BUILDING_TAG) return null;
  return deepFreeze({
    type: parsed.type,
    target: String(parsed.target),
    wireTag: parsed.wireTag,
    tagName: parsed.tagName ?? 'BUIO',
    packageId: parsed.packageId,
    supported: Boolean(parsed.supported),
    fields: parsed.fields ? { ...parsed.fields } : null,
  });
}

function cloneItem(item) {
  return {
    id: item.id,
    name: item.name,
    template: item.template,
    x: item.x,
    y: item.y,
    z: item.z,
    yaw: item.yaw,
    pitch: item.pitch,
    roll: item.roll,
  };
}

function buildItemSnapshot(item, roomId) {
  return {
    ...cloneItem(item),
    quantized: quantizeItemTransform(item, roomId),
  };
}

function cloneRoomState(room) {
  const items = new Map();
  for (const [id, item] of room.items) {
    items.set(id, cloneItem(item));
  }
  return {
    roomId: room.roomId,
    maxItems: room.maxItems,
    bounds: { ...room.bounds },
    items,
    selectedId: room.selectedId,
  };
}

function validateAndNormalizeItem(raw, bounds, { strictKeys = false } = {}) {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'invalid_item' };
  }
  const keys = Object.getOwnPropertyNames(raw);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
      return { ok: false, reason: 'prototype_key' };
    }
    if (strictKeys && !ALLOWED_ITEM_KEYS.has(key)) {
      return { ok: false, reason: 'unknown_key' };
    }
  }

  const id = validateSafeKey(raw.id);
  if (!id) return { ok: false, reason: 'invalid_id' };

  const rx = normalizeOptionalNumber(raw, 'x', 0);
  const ry = normalizeOptionalNumber(raw, 'y', 0);
  const rz = normalizeOptionalNumber(raw, 'z', 0);
  const rYaw = normalizeOptionalNumber(raw, 'yaw', 0);
  const rPitch = normalizeOptionalNumber(raw, 'pitch', 0);
  const rRoll = normalizeOptionalNumber(raw, 'roll', 0);
  if (!rx.ok || !ry.ok || !rz.ok || !rYaw.ok || !rPitch.ok || !rRoll.ok) {
    return { ok: false, reason: 'invalid_number' };
  }

  const clampedPos = clampPositionToBounds(rx.value, ry.value, rz.value, bounds);
  const nameRaw = raw.name === undefined ? id : raw.name;
  const templateRaw = raw.template === undefined ? '' : raw.template;
  if (typeof nameRaw !== 'string' || typeof templateRaw !== 'string') {
    return { ok: false, reason: 'invalid_string' };
  }
  const name = sanitizeText(nameRaw, HOUSE_DECO_DEFAULTS.maxNameLength) || id;
  const template = sanitizeText(templateRaw, HOUSE_DECO_DEFAULTS.maxTemplateLength);

  return {
    ok: true,
    clamped: clampedPos.clamped,
    item: {
      id,
      name,
      template,
      x: clampedPos.x,
      y: clampedPos.y,
      z: clampedPos.z,
      yaw: wrapAngle(rYaw.value),
      pitch: wrapAngle(rPitch.value),
      roll: wrapAngle(rRoll.value),
    },
  };
}

export function createHouseDecoEditorRuntime(opts = {}) {
  const initialRoomId = validateSafeKey(opts.roomId) ?? HOUSE_DECO_DEFAULTS.roomId;
  const initialMaxItems =
    isFiniteNumber(opts.maxItems) && opts.maxItems >= 1
      ? Math.min(HOUSE_DECO_DEFAULTS.maxAllowedItems, Math.trunc(opts.maxItems))
      : HOUSE_DECO_DEFAULTS.maxItems;
  const maxHistory =
    isFiniteNumber(opts.maxHistory) && opts.maxHistory >= 1
      ? Math.min(500, Math.trunc(opts.maxHistory))
      : HOUSE_DECO_DEFAULTS.maxHistory;
  const maxCommandLog =
    isFiniteNumber(opts.maxCommandLog) && opts.maxCommandLog >= 1
      ? Math.min(200, Math.trunc(opts.maxCommandLog))
      : HOUSE_DECO_DEFAULTS.maxCommandLog;
  const maxRooms =
    isFiniteNumber(opts.maxRooms) && opts.maxRooms >= 1
      ? Math.min(256, Math.trunc(opts.maxRooms))
      : HOUSE_DECO_DEFAULTS.maxRooms;
  const maxSubscribers =
    isFiniteNumber(opts.maxSubscribers) && opts.maxSubscribers >= 1
      ? Math.min(256, Math.trunc(opts.maxSubscribers))
      : HOUSE_DECO_DEFAULTS.maxSubscribers;
  const initialBoundsCheck = normalizeBounds(opts.bounds, HOUSE_DECO_DEFAULT_BOUNDS);
  const initialBounds = initialBoundsCheck.ok ? initialBoundsCheck.bounds : { ...HOUSE_DECO_DEFAULT_BOUNDS };

  const buildingSupported = Boolean(
    EXT_OBJECT_SCHEMAS[HOUSE_DECO_BUILDING_TAG] &&
      PARITY_OBJECT_TAGS.includes(HOUSE_DECO_BUILDING_TAG),
  );

  let rooms = new Map();
  let activeRoomId = initialRoomId;
  let undoStack = [];
  let redoStack = [];
  let commandLog = [];
  let lastCommands = [];
  let version = 0;
  let commandSeq = 0;
  const subscribers = new Set();

  function createEmptyRoom(roomId, maxItems, bounds) {
    return {
      roomId,
      maxItems,
      bounds: { ...bounds },
      items: new Map(),
      selectedId: null,
    };
  }

  function ensureActiveRoom() {
    let room = rooms.get(activeRoomId);
    if (!room) {
      room = createEmptyRoom(activeRoomId, initialMaxItems, initialBounds);
      rooms.set(activeRoomId, room);
    }
    return room;
  }

  ensureActiveRoom();

  function pushUndoSnapshot(room) {
    undoStack.push(cloneRoomState(room));
    if (undoStack.length > maxHistory) {
      undoStack.splice(0, undoStack.length - maxHistory);
    }
    redoStack = [];
  }

  function recordCommands(commands, itemId, action) {
    lastCommands = Array.isArray(commands) ? [...commands] : [];
    for (let i = 0; i < lastCommands.length; i += 1) {
      commandSeq += 1;
      commandLog.push({
        seq: commandSeq,
        roomId: activeRoomId,
        itemId: itemId ?? null,
        action,
        command: lastCommands[i],
      });
    }
    if (commandLog.length > maxCommandLog) {
      commandLog.splice(0, commandLog.length - maxCommandLog);
    }
  }

  function buildSnapshot() {
    const room = ensureActiveRoom();
    const items = [];
    for (const item of room.items.values()) {
      items.push(buildItemSnapshot(item, room.roomId));
    }
    const selectedRaw = room.selectedId ? room.items.get(room.selectedId) : null;
    const selectedItem = selectedRaw ? buildItemSnapshot(selectedRaw, room.roomId) : null;
    const roomSummaries = [];
    for (const r of rooms.values()) {
      roomSummaries.push({
        roomId: r.roomId,
        itemCount: r.items.size,
        maxItems: r.maxItems,
      });
    }

    return deepFreeze({
      buildingTag: HOUSE_DECO_BUILDING_TAG,
      buildingSupported,
      roomId: room.roomId,
      maxItems: room.maxItems,
      itemCount: room.items.size,
      bounds: { ...room.bounds },
      selectedId: selectedItem ? selectedItem.id : null,
      selectedItem,
      items,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoDepth: undoStack.length,
      redoDepth: redoStack.length,
      lastCommands: [...lastCommands],
      commandLog: commandLog.map((entry) => ({ ...entry })),
      version,
      rooms: roomSummaries,
    });
  }

  function notify() {
    version += 1;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
    return snap;
  }

  function setRoom(roomId, maxItemsOrOpts) {
    const cleanId = validateSafeKey(roomId);
    if (!cleanId) return { ok: false, reason: 'invalid_room_id' };

    let nextMax = null;
    let nextBounds = null;
    if (maxItemsOrOpts !== undefined) {
      if (typeof maxItemsOrOpts === 'number') {
        if (
          !isFiniteNumber(maxItemsOrOpts) ||
          !Number.isInteger(maxItemsOrOpts) ||
          maxItemsOrOpts < 1 ||
          maxItemsOrOpts > HOUSE_DECO_DEFAULTS.maxAllowedItems
        ) {
          return { ok: false, reason: 'invalid_max_items' };
        }
        nextMax = maxItemsOrOpts;
      } else if (isPlainObject(maxItemsOrOpts)) {
        if (hasForbiddenKeyDeep(maxItemsOrOpts)) {
          return { ok: false, reason: 'prototype_key' };
        }
        if (Object.hasOwn(maxItemsOrOpts, 'maxItems') && maxItemsOrOpts.maxItems !== undefined) {
          const m = maxItemsOrOpts.maxItems;
          if (
            !isFiniteNumber(m) ||
            !Number.isInteger(m) ||
            m < 1 ||
            m > HOUSE_DECO_DEFAULTS.maxAllowedItems
          ) {
            return { ok: false, reason: 'invalid_max_items' };
          }
          nextMax = m;
        }
        if (Object.hasOwn(maxItemsOrOpts, 'bounds') && maxItemsOrOpts.bounds !== undefined) {
          const bRes = normalizeBounds(maxItemsOrOpts.bounds, initialBounds);
          if (!bRes.ok) return bRes;
          nextBounds = bRes.bounds;
        }
      } else {
        return { ok: false, reason: 'invalid_options' };
      }
    }

    let room = rooms.get(cleanId);
    if (!room) {
      if (rooms.size >= maxRooms) {
        return { ok: false, reason: 'room_limit' };
      }
      room = createEmptyRoom(cleanId, nextMax ?? initialMaxItems, nextBounds ?? initialBounds);
      rooms.set(cleanId, room);
    } else {
      if (nextMax !== null) room.maxItems = nextMax;
      if (nextBounds !== null) {
        room.bounds = nextBounds;
        for (const [id, item] of room.items) {
          const clamped = clampPositionToBounds(item.x, item.y, item.z, room.bounds);
          if (clamped.clamped) {
            room.items.set(id, { ...item, x: clamped.x, y: clamped.y, z: clamped.z });
          }
        }
      }
    }

    activeRoomId = cleanId;
    notify();
    return { ok: true, roomId: room.roomId, maxItems: room.maxItems, itemCount: room.items.size };
  }

  function placeItem(rawItem) {
    const room = ensureActiveRoom();
    if (room.items.size >= room.maxItems) {
      return { ok: false, reason: 'room_cap' };
    }
    const validated = validateAndNormalizeItem(rawItem, room.bounds, { strictKeys: false });
    if (!validated.ok) return validated;
    if (room.items.has(validated.item.id)) {
      return { ok: false, reason: 'duplicate_id' };
    }

    pushUndoSnapshot(room);
    room.items.set(validated.item.id, validated.item);
    room.selectedId = validated.item.id;
    recordCommands([`/drop ${validated.item.id}`], validated.item.id, 'place');
    notify();

    return {
      ok: true,
      clamped: validated.clamped,
      item: deepFreeze(buildItemSnapshot(validated.item, room.roomId)),
    };
  }

  function selectItem(id) {
    const room = ensureActiveRoom();
    if (id === null || id === '') {
      room.selectedId = null;
      notify();
      return { ok: true, selectedId: null, item: null };
    }
    const cleanId = validateSafeKey(id);
    if (!cleanId) return { ok: false, reason: 'invalid_id' };
    const found = room.items.get(cleanId);
    if (!found) return { ok: false, reason: 'not_found' };
    room.selectedId = cleanId;
    notify();
    return {
      ok: true,
      selectedId: cleanId,
      item: deepFreeze(buildItemSnapshot(found, room.roomId)),
    };
  }

  function moveItem(id, dx, dy, dz) {
    const room = ensureActiveRoom();
    const cleanId = validateSafeKey(id);
    if (!cleanId) return { ok: false, reason: 'invalid_id' };
    const existing = room.items.get(cleanId);
    if (!existing) return { ok: false, reason: 'not_found' };

    const ddx = normalizeDelta(dx);
    const ddy = normalizeDelta(dy);
    const ddz = normalizeDelta(dz);
    if (!ddx.ok || !ddy.ok || !ddz.ok) {
      return { ok: false, reason: 'invalid_number' };
    }

    const rawX = existing.x + ddx.value;
    const rawY = existing.y + ddy.value;
    const rawZ = existing.z + ddz.value;
    if (!isFiniteNumber(rawX) || !isFiniteNumber(rawY) || !isFiniteNumber(rawZ)) {
      return { ok: false, reason: 'invalid_number' };
    }

    const clamped = clampPositionToBounds(rawX, rawY, rawZ, room.bounds);
    const appliedDx = clamped.x - existing.x;
    const appliedDy = clamped.y - existing.y;
    const appliedDz = clamped.z - existing.z;
    const commands = formatMoveCommands(appliedDx, appliedDy, appliedDz);

    pushUndoSnapshot(room);
    const updated = {
      ...existing,
      x: clamped.x,
      y: clamped.y,
      z: clamped.z,
    };
    room.items.set(cleanId, updated);
    room.selectedId = cleanId;
    recordCommands(commands, cleanId, 'move');
    notify();

    return {
      ok: true,
      clamped: clamped.clamped,
      commands,
      item: deepFreeze(buildItemSnapshot(updated, room.roomId)),
    };
  }

  function rotateItem(id, dYaw, dPitch, dRoll) {
    const room = ensureActiveRoom();
    const cleanId = validateSafeKey(id);
    if (!cleanId) return { ok: false, reason: 'invalid_id' };
    const existing = room.items.get(cleanId);
    if (!existing) return { ok: false, reason: 'not_found' };

    const dy = normalizeDelta(dYaw);
    const dp = normalizeDelta(dPitch);
    const dr = normalizeDelta(dRoll);
    if (!dy.ok || !dp.ok || !dr.ok) {
      return { ok: false, reason: 'invalid_number' };
    }

    const nextYaw = wrapAngle(existing.yaw + dy.value);
    const nextPitch = wrapAngle(existing.pitch + dp.value);
    const nextRoll = wrapAngle(existing.roll + dr.value);
    const commands = formatRotateCommands(dy.value, dp.value, dr.value);

    pushUndoSnapshot(room);
    const updated = {
      ...existing,
      yaw: nextYaw,
      pitch: nextPitch,
      roll: nextRoll,
    };
    room.items.set(cleanId, updated);
    room.selectedId = cleanId;
    recordCommands(commands, cleanId, 'rotate');
    notify();

    return {
      ok: true,
      commands,
      item: deepFreeze(buildItemSnapshot(updated, room.roomId)),
    };
  }

  function pickupItem(id) {
    const room = ensureActiveRoom();
    const cleanId = validateSafeKey(id);
    if (!cleanId) return { ok: false, reason: 'invalid_id' };
    const existing = room.items.get(cleanId);
    if (!existing) return { ok: false, reason: 'not_found' };

    pushUndoSnapshot(room);
    room.items.delete(cleanId);
    if (room.selectedId === cleanId) {
      room.selectedId = null;
    }
    const commands = Object.freeze(['/pickup']);
    recordCommands(commands, cleanId, 'pickup');
    notify();

    return {
      ok: true,
      commands,
      item: deepFreeze(buildItemSnapshot(existing, room.roomId)),
    };
  }

  function undo() {
    if (undoStack.length === 0) {
      return { ok: false, reason: 'empty_history' };
    }
    const previous = undoStack.pop();
    const current = rooms.get(previous.roomId) ?? createEmptyRoom(previous.roomId, previous.maxItems, previous.bounds);
    redoStack.push(cloneRoomState(current));
    if (redoStack.length > maxHistory) {
      redoStack.splice(0, redoStack.length - maxHistory);
    }
    rooms.set(previous.roomId, previous);
    activeRoomId = previous.roomId;
    recordCommands([], previous.selectedId, 'undo');
    notify();

    return {
      ok: true,
      action: 'undo',
      roomId: previous.roomId,
      itemCount: previous.items.size,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    };
  }

  function redo() {
    if (redoStack.length === 0) {
      return { ok: false, reason: 'empty_history' };
    }
    const next = redoStack.pop();
    const current = rooms.get(next.roomId) ?? createEmptyRoom(next.roomId, next.maxItems, next.bounds);
    undoStack.push(cloneRoomState(current));
    if (undoStack.length > maxHistory) {
      undoStack.splice(0, undoStack.length - maxHistory);
    }
    rooms.set(next.roomId, next);
    activeRoomId = next.roomId;
    recordCommands([], next.selectedId, 'redo');
    notify();

    return {
      ok: true,
      action: 'redo',
      roomId: next.roomId,
      itemCount: next.items.size,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    };
  }

  function exportLayout() {
    const room = ensureActiveRoom();
    const items = [];
    for (const item of room.items.values()) {
      items.push(cloneItem(item));
    }
    return deepFreeze({
      version: HOUSE_DECO_SCHEMA_VERSION,
      buildingTag: HOUSE_DECO_BUILDING_TAG,
      roomId: room.roomId,
      maxItems: room.maxItems,
      bounds: { ...room.bounds },
      selectedId: room.selectedId,
      items,
    });
  }

  function importLayout(jsonOrObj) {
    let parsed;
    if (typeof jsonOrObj === 'string') {
      try {
        parsed = JSON.parse(jsonOrObj);
      } catch {
        return { ok: false, reason: 'invalid_json' };
      }
    } else {
      parsed = jsonOrObj;
    }

    if (!isPlainObject(parsed)) {
      return { ok: false, reason: 'invalid_schema' };
    }
    if (hasForbiddenKeyDeep(parsed)) {
      return { ok: false, reason: 'prototype_key' };
    }

    const rootKeys = Object.getOwnPropertyNames(parsed);
    for (let i = 0; i < rootKeys.length; i += 1) {
      if (!ALLOWED_ROOT_KEYS.has(rootKeys[i])) {
        return { ok: false, reason: 'unknown_key' };
      }
    }

    if (
      Object.hasOwn(parsed, 'version') &&
      parsed.version !== HOUSE_DECO_SCHEMA_VERSION
    ) {
      return { ok: false, reason: 'unsupported_version' };
    }

    if (
      Object.hasOwn(parsed, 'buildingTag') &&
      parsed.buildingTag !== HOUSE_DECO_BUILDING_TAG
    ) {
      return { ok: false, reason: 'invalid_building_tag' };
    }

    const roomId = Object.hasOwn(parsed, 'roomId')
      ? validateSafeKey(parsed.roomId)
      : activeRoomId;
    if (!roomId) return { ok: false, reason: 'invalid_room_id' };

    let maxItems = initialMaxItems;
    if (Object.hasOwn(parsed, 'maxItems')) {
      if (
        !isFiniteNumber(parsed.maxItems) ||
        !Number.isInteger(parsed.maxItems) ||
        parsed.maxItems < 1 ||
        parsed.maxItems > HOUSE_DECO_DEFAULTS.maxAllowedItems
      ) {
        return { ok: false, reason: 'invalid_max_items' };
      }
      maxItems = parsed.maxItems;
    }

    const boundsRes = normalizeBounds(parsed.bounds, initialBounds);
    if (!boundsRes.ok) return boundsRes;

    if (!Array.isArray(parsed.items)) {
      return { ok: false, reason: 'invalid_items' };
    }
    if (parsed.items.length > maxItems) {
      return { ok: false, reason: 'room_cap' };
    }

    const importedItems = new Map();
    let clampedCount = 0;
    for (let i = 0; i < parsed.items.length; i += 1) {
      const res = validateAndNormalizeItem(parsed.items[i], boundsRes.bounds, {
        strictKeys: true,
      });
      if (!res.ok) return res;
      if (importedItems.has(res.item.id)) {
        return { ok: false, reason: 'duplicate_id' };
      }
      if (res.clamped) clampedCount += 1;
      importedItems.set(res.item.id, res.item);
    }

    let selectedId = null;
    if (Object.hasOwn(parsed, 'selectedId') && parsed.selectedId !== null && parsed.selectedId !== '') {
      const cleanSel = validateSafeKey(parsed.selectedId);
      if (!cleanSel) return { ok: false, reason: 'invalid_id' };
      if (importedItems.has(cleanSel)) selectedId = cleanSel;
    }

    if (!rooms.has(roomId) && rooms.size >= maxRooms) {
      return { ok: false, reason: 'room_limit' };
    }
    const currentRoom = ensureActiveRoom();
    pushUndoSnapshot(currentRoom);
    const nextRoom = {
      roomId,
      maxItems,
      bounds: boundsRes.bounds,
      items: importedItems,
      selectedId,
    };
    rooms.set(roomId, nextRoom);
    activeRoomId = roomId;
    recordCommands([], selectedId, 'import');
    notify();

    return {
      ok: true,
      roomId,
      itemCount: importedItems.size,
      maxItems,
      clampedCount,
    };
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Cannot exceed ${maxSubscribers} subscribers`);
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
    rooms = new Map();
    activeRoomId = initialRoomId;
    rooms.set(activeRoomId, createEmptyRoom(activeRoomId, initialMaxItems, initialBounds));
    undoStack = [];
    redoStack = [];
    commandLog = [];
    lastCommands = [];
    commandSeq = 0;
    return notify();
  }

  return Object.freeze({
    setRoom,
    placeItem,
    selectItem,
    moveItem,
    rotateItem,
    pickupItem,
    undo,
    redo,
    exportLayout,
    importLayout,
    getSnapshot,
    subscribe,
    reset,
  });
}

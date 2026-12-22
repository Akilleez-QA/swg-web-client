// Live Mounts, Vehicles & VEHO (OHEV) Tag Hitter runtime.
// Pure, zero-host-path ESM (no node:* imports, no Node byte buffers, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/login.js (opcode, Reader)
//   - lib/parity/index.js (parseParityMessage, parseParityControllerPayload,
//     parseParityObjectMessage, PARITY_OBJECT_TAGS, getParityCoverageSummary)
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS.VEHO -> 'OHEV',
//     BASELINE_PACKAGE_IDS, SHIP_OBJECT_SCHEMAS, MAP_DELTA_CMDS, SET_DELTA_CMDS,
//     parseShipObjectMessage)
//   - lib/parity/object-baselines.js (mergeAutoDeltaSet, mergeAutoDeltaMap)
//   - lib/parity/controller-wave7.js (CONTROLLER_WAVE7_CODES 540/541,
//     CONTROLLER_WAVE7_NAMES_BY_CODE, parseControllerWave7Payload)
//   - lib/parity/controller-messages.js (CM_CODES 104/538/539/1205,
//     OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - lib/parity/radial-examine-models.js (RADIAL_MENU_TYPES 61/62/68/288/293)

import { opcode, Reader } from '../login.js';
import {
  PARITY_OBJECT_TAGS,
  getParityCoverageSummary,
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import {
  mergeAutoDeltaMap,
  mergeAutoDeltaSet,
} from './object-baselines.js';
import {
  CONTROLLER_WAVE7_CODES,
  CONTROLLER_WAVE7_NAMES_BY_CODE,
  parseControllerWave7Payload,
} from './controller-wave7.js';
import {
  CM_CODES,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
} from './controller-messages.js';
import { RADIAL_MENU_TYPES } from './radial-examine-models.js';

export const VEHO_TAG = SHIP_OBJECT_TAGS.VEHO; // 'OHEV'
export const VEHO_SCHEMA = SHIP_OBJECT_SCHEMAS.VEHO;

export const VEHICLE_CONDITION_BITS = Object.freeze({
  INVISIBLE: 0x00000001,
  INVULNERABLE: 0x00000004,
  DISABLED: 0x00000080,
});

export const VEHICLE_CM_CODES = Object.freeze({
  CM_fullSpeed: CM_CODES.CM_fullSpeed, // 104
  CM_creatureSetBaseWalkSpeed: CM_CODES.CM_creatureSetBaseWalkSpeed, // 538
  CM_creatureSetBaseRunSpeed: CM_CODES.CM_creatureSetBaseRunSpeed, // 539
  CM_emergencyDismountForRider: CONTROLLER_WAVE7_CODES.CM_emergencyDismountForRider, // 540
  CM_detachRiderForMount: CONTROLLER_WAVE7_CODES.CM_detachRiderForMount, // 541
  CM_detachAllRidersForMount: CM_CODES.CM_detachAllRidersForMount, // 1205
});

export const VEHICLE_RADIAL_MENU_TYPES = Object.freeze({
  VEHICLE_GENERATE: RADIAL_MENU_TYPES.VEHICLE_GENERATE, // 61
  VEHICLE_STORE: RADIAL_MENU_TYPES.VEHICLE_STORE, // 62
  VEHICLE_OFFER_RIDE: RADIAL_MENU_TYPES.VEHICLE_OFFER_RIDE, // 68
  SERVER_PET_MOUNT: RADIAL_MENU_TYPES.SERVER_PET_MOUNT, // 288
  SERVER_VEHICLE_ENTER_EXIT: RADIAL_MENU_TYPES.SERVER_VEHICLE_ENTER_EXIT, // 293
});

export const VEHICLE_KINDS = Object.freeze({
  VEHICLE: 'vehicle',
  MOUNT: 'mount',
  PET_MOUNT: 'pet_mount',
});

export const MOUNTS_VEHICLES_LIMITS = Object.freeze({
  defaultMaxVehicles: 32,
  maxAllowedVehicles: 128,
  defaultMaxPassengers: 4,
  maxAllowedPassengers: 16,
  defaultMaxEvents: 64,
  maxAllowedEvents: 256,
  maxNameLength: 64,
  maxTemplateLength: 128,
  maxAppearanceLength: 256,
  maxReasonLength: 48,
  maxCollectionItems: 256,
  maxSpeed: 50,
  defaultWalkSpeed: 6,
  defaultMaxSpeed: 18,
  defaultMaxHitPoints: 1000,
  defaultBoostCooldownMs: 15_000,
  defaultBoostDurationMs: 4_000,
  defaultBoostMultiplier: 1.5,
  defaultCallCooldownMs: 5_000,
  defaultRepairCooldownMs: 0,
  maxCooldownMs: 600_000,
  maxHitPointsCap: 10_000_000,
  maxSubscribers: 64,
});

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_DESTROY = opcode('SceneDestroyObject');
const OBJ_CONTROLLER_MIN_BYTES = 26;

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const SAFE_ID_RE = /^[a-z0-9_-]{1,64}$/i;
const SIGNED_INT_ID_RE = /^-?[1-9]\d{0,18}$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const PET_MOUNT_HINT_RE = /\b(dewback|bantha|bol|blurrg|kaadu|falumpaset|cu_pa|brackaset|carrion_spat|gualama|mount|pet)\b/i;

const VALID_KINDS = new Set([
  VEHICLE_KINDS.VEHICLE,
  VEHICLE_KINDS.MOUNT,
  VEHICLE_KINDS.PET_MOUNT,
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(Math.floor(value), max));
}

function clampFloat(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return normalizeZero(clamp(value, min, max));
}

function sanitizeText(value, maxLen = MOUNTS_VEHICLES_LIMITS.maxNameLength) {
  if (typeof value !== 'string') {
    if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
      value = String(value);
    } else {
      return '';
    }
  }
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeId(value) {
  if (value === null || value === undefined || value === '' || value === 0 || value === 0n || value === '0') {
    return null;
  }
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
    if (!trimmed || trimmed === '0' || isForbiddenKey(trimmed)) return null;
    if (SIGNED_INT_ID_RE.test(trimmed)) {
      const big = BigInt(trimmed);
      if (big === 0n || big < INT64_MIN || big > INT64_MAX) return null;
      return big.toString();
    }
    if (!SAFE_ID_RE.test(trimmed)) return null;
    return trimmed;
  }
  return null;
}

function toUint8View(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    if (bytes.buffer?.detached) return null;
    return bytes;
  } catch {
    return null;
  }
}

function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32LE(bytes, offset) {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function readAsciiTag(bytes, offset) {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function makeSetState(items) {
  const set = new Set();
  if (Array.isArray(items)) {
    for (const item of items) {
      if (set.size >= MOUNTS_VEHICLES_LIMITS.maxCollectionItems) break;
      set.add(typeof item === 'bigint' ? item.toString() : item);
    }
  }
  return { revision: 0, set, gap: false, stale: false };
}

function mergeShipSet(current, raw, isDelta, normalizeItem) {
  if (!isPlainObject(raw)) return current;
  const revision = isFiniteNumber(raw.baselineCommandCount) ? (raw.baselineCommandCount >>> 0) : 0;
  if (!isDelta) {
    const values = Array.isArray(raw.items)
      ? raw.items.map(normalizeItem).filter((x) => x !== null)
      : [];
    return mergeAutoDeltaSet(
      current,
      { delta: false, revision, values },
      { maxCount: MOUNTS_VEHICLES_LIMITS.maxCollectionItems },
    );
  }
  const commands = Array.isArray(raw.commands) ? raw.commands : [];
  const changes = [];
  for (let i = 0; i < commands.length; i += 1) {
    const entry = commands[i];
    if (!isPlainObject(entry)) continue;
    const change = { cmd: entry.cmd, at: i };
    if (Object.hasOwn(entry, 'value')) {
      const normalized = normalizeItem(entry.value);
      if (normalized === null) continue;
      change.value = normalized;
    }
    changes.push(change);
  }
  return mergeAutoDeltaSet(
    current,
    { delta: true, revision, count: commands.length, changes },
    { maxCount: MOUNTS_VEHICLES_LIMITS.maxCollectionItems },
  );
}

function normalizeEffectKey(rawKey) {
  if (typeof rawKey !== 'string') return null;
  const cleaned = sanitizeText(rawKey, 64);
  if (!cleaned || isForbiddenKey(cleaned)) return null;
  return cleaned;
}

function freezeEffectValue(raw) {
  if (!isPlainObject(raw)) return Object.freeze({});
  const appearance = sanitizeText(raw.first, 128);
  const inner = isPlainObject(raw.second) ? raw.second : {};
  const hardpoint = sanitizeText(inner.first, 64);
  const tail = isPlainObject(inner.second) ? inner.second : {};
  const posRaw = isPlainObject(tail.first) ? tail.first : {};
  const scale = isFiniteNumber(tail.second) ? normalizeZero(tail.second) : 1;
  return Object.freeze({
    appearance,
    hardpoint,
    offset: Object.freeze({
      x: isFiniteNumber(posRaw.x) ? normalizeZero(posRaw.x) : 0,
      y: isFiniteNumber(posRaw.y) ? normalizeZero(posRaw.y) : 0,
      z: isFiniteNumber(posRaw.z) ? normalizeZero(posRaw.z) : 0,
    }),
    scale,
  });
}

function mergeShipEffectsMap(current, raw, isDelta) {
  if (!isPlainObject(raw)) return current;
  const revision = isFiniteNumber(raw.baselineCommandCount) ? (raw.baselineCommandCount >>> 0) : 0;
  if (!isDelta) {
    const entries = [];
    const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
    for (const entry of rawEntries) {
      if (!isPlainObject(entry)) continue;
      const key = normalizeEffectKey(entry.key);
      if (!key) continue;
      entries.push({ key, value: freezeEffectValue(entry.value) });
    }
    return mergeAutoDeltaMap(
      current,
      { delta: false, revision, entries },
      { maxCount: MOUNTS_VEHICLES_LIMITS.maxCollectionItems },
    );
  }
  const commands = Array.isArray(raw.commands) ? raw.commands : [];
  const changes = [];
  for (let i = 0; i < commands.length; i += 1) {
    const entry = commands[i];
    if (!isPlainObject(entry)) continue;
    const key = normalizeEffectKey(entry.key);
    if (!key) continue;
    changes.push({
      cmd: entry.cmd,
      key,
      value: freezeEffectValue(entry.value),
      at: i,
    });
  }
  return mergeAutoDeltaMap(
    current,
    { delta: true, revision, count: commands.length, changes },
    { maxCount: MOUNTS_VEHICLES_LIMITS.maxCollectionItems },
  );
}

function classifyKind(input, existingKind = null) {
  if (input.isPetMount === true) return VEHICLE_KINDS.PET_MOUNT;
  if (typeof input.kind === 'string' && VALID_KINDS.has(input.kind)) {
    return input.kind;
  }
  if (input.isPetMount === false && (!existingKind || existingKind === VEHICLE_KINDS.PET_MOUNT)) {
    return VEHICLE_KINDS.VEHICLE;
  }
  const hint = `${input.name ?? ''} ${input.template ?? ''} ${input.appearanceData ?? ''}`;
  if (PET_MOUNT_HINT_RE.test(hint)) return VEHICLE_KINDS.PET_MOUNT;
  if (existingKind && VALID_KINDS.has(existingKind)) return existingKind;
  return VEHICLE_KINDS.VEHICLE;
}

function computeCurrentHp(vehicle) {
  if (vehicle.maxHitPoints <= 0) return 0;
  return Math.max(0, vehicle.maxHitPoints - Math.max(0, vehicle.damageTaken));
}

function computeDisabled(vehicle) {
  if ((vehicle.condition & VEHICLE_CONDITION_BITS.DISABLED) !== 0) return true;
  if (vehicle.maxHitPoints > 0 && vehicle.damageTaken >= vehicle.maxHitPoints) return true;
  return vehicle.disabledFlag === true;
}

function computeEffectiveMaxSpeed(vehicle, nowMs) {
  if (computeDisabled(vehicle) || vehicle.stored) return 0;
  const boostActive = vehicle.boostEndsAtMs > nowMs;
  const raw = boostActive ? vehicle.maxSpeed * vehicle.boostMultiplier : vehicle.maxSpeed;
  return normalizeZero(clamp(raw, 0, MOUNTS_VEHICLES_LIMITS.maxSpeed * 2));
}

function freezeStringId(sid) {
  if (!isPlainObject(sid)) {
    return Object.freeze({ table: '', textIndex: 0, wireTextIndex: 0, text: '' });
  }
  return Object.freeze({
    table: sanitizeText(sid.table, 64),
    textIndex: 0,
    wireTextIndex: isFiniteNumber(sid.wireTextIndex) ? (sid.wireTextIndex >>> 0) : 0,
    text: sanitizeText(sid.text, 64),
  });
}

function createEmptyVehicle(id, overrides = {}) {
  const maxHp = clampInt(
    overrides.maxHitPoints,
    MOUNTS_VEHICLES_LIMITS.defaultMaxHitPoints,
    0,
    MOUNTS_VEHICLES_LIMITS.maxHitPointsCap,
  );
  const damageTaken = clampInt(
    overrides.damageTaken,
    0,
    0,
    MOUNTS_VEHICLES_LIMITS.maxHitPointsCap,
  );
  const condition = isFiniteNumber(overrides.condition)
    ? (overrides.condition | 0)
    : 0;
  const maxSpeed = clampFloat(
    overrides.maxSpeed,
    MOUNTS_VEHICLES_LIMITS.defaultMaxSpeed,
    0,
    MOUNTS_VEHICLES_LIMITS.maxSpeed,
  );
  const walkSpeed = clampFloat(
    overrides.walkSpeed,
    Math.min(MOUNTS_VEHICLES_LIMITS.defaultWalkSpeed, maxSpeed),
    0,
    maxSpeed,
  );
  const maxPassengers = clampInt(
    overrides.maxPassengers,
    0,
    0,
    MOUNTS_VEHICLES_LIMITS.maxAllowedPassengers,
  );
  const kind = classifyKind(overrides, null);
  const boostCooldownMs = clampInt(
    overrides.boostCooldownMs,
    MOUNTS_VEHICLES_LIMITS.defaultBoostCooldownMs,
    0,
    MOUNTS_VEHICLES_LIMITS.maxCooldownMs,
  );
  const boostDurationMs = clampInt(
    overrides.boostDurationMs,
    MOUNTS_VEHICLES_LIMITS.defaultBoostDurationMs,
    0,
    MOUNTS_VEHICLES_LIMITS.maxCooldownMs,
  );
  const boostMultiplier = clampFloat(
    overrides.boostMultiplier,
    MOUNTS_VEHICLES_LIMITS.defaultBoostMultiplier,
    1,
    3,
  );
  const callCooldownMs = clampInt(
    overrides.callCooldownMs,
    MOUNTS_VEHICLES_LIMITS.defaultCallCooldownMs,
    0,
    MOUNTS_VEHICLES_LIMITS.maxCooldownMs,
  );
  const repairCooldownMs = clampInt(
    overrides.repairCooldownMs,
    MOUNTS_VEHICLES_LIMITS.defaultRepairCooldownMs,
    0,
    MOUNTS_VEHICLES_LIMITS.maxCooldownMs,
  );

  return {
    id,
    name: sanitizeText(overrides.name || `Vehicle ${id}`, MOUNTS_VEHICLES_LIMITS.maxNameLength),
    template: sanitizeText(overrides.template || '', MOUNTS_VEHICLES_LIMITS.maxTemplateLength),
    appearanceData: sanitizeText(overrides.appearanceData || '', MOUNTS_VEHICLES_LIMITS.maxAppearanceLength),
    kind,
    stored: overrides.stored === true,
    condition,
    maxHitPoints: maxHp,
    damageTaken,
    disabledFlag: overrides.disabled === true,
    walkSpeed,
    maxSpeed,
    speed: clampFloat(overrides.speed, 0, 0, maxSpeed),
    maxPassengers,
    passengers: new Map(), // passengerId -> { id, name, seatIndex }
    boostCooldownMs,
    boostDurationMs,
    boostMultiplier,
    boostEndsAtMs: 0,
    boostCooldownUntilMs: 0,
    callCooldownMs,
    callCooldownUntilMs: 0,
    repairCooldownMs,
    repairCooldownUntilMs: 0,
    // VEHO package fields (ClientObject + TangibleObject)
    bankBalance: clampInt(overrides.bankBalance, 0, INT32_MIN, INT32_MAX),
    cashBalance: clampInt(overrides.cashBalance, 0, INT32_MIN, INT32_MAX),
    complexity: isFiniteNumber(overrides.complexity) ? normalizeZero(overrides.complexity) : 0,
    nameStringId: freezeStringId(overrides.nameStringId),
    descriptionStringId: freezeStringId(overrides.descriptionStringId),
    volume: clampInt(overrides.volume, 1, 0, INT32_MAX),
    pvpFactionId: isFiniteNumber(overrides.pvpFactionId) ? (overrides.pvpFactionId >>> 0) : 0,
    pvpType: clampInt(overrides.pvpType, 0, INT32_MIN, INT32_MAX),
    count: clampInt(overrides.count, 0, INT32_MIN, INT32_MAX),
    visible: overrides.visible !== false,
    authServerProcessId: isFiniteNumber(overrides.authServerProcessId) ? (overrides.authServerProcessId >>> 0) : 0,
    inCombat: overrides.inCombat === true,
    mapColorOverride: isFiniteNumber(overrides.mapColorOverride) ? (overrides.mapColorOverride >>> 0) : 0,
    components: makeSetState([]),
    passiveRevealPlayerCharacter: makeSetState([]),
    accessList: makeSetState([]),
    guildAccessList: makeSetState([]),
    effectsMap: { revision: 0, map: new Map(), gap: false, stale: false },
    hasBaselinePkg3: false,
    source: sanitizeText(overrides.source || 'registry', 32),
  };
}

function freezePassengers(passengersMap) {
  const list = [];
  for (const entry of passengersMap.values()) {
    list.push(Object.freeze({
      id: entry.id,
      name: entry.name,
      seatIndex: entry.seatIndex,
    }));
  }
  list.sort((a, b) => a.seatIndex - b.seatIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.freeze(list);
}

function freezeEffectsList(effectsState) {
  const list = [];
  for (const [key, value] of effectsState.map.entries()) {
    // The map merge deep-copies its values, so the nested offset has to be copied and frozen again here.
    list.push(Object.freeze({ key, ...value, offset: Object.freeze({ ...value.offset }) }));
  }
  list.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return Object.freeze(list);
}

function freezeSet(setState) {
  const list = [...setState.set];
  list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.freeze(list);
}

function freezeVehicleSnapshot(vehicle, nowMs, selectedId, mountedId, cruiseSpeed) {
  const disabled = computeDisabled(vehicle);
  const currentHitPoints = computeCurrentHp(vehicle);
  const hpPercent = vehicle.maxHitPoints > 0
    ? normalizeZero(clamp((currentHitPoints / vehicle.maxHitPoints) * 100, 0, 100))
    : (disabled ? 0 : 100);
  const mounted = mountedId === vehicle.id;
  const selected = selectedId === vehicle.id;
  const boostActive = vehicle.boostEndsAtMs > nowMs;
  const boostRemainingMs = boostActive ? Math.max(0, Math.round(vehicle.boostEndsAtMs - nowMs)) : 0;
  const boostCooldownRemainingMs = vehicle.boostCooldownUntilMs > nowMs
    ? Math.max(0, Math.round(vehicle.boostCooldownUntilMs - nowMs))
    : 0;
  const callCooldownRemainingMs = vehicle.callCooldownUntilMs > nowMs
    ? Math.max(0, Math.round(vehicle.callCooldownUntilMs - nowMs))
    : 0;
  const repairCooldownRemainingMs = vehicle.repairCooldownUntilMs > nowMs
    ? Math.max(0, Math.round(vehicle.repairCooldownUntilMs - nowMs))
    : 0;
  const effectiveMaxSpeed = computeEffectiveMaxSpeed(vehicle, nowMs);
  const speed = mounted
    ? normalizeZero(clamp(cruiseSpeed, 0, effectiveMaxSpeed))
    : normalizeZero(clamp(vehicle.speed, 0, effectiveMaxSpeed));

  return Object.freeze({
    id: vehicle.id,
    name: vehicle.name,
    template: vehicle.template,
    appearanceData: vehicle.appearanceData,
    kind: vehicle.kind,
    isPetMount: vehicle.kind === VEHICLE_KINDS.PET_MOUNT,
    stored: vehicle.stored,
    mounted,
    selected,
    condition: vehicle.condition,
    maxHitPoints: vehicle.maxHitPoints,
    damageTaken: vehicle.damageTaken,
    currentHitPoints,
    hpPercent,
    disabled,
    speed,
    walkSpeed: vehicle.walkSpeed,
    maxSpeed: vehicle.maxSpeed,
    effectiveMaxSpeed,
    maxPassengers: vehicle.maxPassengers,
    passengers: freezePassengers(vehicle.passengers),
    passengerCount: vehicle.passengers.size,
    boostActive,
    boostRemainingMs,
    boostCooldownMs: vehicle.boostCooldownMs,
    boostCooldownRemainingMs,
    callCooldownMs: vehicle.callCooldownMs,
    callCooldownRemainingMs,
    repairCooldownMs: vehicle.repairCooldownMs,
    repairCooldownRemainingMs,
    bankBalance: vehicle.bankBalance,
    cashBalance: vehicle.cashBalance,
    complexity: vehicle.complexity,
    nameStringId: vehicle.nameStringId,
    descriptionStringId: vehicle.descriptionStringId,
    volume: vehicle.volume,
    pvpFactionId: vehicle.pvpFactionId,
    pvpType: vehicle.pvpType,
    count: vehicle.count,
    visible: vehicle.visible,
    authServerProcessId: vehicle.authServerProcessId,
    inCombat: vehicle.inCombat,
    mapColorOverride: vehicle.mapColorOverride,
    components: freezeSet(vehicle.components),
    passiveRevealPlayerCharacter: freezeSet(vehicle.passiveRevealPlayerCharacter),
    accessList: freezeSet(vehicle.accessList),
    guildAccessList: freezeSet(vehicle.guildAccessList),
    effects: freezeEffectsList(vehicle.effectsMap),
    source: vehicle.source,
  });
}

function defaultClock() {
  return 0;
}

export function createMountsVehiclesRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxVehicles = clampInt(
    options.maxVehicles,
    MOUNTS_VEHICLES_LIMITS.defaultMaxVehicles,
    1,
    MOUNTS_VEHICLES_LIMITS.maxAllowedVehicles,
  );
  const maxEvents = clampInt(
    options.maxEvents,
    MOUNTS_VEHICLES_LIMITS.defaultMaxEvents,
    1,
    MOUNTS_VEHICLES_LIMITS.maxAllowedEvents,
  );
  const ownerId = normalizeId(options.ownerId) ?? '1';
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.nowMs)
    ? options.nowMs
    : (clockFn ? (() => { const v = clockFn(); return isFiniteNumber(v) ? v : 0; })() : defaultClock());
  const coverage = getParityCoverageSummary();

  let currentNowMs = initialNowMs;
  let revision = 0;
  let selectedId = null;
  let mountedId = null;
  let cruiseSpeed = 0;
  let lastDismountReason = null;
  let lastError = null;
  let vehoTagsSeen = 0;
  let cm540Count = 0;
  let cm541Count = 0;
  let cm1205Count = 0;
  let eventSeq = 0;
  let events = [];

  const vehicles = new Map();
  const subscribers = new Set();

  function advanceClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (isFiniteNumber(explicitNowMs) && explicitNowMs >= currentNowMs) {
        currentNowMs = explicitNowMs;
      }
      return currentNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNumber(sampled) && sampled >= currentNowMs) {
        currentNowMs = sampled;
      }
    }
    return currentNowMs;
  }

  function recordEvent(kind, detail = {}) {
    eventSeq += 1;
    const entry = Object.freeze({
      seq: eventSeq,
      kind: sanitizeText(kind, 48),
      vehicleId: detail.vehicleId ?? null,
      reason: detail.reason ? sanitizeText(detail.reason, MOUNTS_VEHICLES_LIMITS.maxReasonLength) : null,
      value: isFiniteNumber(detail.value) ? normalizeZero(detail.value) : null,
      atMs: currentNowMs,
    });
    events.push(entry);
    if (events.length > maxEvents) {
      events = events.slice(events.length - maxEvents);
    }
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs = explicitNowMs !== undefined && isFiniteNumber(explicitNowMs) && explicitNowMs >= currentNowMs
      ? explicitNowMs
      : currentNowMs;
    const vehicleList = [];
    let disabledCount = 0;
    let selectedSnap = null;
    let mountedSnap = null;

    for (const vehicle of vehicles.values()) {
      const snap = freezeVehicleSnapshot(vehicle, nowMs, selectedId, mountedId, cruiseSpeed);
      vehicleList.push(snap);
      if (snap.disabled) disabledCount += 1;
      if (snap.id === selectedId) selectedSnap = snap;
      if (snap.id === mountedId) mountedSnap = snap;
    }

    const activeMode = mountedSnap ? mountedSnap.kind : 'on_foot';
    const maxSpeed = mountedSnap ? mountedSnap.maxSpeed : 0;
    const effectiveMaxSpeed = mountedSnap ? mountedSnap.effectiveMaxSpeed : 0;
    const clampedCruise = mountedSnap
      ? normalizeZero(clamp(cruiseSpeed, 0, effectiveMaxSpeed))
      : 0;
    const activeRef = mountedSnap ?? selectedSnap;

    return Object.freeze({
      nowMs,
      revision,
      ownerId,
      vehoTag: VEHO_TAG,
      objectTagCount: PARITY_OBJECT_TAGS.length,
      parityObjectTagTotal: coverage.objectTags,
      selectedId,
      mountedId,
      isMounted: Boolean(mountedSnap),
      activeMode,
      cruiseSpeed: clampedCruise,
      effectiveSpeed: clampedCruise,
      maxSpeed,
      effectiveMaxSpeed,
      boostActive: activeRef ? activeRef.boostActive : false,
      boostRemainingMs: activeRef ? activeRef.boostRemainingMs : 0,
      boostCooldownRemainingMs: activeRef ? activeRef.boostCooldownRemainingMs : 0,
      callCooldownRemainingMs: activeRef ? activeRef.callCooldownRemainingMs : 0,
      repairCooldownRemainingMs: activeRef ? activeRef.repairCooldownRemainingMs : 0,
      lastDismountReason,
      totalVehicles: vehicleList.length,
      disabledCount,
      vehoTagsSeen,
      cm540Count,
      cm541Count,
      cm1205Count,
      vehicles: Object.freeze(vehicleList),
      selected: selectedSnap,
      mounted: mountedSnap,
      events: Object.freeze(events.slice()),
      lastError: lastError
        ? Object.freeze({ code: lastError.code, error: lastError.error })
        : null,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions from runtime state integrity.
      }
    }
  }

  function setError(code, error) {
    lastError = { code, error };
    revision += 1;
    notify();
    return fail(code, error);
  }

  function clearError() {
    lastError = null;
  }

  function getOrCreateVehicle(id, overrides = {}) {
    let existing = vehicles.get(id);
    if (existing) return existing;
    if (vehicles.size >= maxVehicles) return null;
    existing = createEmptyVehicle(id, overrides);
    vehicles.set(id, existing);
    if (!selectedId) selectedId = id;
    return existing;
  }

  function forceDismountInternal(vehicleId, reason) {
    if (mountedId !== vehicleId) return false;
    const vehicle = vehicles.get(vehicleId);
    if (vehicle) vehicle.speed = 0;
    mountedId = null;
    cruiseSpeed = 0;
    lastDismountReason = sanitizeText(reason || 'dismount', MOUNTS_VEHICLES_LIMITS.maxReasonLength);
    recordEvent('dismount', { vehicleId, reason: lastDismountReason });
    return true;
  }

  function enforceVehicleDisabledInvariant(vehicle) {
    if (computeDisabled(vehicle) && mountedId === vehicle.id) {
      forceDismountInternal(vehicle.id, 'vehicle_disabled');
    }
  }

  function applyVehoField(vehicle, name, value, isDelta) {
    switch (name) {
      case 'bankBalance':
        if (isFiniteNumber(value)) vehicle.bankBalance = clampInt(value, vehicle.bankBalance, INT32_MIN, INT32_MAX);
        break;
      case 'cashBalance':
        if (isFiniteNumber(value)) vehicle.cashBalance = clampInt(value, vehicle.cashBalance, INT32_MIN, INT32_MAX);
        break;
      case 'complexity':
        if (isFiniteNumber(value)) vehicle.complexity = normalizeZero(value);
        break;
      case 'nameStringId':
        vehicle.nameStringId = freezeStringId(value);
        break;
      case 'objectName':
        if (typeof value === 'string') {
          const cleaned = sanitizeText(value, MOUNTS_VEHICLES_LIMITS.maxNameLength);
          if (cleaned) vehicle.name = cleaned;
        }
        break;
      case 'volume':
        if (isFiniteNumber(value)) vehicle.volume = clampInt(value, vehicle.volume, 0, INT32_MAX);
        break;
      case 'pvpFactionId':
        if (isFiniteNumber(value)) vehicle.pvpFactionId = value >>> 0;
        break;
      case 'pvpType':
        if (isFiniteNumber(value)) vehicle.pvpType = clampInt(value, vehicle.pvpType, INT32_MIN, INT32_MAX);
        break;
      case 'appearanceData':
        if (typeof value === 'string') {
          vehicle.appearanceData = sanitizeText(value, MOUNTS_VEHICLES_LIMITS.maxAppearanceLength);
          vehicle.kind = classifyKind({ appearanceData: vehicle.appearanceData, name: vehicle.name, template: vehicle.template }, vehicle.kind);
        }
        break;
      case 'components':
        vehicle.components = mergeShipSet(
          vehicle.components,
          value,
          isDelta,
          (v) => (isFiniteNumber(v) ? (v | 0) : null),
        );
        break;
      case 'condition':
        if (isFiniteNumber(value)) {
          vehicle.condition = value | 0;
          if ((vehicle.condition & VEHICLE_CONDITION_BITS.DISABLED) !== 0) {
            vehicle.disabledFlag = true;
          } else if (vehicle.maxHitPoints === 0 || vehicle.damageTaken < vehicle.maxHitPoints) {
            vehicle.disabledFlag = false;
          }
          enforceVehicleDisabledInvariant(vehicle);
        }
        break;
      case 'count':
        if (isFiniteNumber(value)) vehicle.count = clampInt(value, vehicle.count, INT32_MIN, INT32_MAX);
        break;
      case 'damageTaken':
        if (isFiniteNumber(value)) {
          vehicle.damageTaken = clampInt(value, vehicle.damageTaken, 0, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap);
          if (vehicle.maxHitPoints > 0 && vehicle.damageTaken < vehicle.maxHitPoints && (vehicle.condition & VEHICLE_CONDITION_BITS.DISABLED) === 0) {
            vehicle.disabledFlag = false;
          }
          enforceVehicleDisabledInvariant(vehicle);
        }
        break;
      case 'maxHitPoints':
        if (isFiniteNumber(value)) {
          vehicle.maxHitPoints = clampInt(value, vehicle.maxHitPoints, 0, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap);
          enforceVehicleDisabledInvariant(vehicle);
        }
        break;
      case 'visible':
        if (typeof value === 'boolean') vehicle.visible = value;
        break;
      case 'authServerProcessId':
        if (isFiniteNumber(value)) vehicle.authServerProcessId = value >>> 0;
        break;
      case 'descriptionStringId':
        vehicle.descriptionStringId = freezeStringId(value);
        break;
      case 'inCombat':
        if (typeof value === 'boolean') vehicle.inCombat = value;
        break;
      case 'passiveRevealPlayerCharacter':
        vehicle.passiveRevealPlayerCharacter = mergeShipSet(vehicle.passiveRevealPlayerCharacter, value, isDelta, normalizeId);
        break;
      case 'mapColorOverride':
        if (isFiniteNumber(value)) vehicle.mapColorOverride = value >>> 0;
        break;
      case 'accessList':
        vehicle.accessList = mergeShipSet(vehicle.accessList, value, isDelta, normalizeId);
        break;
      case 'guildAccessList':
        vehicle.guildAccessList = mergeShipSet(
          vehicle.guildAccessList,
          value,
          isDelta,
          (v) => (isFiniteNumber(v) ? (v | 0) : null),
        );
        break;
      case 'effectsMap':
        vehicle.effectsMap = mergeShipEffectsMap(vehicle.effectsMap, value, isDelta);
        break;
      default:
        break;
    }
  }

  function applyParsedVehoObject(parsed) {
    const id = normalizeId(parsed.target);
    if (!id) return fail('invalid_vehicle_id', 'Invalid VEHO target id');
    const vehicle = getOrCreateVehicle(id, { source: 'veho' });
    if (!vehicle) return fail('garage_full', `Vehicle cap (${maxVehicles}) reached`);
    vehicle.source = 'veho';
    vehoTagsSeen += 1;

    if (parsed.type === 'BaselinesMessage' && isPlainObject(parsed.fields)) {
      if (parsed.packageId === BASELINE_PACKAGE_IDS.SHARED) {
        vehicle.hasBaselinePkg3 = true;
      }
      const schema = VEHO_SCHEMA[parsed.packageId];
      if (schema) {
        for (const spec of schema) {
          if (Object.hasOwn(parsed.fields, spec.name)) {
            applyVehoField(vehicle, spec.name, parsed.fields[spec.name], false);
          }
        }
      }
      clearError();
      revision += 1;
      recordEvent('veho_baseline', { vehicleId: id, value: parsed.packageId });
      notify();
      return Object.freeze({ ok: true, handled: true, kind: 'veho_baseline', vehicleId: id, packageId: parsed.packageId });
    }

    if (parsed.type === 'DeltasMessage' && Array.isArray(parsed.updates)) {
      for (const update of parsed.updates) {
        if (!isPlainObject(update) || typeof update.name !== 'string' || isForbiddenKey(update.name)) continue;
        applyVehoField(vehicle, update.name, update.value, true);
      }
      clearError();
      revision += 1;
      recordEvent('veho_delta', { vehicleId: id, value: parsed.packageId });
      notify();
      return Object.freeze({ ok: true, handled: true, kind: 'veho_delta', vehicleId: id, packageId: parsed.packageId });
    }

    return Object.freeze({ ok: false, handled: false, code: 'unsupported_veho_message', error: 'Unsupported VEHO message' });
  }

  function applyControllerCode(code, targetRaw, payload = null, value = 0) {
    const targetId = normalizeId(targetRaw);

    if (code === VEHICLE_CM_CODES.CM_emergencyDismountForRider) {
      cm540Count += 1;
      const dismountedId = mountedId;
      let dismounted = false;
      if (mountedId && (!targetId || targetId === ownerId || targetId === mountedId)) {
        dismounted = forceDismountInternal(mountedId, 'emergency_dismount');
      } else if (targetId) {
        const vehicle = vehicles.get(targetId);
        if (vehicle && vehicle.passengers.delete(ownerId)) {
          dismounted = true;
        }
      }
      clearError();
      revision += 1;
      recordEvent('cm_540_emergency_dismount', { vehicleId: dismountedId ?? targetId, reason: 'emergency_dismount' });
      notify();
      return Object.freeze({
        ok: true,
        handled: true,
        kind: CONTROLLER_WAVE7_NAMES_BY_CODE[540],
        code: 540,
        dismounted,
        vehicleId: dismountedId ?? targetId,
      });
    }

    if (code === VEHICLE_CM_CODES.CM_detachRiderForMount) {
      cm541Count += 1;
      const riderId = normalizeId(payload?.riderId);
      let detached = false;
      if (targetId && mountedId === targetId && (!riderId || riderId === ownerId)) {
        detached = forceDismountInternal(targetId, 'detached_by_mount');
      } else if (targetId) {
        const vehicle = vehicles.get(targetId);
        if (vehicle) {
          if (riderId && vehicle.passengers.delete(riderId)) {
            detached = true;
          } else if (!riderId && vehicle.passengers.size > 0) {
            const lastEntry = [...vehicle.passengers.values()].sort((a, b) => b.seatIndex - a.seatIndex)[0];
            if (lastEntry) detached = vehicle.passengers.delete(lastEntry.id);
          }
        }
      } else if (mountedId && (!riderId || riderId === ownerId)) {
        detached = forceDismountInternal(mountedId, 'detached_by_mount');
      }
      clearError();
      revision += 1;
      recordEvent('cm_541_detach_rider', { vehicleId: targetId ?? mountedId, reason: 'detached_by_mount' });
      notify();
      return Object.freeze({
        ok: true,
        handled: true,
        kind: CONTROLLER_WAVE7_NAMES_BY_CODE[541],
        code: 541,
        detached,
        vehicleId: targetId ?? mountedId,
      });
    }

    if (code === VEHICLE_CM_CODES.CM_detachAllRidersForMount) {
      cm1205Count += 1;
      const targetVehicle = targetId ? vehicles.get(targetId) : (mountedId ? vehicles.get(mountedId) : null);
      let clearedCount = 0;
      if (targetVehicle) {
        clearedCount += targetVehicle.passengers.size;
        targetVehicle.passengers.clear();
        if (mountedId === targetVehicle.id) {
          if (forceDismountInternal(targetVehicle.id, 'detach_all_riders')) {
            clearedCount += 1;
          }
        }
      }
      clearError();
      revision += 1;
      recordEvent('cm_1205_detach_all', { vehicleId: targetVehicle?.id ?? targetId, value: clearedCount });
      notify();
      return Object.freeze({
        ok: true,
        handled: true,
        kind: 'CM_detachAllRidersForMount',
        code: 1205,
        clearedCount,
        vehicleId: targetVehicle?.id ?? targetId,
      });
    }

    if (code === VEHICLE_CM_CODES.CM_fullSpeed) {
      if (mountedId) {
        const vehicle = vehicles.get(mountedId);
        if (vehicle && !computeDisabled(vehicle)) {
          const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
          cruiseSpeed = cap;
          vehicle.speed = cap;
        }
      }
      clearError();
      revision += 1;
      recordEvent('cm_104_full_speed', { vehicleId: mountedId, value: cruiseSpeed });
      notify();
      return Object.freeze({ ok: true, handled: true, kind: 'CM_fullSpeed', code: 104, speed: cruiseSpeed });
    }

    if (code === VEHICLE_CM_CODES.CM_creatureSetBaseWalkSpeed) {
      const nextWalk = isFiniteNumber(payload?.speed) ? payload.speed : (isFiniteNumber(value) ? value : null);
      if (nextWalk === null || nextWalk < 0) return fail('invalid_speed', 'Walk speed must be a finite non-negative number');
      const vehicle = (targetId && vehicles.get(targetId)) || (mountedId && vehicles.get(mountedId));
      if (vehicle) {
        vehicle.walkSpeed = clampFloat(nextWalk, vehicle.walkSpeed, 0, Math.min(vehicle.maxSpeed, MOUNTS_VEHICLES_LIMITS.maxSpeed));
      }
      clearError();
      revision += 1;
      notify();
      return Object.freeze({ ok: true, handled: true, kind: 'CM_creatureSetBaseWalkSpeed', code: 538 });
    }

    if (code === VEHICLE_CM_CODES.CM_creatureSetBaseRunSpeed) {
      const nextRun = isFiniteNumber(payload?.speed) ? payload.speed : (isFiniteNumber(value) ? value : null);
      if (nextRun === null || nextRun < 0) return fail('invalid_speed', 'Run speed must be a finite non-negative number');
      const vehicle = (targetId && vehicles.get(targetId)) || (mountedId && vehicles.get(mountedId));
      if (vehicle) {
        vehicle.maxSpeed = clampFloat(nextRun, vehicle.maxSpeed, 0, MOUNTS_VEHICLES_LIMITS.maxSpeed);
        if (vehicle.walkSpeed > vehicle.maxSpeed) vehicle.walkSpeed = vehicle.maxSpeed;
        if (mountedId === vehicle.id) {
          const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
          if (cruiseSpeed > cap) cruiseSpeed = cap;
          vehicle.speed = cruiseSpeed;
        }
      }
      clearError();
      revision += 1;
      notify();
      return Object.freeze({ ok: true, handled: true, kind: 'CM_creatureSetBaseRunSpeed', code: 539 });
    }

    return Object.freeze({ ok: true, handled: false, code: 'ignored_controller_code', controllerCode: code });
  }

  function removeVehicle(rawId) {
    const id = normalizeId(rawId);
    if (!id || !vehicles.has(id)) {
      return Object.freeze({ ok: true, handled: false, kind: 'destroy_ignored', vehicleId: id });
    }
    if (mountedId === id) {
      forceDismountInternal(id, 'vehicle_destroyed');
    }
    vehicles.delete(id);
    if (selectedId === id) {
      selectedId = vehicles.size > 0 ? vehicles.keys().next().value : null;
    }
    clearError();
    revision += 1;
    recordEvent('vehicle_destroyed', { vehicleId: id });
    notify();
    return Object.freeze({ ok: true, handled: true, kind: 'SceneDestroyObject', vehicleId: id });
  }

  function registerVehicle(v) {
    if (!isPlainObject(v)) return setError('invalid_vehicle', 'Vehicle must be a plain object');
    const id = normalizeId(v.id);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');

    let vehicle = vehicles.get(id);
    if (!vehicle) {
      if (vehicles.size >= maxVehicles) {
        return setError('garage_full', `Vehicle cap (${maxVehicles}) reached`);
      }
      vehicle = createEmptyVehicle(id, v);
      vehicles.set(id, vehicle);
    } else {
      if (typeof v.name === 'string') {
        const cleaned = sanitizeText(v.name, MOUNTS_VEHICLES_LIMITS.maxNameLength);
        if (cleaned) vehicle.name = cleaned;
      }
      if (typeof v.template === 'string') {
        vehicle.template = sanitizeText(v.template, MOUNTS_VEHICLES_LIMITS.maxTemplateLength);
      }
      if (typeof v.appearanceData === 'string') {
        vehicle.appearanceData = sanitizeText(v.appearanceData, MOUNTS_VEHICLES_LIMITS.maxAppearanceLength);
      }
      vehicle.kind = classifyKind(v, vehicle.kind);
      if (typeof v.stored === 'boolean') vehicle.stored = v.stored;
      if (isFiniteNumber(v.condition)) vehicle.condition = v.condition | 0;
      if (isFiniteNumber(v.maxHitPoints)) {
        vehicle.maxHitPoints = clampInt(v.maxHitPoints, vehicle.maxHitPoints, 0, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap);
      }
      if (isFiniteNumber(v.damageTaken)) {
        vehicle.damageTaken = clampInt(v.damageTaken, vehicle.damageTaken, 0, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap);
      }
      if (typeof v.disabled === 'boolean') vehicle.disabledFlag = v.disabled;
      if (isFiniteNumber(v.maxSpeed)) {
        vehicle.maxSpeed = clampFloat(v.maxSpeed, vehicle.maxSpeed, 0, MOUNTS_VEHICLES_LIMITS.maxSpeed);
      }
      if (isFiniteNumber(v.walkSpeed)) {
        vehicle.walkSpeed = clampFloat(v.walkSpeed, vehicle.walkSpeed, 0, vehicle.maxSpeed);
      }
      if (isFiniteNumber(v.maxPassengers)) {
        vehicle.maxPassengers = clampInt(v.maxPassengers, vehicle.maxPassengers, 0, MOUNTS_VEHICLES_LIMITS.maxAllowedPassengers);
        for (const [pid, entry] of [...vehicle.passengers.entries()]) {
          if (entry.seatIndex > vehicle.maxPassengers) vehicle.passengers.delete(pid);
        }
      }
      if (isFiniteNumber(v.boostCooldownMs)) {
        vehicle.boostCooldownMs = clampInt(v.boostCooldownMs, vehicle.boostCooldownMs, 0, MOUNTS_VEHICLES_LIMITS.maxCooldownMs);
      }
      if (isFiniteNumber(v.boostDurationMs)) {
        vehicle.boostDurationMs = clampInt(v.boostDurationMs, vehicle.boostDurationMs, 0, MOUNTS_VEHICLES_LIMITS.maxCooldownMs);
      }
      if (isFiniteNumber(v.boostMultiplier)) {
        vehicle.boostMultiplier = clampFloat(v.boostMultiplier, vehicle.boostMultiplier, 1, 3);
      }
      if (isFiniteNumber(v.callCooldownMs)) {
        vehicle.callCooldownMs = clampInt(v.callCooldownMs, vehicle.callCooldownMs, 0, MOUNTS_VEHICLES_LIMITS.maxCooldownMs);
      }
      if (isFiniteNumber(v.repairCooldownMs)) {
        vehicle.repairCooldownMs = clampInt(v.repairCooldownMs, vehicle.repairCooldownMs, 0, MOUNTS_VEHICLES_LIMITS.maxCooldownMs);
      }
      if (vehicle.stored && mountedId === id) {
        forceDismountInternal(id, 'vehicle_stored');
      }
      enforceVehicleDisabledInvariant(vehicle);
    }

    if (!selectedId) selectedId = id;
    clearError();
    revision += 1;
    recordEvent('register_vehicle', { vehicleId: id });
    notify();
    return Object.freeze({
      ok: true,
      vehicle: freezeVehicleSnapshot(vehicle, currentNowMs, selectedId, mountedId, cruiseSpeed),
    });
  }

  function selectVehicle(rawId) {
    const id = normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    selectedId = id;
    clearError();
    revision += 1;
    recordEvent('select_vehicle', { vehicleId: id });
    notify();
    return Object.freeze({
      ok: true,
      vehicleId: id,
      vehicle: freezeVehicleSnapshot(vehicle, currentNowMs, selectedId, mountedId, cruiseSpeed),
    });
  }

  function mountVehicle(rawId, explicitNowMs) {
    advanceClock(explicitNowMs);
    const id = rawId === undefined ? selectedId : normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (vehicle.stored) {
      return setError('vehicle_stored', `Vehicle ${id} is stored and must be called first`);
    }
    if (computeDisabled(vehicle)) {
      return setError('vehicle_disabled', `Vehicle ${id} is disabled and must be repaired first`);
    }
    if (mountedId && mountedId !== id) {
      const prev = vehicles.get(mountedId);
      if (prev) prev.speed = 0;
    }
    selectedId = id;
    mountedId = id;
    const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
    cruiseSpeed = normalizeZero(clamp(vehicle.speed > 0 ? vehicle.speed : vehicle.walkSpeed, 0, cap));
    vehicle.speed = cruiseSpeed;
    clearError();
    revision += 1;
    recordEvent('mount', { vehicleId: id, value: cruiseSpeed });
    notify();
    return Object.freeze({
      ok: true,
      vehicleId: id,
      mode: vehicle.kind,
      speed: cruiseSpeed,
      vehicle: freezeVehicleSnapshot(vehicle, currentNowMs, selectedId, mountedId, cruiseSpeed),
    });
  }

  function dismountVehicle(reason = 'manual_dismount') {
    if (!mountedId) {
      return Object.freeze({ ok: true, dismounted: false, vehicleId: null, reason: null });
    }
    const previousId = mountedId;
    forceDismountInternal(previousId, reason);
    clearError();
    revision += 1;
    notify();
    return Object.freeze({
      ok: true,
      dismounted: true,
      vehicleId: previousId,
      reason: lastDismountReason,
    });
  }

  function repairVehicle(rawId, amount, explicitNowMs) {
    advanceClock(explicitNowMs);
    const id = rawId === undefined ? selectedId : normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (!isFiniteNumber(amount) || amount <= 0) {
      return setError('invalid_amount', 'Repair amount must be a positive finite number');
    }
    if (vehicle.repairCooldownUntilMs > currentNowMs) {
      const remainingMs = Math.round(vehicle.repairCooldownUntilMs - currentNowMs);
      return setError('repair_cooldown', `Repair is on cooldown (${remainingMs}ms remaining)`, { remainingMs });
    }
    const repairInt = Math.max(1, Math.floor(Math.min(amount, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap)));
    const prevDamage = vehicle.damageTaken;
    vehicle.damageTaken = Math.max(0, vehicle.damageTaken - repairInt);
    const repairedAmount = prevDamage - vehicle.damageTaken;

    const currentHp = computeCurrentHp(vehicle);
    if (vehicle.maxHitPoints === 0 || currentHp > 0) {
      vehicle.condition &= ~VEHICLE_CONDITION_BITS.DISABLED;
      vehicle.disabledFlag = false;
    }
    if (vehicle.repairCooldownMs > 0) {
      vehicle.repairCooldownUntilMs = currentNowMs + vehicle.repairCooldownMs;
    }

    clearError();
    revision += 1;
    recordEvent('repair', { vehicleId: id, value: repairedAmount });
    notify();
    return Object.freeze({
      ok: true,
      vehicleId: id,
      repairedAmount,
      currentHitPoints: currentHp,
      disabled: computeDisabled(vehicle),
      vehicle: freezeVehicleSnapshot(vehicle, currentNowMs, selectedId, mountedId, cruiseSpeed),
    });
  }

  function setCruiseSpeed(speed, explicitNowMs) {
    advanceClock(explicitNowMs);
    if (!isFiniteNumber(speed)) {
      return setError('invalid_speed', 'Cruise speed must be a finite number');
    }
    if (!mountedId) {
      return setError('not_mounted', 'Cannot set cruise speed while dismounted');
    }
    const vehicle = vehicles.get(mountedId);
    if (!vehicle) {
      mountedId = null;
      cruiseSpeed = 0;
      return setError('not_mounted', 'Active vehicle not found');
    }
    if (computeDisabled(vehicle)) {
      forceDismountInternal(vehicle.id, 'vehicle_disabled');
      return setError('vehicle_disabled', 'Active vehicle is disabled');
    }
    const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
    cruiseSpeed = normalizeZero(clamp(speed, 0, cap));
    vehicle.speed = cruiseSpeed;
    clearError();
    revision += 1;
    recordEvent('cruise_speed', { vehicleId: vehicle.id, value: cruiseSpeed });
    notify();
    return Object.freeze({ ok: true, vehicleId: vehicle.id, speed: cruiseSpeed, effectiveMaxSpeed: cap });
  }

  function triggerBoost(rawId, explicitNowMs) {
    advanceClock(explicitNowMs);
    const id = rawId === undefined ? (mountedId ?? selectedId) : normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (computeDisabled(vehicle)) return setError('vehicle_disabled', 'Cannot boost a disabled vehicle');
    if (vehicle.stored) return setError('vehicle_stored', 'Cannot boost a stored vehicle');
    if (vehicle.boostCooldownUntilMs > currentNowMs) {
      const remainingMs = Math.round(vehicle.boostCooldownUntilMs - currentNowMs);
      return setError('boost_cooldown', `Boost is on cooldown (${remainingMs}ms remaining)`, { remainingMs });
    }
    vehicle.boostEndsAtMs = currentNowMs + vehicle.boostDurationMs;
    vehicle.boostCooldownUntilMs = currentNowMs + vehicle.boostCooldownMs;
    if (mountedId === id) {
      const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
      if (cruiseSpeed > 0) {
        cruiseSpeed = cap;
        vehicle.speed = cap;
      }
    }
    clearError();
    revision += 1;
    recordEvent('boost', { vehicleId: id, value: vehicle.boostDurationMs });
    notify();
    return Object.freeze({
      ok: true,
      handled: true,
      kind: 'vehicle_boost',
      vehicleId: id,
      boostEndsAtMs: vehicle.boostEndsAtMs,
      boostCooldownUntilMs: vehicle.boostCooldownUntilMs,
    });
  }

  function callVehicle(rawId, explicitNowMs) {
    advanceClock(explicitNowMs);
    const id = rawId === undefined ? selectedId : normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (vehicle.callCooldownUntilMs > currentNowMs) {
      const remainingMs = Math.round(vehicle.callCooldownUntilMs - currentNowMs);
      return setError('call_cooldown', `Call is on cooldown (${remainingMs}ms remaining)`, { remainingMs });
    }
    vehicle.stored = false;
    vehicle.callCooldownUntilMs = currentNowMs + vehicle.callCooldownMs;
    selectedId = id;
    clearError();
    revision += 1;
    recordEvent('call', { vehicleId: id, value: vehicle.callCooldownMs });
    notify();
    return Object.freeze({
      ok: true,
      handled: true,
      kind: 'vehicle_call',
      vehicleId: id,
      callCooldownUntilMs: vehicle.callCooldownUntilMs,
    });
  }

  function storeVehicle(rawId) {
    const id = rawId === undefined ? (mountedId ?? selectedId) : normalizeId(rawId);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (mountedId === id) {
      forceDismountInternal(id, 'vehicle_stored');
    }
    vehicle.stored = true;
    vehicle.speed = 0;
    vehicle.boostEndsAtMs = 0;
    vehicle.passengers.clear();
    clearError();
    revision += 1;
    recordEvent('store', { vehicleId: id });
    notify();
    return Object.freeze({ ok: true, handled: true, kind: 'vehicle_store', vehicleId: id });
  }

  function boardPassenger(msg) {
    const id = msg.vehicleId === undefined && msg.id === undefined
      ? (mountedId ?? selectedId)
      : normalizeId(msg.vehicleId ?? msg.id);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    if (computeDisabled(vehicle)) return setError('vehicle_disabled', 'Cannot board a disabled vehicle');
    if (vehicle.stored) return setError('vehicle_stored', 'Cannot board a stored vehicle');
    const passengerId = normalizeId(msg.passengerId);
    if (!passengerId) return setError('invalid_passenger_id', 'Passenger id is invalid or forbidden');
    if (passengerId === ownerId) return setError('owner_uses_driver_seat', 'Owner uses driver seat 0');
    if (vehicle.passengers.has(passengerId)) {
      return Object.freeze({ ok: true, handled: true, kind: 'passenger_board', vehicleId: id, passengerId, duplicate: true });
    }
    if (vehicle.passengers.size >= vehicle.maxPassengers) {
      return setError('vehicle_full', `All ${vehicle.maxPassengers} passenger seats are occupied`);
    }
    const usedSeats = new Set([...vehicle.passengers.values()].map((p) => p.seatIndex));
    let seatIndex = null;
    if (isFiniteNumber(msg.seatIndex)) {
      const requested = Math.floor(msg.seatIndex);
      if (requested < 1 || requested > vehicle.maxPassengers || usedSeats.has(requested)) {
        return setError('seat_unavailable', `Seat ${requested} is unavailable`);
      }
      seatIndex = requested;
    } else {
      for (let s = 1; s <= vehicle.maxPassengers; s += 1) {
        if (!usedSeats.has(s)) {
          seatIndex = s;
          break;
        }
      }
    }
    if (seatIndex === null) return setError('vehicle_full', 'No available passenger seat');
    const name = sanitizeText(msg.name || `Passenger ${passengerId}`, MOUNTS_VEHICLES_LIMITS.maxNameLength);
    vehicle.passengers.set(passengerId, { id: passengerId, name, seatIndex });
    clearError();
    revision += 1;
    recordEvent('passenger_board', { vehicleId: id, value: seatIndex });
    notify();
    return Object.freeze({ ok: true, handled: true, kind: 'passenger_board', vehicleId: id, passengerId, seatIndex });
  }

  function exitPassenger(msg) {
    const id = msg.vehicleId === undefined && msg.id === undefined
      ? (mountedId ?? selectedId)
      : normalizeId(msg.vehicleId ?? msg.id);
    if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
    const vehicle = vehicles.get(id);
    if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
    const passengerId = normalizeId(msg.passengerId);
    if (!passengerId) return setError('invalid_passenger_id', 'Passenger id is invalid or forbidden');
    const removed = vehicle.passengers.delete(passengerId);
    clearError();
    revision += 1;
    if (removed) recordEvent('passenger_exit', { vehicleId: id });
    notify();
    return Object.freeze({ ok: true, handled: true, kind: 'passenger_exit', vehicleId: id, passengerId, removed });
  }

  function applyPacket(bytes) {
    const view = toUint8View(bytes);
    if (!view || view.byteLength < 6) {
      return Object.freeze({ ok: false, handled: false, code: 'invalid_packet', error: 'Packet must be a valid Uint8Array' });
    }
    const memberCount = readU16LE(view, 0);
    const cmd = readU32LE(view, 2);

    try {
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        if (memberCount !== 5 || view.byteLength < 23) {
          return Object.freeze({ ok: false, handled: false, code: 'malformed_object_packet', error: 'Malformed object packet header' });
        }
        const wireTag = readAsciiTag(view, 14);
        if (wireTag !== VEHO_TAG) {
          return Object.freeze({ ok: true, handled: false, code: 'ignored_object_tag', wireTag });
        }
        // Route through index.js unified dispatcher (uses object-baselines-ship.js VEHO/OHEV).
        const parsed = parseParityObjectMessage(view) ?? parseShipObjectMessage(view);
        if (!parsed || !parsed.decoded) {
          return Object.freeze({ ok: false, handled: false, code: 'undecoded_veho', error: 'Failed to decode VEHO packet' });
        }
        return applyParsedVehoObject(parsed);
      }

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (memberCount !== 5 || view.byteLength < OBJ_CONTROLLER_MIN_BYTES) {
          return Object.freeze({ ok: false, handled: false, code: 'malformed_controller_packet', error: 'Malformed ObjControllerMessage' });
        }
        const r = new Reader(view);
        r.u16(); // memberCount
        r.u32(); // opcode
        r.u32(); // flags
        const code = r.int();
        const target = r.id();
        const value = r.float();
        const payloadView = view.subarray(r.pos);
        let payload = null;
        if (code === VEHICLE_CM_CODES.CM_emergencyDismountForRider || code === VEHICLE_CM_CODES.CM_detachRiderForMount) {
          payload = parseControllerWave7Payload(code, payloadView);
        } else if (
          code === VEHICLE_CM_CODES.CM_detachAllRidersForMount ||
          code === VEHICLE_CM_CODES.CM_fullSpeed ||
          code === VEHICLE_CM_CODES.CM_creatureSetBaseWalkSpeed ||
          code === VEHICLE_CM_CODES.CM_creatureSetBaseRunSpeed
        ) {
          payload = parseParityControllerPayload(code, payloadView) ?? null;
        }
        return applyControllerCode(code, target, payload, value);
      }

      if (cmd === OPCODE_DESTROY) {
        const parsed = parseParityMessage(view);
        if (parsed && parsed.type === 'SceneDestroyObject') {
          return removeVehicle(parsed.networkId ?? parsed.objectId ?? parsed.id ?? parsed.target);
        }
        return Object.freeze({ ok: false, handled: false, code: 'malformed_destroy_packet', error: 'Malformed SceneDestroyObject' });
      }

      return Object.freeze({ ok: true, handled: false, code: 'ignored_opcode', opcode: cmd });
    } catch {
      return Object.freeze({ ok: false, handled: false, code: 'protocol_error', error: 'Packet failed strict decode' });
    }
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return fail('invalid_message', 'Message must be a plain object');
    }
    if (isFiniteNumber(msg.nowMs)) advanceClock(msg.nowMs);
    const type = typeof msg.type === 'string' && !isForbiddenKey(msg.type) ? msg.type : null;
    const code = Number.isInteger(msg.code) ? msg.code : null;

    if (code === 540 || type === 'CM_emergencyDismountForRider') {
      return applyControllerCode(540, msg.target ?? msg.vehicleId ?? msg.id, msg);
    }
    if (code === 541 || type === 'CM_detachRiderForMount') {
      return applyControllerCode(541, msg.target ?? msg.vehicleId ?? msg.id, msg);
    }
    if (code === 1205 || type === 'CM_detachAllRidersForMount') {
      return applyControllerCode(1205, msg.target ?? msg.vehicleId ?? msg.id, msg);
    }
    if (code === 104 || type === 'CM_fullSpeed') {
      return applyControllerCode(104, msg.target ?? msg.vehicleId ?? msg.id, msg);
    }
    if (code === 538 || type === 'CM_creatureSetBaseWalkSpeed') {
      return applyControllerCode(538, msg.target ?? msg.vehicleId ?? msg.id, msg, msg.speed);
    }
    if (code === 539 || type === 'CM_creatureSetBaseRunSpeed') {
      return applyControllerCode(539, msg.target ?? msg.vehicleId ?? msg.id, msg, msg.speed);
    }

    if (type === 'BaselinesMessage' || type === 'DeltasMessage') {
      const objectType = msg.objectType ?? (msg.wireTag === VEHO_TAG ? 'VEHO' : null);
      if (objectType !== 'VEHO' && msg.wireTag !== VEHO_TAG) {
        return Object.freeze({ ok: true, handled: false, code: 'ignored_object_tag' });
      }
      return applyParsedVehoObject({
        type,
        target: msg.target ?? msg.id,
        packageId: isFiniteNumber(msg.packageId) ? (msg.packageId | 0) : BASELINE_PACKAGE_IDS.SHARED,
        fields: msg.fields,
        updates: msg.updates,
      });
    }

    switch (type) {
      case 'register':
        return registerVehicle(msg.vehicle ?? msg);
      case 'select':
        return selectVehicle(msg.vehicleId ?? msg.id);
      case 'mount':
        return mountVehicle(msg.vehicleId ?? msg.id, msg.nowMs);
      case 'dismount':
        return dismountVehicle(msg.reason);
      case 'repair':
        return repairVehicle(msg.vehicleId ?? msg.id, msg.amount, msg.nowMs);
      case 'cruise_speed':
        return setCruiseSpeed(msg.speed, msg.nowMs);
      case 'vehicle_boost':
      case 'boost':
        return triggerBoost(msg.vehicleId ?? msg.id, msg.nowMs);
      case 'vehicle_call':
      case 'call':
        return callVehicle(msg.vehicleId ?? msg.id, msg.nowMs);
      case 'vehicle_store':
      case 'store':
        return storeVehicle(msg.vehicleId ?? msg.id);
      case 'passenger_board':
      case 'add_passenger':
        return boardPassenger(msg);
      case 'passenger_exit':
      case 'remove_passenger':
        return exitPassenger(msg);
      case 'toggle_mount_mode':
      case 'set_kind': {
        const id = (msg.vehicleId ?? msg.id) === undefined ? selectedId : normalizeId(msg.vehicleId ?? msg.id);
        if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
        const vehicle = vehicles.get(id);
        if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
        if (typeof msg.kind === 'string' && VALID_KINDS.has(msg.kind)) {
          vehicle.kind = msg.kind;
        } else {
          vehicle.kind = vehicle.kind === VEHICLE_KINDS.PET_MOUNT
            ? VEHICLE_KINDS.VEHICLE
            : VEHICLE_KINDS.PET_MOUNT;
        }
        clearError();
        revision += 1;
        recordEvent('toggle_mount_mode', { vehicleId: id, reason: vehicle.kind });
        notify();
        return Object.freeze({ ok: true, handled: true, kind: 'toggle_mount_mode', vehicleId: id, vehicleKind: vehicle.kind });
      }
      case 'vehicle_damage':
      case 'damage': {
        const id = (msg.vehicleId ?? msg.id) === undefined ? (mountedId ?? selectedId) : normalizeId(msg.vehicleId ?? msg.id);
        if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
        const vehicle = vehicles.get(id);
        if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
        if (!isFiniteNumber(msg.amount) || msg.amount < 0) {
          return setError('invalid_amount', 'Damage amount must be a non-negative finite number');
        }
        const dmg = Math.floor(Math.min(msg.amount, MOUNTS_VEHICLES_LIMITS.maxHitPointsCap));
        vehicle.damageTaken = Math.min(MOUNTS_VEHICLES_LIMITS.maxHitPointsCap, vehicle.damageTaken + dmg);
        if (vehicle.maxHitPoints > 0 && vehicle.damageTaken >= vehicle.maxHitPoints) {
          vehicle.condition |= VEHICLE_CONDITION_BITS.DISABLED;
          vehicle.disabledFlag = true;
        }
        enforceVehicleDisabledInvariant(vehicle);
        clearError();
        revision += 1;
        recordEvent('damage', { vehicleId: id, value: dmg });
        notify();
        return Object.freeze({
          ok: true,
          handled: true,
          kind: 'vehicle_damage',
          vehicleId: id,
          currentHitPoints: computeCurrentHp(vehicle),
          disabled: computeDisabled(vehicle),
        });
      }
      case 'set_disabled':
      case 'disable': {
        const id = (msg.vehicleId ?? msg.id) === undefined ? selectedId : normalizeId(msg.vehicleId ?? msg.id);
        if (!id) return setError('invalid_vehicle_id', 'Vehicle id is invalid or forbidden');
        const vehicle = vehicles.get(id);
        if (!vehicle) return setError('vehicle_not_found', `Vehicle ${id} not found`);
        const disabled = msg.disabled !== false;
        vehicle.disabledFlag = disabled;
        if (disabled) {
          vehicle.condition |= VEHICLE_CONDITION_BITS.DISABLED;
        } else {
          vehicle.condition &= ~VEHICLE_CONDITION_BITS.DISABLED;
        }
        enforceVehicleDisabledInvariant(vehicle);
        clearError();
        revision += 1;
        recordEvent('set_disabled', { vehicleId: id, value: disabled ? 1 : 0 });
        notify();
        return Object.freeze({ ok: true, handled: true, kind: 'set_disabled', vehicleId: id, disabled: computeDisabled(vehicle) });
      }
      case 'SceneDestroyObject':
        return removeVehicle(msg.networkId ?? msg.objectId ?? msg.id ?? msg.target);
      default:
        return Object.freeze({ ok: false, handled: false, code: 'unsupported_message', error: `Unsupported message type: ${String(type)}` });
    }
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs) || nowMs < currentNowMs) {
      return buildSnapshot();
    }
    const prevNow = currentNowMs;
    currentNowMs = nowMs;
    let changed = false;

    for (const vehicle of vehicles.values()) {
      if (vehicle.boostEndsAtMs > 0 && vehicle.boostEndsAtMs <= currentNowMs) {
        vehicle.boostEndsAtMs = 0;
        if (mountedId === vehicle.id) {
          const cap = computeEffectiveMaxSpeed(vehicle, currentNowMs);
          if (cruiseSpeed > cap) {
            cruiseSpeed = cap;
            vehicle.speed = cap;
          }
        }
        recordEvent('boost_expired', { vehicleId: vehicle.id });
        changed = true;
      }
      if (vehicle.boostCooldownUntilMs > prevNow && vehicle.boostCooldownUntilMs <= currentNowMs) {
        changed = true;
      }
      if (vehicle.callCooldownUntilMs > prevNow && vehicle.callCooldownUntilMs <= currentNowMs) {
        changed = true;
      }
      if (vehicle.repairCooldownUntilMs > prevNow && vehicle.repairCooldownUntilMs <= currentNowMs) {
        changed = true;
      }
    }

    if (changed) {
      revision += 1;
      notify();
    }
    return buildSnapshot();
  }

  function getSnapshot(explicitNowMs) {
    return buildSnapshot(explicitNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= MOUNTS_VEHICLES_LIMITS.maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${MOUNTS_VEHICLES_LIMITS.maxSubscribers})`);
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
    vehicles.clear();
    selectedId = null;
    mountedId = null;
    cruiseSpeed = 0;
    lastDismountReason = null;
    lastError = null;
    vehoTagsSeen = 0;
    cm540Count = 0;
    cm541Count = 0;
    cm1205Count = 0;
    events = [];
    currentNowMs = initialNowMs;
    revision += 1;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    registerVehicle,
    selectVehicle,
    mountVehicle,
    dismountVehicle,
    repairVehicle,
    setCruiseSpeed,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

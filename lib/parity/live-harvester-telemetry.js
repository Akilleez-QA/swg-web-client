// Live Harvester Telemetry & Hopper Control parity runtime.
// Wires existing SWG parity codecs and state models:
//   - lib/parity/controller-wave5.js (CM 231 Listen, 232 StopListening, 233 GetResourceData)
//   - lib/parity/controller-messages.js (CM 237 EmptyHopper, CM_FLAGS, OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - lib/parity/controller-wave3.js (CM 229/230/234/235/236/238 harvester codecs)
//   - lib/parity/economy-messages.js (BazaarSurveyModel, parseResourceHarvesterActivatePageMessage)
//   - lib/parity/object-baselines.js (OBJECT_TAGS.INSO)
//   - lib/parity/ui-mediators-tier6.js (VendorHarvesterModel, SWG_HARVESTER_LIMITS)
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage, parseParityControllerPayload)
//
// Pure, zero-host-path, ESM-safe (zero node:* imports, zero direct global binary buffers).

import { opcode, Reader } from '../login.js';
import {
  parseParityMessage,
  parseParityObjectMessage,
  parseParityControllerPayload,
} from './index.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  decodeResourceEmptyHopper,
  encodeResourceEmptyHopper,
} from './controller-messages.js';
import {
  CONTROLLER_WAVE3_CODES,
  parseHarvesterActivate,
  encodeHarvesterActivate,
  parseHarvesterDeactivate,
  encodeHarvesterDeactivate,
  parseHarvesterResourceData,
  parseHarvesterResourceSelect,
  parseHarvesterSurvey,
  parseHarvesterEmptyHopperResponse,
} from './controller-wave3.js';
import {
  CONTROLLER_WAVE5_CODES,
  parseHarvesterListen,
  encodeHarvesterListen,
  parseHarvesterStopListening,
  encodeHarvesterStopListening,
  parseHarvesterGetResourceData,
  encodeHarvesterGetResourceData,
} from './controller-wave5.js';
import {
  BazaarSurveyModel,
  parseResourceHarvesterActivatePageMessage,
} from './economy-messages.js';
import { OBJECT_TAGS } from './object-baselines.js';
import {
  VendorHarvesterModel,
  SWG_HARVESTER_LIMITS,
} from './ui-mediators-tier6.js';

export const HARVESTER_TELEMETRY_CM_CODES = Object.freeze({
  CM_clientResourceHarvesterActivate: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterActivate,
  CM_clientResourceHarvesterDeactivate: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterDeactivate,
  CM_clientResourceHarvesterListen: CONTROLLER_WAVE5_CODES.CM_clientResourceHarvesterListen,
  CM_clientResourceHarvesterStopListening: CONTROLLER_WAVE5_CODES.CM_clientResourceHarvesterStopListening,
  CM_clientResourceHarvesterGetResourceData: CONTROLLER_WAVE5_CODES.CM_clientResourceHarvesterGetResourceData,
  CM_clientResourceHarvesterResourceData: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterResourceData,
  CM_clientResourceHarvesterResourceSelect: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterResourceSelect,
  CM_clientResourceHarvesterSurvey: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterSurvey,
  CM_clientResourceHarvesterEmptyHopper: CM_CODES.CM_clientResourceHarvesterEmptyHopper,
  CM_clientResourceHarvesterEmptyHopperResponse: CONTROLLER_WAVE3_CODES.CM_clientResourceHarvesterEmptyHopperResponse,
});

export const HARVESTER_TELEMETRY_LIMITS = Object.freeze({
  defaultMaxHarvesters: 64,
  maxHarvestersCap: 512,
  defaultMaxSamplesPerHarvester: 64,
  maxSamplesPerHarvesterCap: 512,
  defaultMaxResourcesPerHarvester: 32,
  maxResourcesPerHarvesterCap: 128,
  defaultMaxPendingRequests: 64,
  maxPendingRequestsCap: 256,
  defaultMaxHistoryEvents: 64,
  maxHistoryEventsCap: 256,
  defaultMaxListeners: 64,
  maxListenersCap: 256,
  maxPacketBytes: 1_048_576,
  maxPowerDeposit: 1_000_000_000,
  maxMaintenanceDeposit: 1_000_000_000,
  maxHopperAmountInt32: 0x7fffffff,
  defaultLowPowerRunwayMs: 12 * 3_600_000,
  defaultLowMaintenanceRunwayMs: 24 * 3_600_000,
  defaultHopperWarnRatio: 0.85,
  defaultLowConditionRatio: 0.25,
  defaultCriticalConditionRatio: 0.1,
  maxRange: SWG_HARVESTER_LIMITS.maxRange,
});

const OPCODE_OBJ_CONTROLLER = OBJ_CONTROLLER_MESSAGE_OPCODE;
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2)+u32(4)+u32(4)+i32(4)+i64(8)+f32(4)

const CM_OUTBOUND_FLAGS =
  CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER | CM_FLAGS.SOURCE_REMOTE_CLIENT;

const CM_ACTIVATE = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterActivate;
const CM_DEACTIVATE = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterDeactivate;
const CM_LISTEN = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterListen;
const CM_STOP_LISTENING = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterStopListening;
const CM_GET_RESOURCE_DATA = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterGetResourceData;
const CM_RESOURCE_DATA = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterResourceData;
const CM_RESOURCE_SELECT = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterResourceSelect;
const CM_SURVEY = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterSurvey;
const CM_EMPTY_HOPPER = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterEmptyHopper;
const CM_EMPTY_HOPPER_RESPONSE = HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterEmptyHopperResponse;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const CANONICAL_INT64_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const CM_NAMES_BY_CODE = Object.freeze(
  Object.fromEntries(Object.entries(HARVESTER_TELEMETRY_CM_CODES).map(([k, v]) => [v, k])),
);

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clamp(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function toFiniteNumber(value, fallback = NaN) {
  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

function toNonNegNumber(value, fallback = 0) {
  const n = toFiniteNumber(value, NaN);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function toNonNegInt(value, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = toFiniteNumber(value, NaN);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.trunc(n));
}

function toPositiveSafeInt(value, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    return null;
  }
  if (value <= 0 || value > max) return null;
  return value;
}

function safeRatio(current, maximum) {
  const cur = toNonNegNumber(current, 0);
  const max = toNonNegNumber(maximum, 0);
  if (max <= 0) return 0;
  return clamp(cur / max, 0, 1);
}

function sanitizeText(input, maxLength = 96) {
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
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeId(value) {
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  if (isForbiddenKey(value)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (isForbiddenKey(trimmed)) return null;
  if (CONTROL_AND_BIDI_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeWireNetworkId(value) {
  const norm = normalizeId(value);
  if (!norm || !CANONICAL_INT64_RE.test(norm)) return null;
  try {
    const big = BigInt(norm);
    if (big < INT64_MIN || big > INT64_MAX) return null;
    return big.toString();
  } catch {
    return null;
  }
}

function toSafeModelKey(id, fallback = 'res_0') {
  const norm = normalizeId(id);
  if (!norm) return fallback;
  if (SAFE_KEY_RE.test(norm) && !isForbiddenKey(norm)) return norm;
  const cleaned = norm.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
  if (cleaned && SAFE_KEY_RE.test(cleaned) && !isForbiddenKey(cleaned)) return cleaned;
  return fallback;
}

function setBoundedMap(map, key, value, maxSize) {
  if (!map.has(key) && map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function pushBoundedArray(arr, item, maxSize) {
  if (maxSize <= 0) return;
  if (arr.length >= maxSize) {
    arr.splice(0, arr.length - maxSize + 1);
  }
  arr.push(item);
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function toBytes(input, maxBytes) {
  if (!(input instanceof Uint8Array)) return null;
  const backing = input.buffer;
  if (!backing || backing.detached) return null;
  if (input.byteLength < 6 || input.byteLength > maxBytes) return null;
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function copyToUint8Array(src) {
  const out = new Uint8Array(src.byteLength);
  out.set(new Uint8Array(src.buffer, src.byteOffset, src.byteLength));
  return out;
}

function wrapObjControllerPacket(code, targetId, payloadBytes, { flags = CM_OUTBOUND_FLAGS, value = 0 } = {}) {
  const bodyLen = payloadBytes ? payloadBytes.byteLength : 0;
  const out = new Uint8Array(OBJ_CONTROLLER_HEADER_BYTES + bodyLen);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setUint16(0, 5, true);
  dv.setUint32(2, OPCODE_OBJ_CONTROLLER >>> 0, true);
  dv.setUint32(6, flags >>> 0, true);
  dv.setInt32(10, code | 0, true);
  const targetBig = BigInt(normalizeWireNetworkId(targetId) ?? '0');
  dv.setBigInt64(14, targetBig, true);
  dv.setFloat32(22, Number.isFinite(value) ? value : 0, true);
  if (bodyLen > 0) {
    out.set(new Uint8Array(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength), OBJ_CONTROLLER_HEADER_BYTES);
  }
  return out;
}

function decodeObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(0, true) !== 5) return null;
  const r = new Reader(bytes);
  r.u16();
  r.u32();
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();

  let payload = null;
  let decoded = false;
  const cmName = Object.hasOwn(CM_NAMES_BY_CODE, code) ? CM_NAMES_BY_CODE[code] : null;
  const startPos = r.pos;

  if (code === CM_EMPTY_HOPPER) {
    const raw = decodeResourceEmptyHopper(r);
    if (r.pos !== bytes.byteLength) return null;
    payload = {
      code: CM_EMPTY_HOPPER,
      type: 'CM_clientResourceHarvesterEmptyHopper',
      ...raw,
    };
    decoded = true;
  } else if (code === CM_LISTEN) {
    payload = parseHarvesterListen(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_STOP_LISTENING) {
    payload = parseHarvesterStopListening(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_GET_RESOURCE_DATA) {
    payload = parseHarvesterGetResourceData(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_ACTIVATE) {
    payload = parseHarvesterActivate(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_DEACTIVATE) {
    payload = parseHarvesterDeactivate(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_RESOURCE_DATA) {
    payload = parseHarvesterResourceData(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_RESOURCE_SELECT) {
    payload = parseHarvesterResourceSelect(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_SURVEY) {
    payload = parseHarvesterSurvey(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else if (code === CM_EMPTY_HOPPER_RESPONSE) {
    payload = parseHarvesterEmptyHopperResponse(r);
    if (r.pos !== bytes.byteLength) return null;
    decoded = true;
  } else {
    const dispatched = parseParityControllerPayload(code, r);
    if (dispatched !== undefined && dispatched !== null) {
      if (isPlainObject(dispatched) && dispatched.decoded === true && isPlainObject(dispatched.payload)) {
        payload = {
          code,
          type: cmName ?? `CM_${code}`,
          ...dispatched.payload,
        };
        decoded = true;
      } else if (isPlainObject(dispatched) && typeof dispatched.type === 'string') {
        payload = dispatched;
        decoded = true;
      }
    } else {
      r.pos = startPos;
    }
  }

  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    name: cmName,
    target,
    value,
    decoded,
    payload,
  };
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function makeEmptyStats() {
  return {
    packetsApplied: 0,
    packetsInvalid: 0,
    unknownPackets: 0,
    messagesApplied: 0,
    messagesInvalid: 0,
    samplesRecorded: 0,
    commandsBuilt: 0,
    ticks: 0,
    rejectedInputs: 0,
  };
}

function computeObservedRatePerMin(samples) {
  if (!Array.isArray(samples) || samples.length < 2) return null;
  let totalDeltaUnits = 0;
  let totalDeltaMs = 0;
  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (!curr.active || !prev.active) continue;
    const dt = curr.timestampMs - prev.timestampMs;
    if (!Number.isFinite(dt) || dt <= 0) continue;
    const du = curr.hopperCurrent - prev.hopperCurrent;
    // Ignore hopper-empty drops or regressions when estimating extraction rate.
    if (!Number.isFinite(du) || du < 0) continue;
    if (curr.hopperMax > 0 && prev.hopperCurrent >= prev.hopperMax && du === 0) continue;
    totalDeltaUnits += du;
    totalDeltaMs += dt;
  }
  if (totalDeltaMs <= 0) return null;
  return (totalDeltaUnits / totalDeltaMs) * MINUTE_MS;
}

export function createHarvesterTelemetryRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxHarvesters = clampInt(
    options.maxHarvesters,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxHarvesters,
    1,
    HARVESTER_TELEMETRY_LIMITS.maxHarvestersCap,
  );
  const maxSamplesPerHarvester = clampInt(
    options.maxSamplesPerHarvester,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxSamplesPerHarvester,
    2,
    HARVESTER_TELEMETRY_LIMITS.maxSamplesPerHarvesterCap,
  );
  const maxResourcesPerHarvester = clampInt(
    options.maxResourcesPerHarvester,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxResourcesPerHarvester,
    1,
    HARVESTER_TELEMETRY_LIMITS.maxResourcesPerHarvesterCap,
  );
  const maxPendingRequests = clampInt(
    options.maxPendingRequests,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxPendingRequests,
    1,
    HARVESTER_TELEMETRY_LIMITS.maxPendingRequestsCap,
  );
  const maxHistoryEvents = clampInt(
    options.maxHistoryEvents,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxHistoryEvents,
    1,
    HARVESTER_TELEMETRY_LIMITS.maxHistoryEventsCap,
  );
  const maxListeners = clampInt(
    options.maxListeners,
    HARVESTER_TELEMETRY_LIMITS.defaultMaxListeners,
    1,
    HARVESTER_TELEMETRY_LIMITS.maxListenersCap,
  );
  const maxPacketBytes = clampInt(
    options.maxPacketBytes,
    HARVESTER_TELEMETRY_LIMITS.maxPacketBytes,
    64,
    HARVESTER_TELEMETRY_LIMITS.maxPacketBytes,
  );
  const lowPowerRunwayMs = toNonNegNumber(
    options.lowPowerRunwayMs,
    HARVESTER_TELEMETRY_LIMITS.defaultLowPowerRunwayMs,
  );
  const lowMaintenanceRunwayMs = toNonNegNumber(
    options.lowMaintenanceRunwayMs,
    HARVESTER_TELEMETRY_LIMITS.defaultLowMaintenanceRunwayMs,
  );
  const hopperWarnRatio = clamp(
    toFiniteNumber(options.hopperWarnRatio, HARVESTER_TELEMETRY_LIMITS.defaultHopperWarnRatio),
    0.1,
    1,
  );
  const preferObservedRate = options.preferObservedRate !== false;
  const defaultPlayerId = normalizeWireNetworkId(options.playerId) ?? '0';
  const externalClock = typeof options.clock === 'function'
    ? options.clock
    : (typeof options.now === 'function' ? options.now : null);
  const initialNowMs = toNonNegNumber(options.initialNowMs, 0);

  const activeLimits = Object.freeze({
    maxHarvesters,
    maxSamplesPerHarvester,
    maxResourcesPerHarvester,
    maxPendingRequests,
    maxHistoryEvents,
    maxListeners,
    maxPacketBytes,
    lowPowerRunwayMs,
    lowMaintenanceRunwayMs,
    hopperWarnRatio,
    preferObservedRate,
    maxRange: HARVESTER_TELEMETRY_LIMITS.maxRange,
  });

  let bazaar = new BazaarSurveyModel();
  let vendorHarvester = new VendorHarvesterModel();
  let harvesters = new Map();
  let listeningIds = new Set();
  let pendingRequests = new Map();
  let recentEvents = [];
  let selectedHarvesterId = null;
  let lastNowMs = initialNowMs;
  let sequenceId = 0;
  let stats = makeEmptyStats();
  const subscribers = new Set();

  function readEffectiveNow(explicitNow) {
    if (explicitNow !== undefined) {
      const n = toFiniteNumber(explicitNow, NaN);
      if (Number.isFinite(n) && n >= 0) return Math.max(lastNowMs, n);
    }
    if (externalClock) {
      const raw = toFiniteNumber(externalClock(), NaN);
      if (Number.isFinite(raw) && raw >= 0) return Math.max(lastNowMs, raw);
    }
    return lastNowMs;
  }

  function advanceNow(explicitNow) {
    const next = readEffectiveNow(explicitNow);
    lastNowMs = next;
    return lastNowMs;
  }

  function nextSequenceId() {
    sequenceId = (sequenceId % 255) + 1;
    return sequenceId;
  }

  function recordEvent(kind, harvesterId, detail, timestampMs) {
    pushBoundedArray(
      recentEvents,
      {
        kind: sanitizeText(kind, 48),
        harvesterId: harvesterId ? sanitizeText(harvesterId, 64) : null,
        detail: sanitizeText(detail, 128),
        timestampMs,
      },
      maxHistoryEvents,
    );
  }

  function createHarvesterRecord(id, nowMs) {
    return {
      id,
      name: `Harvester ${id}`,
      active: false,
      listening: listeningIds.has(id),
      pageOpen: false,
      resourceId: null,
      resourceName: '',
      resourceEfficiency: 0,
      resources: [],
      extractionRate: 0,
      extractionRateInstalled: 0,
      extractionRateMax: 0,
      hopperCurrent: 0,
      hopperMax: 0,
      hopperContents: [],
      power: 0,
      powerMax: 0,
      powerRate: 0,
      maintenance: 0,
      maintenanceMax: 0,
      maintenanceRate: 0,
      condition: 100,
      maxCondition: 100,
      lastUpdateMs: nowMs,
      lastTickMs: nowMs,
      samples: [],
      totalExtracted: 0,
      totalEmptied: 0,
      totalDiscarded: 0,
      totalPowerDeposited: 0,
      totalMaintenancePaid: 0,
      lastHopperResponse: null,
    };
  }

  function ensureHarvester(rawId, nowMs) {
    const id = normalizeId(rawId);
    if (!id) {
      stats.rejectedInputs += 1;
      return null;
    }
    let rec = harvesters.get(id);
    if (!rec) {
      rec = createHarvesterRecord(id, nowMs);
      if (harvesters.size >= maxHarvesters) {
        const oldestKey = harvesters.keys().next().value;
        if (oldestKey !== undefined) {
          harvesters.delete(oldestKey);
          listeningIds.delete(oldestKey);
          if (selectedHarvesterId === oldestKey) selectedHarvesterId = null;
        }
      }
      harvesters.set(id, rec);
      if (!selectedHarvesterId) selectedHarvesterId = id;
    }
    return rec;
  }

  function recordSample(rec, timestampMs) {
    const last = rec.samples.length > 0 ? rec.samples[rec.samples.length - 1] : null;
    if (last && timestampMs < last.timestampMs) return;
    if (last && timestampMs === last.timestampMs) {
      rec.samples[rec.samples.length - 1] = {
        timestampMs,
        hopperCurrent: rec.hopperCurrent,
        hopperMax: rec.hopperMax,
        power: rec.power,
        maintenance: rec.maintenance,
        extractionRate: rec.extractionRate,
        active: rec.active,
      };
      return;
    }
    pushBoundedArray(
      rec.samples,
      {
        timestampMs,
        hopperCurrent: rec.hopperCurrent,
        hopperMax: rec.hopperMax,
        power: rec.power,
        maintenance: rec.maintenance,
        extractionRate: rec.extractionRate,
        active: rec.active,
      },
      maxSamplesPerHarvester,
    );
    stats.samplesRecorded += 1;
  }

  function syncVendorHarvesterModel(rec) {
    if (!rec) return;
    vendorHarvester.updateHarvester({
      active: rec.active,
      power: rec.power,
      maintenance: rec.maintenance,
      hopperCurrent: rec.hopperCurrent,
      hopperMax: rec.hopperMax,
      extractionRate: rec.extractionRate,
      condition: rec.condition,
      maxCondition: rec.maxCondition,
      resourceKey: rec.resourceId ? toSafeModelKey(rec.resourceId, 'res_0') : null,
    });
  }

  function applyResourceList(rec, list) {
    if (!Array.isArray(list)) return;
    const next = [];
    const seen = new Set();
    const limit = Math.min(list.length, maxResourcesPerHarvester);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(list, i)) continue;
      const entry = list[i];
      if (!entry || typeof entry !== 'object') continue;
      const rid = normalizeId(entry.id ?? entry.resourceId);
      if (!rid || seen.has(rid)) continue;
      seen.add(rid);
      next.push({
        id: rid,
        name: sanitizeText(entry.name ?? entry.resourceName ?? rid, 64) || rid,
        parentName: sanitizeText(entry.parentName ?? entry.parentClassName ?? '', 64),
        efficiency: clamp(toNonNegNumber(entry.efficiency, 0), 0, 100),
      });
    }
    rec.resources = next;
    if (rec.resourceId) {
      const match = next.find((r) => r.id === rec.resourceId);
      if (match) {
        rec.resourceName = match.name;
        rec.resourceEfficiency = match.efficiency;
      }
    }
  }

  function applyHopperContents(rec, contents) {
    if (!Array.isArray(contents)) return;
    const out = [];
    const limit = Math.min(contents.length, maxResourcesPerHarvester);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(contents, i)) continue;
      const item = contents[i];
      if (!item || typeof item !== 'object') continue;
      const rid = normalizeId(item.resourceId ?? item.id);
      if (!rid) continue;
      out.push({
        resourceId: rid,
        quantity: toNonNegNumber(item.quantity ?? item.amount ?? 0, 0),
      });
    }
    rec.hopperContents = out;
  }

  function computeEstimate(rec, nowMs) {
    const observedRatePerMin = computeObservedRatePerMin(rec.samples);
    const reportedRatePerMin = rec.extractionRate;
    const effectiveRatePerMin = preferObservedRate && observedRatePerMin !== null && observedRatePerMin > 0
      ? observedRatePerMin
      : reportedRatePerMin;

    const hopperRemainingCapacity = Math.max(0, rec.hopperMax - rec.hopperCurrent);
    const hopperFillRatio = safeRatio(rec.hopperCurrent, rec.hopperMax);
    const hopperFull = rec.hopperMax > 0 && rec.hopperCurrent >= rec.hopperMax;
    const powerRatio = rec.powerMax > 0 ? safeRatio(rec.power, rec.powerMax) : (rec.power > 0 ? 1 : 0);
    const maintenanceRatio = rec.maintenanceMax > 0
      ? safeRatio(rec.maintenance, rec.maintenanceMax)
      : (rec.maintenance > 0 ? 1 : 0);
    const conditionRatio = safeRatio(rec.condition, rec.maxCondition);

    let msToHopperFull = null;
    if (hopperFull) {
      msToHopperFull = 0;
    } else if (rec.active && rec.hopperMax > 0 && effectiveRatePerMin > 0) {
      const rawMs = (hopperRemainingCapacity / effectiveRatePerMin) * MINUTE_MS;
      msToHopperFull = Number.isFinite(rawMs) ? rawMs : null;
    }

    let powerRunwayMs = null;
    if (rec.power <= 0) {
      powerRunwayMs = 0;
    } else if (rec.powerRate > 0) {
      const rawMs = (rec.power / rec.powerRate) * HOUR_MS;
      powerRunwayMs = Number.isFinite(rawMs) ? rawMs : null;
    }

    let maintenanceRunwayMs = null;
    if (rec.maintenance <= 0) {
      maintenanceRunwayMs = 0;
    } else if (rec.maintenanceRate > 0) {
      const rawMs = (rec.maintenance / rec.maintenanceRate) * HOUR_MS;
      maintenanceRunwayMs = Number.isFinite(rawMs) ? rawMs : null;
    }

    const candidates = [];
    if (rec.power <= 0) {
      candidates.push({ factor: 'depleted_power', ms: 0 });
    } else if (powerRunwayMs !== null) {
      candidates.push({ factor: 'power', ms: powerRunwayMs });
    }
    if (rec.maintenance <= 0) {
      candidates.push({ factor: 'depleted_maintenance', ms: 0 });
    } else if (maintenanceRunwayMs !== null) {
      candidates.push({ factor: 'maintenance', ms: maintenanceRunwayMs });
    }
    if (hopperFull) {
      candidates.push({ factor: 'hopper_full', ms: 0 });
    } else if (msToHopperFull !== null) {
      candidates.push({ factor: 'hopper', ms: msToHopperFull });
    }

    candidates.sort((a, b) => a.ms - b.ms);
    const earliest = candidates.length > 0 ? candidates[0] : null;
    const limitingFactor = earliest ? earliest.factor : (rec.active ? 'indefinite' : 'idle');
    const minRunwayMs = earliest ? earliest.ms : null;
    const estimatedStopMs = minRunwayMs !== null ? nowMs + minRunwayMs : null;
    const projectedHopperAtStop = minRunwayMs !== null && rec.active && effectiveRatePerMin > 0
      ? Math.min(
          rec.hopperMax > 0 ? rec.hopperMax : Number.POSITIVE_INFINITY,
          rec.hopperCurrent + (effectiveRatePerMin * (minRunwayMs / MINUTE_MS)),
        )
      : rec.hopperCurrent;

    const alerts = [];
    if (rec.power <= 0) {
      alerts.push({ code: 'power_depleted', severity: 'critical', message: 'Power depleted' });
    } else if (powerRunwayMs !== null && powerRunwayMs <= lowPowerRunwayMs) {
      alerts.push({ code: 'power_low', severity: 'warn', message: 'Power runway below threshold' });
    }
    if (rec.maintenance <= 0) {
      alerts.push({ code: 'maintenance_depleted', severity: 'critical', message: 'Maintenance depleted' });
    } else if (maintenanceRunwayMs !== null && maintenanceRunwayMs <= lowMaintenanceRunwayMs) {
      alerts.push({ code: 'maintenance_low', severity: 'warn', message: 'Maintenance runway below threshold' });
    }
    if (hopperFull) {
      alerts.push({ code: 'hopper_full', severity: 'critical', message: 'Hopper is full' });
    } else if (rec.hopperMax > 0 && hopperFillRatio >= hopperWarnRatio) {
      alerts.push({ code: 'hopper_near_full', severity: 'warn', message: 'Hopper approaching capacity' });
    }
    if (rec.maxCondition > 0 && conditionRatio <= HARVESTER_TELEMETRY_LIMITS.defaultCriticalConditionRatio) {
      alerts.push({ code: 'condition_critical', severity: 'critical', message: 'Structure condition critical' });
    } else if (rec.maxCondition > 0 && conditionRatio <= HARVESTER_TELEMETRY_LIMITS.defaultLowConditionRatio) {
      alerts.push({ code: 'condition_low', severity: 'warn', message: 'Structure condition low' });
    }

    return {
      harvesterId: rec.id,
      nowMs,
      active: rec.active,
      reportedRatePerMin,
      observedRatePerMin,
      effectiveRatePerMin,
      effectiveRatePerHour: effectiveRatePerMin * 60,
      hopperCurrent: rec.hopperCurrent,
      hopperMax: rec.hopperMax,
      hopperRemainingCapacity,
      hopperFillRatio,
      hopperFull,
      msToHopperFull,
      hoursToHopperFull: msToHopperFull !== null ? msToHopperFull / HOUR_MS : null,
      power: rec.power,
      powerMax: rec.powerMax,
      powerRatePerHour: rec.powerRate,
      powerRatio,
      powerRunwayMs,
      powerRunwayHours: powerRunwayMs !== null ? powerRunwayMs / HOUR_MS : null,
      maintenance: rec.maintenance,
      maintenanceMax: rec.maintenanceMax,
      maintenanceRatePerHour: rec.maintenanceRate,
      maintenanceRatio,
      maintenanceRunwayMs,
      maintenanceRunwayHours: maintenanceRunwayMs !== null ? maintenanceRunwayMs / HOUR_MS : null,
      conditionRatio,
      limitingFactor,
      minRunwayMs,
      estimatedStopMs,
      projectedHopperAtStop: Number.isFinite(projectedHopperAtStop) ? projectedHopperAtStop : rec.hopperCurrent,
      sampleCount: rec.samples.length,
      alerts,
    };
  }

  function applyHarvesterPatch(msg, nowMs) {
    const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target, nowMs);
    if (!rec) return false;
    const prevHopper = rec.hopperCurrent;

    if (msg.name !== undefined) {
      const clean = sanitizeText(msg.name, 64);
      if (clean) rec.name = clean;
    }
    if (msg.active !== undefined) rec.active = Boolean(msg.active);
    if (msg.listening !== undefined) {
      rec.listening = Boolean(msg.listening);
      if (rec.listening) listeningIds.add(rec.id);
      else listeningIds.delete(rec.id);
    }
    if (msg.pageOpen !== undefined) rec.pageOpen = Boolean(msg.pageOpen);
    if (msg.resourceId !== undefined) {
      const rid = normalizeId(msg.resourceId);
      if (rid) rec.resourceId = rid;
    }
    if (msg.resourceName !== undefined) {
      const rn = sanitizeText(msg.resourceName, 64);
      if (rn) rec.resourceName = rn;
    }
    if (msg.resourceEfficiency !== undefined || msg.efficiency !== undefined) {
      rec.resourceEfficiency = clamp(
        toNonNegNumber(msg.resourceEfficiency ?? msg.efficiency, rec.resourceEfficiency),
        0,
        100,
      );
    }
    if (msg.extractionRate !== undefined || msg.extractionRateCur !== undefined) {
      rec.extractionRate = toNonNegNumber(msg.extractionRate ?? msg.extractionRateCur, rec.extractionRate);
    }
    if (msg.extractionRateInstalled !== undefined) {
      rec.extractionRateInstalled = toNonNegNumber(msg.extractionRateInstalled, rec.extractionRateInstalled);
    }
    if (msg.extractionRateMax !== undefined) {
      rec.extractionRateMax = toNonNegNumber(msg.extractionRateMax, rec.extractionRateMax);
    }
    if (msg.hopperCurrent !== undefined || msg.hopperContentsCur !== undefined) {
      rec.hopperCurrent = toNonNegNumber(msg.hopperCurrent ?? msg.hopperContentsCur, rec.hopperCurrent);
    }
    if (msg.hopperMax !== undefined || msg.hopperContentsMax !== undefined) {
      rec.hopperMax = toNonNegNumber(msg.hopperMax ?? msg.hopperContentsMax, rec.hopperMax);
    }
    if (msg.power !== undefined) {
      rec.power = toNonNegNumber(msg.power, rec.power);
    }
    if (msg.powerMax !== undefined) {
      rec.powerMax = toNonNegNumber(msg.powerMax, rec.powerMax);
    }
    if (msg.powerRate !== undefined || msg.powerRatePerHour !== undefined) {
      rec.powerRate = toNonNegNumber(msg.powerRate ?? msg.powerRatePerHour, rec.powerRate);
    }
    if (msg.maintenance !== undefined) {
      rec.maintenance = toNonNegNumber(msg.maintenance, rec.maintenance);
    }
    if (msg.maintenanceMax !== undefined) {
      rec.maintenanceMax = toNonNegNumber(msg.maintenanceMax, rec.maintenanceMax);
    }
    if (msg.maintenanceRate !== undefined || msg.maintenanceRatePerHour !== undefined) {
      rec.maintenanceRate = toNonNegNumber(
        msg.maintenanceRate ?? msg.maintenanceRatePerHour,
        rec.maintenanceRate,
      );
    }
    if (msg.condition !== undefined) {
      rec.condition = toNonNegNumber(msg.condition, rec.condition);
    }
    if (msg.maxCondition !== undefined) {
      const nextMax = toNonNegNumber(msg.maxCondition, NaN);
      if (Number.isFinite(nextMax) && nextMax > 0) rec.maxCondition = nextMax;
    }
    if (Array.isArray(msg.resources)) {
      applyResourceList(rec, msg.resources);
    }
    if (Array.isArray(msg.hopperContents)) {
      applyHopperContents(rec, msg.hopperContents);
    }

    if (rec.hopperCurrent > prevHopper) {
      rec.totalExtracted += rec.hopperCurrent - prevHopper;
    }
    const sampleTs = msg.timestampMs !== undefined
      ? Math.max(rec.lastUpdateMs, toNonNegNumber(msg.timestampMs, nowMs))
      : nowMs;
    rec.lastUpdateMs = sampleTs;
    if (msg.power !== undefined || msg.maintenance !== undefined) {
      rec.lastTickMs = Math.max(rec.lastTickMs, sampleTs);
    }
    if (sampleTs > lastNowMs) lastNowMs = sampleTs;
    recordSample(rec, sampleTs);
    if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
    return true;
  }

  function applyInsoObjectMessage(msg, nowMs) {
    const isInso = msg.objectType === 'INSO' || msg.wireTag === OBJECT_TAGS.INSO;
    if (!isInso) return false;
    const rec = ensureHarvester(msg.target ?? msg.objectId ?? msg.id, nowMs);
    if (!rec) return false;
    const prevHopper = rec.hopperCurrent;

    const applyField = (name, val) => {
      if (isForbiddenKey(name)) return;
      switch (name) {
        case 'activated':
          rec.active = Boolean(val);
          break;
        case 'active':
          rec.active = Boolean(val);
          break;
        case 'power':
          rec.power = toNonNegNumber(val, rec.power);
          break;
        case 'powerRate':
          rec.powerRate = toNonNegNumber(val, rec.powerRate);
          break;
        case 'extractionRateMax':
          rec.extractionRateMax = toNonNegNumber(val, rec.extractionRateMax);
          break;
        case 'extractionRateCur':
          rec.extractionRate = toNonNegNumber(val, rec.extractionRate);
          break;
        case 'extractionRateInstalled':
          rec.extractionRateInstalled = toNonNegNumber(val, rec.extractionRateInstalled);
          break;
        case 'hopperContentsCur':
          rec.hopperCurrent = toNonNegNumber(val, rec.hopperCurrent);
          break;
        case 'hopperContentsMax':
          rec.hopperMax = toNonNegNumber(val, rec.hopperMax);
          break;
        case 'hopperContents':
          if (Array.isArray(val)) applyHopperContents(rec, val);
          break;
        case 'condition':
          rec.condition = toNonNegNumber(val, rec.condition);
          break;
        case 'maxHitPoints': {
          const hp = toNonNegNumber(val, NaN);
          if (Number.isFinite(hp) && hp > 0) rec.maxCondition = hp;
          break;
        }
        case 'damageTaken': {
          const dmg = toNonNegNumber(val, 0);
          if (rec.maxCondition > 0) rec.condition = Math.max(0, rec.maxCondition - dmg);
          break;
        }
        case 'objectName': {
          const clean = sanitizeText(val, 64);
          if (clean) rec.name = clean;
          break;
        }
        case 'resourcePoolId': {
          const rid = normalizeId(val);
          if (rid && rid !== '0') rec.resourceId = rid;
          break;
        }
        default:
          break;
      }
    };

    if ((msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') && msg.fields && typeof msg.fields === 'object') {
      const keys = Object.keys(msg.fields);
      if (Object.hasOwn(msg.fields, 'maxHitPoints')) {
        applyField('maxHitPoints', msg.fields.maxHitPoints);
      }
      for (let i = 0; i < keys.length; i += 1) {
        if (keys[i] === 'maxHitPoints') continue;
        applyField(keys[i], msg.fields[keys[i]]);
      }
    } else if (msg.type === 'DeltasMessage' && Array.isArray(msg.updates)) {
      for (let i = 0; i < msg.updates.length; i += 1) {
        const u = msg.updates[i];
        if (u && typeof u.name === 'string') {
          applyField(u.name, u.value);
        }
      }
    } else {
      return false;
    }

    const hasFuelSync = ((msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') && msg.fields && Object.hasOwn(msg.fields, 'power'))
      || (msg.type === 'DeltasMessage' && Array.isArray(msg.updates) && msg.updates.some((u) => u && u.name === 'power'));
    if (rec.hopperCurrent > prevHopper) {
      rec.totalExtracted += rec.hopperCurrent - prevHopper;
    }
    rec.lastUpdateMs = nowMs;
    if (hasFuelSync) {
      rec.lastTickMs = Math.max(rec.lastTickMs, nowMs);
    }
    recordSample(rec, nowMs);
    if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
    recordEvent('inso_sync', rec.id, `INSO ${msg.type}`, nowMs);
    return true;
  }

  function applySingleMessage(msg, nowMs) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;
    if (isForbiddenKey(msg.type)) return false;

    switch (msg.type) {
      case 'ObjControllerMessage':
        if (msg.decoded && msg.payload) {
          const inner = (
            msg.payload.type === 'CM_clientResourceHarvesterEmptyHopperResponse'
            && msg.payload.harvesterId === undefined
            && msg.payload.id === undefined
            && msg.payload.target === undefined
            && msg.target !== undefined
          )
            ? { ...msg.payload, target: msg.target }
            : msg.payload;
          return applySingleMessage(inner, nowMs);
        }
        return false;

      case 'ResourceHarvesterActivatePageMessage::MESSAGE_TYPE': {
        const id = normalizeId(msg.harvesterId);
        if (!id) {
          stats.rejectedInputs += 1;
          return false;
        }
        bazaar.apply({
          type: 'ResourceHarvesterActivatePageMessage::MESSAGE_TYPE',
          harvesterId: id,
        });
        const rec = ensureHarvester(id, nowMs);
        if (!rec) return false;
        rec.pageOpen = true;
        selectedHarvesterId = rec.id;
        syncVendorHarvesterModel(rec);
        recordEvent('page_open', rec.id, 'Harvester page activated', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterActivate': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target, nowMs);
        if (!rec) return false;
        rec.active = true;
        rec.lastUpdateMs = nowMs;
        recordSample(rec, nowMs);
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent('activate', rec.id, 'Harvester activated', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterDeactivate': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target, nowMs);
        if (!rec) return false;
        rec.active = false;
        rec.lastUpdateMs = nowMs;
        recordSample(rec, nowMs);
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent('deactivate', rec.id, 'Harvester deactivated', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterListen': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target, nowMs);
        if (!rec) return false;
        rec.listening = true;
        listeningIds.add(rec.id);
        recordEvent('listen', rec.id, 'Subscribed to harvester telemetry (CM 231)', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterStopListening': {
        const id = normalizeId(msg.id ?? msg.harvesterId ?? msg.target);
        if (!id) {
          stats.rejectedInputs += 1;
          return false;
        }
        listeningIds.delete(id);
        const rec = harvesters.get(id);
        if (rec) {
          rec.listening = false;
          recordEvent('stop_listening', id, 'Unsubscribed from telemetry (CM 232)', nowMs);
          return true;
        }
        return true;
      }

      case 'CM_clientResourceHarvesterGetResourceData': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target, nowMs);
        if (!rec) return false;
        recordEvent('get_resource_data', rec.id, 'Requested resource data (CM 233)', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterResourceData': {
        const rec = ensureHarvester(msg.harvesterId ?? msg.id, nowMs);
        if (!rec) return false;
        applyResourceList(rec, msg.resources);
        rec.lastUpdateMs = nowMs;
        recordEvent('resource_data', rec.id, `Updated ${rec.resources.length} resource(s) (CM 234)`, nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterResourceSelect': {
        const rec = ensureHarvester(msg.firstId ?? msg.first ?? msg.harvesterId, nowMs);
        if (!rec) return false;
        const rid = normalizeId(msg.secondId ?? msg.second ?? msg.resourceId);
        if (!rid) {
          stats.rejectedInputs += 1;
          return false;
        }
        rec.resourceId = rid;
        const match = rec.resources.find((r) => r.id === rid);
        if (match) {
          rec.resourceName = match.name;
          rec.resourceEfficiency = match.efficiency;
        } else {
          rec.resourceName = sanitizeText(rid, 64);
        }
        rec.lastUpdateMs = nowMs;
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent('resource_select', rec.id, `Selected resource ${rec.resourceName} (CM 235)`, nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterSurvey': {
        const rec = ensureHarvester(msg.firstId ?? msg.first ?? msg.harvesterId, nowMs);
        if (!rec) return false;
        recordEvent('survey', rec.id, 'Survey request (CM 236)', nowMs);
        return true;
      }

      case 'CM_clientResourceHarvesterEmptyHopper': {
        const id = normalizeId(msg.harvesterId ?? msg.id);
        if (!id) {
          stats.rejectedInputs += 1;
          return false;
        }
        const rec = ensureHarvester(id, nowMs);
        if (!rec) return false;
        const seq = toNonNegInt(msg.sequenceId, 0, 255);
        const amount = toNonNegInt(msg.amount, 0, HARVESTER_TELEMETRY_LIMITS.maxHopperAmountInt32);
        const discard = Boolean(msg.discard);
        const resourceId = normalizeId(msg.resourceId) ?? rec.resourceId ?? '0';
        const playerId = normalizeId(msg.playerId ?? msg.destId) ?? defaultPlayerId;
        const pendingKey = `${rec.id}:${seq}`;
        setBoundedMap(
          pendingRequests,
          pendingKey,
          {
            sequenceId: seq,
            harvesterId: rec.id,
            resourceId,
            playerId,
            destId: playerId,
            amount,
            discard,
            requestedAtMs: nowMs,
          },
          maxPendingRequests,
        );
        recordEvent(
          discard ? 'discard_request' : 'empty_request',
          rec.id,
          `${discard ? 'Discard' : 'Empty'} ${amount} units (CM 237 seq ${seq})`,
          nowMs,
        );
        return true;
      }

      case 'CM_clientResourceHarvesterEmptyHopperResponse': {
        const seq = toNonNegInt(msg.sequenceId, 0, 255);
        const explicitHarvesterId = normalizeId(msg.harvesterId ?? msg.id ?? msg.target);
        let pendingKey = null;
        let pending = null;
        if (explicitHarvesterId) {
          const candidateKey = `${explicitHarvesterId}:${seq}`;
          if (pendingRequests.has(candidateKey)) {
            pendingKey = candidateKey;
            pending = pendingRequests.get(candidateKey);
          }
        } else {
          if (selectedHarvesterId) {
            const selKey = `${selectedHarvesterId}:${seq}`;
            if (pendingRequests.has(selKey)) {
              pendingKey = selKey;
              pending = pendingRequests.get(selKey);
            }
          }
          if (!pending) {
            for (const [k, v] of pendingRequests.entries()) {
              if (v.sequenceId === seq) {
                pendingKey = k;
                pending = v;
                break;
              }
            }
          }
        }
        if (pendingKey && pending) pendingRequests.delete(pendingKey);
        const targetId = pending?.harvesterId ?? explicitHarvesterId ?? selectedHarvesterId ?? (harvesters.size > 0 ? harvesters.keys().next().value : null);
        if (!targetId || !harvesters.has(targetId)) return false;
        const rec = harvesters.get(targetId);
        const success = Boolean(msg.success);
        rec.lastHopperResponse = {
          requestId: toNonNegInt(msg.requestId, 0),
          success,
          sequenceId: seq,
          discard: Boolean(pending?.discard),
          amount: pending ? pending.amount : 0,
          atMs: nowMs,
        };
        if (success && pending) {
          const removed = pending.amount > 0
            ? Math.min(rec.hopperCurrent, pending.amount)
            : 0;
          rec.hopperCurrent = Math.max(0, rec.hopperCurrent - removed);
          if (pending.discard) rec.totalDiscarded += removed;
          else rec.totalEmptied += removed;
          recordSample(rec, nowMs);
        }
        rec.lastUpdateMs = nowMs;
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent(
          success ? 'empty_response_ok' : 'empty_response_fail',
          rec.id,
          `Hopper response ${success ? 'ok' : 'failed'} (CM 238 seq ${seq})`,
          nowMs,
        );
        return true;
      }

      case 'BaselinesMessage':
      case 'DeltasMessage':
        return applyInsoObjectMessage(msg, nowMs);

      case 'HarvesterStatus':
      case 'HarvesterTelemetry':
      case 'HarvesterUpdate':
        return applyHarvesterPatch(msg, nowMs);

      case 'HarvesterPowerDeposit':
      case 'PowerDeposit': {
        const rec = ensureHarvester(msg.harvesterId ?? msg.id, nowMs);
        if (!rec) return false;
        const units = toPositiveSafeInt(msg.units ?? msg.amount, HARVESTER_TELEMETRY_LIMITS.maxPowerDeposit);
        if (units === null) {
          stats.rejectedInputs += 1;
          return false;
        }
        const beforePower = rec.power;
        rec.power = rec.powerMax > 0 ? Math.min(rec.powerMax, rec.power + units) : rec.power + units;
        const appliedPower = Math.max(0, rec.power - beforePower);
        rec.totalPowerDeposited += appliedPower;
        rec.lastUpdateMs = nowMs;
        recordSample(rec, nowMs);
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent('power_deposit', rec.id, `Deposited ${units} power`, nowMs);
        return true;
      }

      case 'HarvesterMaintenancePayment':
      case 'MaintenancePayment': {
        const rec = ensureHarvester(msg.harvesterId ?? msg.id, nowMs);
        if (!rec) return false;
        const credits = toPositiveSafeInt(
          msg.credits ?? msg.amount,
          HARVESTER_TELEMETRY_LIMITS.maxMaintenanceDeposit,
        );
        if (credits === null) {
          stats.rejectedInputs += 1;
          return false;
        }
        const beforeMaintenance = rec.maintenance;
        rec.maintenance = rec.maintenanceMax > 0
          ? Math.min(rec.maintenanceMax, rec.maintenance + credits)
          : rec.maintenance + credits;
        const appliedMaintenance = Math.max(0, rec.maintenance - beforeMaintenance);
        rec.totalMaintenancePaid += appliedMaintenance;
        rec.lastUpdateMs = nowMs;
        recordSample(rec, nowMs);
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        recordEvent('maintenance_paid', rec.id, `Paid ${credits} credits maintenance`, nowMs);
        return true;
      }

      default:
        return false;
    }
  }

  function buildHarvesterView(rec, nowMs) {
    const estimate = computeEstimate(rec, nowMs);
    return {
      id: rec.id,
      name: rec.name,
      active: rec.active,
      listening: rec.listening,
      pageOpen: rec.pageOpen,
      resourceId: rec.resourceId,
      resourceName: rec.resourceName,
      resourceEfficiency: rec.resourceEfficiency,
      resources: rec.resources.map((r) => ({ ...r })),
      extractionRate: rec.extractionRate,
      extractionRateInstalled: rec.extractionRateInstalled,
      extractionRateMax: rec.extractionRateMax,
      observedRatePerMin: estimate.observedRatePerMin,
      effectiveRatePerMin: estimate.effectiveRatePerMin,
      effectiveRatePerHour: estimate.effectiveRatePerHour,
      hopperCurrent: rec.hopperCurrent,
      hopperMax: rec.hopperMax,
      hopperFillRatio: estimate.hopperFillRatio,
      hopperFull: estimate.hopperFull,
      hopperContents: rec.hopperContents.map((c) => ({ ...c })),
      power: rec.power,
      powerMax: rec.powerMax,
      powerRate: rec.powerRate,
      powerRatio: estimate.powerRatio,
      maintenance: rec.maintenance,
      maintenanceMax: rec.maintenanceMax,
      maintenanceRate: rec.maintenanceRate,
      maintenanceRatio: estimate.maintenanceRatio,
      condition: rec.condition,
      maxCondition: rec.maxCondition,
      conditionRatio: estimate.conditionRatio,
      totalExtracted: rec.totalExtracted,
      totalEmptied: rec.totalEmptied,
      totalDiscarded: rec.totalDiscarded,
      totalPowerDeposited: rec.totalPowerDeposited,
      totalMaintenancePaid: rec.totalMaintenancePaid,
      lastUpdateMs: rec.lastUpdateMs,
      lastHopperResponse: rec.lastHopperResponse ? { ...rec.lastHopperResponse } : null,
      samples: rec.samples.map((s) => ({ ...s })),
      estimate,
    };
  }

  function getSnapshot(nowMs) {
    const effectiveNow = readEffectiveNow(nowMs);
    const list = [...harvesters.values()]
      .sort((a, b) => compareText(a.id, b.id))
      .map((rec) => buildHarvesterView(rec, effectiveNow));

    const selected = selectedHarvesterId
      ? (list.find((h) => h.id === selectedHarvesterId) ?? null)
      : null;

    let activeCount = 0;
    let hopperFullCount = 0;
    let lowPowerCount = 0;
    let lowMaintenanceCount = 0;
    let totalExtractionRatePerMin = 0;
    let totalPowerRatePerHour = 0;
    let totalMaintenanceRatePerHour = 0;
    let totalHopperCurrent = 0;
    let totalHopperMax = 0;
    const allAlerts = [];

    for (let i = 0; i < list.length; i += 1) {
      const h = list[i];
      if (h.active) {
        activeCount += 1;
        totalExtractionRatePerMin += h.estimate.effectiveRatePerMin;
        totalPowerRatePerHour += h.powerRate;
        totalMaintenanceRatePerHour += h.maintenanceRate;
      }
      if (h.hopperFull) hopperFullCount += 1;
      totalHopperCurrent += h.hopperCurrent;
      totalHopperMax += h.hopperMax;
      for (let j = 0; j < h.estimate.alerts.length; j += 1) {
        const a = h.estimate.alerts[j];
        if (a.code === 'power_low' || a.code === 'power_depleted') lowPowerCount += 1;
        if (a.code === 'maintenance_low' || a.code === 'maintenance_depleted') lowMaintenanceCount += 1;
        allAlerts.push({
          harvesterId: h.id,
          harvesterName: h.name,
          code: a.code,
          severity: a.severity,
          message: a.message,
        });
      }
    }

    const pendingList = [...pendingRequests.values()].map((p) => ({ ...p }));
    const sortedListening = [...listeningIds].sort(compareText);

    return deepFreeze({
      nowMs: effectiveNow,
      selectedHarvesterId: selected ? selected.id : null,
      selected,
      harvesters: list,
      summary: {
        harvesterCount: list.length,
        activeCount,
        listeningCount: sortedListening.length,
        hopperFullCount,
        lowPowerCount,
        lowMaintenanceCount,
        totalExtractionRatePerMin,
        totalPowerRatePerHour,
        totalMaintenanceRatePerHour,
        totalHopperCurrent,
        totalHopperMax,
        aggregateHopperRatio: safeRatio(totalHopperCurrent, totalHopperMax),
        alertCount: allAlerts.length,
      },
      alerts: allAlerts,
      pendingRequests: pendingList,
      recentEvents: recentEvents.map((e) => ({ ...e })),
      listeningIds: sortedListening,
      harvesterPage: bazaar.getHarvesterPage(),
      harvesterPageId: bazaar.getHarvesterPage()?.harvesterId ?? null,
      vendorModelSnapshot: vendorHarvester.getHarvesterSnapshot(),
      stats: { ...stats },
      limits: activeLimits,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes, maxPacketBytes);
    if (!viewBytes) {
      stats.packetsInvalid += 1;
      return false;
    }
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const cmd = dv.getUint32(2, true);
    let parsed = null;
    try {
      if (cmd === OPCODE_OBJ_CONTROLLER) {
        parsed = decodeObjControllerEnvelope(viewBytes);
        if (!parsed) {
          stats.packetsInvalid += 1;
          return false;
        }
      } else if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        parsed = parseParityObjectMessage(viewBytes);
      } else if (cmd === opcode('ResourceHarvesterActivatePageMessage::MESSAGE_TYPE')) {
        parsed = parseResourceHarvesterActivatePageMessage(viewBytes);
      } else {
        parsed = parseParityMessage(viewBytes);
      }
    } catch {
      stats.packetsInvalid += 1;
      return false;
    }

    if (!parsed) {
      stats.unknownPackets += 1;
      return false;
    }
    const nowMs = readEffectiveNow();
    const handled = applySingleMessage(parsed, nowMs);
    if (!handled) {
      stats.unknownPackets += 1;
      return false;
    }
    stats.packetsApplied += 1;
    stats.messagesApplied += 1;
    notify();
    return true;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      stats.messagesInvalid += 1;
      return false;
    }
    const nowMs = readEffectiveNow(msg.timestampMs);
    const handled = applySingleMessage(msg, nowMs);
    if (!handled) {
      stats.messagesInvalid += 1;
      return false;
    }
    stats.messagesApplied += 1;
    notify();
    return true;
  }

  function selectHarvester(id) {
    const safeId = normalizeId(id);
    if (!safeId) {
      stats.rejectedInputs += 1;
      return fail('invalid_harvester_id', 'Invalid harvester id.');
    }
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');

    const nowMs = readEffectiveNow();
    const previousId = selectedHarvesterId;
    const packets = [];
    let stopListeningPacket = null;
    let listenPacket = null;
    let getResourceDataPacket = null;

    if (previousId && previousId !== safeId) {
      const prevRec = harvesters.get(previousId);
      if (prevRec) prevRec.listening = false;
      listeningIds.delete(previousId);
      const prevWireId = normalizeWireNetworkId(previousId);
      if (prevWireId) {
        const stopBody = copyToUint8Array(encodeHarvesterStopListening({ id: prevWireId }));
        stopListeningPacket = wrapObjControllerPacket(CM_STOP_LISTENING, prevWireId, stopBody);
        packets.push({
          code: CM_STOP_LISTENING,
          type: 'CM_clientResourceHarvesterStopListening',
          harvesterId: previousId,
          packet: stopListeningPacket,
        });
      }
      recordEvent('stop_listening', previousId, 'Stopped telemetry listening (CM 232)', nowMs);
    }

    selectedHarvesterId = safeId;
    rec.listening = true;
    listeningIds.add(safeId);
    syncVendorHarvesterModel(rec);

    const wireId = normalizeWireNetworkId(safeId);
    if (wireId) {
      const listenBody = copyToUint8Array(encodeHarvesterListen({ id: wireId }));
      listenPacket = wrapObjControllerPacket(CM_LISTEN, wireId, listenBody);
      packets.push({
        code: CM_LISTEN,
        type: 'CM_clientResourceHarvesterListen',
        harvesterId: safeId,
        packet: listenPacket,
      });

      const getDataBody = copyToUint8Array(encodeHarvesterGetResourceData({ id: wireId }));
      getResourceDataPacket = wrapObjControllerPacket(CM_GET_RESOURCE_DATA, wireId, getDataBody);
      packets.push({
        code: CM_GET_RESOURCE_DATA,
        type: 'CM_clientResourceHarvesterGetResourceData',
        harvesterId: safeId,
        packet: getResourceDataPacket,
      });
    }

    recordEvent('listen', safeId, 'Started telemetry listening (CM 231/233)', nowMs);
    stats.commandsBuilt += packets.length;
    notify();

    return Object.freeze({
      ok: true,
      harvesterId: safeId,
      previousHarvesterId: previousId,
      listenCode: CM_LISTEN,
      listenPacket,
      stopListeningCode: stopListeningPacket ? CM_STOP_LISTENING : null,
      stopListeningPacket,
      getResourceDataCode: CM_GET_RESOURCE_DATA,
      getResourceDataPacket,
      packets: Object.freeze(packets.map((p) => Object.freeze(p))),
    });
  }

  function buildHopperControl(id, destId, discard) {
    const safeId = normalizeId(id);
    if (!safeId) {
      stats.rejectedInputs += 1;
      return fail('invalid_harvester_id', 'Invalid harvester id.');
    }
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');

    const wireHarvesterId = normalizeWireNetworkId(safeId);
    if (!wireHarvesterId) {
      stats.rejectedInputs += 1;
      return fail('invalid_network_id', 'Harvester id must be a canonical int64 network id.');
    }

    if (rec.hopperCurrent <= 0) {
      return fail('hopper_empty', 'Hopper is empty.', { harvesterId: safeId });
    }

    const rawDest = destId !== undefined && destId !== null && destId !== '' ? destId : defaultPlayerId;
    const wireDestId = normalizeWireNetworkId(rawDest);
    if (!wireDestId) {
      stats.rejectedInputs += 1;
      return fail('invalid_destination_id', 'Destination id must be a canonical int64 network id.');
    }

    const candidateRes = rec.resourceId ?? (rec.hopperContents[0]?.resourceId ?? '0');
    const wireResourceId = normalizeWireNetworkId(candidateRes) ?? '0';
    const amount = Math.min(
      HARVESTER_TELEMETRY_LIMITS.maxHopperAmountInt32,
      Math.max(1, Math.floor(rec.hopperCurrent)),
    );
    const seq = nextSequenceId();
    const msgPayload = {
      playerId: wireDestId,
      harvesterId: wireHarvesterId,
      resourceId: wireResourceId,
      amount,
      discard: Boolean(discard),
      sequenceId: seq,
    };
    const encodedBody = copyToUint8Array(encodeResourceEmptyHopper(msgPayload));
    const packet = wrapObjControllerPacket(CM_EMPTY_HOPPER, wireHarvesterId, encodedBody);
    const nowMs = readEffectiveNow();

    setBoundedMap(
      pendingRequests,
      `${safeId}:${seq}`,
      {
        sequenceId: seq,
        harvesterId: safeId,
        resourceId: wireResourceId,
        playerId: wireDestId,
        destId: wireDestId,
        amount,
        discard: Boolean(discard),
        requestedAtMs: nowMs,
      },
      maxPendingRequests,
    );
    stats.commandsBuilt += 1;
    recordEvent(
      discard ? 'build_discard' : 'build_empty',
      safeId,
      `Built CM 237 ${discard ? 'discard' : 'empty'} for ${amount} units (seq ${seq})`,
      nowMs,
    );
    notify();

    return Object.freeze({
      ok: true,
      action: discard ? 'discard_hopper' : 'empty_hopper',
      code: CM_EMPTY_HOPPER,
      type: 'CM_clientResourceHarvesterEmptyHopper',
      harvesterId: safeId,
      destId: wireDestId,
      playerId: wireDestId,
      resourceId: wireResourceId,
      amount,
      discard: Boolean(discard),
      sequenceId: seq,
      payload: Object.freeze({ ...msgPayload }),
      packet,
    });
  }

  function buildEmptyHopper(id, destId) {
    return buildHopperControl(id, destId, false);
  }

  function buildDiscardHopper(id) {
    return buildHopperControl(id, defaultPlayerId, true);
  }

  function buildDepositPower(id, units) {
    const safeId = normalizeId(id);
    if (!safeId) {
      stats.rejectedInputs += 1;
      return fail('invalid_harvester_id', 'Invalid harvester id.');
    }
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');

    const cleanUnits = toPositiveSafeInt(units, HARVESTER_TELEMETRY_LIMITS.maxPowerDeposit);
    if (cleanUnits === null) {
      stats.rejectedInputs += 1;
      return fail('invalid_power_amount', 'Power deposit must be a positive safe integer.');
    }

    const projectedPower = rec.powerMax > 0
      ? Math.min(rec.powerMax, rec.power + cleanUnits)
      : rec.power + cleanUnits;
    const rawPowerRunwayMs = rec.powerRate > 0 ? (projectedPower / rec.powerRate) * HOUR_MS : null;
    const projectedPowerRunwayMs = Number.isFinite(rawPowerRunwayMs) ? rawPowerRunwayMs : null;
    const nowMs = readEffectiveNow();

    stats.commandsBuilt += 1;
    recordEvent('build_power', safeId, `Prepared deposit of ${cleanUnits} power`, nowMs);
    notify();

    return deepFreeze({
      ok: true,
      action: 'deposit_power',
      command: 'depositPower',
      harvesterId: safeId,
      units: cleanUnits,
      currentPower: rec.power,
      projectedPower,
      projectedPowerRunwayMs,
      projectedPowerRunwayHours: projectedPowerRunwayMs !== null ? projectedPowerRunwayMs / HOUR_MS : null,
      wireCodec: null,
      packet: null,
    });
  }

  function buildPayMaintenance(id, credits) {
    const safeId = normalizeId(id);
    if (!safeId) {
      stats.rejectedInputs += 1;
      return fail('invalid_harvester_id', 'Invalid harvester id.');
    }
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');

    const cleanCredits = toPositiveSafeInt(credits, HARVESTER_TELEMETRY_LIMITS.maxMaintenanceDeposit);
    if (cleanCredits === null) {
      stats.rejectedInputs += 1;
      return fail('invalid_maintenance_amount', 'Maintenance payment must be a positive safe integer.');
    }

    const projectedMaintenance = rec.maintenanceMax > 0
      ? Math.min(rec.maintenanceMax, rec.maintenance + cleanCredits)
      : rec.maintenance + cleanCredits;
    const rawMaintenanceRunwayMs = rec.maintenanceRate > 0
      ? (projectedMaintenance / rec.maintenanceRate) * HOUR_MS
      : null;
    const projectedMaintenanceRunwayMs = Number.isFinite(rawMaintenanceRunwayMs)
      ? rawMaintenanceRunwayMs
      : null;
    const nowMs = readEffectiveNow();

    stats.commandsBuilt += 1;
    recordEvent('build_maintenance', safeId, `Prepared maintenance payment of ${cleanCredits} credits`, nowMs);
    notify();

    return deepFreeze({
      ok: true,
      action: 'pay_maintenance',
      command: 'payMaintenance',
      harvesterId: safeId,
      credits: cleanCredits,
      currentMaintenance: rec.maintenance,
      projectedMaintenance,
      projectedMaintenanceRunwayMs,
      projectedMaintenanceRunwayHours: projectedMaintenanceRunwayMs !== null
        ? projectedMaintenanceRunwayMs / HOUR_MS
        : null,
      wireCodec: null,
      packet: null,
    });
  }

  function estimateDepletion(id, nowMs) {
    const safeId = normalizeId(id);
    if (!safeId) return null;
    const rec = harvesters.get(safeId);
    if (!rec) return null;
    return deepFreeze(computeEstimate(rec, readEffectiveNow(nowMs)));
  }

  function tick(nowMs) {
    const effectiveNow = advanceNow(nowMs);
    stats.ticks += 1;
    let updated = 0;

    for (const rec of harvesters.values()) {
      const dtMs = effectiveNow - rec.lastTickMs;
      if (!Number.isFinite(dtMs) || dtMs <= 0) continue;
      rec.lastTickMs = effectiveNow;

      if (!rec.active) continue;
      updated += 1;

      // Consume power and maintenance over the elapsed interval.
      const powerBurn = rec.powerRate > 0 ? rec.powerRate * (dtMs / HOUR_MS) : 0;
      const maintBurn = rec.maintenanceRate > 0 ? rec.maintenanceRate * (dtMs / HOUR_MS) : 0;

      // Limit extraction to the time both power and maintenance remain available.
      let activeFraction = 1;
      if (powerBurn > 0 && rec.power < powerBurn) {
        activeFraction = Math.min(activeFraction, rec.power / powerBurn);
      }
      if (maintBurn > 0 && rec.maintenance < maintBurn) {
        activeFraction = Math.min(activeFraction, rec.maintenance / maintBurn);
      }
      activeFraction = clamp(activeFraction, 0, 1);

      rec.power = Math.max(0, rec.power - powerBurn);
      rec.maintenance = Math.max(0, rec.maintenance - maintBurn);

      if (rec.extractionRate > 0 && activeFraction > 0) {
        const produced = rec.extractionRate * ((dtMs * activeFraction) / MINUTE_MS);
        const space = rec.hopperMax > 0 ? Math.max(0, rec.hopperMax - rec.hopperCurrent) : produced;
        const added = Math.min(produced, space);
        if (added > 0) {
          rec.hopperCurrent += added;
          rec.totalExtracted += added;
        }
      }

      if (rec.power <= 0) {
        rec.active = false;
        recordEvent('power_depleted', rec.id, 'Harvester shut down: power depleted', effectiveNow);
      } else if (rec.maintenance <= 0) {
        rec.active = false;
        recordEvent('maintenance_depleted', rec.id, 'Harvester shut down: maintenance depleted', effectiveNow);
      } else if (rec.hopperMax > 0 && rec.hopperCurrent >= rec.hopperMax) {
        recordEvent('hopper_full', rec.id, 'Hopper reached maximum capacity', effectiveNow);
      }

      recordSample(rec, effectiveNow);
      if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
    }

    if (updated > 0 || stats.ticks > 0) {
      notify();
    }
    return getSnapshot(effectiveNow);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxListeners) {
      return () => {};
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    bazaar = new BazaarSurveyModel();
    vendorHarvester = new VendorHarvesterModel();
    harvesters = new Map();
    listeningIds = new Set();
    pendingRequests = new Map();
    recentEvents = [];
    selectedHarvesterId = null;
    lastNowMs = initialNowMs;
    sequenceId = 0;
    stats = makeEmptyStats();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectHarvester,
    buildDiscardHopper,
    buildEmptyHopper,
    buildDepositPower,
    buildPayMaintenance,
    estimateDepletion,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Re-export wired codecs for direct verification & round-trip helpers.
export {
  encodeHarvesterActivate,
  encodeHarvesterDeactivate,
  encodeHarvesterListen,
  encodeHarvesterStopListening,
  encodeHarvesterGetResourceData,
  encodeResourceEmptyHopper,
  decodeResourceEmptyHopper,
  parseHarvesterListen,
  parseHarvesterStopListening,
  parseHarvesterGetResourceData,
};

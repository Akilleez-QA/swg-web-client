// Live Mission Terminal & ClientMissionObject (MISO / OSIM) runtime.
// Wires all 11 mission CM_* codecs (245-252, 255-256, 322), MISO baseline/delta
// schemas, PopulateMissionBrowserMessage, and MissionBrowserModel into a reactive
// session with immutable frozen snapshots.
//
// Pure ESM: zero node:* imports, zero Buffer usage, zero DOM globals, zero host paths.
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  decodeMissionDetailsRequest,
  decodeMissionListRequest,
  encodeMissionDetailsRequest,
  encodeMissionListRequest,
} from './controller-messages.js';
import {
  encodeMissionCreateRequest,
  parseMissionCreateRequest,
  parseMissionDetailsResponse,
  parseMissionListResponse,
} from './controller-wave2.js';
import {
  encodeMissionAbort,
  encodeMissionAcceptRequest,
  parseMissionAbort,
  parseMissionAcceptRequest,
  parseMissionAcceptResponse,
} from './controller-wave3.js';
import {
  encodeMissionRemoveRequest,
  parseMissionCreateResponse,
  parseMissionRemoveRequest,
  parseMissionRemoveResponse,
} from './controller-wave4.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
} from './object-baselines.js';
import {
  EXT_OBJECT_SCHEMAS,
  parseExtObjectMessage,
} from './object-baselines-ext.js';
import {
  parsePopulateMissionBrowserMessage,
} from './galaxy-messages.js';
import {
  MissionBrowserModel,
  SWG_MISSION_TYPES,
} from './ui-mediators-wave2.js';

// Pure JS Crc::calculate (SWG opcode CRC32, matches lib/login.js opcode() without Buffer).
function crcCalculate(name) {
  let crc = -1;
  for (let i = 0; i < name.length; i += 1) {
    const byte = name.charCodeAt(i) & 0xff;
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
    }
  }
  return ~crc >>> 0;
}

const OPCODE_POPULATE_MISSION_BROWSER = crcCalculate('PopulateMissionBrowserMessage');
const OPCODE_BASELINES = crcCalculate('BaselinesMessage');
const OPCODE_DELTAS = crcCalculate('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const MAX_PACKET_BYTES = 1048576; // 1 MiB safety cap
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

export const MISSION_OBJECT_WIRE_TAG = OBJECT_TAGS.MISO; // 'OSIM'
export const MISSION_HAS_EXT_SCHEMA = Boolean(
  EXT_OBJECT_SCHEMAS && Object.hasOwn(EXT_OBJECT_SCHEMAS, OBJECT_TAGS.MISO),
);

export const MISSION_TERMINAL_TYPES = Object.freeze([
  'destroy',
  'deliver',
  'bounty',
  'crafting',
  'entertainer',
  'survey',
  'recon',
]);

export const MISSION_CM_CODES = Object.freeze({
  CM_missionListRequest: CM_CODES.CM_missionListRequest, // 245
  CM_missionListResponse: CM_CODES.CM_missionListResponse, // 246
  CM_missionDetailsRequest: CM_CODES.CM_missionDetailsRequest, // 247
  CM_missionDetailsResponse: CM_CODES.CM_missionDetailsResponse, // 248
  CM_missionAcceptRequest: CM_CODES.CM_missionAcceptRequest, // 249
  CM_missionAcceptResponse: CM_CODES.CM_missionAcceptResponse, // 250
  CM_missionRemoveRequest: CM_CODES.CM_missionRemoveRequest, // 251
  CM_missionRemoveResponse: CM_CODES.CM_missionRemoveResponse, // 252
  CM_missionCreateRequest: CM_CODES.CM_missionCreateRequest, // 255
  CM_missionCreateResponse: CM_CODES.CM_missionCreateResponse, // 256
  CM_missionAbort: CM_CODES.CM_missionAbort, // 322
});

export const MAX_AVAILABLE_MISSIONS = 200;
export const MAX_ACTIVE_MISSIONS = 32;
export const MAX_PENDING_REQUESTS = 64;
export const MAX_HISTORY_ENTRIES = 64;

const MISSION_CM_CODE_SET = new Set(Object.values(MISSION_CM_CODES));
const SWG_MISSION_TYPE_SET = new Set(SWG_MISSION_TYPES);
const ALL_VALID_MISSION_TYPES = new Set([
  ...SWG_MISSION_TYPES,
  'entertainer',
  'escorttocreator',
]);
const SORT_KEYS = new Set(['payment', 'distance', 'difficulty', 'title', 'creator']);
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const INT64_STR_RE = /^(?:0|-?[1-9]\d{0,18})$/;

// Known SWG ClientMissionObject missionType CRCs (ClientMissionObject.cpp:34-61).
const KNOWN_MISSION_TYPE_NAMES = Object.freeze([
  'destroy',
  'deliver',
  'recon',
  'escorttocreator',
  'escort',
  'bounty',
  'survey',
  'crafting',
  'musician',
  'dancer',
  'entertainer',
  'hunting',
  'space_assassination',
  'space_delivery',
  'space_delivery_duty',
  'space_destroy',
  'space_destroy_duty',
  'space_surprise_attack',
  'space_escort',
  'space_escort_duty',
  'space_inspection',
  'space_patrol',
  'space_recovery',
  'space_recovery_duty',
  'space_rescue',
  'space_rescue_duty',
  'space_battle',
  'space_survival',
  'space_mining_destroy',
]);

const MISSION_TYPE_CRC_MAP = new Map();
for (const name of KNOWN_MISSION_TYPE_NAMES) {
  MISSION_TYPE_CRC_MAP.set(crcCalculate(name), name);
}

const KNOWN_PLANETS = Object.freeze([
  'tatooine',
  'naboo',
  'corellia',
  'talus',
  'rori',
  'dathomir',
  'dantooine',
  'lok',
  'endor',
  'yavin4',
  'mustafar',
  'kashyyyk_main',
]);

const PLANET_CRC_MAP = new Map();
for (const planet of KNOWN_PLANETS) {
  PLANET_CRC_MAP.set(crcCalculate(planet), planet);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    if (bytes.buffer?.detached) return false;
    return bytes.byteLength >= 0 && bytes.byteLength <= MAX_PACKET_BYTES;
  } catch {
    return false;
  }
}

function toUint8View(bytes) {
  if (bytes instanceof Uint8Array && bytes.constructor === Uint8Array) {
    return bytes;
  }
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

function sanitizeText(input, maxLen = 128) {
  if (typeof input !== 'string' || !input) return '';
  const well = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeId(value) {
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return null;
    if (!INT64_STR_RE.test(trimmed)) return null;
    try {
      const n = BigInt(trimmed);
      if (n < INT64_MIN || n > INT64_MAX) return null;
      return n.toString();
    } catch {
      return null;
    }
  }
  return null;
}

function normalizePositiveId(value) {
  const id = normalizeId(value);
  if (!id || id === '0' || id.startsWith('-')) return null;
  return id;
}

function safeNonNegInt(value, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < 0) return 0;
  return truncated > max ? max : truncated;
}

function safeNonNegFinite(value, fallback = 0, max = 1e9) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value > max ? max : value;
}

function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function normalizePlanet(input) {
  const text = sanitizeText(input, 32).toLowerCase();
  return text || null;
}

function planetFromCrc(crc) {
  if (!Number.isInteger(crc) || crc < 0) return null;
  return PLANET_CRC_MAP.get(crc >>> 0) ?? null;
}

function normalizeMissionType(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    const lookedUp = MISSION_TYPE_CRC_MAP.get(raw >>> 0);
    if (lookedUp) return lookedUp;
    return 'other';
  }
  if (typeof raw !== 'string') return 'other';
  const cleaned = sanitizeText(raw, 40).toLowerCase();
  if (!cleaned) return 'other';
  if (ALL_VALID_MISSION_TYPES.has(cleaned)) return cleaned;
  if (cleaned.startsWith('space_')) return 'other';
  if (cleaned.includes('destroy')) return 'destroy';
  if (cleaned.includes('deliver')) return 'deliver';
  if (cleaned.includes('bounty')) return 'bounty';
  if (cleaned.includes('craft')) return 'crafting';
  if (cleaned.includes('entertain')) return 'entertainer';
  if (cleaned.includes('dancer')) return 'dancer';
  if (cleaned.includes('music')) return 'musician';
  if (cleaned.includes('survey')) return 'survey';
  if (cleaned.includes('recon')) return 'recon';
  if (cleaned.includes('hunt')) return 'hunting';
  if (cleaned.includes('escort')) return 'escort';
  return 'other';
}

function toModelMissionType(type) {
  if (SWG_MISSION_TYPE_SET.has(type)) return type;
  if (type === 'entertainer') return 'dancer';
  if (type === 'escorttocreator') return 'escort';
  return 'other';
}

function matchesTypeFilter(missionType, filterType, filterTypesSet) {
  if (filterTypesSet) {
    if (filterTypesSet.has(missionType)) return true;
    if (filterTypesSet.has('entertainer') && (missionType === 'dancer' || missionType === 'musician')) {
      return true;
    }
    return false;
  }
  if (!filterType || filterType === 'all') return true;
  if (filterType === 'entertainer') {
    return missionType === 'entertainer' || missionType === 'dancer' || missionType === 'musician';
  }
  return missionType === filterType;
}

function formatStringId(sid, fallback = '') {
  if (typeof sid === 'string') return sanitizeText(sid, 96) || fallback;
  if (!sid || typeof sid !== 'object') return fallback;
  const table = sanitizeText(sid.table ?? '', 32);
  const key = sanitizeText(sid.key ?? sid.name ?? '', 64);
  if (table && key) return `${table}:${key}`;
  if (key) return key;
  if (table && Number.isInteger(sid.index) && sid.index >= 0) return `${table}#${sid.index}`;
  return fallback;
}

function cloneStringId(sid) {
  if (!sid || typeof sid !== 'object') return null;
  const table = sanitizeText(sid.table ?? '', 32);
  const index = safeNonNegInt(sid.index, 0, 0xffffffff);
  const key = sanitizeText(sid.key ?? sid.name ?? '', 64);
  return Object.freeze({ table, index, key });
}

function cloneVec3(vec) {
  if (!vec || typeof vec !== 'object') return null;
  const x = Number.isFinite(vec.x) ? Math.round(vec.x * 100) / 100 : null;
  const y = Number.isFinite(vec.y) ? Math.round(vec.y * 100) / 100 : null;
  const z = Number.isFinite(vec.z) ? Math.round(vec.z * 100) / 100 : null;
  if (x === null || y === null || z === null) return null;
  return Object.freeze({ x, y, z });
}

function cloneLocation(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const coordinates = cloneVec3(loc.coordinates ?? loc.location ?? loc);
  if (!coordinates) return null;
  const cell = normalizeId(loc.cell ?? '0') ?? '0';
  const sceneIdCrc = Number.isInteger(loc.sceneIdCrc) && loc.sceneIdCrc >= 0 ? loc.sceneIdCrc >>> 0 : 0;
  const planet = normalizePlanet(loc.planetName ?? loc.planet) ?? planetFromCrc(sceneIdCrc);
  return Object.freeze({ coordinates, cell, sceneIdCrc, planet });
}

function cloneWaypoint(wp) {
  if (!wp || typeof wp !== 'object') return null;
  return Object.freeze({
    appearanceNameCrc: Number.isInteger(wp.appearanceNameCrc) && wp.appearanceNameCrc >= 0
      ? wp.appearanceNameCrc >>> 0
      : 0,
    location: cloneLocation(wp.location),
    name: sanitizeText(wp.name ?? '', 64),
    networkId: normalizeId(wp.networkId ?? '0') ?? '0',
    color: safeNonNegInt(wp.color, 0, 255),
    active: Boolean(wp.active),
  });
}

function cloneToken(tok) {
  if (!tok || typeof tok !== 'object') return null;
  return Object.freeze({
    objectName: sanitizeText(tok.objectName ?? '', 64),
    objectStringId: cloneStringId(tok.objectStringId),
    targetTemplateName: sanitizeText(tok.targetTemplateName ?? '', 96),
    location: cloneVec3(tok.location),
    planetName: normalizePlanet(tok.planetName),
  });
}

function computeDistance(fromVec, toVec) {
  if (!fromVec || !toVec) return 0;
  if (
    !Number.isFinite(fromVec.x) || !Number.isFinite(fromVec.z)
    || !Number.isFinite(toVec.x) || !Number.isFinite(toVec.z)
  ) {
    return 0;
  }
  const dist = Math.hypot(toVec.x - fromVec.x, toVec.z - fromVec.z);
  if (!Number.isFinite(dist) || dist < 0) return 0;
  return Math.round(dist * 100) / 100;
}

function freezeMissionRecord(rec) {
  return Object.freeze({
    id: rec.id,
    source: rec.source,
    type: rec.type,
    rawType: rec.rawType,
    title: rec.title,
    titleStringId: rec.titleStringId ?? null,
    description: rec.description,
    descriptionStringId: rec.descriptionStringId ?? null,
    objectDescriptionStringId: rec.objectDescriptionStringId ?? null,
    authServerProcessId: rec.authServerProcessId ?? 0,
    creator: rec.creator,
    targetName: rec.targetName,
    planet: rec.planet,
    endPlanet: rec.endPlanet,
    startRegion: rec.startRegion,
    endRegion: rec.endRegion,
    difficulty: rec.difficulty,
    payment: rec.payment,
    bond: rec.bond,
    distance: rec.distance,
    status: rec.status,
    targetAppearanceCrc: rec.targetAppearanceCrc,
    startLocation: rec.startLocation ?? null,
    endLocation: rec.endLocation ?? null,
    waypoint: rec.waypoint ?? null,
    details: rec.details ? Object.freeze({ ...rec.details }) : null,
    accepted: Boolean(rec.accepted),
    hasBaseline: Boolean(rec.hasBaseline),
  });
}

function makeBaseMission(id, overrides = {}) {
  return {
    id,
    source: 'available',
    type: 'other',
    rawType: '',
    title: `Mission ${id}`,
    titleStringId: null,
    description: '',
    descriptionStringId: null,
    objectDescriptionStringId: null,
    authServerProcessId: 0,
    creator: 'Unknown',
    targetName: '',
    planet: null,
    endPlanet: null,
    startRegion: '',
    endRegion: '',
    difficulty: 0,
    payment: 0,
    bond: 0,
    distance: 0,
    status: 0,
    targetAppearanceCrc: 0,
    startLocation: null,
    endLocation: null,
    waypoint: null,
    details: null,
    accepted: false,
    hasBaseline: false,
    ...overrides,
  };
}

function encodeObjControllerEnvelope(code, targetId, payloadBytes, flags = CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER, value = 0) {
  const payload = toUint8View(payloadBytes);
  const out = new Uint8Array(OBJ_CONTROLLER_HEADER_BYTES + payload.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(0, 5, true);
  view.setUint32(2, OBJ_CONTROLLER_MESSAGE_OPCODE >>> 0, true);
  view.setUint32(6, flags >>> 0, true);
  view.setInt32(10, code | 0, true);
  view.setBigInt64(14, BigInt(targetId), true);
  view.setFloat32(22, Number.isFinite(value) ? value : 0, true);
  out.set(payload, OBJ_CONTROLLER_HEADER_BYTES);
  return out;
}

function decodeMissionControllerPayload(code, payloadBytes) {
  switch (code) {
    case CM_CODES.CM_missionListRequest: {
      const payload = decodeMissionListRequest(payloadBytes);
      if (payloadBytes.byteLength !== 10) return null;
      return { code, type: 'CM_missionListRequest', ...payload };
    }
    case CM_CODES.CM_missionListResponse:
      return parseMissionListResponse(payloadBytes);
    case CM_CODES.CM_missionDetailsRequest: {
      const payload = decodeMissionDetailsRequest(payloadBytes);
      if (payloadBytes.byteLength !== 17) return null;
      return { code, type: 'CM_missionDetailsRequest', ...payload };
    }
    case CM_CODES.CM_missionDetailsResponse:
      return parseMissionDetailsResponse(payloadBytes);
    case CM_CODES.CM_missionAcceptRequest:
      return parseMissionAcceptRequest(payloadBytes);
    case CM_CODES.CM_missionAcceptResponse:
      return parseMissionAcceptResponse(payloadBytes);
    case CM_CODES.CM_missionRemoveRequest:
      return parseMissionRemoveRequest(payloadBytes);
    case CM_CODES.CM_missionRemoveResponse:
      return parseMissionRemoveResponse(payloadBytes);
    case CM_CODES.CM_missionCreateRequest:
      return parseMissionCreateRequest(payloadBytes);
    case CM_CODES.CM_missionCreateResponse:
      return parseMissionCreateResponse(payloadBytes);
    case CM_CODES.CM_missionAbort:
      return parseMissionAbort(payloadBytes);
    default:
      return null;
  }
}

function readWireTag(bytes) {
  if (bytes.byteLength < 18) return null;
  return String.fromCharCode(bytes[14], bytes[15], bytes[16], bytes[17]);
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function makeDefaultFilter() {
  return {
    type: 'all',
    types: null,
    planet: null,
    minPayout: 0,
    maxPayout: Number.MAX_SAFE_INTEGER,
    minDifficulty: 0,
    maxDifficulty: Number.MAX_SAFE_INTEGER,
    query: '',
    sortBy: 'payment',
    sortDir: 'desc',
  };
}

export function createMissionTerminalRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const playerId = normalizeId(options.playerId ?? '1001') ?? '1001';
  const maxAvailable = clampInt(options.maxAvailable, 1, 500, MAX_AVAILABLE_MISSIONS);
  const maxActive = clampInt(options.maxActive, 1, 100, MAX_ACTIVE_MISSIONS);
  const maxPending = clampInt(options.maxPending, 1, 256, MAX_PENDING_REQUESTS);
  const maxHistory = clampInt(options.maxHistory, 1, 256, MAX_HISTORY_ENTRIES);
  const defaultPlayerLocation = cloneVec3(options.playerLocation ?? null);

  let terminalOpen = false;
  let terminalId = null;
  let terminalType = 'all';
  let bountyTerminal = false;
  let selectedMissionId = null;
  let sequence = 0;
  let lastEvent = null;

  let browserModel = new MissionBrowserModel({ maxMissions: maxAvailable });
  const availableMissions = new Map();
  const activeMissions = new Map();
  const pendingRequests = new Map();
  const history = [];
  const listeners = new Set();

  let filter = makeDefaultFilter();
  let stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    lastMessageType: null,
    listResponses: 0,
    detailsResponses: 0,
    acceptResponses: 0,
    removeResponses: 0,
    createResponses: 0,
    aborts: 0,
    misoBaselines: 0,
    misoDeltas: 0,
  };

  function nextSeq() {
    sequence = (sequence % 255) + 1;
    return sequence;
  }

  function recordEvent(kind, detail = {}) {
    const entry = Object.freeze({
      kind: sanitizeText(kind, 48),
      missionId: detail.missionId ? normalizeId(detail.missionId) : null,
      terminalId: detail.terminalId ? normalizeId(detail.terminalId) : null,
      success: typeof detail.success === 'boolean' ? detail.success : null,
      sequenceId: Number.isInteger(detail.sequenceId) ? detail.sequenceId : null,
      code: Number.isInteger(detail.code) ? detail.code : null,
    });
    lastEvent = entry;
    history.push(entry);
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function recordPending(kind, sequenceId, data) {
    const key = `${kind}:${sequenceId}`;
    if (pendingRequests.has(key)) pendingRequests.delete(key);
    while (pendingRequests.size >= maxPending) {
      const oldestKey = pendingRequests.keys().next().value;
      pendingRequests.delete(oldestKey);
    }
    pendingRequests.set(key, Object.freeze({
      kind,
      sequenceId,
      ...data,
    }));
  }

  function resolvePending(kind, sequenceId) {
    const key = `${kind}:${sequenceId}`;
    const existing = pendingRequests.get(key) ?? null;
    if (existing) pendingRequests.delete(key);
    return existing;
  }

  function syncBrowserModel() {
    const entries = [];
    for (const rec of availableMissions.values()) {
      entries.push({
        key: rec.id,
        type: toModelMissionType(rec.type),
        creator: rec.creator,
        title: rec.title,
        planet: rec.planet ?? '',
        difficulty: rec.difficulty,
        payment: rec.payment,
        distance: rec.distance,
      });
    }
    browserModel.setMissions(entries);
    browserModel.setFilter({
      types: null,
      minDifficulty: filter.minDifficulty,
      maxDifficulty: filter.maxDifficulty,
      minReward: filter.minPayout,
      maxReward: filter.maxPayout,
      query: filter.query,
    });
    browserModel.setSort(filter.sortBy, filter.sortDir);
  }

  function getFilteredAvailableRecords() {
    const out = [];
    for (const rec of availableMissions.values()) {
      if (!matchesTypeFilter(rec.type, filter.type, filter.types)) continue;
      if (filter.planet) {
        const startMatch = rec.planet === filter.planet;
        const endMatch = rec.endPlanet === filter.planet;
        if (!startMatch && !endMatch) continue;
      }
      if (rec.difficulty < filter.minDifficulty || rec.difficulty > filter.maxDifficulty) continue;
      if (rec.payment < filter.minPayout || rec.payment > filter.maxPayout) continue;
      if (filter.query) {
        const hay = `${rec.title} ${rec.description} ${rec.creator} ${rec.targetName} ${rec.planet ?? ''} ${rec.endPlanet ?? ''}`.toLowerCase();
        if (!hay.includes(filter.query)) continue;
      }
      out.push(rec);
    }

    const dir = filter.sortDir === 'desc' ? -1 : 1;
    out.sort((a, b) => {
      let cmp = 0;
      if (filter.sortBy === 'creator') cmp = compareText(a.creator.toLowerCase(), b.creator.toLowerCase());
      else if (filter.sortBy === 'title') cmp = compareText(a.title.toLowerCase(), b.title.toLowerCase());
      else if (filter.sortBy === 'difficulty') cmp = a.difficulty - b.difficulty;
      else if (filter.sortBy === 'distance') cmp = a.distance - b.distance;
      else cmp = a.payment - b.payment;
      return (cmp || compareText(a.id, b.id)) * dir;
    });

    return out;
  }

  function revalidateSelection() {
    if (!selectedMissionId) return;
    if (!availableMissions.has(selectedMissionId) && !activeMissions.has(selectedMissionId)) {
      selectedMissionId = null;
    }
  }

  function getSelectedRecord() {
    if (!selectedMissionId) return null;
    return activeMissions.get(selectedMissionId) ?? availableMissions.get(selectedMissionId) ?? null;
  }

  function getSnapshot() {
    const filteredAvailable = getFilteredAvailableRecords().map(freezeMissionRecord);
    const activeList = [...activeMissions.values()]
      .sort((a, b) => compareText(a.id, b.id))
      .map(freezeMissionRecord);
    const selected = getSelectedRecord();

    return Object.freeze({
      open: terminalOpen,
      terminalId,
      terminalType,
      bountyTerminal,
      playerId,
      available: Object.freeze(filteredAvailable),
      availableTotal: availableMissions.size,
      active: Object.freeze(activeList),
      activeCount: activeMissions.size,
      selectedId: selectedMissionId,
      selected: selected ? freezeMissionRecord(selected) : null,
      browserCount: browserModel.getFiltered().length,
      filter: Object.freeze({
        type: filter.type,
        types: filter.types ? Object.freeze([...filter.types]) : null,
        planet: filter.planet,
        minPayout: filter.minPayout,
        maxPayout: filter.maxPayout,
        minDifficulty: filter.minDifficulty,
        maxDifficulty: filter.maxDifficulty,
        query: filter.query,
        sortBy: filter.sortBy,
        sortDir: filter.sortDir,
      }),
      pending: Object.freeze([...pendingRequests.values()]),
      lastEvent,
      history: Object.freeze([...history]),
      stats: Object.freeze({ ...stats }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function setActiveMission(id, rec) {
    if (!activeMissions.has(id) && activeMissions.size >= maxActive) {
      const oldestKey = activeMissions.keys().next().value;
      activeMissions.delete(oldestKey);
    }
    activeMissions.set(id, rec);
  }

  function applyMisoFields(id, fields, isDelta) {
    if (!id || !fields || typeof fields !== 'object') return false;
    const existing = activeMissions.get(id);
    const rec = existing
      ? { ...existing }
      : makeBaseMission(id, { source: 'active', accepted: true });

    rec.source = 'active';
    rec.accepted = true;
    if (!isDelta) rec.hasBaseline = true;

    if (Object.hasOwn(fields, 'difficulty')) {
      rec.difficulty = safeNonNegInt(fields.difficulty, rec.difficulty, 10000);
    }
    if (Object.hasOwn(fields, 'reward')) {
      rec.payment = safeNonNegInt(fields.reward, rec.payment, 1000000000);
    }
    if (Object.hasOwn(fields, 'status')) {
      rec.status = safeNonNegInt(fields.status, rec.status, 10000);
    }
    if (Object.hasOwn(fields, 'targetAppearanceCrc')) {
      rec.targetAppearanceCrc = Number.isInteger(fields.targetAppearanceCrc) && fields.targetAppearanceCrc >= 0
        ? fields.targetAppearanceCrc >>> 0
        : rec.targetAppearanceCrc;
    }
    if (Object.hasOwn(fields, 'missionCreator')) {
      const creator = sanitizeText(fields.missionCreator, 64);
      if (creator) rec.creator = creator;
    }
    if (Object.hasOwn(fields, 'targetName')) {
      rec.targetName = sanitizeText(fields.targetName, 96);
    }
    if (Object.hasOwn(fields, 'objectName')) {
      const objName = sanitizeText(fields.objectName, 96);
      if (objName && !Object.hasOwn(fields, 'title')) rec.title = objName;
    }
    if (Object.hasOwn(fields, 'title')) {
      rec.titleStringId = cloneStringId(fields.title);
      const formatted = formatStringId(fields.title, rec.title);
      if (formatted) rec.title = formatted;
    }
    if (Object.hasOwn(fields, 'description')) {
      rec.descriptionStringId = cloneStringId(fields.description);
      rec.description = formatStringId(fields.description, rec.description);
    }
    if (Object.hasOwn(fields, 'descriptionStringId')) {
      rec.objectDescriptionStringId = cloneStringId(fields.descriptionStringId);
      if (!rec.description) {
        rec.description = formatStringId(fields.descriptionStringId, '');
      }
    }
    if (Object.hasOwn(fields, 'authServerProcessId')) {
      rec.authServerProcessId = safeNonNegInt(fields.authServerProcessId, rec.authServerProcessId ?? 0, 0xffffffff);
    }
    if (Object.hasOwn(fields, 'missionType')) {
      const rawType = fields.missionType;
      if (typeof rawType === 'number' && Number.isInteger(rawType)) {
        const lookedUp = MISSION_TYPE_CRC_MAP.get(rawType >>> 0);
        rec.rawType = lookedUp ?? `crc:${rawType >>> 0}`;
        rec.type = lookedUp ?? 'other';
      } else {
        rec.rawType = sanitizeText(String(rawType ?? ''), 40);
        rec.type = normalizeMissionType(rawType);
      }
    }
    if (Object.hasOwn(fields, 'startLocation')) {
      const startLoc = cloneLocation(fields.startLocation);
      if (startLoc) {
        rec.startLocation = startLoc;
        if (startLoc.planet) rec.planet = startLoc.planet;
      }
    }
    if (Object.hasOwn(fields, 'endLocation')) {
      const endLoc = cloneLocation(fields.endLocation);
      if (endLoc) {
        rec.endLocation = endLoc;
        if (endLoc.planet) rec.endPlanet = endLoc.planet;
        if (!rec.planet && endLoc.planet) rec.planet = endLoc.planet;
      }
    }
    if (Object.hasOwn(fields, 'waypoint')) {
      const wp = cloneWaypoint(fields.waypoint);
      if (wp) {
        rec.waypoint = wp;
        if (!rec.planet && wp.location?.planet) rec.planet = wp.location.planet;
      }
    }

    const distOrigin = defaultPlayerLocation ?? rec.startLocation?.coordinates ?? null;
    const distTarget = rec.endLocation?.coordinates ?? rec.waypoint?.location?.coordinates ?? null;
    if (distOrigin && distTarget) {
      rec.distance = computeDistance(distOrigin, distTarget);
    }

    // If a mission becomes an active MISO object, remove stale duplicate from available list.
    if (availableMissions.has(id)) {
      availableMissions.delete(id);
      syncBrowserModel();
    }

    setActiveMission(id, rec);
    if (isDelta) stats.misoDeltas += 1;
    else stats.misoBaselines += 1;
    recordEvent(isDelta ? 'misoDelta' : 'misoBaseline', { missionId: id });
    return true;
  }

  function applyPopulateMissionBrowser(msg) {
    const rawIds = Array.isArray(msg.missions) ? msg.missions : [];
    const nextIds = new Set();
    const limit = Math.min(rawIds.length, maxAvailable);
    for (let i = 0; i < limit; i += 1) {
      const id = normalizePositiveId(rawIds[i]);
      if (!id || nextIds.has(id)) continue;
      nextIds.add(id);
      if (!availableMissions.has(id)) {
        availableMissions.set(id, makeBaseMission(id, {
          source: 'available',
          type: terminalType !== 'all' ? terminalType : 'other',
        }));
      }
    }
    for (const id of [...availableMissions.keys()]) {
      if (!nextIds.has(id)) availableMissions.delete(id);
    }
    syncBrowserModel();
    revalidateSelection();
    recordEvent('populateBrowser', { terminalId });
    return true;
  }

  function applyMissionListResponse(msg) {
    const entries = Array.isArray(msg.entries) ? msg.entries : [];
    const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
    resolvePending('list', seqId);
    bountyTerminal = Boolean(msg.bountyTerminal);
    availableMissions.clear();

    const limit = Math.min(entries.length, maxAvailable);
    for (let i = 0; i < limit; i += 1) {
      const e = entries[i];
      if (!e || typeof e !== 'object') continue;
      const id = normalizePositiveId(e.missionData ?? e.id);
      if (!id) continue;
      const prevDetails = activeMissions.get(id)?.details ?? null;
      const rawTypeStr = sanitizeText(String(e.missionType ?? ''), 40);
      const normType = normalizeMissionType(rawTypeStr || (bountyTerminal ? 'bounty' : 'other'));
      const startPlanet = normalizePlanet(e.startLocationPlanetName);
      const endPlanet = normalizePlanet(e.endLocationPlanetName);
      const titleSid = cloneStringId(e.title);
      const descSid = cloneStringId(e.description);
      const title = formatStringId(e.title, `Mission ${id}`);
      const description = formatStringId(e.description, '');
      const rec = makeBaseMission(id, {
        source: 'available',
        type: normType,
        rawType: rawTypeStr,
        title,
        titleStringId: titleSid,
        description,
        descriptionStringId: descSid,
        creator: sanitizeText(e.creatorName ?? '', 64) || 'Unknown',
        targetName: sanitizeText(e.targetName ?? '', 96),
        planet: startPlanet ?? endPlanet,
        endPlanet,
        startRegion: sanitizeText(e.startLocationRegionName ?? '', 64),
        endRegion: sanitizeText(e.endLocationRegionName ?? '', 64),
        difficulty: safeNonNegInt(e.difficulty, 0, 10000),
        payment: safeNonNegInt(e.reward, 0, 1000000000),
        bond: safeNonNegInt(e.bond, 0, 1000000000),
        distance: safeNonNegFinite(e.distance, 0),
        details: prevDetails,
      });
      availableMissions.set(id, rec);
    }

    stats.listResponses += 1;
    syncBrowserModel();
    revalidateSelection();
    recordEvent('missionList', { sequenceId: seqId, terminalId, code: CM_CODES.CM_missionListResponse });
    return true;
  }

  function applyMissionDetailsResponse(msg) {
    const id = normalizePositiveId(msg.idMissionData ?? msg.missionData ?? msg.id);
    if (!id) return false;
    const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
    resolvePending('details', seqId);

    const targetMap = activeMissions.has(id) ? activeMissions : availableMissions;
    let rec = targetMap.get(id);
    if (!rec) {
      if (availableMissions.size >= maxAvailable) {
        const oldestKey = availableMissions.keys().next().value;
        availableMissions.delete(oldestKey);
      }
      rec = makeBaseMission(id, { source: 'available' });
      availableMissions.set(id, rec);
    } else {
      rec = { ...rec };
      targetMap.set(id, rec);
    }

    const tokenOwner = cloneToken(msg.tokenOwner);
    const tokenTarget = cloneToken(msg.tokenTarget);
    const tokenStart = cloneToken(msg.tokenStart);
    const tokenEnd = cloneToken(msg.tokenEnd);
    const tokenPlayerAssociation = cloneToken(msg.tokenPlayerAssociation);

    if (typeof msg.missionType === 'string' && msg.missionType) {
      rec.rawType = sanitizeText(msg.missionType, 40);
      rec.type = normalizeMissionType(msg.missionType);
    }
    if (typeof msg.reward === 'number' && Number.isFinite(msg.reward)) {
      rec.payment = safeNonNegInt(msg.reward, rec.payment, 1000000000);
    }
    if (typeof msg.bond === 'number' && Number.isFinite(msg.bond)) {
      rec.bond = safeNonNegInt(msg.bond, rec.bond, 1000000000);
    }
    if (tokenOwner?.objectName) rec.creator = tokenOwner.objectName;
    if (tokenTarget?.objectName) rec.targetName = tokenTarget.objectName;
    if (tokenStart?.planetName) rec.planet = tokenStart.planetName;
    if (tokenEnd?.planetName) rec.endPlanet = tokenEnd.planetName;
    if (tokenStart?.location) {
      rec.startLocation = Object.freeze({
        coordinates: tokenStart.location,
        cell: '0',
        sceneIdCrc: 0,
        planet: tokenStart.planetName,
      });
    }
    if (tokenEnd?.location) {
      rec.endLocation = Object.freeze({
        coordinates: tokenEnd.location,
        cell: '0',
        sceneIdCrc: 0,
        planet: tokenEnd.planetName,
      });
    }

    const distOrigin = defaultPlayerLocation ?? tokenStart?.location ?? null;
    const distTarget = tokenEnd?.location ?? tokenTarget?.location ?? null;
    if (distOrigin && distTarget) {
      rec.distance = computeDistance(distOrigin, distTarget);
    }

    rec.details = Object.freeze({
      tokenOwner,
      tokenTarget,
      tokenStart,
      tokenEnd,
      tokenPlayerAssociation,
      targetCount: safeNonNegInt(msg.targetCount, 0, 100000),
      reward: safeNonNegInt(msg.reward, rec.payment, 1000000000),
      bond: safeNonNegInt(msg.bond, rec.bond, 1000000000),
      timeExpiration: safeNonNegInt(msg.timeExpiration, 0, 0xffffffff),
      timeLimit: safeNonNegInt(msg.timeLimit, 0, 0xffffffff),
      profession: sanitizeText(msg.profession ?? '', 64),
      rankMinimum: safeNonNegInt(msg.rankMinimum, 0, 1000),
      successRateMinimum: safeNonNegInt(msg.successRateMinimum, 0, 100),
      friendsList: Boolean(msg.friendsList),
      factionName: sanitizeText(msg.factionName ?? '', 48),
      factionDeclared: Boolean(msg.factionDeclared),
    });

    stats.detailsResponses += 1;
    syncBrowserModel();
    recordEvent('missionDetails', { missionId: id, sequenceId: seqId, code: CM_CODES.CM_missionDetailsResponse });
    return true;
  }

  function applyMissionAcceptResponse(msg) {
    const id = normalizePositiveId(msg.missionObjectId ?? msg.id);
    if (!id) return false;
    const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
    const success = Boolean(msg.success);
    resolvePending('accept', seqId);

    if (success) {
      const fromAvail = availableMissions.get(id);
      if (fromAvail) availableMissions.delete(id);
      const existingActive = activeMissions.get(id);
      const promoted = existingActive
        ? { ...existingActive, accepted: true, source: 'active' }
        : fromAvail
          ? { ...fromAvail, accepted: true, source: 'active' }
          : makeBaseMission(id, { source: 'active', accepted: true });
      setActiveMission(id, promoted);
      syncBrowserModel();
    }

    stats.acceptResponses += 1;
    recordEvent('missionAccept', {
      missionId: id,
      sequenceId: seqId,
      success,
      code: CM_CODES.CM_missionAcceptResponse,
    });
    return true;
  }

  function applyMissionRemoveResponse(msg) {
    const id = normalizePositiveId(msg.missionObjectId ?? msg.id);
    if (!id) return false;
    const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
    const success = Boolean(msg.success);
    resolvePending('remove', seqId);

    if (success) {
      availableMissions.delete(id);
      activeMissions.delete(id);
      syncBrowserModel();
      revalidateSelection();
    }

    stats.removeResponses += 1;
    recordEvent('missionRemove', {
      missionId: id,
      sequenceId: seqId,
      success,
      code: CM_CODES.CM_missionRemoveResponse,
    });
    return true;
  }

  function applyMissionCreateResponse(msg) {
    const id = normalizePositiveId(msg.missionObjectId ?? msg.id);
    const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
    const success = Boolean(msg.success);
    const pendingCreate = resolvePending('create', seqId);

    if (success && id && !availableMissions.has(id) && !activeMissions.has(id)) {
      const rec = makeBaseMission(id, {
        source: 'available',
        payment: pendingCreate ? safeNonNegInt(pendingCreate.reward, 0, 1000000000) : 0,
      });
      if (availableMissions.size >= maxAvailable) {
        const oldestKey = availableMissions.keys().next().value;
        availableMissions.delete(oldestKey);
      }
      availableMissions.set(id, rec);
      syncBrowserModel();
    }

    stats.createResponses += 1;
    recordEvent('missionCreate', {
      missionId: id,
      sequenceId: seqId,
      success,
      code: CM_CODES.CM_missionCreateResponse,
    });
    return true;
  }

  function applyMissionAbort(msg) {
    const id = normalizePositiveId(msg.id ?? msg.missionObjectId);
    if (!id) return false;
    activeMissions.delete(id);
    revalidateSelection();
    stats.aborts += 1;
    recordEvent('missionAbort', { missionId: id, code: CM_CODES.CM_missionAbort });
    return true;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;

    if (msg.type === 'ObjControllerMessage' && Number.isInteger(msg.code) && msg.payload && typeof msg.payload === 'object') {
      return applyMessageInternal({ ...msg.payload, code: msg.code });
    }

    const type = typeof msg.type === 'string' ? msg.type : null;
    const code = Number.isInteger(msg.code) ? msg.code : null;

    if (type === 'PopulateMissionBrowserMessage') {
      stats.lastMessageType = 'PopulateMissionBrowserMessage';
      return applyPopulateMissionBrowser(msg);
    }

    if (type === 'BaselinesMessage' || type === 'DeltasMessage') {
      const isMiso = msg.wireTag === OBJECT_TAGS.MISO
        || msg.wireTag === 'MISO'
        || msg.tagName === 'MISO';
      if (!isMiso) return false;
      const pkg = msg.packageId;
      if (pkg !== BASELINE_PACKAGE_IDS.SHARED && pkg !== BASELINE_PACKAGE_IDS.SHARED_NP) return false;
      const id = normalizePositiveId(msg.target);
      if (!id || !msg.fields || typeof msg.fields !== 'object') return false;
      stats.lastMessageType = `MISO_${type}`;
      return applyMisoFields(id, msg.fields, type === 'DeltasMessage');
    }

    if (code === CM_CODES.CM_missionListRequest || type === 'CM_missionListRequest') {
      const termId = normalizeId(msg.terminalId ?? '0') ?? '0';
      const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
      recordPending('list', seqId, { terminalId: termId, flags: safeNonNegInt(msg.flags, 0, 255) });
      stats.lastMessageType = 'CM_missionListRequest';
      recordEvent('missionListRequest', { terminalId: termId, sequenceId: seqId, code: CM_CODES.CM_missionListRequest });
      return true;
    }

    if (code === CM_CODES.CM_missionListResponse || type === 'CM_missionListResponse') {
      stats.lastMessageType = 'CM_missionListResponse';
      return applyMissionListResponse(msg);
    }

    if (code === CM_CODES.CM_missionDetailsRequest || type === 'CM_missionDetailsRequest') {
      const missionId = normalizePositiveId(msg.missionData ?? msg.missionObjectId);
      const termId = normalizeId(msg.terminalId ?? '0') ?? '0';
      const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
      recordPending('details', seqId, { missionId, terminalId: termId });
      stats.lastMessageType = 'CM_missionDetailsRequest';
      recordEvent('missionDetailsRequest', { missionId, terminalId: termId, sequenceId: seqId, code: CM_CODES.CM_missionDetailsRequest });
      return true;
    }

    if (code === CM_CODES.CM_missionDetailsResponse || type === 'CM_missionDetailsResponse') {
      stats.lastMessageType = 'CM_missionDetailsResponse';
      return applyMissionDetailsResponse(msg);
    }

    if (code === CM_CODES.CM_missionAcceptRequest || type === 'CM_missionAcceptRequest') {
      const missionId = normalizePositiveId(msg.missionObjectId ?? msg.missionData ?? msg.id);
      const termId = normalizeId(msg.terminalId ?? '0') ?? '0';
      const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
      recordPending('accept', seqId, { missionId, terminalId: termId });
      stats.lastMessageType = 'CM_missionAcceptRequest';
      recordEvent('missionAcceptRequest', { missionId, terminalId: termId, sequenceId: seqId, code: CM_CODES.CM_missionAcceptRequest });
      return true;
    }

    if (code === CM_CODES.CM_missionAcceptResponse || type === 'CM_missionAcceptResponse') {
      stats.lastMessageType = 'CM_missionAcceptResponse';
      return applyMissionAcceptResponse(msg);
    }

    if (code === CM_CODES.CM_missionRemoveRequest || type === 'CM_missionRemoveRequest') {
      const missionId = normalizePositiveId(msg.missionObjectId ?? msg.id);
      const termId = normalizeId(msg.terminalId ?? '0') ?? '0';
      const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
      recordPending('remove', seqId, { missionId, terminalId: termId });
      stats.lastMessageType = 'CM_missionRemoveRequest';
      recordEvent('missionRemoveRequest', { missionId, terminalId: termId, sequenceId: seqId, code: CM_CODES.CM_missionRemoveRequest });
      return true;
    }

    if (code === CM_CODES.CM_missionRemoveResponse || type === 'CM_missionRemoveResponse') {
      stats.lastMessageType = 'CM_missionRemoveResponse';
      return applyMissionRemoveResponse(msg);
    }

    if (code === CM_CODES.CM_missionCreateRequest || type === 'CM_missionCreateRequest') {
      const seqId = safeNonNegInt(msg.sequenceId, 0, 255);
      const termId = normalizeId(msg.idTerminal ?? msg.terminalId ?? '0') ?? '0';
      const targetId = normalizeId(msg.idTarget ?? '0') ?? '0';
      const reward = safeNonNegInt(msg.reward, 0, 1000000000);
      recordPending('create', seqId, {
        terminalId: termId,
        targetId,
        reward,
        missionTypeByte: safeNonNegInt(msg.missionType, 0, 255),
      });
      stats.lastMessageType = 'CM_missionCreateRequest';
      recordEvent('missionCreateRequest', { terminalId: termId, sequenceId: seqId, code: CM_CODES.CM_missionCreateRequest });
      return true;
    }

    if (code === CM_CODES.CM_missionCreateResponse || type === 'CM_missionCreateResponse') {
      stats.lastMessageType = 'CM_missionCreateResponse';
      return applyMissionCreateResponse(msg);
    }

    if (code === CM_CODES.CM_missionAbort || type === 'CM_missionAbort') {
      stats.lastMessageType = 'CM_missionAbort';
      return applyMissionAbort(msg);
    }

    return false;
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsInvalid += 1;
      return false;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const memberCount = view.getUint16(0, true);
    const cmd = view.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
      if (memberCount !== 5 || bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
        stats.packetsInvalid += 1;
        return false;
      }
      const code = view.getInt32(10, true);
      if (!MISSION_CM_CODE_SET.has(code)) {
        stats.packetsIgnored += 1;
        return false;
      }
      const payloadBytes = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
      let decoded;
      try {
        decoded = decodeMissionControllerPayload(code, payloadBytes);
        if (!decoded) {
          // Cross-check parity index dispatcher for non-standard cases.
          const fallback = parseParityControllerPayload(code, payloadBytes);
          if (!fallback) {
            stats.packetsInvalid += 1;
            return false;
          }
          decoded = fallback.payload ?? fallback;
        }
      } catch {
        stats.packetsInvalid += 1;
        return false;
      }
      const applied = applyMessageInternal(decoded);
      if (applied) {
        stats.packetsApplied += 1;
        notify();
      } else {
        stats.packetsIgnored += 1;
      }
      return applied;
    }

    if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
      if (memberCount !== 5) {
        stats.packetsInvalid += 1;
        return false;
      }
      const wireTag = readWireTag(bytes);
      if (wireTag !== OBJECT_TAGS.MISO) {
        stats.packetsIgnored += 1;
        return false;
      }
      let decoded;
      try {
        decoded = parseExtObjectMessage(bytes) ?? parseParityObjectMessage(bytes);
      } catch {
        stats.packetsInvalid += 1;
        return false;
      }
      if (!decoded || !decoded.supported) {
        stats.packetsIgnored += 1;
        return false;
      }
      const applied = applyMessageInternal(decoded);
      if (applied) {
        stats.packetsApplied += 1;
        notify();
      } else {
        stats.packetsIgnored += 1;
      }
      return applied;
    }

    if (cmd === OPCODE_POPULATE_MISSION_BROWSER) {
      let decoded;
      try {
        decoded = parsePopulateMissionBrowserMessage(bytes) ?? parseParityMessage(bytes);
      } catch {
        stats.packetsInvalid += 1;
        return false;
      }
      if (!decoded) {
        stats.packetsIgnored += 1;
        return false;
      }
      const applied = applyMessageInternal(decoded);
      if (applied) {
        stats.packetsApplied += 1;
        notify();
      } else {
        stats.packetsIgnored += 1;
      }
      return applied;
    }

    stats.packetsIgnored += 1;
    return false;
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) {
      stats.packetsApplied += 1;
      notify();
    } else {
      stats.packetsIgnored += 1;
    }
    return applied;
  }

  function openTerminal(nextTerminalId, type = 'all') {
    const id = normalizePositiveId(nextTerminalId);
    if (!id) {
      throw new TypeError('terminalId must be a valid positive network id');
    }
    const rawType = typeof type === 'string' ? sanitizeText(type, 32).toLowerCase() : 'all';
    const normalizedType = !rawType || rawType === 'all'
      ? 'all'
      : normalizeMissionType(rawType);

    terminalOpen = true;
    terminalId = id;
    terminalType = normalizedType;
    bountyTerminal = normalizedType === 'bounty';
    filter.type = normalizedType;
    filter.types = null;
    recordEvent('openTerminal', { terminalId: id });
    notify();
    return getSnapshot();
  }

  function closeTerminal() {
    const prevId = terminalId;
    terminalOpen = false;
    terminalId = null;
    if (selectedMissionId && !activeMissions.has(selectedMissionId)) {
      selectedMissionId = null;
    }
    recordEvent('closeTerminal', { terminalId: prevId });
    notify();
    return getSnapshot();
  }

  function setFilter(nextFilter = {}) {
    if (!isPlainObject(nextFilter)) return false;
    let changed = false;

    if (Object.hasOwn(nextFilter, 'type')) {
      const t = nextFilter.type;
      if (t === null || t === '' || t === 'all') {
        filter.type = 'all';
        filter.types = null;
      } else if (typeof t === 'string') {
        filter.type = normalizeMissionType(t);
        filter.types = null;
      }
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'types')) {
      if (nextFilter.types === null) {
        filter.types = null;
      } else if (Array.isArray(nextFilter.types)) {
        const cleaned = [];
        for (let i = 0; i < nextFilter.types.length && i < 32; i += 1) {
          if (!Object.hasOwn(nextFilter.types, i)) continue;
          const v = nextFilter.types[i];
          if (typeof v === 'string' && v.trim()) {
            cleaned.push(normalizeMissionType(v));
          }
        }
        filter.types = cleaned.length > 0 ? new Set(cleaned) : null;
      }
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'planet')) {
      filter.planet = normalizePlanet(nextFilter.planet);
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'minPayout') || Object.hasOwn(nextFilter, 'minReward')) {
      const raw = Object.hasOwn(nextFilter, 'minPayout') ? nextFilter.minPayout : nextFilter.minReward;
      filter.minPayout = safeNonNegInt(raw, 0, 1000000000);
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'maxPayout') || Object.hasOwn(nextFilter, 'maxReward')) {
      const raw = Object.hasOwn(nextFilter, 'maxPayout') ? nextFilter.maxPayout : nextFilter.maxReward;
      filter.maxPayout = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
        ? Math.trunc(raw)
        : Number.MAX_SAFE_INTEGER;
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'minDifficulty')) {
      filter.minDifficulty = safeNonNegInt(nextFilter.minDifficulty, 0, 10000);
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'maxDifficulty')) {
      const raw = nextFilter.maxDifficulty;
      filter.maxDifficulty = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
        ? Math.trunc(raw)
        : Number.MAX_SAFE_INTEGER;
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'query')) {
      filter.query = sanitizeText(nextFilter.query ?? '', 64).toLowerCase();
      changed = true;
    }

    if (Object.hasOwn(nextFilter, 'sortBy') || Object.hasOwn(nextFilter, 'sortKey')) {
      const rawSort = Object.hasOwn(nextFilter, 'sortBy') ? nextFilter.sortBy : nextFilter.sortKey;
      if (typeof rawSort === 'string' && SORT_KEYS.has(rawSort)) {
        filter.sortBy = rawSort;
        changed = true;
      }
    }

    if (Object.hasOwn(nextFilter, 'sortDir')) {
      filter.sortDir = nextFilter.sortDir === 'asc' ? 'asc' : 'desc';
      changed = true;
    }

    if (changed) {
      syncBrowserModel();
      notify();
    }
    return changed;
  }

  function selectMission(id) {
    if (id === null || id === undefined || id === '') {
      selectedMissionId = null;
      notify();
      return true;
    }
    const norm = normalizePositiveId(id);
    if (!norm) return false;
    if (!availableMissions.has(norm) && !activeMissions.has(norm)) return false;
    selectedMissionId = norm;
    notify();
    return true;
  }

  function buildRefreshRequest(overrideTerminalId) {
    const targetTerminal = overrideTerminalId !== undefined
      ? normalizePositiveId(overrideTerminalId)
      : terminalId;
    if (!targetTerminal) {
      throw new TypeError('A valid terminalId is required to refresh missions');
    }
    const seqId = nextSeq();
    const payload = encodeMissionListRequest({
      flags: 0,
      sequenceId: seqId,
      terminalId: targetTerminal,
    });
    const packet = encodeObjControllerEnvelope(CM_CODES.CM_missionListRequest, playerId, payload);
    recordPending('list', seqId, { terminalId: targetTerminal, flags: 0 });
    recordEvent('buildRefreshRequest', {
      terminalId: targetTerminal,
      sequenceId: seqId,
      code: CM_CODES.CM_missionListRequest,
    });
    notify();
    return packet;
  }

  function buildAcceptRequest(missionId) {
    const normMissionId = normalizePositiveId(missionId);
    if (!normMissionId) {
      throw new TypeError('A valid positive missionId is required to accept a mission');
    }
    const targetTerminal = terminalId ?? '0';
    const seqId = nextSeq();
    const payload = encodeMissionAcceptRequest({
      missionObjectId: normMissionId,
      terminalId: targetTerminal,
      sequenceId: seqId,
    });
    const packet = encodeObjControllerEnvelope(CM_CODES.CM_missionAcceptRequest, playerId, payload);
    recordPending('accept', seqId, { missionId: normMissionId, terminalId: targetTerminal });
    recordEvent('buildAcceptRequest', {
      missionId: normMissionId,
      terminalId: targetTerminal,
      sequenceId: seqId,
      code: CM_CODES.CM_missionAcceptRequest,
    });
    notify();
    return packet;
  }

  function buildAbortRequest(missionId) {
    const normMissionId = normalizePositiveId(missionId);
    if (!normMissionId) {
      throw new TypeError('A valid positive missionId is required to abort a mission');
    }
    const payload = encodeMissionAbort({ id: normMissionId });
    const packet = encodeObjControllerEnvelope(CM_CODES.CM_missionAbort, playerId, payload);
    recordEvent('buildAbortRequest', {
      missionId: normMissionId,
      code: CM_CODES.CM_missionAbort,
    });
    notify();
    return packet;
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscriber must be a function');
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
    terminalOpen = false;
    terminalId = null;
    terminalType = 'all';
    bountyTerminal = false;
    selectedMissionId = null;
    sequence = 0;
    lastEvent = null;
    browserModel = new MissionBrowserModel({ maxMissions: maxAvailable });
    availableMissions.clear();
    activeMissions.clear();
    pendingRequests.clear();
    history.length = 0;
    filter = makeDefaultFilter();
    stats = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      lastMessageType: null,
      listResponses: 0,
      detailsResponses: 0,
      acceptResponses: 0,
      removeResponses: 0,
      createResponses: 0,
      aborts: 0,
      misoBaselines: 0,
      misoDeltas: 0,
    };
    notify();
  }

  // Retain referenced encoder imports for callers verifying module wiring parity.
  void encodeMissionDetailsRequest;
  void encodeMissionRemoveRequest;
  void encodeMissionCreateRequest;

  return Object.freeze({
    applyPacket,
    applyMessage,
    openTerminal,
    setFilter,
    selectMission,
    buildRefreshRequest,
    buildAcceptRequest,
    buildAbortRequest,
    closeTerminal,
    getSnapshot,
    subscribe,
    reset,
  });
}

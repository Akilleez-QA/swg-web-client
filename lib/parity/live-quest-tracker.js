// Live Quest Journal & Mission Tracker runtime wired to real SWG parity codecs
// and pure UI mediator state models (QuestJournalModel, MissionBrowserModel).
//
// Browser/Node-safe ESM (zero node:* imports, zero host paths, zero credentials).

import { opcode, Reader, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
  parseParityObjectMessage,
} from './index.js';
import { GalaxyMapTravelModel } from './galaxy-messages.js';
import { OBJECT_TAGS } from './object-baselines.js';
import {
  CM_FLAGS,
  CM_NAMES,
  encodeObjControllerMessage,
} from './controller-messages.js';
import {
  CONTROLLER_WAVE3_CODES,
  encodeMissionAcceptRequest,
  encodeMissionAbort,
} from './controller-wave3.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeGetWaypointForObject,
} from './controller-wave5.js';
import {
  QuestJournalModel,
  MissionBrowserModel,
  SWG_QUEST_LIMITS,
  SWG_MISSION_TYPES,
} from './ui-mediators-wave2.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2) + u32(4) + flags(4) + code(4) + target(8) + value(4)

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const NUMERIC_ID_RE = /^-?\d{1,20}$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const MISSION_TYPE_SET = new Set(SWG_MISSION_TYPES);
const MISSION_TYPE_BY_CRC = new Map(
  SWG_MISSION_TYPES.filter((t) => t !== 'other').map((t) => [opcode(t), t]),
);

const KNOWN_PLANETS = Object.freeze([
  'tatooine',
  'naboo',
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'lok',
  'rori',
  'talus',
  'yavin4',
  'kashyyyk_main',
  'mustafar',
]);
const PLANET_NAME_BY_CRC = new Map(KNOWN_PLANETS.map((name) => [opcode(name), name]));

const DEFAULT_LIMITS = Object.freeze({
  maxActiveQuests: SWG_QUEST_LIMITS.maxActiveQuests,
  maxCompletedQuests: SWG_QUEST_LIMITS.maxCompletedQuests,
  maxTasksPerQuest: SWG_QUEST_LIMITS.maxTasksPerQuest,
  maxMissions: 200,
  maxActiveMissions: 32,
  maxWaypoints: 64,
  maxPinned: 32,
});

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  const backing = input.buffer;
  if (backing?.detached) throw new LoginError('protocol');
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function isForbiddenKey(key) {
  return FORBIDDEN_KEYS.has(key);
}

function sanitizeText(value, maxLength = 128) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return '';
  }
  const str = String(value);
  const wellFormed = typeof str.toWellFormed === 'function' ? str.toWellFormed() : str;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function toSafeKey(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || isForbiddenKey(trimmed)) return null;
    if (SAFE_KEY_RE.test(trimmed)) return trimmed;
    const cleaned = trimmed.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
    if (!cleaned || isForbiddenKey(cleaned) || !SAFE_KEY_RE.test(cleaned)) return null;
    return cleaned;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  return null;
}

function requireValidId(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || isForbiddenKey(trimmed)) return null;
    if (!SAFE_KEY_RE.test(trimmed)) return null;
    return trimmed;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  return null;
}

function parseNetworkIdString(value) {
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
    if (!NUMERIC_ID_RE.test(trimmed)) return null;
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

const MAX_SAFE_REWARD = 1_000_000_000;

function toFiniteNonNegInt(value, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value === 'bigint') {
    if (value < 0n) return fallback;
    const limit = BigInt(max);
    return value <= limit ? Number(value) : max;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    const n = Math.trunc(value);
    if (!Number.isSafeInteger(n)) return Math.min(Number.MAX_SAFE_INTEGER, max);
    return Math.min(n, max);
  }
  return fallback;
}

function safeAddInt(a, b) {
  const sum = a + b;
  return Number.isSafeInteger(sum) ? sum : Number.MAX_SAFE_INTEGER;
}

function toFiniteNumber(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

function clampCap(value, fallback, max = 1000) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < 1) return fallback;
  return Math.min(n, max);
}

function setBoundedMap(map, key, value, maxSize) {
  if (!map.has(key) && map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function formatStringId(sid, fallback = '') {
  if (typeof sid === 'string') return sanitizeText(sid, 64) || fallback;
  if (!sid || typeof sid !== 'object') return fallback;
  const text = sanitizeText(sid.name ?? sid.key ?? '', 64);
  if (text) return text;
  const table = sanitizeText(sid.table ?? '', 32);
  if (table) return table;
  return fallback;
}

function resolveMissionType(raw) {
  if (typeof raw === 'string') {
    const normalized = sanitizeText(raw, 32).toLowerCase();
    if (MISSION_TYPE_SET.has(normalized)) return normalized;
    for (const candidate of SWG_MISSION_TYPES) {
      if (candidate !== 'other' && normalized.includes(candidate)) return candidate;
    }
    return 'other';
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const crc = raw >>> 0;
    return MISSION_TYPE_BY_CRC.get(crc) ?? 'other';
  }
  return 'other';
}

function resolvePlanetName(planetOrCrc) {
  if (typeof planetOrCrc === 'string') {
    const s = sanitizeText(planetOrCrc, 32).toLowerCase();
    return s || null;
  }
  if (typeof planetOrCrc === 'number' && Number.isFinite(planetOrCrc)) {
    return PLANET_NAME_BY_CRC.get(planetOrCrc >>> 0) ?? null;
  }
  return null;
}

function sanitizeLocation(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const coords = loc.coordinates && typeof loc.coordinates === 'object'
    ? loc.coordinates
    : loc;
  const x = toFiniteNumber(coords.x, NaN);
  const y = toFiniteNumber(coords.y, 0);
  const z = toFiniteNumber(coords.z, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const sceneIdCrc = typeof loc.sceneIdCrc === 'number' && Number.isFinite(loc.sceneIdCrc)
    ? loc.sceneIdCrc >>> 0
    : 0;
  const planet = resolvePlanetName(loc.planet ?? loc.planetName ?? sceneIdCrc);
  return {
    x,
    y,
    z,
    cell: parseNetworkIdString(loc.cell ?? '0') ?? '0',
    sceneIdCrc,
    planet,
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

function makeDefaultClock(clockOpt) {
  if (typeof clockOpt === 'function') {
    let last = 0;
    return () => {
      const val = clockOpt();
      if (typeof val === 'number' && Number.isFinite(val)) {
        if (val > last) last = val;
        return last;
      }
      return last;
    };
  }
  let last = 0;
  return () => last;
}

function decodeObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    throw new LoginError('protocol');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = view.getUint16(0, true);
  if (memberCount !== 5) throw new LoginError('protocol');
  const r = new Reader(bytes);
  r.u16(); // memberCount
  r.u32(); // opcode
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  const parsed = parseParityControllerPayload(code, r);

  // Wave 1 (controller-messages.js) wraps results as { decoded, payload, raw }.
  // Waves 2-7 return { code, type, ...fields } directly.
  if (parsed && typeof parsed === 'object' && 'decoded' in parsed && 'payload' in parsed && !parsed.type) {
    const name = Object.hasOwn(CM_NAMES, code) ? CM_NAMES[code] : null;
    const inner = parsed.decoded && parsed.payload && typeof parsed.payload === 'object' && name
      ? { code, type: name, ...parsed.payload }
      : null;
    return {
      type: 'ObjControllerMessage',
      flags,
      code,
      target,
      value,
      decoded: Boolean(inner),
      payload: inner,
    };
  }

  const decoded = parsed !== undefined && parsed !== null;
  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    target,
    value,
    decoded,
    payload: decoded ? parsed : null,
  };
}

function makeEmptyFilter() {
  return {
    types: null,
    minReward: 0,
    maxReward: null,
    minDifficulty: 0,
    maxDifficulty: null,
    planet: null,
    query: '',
    sortKey: 'payment',
    sortDir: 'desc',
  };
}

export function createQuestTrackerRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxActiveQuests = clampCap(options.maxActiveQuests, DEFAULT_LIMITS.maxActiveQuests, 500);
  const maxCompletedQuests = clampCap(options.maxCompletedQuests, DEFAULT_LIMITS.maxCompletedQuests, 1000);
  const maxTasksPerQuest = clampCap(options.maxTasksPerQuest, DEFAULT_LIMITS.maxTasksPerQuest, 64);
  const maxMissions = clampCap(options.maxMissions, DEFAULT_LIMITS.maxMissions, 1000);
  const maxActiveMissions = clampCap(options.maxActiveMissions, DEFAULT_LIMITS.maxActiveMissions, 256);
  const maxWaypoints = clampCap(options.maxWaypoints, DEFAULT_LIMITS.maxWaypoints, 256);
  const maxPinned = clampCap(options.maxPinned, DEFAULT_LIMITS.maxPinned, 128);
  const maxSubscribers = clampCap(options.maxSubscribers, 64, 256);
  const readNow = makeDefaultClock(options.clock);

  let journal = new QuestJournalModel({ clock: readNow });
  let browser = new MissionBrowserModel({ maxMissions });
  let galaxyModel = new GalaxyMapTravelModel({ maxEntries: maxMissions });

  let questMetaById = new Map(); // id -> { rewards: { credits, xp, items }, networkId, planet, location, completedAtMs }
  let questTasksById = new Map(); // id -> Map(taskKey -> { key, title, currentCount, targetCount, completed, expiresAtMs, location })
  let browserMissionsById = new Map(); // id -> raw mission record
  let activeMissionsById = new Map(); // id -> active mission record
  let waypointsById = new Map(); // id -> waypoint record
  let pinnedIds = new Set(); // quest or mission IDs pinned to HUD helper
  let selectedQuestId = null;
  let currentFilter = makeEmptyFilter();
  let lastTerminalId = '0';
  let lastSequenceId = 0;
  let nextSequenceId = 1;
  let stats = { packetsApplied: 0, messagesApplied: 0, unknownPackets: 0 };

  const subscribers = new Set();

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime updates continue.
      }
    }
  }

  function nextSeq() {
    const seq = nextSequenceId & 0xff;
    nextSequenceId = (nextSequenceId + 1) & 0xff;
    if (nextSequenceId === 0) nextSequenceId = 1;
    return seq;
  }

  function getOrCreateQuestMeta(id, fallback = {}) {
    let meta = questMetaById.get(id);
    if (!meta) {
      meta = {
        id,
        title: sanitizeText(fallback.title ?? id, 64) || id,
        level: Math.max(1, toFiniteNonNegInt(fallback.level ?? 1, 1)),
        category: sanitizeText(fallback.category ?? 'general', 32) || 'general',
        completed: Boolean(fallback.completed),
        networkId: parseNetworkIdString(fallback.networkId ?? id) ?? null,
        planet: resolvePlanetName(fallback.planet ?? null),
        location: sanitizeLocation(fallback.location),
        credits: toFiniteNonNegInt(fallback.credits ?? fallback.rewards?.credits ?? 0, 0, MAX_SAFE_REWARD),
        xp: toFiniteNonNegInt(fallback.xp ?? fallback.rewards?.xp ?? 0, 0, MAX_SAFE_REWARD),
        items: Array.isArray(fallback.rewards?.items)
          ? fallback.rewards.items.slice(0, 16).map((item) => sanitizeText(item, 64)).filter(Boolean)
          : [],
        updatedAtMs: readNow(),
      };
      setBoundedMap(questMetaById, id, meta, maxActiveQuests + maxCompletedQuests);
    }
    return meta;
  }

  function ensureQuestRecord(id, overrides = {}) {
    const meta = getOrCreateQuestMeta(id, overrides);
    if (overrides.title !== undefined) {
      const t = sanitizeText(overrides.title, 64);
      if (t) meta.title = t;
    }
    if (overrides.level !== undefined) {
      meta.level = Math.max(1, toFiniteNonNegInt(overrides.level, meta.level));
    }
    if (overrides.category !== undefined) {
      const c = sanitizeText(overrides.category, 32);
      if (c) meta.category = c;
    }
    if (overrides.completed !== undefined) {
      meta.completed = Boolean(overrides.completed);
    }
    if (overrides.planet !== undefined) {
      meta.planet = resolvePlanetName(overrides.planet);
    }
    if (overrides.location !== undefined) {
      const loc = sanitizeLocation(overrides.location);
      if (loc) meta.location = loc;
    }
    if (overrides.networkId !== undefined) {
      const nid = parseNetworkIdString(overrides.networkId);
      if (nid) meta.networkId = nid;
    }
    if (overrides.credits !== undefined || overrides.rewards?.credits !== undefined) {
      meta.credits = toFiniteNonNegInt(overrides.credits ?? overrides.rewards?.credits, meta.credits, MAX_SAFE_REWARD);
    }
    if (overrides.xp !== undefined || overrides.rewards?.xp !== undefined) {
      meta.xp = toFiniteNonNegInt(overrides.xp ?? overrides.rewards?.xp, meta.xp, MAX_SAFE_REWARD);
    }
    if (Array.isArray(overrides.rewards?.items)) {
      meta.items = overrides.rewards.items
        .slice(0, 16)
        .map((item) => sanitizeText(item, 64))
        .filter(Boolean);
    }
    const now = readNow();
    meta.updatedAtMs = now;

    if (!questTasksById.has(id)) {
      setBoundedMap(questTasksById, id, new Map(), maxActiveQuests + maxCompletedQuests);
    }
    const taskMap = questTasksById.get(id);

    if (Array.isArray(overrides.tasks)) {
      const limit = Math.min(overrides.tasks.length, maxTasksPerQuest);
      for (let i = 0; i < limit; i += 1) {
        if (!Object.hasOwn(overrides.tasks, i)) continue;
        const rawTask = overrides.tasks[i];
        if (!rawTask || typeof rawTask !== 'object') continue;
        const tKey = toSafeKey(rawTask.key ?? rawTask.taskId ?? `task_${i}`);
        if (!tKey) continue;
        const targetCount = Math.max(1, toFiniteNonNegInt(rawTask.targetCount ?? rawTask.counterMax ?? 1, 1));
        const currentCount = Math.min(targetCount, toFiniteNonNegInt(rawTask.currentCount ?? rawTask.counter ?? 0, 0));
        const expiresAtMs = typeof rawTask.expiresAtMs === 'number' && Number.isFinite(rawTask.expiresAtMs)
          ? rawTask.expiresAtMs
          : null;
        const loc = sanitizeLocation(rawTask.location);
        setBoundedMap(
          taskMap,
          tKey,
          {
            key: tKey,
            title: sanitizeText(rawTask.title ?? tKey, 64) || tKey,
            currentCount,
            targetCount,
            completed: Boolean(rawTask.completed) || currentCount >= targetCount,
            expiresAtMs,
            location: loc,
          },
          maxTasksPerQuest,
        );
      }
    }

    syncQuestToJournal(id, now);
    enforceQuestCaps();
    return meta;
  }

  function syncQuestToJournal(id, now = readNow()) {
    const meta = questMetaById.get(id);
    if (!meta) return;
    const taskMap = questTasksById.get(id);
    const tasks = taskMap ? [...taskMap.values()] : [];
    journal.upsertQuest(
      {
        key: id,
        title: meta.title,
        level: meta.level,
        category: meta.category,
        completed: meta.completed,
        tasks,
      },
      { now },
    );
    syncHelperToJournal();
  }

  function enforceQuestCaps() {
    const snap = journal.getSnapshot({ now: readNow() });
    const liveIds = new Set([
      ...snap.active.map((q) => q.key),
      ...snap.completed.map((q) => q.key),
    ]);
    for (const id of [...questMetaById.keys()]) {
      if (!liveIds.has(id)) {
        questMetaById.delete(id);
        questTasksById.delete(id);
        pinnedIds.delete(id);
        if (selectedQuestId === id) selectedQuestId = null;
      }
    }
    const active = [...snap.active];
    const completed = [...snap.completed];
    while (active.length > maxActiveQuests) {
      const oldest = active.shift();
      if (oldest) {
        journal.removeQuest(oldest.key);
        questMetaById.delete(oldest.key);
        questTasksById.delete(oldest.key);
        pinnedIds.delete(oldest.key);
        if (selectedQuestId === oldest.key) selectedQuestId = null;
      }
    }
    while (completed.length > maxCompletedQuests) {
      const oldest = completed.shift();
      if (oldest) {
        journal.removeQuest(oldest.key);
        questMetaById.delete(oldest.key);
        questTasksById.delete(oldest.key);
        pinnedIds.delete(oldest.key);
        if (selectedQuestId === oldest.key) selectedQuestId = null;
      }
    }
  }

  function syncHelperToJournal() {
    const snap = journal.getSnapshot({ now: readNow() });
    const activeSet = new Set(snap.active.map((q) => q.key));
    if (selectedQuestId && pinnedIds.has(selectedQuestId) && activeSet.has(selectedQuestId)) {
      journal.setHelper(selectedQuestId);
      return;
    }
    for (const id of pinnedIds) {
      if (activeSet.has(id)) {
        journal.setHelper(id);
        return;
      }
    }
    journal.setHelper(null);
  }

  function syncBrowserMissions() {
    browser.setMissions([...browserMissionsById.values()]);
    applyFilterToBrowser();
  }

  function applyFilterToBrowser() {
    browser.setFilter({
      types: currentFilter.types ? [...currentFilter.types] : null,
      minDifficulty: currentFilter.minDifficulty,
      maxDifficulty: currentFilter.maxDifficulty === null ? Number.MAX_SAFE_INTEGER : currentFilter.maxDifficulty,
      minReward: currentFilter.minReward,
      maxReward: currentFilter.maxReward === null ? Number.MAX_SAFE_INTEGER : currentFilter.maxReward,
      query: currentFilter.query,
    });
    browser.setSort(currentFilter.sortKey, currentFilter.sortDir);
  }

  function upsertBrowserMission(raw) {
    if (!raw || typeof raw !== 'object') return false;
    const id = toSafeKey(raw.key ?? raw.missionData ?? raw.idMissionData ?? raw.id);
    if (!id) return false;
    const networkId = parseNetworkIdString(raw.networkId ?? raw.missionData ?? raw.idMissionData ?? raw.id);
    const entry = {
      key: id,
      networkId: networkId ?? null,
      type: resolveMissionType(raw.type ?? raw.missionType),
      creator: sanitizeText(raw.creator ?? raw.creatorName ?? raw.missionCreator ?? 'Unknown', 48) || 'Unknown',
      title: formatStringId(raw.title, sanitizeText(raw.titleText ?? `Mission ${id}`, 64)) || `Mission ${id}`,
      description: formatStringId(raw.description, ''),
      planet: resolvePlanetName(raw.planet ?? raw.startLocationPlanetName ?? raw.endLocationPlanetName),
      startRegion: sanitizeText(raw.startRegion ?? raw.startLocationRegionName ?? '', 64),
      endRegion: sanitizeText(raw.endRegion ?? raw.endLocationRegionName ?? '', 64),
      endPlanet: resolvePlanetName(raw.endPlanet ?? raw.endLocationPlanetName),
      targetName: sanitizeText(raw.targetName ?? '', 64),
      difficulty: toFiniteNonNegInt(raw.difficulty ?? 0, 0),
      payment: toFiniteNonNegInt(raw.payment ?? raw.reward ?? 0, 0),
      bond: toFiniteNonNegInt(raw.bond ?? 0, 0),
      distance: toFiniteNumber(raw.distance ?? 0, 0) >= 0 ? toFiniteNumber(raw.distance ?? 0, 0) : 0,
      terminalId: parseNetworkIdString(raw.terminalId ?? lastTerminalId) ?? '0',
      bountyTerminal: Boolean(raw.bountyTerminal),
      timeLimit: toFiniteNonNegInt(raw.timeLimit ?? 0, 0),
      timeExpiration: toFiniteNonNegInt(raw.timeExpiration ?? 0, 0),
      profession: sanitizeText(raw.profession ?? '', 48),
      factionName: sanitizeText(raw.factionName ?? '', 32),
      location: sanitizeLocation(raw.location ?? raw.endLocation ?? raw.startLocation),
    };
    setBoundedMap(browserMissionsById, id, entry, maxMissions);
    return true;
  }

  function upsertActiveMission(id, raw = {}) {
    const safeId = toSafeKey(id);
    if (!safeId) return false;
    const prev = activeMissionsById.get(safeId) ?? browserMissionsById.get(safeId) ?? {};
    const networkId = parseNetworkIdString(raw.networkId ?? prev.networkId ?? safeId);
    const waypointRaw = raw.waypoint && typeof raw.waypoint === 'object' ? raw.waypoint : null;
    const waypointLoc = waypointRaw ? sanitizeLocation(waypointRaw.location) : null;
    const entry = {
      key: safeId,
      networkId: networkId ?? null,
      type: resolveMissionType(raw.type ?? raw.missionType ?? prev.type),
      creator: sanitizeText(raw.creator ?? raw.missionCreator ?? prev.creator ?? 'Unknown', 48) || 'Unknown',
      title: formatStringId(raw.title ?? prev.title, `Mission ${safeId}`) || `Mission ${safeId}`,
      description: formatStringId(raw.description ?? prev.description, ''),
      planet: resolvePlanetName(
        raw.planet ??
        raw.startLocation?.sceneIdCrc ??
        raw.endLocation?.sceneIdCrc ??
        waypointLoc?.planet ??
        prev.planet,
      ),
      targetName: sanitizeText(raw.targetName ?? prev.targetName ?? '', 64),
      difficulty: toFiniteNonNegInt(raw.difficulty ?? prev.difficulty ?? 0, 0),
      payment: toFiniteNonNegInt(raw.payment ?? raw.reward ?? prev.payment ?? 0, 0),
      bond: toFiniteNonNegInt(raw.bond ?? prev.bond ?? 0, 0),
      status: toFiniteNonNegInt(raw.status ?? prev.status ?? 1, 1),
      terminalId: parseNetworkIdString(raw.terminalId ?? prev.terminalId ?? lastTerminalId) ?? '0',
      startLocation: sanitizeLocation(raw.startLocation ?? prev.startLocation),
      endLocation: sanitizeLocation(raw.endLocation ?? prev.endLocation ?? waypointLoc),
      waypoint: waypointLoc
        ? {
            name: sanitizeText(waypointRaw.name ?? '', 64),
            networkId: parseNetworkIdString(waypointRaw.networkId ?? '0') ?? '0',
            color: toFiniteNonNegInt(waypointRaw.color ?? 0, 0),
            active: Boolean(waypointRaw.active),
            location: waypointLoc,
          }
        : (prev.waypoint ?? null),
      acceptedAtMs: prev.acceptedAtMs ?? readNow(),
    };
    setBoundedMap(activeMissionsById, safeId, entry, maxActiveMissions);
    if (entry.waypoint && entry.waypoint.location) {
      upsertWaypoint(entry.waypoint.networkId !== '0' ? entry.waypoint.networkId : `wp_${safeId}`, {
        name: entry.waypoint.name || entry.title,
        location: entry.waypoint.location,
        planet: entry.waypoint.location.planet ?? entry.planet,
        active: entry.waypoint.active,
        visible: true,
        color: String(entry.waypoint.color),
        sourceId: safeId,
      });
    }
    return true;
  }

  function upsertWaypoint(rawId, raw = {}) {
    const id = toSafeKey(rawId);
    if (!id) return false;
    const prev = waypointsById.get(id) ?? {};
    const loc = sanitizeLocation(raw.location ?? prev.location);
    const entry = {
      key: id,
      networkId: parseNetworkIdString(raw.networkId ?? prev.networkId ?? id),
      name: sanitizeText(raw.name ?? raw.regionName ?? raw.objectName ?? prev.name ?? `Waypoint ${id}`, 64),
      planet: resolvePlanetName(raw.planet ?? raw.planetName ?? loc?.planet ?? prev.planet),
      location: loc,
      cell: parseNetworkIdString(raw.cell ?? loc?.cell ?? prev.cell ?? '0') ?? '0',
      active: raw.active !== undefined ? Boolean(raw.active) : Boolean(raw.waypointActive ?? prev.active),
      visible: raw.visible !== undefined ? Boolean(raw.visible) : Boolean(raw.waypointVisible ?? prev.visible ?? true),
      color: sanitizeText(raw.color ?? raw.waypointColor ?? prev.color ?? 'blue', 24) || 'blue',
      sourceId: toSafeKey(raw.sourceId ?? prev.sourceId ?? '') ?? null,
    };
    setBoundedMap(waypointsById, id, entry, maxWaypoints);
    return true;
  }

  function applyQuestTaskCounter(msg) {
    const id = toSafeKey(msg.questName);
    if (!id) return false;
    ensureQuestRecord(id, { title: sanitizeText(msg.questName, 64) || id });
    const taskKey = toSafeKey(`task_${toFiniteNonNegInt(msg.taskId, 0)}`);
    if (!taskKey) return false;
    const taskMap = questTasksById.get(id);
    const prev = taskMap.get(taskKey);
    const targetCount = Math.max(1, toFiniteNonNegInt(msg.counterMax, prev?.targetCount ?? 1));
    const currentCount = Math.min(targetCount, toFiniteNonNegInt(msg.counter, 0));
    setBoundedMap(
      taskMap,
      taskKey,
      {
        key: taskKey,
        title: sanitizeText(msg.sourceName || prev?.title || taskKey, 64) || taskKey,
        currentCount,
        targetCount,
        completed: currentCount >= targetCount,
        expiresAtMs: prev?.expiresAtMs ?? null,
        location: prev?.location ?? null,
      },
      maxTasksPerQuest,
    );
    syncQuestToJournal(id);
    return true;
  }

  function applyQuestTaskTimer(msg) {
    const id = toSafeKey(msg.questName);
    if (!id) return false;
    ensureQuestRecord(id, { title: sanitizeText(msg.questName, 64) || id });
    const taskKey = toSafeKey(`task_${toFiniteNonNegInt(msg.taskId, 0)}`);
    if (!taskKey) return false;
    const taskMap = questTasksById.get(id);
    const prev = taskMap.get(taskKey);
    const now = readNow();
    const timerSec = toFiniteNumber(msg.timerLength, 0);
    const expiresAtMs = timerSec > 0 ? now + Math.trunc(timerSec * 1000) : null;
    setBoundedMap(
      taskMap,
      taskKey,
      {
        key: taskKey,
        title: sanitizeText(msg.sourceName || prev?.title || taskKey, 64) || taskKey,
        currentCount: prev?.currentCount ?? 0,
        targetCount: prev?.targetCount ?? 1,
        completed: prev?.completed ?? false,
        expiresAtMs,
        location: prev?.location ?? null,
      },
      maxTasksPerQuest,
    );
    syncQuestToJournal(id, now);
    return true;
  }

  function applyQuestTaskLocation(msg) {
    const id = toSafeKey(msg.questName);
    if (!id) return false;
    const loc = sanitizeLocation(msg.location);
    ensureQuestRecord(id, {
      title: sanitizeText(msg.questName, 64) || id,
      ...(loc ? { location: loc, planet: loc.planet } : {}),
    });
    const taskKey = toSafeKey(`task_${toFiniteNonNegInt(msg.taskId, 0)}`);
    if (!taskKey) return false;
    const taskMap = questTasksById.get(id);
    const prev = taskMap.get(taskKey);
    setBoundedMap(
      taskMap,
      taskKey,
      {
        key: taskKey,
        title: prev?.title ?? taskKey,
        currentCount: prev?.currentCount ?? 0,
        targetCount: prev?.targetCount ?? 1,
        completed: prev?.completed ?? false,
        expiresAtMs: prev?.expiresAtMs ?? null,
        location: loc,
      },
      maxTasksPerQuest,
    );
    if (loc) {
      upsertWaypoint(`wp_${id}_${taskKey}`, {
        name: `${questMetaById.get(id)?.title ?? id}: ${prev?.title ?? taskKey}`,
        location: loc,
        planet: loc.planet,
        active: true,
        visible: true,
        color: 'gold',
        sourceId: id,
      });
    }
    syncQuestToJournal(id);
    return true;
  }

  function applyObjectMessage(msg) {
    if (msg.wireTag === OBJECT_TAGS.MISO && msg.fields && typeof msg.fields === 'object') {
      const id = toSafeKey(msg.target);
      if (!id) return false;
      const fields = msg.fields;
      const isBaseline = msg.type === 'BaselinesMessage';
      const prev = activeMissionsById.get(id) ?? browserMissionsById.get(id) ?? {};
      const merged = isBaseline ? { ...fields } : { ...prev, ...fields };
      if (Object.hasOwn(fields, 'reward')) merged.payment = fields.reward;
      if (Object.hasOwn(fields, 'missionType')) merged.type = fields.missionType;
      upsertActiveMission(id, {
        ...merged,
        networkId: msg.target,
      });
      return true;
    }
    if (msg.wireTag === OBJECT_TAGS.WAYP && msg.fields && typeof msg.fields === 'object') {
      const id = toSafeKey(msg.target);
      if (!id) return false;
      const fields = msg.fields;
      const prev = waypointsById.get(id) ?? {};
      const rawLoc = fields.location
        ? {
            coordinates: fields.location,
            cell: fields.cell ?? prev.cell ?? '0',
            planet: fields.planetName ?? prev.planet,
          }
        : prev.location;
      upsertWaypoint(id, {
        networkId: msg.target,
        name: fields.regionName ?? fields.objectName ?? prev.name,
        planet: fields.planetName ?? prev.planet,
        location: rawLoc,
        cell: fields.cell ?? prev.cell,
        active: fields.waypointActive ?? prev.active,
        visible: fields.waypointVisible ?? prev.visible,
        color: fields.waypointColor ?? prev.color,
      });
      return true;
    }
    return false;
  }

  function applySingleMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return false;
    }

    switch (msg.type) {
      case 'ObjControllerMessage':
        if (msg.decoded && msg.payload) {
          return applySingleMessage(msg.payload);
        }
        return false;

      case 'BaselinesMessage':
      case 'DeltasMessage':
        return applyObjectMessage(msg);

      case 'PopulateMissionBrowserMessage': {
        if (!Array.isArray(msg.missions)) return false;
        galaxyModel.apply(msg);
        for (let i = 0; i < Math.min(msg.missions.length, maxMissions); i += 1) {
          if (!Object.hasOwn(msg.missions, i)) continue;
          const mid = toSafeKey(msg.missions[i]);
          if (!mid) continue;
          if (!browserMissionsById.has(mid)) {
            upsertBrowserMission({ key: mid, networkId: mid, title: `Mission ${mid}` });
          }
        }
        syncBrowserMissions();
        return true;
      }

      case 'CM_missionListResponse': {
        if (!Array.isArray(msg.entries)) return false;
        lastSequenceId = toFiniteNonNegInt(msg.sequenceId, 0) & 0xff;
        const limit = Math.min(msg.entries.length, maxMissions);
        for (let i = 0; i < limit; i += 1) {
          if (!Object.hasOwn(msg.entries, i)) continue;
          const entry = msg.entries[i];
          if (!entry || typeof entry !== 'object') continue;
          upsertBrowserMission({
            ...entry,
            bountyTerminal: Boolean(msg.bountyTerminal),
          });
        }
        syncBrowserMissions();
        return true;
      }

      case 'CM_missionDetailsResponse': {
        const id = toSafeKey(msg.idMissionData);
        if (!id) return false;
        lastSequenceId = toFiniteNonNegInt(msg.sequenceId, 0) & 0xff;
        const existing = browserMissionsById.get(id) ?? {};
        upsertBrowserMission({
          ...existing,
          key: id,
          networkId: msg.idMissionData,
          type: msg.missionType ?? existing.type,
          missionType: msg.missionType ?? existing.type,
          payment: msg.reward ?? existing.payment,
          reward: msg.reward ?? existing.payment,
          bond: msg.bond ?? existing.bond,
          timeExpiration: msg.timeExpiration ?? existing.timeExpiration,
          timeLimit: msg.timeLimit ?? existing.timeLimit,
          profession: msg.profession ?? existing.profession,
          factionName: msg.factionName ?? existing.factionName,
          creator: msg.tokenOwner?.objectName ?? existing.creator,
          targetName: msg.tokenTarget?.objectName ?? existing.targetName,
          startLocationPlanetName: msg.tokenStart?.planetName ?? existing.planet,
          endLocationPlanetName: msg.tokenEnd?.planetName ?? existing.endPlanet,
          location: msg.tokenEnd?.location
            ? { coordinates: msg.tokenEnd.location, planet: msg.tokenEnd.planetName ?? existing.endPlanet }
            : existing.location,
        });
        syncBrowserMissions();
        return true;
      }

      case 'CM_missionAcceptResponse': {
        const id = toSafeKey(msg.missionObjectId);
        if (!id) return false;
        lastSequenceId = toFiniteNonNegInt(msg.sequenceId, 0) & 0xff;
        if (msg.success) {
          const fromBrowser = browserMissionsById.get(id);
          upsertActiveMission(id, {
            ...(fromBrowser ?? {}),
            networkId: msg.missionObjectId,
            status: 1,
          });
          browserMissionsById.delete(id);
          syncBrowserMissions();
        }
        return true;
      }

      case 'CM_missionRemoveResponse': {
        const id = toSafeKey(msg.missionObjectId);
        if (!id) return false;
        lastSequenceId = toFiniteNonNegInt(msg.sequenceId, 0) & 0xff;
        if (msg.success) {
          activeMissionsById.delete(id);
          browserMissionsById.delete(id);
          pinnedIds.delete(id);
          syncBrowserMissions();
        }
        return true;
      }

      case 'CM_missionCreateResponse': {
        const id = toSafeKey(msg.missionObjectId);
        if (!id) return false;
        lastSequenceId = toFiniteNonNegInt(msg.sequenceId, 0) & 0xff;
        if (msg.success) {
          upsertBrowserMission({ key: id, networkId: msg.missionObjectId, title: `Mission ${id}` });
          syncBrowserMissions();
        }
        return true;
      }

      case 'CM_setCurrentQuest': {
        const rawVal = toFiniteNonNegInt(msg.value, 0);
        const id = toSafeKey(`quest_${rawVal}`);
        if (!id) return false;
        ensureQuestRecord(id, { completed: false });
        selectedQuestId = id;
        syncHelperToJournal();
        return true;
      }

      case 'CM_requestActivateQuest':
      case 'CM_forceActivateQuest': {
        const rawVal = toFiniteNonNegInt(msg.value, 0);
        const id = toSafeKey(`quest_${rawVal}`);
        if (!id) return false;
        ensureQuestRecord(id, { completed: false });
        if (!selectedQuestId) selectedQuestId = id;
        return true;
      }

      case 'CM_requestCompleteQuest': {
        const rawVal = toFiniteNonNegInt(msg.value, 0);
        const id = toSafeKey(`quest_${rawVal}`);
        if (!id) return false;
        ensureQuestRecord(id, { completed: true });
        pinnedIds.delete(id);
        syncHelperToJournal();
        return true;
      }

      case 'CM_abandonPlayerQuest': {
        const id = toSafeKey(msg.id);
        if (!id) return false;
        journal.removeQuest(id);
        questMetaById.delete(id);
        questTasksById.delete(id);
        pinnedIds.delete(id);
        if (selectedQuestId === id) selectedQuestId = null;
        syncHelperToJournal();
        return true;
      }

      case 'CM_questTaskCounterData':
        return applyQuestTaskCounter(msg);

      case 'CM_questTaskTimerData':
        return applyQuestTaskTimer(msg);

      case 'CM_questTaskLocationData':
        return applyQuestTaskLocation(msg);

      // Direct structured messages supported via applyMessage()
      case 'QuestUpsert': {
        const id = toSafeKey(msg.key ?? msg.id);
        if (!id) return false;
        ensureQuestRecord(id, msg);
        if (msg.completed) {
          pinnedIds.delete(id);
          syncHelperToJournal();
        }
        return true;
      }

      case 'QuestRemove': {
        const id = toSafeKey(msg.key ?? msg.id);
        if (!id) return false;
        const removed = journal.removeQuest(id);
        questMetaById.delete(id);
        questTasksById.delete(id);
        pinnedIds.delete(id);
        if (selectedQuestId === id) selectedQuestId = null;
        syncHelperToJournal();
        return removed;
      }

      case 'MissionAbort': {
        const id = toSafeKey(msg.id ?? msg.missionObjectId);
        if (!id) return false;
        activeMissionsById.delete(id);
        pinnedIds.delete(id);
        return true;
      }

      case 'MissionUpsert': {
        const missionMsg = { ...msg, type: msg.missionType ?? 'other' };
        const ok = msg.active
          ? upsertActiveMission(msg.key ?? msg.id, missionMsg)
          : upsertBrowserMission(missionMsg);
        if (ok && !msg.active) syncBrowserMissions();
        return ok;
      }

      case 'WaypointUpsert': {
        return upsertWaypoint(msg.key ?? msg.id, msg);
      }

      default:
        return false;
    }
  }

  function applyMessage(msg) {
    const handled = applySingleMessage(msg);
    if (handled) {
      stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
      notify();
    }
    return handled;
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes);
    if (viewBytes.byteLength < 6) throw new LoginError('protocol');
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const cmd = dv.getUint32(2, true);
    let parsed;
    if (cmd === OPCODE_OBJ_CONTROLLER) {
      parsed = decodeObjControllerEnvelope(viewBytes);
    } else if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
      parsed = parseParityObjectMessage(viewBytes);
    } else {
      parsed = parseParityMessage(viewBytes);
    }
    if (!parsed) {
      stats = { ...stats, unknownPackets: stats.unknownPackets + 1 };
      return undefined;
    }
    stats = { ...stats, packetsApplied: stats.packetsApplied + 1 };
    const handled = applySingleMessage(parsed);
    if (handled) {
      stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
      notify();
    }
    return parsed;
  }

  function selectQuest(id) {
    if (id === null) {
      selectedQuestId = null;
      syncHelperToJournal();
      notify();
      return true;
    }
    const valid = requireValidId(id);
    if (!valid) return false;
    if (!questMetaById.has(valid)) return false;
    selectedQuestId = valid;
    syncHelperToJournal();
    notify();
    return true;
  }

  function toggleTracked(id) {
    const valid = requireValidId(id);
    if (!valid) return false;
    const isKnownQuest = questMetaById.has(valid) && !questMetaById.get(valid)?.completed;
    const isKnownMission = activeMissionsById.has(valid) || browserMissionsById.has(valid);
    if (!isKnownQuest && !isKnownMission && !pinnedIds.has(valid)) {
      return false;
    }
    if (pinnedIds.has(valid)) {
      pinnedIds.delete(valid);
      syncHelperToJournal();
      notify();
      return false;
    }
    if (pinnedIds.size >= maxPinned) {
      const oldest = pinnedIds.values().next().value;
      if (oldest !== undefined) pinnedIds.delete(oldest);
    }
    pinnedIds.add(valid);
    syncHelperToJournal();
    notify();
    return true;
  }

  function setFilter(filter) {
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return false;
    if (Object.hasOwn(filter, 'reset') && filter.reset === true) {
      currentFilter = makeEmptyFilter();
      applyFilterToBrowser();
      notify();
      return true;
    }
    const next = { ...currentFilter };

    if (Object.hasOwn(filter, 'type') || Object.hasOwn(filter, 'types')) {
      const rawTypes = Object.hasOwn(filter, 'types') ? filter.types : filter.type;
      if (rawTypes === null || rawTypes === '' || rawTypes === 'all') {
        next.types = null;
      } else if (typeof rawTypes === 'string') {
        const t = sanitizeText(rawTypes, 32).toLowerCase();
        next.types = MISSION_TYPE_SET.has(t) ? [t] : null;
      } else if (Array.isArray(rawTypes)) {
        const cleaned = rawTypes
          .map((t) => sanitizeText(t, 32).toLowerCase())
          .filter((t) => MISSION_TYPE_SET.has(t));
        next.types = cleaned.length > 0 ? [...new Set(cleaned)] : null;
      }
    }

    if (Object.hasOwn(filter, 'minReward') || Object.hasOwn(filter, 'minPayout')) {
      const raw = Object.hasOwn(filter, 'minPayout') ? filter.minPayout : filter.minReward;
      next.minReward = raw === null || raw === '' ? 0 : toFiniteNonNegInt(raw, 0);
    }
    if (Object.hasOwn(filter, 'maxReward') || Object.hasOwn(filter, 'maxPayout')) {
      const raw = Object.hasOwn(filter, 'maxPayout') ? filter.maxPayout : filter.maxReward;
      next.maxReward = raw === null || raw === ''
        ? null
        : (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : null);
    }
    if (Object.hasOwn(filter, 'minDifficulty')) {
      next.minDifficulty = filter.minDifficulty === null || filter.minDifficulty === ''
        ? 0
        : toFiniteNonNegInt(filter.minDifficulty, 0);
    }
    if (Object.hasOwn(filter, 'maxDifficulty')) {
      next.maxDifficulty = filter.maxDifficulty === null || filter.maxDifficulty === ''
        ? null
        : (typeof filter.maxDifficulty === 'number' && Number.isFinite(filter.maxDifficulty) && filter.maxDifficulty >= 0
            ? Math.trunc(filter.maxDifficulty)
            : null);
    }
    if (Object.hasOwn(filter, 'planet')) {
      next.planet = filter.planet === null || filter.planet === '' || filter.planet === 'all'
        ? null
        : resolvePlanetName(filter.planet);
    }
    if (Object.hasOwn(filter, 'query') || Object.hasOwn(filter, 'search')) {
      const raw = Object.hasOwn(filter, 'search') ? filter.search : filter.query;
      next.query = sanitizeText(raw ?? '', 64).toLowerCase();
    }
    if (Object.hasOwn(filter, 'sortKey') && typeof filter.sortKey === 'string') {
      const validSort = new Set(['creator', 'title', 'payment', 'difficulty', 'distance']);
      if (validSort.has(filter.sortKey)) next.sortKey = filter.sortKey;
    }
    if (Object.hasOwn(filter, 'sortDir') && (filter.sortDir === 'asc' || filter.sortDir === 'desc')) {
      next.sortDir = filter.sortDir;
    }

    currentFilter = next;
    applyFilterToBrowser();
    notify();
    return true;
  }

  function resolveNumericId(id, sourceMapList) {
    const valid = requireValidId(id);
    if (!valid) throw new LoginError('invalidMessage');
    const direct = parseNetworkIdString(valid);
    if (direct) return direct;
    for (const map of sourceMapList) {
      const rec = map.get(valid);
      if (rec?.networkId) {
        const nid = parseNetworkIdString(rec.networkId);
        if (nid) return nid;
      }
    }
    throw new LoginError('invalidMessage');
  }

  function buildAcceptMission(id, buildOpts = {}) {
    const missionObjectId = resolveNumericId(id, [browserMissionsById, activeMissionsById]);
    const o = buildOpts && typeof buildOpts === 'object' ? buildOpts : {};
    const missionRec = browserMissionsById.get(toSafeKey(id)) ?? activeMissionsById.get(toSafeKey(id));
    const terminalId = parseNetworkIdString(o.terminalId ?? missionRec?.terminalId ?? lastTerminalId) ?? '0';
    const sequenceId = Number.isInteger(o.sequenceId) && o.sequenceId >= 0 && o.sequenceId <= 255
      ? o.sequenceId
      : nextSeq();
    lastTerminalId = terminalId;
    const rawPayload = encodeMissionAcceptRequest({
      missionObjectId,
      terminalId,
      sequenceId,
    });
    return encodeObjControllerMessage({
      flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
      code: CONTROLLER_WAVE3_CODES.CM_missionAcceptRequest,
      target: missionObjectId,
      value: 0,
      rawPayload,
    });
  }

  function buildAbortMission(id) {
    const missionObjectId = resolveNumericId(id, [activeMissionsById, browserMissionsById]);
    const rawPayload = encodeMissionAbort({ id: missionObjectId });
    return encodeObjControllerMessage({
      flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
      code: CONTROLLER_WAVE3_CODES.CM_missionAbort,
      target: missionObjectId,
      value: 0,
      rawPayload,
    });
  }

  function buildCreateWaypoint(id) {
    const targetId = resolveNumericId(id, [activeMissionsById, browserMissionsById, questMetaById, waypointsById]);
    const rawPayload = encodeGetWaypointForObject({ id: targetId });
    return encodeObjControllerMessage({
      flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
      code: CONTROLLER_WAVE5_CODES.CM_getWaypointForObject,
      target: targetId,
      value: 0,
      rawPayload,
    });
  }

  function buildEnrichedQuest(q) {
    const meta = questMetaById.get(q.key);
    const taskMap = questTasksById.get(q.key);
    const tasks = q.tasks.map((t) => {
      const extra = taskMap?.get(t.key);
      return {
        ...t,
        location: extra?.location ? { ...extra.location } : null,
      };
    });
    return {
      ...q,
      id: q.key,
      networkId: meta?.networkId ?? null,
      planet: meta?.planet ?? null,
      location: meta?.location ? { ...meta.location } : null,
      pinned: pinnedIds.has(q.key),
      selected: selectedQuestId === q.key,
      rewards: {
        credits: meta?.credits ?? 0,
        xp: meta?.xp ?? 0,
        items: meta?.items ? [...meta.items] : [],
      },
      tasks,
    };
  }

  function getSnapshot() {
    const now = readNow();
    const journalSnap = journal.getSnapshot({ now });
    const activeQuests = journalSnap.active.map(buildEnrichedQuest);
    const completedQuests = journalSnap.completed.map(buildEnrichedQuest);

    const browserFiltered = browser.getFiltered()
      .map((m) => {
        const extra = browserMissionsById.get(m.key) ?? {};
        return {
          ...m,
          id: m.key,
          networkId: extra.networkId ?? null,
          description: extra.description ?? '',
          startRegion: extra.startRegion ?? '',
          endRegion: extra.endRegion ?? '',
          endPlanet: extra.endPlanet ?? null,
          targetName: extra.targetName ?? '',
          bond: extra.bond ?? 0,
          terminalId: extra.terminalId ?? '0',
          bountyTerminal: Boolean(extra.bountyTerminal),
          timeLimit: extra.timeLimit ?? 0,
          timeExpiration: extra.timeExpiration ?? 0,
          profession: extra.profession ?? '',
          factionName: extra.factionName ?? '',
          location: extra.location ? { ...extra.location } : null,
          pinned: pinnedIds.has(m.key),
        };
      })
      .filter((m) => !currentFilter.planet || m.planet === currentFilter.planet || m.endPlanet === currentFilter.planet);

    const activeMissions = [...activeMissionsById.values()].map((m) => ({
      ...m,
      id: m.key,
      startLocation: m.startLocation ? { ...m.startLocation } : null,
      endLocation: m.endLocation ? { ...m.endLocation } : null,
      waypoint: m.waypoint
        ? { ...m.waypoint, location: m.waypoint.location ? { ...m.waypoint.location } : null }
        : null,
      pinned: pinnedIds.has(m.key),
    }));

    const waypoints = [...waypointsById.values()].map((w) => ({
      ...w,
      id: w.key,
      location: w.location ? { ...w.location } : null,
    }));

    const pinnedObjectives = [];
    for (const pid of pinnedIds) {
      const aq = activeQuests.find((q) => q.key === pid);
      if (aq) {
        const incomplete = aq.tasks.filter((t) => !t.completed);
        const shownTasks = incomplete.length > 0 ? incomplete : aq.tasks;
        pinnedObjectives.push({
          id: aq.key,
          kind: 'quest',
          title: aq.title,
          planet: aq.planet,
          credits: aq.rewards.credits,
          xp: aq.rewards.xp,
          tasks: shownTasks,
        });
        continue;
      }
      const am = activeMissions.find((m) => m.key === pid);
      if (am) {
        pinnedObjectives.push({
          id: am.key,
          kind: 'mission',
          title: am.title,
          planet: am.planet,
          credits: am.payment,
          xp: 0,
          tasks: [],
        });
        continue;
      }
      const bm = browserFiltered.find((m) => m.key === pid) ?? browserMissionsById.get(pid);
      if (bm) {
        pinnedObjectives.push({
          id: bm.key,
          kind: 'mission',
          title: bm.title,
          planet: bm.planet ?? null,
          credits: bm.payment ?? 0,
          xp: 0,
          tasks: [],
        });
      }
    }

    const activeQuestCredits = activeQuests.reduce((sum, q) => safeAddInt(sum, q.rewards.credits), 0);
    const activeQuestXp = activeQuests.reduce((sum, q) => safeAddInt(sum, q.rewards.xp), 0);
    const completedQuestCredits = completedQuests.reduce((sum, q) => safeAddInt(sum, q.rewards.credits), 0);
    const completedQuestXp = completedQuests.reduce((sum, q) => safeAddInt(sum, q.rewards.xp), 0);
    const activeMissionCredits = activeMissions.reduce((sum, m) => safeAddInt(sum, m.payment), 0);
    const browserMissionCredits = browserFiltered.reduce((sum, m) => safeAddInt(sum, m.payment), 0);
    const pinnedCredits = pinnedObjectives.reduce((sum, p) => safeAddInt(sum, p.credits), 0);

    return deepFreeze({
      activeQuests,
      completedQuests,
      selectedQuestId,
      helper: journalSnap.helper,
      missionBrowser: {
        total: browserMissionsById.size,
        listings: browserFiltered,
        filter: {
          types: currentFilter.types ? [...currentFilter.types] : null,
          minReward: currentFilter.minReward,
          maxReward: currentFilter.maxReward,
          minDifficulty: currentFilter.minDifficulty,
          maxDifficulty: currentFilter.maxDifficulty,
          planet: currentFilter.planet,
          query: currentFilter.query,
          sortKey: currentFilter.sortKey,
          sortDir: currentFilter.sortDir,
        },
        lastSequenceId,
      },
      activeMissions,
      waypoints,
      pinnedIds: [...pinnedIds],
      pinnedObjectives,
      rewards: {
        activeQuestCredits,
        activeQuestXp,
        completedQuestCredits,
        completedQuestXp,
        activeMissionCredits,
        browserMissionCredits,
        pinnedCredits,
        totalPendingCredits: safeAddInt(activeQuestCredits, activeMissionCredits),
        totalEarnedCredits: completedQuestCredits,
      },
      stats: { ...stats },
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
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    journal = new QuestJournalModel({ clock: readNow });
    browser = new MissionBrowserModel({ maxMissions });
    galaxyModel = new GalaxyMapTravelModel({ maxEntries: maxMissions });
    questMetaById = new Map();
    questTasksById = new Map();
    browserMissionsById = new Map();
    activeMissionsById = new Map();
    waypointsById = new Map();
    pinnedIds = new Set();
    selectedQuestId = null;
    currentFilter = makeEmptyFilter();
    lastTerminalId = '0';
    lastSequenceId = 0;
    nextSequenceId = 1;
    stats = { packetsApplied: 0, messagesApplied: 0, unknownPackets: 0 };
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectQuest,
    toggleTracked,
    setFilter,
    buildAcceptMission,
    buildAbortMission,
    buildCreateWaypoint,
    getSnapshot,
    subscribe,
    reset,
  });
}

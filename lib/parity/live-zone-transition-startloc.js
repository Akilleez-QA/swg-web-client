// Live Zone Transition, Start Locations & Cloning Respawn runtime.
// Wires directly to existing SWG parity codecs & dispatchers:
//   - controller-wave7.js   (CONTROLLER_WAVE7_CODES: 508, 509, 1023, 1024;
//                            parseStartingLocations, parseStartingLocationSelectionResult,
//                            parsePlayerTransitioningOut, parsePlayerTransitioningIn)
//   - controller-messages.js (OBJ_CONTROLLER_MESSAGE_OPCODE, parseObjControllerMessage)
//   - core-world-messages.js (parseCmdStartScene, parseCmdSceneReady)
//   - galaxy-messages.js     (GALAXY_MESSAGE_NAMES, parseEnterTicketPurchaseModeMessage,
//                            parsePlanetTravelPointListResponse)
//   - index.js               (parseParityMessage, parseParityControllerPayload)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero node:* imports, zero Node globals).

import { opcode } from '../login.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseStartingLocations,
  parseStartingLocationSelectionResult,
  parsePlayerTransitioningOut,
  parsePlayerTransitioningIn,
} from './controller-wave7.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  parseObjControllerMessage,
} from './controller-messages.js';
import {
  parseCmdStartScene,
  parseCmdSceneReady,
} from './core-world-messages.js';
import {
  GALAXY_MESSAGE_NAMES,
  parseEnterTicketPurchaseModeMessage,
  parsePlanetTravelPointListResponse,
} from './galaxy-messages.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';

export const ZONE_TRANSITION_FSM_STATES = Object.freeze([
  'idle',
  'requesting',
  'loadingScene',
  'ready',
  'error',
]);

export const ZONE_TRANSITION_CM_CODES = Object.freeze({
  CM_startingLocations: CONTROLLER_WAVE7_CODES.CM_startingLocations,
  CM_startingLocationSelectionResult: CONTROLLER_WAVE7_CODES.CM_startingLocationSelectionResult,
  CM_playerTransitioningOut: CONTROLLER_WAVE7_CODES.CM_playerTransitioningOut,
  CM_playerTransitioningIn: CONTROLLER_WAVE7_CODES.CM_playerTransitioningIn,
});

export const ZONE_TRANSITION_LIMITS = Object.freeze({
  maxStartLocations: 64,
  maxPlanets: 32,
  maxTravelPointsPerPlanet: 64,
  maxHistory: 64,
  maxSubscribers: 64,
  maxTextLength: 160,
  maxCoord: 16384,
  maxTicketCost: 1_000_000_000,
  defaultRequestTimeoutMs: 15_000,
  defaultLoadingTimeoutMs: 30_000,
  defaultLoadingDurationMs: 5_000,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SAFE_ID_RE = /^[a-z0-9_.:-]{1,96}$/i;

const CM_START_LOCS = ZONE_TRANSITION_CM_CODES.CM_startingLocations;
const CM_START_LOC_RESULT = ZONE_TRANSITION_CM_CODES.CM_startingLocationSelectionResult;
const CM_TRANSITION_OUT = ZONE_TRANSITION_CM_CODES.CM_playerTransitioningOut;
const CM_TRANSITION_IN = ZONE_TRANSITION_CM_CODES.CM_playerTransitioningIn;

const CM_PARSERS = new Map([
  [CM_START_LOCS, parseStartingLocations],
  [CM_START_LOC_RESULT, parseStartingLocationSelectionResult],
  [CM_TRANSITION_OUT, parsePlayerTransitioningOut],
  [CM_TRANSITION_IN, parsePlayerTransitioningIn],
]);

const HANDLED_GALAXY_SET = new Set(
  GALAXY_MESSAGE_NAMES.filter(
    (name) => name === 'EnterTicketPurchaseModeMessage' || name === 'PlanetTravelPointListResponse',
  ),
);

const OPCODE_CMD_START_SCENE = opcode('CmdStartScene');
const OPCODE_CMD_SCENE_READY = opcode('CmdSceneReady');
const OPCODE_ENTER_TICKET_PURCHASE = opcode('EnterTicketPurchaseModeMessage');
const OPCODE_PLANET_TRAVEL_POINT_LIST = opcode('PlanetTravelPointListResponse');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(raw) {
  if (typeof raw !== 'string') return true;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length === 0 || FORBIDDEN_KEYS.has(trimmed);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clampNumber(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function sanitizeText(value, maxLen = ZONE_TRANSITION_LIMITS.maxTextLength) {
  if (value === null || value === undefined) return '';
  let raw = '';
  if (typeof value === 'string') raw = value;
  else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    raw = String(value);
  } else {
    return '';
  }
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : ZONE_TRANSITION_LIMITS.maxTextLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function normalizeSafeKey(raw) {
  if (typeof raw !== 'string') return null;
  if (isForbiddenKey(raw)) return null;
  const cleaned = sanitizeText(raw, 96)
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned || isForbiddenKey(cleaned) || !SAFE_ID_RE.test(cleaned)) return null;
  return cleaned;
}

function normalizePlanet(raw) {
  return normalizeSafeKey(raw);
}

function isValidCoord(value, maxCoord) {
  return isFiniteNum(value) && Math.abs(value) <= maxCoord;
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

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function readEnvelope(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    memberCount: view.getUint16(0, true),
    cmd: view.getUint32(2, true),
  };
}

function makeStartLocId(planet, name, index) {
  const base = `${planet}:${name}`;
  if (SAFE_ID_RE.test(base) && !isForbiddenKey(base)) return base;
  const p = normalizeSafeKey(planet) ?? 'planet';
  const n = normalizeSafeKey(name) ?? `loc_${index}`;
  return `${p}:${n}`;
}

function cloneStartLocation(entry) {
  return {
    id: entry.id,
    name: entry.name,
    planet: entry.planet,
    x: entry.x,
    y: entry.y,
    z: entry.z,
    cellId: entry.cellId,
    image: entry.image,
    descriptionId: entry.descriptionId,
    available: entry.available,
  };
}

function cloneTravelPoint(entry) {
  return {
    planet: entry.planet,
    name: entry.name,
    x: entry.x,
    y: entry.y,
    z: entry.z,
    cost: entry.cost,
    interplanetary: entry.interplanetary,
  };
}

export function createZoneTransitionStartlocRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxStartLocations = clampInt(options.maxStartLocations, 1, 256, ZONE_TRANSITION_LIMITS.maxStartLocations);
  const maxPlanets = clampInt(options.maxPlanets, 1, 128, ZONE_TRANSITION_LIMITS.maxPlanets);
  const maxTravelPointsPerPlanet = clampInt(
    options.maxTravelPointsPerPlanet,
    1,
    256,
    ZONE_TRANSITION_LIMITS.maxTravelPointsPerPlanet,
  );
  const maxHistory = clampInt(options.maxHistory, 1, 256, ZONE_TRANSITION_LIMITS.maxHistory);
  const maxSubscribers = clampInt(options.maxSubscribers, 1, 256, ZONE_TRANSITION_LIMITS.maxSubscribers);
  const maxCoord = clampNumber(options.maxCoord, 1, 1_000_000, ZONE_TRANSITION_LIMITS.maxCoord);
  const requestTimeoutMs = clampInt(
    options.requestTimeoutMs,
    100,
    600_000,
    ZONE_TRANSITION_LIMITS.defaultRequestTimeoutMs,
  );
  const loadingTimeoutMs = clampInt(
    options.loadingTimeoutMs,
    100,
    600_000,
    ZONE_TRANSITION_LIMITS.defaultLoadingTimeoutMs,
  );
  const loadingDurationMs = clampInt(
    options.loadingDurationMs,
    1,
    600_000,
    ZONE_TRANSITION_LIMITS.defaultLoadingDurationMs,
  );

  const initialNowMs = isFiniteNum(options.initialNowMs)
    ? options.initialNowMs
    : isFiniteNum(options.nowMs)
      ? options.nowMs
      : 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : () => currentNowMs;

  const initialSceneName = normalizePlanet(options.currentScene ?? options.sceneName) ?? null;
  const initialStartLocSeed = Array.isArray(options.startLocations) ? options.startLocations : [];

  let currentNowMs = initialNowMs;
  let fsmState = 'idle';
  let stateEnteredAtMs = initialNowMs;
  let loadingProgress = 0;
  let errorReason = null;

  let currentScene = initialSceneName;
  let currentPosition = {
    x: isValidCoord(options.x, maxCoord) ? options.x : 0,
    y: isValidCoord(options.y, maxCoord) ? options.y : 0,
    z: isValidCoord(options.z, maxCoord) ? options.z : 0,
  };
  let currentYaw = isFiniteNum(options.yaw) ? options.yaw : 0;
  let currentObjectId = typeof options.objectId === 'string' ? sanitizeText(options.objectId, 32) : '';
  let currentTemplateName = typeof options.templateName === 'string' ? sanitizeText(options.templateName, 160) : '';
  let disableWorldSnapshot = false;
  let serverEpoch = 0;
  let timeSeconds = '0';

  let transitioningOut = false;
  let transitioningIn = false;

  let startLocations = new Map();
  let selectedStartLocationId = null;
  let acceptedStartLocationName = null;

  let travelPointsByPlanet = new Map();
  let ticketPurchaseMode = null;
  let activeTicket = null;
  let pendingTransfer = null;

  let historySeq = 0;
  let history = [];

  let stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    transitionsCompleted: 0,
    transitionsCancelled: 0,
    transitionsErrored: 0,
    ticketsValidated: 0,
    ticketsRejected: 0,
    cloningRespawns: 0,
  };

  const subscribers = new Set();

  function sampleClock(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (isFiniteNum(overrideNowMs) && overrideNowMs >= currentNowMs) {
        currentNowMs = overrideNowMs;
      }
      return currentNowMs;
    }
    const raw = clockFn();
    if (isFiniteNum(raw) && raw >= currentNowMs) {
      currentNowMs = raw;
    }
    return currentNowMs;
  }

  function recordHistory(kind, detail) {
    historySeq += 1;
    history.push({
      seq: historySeq,
      atMs: currentNowMs,
      kind: sanitizeText(kind, 48),
      state: fsmState,
      detail: sanitizeText(detail, 160),
    });
    if (history.length > maxHistory) {
      history = history.slice(history.length - maxHistory);
    }
  }

  function setState(nextState, reason = null) {
    fsmState = nextState;
    stateEnteredAtMs = currentNowMs;
    errorReason = nextState === 'error' ? sanitizeText(reason ?? 'error', 96) : null;
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions from runtime state transitions.
      }
    }
  }

  function normalizeStartLocation(entry, index, usedIds) {
    if (!isPlainObject(entry)) return null;
    const loc = isPlainObject(entry.location) ? entry.location : entry;
    if (isForbiddenKey(loc.planet) || isForbiddenKey(loc.name)) return null;
    const planet = normalizePlanet(loc.planet);
    const name = sanitizeText(loc.name, 96);
    if (!planet || !name) return null;
    if (!isValidCoord(loc.x, maxCoord) || !isValidCoord(loc.z, maxCoord)) return null;
    const y = loc.y === undefined ? 0 : loc.y;
    if (!isValidCoord(y, maxCoord)) return null;

    let id = typeof entry.id === 'string' && !isForbiddenKey(entry.id)
      ? normalizeSafeKey(entry.id)
      : makeStartLocId(planet, name, index);
    if (!id) id = makeStartLocId(planet, `loc_${index}`, index);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}_${suffix}`) && suffix < 1024) suffix += 1;
      id = `${id}_${suffix}`;
    }
    usedIds.add(id);

    const cellId = sanitizeText(loc.cellId ?? '0', 64) || '0';
    if (isForbiddenKey(cellId)) return null;

    return {
      id,
      name,
      planet,
      x: loc.x,
      y,
      z: loc.z,
      cellId,
      image: sanitizeText(loc.image ?? '', 128),
      descriptionId: sanitizeText(loc.descriptionId ?? '', 128),
      available: Boolean(entry.available ?? loc.available ?? false),
    };
  }

  function applyStartLocationsList(rawList) {
    if (!Array.isArray(rawList)) return { ok: false, reason: 'invalid_locations' };
    const next = new Map();
    const usedIds = new Set();
    let skipped = 0;

    for (let i = 0; i < rawList.length; i += 1) {
      if (next.size >= maxStartLocations) {
        skipped += 1;
        continue;
      }
      const norm = normalizeStartLocation(rawList[i], i, usedIds);
      if (!norm) {
        skipped += 1;
        continue;
      }
      next.set(norm.id, norm);
    }

    startLocations = next;
    if (selectedStartLocationId && !startLocations.has(selectedStartLocationId)) {
      selectedStartLocationId = null;
    } else if (selectedStartLocationId && !startLocations.get(selectedStartLocationId).available) {
      selectedStartLocationId = null;
    }
    recordHistory('starting_locations', `loaded=${next.size},skipped=${skipped}`);
    return { ok: true, count: next.size, skipped };
  }

  function validateTicket(ticket, targetPlanet) {
    if (!isPlainObject(ticket)) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'invalid_ticket' };
    }
    const rawDestPlanet = ticket.destinationPlanet ?? ticket.planet;
    if (isForbiddenKey(rawDestPlanet)) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'forbidden_planet' };
    }
    const destPlanet = normalizePlanet(rawDestPlanet);
    if (!destPlanet) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'invalid_planet' };
    }
    if (targetPlanet && destPlanet !== targetPlanet) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'planet_mismatch' };
    }
    const rawPoint = ticket.destinationPoint ?? ticket.travelPointName ?? ticket.pointName;
    if (isForbiddenKey(rawPoint)) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'forbidden_point' };
    }
    const destPoint = sanitizeText(rawPoint, 96);
    if (!destPoint) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'missing_point' };
    }
    if (ticket.used === true) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'ticket_used' };
    }
    if (ticket.expiresAtMs !== undefined) {
      if (!isFiniteNum(ticket.expiresAtMs) || ticket.expiresAtMs <= currentNowMs) {
        stats.ticketsRejected += 1;
        return { valid: false, reason: 'ticket_expired' };
      }
    }
    const cost = ticket.cost === undefined ? 0 : ticket.cost;
    if (!isFiniteNum(cost) || cost < 0 || cost > ZONE_TRANSITION_LIMITS.maxTicketCost) {
      stats.ticketsRejected += 1;
      return { valid: false, reason: 'invalid_cost' };
    }

    const catalog = travelPointsByPlanet.get(destPlanet);
    if (catalog && catalog.size > 0) {
      const key = destPoint.toLowerCase();
      if (!catalog.has(key)) {
        stats.ticketsRejected += 1;
        return { valid: false, reason: 'unknown_travel_point' };
      }
    }

    const normTicket = {
      id: sanitizeText(ticket.id ?? '', 64),
      destinationPlanet: destPlanet,
      destinationPoint: destPoint,
      cost: Math.trunc(cost),
      instantTravel: Boolean(ticket.instantTravel),
      ...(ticket.expiresAtMs !== undefined ? { expiresAtMs: ticket.expiresAtMs } : {}),
      valid: true,
    };
    stats.ticketsValidated += 1;
    return { valid: true, ticket: normTicket };
  }

  function applyPlanetTravelPoints(msg) {
    if (isForbiddenKey(msg.planetName)) return { ok: false, reason: 'forbidden_planet' };
    const planet = normalizePlanet(msg.planetName);
    if (!planet) return { ok: false, reason: 'invalid_planet' };
    const names = msg.travelPointNameList;
    const points = msg.travelPointPointList;
    const costs = msg.travelPointCostList;
    const inter = msg.travelPointInterplanetaryList;
    if (
      !Array.isArray(names) ||
      !Array.isArray(points) ||
      !Array.isArray(costs) ||
      !Array.isArray(inter) ||
      points.length !== names.length ||
      costs.length !== names.length ||
      inter.length !== names.length
    ) {
      return { ok: false, reason: 'invalid_travel_list' };
    }

    if (!travelPointsByPlanet.has(planet) && travelPointsByPlanet.size >= maxPlanets) {
      return { ok: false, reason: 'planet_cap_reached' };
    }

    const next = new Map();
    for (let i = 0; i < names.length && next.size < maxTravelPointsPerPlanet; i += 1) {
      const rawName = names[i];
      const pt = points[i];
      const cost = costs[i];
      if (isForbiddenKey(rawName)) continue;
      const cleanName = sanitizeText(rawName, 96);
      if (!cleanName) continue;
      if (!isPlainObject(pt)) continue;
      if (!isValidCoord(pt.x, maxCoord) || !isValidCoord(pt.y, maxCoord) || !isValidCoord(pt.z, maxCoord)) {
        continue;
      }
      if (!isFiniteNum(cost) || cost < 0 || cost > ZONE_TRANSITION_LIMITS.maxTicketCost) continue;
      next.set(cleanName.toLowerCase(), {
        planet,
        name: cleanName,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        cost: Math.trunc(cost),
        interplanetary: Boolean(inter[i]),
      });
    }

    travelPointsByPlanet.set(planet, next);
    recordHistory('travel_points', `${planet}:${next.size}`);
    return { ok: true, planet, count: next.size };
  }

  function applyMessageInternal(msg) {
    if (!isPlainObject(msg)) return { applied: false, reason: 'invalid_message' };
    const type = typeof msg.type === 'string' ? msg.type : '';
    if (!type || isForbiddenKey(type)) return { applied: false, reason: 'invalid_type' };

    switch (type) {
      case 'CM_startingLocations': {
        const res = applyStartLocationsList(msg.locations);
        if (!res.ok) return { applied: false, reason: res.reason };
        return { applied: true, type, count: res.count, skipped: res.skipped };
      }

      case 'CM_startingLocationSelectionResult': {
        if (isForbiddenKey(msg.locationName)) return { applied: false, reason: 'forbidden_location' };
        const locName = sanitizeText(msg.locationName, 96);
        if (!locName) return { applied: false, reason: 'missing_location' };
        const accepted = Boolean(msg.accepted);
        if (accepted) {
          acceptedStartLocationName = locName;
          const match = [...startLocations.values()].find((entry) => entry.name === locName) ?? null;
          if (match) {
            selectedStartLocationId = match.id;
            pendingTransfer = {
              kind: 'start_location',
              planet: match.planet,
              x: match.x,
              y: match.y,
              z: match.z,
              label: match.name,
            };
          } else {
            pendingTransfer = {
              kind: 'start_location',
              planet: currentScene ?? 'unknown',
              x: currentPosition.x,
              y: currentPosition.y,
              z: currentPosition.z,
              label: locName,
            };
          }
          loadingProgress = 0.1;
          setState('requesting');
          recordHistory('start_loc_accepted', locName);
        } else {
          acceptedStartLocationName = null;
          pendingTransfer = null;
          loadingProgress = 0;
          stats.transitionsErrored += 1;
          setState('error', 'start_location_rejected');
          recordHistory('start_loc_rejected', locName);
        }
        return { applied: true, type, accepted, locationName: locName };
      }

      case 'CM_playerTransitioningOut': {
        transitioningOut = true;
        transitioningIn = false;
        if (fsmState !== 'loadingScene') {
          loadingProgress = Math.max(loadingProgress, 0.15);
          setState('requesting');
        }
        recordHistory('transitioning_out', pendingTransfer?.planet ?? currentScene ?? 'scene');
        return { applied: true, type };
      }

      case 'CM_playerTransitioningIn': {
        transitioningIn = true;
        transitioningOut = false;
        if (fsmState === 'loadingScene' || fsmState === 'requesting') {
          loadingProgress = Math.max(loadingProgress, 0.75);
          if (fsmState === 'requesting') setState('loadingScene');
        }
        recordHistory('transitioning_in', currentScene ?? pendingTransfer?.planet ?? 'scene');
        return { applied: true, type };
      }

      case 'CmdStartScene': {
        if (isForbiddenKey(msg.sceneName)) return { applied: false, reason: 'forbidden_scene' };
        const scene = normalizePlanet(msg.sceneName);
        if (!scene) return { applied: false, reason: 'invalid_scene' };
        const pos = msg.startPosition;
        if (!isPlainObject(pos)) return { applied: false, reason: 'invalid_position' };
        if (!isValidCoord(pos.x, maxCoord) || !isValidCoord(pos.y, maxCoord) || !isValidCoord(pos.z, maxCoord)) {
          return { applied: false, reason: 'non_finite_position' };
        }
        const yaw = msg.startYaw === undefined ? 0 : msg.startYaw;
        if (!isFiniteNum(yaw)) return { applied: false, reason: 'non_finite_yaw' };

        currentScene = scene;
        currentPosition = { x: pos.x, y: pos.y, z: pos.z };
        currentYaw = yaw;
        currentObjectId = sanitizeText(msg.objectId ?? '', 32);
        currentTemplateName = sanitizeText(msg.templateName ?? '', 160);
        disableWorldSnapshot = Boolean(msg.disableWorldSnapshot);
        timeSeconds = sanitizeText(msg.timeSeconds ?? '0', 32) || '0';
        serverEpoch = isFiniteNum(msg.serverEpoch) ? Math.trunc(msg.serverEpoch) : 0;

        transitioningOut = false;
        loadingProgress = Math.max(0.25, transitioningIn ? 0.75 : 0.25);
        setState('loadingScene');
        recordHistory('cmd_start_scene', `${scene}@(${Math.round(pos.x)},${Math.round(pos.z)})`);
        return { applied: true, type, sceneName: scene };
      }

      case 'CmdSceneReady': {
        if (fsmState !== 'loadingScene' && fsmState !== 'requesting') {
          return { applied: false, reason: 'unexpected_scene_ready' };
        }
        transitioningOut = false;
        transitioningIn = false;
        loadingProgress = 1;
        pendingTransfer = null;
        activeTicket = null;
        stats.transitionsCompleted += 1;
        setState('ready');
        recordHistory('cmd_scene_ready', currentScene ?? 'scene');
        return { applied: true, type, sceneName: currentScene };
      }

      case 'EnterTicketPurchaseModeMessage': {
        if (!HANDLED_GALAXY_SET.has(type)) return { applied: false, reason: 'unsupported' };
        if (isForbiddenKey(msg.planetName) || isForbiddenKey(msg.travelPointName)) {
          return { applied: false, reason: 'forbidden_key' };
        }
        const planet = normalizePlanet(msg.planetName);
        const pointName = sanitizeText(msg.travelPointName, 96);
        if (!planet || !pointName) return { applied: false, reason: 'invalid_ticket_mode' };
        ticketPurchaseMode = {
          planetName: planet,
          travelPointName: pointName,
          instantTravel: Boolean(msg.instantTravel),
        };
        recordHistory('ticket_mode', `${planet}:${pointName}`);
        return { applied: true, type, planetName: planet, travelPointName: pointName };
      }

      case 'PlanetTravelPointListResponse': {
        if (!HANDLED_GALAXY_SET.has(type)) return { applied: false, reason: 'unsupported' };
        const res = applyPlanetTravelPoints(msg);
        if (!res.ok) return { applied: false, reason: res.reason };
        return { applied: true, type, planet: res.planet, count: res.count };
      }

      case 'TravelTicket': {
        const res = validateTicket(msg, normalizePlanet(msg.destinationPlanet ?? msg.planet));
        if (!res.valid) return { applied: false, reason: res.reason };
        activeTicket = res.ticket;
        recordHistory('ticket_validated', `${res.ticket.destinationPlanet}:${res.ticket.destinationPoint}`);
        return { applied: true, type, ticket: deepFreeze({ ...res.ticket }) };
      }

      case 'CloningRespawn': {
        const rawPlanet = msg.planet ?? msg.sceneName;
        if (isForbiddenKey(rawPlanet)) return { applied: false, reason: 'forbidden_planet' };
        const planet = normalizePlanet(rawPlanet);
        if (!planet) return { applied: false, reason: 'invalid_planet' };
        const x = msg.x === undefined ? 0 : msg.x;
        const y = msg.y === undefined ? 0 : msg.y;
        const z = msg.z === undefined ? 0 : msg.z;
        if (!isValidCoord(x, maxCoord) || !isValidCoord(y, maxCoord) || !isValidCoord(z, maxCoord)) {
          return { applied: false, reason: 'non_finite_position' };
        }
        const label = sanitizeText(msg.facilityName ?? 'Cloning Facility', 96) || 'Cloning Facility';
        pendingTransfer = { kind: 'cloning_respawn', planet, x, y, z, label };
        loadingProgress = 0.1;
        stats.cloningRespawns += 1;
        setState('requesting');
        recordHistory('cloning_respawn', `${planet}:${label}`);
        return { applied: true, type, planet };
      }

      default:
        return { applied: false, reason: 'unhandled_type' };
    }
  }

  function buildSnapshot(atMs) {
    const startLocList = [...startLocations.values()].map(cloneStartLocation);
    const travelSummary = {};
    for (const [planet, map] of travelPointsByPlanet.entries()) {
      travelSummary[planet] = [...map.values()].map(cloneTravelPoint);
    }

    const elapsedInStateMs = Math.max(0, atMs - stateEnteredAtMs);
    return deepFreeze({
      nowMs: atMs,
      state: fsmState,
      progress: loadingProgress,
      errorReason,
      elapsedInStateMs,
      currentScene,
      currentPosition: { ...currentPosition },
      currentYaw,
      currentObjectId,
      currentTemplateName,
      disableWorldSnapshot,
      serverEpoch,
      timeSeconds,
      transitioningOut,
      transitioningIn,
      selectedStartLocationId,
      acceptedStartLocationName,
      startLocations: startLocList,
      pendingTransfer: pendingTransfer ? { ...pendingTransfer } : null,
      ticketPurchaseMode: ticketPurchaseMode ? { ...ticketPurchaseMode } : null,
      activeTicket: activeTicket ? { ...activeTicket } : null,
      travelPointsByPlanet: travelSummary,
      history: history.map((h) => ({ ...h })),
      stats: { ...stats },
    });
  }

  // Seed initial start locations if provided via options.
  if (initialStartLocSeed.length > 0) {
    applyStartLocationsList(initialStartLocSeed);
  }

  function applyPacket(bytes) {
    sampleClock();
    if (!isValidByteView(bytes)) {
      stats.packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'invalid_bytes' };
    }
    const env = readEnvelope(bytes);
    if (!env) {
      stats.packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'truncated' };
    }

    let decoded = null;
    try {
      if (env.cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        const ctrl = parseObjControllerMessage(bytes);
        const waveParser = CM_PARSERS.get(ctrl.code);
        if (!waveParser) {
          stats.packetsIgnored += 1;
          return { applied: false, ignored: true, code: ctrl.code };
        }
        const waveMsg = waveParser(ctrl.rawPayload);
        const canonical = parseParityControllerPayload(ctrl.code, ctrl.rawPayload);
        if (!canonical || canonical.code !== ctrl.code) {
          stats.packetsInvalid += 1;
          return { applied: false, invalid: true, reason: 'controller_decode_failed' };
        }
        decoded = waveMsg;
      } else if (env.cmd === OPCODE_CMD_START_SCENE) {
        decoded = parseCmdStartScene(bytes);
      } else if (env.cmd === OPCODE_CMD_SCENE_READY) {
        decoded = parseCmdSceneReady(bytes);
      } else if (env.cmd === OPCODE_ENTER_TICKET_PURCHASE) {
        decoded = parseEnterTicketPurchaseModeMessage(bytes);
      } else if (env.cmd === OPCODE_PLANET_TRAVEL_POINT_LIST) {
        decoded = parsePlanetTravelPointListResponse(bytes);
      } else {
        const generic = parseParityMessage(bytes);
        if (!generic) {
          stats.packetsIgnored += 1;
          return { applied: false, ignored: true, opcode: env.cmd };
        }
        stats.packetsIgnored += 1;
        return { applied: false, ignored: true, type: generic.type ?? null, opcode: env.cmd };
      }
    } catch {
      stats.packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'protocol' };
    }

    const res = applyMessageInternal(decoded);
    if (res.applied) {
      stats.packetsApplied += 1;
      notify();
      return { ...res, source: 'packet' };
    }
    stats.packetsInvalid += 1;
    return { ...res, invalid: true, source: 'packet' };
  }

  function applyMessage(msg) {
    sampleClock();
    const res = applyMessageInternal(msg);
    if (res.applied) {
      stats.messagesApplied += 1;
      notify();
    } else {
      stats.messagesRejected += 1;
    }
    return res;
  }

  function requestZoneTransfer(planet, x, z, extra) {
    sampleClock();
    if (isForbiddenKey(planet)) {
      return { ok: false, reason: 'forbidden_planet' };
    }
    const normPlanet = normalizePlanet(planet);
    if (!normPlanet) {
      return { ok: false, reason: 'invalid_planet' };
    }
    if (!isValidCoord(x, maxCoord) || !isValidCoord(z, maxCoord)) {
      return { ok: false, reason: 'non_finite_coords' };
    }
    const optsExtra = isPlainObject(extra) ? extra : {};
    const y = optsExtra.y === undefined ? 0 : optsExtra.y;
    if (!isValidCoord(y, maxCoord)) {
      return { ok: false, reason: 'non_finite_coords' };
    }

    let validatedTicket = null;
    if (optsExtra.ticket !== undefined) {
      const tRes = validateTicket(optsExtra.ticket, normPlanet);
      if (!tRes.valid) {
        return { ok: false, reason: tRes.reason };
      }
      validatedTicket = tRes.ticket;
    }

    const kind = optsExtra.kind === 'cloning_respawn' ? 'cloning_respawn' : 'zone_transfer';
    const label = sanitizeText(optsExtra.label ?? normPlanet, 96) || normPlanet;
    activeTicket = validatedTicket;
    pendingTransfer = { kind, planet: normPlanet, x, y, z, label };
    if (kind === 'cloning_respawn') stats.cloningRespawns += 1;
    loadingProgress = 0.1;
    setState('requesting');
    recordHistory('request_transfer', `${normPlanet}@(${Math.round(x)},${Math.round(z)})`);
    notify();
    return { ok: true, planet: normPlanet, x, y, z };
  }

  function selectStartLocation(id) {
    sampleClock();
    if (isForbiddenKey(id)) return { ok: false, reason: 'forbidden_id' };
    const normId = normalizeSafeKey(id);
    if (!normId || !startLocations.has(normId)) {
      return { ok: false, reason: 'unknown_start_location' };
    }
    const entry = startLocations.get(normId);
    if (!entry.available) {
      return { ok: false, reason: 'unavailable_start_location' };
    }
    selectedStartLocationId = entry.id;
    recordHistory('select_start_loc', entry.id);
    notify();
    return { ok: true, id: entry.id, planet: entry.planet, name: entry.name };
  }

  function confirmTransfer() {
    sampleClock();
    if (pendingTransfer) {
      if (activeTicket) {
        const tRes = validateTicket(activeTicket, pendingTransfer.planet);
        if (!tRes.valid) {
          stats.transitionsErrored += 1;
          setState('error', tRes.reason);
          recordHistory('confirm_failed', tRes.reason);
          notify();
          return { ok: false, reason: tRes.reason };
        }
      }
      if (fsmState !== 'requesting' && fsmState !== 'loadingScene') {
        loadingProgress = 0.1;
        setState('requesting');
      }
      recordHistory('confirm_transfer', pendingTransfer.planet);
      notify();
      return { ok: true, kind: pendingTransfer.kind, planet: pendingTransfer.planet };
    }

    if (selectedStartLocationId && startLocations.has(selectedStartLocationId)) {
      const entry = startLocations.get(selectedStartLocationId);
      if (!entry.available) {
        return { ok: false, reason: 'unavailable_start_location' };
      }
      pendingTransfer = {
        kind: 'start_location',
        planet: entry.planet,
        x: entry.x,
        y: entry.y,
        z: entry.z,
        label: entry.name,
      };
      loadingProgress = 0.1;
      setState('requesting');
      recordHistory('confirm_start_loc', entry.id);
      notify();
      return { ok: true, kind: 'start_location', id: entry.id, planet: entry.planet };
    }

    return { ok: false, reason: 'no_pending_transfer' };
  }

  function cancelTransfer() {
    sampleClock();
    if (fsmState !== 'requesting' && fsmState !== 'loadingScene' && fsmState !== 'error') {
      return { ok: false, reason: 'nothing_to_cancel' };
    }
    const prevState = fsmState;
    pendingTransfer = null;
    activeTicket = null;
    transitioningOut = false;
    transitioningIn = false;
    loadingProgress = 0;
    stats.transitionsCancelled += 1;
    setState('idle');
    recordHistory('cancel_transfer', `from:${prevState}`);
    notify();
    return { ok: true, cancelledFrom: prevState };
  }

  function tick(nowMs) {
    if (nowMs !== undefined && !isFiniteNum(nowMs)) {
      return buildSnapshot(currentNowMs);
    }
    sampleClock(nowMs);
    const elapsed = Math.max(0, currentNowMs - stateEnteredAtMs);
    let changed = false;

    if (fsmState === 'requesting' && elapsed >= requestTimeoutMs) {
      stats.transitionsErrored += 1;
      transitioningOut = false;
      transitioningIn = false;
      setState('error', 'request_timeout');
      recordHistory('timeout', 'request_timeout');
      changed = true;
    } else if (fsmState === 'loadingScene') {
      if (elapsed >= loadingTimeoutMs) {
        stats.transitionsErrored += 1;
        transitioningOut = false;
        transitioningIn = false;
        setState('error', 'load_timeout');
        recordHistory('timeout', 'load_timeout');
        changed = true;
      } else {
        const base = transitioningIn ? 0.75 : 0.25;
        const ramp = Math.min(1, elapsed / loadingDurationMs);
        const nextProgress = Math.min(0.95, base + (0.95 - base) * ramp);
        if (nextProgress > loadingProgress) {
          loadingProgress = Number(nextProgress.toFixed(4));
          changed = true;
        }
      }
    }

    if (changed) notify();
    return buildSnapshot(currentNowMs);
  }

  function getSnapshot(nowMs) {
    const atMs = nowMs !== undefined && isFiniteNum(nowMs) && nowMs >= currentNowMs
      ? nowMs
      : currentNowMs;
    return buildSnapshot(atMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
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
    currentNowMs = initialNowMs;
    fsmState = 'idle';
    stateEnteredAtMs = initialNowMs;
    loadingProgress = 0;
    errorReason = null;
    currentScene = initialSceneName;
    currentPosition = {
      x: isValidCoord(options.x, maxCoord) ? options.x : 0,
      y: isValidCoord(options.y, maxCoord) ? options.y : 0,
      z: isValidCoord(options.z, maxCoord) ? options.z : 0,
    };
    currentYaw = isFiniteNum(options.yaw) ? options.yaw : 0;
    currentObjectId = typeof options.objectId === 'string' ? sanitizeText(options.objectId, 32) : '';
    currentTemplateName = typeof options.templateName === 'string' ? sanitizeText(options.templateName, 160) : '';
    disableWorldSnapshot = false;
    serverEpoch = 0;
    timeSeconds = '0';
    transitioningOut = false;
    transitioningIn = false;
    startLocations = new Map();
    selectedStartLocationId = null;
    acceptedStartLocationName = null;
    travelPointsByPlanet = new Map();
    ticketPurchaseMode = null;
    activeTicket = null;
    pendingTransfer = null;
    historySeq = 0;
    history = [];
    stats = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      transitionsCompleted: 0,
      transitionsCancelled: 0,
      transitionsErrored: 0,
      ticketsValidated: 0,
      ticketsRejected: 0,
      cloningRespawns: 0,
    };
    if (initialStartLocSeed.length > 0) {
      applyStartLocationsList(initialStartLocSeed);
    }
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    requestZoneTransfer,
    selectStartLocation,
    confirmTransfer,
    cancelTransfer,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Classic SWG Source Starport / Shuttleport Departure Schedule & Multi-Hop Route Planner.
// Wires existing SWG Source parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.WAYP, WIRE_TAG_TO_NAME)
//   - lib/parity/ui-mediators.js     (SAFE_KEY_RE, HudCooldownTracker, sanitizeMacroText)
//   - lib/parity/index.js            (PARITY_WIRE_MESSAGE_NAMES, getParityCoverageSummary, getParityWireOwner)
//
// Pure browser ES module: zero Node imports, deterministic clock injection (no wall-clock fallback),
// monotonic tick(nowMs), bounded caps, prototype-key & non-finite guards, deep-frozen snapshots.

import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from './object-baselines.js';
import {
  HudCooldownTracker,
  SAFE_KEY_RE,
  sanitizeMacroText,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityCoverageSummary,
  getParityWireOwner,
} from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const SHUTTLEPORT_LIMITS = Object.freeze({
  maxPorts: 128,
  maxTickets: 128,
  maxHistory: 128,
  maxSubscribers: 64,
  maxHops: 8,
  maxFareCredits: 100_000_000,
  maxTaxCredits: 100_000,
  maxTaxPercent: 100,
  defaultCycleMs: 180_000,
  defaultBoardingWindowMs: 30_000,
  defaultDelayMs: 60_000,
  defaultIntraShuttleFare: 50,
  defaultIntraStarportFare: 75,
  defaultActionCooldownMs: 1_000,
  minCycleMs: 10_000,
  maxCycleMs: 3_600_000,
  minBoardingWindowMs: 1_000,
  maxCancelFeePercent: 100,
});

export const PORT_TYPES = Object.freeze(['starport', 'shuttleport']);
export const PORT_STATUSES = Object.freeze(['open', 'delayed', 'closed']);
export const TICKET_STATUSES = Object.freeze(['valid', 'boarded', 'cancelled', 'expired']);
export const ROUTE_MODES = Object.freeze(['cheapest', 'fewest-hops']);
export const SHUTTLE_SCHEDULE_TAB_IDS = Object.freeze(['departures', 'planner', 'tickets']);

export const WAYPOINT_OBJECT_TAG = OBJECT_TAGS.WAYP;

export const PARITY_SHUTTLE_WIRING = deepFreeze({
  waypointTag: OBJECT_TAGS.WAYP,
  waypointName: WIRE_TAG_TO_NAME[OBJECT_TAGS.WAYP],
  wireOwners: {
    enterTicketPurchase: getParityWireOwner('EnterTicketPurchaseModeMessage'),
    planetTravelList: getParityWireOwner('PlanetTravelPointListResponse'),
    cancelTicket: getParityWireOwner('CancelTicketMessage'),
  },
  handlesTicketPurchaseMessage: PARITY_WIRE_MESSAGE_NAMES.includes('EnterTicketPurchaseModeMessage'),
  handlesPlanetTravelListMessage: PARITY_WIRE_MESSAGE_NAMES.includes('PlanetTravelPointListResponse'),
  handlesCancelTicketMessage: PARITY_WIRE_MESSAGE_NAMES.includes('CancelTicketMessage'),
  parityCoverage: getParityCoverageSummary(),
});

const PORT_TYPE_SET = new Set(PORT_TYPES);
const PORT_STATUS_SET = new Set(PORT_STATUSES);
const ROUTE_MODE_SET = new Set(ROUTE_MODES);

// Canonical SWG Source ground starports & shuttleports across classic planets.
export const CLASSIC_SWG_PORTS = deepFreeze([
  // Corellia
  { id: 'coronet_starport', name: 'Coronet Starport', planet: 'corellia', type: 'starport', hub: true, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 0, cityTaxCredits: 0, cityTaxPercent: 0, x: -51, y: 28, z: -4736 },
  { id: 'coronet_shuttle', name: 'Coronet Shuttleport', planet: 'corellia', type: 'shuttleport', hub: false, cycleMs: 120_000, boardingWindowMs: 25_000, phaseOffsetMs: 30_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -330, y: 28, z: -4640 },
  { id: 'tyrena_starport', name: 'Tyrena Starport', planet: 'corellia', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 60_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -4976, y: 21, z: -2229 },
  { id: 'bela_vistal_shuttle', name: 'Bela Vistal Shuttleport', planet: 'corellia', type: 'shuttleport', hub: false, cycleMs: 150_000, boardingWindowMs: 25_000, phaseOffsetMs: 45_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 6765, y: 330, z: -5604 },
  // Naboo
  { id: 'theed_starport', name: 'Theed Starport', planet: 'naboo', type: 'starport', hub: true, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 15_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -4856, y: 6, z: 4162 },
  { id: 'moenia_starport', name: 'Moenia Starport', planet: 'naboo', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 90_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 4735, y: 4, z: -4678 },
  { id: 'keren_starport', name: 'Keren Starport', planet: 'naboo', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 120_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 1353, y: 13, z: 2770 },
  // Tatooine
  { id: 'mos_eisley_starport', name: 'Mos Eisley Starport', planet: 'tatooine', type: 'starport', hub: true, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 20_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 3521, y: 5, z: -4801 },
  { id: 'bestine_starport', name: 'Bestine Starport', planet: 'tatooine', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 75_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -1366, y: 12, z: -3600 },
  { id: 'mos_entha_starport', name: 'Mos Entha Starport', planet: 'tatooine', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 135_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 1238, y: 7, z: 3061 },
  // Talus
  { id: 'dearic_starport', name: 'Dearic Starport', planet: 'talus', type: 'starport', hub: true, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 35_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 263, y: 6, z: -2952 },
  { id: 'nashal_starport', name: 'Nashal Starport', planet: 'talus', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 105_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 4454, y: 2, z: 5354 },
  // Rori
  { id: 'narmle_starport', name: 'Narmle Starport', planet: 'rori', type: 'starport', hub: true, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 50_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -5372, y: 80, z: -2186 },
  { id: 'restuss_starport', name: 'Restuss Starport', planet: 'rori', type: 'starport', hub: false, cycleMs: 180_000, boardingWindowMs: 30_000, phaseOffsetMs: 140_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 5297, y: 80, z: 5698 },
  // Lok
  { id: 'nym_stronghold_starport', name: "Nym's Stronghold Starport", planet: 'lok', type: 'starport', hub: true, cycleMs: 210_000, boardingWindowMs: 35_000, phaseOffsetMs: 40_000, cityTaxCredits: 25, cityTaxPercent: 0, x: 472, y: 9, z: 5510 },
  // Dantooine
  { id: 'dantooine_mining_starport', name: 'Dantooine Mining Outpost', planet: 'dantooine', type: 'starport', hub: true, cycleMs: 210_000, boardingWindowMs: 35_000, phaseOffsetMs: 10_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -635, y: 3, z: 2507 },
  { id: 'dantooine_agro_starport', name: 'Dantooine Agro Outpost', planet: 'dantooine', type: 'starport', hub: false, cycleMs: 210_000, boardingWindowMs: 35_000, phaseOffsetMs: 100_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 1569, y: 4, z: -6415 },
  // Dathomir
  { id: 'dathomir_science_starport', name: 'Dathomir Science Outpost', planet: 'dathomir', type: 'starport', hub: true, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 60_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -85, y: 18, z: -1575 },
  { id: 'dathomir_trade_starport', name: 'Dathomir Trade Outpost', planet: 'dathomir', type: 'starport', hub: false, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 180_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 618, y: 6, z: 3092 },
  // Yavin 4
  { id: 'yavin4_mining_starport', name: 'Yavin 4 Mining Outpost', planet: 'yavin4', type: 'starport', hub: true, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 80_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -312, y: 35, z: 4862 },
  { id: 'yavin4_labor_starport', name: 'Yavin 4 Labor Outpost', planet: 'yavin4', type: 'starport', hub: false, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 190_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -6925, y: 73, z: -5726 },
  // Endor
  { id: 'endor_smuggler_starport', name: 'Endor Smuggler Outpost', planet: 'endor', type: 'starport', hub: true, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 55_000, cityTaxCredits: 0, cityTaxPercent: 0, x: -950, y: 73, z: 1553 },
  { id: 'endor_research_starport', name: 'Endor Research Outpost', planet: 'endor', type: 'starport', hub: false, cycleMs: 240_000, boardingWindowMs: 40_000, phaseOffsetMs: 165_000, cityTaxCredits: 0, cityTaxPercent: 0, x: 3201, y: 24, z: -3499 },
]);

// Symmetric inter-planet starport lanes: [portA, portB, baseFareCredits].
const CLASSIC_INTERPLANET_LANES = Object.freeze([
  // Primary hub backbone
  Object.freeze(['coronet_starport', 'theed_starport', 250]),
  Object.freeze(['coronet_starport', 'mos_eisley_starport', 250]),
  Object.freeze(['coronet_starport', 'dearic_starport', 120]),
  Object.freeze(['coronet_starport', 'dantooine_mining_starport', 350]),
  Object.freeze(['coronet_starport', 'dathomir_science_starport', 400]),
  Object.freeze(['coronet_starport', 'yavin4_mining_starport', 450]),
  Object.freeze(['coronet_starport', 'endor_smuggler_starport', 450]),
  Object.freeze(['theed_starport', 'mos_eisley_starport', 250]),
  Object.freeze(['theed_starport', 'narmle_starport', 120]),
  Object.freeze(['theed_starport', 'nym_stronghold_starport', 300]),
  Object.freeze(['theed_starport', 'yavin4_mining_starport', 420]),
  Object.freeze(['theed_starport', 'endor_smuggler_starport', 420]),
  Object.freeze(['mos_eisley_starport', 'nym_stronghold_starport', 220]),
  Object.freeze(['mos_eisley_starport', 'dearic_starport', 280]),
  Object.freeze(['mos_eisley_starport', 'narmle_starport', 280]),
  Object.freeze(['mos_eisley_starport', 'dathomir_science_starport', 450]),
  Object.freeze(['dearic_starport', 'narmle_starport', 220]),
  Object.freeze(['dantooine_mining_starport', 'dathomir_science_starport', 300]),
  Object.freeze(['dathomir_science_starport', 'yavin4_mining_starport', 320]),
  Object.freeze(['yavin4_mining_starport', 'endor_smuggler_starport', 320]),
  Object.freeze(['nym_stronghold_starport', 'coronet_starport', 350]),
  // Secondary starport fallback lanes (higher fare so primary hubs win unless taxed or closed)
  Object.freeze(['tyrena_starport', 'theed_starport', 390]),
  Object.freeze(['tyrena_starport', 'mos_eisley_starport', 390]),
  Object.freeze(['tyrena_starport', 'dearic_starport', 240]),
  Object.freeze(['moenia_starport', 'coronet_starport', 390]),
  Object.freeze(['moenia_starport', 'mos_eisley_starport', 390]),
  Object.freeze(['moenia_starport', 'narmle_starport', 240]),
  Object.freeze(['keren_starport', 'coronet_starport', 370]),
  Object.freeze(['keren_starport', 'narmle_starport', 230]),
  Object.freeze(['bestine_starport', 'coronet_starport', 370]),
  Object.freeze(['bestine_starport', 'theed_starport', 370]),
  Object.freeze(['bestine_starport', 'nym_stronghold_starport', 340]),
  Object.freeze(['mos_entha_starport', 'coronet_starport', 370]),
  Object.freeze(['mos_entha_starport', 'nym_stronghold_starport', 340]),
  Object.freeze(['nashal_starport', 'coronet_starport', 240]),
  Object.freeze(['nashal_starport', 'theed_starport', 370]),
  Object.freeze(['restuss_starport', 'theed_starport', 240]),
  Object.freeze(['restuss_starport', 'coronet_starport', 370]),
  Object.freeze(['dantooine_agro_starport', 'coronet_starport', 470]),
  Object.freeze(['dantooine_agro_starport', 'dathomir_science_starport', 420]),
  Object.freeze(['dathomir_trade_starport', 'coronet_starport', 520]),
  Object.freeze(['dathomir_trade_starport', 'yavin4_mining_starport', 440]),
  Object.freeze(['yavin4_labor_starport', 'coronet_starport', 570]),
  Object.freeze(['yavin4_labor_starport', 'endor_smuggler_starport', 440]),
  Object.freeze(['endor_research_starport', 'coronet_starport', 570]),
  Object.freeze(['endor_research_starport', 'theed_starport', 540]),
]);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(raw) {
  if (typeof raw !== 'string') return false;
  return FORBIDDEN_KEYS.has(raw.trim().toLowerCase());
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (isForbiddenKey(names[i])) return true;
  }
  return false;
}

function normalizeKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function sanitizeLabel(input, maxLength = 64, fallback = '') {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'boolean') {
    return fallback;
  }
  const base = sanitizeMacroText(String(input), maxLength);
  if (!base) return fallback;
  const cleaned = base.replace(CONTROL_AND_BIDI_RE, '').trim();
  return cleaned || fallback;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function computeSchedule(port, nowMs) {
  if (port.status === 'closed') {
    return deepFreeze({
      state: 'closed',
      isBoarding: false,
      boardingInMs: null,
      nextDepartureInMs: null,
      nextDepartureAtMs: null,
      departureIndex: null,
      cycleProgress: 0,
      delayMs: 0,
    });
  }
  const cycleMs = port.cycleMs;
  const boardingWindowMs = Math.min(port.boardingWindowMs, cycleMs - 1);
  const delayMs = port.status === 'delayed' ? port.delayMs : 0;
  const effOffset = ((port.phaseOffsetMs + delayMs) % cycleMs + cycleMs) % cycleMs;
  const rawPos = ((nowMs - effOffset) % cycleMs + cycleMs) % cycleMs;
  const nextDepartureInMs = rawPos === 0 ? 0 : cycleMs - rawPos;
  const nextDepartureAtMs = nowMs + nextDepartureInMs;
  const isBoarding = nextDepartureInMs <= boardingWindowMs;
  const boardingInMs = isBoarding ? 0 : nextDepartureInMs - boardingWindowMs;
  const departureIndex = Math.floor((nextDepartureAtMs - effOffset) / cycleMs);
  const state = isBoarding
    ? (port.status === 'delayed' ? 'delayed-boarding' : 'boarding')
    : (port.status === 'delayed' ? 'delayed' : 'scheduled');
  return deepFreeze({
    state,
    isBoarding,
    boardingInMs,
    nextDepartureInMs,
    nextDepartureAtMs,
    departureIndex,
    cycleProgress: Number(((cycleMs - nextDepartureInMs) / cycleMs).toFixed(4)),
    delayMs,
  });
}

function computeLegTax(fromPort, baseFare) {
  const flat = fromPort.cityTaxCredits;
  const pct = Math.floor((baseFare * fromPort.cityTaxPercent) / 100);
  return flat + pct;
}

function makeWaypointRecord(port) {
  return {
    tag: OBJECT_TAGS.WAYP,
    planet: port.planet,
    x: port.x,
    y: port.y,
    z: port.z,
    label: port.name,
  };
}

function compareRouteKeys(mode, a, b) {
  if (mode === 'fewest-hops') {
    if (a.hops !== b.hops) return a.hops - b.hops;
    if (a.cost !== b.cost) return a.cost - b.cost;
    if (a.waitMs !== b.waitMs) return a.waitMs - b.waitMs;
  } else {
    if (a.cost !== b.cost) return a.cost - b.cost;
    if (a.hops !== b.hops) return a.hops - b.hops;
    if (a.waitMs !== b.waitMs) return a.waitMs - b.waitMs;
  }
  const len = Math.min(a.path.length, b.path.length);
  for (let i = 0; i < len; i += 1) {
    if (a.path[i] < b.path[i]) return -1;
    if (a.path[i] > b.path[i]) return 1;
  }
  return a.path.length - b.path.length;
}

export function createCityShuttleportScheduleRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const externalClock = typeof options.clock === 'function' ? options.clock : null;
  const initialNowRaw = isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;
  const maxPorts = Number.isInteger(options.maxPorts) && options.maxPorts > 0
    ? Math.min(options.maxPorts, SHUTTLEPORT_LIMITS.maxPorts)
    : SHUTTLEPORT_LIMITS.maxPorts;
  const maxTickets = Number.isInteger(options.maxTickets) && options.maxTickets > 0
    ? Math.min(options.maxTickets, SHUTTLEPORT_LIMITS.maxTickets)
    : SHUTTLEPORT_LIMITS.maxTickets;
  const maxHistory = Number.isInteger(options.maxHistory) && options.maxHistory > 0
    ? Math.min(options.maxHistory, SHUTTLEPORT_LIMITS.maxHistory)
    : SHUTTLEPORT_LIMITS.maxHistory;
  const maxSubscribers = Number.isInteger(options.maxSubscribers) && options.maxSubscribers > 0
    ? Math.min(options.maxSubscribers, SHUTTLEPORT_LIMITS.maxSubscribers)
    : SHUTTLEPORT_LIMITS.maxSubscribers;
  const maxHops = Number.isInteger(options.maxHops) && options.maxHops > 0
    ? Math.min(options.maxHops, SHUTTLEPORT_LIMITS.maxHops)
    : SHUTTLEPORT_LIMITS.maxHops;
  const cancelFeePercent = isFiniteNumber(options.cancelFeePercent)
    ? Math.max(0, Math.min(SHUTTLEPORT_LIMITS.maxCancelFeePercent, Math.trunc(options.cancelFeePercent)))
    : 0;
  const ticketTtlMs = isFiniteNumber(options.ticketTtlMs) && options.ticketTtlMs > 0
    ? Math.trunc(options.ticketTtlMs)
    : null;
  const includeDefaults = options.seedDefaults !== false;

  let currentNowMs = initialNowRaw;
  let ticketSeq = 0;
  let historySeq = 0;
  let totalSpentCredits = 0;
  let totalTaxPaidCredits = 0;
  let totalRefundedCredits = 0;

  const ports = new Map();
  const adjacency = new Map();
  const tickets = new Map();
  const history = [];
  const subscribers = new Set();

  const cooldowns = new HudCooldownTracker({
    maxEntries: 64,
    globalGroup: 'shuttle_global',
    clock: () => currentNowMs,
  });

  function readMonotonicClock() {
    if (!externalClock) return currentNowMs;
    const raw = externalClock();
    if (isFiniteNumber(raw) && raw > currentNowMs) {
      currentNowMs = raw;
    }
    return currentNowMs;
  }

  function addDirectedEdge(fromId, toId, baseFare, mode) {
    if (fromId === toId) return;
    let list = adjacency.get(fromId);
    if (!list) {
      list = [];
      adjacency.set(fromId, list);
    }
    const existingIdx = list.findIndex((e) => e.toId === toId);
    const edge = { toId, baseFare, mode };
    if (existingIdx >= 0) {
      list[existingIdx] = edge;
    } else {
      list.push(edge);
    }
  }

  function connectIntraPlanet(port) {
    for (const other of ports.values()) {
      if (other.id === port.id || other.planet !== port.planet) continue;
      const fare = port.type === 'shuttleport' || other.type === 'shuttleport'
        ? SHUTTLEPORT_LIMITS.defaultIntraShuttleFare
        : SHUTTLEPORT_LIMITS.defaultIntraStarportFare;
      addDirectedEdge(port.id, other.id, fare, 'shuttle');
      addDirectedEdge(other.id, port.id, fare, 'shuttle');
    }
  }

  function pushHistory(type, detail = {}) {
    historySeq += 1;
    history.push({
      id: `evt_${historySeq}`,
      type,
      atMs: currentNowMs,
      ...detail,
    });
    while (history.length > maxHistory) {
      history.shift();
    }
  }

  function expireTicketsAt(nowMs) {
    let expiredCount = 0;
    for (const ticket of tickets.values()) {
      if (ticket.status === 'valid' && ticket.expiresAtMs !== null && nowMs >= ticket.expiresAtMs) {
        ticket.status = 'expired';
        ticket.expiredAtMs = nowMs;
        expiredCount += 1;
        pushHistory('ticket_expired', { ticketId: ticket.id, fromPortId: ticket.fromPortId, toPortId: ticket.toPortId });
      }
    }
    return expiredCount;
  }

  function buildPortSnapshot(port) {
    const schedule = computeSchedule(port, currentNowMs);
    const edges = adjacency.get(port.id) || [];
    const connections = edges
      .map((e) => ({ toPortId: e.toId, baseFare: e.baseFare, mode: e.mode }))
      .sort((a, b) => (a.toPortId < b.toPortId ? -1 : a.toPortId > b.toPortId ? 1 : 0));
    return {
      id: port.id,
      name: port.name,
      planet: port.planet,
      type: port.type,
      hub: port.hub,
      isPlayerCity: port.isPlayerCity,
      status: port.status,
      cycleMs: port.cycleMs,
      boardingWindowMs: port.boardingWindowMs,
      phaseOffsetMs: port.phaseOffsetMs,
      delayMs: port.status === 'delayed' ? port.delayMs : 0,
      cityTaxCredits: port.cityTaxCredits,
      cityTaxPercent: port.cityTaxPercent,
      x: port.x,
      y: port.y,
      z: port.z,
      waypointTag: OBJECT_TAGS.WAYP,
      waypoint: makeWaypointRecord(port),
      schedule,
      connections,
    };
  }

  function buildTicketSnapshot(ticket) {
    return {
      id: ticket.id,
      passengerName: ticket.passengerName,
      fromPortId: ticket.fromPortId,
      fromPortName: ticket.fromPortName,
      fromPlanet: ticket.fromPlanet,
      toPortId: ticket.toPortId,
      toPortName: ticket.toPortName,
      toPlanet: ticket.toPlanet,
      mode: ticket.mode,
      roundTrip: ticket.roundTrip,
      status: ticket.status,
      hops: ticket.hops,
      baseFare: ticket.baseFare,
      taxCredits: ticket.taxCredits,
      totalCost: ticket.totalCost,
      refundCredits: ticket.refundCredits,
      purchasedAtMs: ticket.purchasedAtMs,
      boardedAtMs: ticket.boardedAtMs,
      cancelledAtMs: ticket.cancelledAtMs,
      expiredAtMs: ticket.expiredAtMs,
      expiresAtMs: ticket.expiresAtMs,
      nextDepartureAtMs: ticket.nextDepartureAtMs,
      waypointTag: ticket.waypointTag,
      waypoint: { ...ticket.waypoint },
      outboundLegs: ticket.outboundLegs.map((l) => ({ ...l })),
      returnLegs: ticket.returnLegs.map((l) => ({ ...l })),
    };
  }

  function getSnapshot() {
    readMonotonicClock();
    const portList = [...ports.values()]
      .sort((a, b) => {
        if (a.planet !== b.planet) return a.planet < b.planet ? -1 : 1;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      })
      .map(buildPortSnapshot);

    const statusCounts = { open: 0, delayed: 0, closed: 0 };
    const planetsSet = new Set();
    let boardingNowCount = 0;
    for (let i = 0; i < portList.length; i += 1) {
      const p = portList[i];
      statusCounts[p.status] += 1;
      planetsSet.add(p.planet);
      if (p.schedule.isBoarding) boardingNowCount += 1;
    }

    const ticketList = [...tickets.values()]
      .sort((a, b) => b.seq - a.seq)
      .map(buildTicketSnapshot);

    const ticketCounts = { valid: 0, boarded: 0, cancelled: 0, expired: 0 };
    for (let i = 0; i < ticketList.length; i += 1) {
      ticketCounts[ticketList[i].status] += 1;
    }

    const actionCooldown = cooldowns.getState('ticket_action', { now: currentNowMs });

    return deepFreeze({
      nowMs: currentNowMs,
      wiring: PARITY_SHUTTLE_WIRING,
      planets: [...planetsSet].sort(),
      ports: portList,
      tickets: ticketList,
      history: history.map((h) => ({ ...h })),
      counts: {
        ports: portList.length,
        planets: planetsSet.size,
        boardingNow: boardingNowCount,
        ...statusCounts,
        tickets: ticketList.length,
        validTickets: ticketCounts.valid,
        boardedTickets: ticketCounts.boarded,
        cancelledTickets: ticketCounts.cancelled,
        expiredTickets: ticketCounts.expired,
      },
      totals: {
        spentCredits: totalSpentCredits,
        taxPaidCredits: totalTaxPaidCredits,
        refundedCredits: totalRefundedCredits,
      },
      actionCooldown,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime stays consistent.
      }
    }
  }

  function seedDefaultNetwork() {
    for (const def of CLASSIC_SWG_PORTS) {
      ports.set(def.id, {
        id: def.id,
        name: def.name,
        planet: def.planet,
        type: def.type,
        hub: def.hub,
        isPlayerCity: false,
        status: 'open',
        cycleMs: def.cycleMs,
        boardingWindowMs: def.boardingWindowMs,
        phaseOffsetMs: def.phaseOffsetMs,
        delayMs: SHUTTLEPORT_LIMITS.defaultDelayMs,
        cityTaxCredits: def.cityTaxCredits,
        cityTaxPercent: def.cityTaxPercent,
        x: def.x,
        y: def.y,
        z: def.z,
      });
    }
    for (const port of ports.values()) {
      connectIntraPlanet(port);
    }
    for (const [a, b, fare] of CLASSIC_INTERPLANET_LANES) {
      if (ports.has(a) && ports.has(b)) {
        addDirectedEdge(a, b, fare, 'starport');
        addDirectedEdge(b, a, fare, 'starport');
      }
    }
  }

  function findOneWayRoute(fromId, toId, mode, refNowMs) {
    const startPort = ports.get(fromId);
    const endPort = ports.get(toId);
    if (!startPort || !endPort) {
      return fail('port_not_found', 'Origin or destination port does not exist');
    }
    if (startPort.status === 'closed') {
      return fail('port_closed', `Origin port "${startPort.name}" is closed`);
    }
    if (endPort.status === 'closed') {
      return fail('port_closed', `Destination port "${endPort.name}" is closed`);
    }
    if (fromId === toId) {
      return fail('same_port', 'Origin and destination ports must differ');
    }

    const bestByNode = new Map();
    const queue = [{
      nodeId: fromId,
      cost: 0,
      baseFare: 0,
      taxCredits: 0,
      hops: 0,
      waitMs: 0,
      path: [fromId],
      legs: [],
    }];
    bestByNode.set(`${fromId}:0`, { cost: 0, hops: 0, waitMs: 0, path: [fromId] });

    let winner = null;
    while (queue.length > 0) {
      queue.sort((a, b) => compareRouteKeys(mode, a, b));
      const cur = queue.shift();
      if (winner && compareRouteKeys(mode, cur, winner) >= 0) {
        continue;
      }
      if (cur.nodeId === toId) {
        winner = cur;
        continue;
      }
      if (cur.hops >= maxHops) continue;

      const curPort = ports.get(cur.nodeId);
      if (!curPort || curPort.status === 'closed') continue;
      const curSched = computeSchedule(curPort, refNowMs);
      const legWaitMs = curSched.nextDepartureInMs ?? 0;

      const edges = adjacency.get(cur.nodeId) || [];
      for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        if (cur.path.includes(edge.toId)) continue;
        const nextPort = ports.get(edge.toId);
        if (!nextPort || nextPort.status === 'closed') continue;

        const legTax = computeLegTax(curPort, edge.baseFare);
        const legTotal = edge.baseFare + legTax;
        const nextState = {
          nodeId: edge.toId,
          cost: cur.cost + legTotal,
          baseFare: cur.baseFare + edge.baseFare,
          taxCredits: cur.taxCredits + legTax,
          hops: cur.hops + 1,
          waitMs: cur.waitMs + (cur.hops === 0 ? legWaitMs : 0),
          path: [...cur.path, edge.toId],
          legs: [
            ...cur.legs,
            {
              fromPortId: curPort.id,
              fromPortName: curPort.name,
              fromPlanet: curPort.planet,
              toPortId: nextPort.id,
              toPortName: nextPort.name,
              toPlanet: nextPort.planet,
              mode: edge.mode,
              baseFare: edge.baseFare,
              taxCredits: legTax,
              totalFare: legTotal,
              waitMs: legWaitMs,
              nextDepartureAtMs: curSched.nextDepartureAtMs,
              waypointTag: OBJECT_TAGS.WAYP,
            },
          ],
        };

        const bestKey = `${edge.toId}:${nextState.hops}`;
        const prevBest = bestByNode.get(bestKey);
        if (prevBest && compareRouteKeys(mode, nextState, prevBest) >= 0) {
          continue;
        }
        bestByNode.set(bestKey, {
          cost: nextState.cost,
          hops: nextState.hops,
          waitMs: nextState.waitMs,
          path: nextState.path,
        });
        queue.push(nextState);
      }
    }

    if (!winner) {
      return fail('no_route', `No open route found from "${startPort.name}" to "${endPort.name}"`);
    }

    return {
      ok: true,
      fromPortId: fromId,
      toPortId: toId,
      hops: winner.hops,
      baseFare: winner.baseFare,
      taxCredits: winner.taxCredits,
      totalCost: winner.cost,
      totalWaitMs: winner.waitMs,
      estimatedDepartureAtMs: winner.legs[0]?.nextDepartureAtMs ?? refNowMs,
      path: winner.path,
      legs: winner.legs,
    };
  }

  function registerPort(input) {
    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_input', 'Port specification must be a plain object without forbidden keys');
    }
    const id = normalizeKey(input.id);
    if (!id) {
      return fail('invalid_port_id', 'Port id is invalid or forbidden');
    }
    if (!ports.has(id) && ports.size >= maxPorts) {
      return fail('port_cap_reached', `Maximum port limit (${maxPorts}) reached`);
    }
    const planet = normalizeKey(input.planet);
    if (!planet) {
      return fail('invalid_planet', 'Port planet is invalid or forbidden');
    }
    const type = input.type === undefined ? 'shuttleport' : String(input.type).trim().toLowerCase();
    if (!PORT_TYPE_SET.has(type)) {
      return fail('invalid_port_type', `Port type must be one of: ${PORT_TYPES.join(', ')}`);
    }
    const status = input.status === undefined ? 'open' : String(input.status).trim().toLowerCase();
    if (!PORT_STATUS_SET.has(status)) {
      return fail('invalid_status', `Port status must be one of: ${PORT_STATUSES.join(', ')}`);
    }
    const name = sanitizeLabel(input.name, 64, id);

    const cycleMs = input.cycleMs === undefined ? SHUTTLEPORT_LIMITS.defaultCycleMs : input.cycleMs;
    if (!isFiniteNumber(cycleMs) || cycleMs < SHUTTLEPORT_LIMITS.minCycleMs || cycleMs > SHUTTLEPORT_LIMITS.maxCycleMs) {
      return fail('invalid_cycle', 'cycleMs must be a finite number within bounds');
    }
    const boardingWindowMs = input.boardingWindowMs === undefined
      ? Math.min(SHUTTLEPORT_LIMITS.defaultBoardingWindowMs, Math.floor(cycleMs / 2))
      : input.boardingWindowMs;
    if (!isFiniteNumber(boardingWindowMs) || boardingWindowMs < SHUTTLEPORT_LIMITS.minBoardingWindowMs || boardingWindowMs >= cycleMs) {
      return fail('invalid_boarding_window', 'boardingWindowMs must be finite, >= 1000ms, and < cycleMs');
    }
    const phaseOffsetMs = input.phaseOffsetMs === undefined ? 0 : input.phaseOffsetMs;
    if (!isFiniteNumber(phaseOffsetMs) || phaseOffsetMs < 0) {
      return fail('invalid_offset', 'phaseOffsetMs must be a non-negative finite number');
    }
    const delayMs = input.delayMs === undefined ? SHUTTLEPORT_LIMITS.defaultDelayMs : input.delayMs;
    if (!isFiniteNumber(delayMs) || delayMs < 0 || delayMs > SHUTTLEPORT_LIMITS.maxCycleMs) {
      return fail('invalid_delay', 'delayMs must be a finite non-negative number within bounds');
    }
    const cityTaxCredits = input.cityTaxCredits === undefined ? 0 : input.cityTaxCredits;
    if (!isFiniteNumber(cityTaxCredits) || cityTaxCredits < 0 || cityTaxCredits > SHUTTLEPORT_LIMITS.maxTaxCredits) {
      return fail('invalid_tax', 'cityTaxCredits must be a finite number within bounds');
    }
    const cityTaxPercent = input.cityTaxPercent === undefined ? 0 : input.cityTaxPercent;
    if (!isFiniteNumber(cityTaxPercent) || cityTaxPercent < 0 || cityTaxPercent > SHUTTLEPORT_LIMITS.maxTaxPercent) {
      return fail('invalid_tax', 'cityTaxPercent must be a finite number between 0 and 100');
    }
    const x = input.x === undefined ? 0 : input.x;
    const y = input.y === undefined ? 0 : input.y;
    const z = input.z === undefined ? 0 : input.z;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
      return fail('invalid_coords', 'Port coordinates must be finite numbers');
    }

    const record = {
      id,
      name,
      planet,
      type,
      hub: Boolean(input.hub),
      isPlayerCity: Boolean(input.isPlayerCity),
      status,
      cycleMs: Math.trunc(cycleMs),
      boardingWindowMs: Math.trunc(boardingWindowMs),
      phaseOffsetMs: Math.trunc(phaseOffsetMs) % Math.trunc(cycleMs),
      delayMs: Math.trunc(delayMs),
      cityTaxCredits: Math.trunc(cityTaxCredits),
      cityTaxPercent: Math.trunc(cityTaxPercent),
      x,
      y,
      z,
    };

    ports.set(id, record);
    connectIntraPlanet(record);

    if (Array.isArray(input.connections)) {
      for (const conn of input.connections) {
        if (!isPlainObject(conn) || hasForbiddenOwnKey(conn)) continue;
        const targetId = normalizeKey(conn.toPortId ?? conn.id);
        if (!targetId || targetId === id || !ports.has(targetId)) continue;
        const fare = isFiniteNumber(conn.baseFare) && conn.baseFare >= 0 && conn.baseFare <= SHUTTLEPORT_LIMITS.maxFareCredits
          ? Math.trunc(conn.baseFare)
          : (ports.get(targetId).planet === planet ? SHUTTLEPORT_LIMITS.defaultIntraShuttleFare : 250);
        const edgeMode = conn.mode === 'shuttle' || conn.mode === 'starport'
          ? conn.mode
          : (ports.get(targetId).planet === planet ? 'shuttle' : 'starport');
        addDirectedEdge(id, targetId, fare, edgeMode);
        if (conn.bidirectional !== false) {
          addDirectedEdge(targetId, id, fare, edgeMode);
        }
      }
    } else if (type === 'starport') {
      const planetHub = [...ports.values()].find((p) => p.planet === planet && p.id !== id && p.hub);
      if (planetHub) {
        addDirectedEdge(id, planetHub.id, SHUTTLEPORT_LIMITS.defaultIntraStarportFare, 'shuttle');
        addDirectedEdge(planetHub.id, id, SHUTTLEPORT_LIMITS.defaultIntraStarportFare, 'shuttle');
      }
      if (ports.has('coronet_starport') && id !== 'coronet_starport' && planet !== 'corellia') {
        addDirectedEdge(id, 'coronet_starport', 300, 'starport');
        addDirectedEdge('coronet_starport', id, 300, 'starport');
      }
    }

    pushHistory('port_registered', { portId: id, planet, type });
    notify();
    return ok({ port: buildPortSnapshot(record) });
  }

  function setPortTax(portId, taxSpec) {
    const id = normalizeKey(portId);
    if (!id) return fail('invalid_port_id', 'Port id is invalid or forbidden');
    const port = ports.get(id);
    if (!port) return fail('port_not_found', `Port "${id}" not found`);

    let nextCredits = port.cityTaxCredits;
    let nextPercent = port.cityTaxPercent;

    if (typeof taxSpec === 'number') {
      if (!Number.isFinite(taxSpec) || taxSpec < 0 || taxSpec > SHUTTLEPORT_LIMITS.maxTaxCredits) {
        return fail('invalid_tax', 'cityTaxCredits must be a finite number within bounds');
      }
      nextCredits = Math.trunc(taxSpec);
    } else if (isPlainObject(taxSpec) && !hasForbiddenOwnKey(taxSpec)) {
      if (taxSpec.cityTaxCredits !== undefined) {
        if (!isFiniteNumber(taxSpec.cityTaxCredits) || taxSpec.cityTaxCredits < 0 || taxSpec.cityTaxCredits > SHUTTLEPORT_LIMITS.maxTaxCredits) {
          return fail('invalid_tax', 'cityTaxCredits must be a finite number within bounds');
        }
        nextCredits = Math.trunc(taxSpec.cityTaxCredits);
      }
      if (taxSpec.cityTaxPercent !== undefined) {
        if (!isFiniteNumber(taxSpec.cityTaxPercent) || taxSpec.cityTaxPercent < 0 || taxSpec.cityTaxPercent > SHUTTLEPORT_LIMITS.maxTaxPercent) {
          return fail('invalid_tax', 'cityTaxPercent must be a finite number between 0 and 100');
        }
        nextPercent = Math.trunc(taxSpec.cityTaxPercent);
      }
    } else {
      return fail('invalid_input', 'Tax specification must be a number or plain object');
    }

    port.cityTaxCredits = nextCredits;
    port.cityTaxPercent = nextPercent;
    pushHistory('port_tax_updated', { portId: id, cityTaxCredits: nextCredits, cityTaxPercent: nextPercent });
    notify();
    return ok({ port: buildPortSnapshot(port) });
  }

  function setPortStatus(portId, status, optsArg = {}) {
    const id = normalizeKey(portId);
    if (!id) return fail('invalid_port_id', 'Port id is invalid or forbidden');
    const port = ports.get(id);
    if (!port) return fail('port_not_found', `Port "${id}" not found`);
    const normalized = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (!PORT_STATUS_SET.has(normalized)) {
      return fail('invalid_status', `Status must be one of: ${PORT_STATUSES.join(', ')}`);
    }
    if (optsArg !== undefined && (!isPlainObject(optsArg) || hasForbiddenOwnKey(optsArg))) {
      return fail('invalid_input', 'Status options must be a plain object');
    }
    if (optsArg?.delayMs !== undefined) {
      if (!isFiniteNumber(optsArg.delayMs) || optsArg.delayMs < 0 || optsArg.delayMs > SHUTTLEPORT_LIMITS.maxCycleMs) {
        return fail('invalid_delay', 'delayMs must be a finite non-negative number within bounds');
      }
      port.delayMs = Math.trunc(optsArg.delayMs);
    }
    port.status = normalized;
    pushHistory('port_status_updated', { portId: id, status: normalized });
    notify();
    return ok({ port: buildPortSnapshot(port) });
  }

  function planRoute(request) {
    if (!isPlainObject(request) || hasForbiddenOwnKey(request)) {
      return fail('invalid_input', 'Route request must be a plain object without forbidden keys');
    }
    const fromPortId = normalizeKey(request.fromPortId);
    const toPortId = normalizeKey(request.toPortId);
    if (!fromPortId || !toPortId) {
      return fail('invalid_port_id', 'Origin and destination port ids must be valid keys');
    }
    const mode = request.mode === undefined ? 'cheapest' : String(request.mode).trim().toLowerCase();
    if (!ROUTE_MODE_SET.has(mode)) {
      return fail('invalid_mode', `Route mode must be one of: ${ROUTE_MODES.join(', ')}`);
    }
    if (request.nowMs !== undefined && !isFiniteNumber(request.nowMs)) {
      return fail('invalid_time', 'nowMs must be a finite number');
    }
    const refNowMs = request.nowMs !== undefined && request.nowMs >= currentNowMs
      ? request.nowMs
      : readMonotonicClock();
    const roundTrip = Boolean(request.roundTrip);

    const outbound = findOneWayRoute(fromPortId, toPortId, mode, refNowMs);
    if (!outbound.ok) return outbound;

    let returnRoute = null;
    if (roundTrip) {
      const ret = findOneWayRoute(toPortId, fromPortId, mode, refNowMs);
      if (!ret.ok) return ret;
      returnRoute = ret;
    }

    const baseFare = outbound.baseFare + (returnRoute ? returnRoute.baseFare : 0);
    const taxCredits = outbound.taxCredits + (returnRoute ? returnRoute.taxCredits : 0);
    const totalCost = outbound.totalCost + (returnRoute ? returnRoute.totalCost : 0);
    const hops = outbound.hops + (returnRoute ? returnRoute.hops : 0);

    return deepFreeze({
      ok: true,
      mode,
      roundTrip,
      fromPortId,
      toPortId,
      hops,
      baseFare,
      taxCredits,
      totalCost,
      totalWaitMs: outbound.totalWaitMs,
      estimatedDepartureAtMs: outbound.estimatedDepartureAtMs,
      waypointTag: OBJECT_TAGS.WAYP,
      outbound,
      returnRoute,
    });
  }

  function purchaseTicket(request) {
    if (!isPlainObject(request) || hasForbiddenOwnKey(request)) {
      return fail('invalid_input', 'Ticket purchase request must be a plain object without forbidden keys');
    }
    readMonotonicClock();
    expireTicketsAt(currentNowMs);
    const plan = planRoute(request);
    if (!plan.ok) return plan;

    if (tickets.size >= maxTickets) {
      // Evict the oldest terminal ticket if present; otherwise reject to protect active tickets.
      let evictId = null;
      let evictSeq = Infinity;
      for (const [tid, t] of tickets) {
        if (t.status !== 'valid' && t.seq < evictSeq) {
          evictSeq = t.seq;
          evictId = tid;
        }
      }
      if (!evictId) {
        return fail('ticket_cap_reached', `Maximum active ticket limit (${maxTickets}) reached`);
      }
      tickets.delete(evictId);
    }

    const fromPort = ports.get(plan.fromPortId);
    const toPort = ports.get(plan.toPortId);
    const passengerName = sanitizeLabel(request.passengerName, 48, 'Traveler');
    const customTtl = request.ticketTtlMs;
    if (customTtl !== undefined && customTtl !== null && (!isFiniteNumber(customTtl) || customTtl <= 0 || customTtl > Number.MAX_SAFE_INTEGER)) {
      return fail('invalid_ttl', 'ticketTtlMs must be a positive finite safe integer');
    }
    const effectiveTtl = customTtl !== undefined ? (customTtl === null ? null : Math.trunc(customTtl)) : ticketTtlMs;
    const rawExpiresAt = effectiveTtl !== null ? currentNowMs + effectiveTtl : null;
    const expiresAtMs = rawExpiresAt !== null
      ? (Number.isFinite(rawExpiresAt) && rawExpiresAt <= Number.MAX_SAFE_INTEGER ? rawExpiresAt : Number.MAX_SAFE_INTEGER)
      : null;

    ticketSeq += 1;
    const id = `tkt_${ticketSeq}`;
    const ticket = {
      id,
      seq: ticketSeq,
      passengerName,
      fromPortId: fromPort.id,
      fromPortName: fromPort.name,
      fromPlanet: fromPort.planet,
      toPortId: toPort.id,
      toPortName: toPort.name,
      toPlanet: toPort.planet,
      mode: plan.mode,
      roundTrip: plan.roundTrip,
      status: 'valid',
      hops: plan.hops,
      baseFare: plan.baseFare,
      taxCredits: plan.taxCredits,
      totalCost: plan.totalCost,
      refundCredits: 0,
      purchasedAtMs: currentNowMs,
      boardedAtMs: null,
      cancelledAtMs: null,
      expiredAtMs: null,
      expiresAtMs,
      nextDepartureAtMs: plan.estimatedDepartureAtMs,
      waypointTag: OBJECT_TAGS.WAYP,
      waypoint: makeWaypointRecord(toPort),
      outboundLegs: plan.outbound.legs.map((l) => ({ ...l })),
      returnLegs: plan.returnRoute ? plan.returnRoute.legs.map((l) => ({ ...l })) : [],
    };

    tickets.set(id, ticket);
    totalSpentCredits += ticket.totalCost;
    totalTaxPaidCredits += ticket.taxCredits;
    cooldowns.start('ticket_action', SHUTTLEPORT_LIMITS.defaultActionCooldownMs, { now: currentNowMs });
    pushHistory('ticket_purchased', {
      ticketId: id,
      fromPortId: fromPort.id,
      toPortId: toPort.id,
      roundTrip: plan.roundTrip,
      totalCost: plan.totalCost,
      taxCredits: plan.taxCredits,
    });
    notify();
    return ok({ ticket: buildTicketSnapshot(ticket) });
  }

  function boardShuttle(ticketId, optsArg = {}) {
    const id = normalizeKey(ticketId);
    if (!id) return fail('invalid_ticket_id', 'Ticket id is invalid or forbidden');
    if (optsArg !== undefined && (!isPlainObject(optsArg) || hasForbiddenOwnKey(optsArg))) {
      return fail('invalid_input', 'Boarding options must be a plain object');
    }
    readMonotonicClock();
    expireTicketsAt(currentNowMs);

    const ticket = tickets.get(id);
    if (!ticket) return fail('ticket_not_found', `Ticket "${id}" not found`);
    if (ticket.status !== 'valid') {
      return fail('invalid_transition', `Cannot board ticket in status "${ticket.status}"`);
    }
    const fromPort = ports.get(ticket.fromPortId);
    if (!fromPort || fromPort.status === 'closed') {
      return fail('port_closed', `Departure port "${ticket.fromPortName}" is currently closed`);
    }
    const sched = computeSchedule(fromPort, currentNowMs);
    if (optsArg?.requireBoardingWindow === true && !sched.isBoarding) {
      return fail(
        'not_boarding',
        `Shuttle at "${fromPort.name}" is not boarding yet`,
        { boardingInMs: sched.boardingInMs, nextDepartureInMs: sched.nextDepartureInMs },
      );
    }

    ticket.status = 'boarded';
    ticket.boardedAtMs = currentNowMs;
    cooldowns.start('ticket_action', SHUTTLEPORT_LIMITS.defaultActionCooldownMs, { now: currentNowMs });
    pushHistory('ticket_boarded', {
      ticketId: id,
      fromPortId: ticket.fromPortId,
      toPortId: ticket.toPortId,
    });
    notify();
    return ok({ ticket: buildTicketSnapshot(ticket), schedule: sched });
  }

  function cancelTicket(ticketId) {
    const id = normalizeKey(ticketId);
    if (!id) return fail('invalid_ticket_id', 'Ticket id is invalid or forbidden');
    readMonotonicClock();
    expireTicketsAt(currentNowMs);

    const ticket = tickets.get(id);
    if (!ticket) return fail('ticket_not_found', `Ticket "${id}" not found`);
    if (ticket.status !== 'valid') {
      return fail('invalid_transition', `Cannot cancel ticket in status "${ticket.status}"`);
    }

    const fee = Math.floor((ticket.totalCost * cancelFeePercent) / 100);
    const refundCredits = Math.max(0, ticket.totalCost - fee);
    ticket.status = 'cancelled';
    ticket.cancelledAtMs = currentNowMs;
    ticket.refundCredits = refundCredits;
    totalRefundedCredits += refundCredits;
    cooldowns.start('ticket_action', SHUTTLEPORT_LIMITS.defaultActionCooldownMs, { now: currentNowMs });
    pushHistory('ticket_cancelled', {
      ticketId: id,
      refundCredits,
    });
    notify();
    return ok({ ticket: buildTicketSnapshot(ticket), refundCredits, cancelFeeCredits: fee });
  }

  function tick(nowMs) {
    if (nowMs === undefined) {
      const prev = currentNowMs;
      readMonotonicClock();
      const expiredCount = expireTicketsAt(currentNowMs);
      cooldowns.prune(currentNowMs);
      if (currentNowMs > prev || expiredCount > 0) notify();
      return ok({ nowMs: currentNowMs, advanced: currentNowMs > prev, expiredCount });
    }
    if (!isFiniteNumber(nowMs) || nowMs < 0) {
      return fail('invalid_time', 'tick(nowMs) requires a non-negative finite number');
    }
    const clamped = nowMs < currentNowMs;
    const advanced = nowMs > currentNowMs;
    if (advanced) currentNowMs = nowMs;
    const expiredCount = expireTicketsAt(currentNowMs);
    cooldowns.prune(currentNowMs);
    if (advanced || expiredCount > 0) notify();
    return ok({ nowMs: currentNowMs, advanced, clamped, expiredCount });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    if (subscribers.size >= maxSubscribers) {
      return () => {};
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset() {
    currentNowMs = initialNowRaw;
    ticketSeq = 0;
    historySeq = 0;
    totalSpentCredits = 0;
    totalTaxPaidCredits = 0;
    totalRefundedCredits = 0;
    ports.clear();
    adjacency.clear();
    tickets.clear();
    history.length = 0;
    cooldowns.reset();
    if (includeDefaults) {
      seedDefaultNetwork();
    }
    pushHistory('runtime_reset', { ports: ports.size });
    notify();
    return ok({ nowMs: currentNowMs, ports: ports.size });
  }

  if (includeDefaults) {
    seedDefaultNetwork();
  }

  return Object.freeze({
    registerPort,
    setPortTax,
    setPortStatus,
    planRoute,
    purchaseTicket,
    boardShuttle,
    cancelTicket,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}
